import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readJsonBody, sendJson } from "./helpers.js";
const execFileAsync = promisify(execFile);

const SAFE_AGENT_LOGIN_COMMANDS = {
  opencode: "opencode auth login",
  claude: "claude login",
  codex: "codex login",
  grok: "grok login",
  "cursor-agent": "cursor-agent login",
  "command-code": "command-code login",
  "trae-cli": "traecli login",
  kimi: "kimi login",
  amp: "amp login",
  droid: "droid login",
  qoder: "qoder login",
  agy: "agy login",
};
import {
  AGENT_DICTIONARY,
  detectTraeCliAuthStatus,
  displayGroups,
  listAgentsView,
  setAgentEnabled,
  upsertCustomAgent,
  removeCustomAgent,
  probeEnabledCliAgents,
} from "../../tools/local_agents.js";
import { getLocalAuthStatusByProvider } from "../account_discovery.js";
import { getQuotaSupportedProviderIds, publicProvidersView } from "../providers.js";

const AGENT_PROVIDER_FALLBACK = {
  codex: "openai",
  "codex-desktop": "openai",
  "chatgpt-desktop": "openai",
  claude: "anthropic",
  "claude-desktop": "anthropic",
  opencode: "opencode",
  "opencode-desktop": "opencode",
  kimi: "kimi-code",
  "kimi-desktop": "moonshot",
  grok: "xai",
  amp: "amp",
  droid: "factory-droid",
  "gemini-app": "gemini-app",
  gemini: "gemini",
};
const DICT_PROVIDER_BY_ID = new Map(
  (Array.isArray(AGENT_DICTIONARY) ? AGENT_DICTIONARY : [])
    .filter((d) => d && d.id && d.providerId)
    .map((d) => [d.id, d.providerId]),
);

function enrichAgentsWithAuthStatus(view) {
  if (!view || !Array.isArray(view.agents)) return view;
  let authMap = {};
  try {
    authMap = getLocalAuthStatusByProvider();
  } catch {
    authMap = {};
  }
  const quotaUniverse = getQuotaSupportedProviderIds({ includeUnavailable: false });
  const enriched = [];
  for (const a of view.agents) {
    const rawPid = a.id === "gemini-app"
      ? "gemini-app"
      : (a?.provider_id || a?.providerId || DICT_PROVIDER_BY_ID.get(a.id) || AGENT_PROVIDER_FALLBACK[a.id] || "");
    const pid = String(rawPid).trim().toLowerCase();
    // Fact-based scanning rule: NEVER drop scanned CLIs (dictionary, custom, or unregistered).
    // Only filter non-CLI desktop shells outside the quota universe.
    if (a.kind !== "cli" && a.source !== "custom" && (!pid || !quotaUniverse.has(pid))) {
      continue;
    }
    const out = pid ? { ...a, provider_id: pid } : { ...a };
    // Antigravity CLI/Desktop & Gemini.app use their own built-in OAuth, not personal Gemini CLI
    if (a.id === "agy" || a.id === "antigravity-desktop" || a.id === "gemini-desktop" || a.id === "gemini-app") {
      enriched.push(out);
      continue;
    }
    const discSt = pid && authMap[pid] ? authMap[pid] : null;
    const cliSt = a.auth_status || null;
    let finalAuth = cliSt;
    if (discSt) {
      // Rich discovery status (e.g. proxy host, plan name, expired) takes precedence unless
      // a live status_cmd already proved a definitive status while discovery only saw missing.
      const discIsDefinitive = discSt.status === "ok" || discSt.status === "proxy" || discSt.status === "expired" || discSt.status === "discontinued" || discSt.status === "changed";
      if (discIsDefinitive || !cliSt || cliSt.status === "unknown") {
        const loggedIn = discSt.status === "ok" || discSt.status === "proxy"
          ? true
          : (discSt.status === "not_logged_in" || discSt.status === "expired" || discSt.status === "missing" ? false : null);
        finalAuth = { ...discSt, loggedIn };
      }
    }
    enriched.push(finalAuth ? { ...out, auth_status: finalAuth } : out);
  }
  let modelApiItems = [];
  try {
    const pv = publicProvidersView();
    modelApiItems = (pv?.providers || [])
      .filter((p) => p && p.id !== "gemini" && p.adapter === "balance_api" && Array.isArray(p.accounts) && p.accounts.some((a) => a.hasKey))
      .map((p) => ({ id: p.id, name: p.name, brand: p.brand || p.id, region: p.region || "" }));
  } catch {
    modelApiItems = [];
  }
  return {
    ...view,
    agents: enriched,
    display: displayGroups(enriched, modelApiItems),
  };
}

