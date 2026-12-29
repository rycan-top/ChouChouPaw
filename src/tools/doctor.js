import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { textResult } from "../utils.js";
import { getAuditLogPath, getTransportTracePath, isTransportTraceEnabled } from "../audit.js";
import { getControlState } from "../control.js";
import { getResponseGuardStats } from "../response_guard.js";
import { getSnapshotDir } from "../snapshot.js";
import { isDesktopCdpEnabled } from "./desktop.js";
import { getShellAllowlist, isSafeModeEnabled, resolveShell } from "./shell.js";
import { homeDir, platformCapabilities, shellCommand, splitPathList } from "../platform.js";
import { resolveToolProfile } from "../tool_profile.js";

const execFileAsync = promisify(execFile);

function readPackageVersion() {
  try {
    const pkgPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    return String(pkg?.version || "").trim() || "unknown";
  } catch {
    return "unknown";
  }
}

function readSavedTunnelSummary(home) {
  try {
    const statePath = path.join(home, ".gemini-cooperation", "tunnel-state.json");
    const raw = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : null;
    const urlFile = path.join(home, ".gemini", "mac-mcp-run", "public-url.txt");
    const publicUrl = fs.existsSync(urlFile) ? fs.readFileSync(urlFile, "utf8").trim() : "";
    return {
      active_provider: raw?.active_provider || "off",
      public_url: publicUrl || raw?.custom_public_url || null,
      user_disabled: Boolean(raw?.user_disabled),
    };
  } catch {
    return { active_provider: "off", public_url: null, user_disabled: false };
  }
}

async function readCachedQuotaSummary() {
  try {
    const { defaultQuotaEngine, isUnifiedQuotaEngineEnabled } = await import("../cooperation/quota_model.js");
    if (!isUnifiedQuotaEngineEnabled()) return [];
    const records = defaultQuotaEngine.getAllCachedRecords();
    const out = [];
    for (const rec of records) {
      if (!rec || !rec.providerId) continue;
      if (rec.status === "disabled" || rec.status === "not_installed") continue;
      const windows = (Array.isArray(rec.windows) ? rec.windows : []).slice(0, 3).map((w) => ({
        label: w.label || w.kind || "",
        ...(w.usedPercent !== null && w.usedPercent !== undefined
          ? { remaining_pct: Math.max(0, Math.round((100 - Number(w.usedPercent)) * 10) / 10) }
          : {}),
        ...(w.remaining !== null && w.remaining !== undefined ? { remaining: w.remaining, unit: w.unit || "" } : {}),
        ...(w.resetAt ? { reset_at: w.resetAt } : {}),
      }));
      out.push({
        provider: rec.providerId,
        ...(rec.plan ? { plan: rec.plan } : {}),
        status: rec.status || "ok",
        ...(windows.length ? { windows } : {}),
      });
      if (out.length >= 12) break;
    }
    return out;
  } catch {
    return [];
  }
}

async function checkBinary(name) {
  try {
    const probe = process.platform === "win32"
      ? `(Get-Command ${name} -ErrorAction SilentlyContinue).Source`
      : `command -v ${name}`;
    const shellCmd = shellCommand(probe);
    const { stdout } = await execFileAsync(shellCmd.file, shellCmd.args, {
      timeout: 5000,
    });
    const binPath = stdout.trim();
    return binPath ? { available: true, path: binPath } : { available: false, path: null };
  } catch {
    return { available: false, path: null };
  }
}

function inspectFileMode(filePath) {
  try {
    const st = fs.statSync(filePath);
    const modeOctal = (st.mode & 0o777).toString(8).padStart(3, "0");
    const groupOrWorldReadable = (st.mode & 0o077) !== 0;
    return {
      exists: true,
      path: filePath,
      mode: modeOctal,
      overlyPermissive: groupOrWorldReadable,
    };
  } catch {
    return {
      exists: false,
      path: filePath,
      mode: null,
      overlyPermissive: false,
    };
  }
}