// Local multi-agent panel API: fact-based installed detection (magpie-style
// display groups), per-agent enable switches (dispatchable channels only),
// and optional user custom CLI registration. Dispatch stays on the MCP tool.
export async function handleAgentsRoutes(req, res, pathname, url, ctx = {}) {
  if (!pathname.startsWith("/api/cooperation/agents")) return false;
  try {
    if (pathname === "/api/cooperation/agents" && req.method === "GET") {
      const force = url?.searchParams?.get("refresh") === "1";
      sendJson(res, 200, enrichAgentsWithAuthStatus(await listAgentsView({ force })));
      return true;
    }
    if (pathname === "/api/cooperation/agents/toggle" && req.method === "POST") {
      if (ctx.verifyMutationAuth && !ctx.verifyMutationAuth(req, res)) return true;
      const body = await readJsonBody(req).catch(() => ({}));
      const enabled = setAgentEnabled(String(body.id || ""), Boolean(body.enabled));
      sendJson(res, 200, { ok: true, id: body.id, enabled, ...enrichAgentsWithAuthStatus(await listAgentsView({ force: true })) });
      return true;
    }
    if (pathname === "/api/cooperation/agents/probe" && req.method === "POST") {
      if (ctx.verifyMutationAuth && !ctx.verifyMutationAuth(req, res)) return true;
      const body = await readJsonBody(req).catch(() => ({}));
      const ids = Array.isArray(body.ids)
        ? body.ids
        : (body.id ? [String(body.id)] : null);
      const timeoutMs = Number.isFinite(Number(body.timeout_ms)) ? Number(body.timeout_ms) : 25_000;
      const probeRes = await probeEnabledCliAgents({ ids, timeoutMs, force: true, allowDisabled: Boolean(ids && ids.length) });
      sendJson(res, 200, probeRes);
      return true;
    }
    if (pathname === "/api/cooperation/agents/custom" && req.method === "POST") {
      if (ctx.verifyMutationAuth && !ctx.verifyMutationAuth(req, res)) return true;
      const body = await readJsonBody(req).catch(() => ({}));
      const saved = upsertCustomAgent(body);
      sendJson(res, 200, { ok: true, custom: saved, ...enrichAgentsWithAuthStatus(await listAgentsView({ force: true })) });
      return true;
    }
    if (pathname === "/api/cooperation/agents/custom" && req.method === "DELETE") {
      if (ctx.verifyMutationAuth && !ctx.verifyMutationAuth(req, res)) return true;
      const id = url?.searchParams?.get("id") || (await readJsonBody(req).catch(() => ({}))).id || "";
      removeCustomAgent(id);
      sendJson(res, 200, { ok: true, removed: id, ...enrichAgentsWithAuthStatus(await listAgentsView({ force: true })) });
      return true;
    }
    if (pathname === "/api/cooperation/agents/open-login" && req.method === "POST") {
      if (ctx.verifyMutationAuth && !ctx.verifyMutationAuth(req, res)) return true;
      const body = await readJsonBody(req).catch(() => ({}));
      const id = String(body.id || "").trim().toLowerCase();
      const channel = String(body.channel || "").trim().toLowerCase();
      const bundle = String(body.bundle || "").trim();
      if (process.platform !== "darwin") {
        sendJson(res, 200, { ok: false, error: "仅 macOS 支持一键唤起终端/应用，请复制命令后手动执行" });
        return true;
      }
      if (channel === "cdp" && bundle && bundle.endsWith(".app") && !/[;&|`$<>]/.test(bundle)) {
        await execFileAsync("open", [bundle], { timeout: 5000 });
        sendJson(res, 200, { ok: true, mode: "app", target: bundle });
        return true;
      }
      const cmd = SAFE_AGENT_LOGIN_COMMANDS[id] || (/^[a-z0-9][a-z0-9._-]{0,30}$/i.test(id) ? `${id} login` : "");
      if (!cmd) {
        sendJson(res, 400, { ok: false, error: "不支持自动执行该工具的登录命令，请复制命令手动运行" });
        return true;
      }
      const escapedCmd = cmd.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      const script = `tell application "Terminal"\nactivate\ndo script "${escapedCmd}"\nend tell`;
      await execFileAsync("osascript", ["-e", script], { timeout: 6000 });
      sendJson(res, 200, { ok: true, mode: "terminal", command: cmd });
      return true;
    }
    sendJson(res, 404, { ok: false, error: "unknown agents route" });
    return true;
  } catch (err) {
    sendJson(res, 400, { ok: false, error: err?.message || String(err) });
    return true;
  }
}