async function probePublicTunnelHealth(home) {
  const urlFile = path.join(home, ".gemini", "mac-mcp-run", "public-url.txt");
  if (!fs.existsSync(urlFile)) {
    return { configuredUrl: null, healthUrl: null, reachable: false, status: null, error: "public-url.txt not found" };
  }

  let configuredUrl = "";
  try {
    configuredUrl = fs.readFileSync(urlFile, "utf8").trim();
  } catch (err) {
    return { configuredUrl: null, healthUrl: null, reachable: false, status: null, error: err.message };
  }

  if (!configuredUrl) {
    return { configuredUrl: null, healthUrl: null, reachable: false, status: null, error: "public-url.txt is empty" };
  }

  let healthUrl = null;
  try {
    const u = new URL(configuredUrl);
    u.pathname = u.pathname.replace(/\/mcp\/?$/, "") + "/health";
    healthUrl = u.toString();
  } catch (err) {
    return { configuredUrl, healthUrl: null, reachable: false, status: null, error: `Invalid URL: ${err.message}` };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const resp = await fetch(healthUrl, { method: "GET", signal: controller.signal });
    return {
      configuredUrl,
      healthUrl,
      reachable: resp.ok,
      status: resp.status,
      error: resp.ok ? null : `HTTP ${resp.status}`,
    };
  } catch (err) {
    return {
      configuredUrl,
      healthUrl,
      reachable: false,
      status: null,
      error: err?.name === "AbortError" ? "Timed out after 4s" : err?.message || String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Run a full health check report (shared by the MCP tool and CLI `--doctor`).
 */
export async function runDoctorCheck({ probeTunnel = true, includeQuota = true, compact = false } = {}) {
  const home = homeDir();
  const version = readPackageVersion();
  const controlState = getControlState();
  const toolProfile = resolveToolProfile(process.env.MAC_MCP_TOOL_PROFILE);
  const activeTunnel = readSavedTunnelSummary(home);
  const processInfo = {
    pid: process.pid,
    uptime_seconds: Math.round(process.uptime()),
    rss_mb: Math.round((process.memoryUsage?.().rss || 0) / (1024 * 1024)),
  };
  const budget = getResponseGuardStats();
  const contextBudget = {
    quota_saver_enabled: controlState.quotaSaverEnabled,
    budget_tier: controlState.effectiveBudgetTier,
    handoff_mode: controlState.handoffMode,
    window_calls: budget.call_count,
    window_chars: budget.total_chars,
    est_tokens: budget.est_tokens,
    char_threshold: budget.warn_threshold_chars,
    call_threshold: budget.call_threshold,
    exceeded: budget.exceeded,
  };

  if (compact) {
    const [tunnelHealth, quotaSummary] = await Promise.all([
      probeTunnel ? probePublicTunnelHealth(home) : Promise.resolve(null),
      includeQuota ? readCachedQuotaSummary() : Promise.resolve([]),
    ]);
    return {
      ok: true,
      version,
      server: controlState.effectiveServerName,
      toolProfile,
      paused: controlState.paused,
      process: processInfo,
      tunnel: {
        ...activeTunnel,
        ...(tunnelHealth ? { reachable: tunnelHealth.reachable, status: tunnelHealth.status, error: tunnelHealth.error } : {}),
      },
      context_budget: contextBudget,
      ...(includeQuota ? { quota_summary: quotaSummary } : {}),
    };
  }

  const [ngrok, cloudflared, tailscale, git, tunnelHealth, quotaSummary] = await Promise.all([
    checkBinary("ngrok"),
    checkBinary("cloudflared"),
    checkBinary("tailscale"),
    checkBinary("git"),
    probeTunnel ? probePublicTunnelHealth(home) : Promise.resolve(null),
    includeQuota ? readCachedQuotaSummary() : Promise.resolve([]),
  ]);

  const secretsFile = inspectFileMode(
    process.env.MAC_MCP_SECRETS_PATH || path.join(home, ".gemini", "mac-mcp-secrets.json"),
  );
  const oauthStateFile = inspectFileMode(
    process.env.MAC_MCP_OAUTH_STATE_PATH || path.join(home, ".gemini", "mac-mcp-oauth-state.json"),
  );

  const allowedDirsRaw = process.env.MAC_MCP_ALLOWED_DIRS?.trim() || "";
  const allowedDirs = allowedDirsRaw ? splitPathList(allowedDirsRaw) : [];

  const shellAllowlist = getShellAllowlist();
  const safeMode = isSafeModeEnabled();
  const traceEnabled = isTransportTraceEnabled();

  const report = {
    ok: true,
    version,
    server: controlState.effectiveServerName,
    process: processInfo,
    platform: `${process.platform} (${process.arch})`,
    capabilities: platformCapabilities(),
    shell: resolveShell(),
    nodeVersion: process.version,
    toolProfile,
    context_budget: contextBudget,
    ...(includeQuota ? { quota_summary: quotaSummary } : {}),
    sandbox: {
      allowedDirsConfigured: allowedDirs.length > 0,
      allowedDirs: allowedDirs.length > 0 ? allowedDirs : ["*"],
      safeMode,
      shellAllowlist: shellAllowlist.length > 0 ? shellAllowlist : null,
      controlPaused: controlState.paused,
    },
    tunnels: {
      active: activeTunnel,
      ngrok,
      cloudflared,
      tailscale,
      ngrokDomainConfigured: Boolean(process.env.MAC_MCP_NGROK_DOMAIN?.trim()),
      ...(tunnelHealth ? { publicHealth: tunnelHealth } : {}),
    },
    tooling: {
      git,
    },
    security: {
      secretsFile,
      oauthStateFile,
      auditLogPath: getAuditLogPath(),
      snapshotDir: getSnapshotDir(),
      desktopCdpEnabled: isDesktopCdpEnabled(),
      transportTraceEnabled: traceEnabled,
      transportTracePath: traceEnabled ? getTransportTracePath() : null,
    },
    recommendations: [],
  };

  if (allowedDirs.length === 0) {
    report.recommendations.push(
      process.platform === "win32"
        ? "Set MAC_MCP_ALLOWED_DIRS (e.g. C:\\Projects;C:\\Developer, semicolon-separated) if exposing over HTTP/tunnel."
        : "Set MAC_MCP_ALLOWED_DIRS (e.g. ~/Projects:~/Developer) if exposing over HTTP/tunnel.",
    );
  }
  if (secretsFile.exists && secretsFile.overlyPermissive) {
    report.recommendations.push(
      `Tighten permissions on ${secretsFile.path} to 0600 (currently ${secretsFile.mode}).`,
    );
  }
  if (oauthStateFile.exists && oauthStateFile.overlyPermissive) {
    report.recommendations.push(
      `Tighten permissions on ${oauthStateFile.path} to 0600 (currently ${oauthStateFile.mode}).`,
    );
  }
  if (tunnelHealth?.configuredUrl && !tunnelHealth.reachable) {
    report.recommendations.push(
      `Public tunnel ${tunnelHealth.healthUrl || tunnelHealth.configuredUrl} is not reachable (${tunnelHealth.error}). Restart tunnel if remote access is needed.`,
    );
  }

  return report;
}

export function registerDoctorTools(server) {
  server.tool(
    "mac_mcp_doctor",
    "Unified status & health check: returns version, process stats, active tunnel health, cached quota summary, context budget, and security diagnostics in one call.",
    {
      compact: z.boolean().optional().default(false).describe("Return concise status summary only (version + process + tunnel + quota + context budget)"),
      include_quota: z.boolean().optional().default(true).describe("Include cached local quota summary (0 network calls)"),
      probe_tunnel: z.boolean().optional().default(true).describe("Probe public tunnel /health endpoint"),
    },
    {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async ({ compact = false, include_quota = true, probe_tunnel = true } = {}) => {
      const report = await runDoctorCheck({
        probeTunnel: probe_tunnel,
        includeQuota: include_quota,
        compact,
      });
      return textResult(JSON.stringify(report));
    },
  );
}
