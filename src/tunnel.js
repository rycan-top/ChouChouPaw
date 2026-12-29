import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { homeDir, notify, resolveBash, unsupportedError } from "./platform.js";
import { getOAuthPersistenceStatus } from "./oauth.js";
import { loadNetworkingPrefs } from "./networking_options.js";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const BIN_DIR = path.join(PROJECT_ROOT, "bin");

function getRunDir() {
  return process.env.MAC_MCP_RUN_DIR?.trim() || path.join(homeDir(), ".gemini", "mac-mcp-run");
}

function getTunnelStatePath() {
  return path.join(getRunDir(), "tunnel-state.json");
}

function getPublicUrlPath() {
  return path.join(getRunDir(), "public-url.txt");
}

function getNgrokUsagePath() {
  return path.join(getRunDir(), "ngrok-usage.json");
}

export const DEFAULT_WATCHDOG_INTERVAL_MS = 30_000;
export const DEFAULT_PUBLIC_PROBE_INTERVAL_MS = 12 * 60 * 60 * 1000;
export const DEFAULT_MAX_HEAL_ATTEMPTS = 5;
export const DEFAULT_HEAL_CAP_COOLDOWN_MS = 30 * 60 * 1000;
export const NGROK_FREE_MONTHLY_REQUEST_LIMIT = 20_000;
export const NGROK_FREE_MONTHLY_OUTBOUND_BYTES = 1024 * 1024 * 1024;
export const NGROK_QUOTA_EXHAUSTED_MSG = "ngrok 本月额度已用完，下月 1 日恢复";

function currentMonthKey(nowMs = Date.now()) {
  const d = new Date(nowMs);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Classify ngrok HTTP/log errors into structured, user-facing categories.
 * Recognizes monthly quota exhaustion (ERR_NGROK_727 / ERR_NGROK_725) and proxy block (ERR_NGROK_9009).
 */
export function classifyNgrokError(httpStatus, text = "") {
  const raw = String(text || "");
  const mQuota = raw.match(/ERR_NGROK_(727|725)\b/i);
  if (mQuota) {
    return {
      code: "ngrok_quota_exhausted",
      ngrok_code: `ERR_NGROK_${mQuota[1]}`,
      exhausted: true,
      message: NGROK_QUOTA_EXHAUSTED_MSG,
    };
  }
  if (/ERR_NGROK_9009|http_proxy/i.test(raw)) {
    return {
      code: "ngrok_proxy_blocked",
      ngrok_code: "ERR_NGROK_9009",
      exhausted: false,
      message: "ngrok 免费版不支持通过 http_proxy 代理连接（ERR_NGROK_9009）。请关闭系统 HTTP 代理或开启 TUN 模式，也可改用 Cloudflare Tunnel / Tailscale。",
    };
  }
  if (Number(httpStatus) === 403 && /ngrok.*(?:bandwidth|requests?|usage|limit|quota)/i.test(raw)) {
    return {
      code: "ngrok_quota_exhausted",
      ngrok_code: null,
      exhausted: true,
      message: NGROK_QUOTA_EXHAUSTED_MSG,
    };
  }
  return null;
}

function loadNgrokUsageStore(nowMs = Date.now()) {
  const month = currentMonthKey(nowMs);
  const empty = {
    month,
    requests: 0,
    outbound_bytes: 0,
    seen_ids: [],
    notified_90: false,
    notified_100: false,
    quota_exhausted: false,
    quota_error_code: null,
    updated_at: null,
  };
  try {
    const raw = JSON.parse(fs.readFileSync(getNgrokUsagePath(), "utf8"));
    if (!raw || typeof raw !== "object" || raw.month !== month) return empty;
    return {
      month,
      requests: Math.max(0, Number(raw.requests) || 0),
      outbound_bytes: Math.max(0, Number(raw.outbound_bytes) || 0),
      seen_ids: Array.isArray(raw.seen_ids) ? raw.seen_ids.slice(-200).map(String) : [],
      notified_90: Boolean(raw.notified_90),
      notified_100: Boolean(raw.notified_100),
      quota_exhausted: Boolean(raw.quota_exhausted),
      quota_error_code: raw.quota_error_code || null,
      updated_at: raw.updated_at || null,
    };
  } catch {
    return empty;
  }
}

function saveNgrokUsageStore(store) {
  const runDir = getRunDir();
  fs.mkdirSync(runDir, { recursive: true });
  const target = getNgrokUsagePath();
  const tmp = `${target}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, target);
}

/**
 * Pure summary calculator for ngrok free-tier monthly estimated usage.
 */
export function buildNgrokUsageSummary(store = {}, nowMs = Date.now()) {
  const month = store?.month || currentMonthKey(nowMs);
  const requests = Math.max(0, Number(store?.requests) || 0);
  const outboundBytes = Math.max(0, Number(store?.outbound_bytes) || 0);
  const requestPct = Math.round((requests / NGROK_FREE_MONTHLY_REQUEST_LIMIT) * 1000) / 10;
  const outboundPct = Math.round((outboundBytes / NGROK_FREE_MONTHLY_OUTBOUND_BYTES) * 1000) / 10;
  const maxPct = Math.max(requestPct, outboundPct);
  const exhausted = Boolean(store?.quota_exhausted) || Boolean(store?.notified_100) || maxPct >= 100;
  const level = exhausted
    ? "exhausted"
    : (maxPct >= 90 ? "critical" : (maxPct >= 70 ? "warn" : "ok"));
  return {
    month,
    estimated: true,
    requests,
    request_limit: NGROK_FREE_MONTHLY_REQUEST_LIMIT,
    request_pct: requestPct,
    outbound_bytes: outboundBytes,
    outbound_limit_bytes: NGROK_FREE_MONTHLY_OUTBOUND_BYTES,
    outbound_pct: outboundPct,
    max_pct: maxPct,
    level,
    quota_exhausted: exhausted,
    quota_error_code: store?.quota_error_code || null,
    updated_at: store?.updated_at || null,
  };
}

/**
 * Merge opaque request samples from ngrok's loopback API (127.0.0.1:4040/api/requests/http).
 * NEVER stores headers, bodies, auth tokens, or query strings — only request id & byte length.
 */
export function mergeNgrokUsageSamples(store, entries = [], nowMs = Date.now()) {
  const month = currentMonthKey(nowMs);
  const next = store && store.month === month
    ? {
        ...store,
        seen_ids: Array.isArray(store.seen_ids) ? [...store.seen_ids] : [],
      }
    : loadNgrokUsageStore(nowMs);
  const seenSet = new Set(next.seen_ids);
  let addedRequests = 0;
  let addedBytes = 0;
  for (const item of Array.isArray(entries) ? entries : []) {
    const id = String(item?.id || "").trim();
    if (!id || seenSet.has(id)) continue;
    seenSet.add(id);
    next.seen_ids.push(id);
    addedRequests += 1;
    const rawRespLen = Number(item?.response?.raw_length ?? item?.response_bytes ?? 0);
    if (Number.isFinite(rawRespLen) && rawRespLen > 0) {
      addedBytes += Math.round(rawRespLen);
    } else if (typeof item?.response?.raw === "string" && item.response.raw.length > 0) {
      // Estimate decoded raw bytes from base64 length without storing payload
      addedBytes += Math.floor((item.response.raw.length * 3) / 4);
    }
  }
  if (next.seen_ids.length > 200) {
    next.seen_ids = next.seen_ids.slice(-200);
  }
  if (addedRequests > 0 || addedBytes > 0) {
    next.requests = (Number(next.requests) || 0) + addedRequests;
    next.outbound_bytes = (Number(next.outbound_bytes) || 0) + addedBytes;
    next.updated_at = new Date(nowMs).toISOString();
  }
  return { store: next, addedRequests, addedBytes, summary: buildNgrokUsageSummary(next, nowMs) };
}

async function maybeNotifyNgrokUsage(store, summary, { notifyFn = notify } = {}) {
  if (process.env.MAC_MCP_DISABLE_NOTIFY === "1") return false;
  let changed = false;
  if (summary.level === "exhausted" && !store.notified_100) {
    store.notified_100 = true;
    store.notified_90 = true;
    changed = true;
    await notifyFn("ngrok 本月额度已用完", `${NGROK_QUOTA_EXHAUSTED_MSG}，请在远程连接页切换到 Cloudflare 或 Tailscale。`).catch(() => {});
  } else if (summary.level === "critical" && !store.notified_90) {
    store.notified_90 = true;
    changed = true;
    await notifyFn(
      "ngrok 免费额度接近上限（估算）",
      `本月估算已用 ${summary.max_pct}%（${summary.requests}/${summary.request_limit} 次请求），建议提前切换其他连接方式。`,
    ).catch(() => {});
  }
  return changed;
}

async function sampleNgrokLocalUsage({ nowMs = Date.now() } = {}) {
  let store = loadNgrokUsageStore(nowMs);
  let mutated = false;
  try {
    const res = await fetch("http://127.0.0.1:4040/api/requests/http?limit=50", {
      signal: AbortSignal.timeout(400),
    });
    if (res.ok) {
      const json = await res.json().catch(() => null);
      const list = Array.isArray(json?.requests) ? json.requests : [];
      const merged = mergeNgrokUsageSamples(store, list, nowMs);
      store = merged.store;
      if (merged.addedRequests > 0 || merged.addedBytes > 0) {
        mutated = true;
      }
    }
  } catch {
    // ngrok 4040 API not listening; return last persisted estimate
  }
  const summary = buildNgrokUsageSummary(store, nowMs);
  if (await maybeNotifyNgrokUsage(store, summary)) {
    mutated = true;
  }
  if (mutated) {
    try { saveNgrokUsageStore(store); } catch {}
  }
  return summary;
}

function markNgrokQuotaExhausted(ngrokCode = null, nowMs = Date.now()) {
  const store = loadNgrokUsageStore(nowMs);
  store.quota_exhausted = true;
  store.quota_error_code = ngrokCode || store.quota_error_code || "ERR_NGROK_727";
  store.updated_at = new Date(nowMs).toISOString();
  try { saveNgrokUsageStore(store); } catch {}
  const summary = buildNgrokUsageSummary(store, nowMs);
  maybeNotifyNgrokUsage(store, summary).then((changed) => {
    if (changed) {
      try { saveNgrokUsageStore(store); } catch {}
    }
  }).catch(() => {});
  return summary;
}

function clearNgrokQuotaExhausted(nowMs = Date.now()) {
  const store = loadNgrokUsageStore(nowMs);
  if (!store.quota_exhausted) return;
  store.quota_exhausted = false;
  store.quota_error_code = null;
  store.updated_at = new Date(nowMs).toISOString();
  try { saveNgrokUsageStore(store); } catch {}
}

function getEffectiveCloudflareProtocol() {
  const raw = String(process.env.MAC_MCP_CF_PROTOCOL || "http2").trim().toLowerCase();
  return raw || "http2";
}

function getEffectivePublicProbeIntervalMs(overrideMs) {
  const raw = overrideMs !== undefined ? Number(overrideMs) : Number(process.env.MAC_MCP_PUBLIC_PROBE_INTERVAL_MS || DEFAULT_PUBLIC_PROBE_INTERVAL_MS);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_PUBLIC_PROBE_INTERVAL_MS;
  return Math.max(30_000, Math.min(24 * 60 * 60 * 1000, Math.round(raw)));
}

function getNgrokLaunchdLabel() {
  return process.env.MAC_MCP_NGROK_LAUNCHD_LABEL?.trim() || "local.macmcp.ngrok";
}

function getNgrokPlistPath() {
  return path.join(homeDir(), "Library", "LaunchAgents", `${getNgrokLaunchdLabel()}.plist`);
}

async function runBashScript(script, args, options = {}) {
  const bash = resolveBash();
  if (!bash) {
    throw unsupportedError(
      "bash-tunnel-scripts",
      process.platform,
      "Windows 隧道脚本需要 Git Bash（安装 Git for Windows）或设置 MAC_MCP_BASH_BIN。",
    );
  }
  return execFileAsync(bash, [script, ...args], options);
}

function tunnelBinaryCandidates(name) {
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || path.join(homeDir(), "AppData", "Local");
    return [
      path.join(localAppData, "Microsoft", "WinGet", "Links", `${name}.exe`),
      `${name}.exe`,
    ];
  }
  return [`/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`];
}

function findBinary(candidates) {
  for (const c of candidates.filter(Boolean)) {
    if (!c.includes("/") && !c.includes("\\")) return c; // bare name: PATH lookup at exec time
    try {
      fs.accessSync(c, fs.constants.X_OK);
      return c;
    } catch {
      // try next
    }
  }
  return null;
}

function isPidAlive(pid) {
  const num = Number(pid);
  if (!Number.isInteger(num) || num <= 1) return false;
  try {
    process.kill(num, 0);
    return true;
  } catch {
    return false;
  }
}

function readPidFile(filePath) {
  try {
    const raw = fs.readFileSync(filePath, "utf8").trim();
    const num = Number(raw);
    return Number.isInteger(num) && num > 1 ? num : null;
  } catch {
    return null;
  }
}

function loadTunnelState() {
  try {
    const raw = JSON.parse(fs.readFileSync(getTunnelStatePath(), "utf8"));
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

/**
 * Normalize an ngrok domain input (e.g. "https://foo.ngrok-free.dev/mcp" -> "foo.ngrok-free.dev").
 * Returns "" for empty input; throws on invalid hostname.
 */
export function normalizeNgrokDomain(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  s = s.replace(/^https?:\/\//i, "").replace(/\/mcp\/?$/i, "").replace(/\/+$/, "");
  if (s.includes("/") || s.includes("?") || s.includes("#") || /\s/.test(s)) {
    throw new Error(`无效的 ngrok 域名: "${raw}"（请填写纯域名，例如 your-domain.ngrok-free.dev）`);
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9.-]*\.[a-zA-Z]{2,}$/.test(s)) {
    throw new Error(`无效的 ngrok 域名格式: "${raw}"（例如 your-domain.ngrok-free.dev）`);
  }
  return s.toLowerCase();
}

/**
 * Normalize a custom public origin / domain input (e.g. "mcp.example.com/mcp" -> "https://mcp.example.com").
 * Returns "" for empty input; throws on invalid URL.
 */
export function normalizeCustomPublicUrl(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s)) {
    s = `https://${s}`;
  }
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    throw new Error(`无效的自定义公网域名: "${raw}"（例如 https://mcp.yourdomain.com）`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("自定义公网地址仅支持 https:// 或 http://");
  }
  if (!parsed.hostname || /\s/.test(parsed.hostname)) {
    throw new Error(`无效的自定义公网域名: "${raw}"`);
  }
  const cleanPath = parsed.pathname.replace(/\/mcp\/?$/i, "").replace(/\/+$/, "");
  return `${parsed.origin}${cleanPath}`;
}

/**
 * Return the user-configured custom public origin when custom domain mode is active.
 */
export function getSavedCustomPublicOrigin() {
  const saved = loadTunnelState();
  if (saved.active_provider === "custom" && typeof saved.custom_public_url === "string" && saved.custom_public_url.trim()) {
    return saved.custom_public_url.trim().replace(/\/+$/, "");
  }
  return "";
}

async function saveTunnelState(state) {
  const runDir = getRunDir();
  await fsp.mkdir(runDir, { recursive: true });
  const target = getTunnelStatePath();
  const tmp = `${target}.tmp.${process.pid}`;
  await fsp.writeFile(tmp, JSON.stringify(state, null, 2), { encoding: "utf8", mode: 0o600 });
  await fsp.rename(tmp, target);
}

async function probeNgrok() {
  const bin = findBinary(tunnelBinaryCandidates("ngrok"));
  const plistExists = fs.existsSync(getNgrokPlistPath());
  let running = false;
  let apiOnline = false;
  let publicUrl = "";
  let targetAddr = "";
  let managedBy = "";

  const pid = readPidFile(path.join(getRunDir(), "ngrok.pid"));
  const pidAlive = Boolean(pid && isPidAlive(pid));

  try {
    const res = await fetch("http://127.0.0.1:4040/api/tunnels", { signal: AbortSignal.timeout(400) });
    if (res.ok) {
      const json = await res.json();
      const hit = (json.tunnels || []).find((t) => typeof t.public_url === "string" && t.public_url.startsWith("https://"));
      if (hit) {
        running = true;
        apiOnline = true;
        publicUrl = hit.public_url.replace(/\/+$/, "");
        targetAddr = String(hit.config?.addr || "");
        managedBy = plistExists ? "launchd" : "pid";
      }
    }
  } catch {
    // ngrok API not listening
  }

  if (!running && pidAlive) {
    running = true;
    managedBy = "pid";
  }

  return {
    provider: "ngrok",
    label: "ngrok",
    installed: Boolean(bin),
    bin: bin || null,
    launchd_plist: plistExists,
    running,
    api_online: apiOnline,
    target_addr: targetAddr,
    managed_by: managedBy,
    public_url: publicUrl,
    mcp_url: publicUrl ? `${publicUrl}/mcp` : "",
  };
}

async function probeCloudflare() {
  const bin = findBinary(tunnelBinaryCandidates("cloudflared"));
  const runDir = getRunDir();
  const pid = readPidFile(path.join(runDir, "cloudflared.pid"));
  const running = Boolean(pid && isPidAlive(pid));
  const protocol = getEffectiveCloudflareProtocol();
  let publicUrl = "";
  let quicFallbackNote = "";
  let quicTimeoutDetected = false;
  if (running) {
    try {
      const log = fs.readFileSync(path.join(runDir, "cloudflared.log"), "utf8");
      const m = log.match(/https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/);
      if (m) publicUrl = m[0];
      if (/failed to dial to edge with quic|QUIC connection failed/i.test(log)) {
        quicTimeoutDetected = true;
        quicFallbackNote = protocol === "http2"
          ? "已默认使用 HTTP/2 连接，避开 QUIC 超时"
          : "检测到 QUIC 连接超时，已自动回退到 HTTP/2";
      }
    } catch {
      // ignore
    }
  }
  return {
    provider: "cloudflare",
    label: "Cloudflare Tunnel",
    installed: Boolean(bin),
    bin: bin || null,
    running,
    pid: running ? pid : null,
    protocol,
    quic_timeout_detected: quicTimeoutDetected,
    ...(quicFallbackNote ? { quic_fallback_note: quicFallbackNote } : {}),
    public_url: publicUrl,
    mcp_url: publicUrl ? `${publicUrl}/mcp` : "",
  };
}

function parseTailscaleJsonOutput(rawText) {
  const s = String(rawText || "");
  const idx = s.indexOf("{");
  if (idx < 0) return null;
  try {
    return JSON.parse(s.slice(idx));
  } catch {
    return null;
  }
}

function parseLoopbackProxyPort(proxyTarget) {
  const raw = String(proxyTarget || "").trim();
  if (!raw) return null;
  const m = raw.match(/^(?:https?:\/\/)?(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)(?:\/|$)/i);
  if (!m) return null;
  const p = Number(m[1]);
  return Number.isInteger(p) && p > 0 && p <= 65535 ? p : null;
}

/**
 * Pure parser for `tailscale funnel status --json` / `tailscale serve status --json` (with text fallback).
 * Inspects port 443's `/` handler proxy target, AllowFunnel flag, and any other routes/ports
 * so watchdog & teardown only manage Cooperation's `/ -> <expectedPort>` route.
 */
export function inspectTailscaleServeConfig({
  funnelJson = null,
  serveJson = null,
  rawText = "",
  expectedPort = Number(process.env.MAC_MCP_PORT || 3847),
} = {}) {
  const portNum = Number(expectedPort) || 3847;
  const pickObj = (a, b) => {
    const aKeys = a && typeof a === "object" ? Object.keys(a) : [];
    const bKeys = b && typeof b === "object" ? Object.keys(b) : [];
    if (aKeys.length && bKeys.length) return { ...b, ...a };
    if (aKeys.length) return a;
    if (bKeys.length) return b;
    return {};
  };

  const hasJson = Boolean((funnelJson && typeof funnelJson === "object") || (serveJson && typeof serveJson === "object"));
  const webObj = pickObj(funnelJson?.Web, serveJson?.Web);
  const allowFunnelObj = pickObj(funnelJson?.AllowFunnel, serveJson?.AllowFunnel);
  const tcpObj = pickObj(funnelJson?.TCP, serveJson?.TCP);

  const webKeys = Object.keys(webObj);
  const hostKey443 =
    webKeys.find((k) => /:443$/.test(k) && allowFunnelObj[k] === true) ||
    webKeys.find((k) => /:443$/.test(k)) ||
    Object.keys(allowFunnelObj).find((k) => /:443$/.test(k) && allowFunnelObj[k] === true) ||
    "";

  const otherWebPorts = webKeys.filter((k) => k !== hostKey443);
  const otherTcpPorts = Object.keys(tcpObj).filter((p) => String(p) !== "443");

  if (hasJson) {
    const webEntry = hostKey443 ? webObj[hostKey443] : null;
    const handlers = webEntry?.Handlers && typeof webEntry.Handlers === "object" ? webEntry.Handlers : {};
    const handlerKeys = Object.keys(handlers);
    const rootHandler = Object.prototype.hasOwnProperty.call(handlers, "/") ? handlers["/"] : null;
    const otherPathsOn443 = handlerKeys.filter((p) => p !== "/");
    const hasOtherPathsOn443 = otherPathsOn443.length > 0;
    const hasOtherPorts = otherWebPorts.length > 0 || otherTcpPorts.length > 0;
    const otherRoutesCount = otherPathsOn443.length + otherWebPorts.length + otherTcpPorts.length;

    const rootProxy = String(rootHandler?.Proxy || "").trim();
    const rootProxyPort = parseLoopbackProxyPort(rootProxy);
    const rootDescriptor = rootProxy || String(rootHandler?.Path || rootHandler?.Text || "").trim();
    const allowFunnel = Boolean(
      (hostKey443 && allowFunnelObj[hostKey443] === true) ||
      Object.entries(allowFunnelObj).some(([k, v]) => /:443$/.test(k) && v === true),
    );

    const dnsName = hostKey443 ? hostKey443.replace(/:\d+$/, "") : "";
    const publicUrl = dnsName && dnsName.includes(".ts.net") ? `https://${dnsName}` : "";
    const hasConfig = Boolean(hostKey443 && (handlerKeys.length > 0 || allowFunnel));
    const mode = !hasConfig ? "off" : (allowFunnel ? "funnel" : "serve");

    return {
      parsedFrom: "json",
      hasConfig,
      hostKey: hostKey443,
      dnsName,
      publicUrl,
      mode,
      funnelActive: mode === "funnel",
      serveActive: mode === "serve",
      allowFunnel,
      hasRootHandler: Boolean(rootHandler),
      rootProxy,
      rootDescriptor,
      rootProxyPort,
      rootMatchesPort: rootProxyPort === portNum,
      otherPathsOn443,
      hasOtherPathsOn443,
      hasOtherPorts,
      hasOtherRoutes: otherRoutesCount > 0,
      otherRoutesCount,
    };
  }

  // Fallback text parser when `--json` is unavailable
  const text = String(rawText || "").trim();
  if (!text || /no serve config/i.test(text)) {
    return {
      parsedFrom: "text",
      hasConfig: false,
      hostKey: "",
      dnsName: "",
      publicUrl: "",
      mode: "off",
      funnelActive: false,
      serveActive: false,
      allowFunnel: false,
      hasRootHandler: false,
      rootProxy: "",
      rootDescriptor: "",
      rootProxyPort: null,
      rootMatchesPort: false,
      otherPathsOn443: [],
      hasOtherPathsOn443: false,
      hasOtherPorts: false,
      hasOtherRoutes: false,
      otherRoutesCount: 0,
    };
  }

  const urlMatch = text.match(/https:\/\/([a-zA-Z0-9.-]+\.ts\.net)(?::(\d+))?/);
  const dnsName = urlMatch && (!urlMatch[2] || urlMatch[2] === "443") ? urlMatch[1] : "";
  const publicUrl = dnsName ? `https://${dnsName}` : "";
  const allowFunnel = /funnel on/i.test(text);
  const rootLineMatch = text.match(/^[|`\s-]*\/\s+proxy\s+(\S+)/im);
  const rootProxy = rootLineMatch ? rootLineMatch[1].trim() : "";
  const rootProxyPort = parseLoopbackProxyPort(rootProxy);
  const otherPathMatches = [...text.matchAll(/^[|`\s-]*(\/[^\s]+)\s+(?:proxy|path|text)\s+/gim)].map((m) => m[1]);
  const hasConfig = Boolean(publicUrl || rootProxy);
  const mode = !hasConfig ? "off" : (allowFunnel ? "funnel" : "serve");

  return {
    parsedFrom: "text",
    hasConfig,
    hostKey: dnsName ? `${dnsName}:443` : "",
    dnsName,
    publicUrl,
    mode,
    funnelActive: mode === "funnel",
    serveActive: mode === "serve",
    allowFunnel,
    hasRootHandler: Boolean(rootProxy),
    rootProxy,
    rootDescriptor: rootProxy,
    rootProxyPort,
    rootMatchesPort: rootProxyPort === portNum,
    otherPathsOn443: otherPathMatches,
    hasOtherPathsOn443: otherPathMatches.length > 0,
    hasOtherPorts: false,
    hasOtherRoutes: otherPathMatches.length > 0,
    otherRoutesCount: otherPathMatches.length,
  };
}

/**
 * Resolve the user's desired Tailscale mode consistently across restore, switch, and watchdog.
 */
export function resolveDesiredTailscaleMode(saved = {}, prefs = {}) {
  if (saved?.tailscale_mode === "serve" || saved?.tailscale_mode === "funnel") {
    return saved.tailscale_mode;
  }
  if (prefs?.tailscale_mode === "serve" || prefs?.tailscale_mode === "funnel") {
    return prefs.tailscale_mode;
  }
  return "funnel";
}

/**
 * Pure evaluator comparing live Tailscale serve/funnel config against desired mode & expectedPort.
 *
 * Boundary for foreign `/` routes:
 * - Missing config, missing `/` route, mode drift (serve <-> funnel on expectedPort), or Cooperation's
 *   own previous `savedManagedPort` -> `shouldHeal: true`.
 * - `/` bound to an unknown foreign port or non-proxy handler (e.g. user manually configured `:8080`)
 *   -> `shouldHeal: false` (`status: "foreign_port"`), preserving the user's manual config with a clear notice.
 */
export function evaluateTailscaleConfigState({
  processInfo = null,
  config = null,
  desiredMode = "funnel",
  expectedPort = Number(process.env.MAC_MCP_PORT || 3847),
  savedManagedPort = null,
} = {}) {
  const modeWanted = desiredMode === "serve" ? "serve" : "funnel";
  const portNum = Number(expectedPort) || 3847;
  const managedPortNum = Number(savedManagedPort) || null;
  const modeLabel = modeWanted === "funnel" ? "Funnel" : "Tailscale 私有组网";

  const cfg = config || processInfo?.config || null;

  // Backward-compatibility for lightweight test mocks that only pass `{ running, public_url }`
  if (!cfg && processInfo) {
    const hasExplicitMode =
      typeof processInfo.funnel_active === "boolean" ||
      typeof processInfo.serve_active === "boolean" ||
      (typeof processInfo.mode === "string" && processInfo.mode !== "");
    const hasExplicitPort =
      processInfo.root_proxy_port !== undefined ||
      typeof processInfo.root_matches_port === "boolean";
    if (!hasExplicitMode && !hasExplicitPort) {
      if (processInfo.running) {
        return { status: "ok", shouldHeal: false, reasonLabel: "", recoveryMessage: "" };
      }
      return {
        status: "missing_config",
        shouldHeal: true,
        reasonLabel: `${modeLabel} 配置缺失`,
        recoveryMessage: `${modeLabel} 配置丢失，已自动恢复`,
      };
    }
    // Synthesize minimal config from explicit fields on processInfo
    const actualMode = processInfo.mode || (processInfo.funnel_active ? "funnel" : (processInfo.serve_active ? "serve" : "off"));
    const rootPort = processInfo.root_proxy_port !== undefined ? processInfo.root_proxy_port : null;
    const rootMatches = typeof processInfo.root_matches_port === "boolean"
      ? processInfo.root_matches_port
      : (rootPort !== null ? rootPort === portNum : Boolean(processInfo.running));
    const hasRoot = rootPort !== null || Boolean(processInfo.root_proxy) || Boolean(processInfo.running);
    return evaluateTailscaleConfigState({
      config: {
        hasConfig: Boolean(processInfo.running || actualMode !== "off"),
        mode: actualMode,
        funnelActive: actualMode === "funnel",
        serveActive: actualMode === "serve",
        allowFunnel: actualMode === "funnel",
        hasRootHandler: hasRoot,
        rootProxy: String(processInfo.root_proxy || (rootPort ? `http://127.0.0.1:${rootPort}` : "")),
        rootDescriptor: String(processInfo.root_proxy || (rootPort ? `http://127.0.0.1:${rootPort}` : "")),
        rootProxyPort: rootPort,
        rootMatchesPort: rootMatches,
      },
      desiredMode: modeWanted,
      expectedPort: portNum,
      savedManagedPort: managedPortNum,
    });
  }

  if (!cfg || !cfg.hasConfig || cfg.mode === "off") {
    return {
      status: "missing_config",
      shouldHeal: true,
      reasonLabel: `${modeLabel} 配置缺失`,
      recoveryMessage: `${modeLabel} 配置丢失，已自动恢复`,
    };
  }

  if (!cfg.hasRootHandler) {
    return {
      status: "missing_root_route",
      shouldHeal: true,
      reasonLabel: `${modeLabel} 根路径 / 代理缺失`,
      recoveryMessage: `${modeLabel} 配置丢失，已自动恢复`,
    };
  }

  const rootMatches = cfg.rootProxyPort !== null
    ? cfg.rootProxyPort === portNum
    : Boolean(cfg.rootMatchesPort);

  if (!rootMatches) {
    // Only auto-overwrite `/` when it still points to Cooperation's own previous port
    if (managedPortNum && cfg.rootProxyPort === managedPortNum && managedPortNum !== portNum) {
      return {
        status: "stale_managed_port",
        shouldHeal: true,
        reasonLabel: `${modeLabel} 根路径 / 仍指向旧端口 :${managedPortNum}（应为 :${portNum}）`,
        recoveryMessage: `${modeLabel} 代理端口已自动恢复至 :${portNum}`,
      };
    }
    const targetDesc = cfg.rootDescriptor || cfg.rootProxy || "其他服务";
    return {
      status: "foreign_port",
      shouldHeal: false,
      foreignProxy: targetDesc,
      foreignPort: cfg.rootProxyPort,
      reasonLabel: `根路径 / 正代理到其他目标（${targetDesc}）`,
      skipMessage: `检测到 Tailscale 根路径 / 当前代理到其他目标（${targetDesc}），为避免误伤手动配置已跳过自动覆盖；如需切回本机 MCP（:${portNum}），请在网络连接页手动点击应用。`,
    };
  }

  if (cfg.mode !== modeWanted) {
    return {
      status: "mode_mismatch",
      shouldHeal: true,
      reasonLabel: modeWanted === "funnel"
        ? "Funnel 公网模式未开启（当前仅私有组网）"
        : "当前处于公网 Funnel 模式（期望为私有组网）",
      recoveryMessage: modeWanted === "funnel"
        ? "Funnel 配置丢失，已自动恢复"
        : "Tailscale 私有组网模式已自动恢复",
    };
  }

  return { status: "ok", shouldHeal: false, reasonLabel: "", recoveryMessage: "" };
}

async function probeTailscale(expectedPort = Number(process.env.MAC_MCP_PORT || 3847)) {
  const bin = findBinary([
    ...tunnelBinaryCandidates("tailscale"),
    ...(process.platform === "darwin"
      ? ["/Applications/Tailscale.app/Contents/MacOS/Tailscale"]
      : []),
  ]);
  let running = false;
  let serveActive = false;
  let funnelActive = false;
  let mode = "off";
  let publicUrl = "";
  let dnsName = "";
  let machineName = "";
  let keyExpiryIso = "";
  let relayed = false;
  let detail = "";
  let config = null;
  let probeError = "";
  const edition = !bin
    ? "unknown"
    : (String(bin).includes("/Applications/Tailscale.app/")
        ? "standalone"
        : "oss");
  if (bin) {
    const [serveRes, funnelRes, statusRes] = await Promise.all([
      execFileAsync(bin, ["serve", "status", "--json"], { timeout: 3500 }).catch((err) => ({ stdout: err?.stdout || "", stderr: err?.stderr || "", error: err })),
      execFileAsync(bin, ["funnel", "status", "--json"], { timeout: 3500 }).catch((err) => ({ stdout: err?.stdout || "", stderr: err?.stderr || "", error: err })),
      execFileAsync(bin, ["status", "--json"], { timeout: 3500 }).catch(() => ({ stdout: "" })),
    ]);

    const statusJson = parseTailscaleJsonOutput(statusRes?.stdout);
    if (statusJson?.Self) {
      dnsName = String(statusJson.Self.DNSName || "").replace(/\.$/, "").trim();
      machineName = String(statusJson.Self.HostName || "").trim();
      keyExpiryIso = String(statusJson.Self.KeyExpiry || "").trim();
      relayed = Boolean(statusJson.Self.Relay && !statusJson.Self.CurAddr);
    }

    const serveJson = parseTailscaleJsonOutput(serveRes?.stdout);
    const funnelJson = parseTailscaleJsonOutput(funnelRes?.stdout);
    const rawText = String(funnelRes?.stdout || serveRes?.stdout || "").trim();

    if (!serveJson && !funnelJson && serveRes?.error && funnelRes?.error) {
      probeError = String(funnelRes.stderr || serveRes.stderr || funnelRes.error?.message || "无法读取 Tailscale 状态").trim().slice(0, 180);
    }

    config = inspectTailscaleServeConfig({ funnelJson, serveJson, rawText, expectedPort });
    if (config.dnsName && !dnsName) dnsName = config.dnsName;
    if (config.publicUrl) publicUrl = config.publicUrl;
    if (config.hasConfig) {
      running = true;
      mode = config.mode;
      funnelActive = config.funnelActive;
      serveActive = config.serveActive;
      detail = `${mode}:${publicUrl || dnsName}${config.rootProxy ? ` -> ${config.rootProxy}` : ""}`;
    } else {
      detail = probeError || rawText.slice(0, 180);
    }
  }
  return {
    provider: "tailscale",
    label: funnelActive ? "Tailscale 公网直连 (Funnel)" : (serveActive ? "Tailscale 私有组网" : "Tailscale"),
    installed: Boolean(bin),
    bin: bin || null,
    edition,
    running,
    mode,
    serve_active: serveActive,
    funnel_active: funnelActive,
    dns_name: dnsName,
    machine_name: machineName,
    key_expiry_iso: keyExpiryIso,
    relayed,
    public_url: publicUrl,
    mcp_url: publicUrl ? `${publicUrl}/mcp` : "",
    root_proxy: config?.rootProxy || "",
    root_proxy_port: config?.rootProxyPort ?? null,
    root_matches_port: Boolean(config?.rootMatchesPort),
    has_other_routes: Boolean(config?.hasOtherRoutes),
    config,
    ...(probeError ? { probe_error: probeError } : {}),
    detail,
  };
}

const LOOPBACK_HOST = ["127", "0", "0", "1"].join(".");
const PUBLIC_PROBE_TTL_MS = 10_000;
const publicProbeCache = new Map();

function loopbackOrigin(port) {
  return ["http:", "", `${LOOPBACK_HOST}:${port}`].join("/");
}

/**
 * Probe local mac-mcp-server health on 127.0.0.1:<port>/health (loopback, ~1-5ms).
 */
export async function probeLocalMcp(port = Number(process.env.MAC_MCP_PORT || 3847)) {
  const runDir = getRunDir();
  const pid = readPidFile(path.join(runDir, "mcp.pid"));
  const pidAlive = Boolean(pid && isPidAlive(pid));
  const logPath = path.join(runDir, "mcp.log");
  const t0 = Date.now();
  try {
    const res = await fetch(`${loopbackOrigin(port)}/health`, { signal: AbortSignal.timeout(350) });
    const latencyMs = Date.now() - t0;
    if (res.ok) {
      let serverName = "";
      try {
        const json = await res.json();
        serverName = String(json?.server || json?.name || json?.service || "").trim();
      } catch {
        // plain text health response is also acceptable
      }
      return {
        port,
        healthy: true,
        pid_alive: pidAlive,
        pid: pidAlive ? pid : null,
        latency_ms: latencyMs,
        server_name: serverName || null,
        error: null,
        log_path: logPath,
        log_tail: "",
      };
    }
    return {
      port,
      healthy: false,
      pid_alive: pidAlive,
      pid: pidAlive ? pid : null,
      latency_ms: latencyMs,
      server_name: null,
      error: `HTTP ${res.status}`,
      log_path: logPath,
      log_tail: tailFileSafe(logPath, 260),
    };
  } catch (err) {
    return {
      port,
      healthy: false,
      pid_alive: pidAlive,
      pid: pidAlive ? pid : null,
      latency_ms: null,
      server_name: null,
      error: err?.name === "TimeoutError" ? "响应超时" : (pidAlive ? "进程存在但端口未就绪" : "服务未监听"),
      log_path: logPath,
      log_tail: tailFileSafe(logPath, 260),
    };
  }
}

function clearPublicProbeCache(publicUrl = "") {
  const clean = String(publicUrl || "").trim().replace(/\/+$/, "");
  if (clean) publicProbeCache.delete(clean);
  else publicProbeCache.clear();
}

async function probePublicViaCurl(healthUrl, timeoutSec = 4) {
  if (process.platform === "win32") return null;
  const curlBin = findBinary(["/usr/bin/curl", "/opt/homebrew/bin/curl", "/usr/local/bin/curl"]);
  if (!curlBin) return null;
  const t0 = Date.now();
  try {
    const { stdout } = await execFileAsync(
      curlBin,
      [
        "-sS",
        "-i",
        "-w", "\n__GC_HTTP_CODE__:%{http_code}",
        "--max-time", String(timeoutSec),
        "-H", "ngrok-skip-browser-warning: 1",
        healthUrl,
      ],
      { timeout: (timeoutSec + 1) * 1000, maxBuffer: 64 * 1024 },
    );
    const text = String(stdout || "");
    const markerIdx = text.lastIndexOf("\n__GC_HTTP_CODE__:");
    const code = markerIdx >= 0 ? Number(text.slice(markerIdx + "\n__GC_HTTP_CODE__:".length).trim()) : 0;
    const rawResp = markerIdx >= 0 ? text.slice(0, Math.min(markerIdx, 2048)) : "";
    if (Number.isInteger(code) && code >= 100 && code < 600) {
      const ok = code >= 200 && code < 300;
      const classified = ok ? null : classifyNgrokError(code, rawResp);
      return {
        probed: true,
        ok,
        http_status: code,
        latency_ms: Date.now() - t0,
        error: ok ? null : (classified?.message || `HTTP ${code}`),
        ...(classified ? { error_code: classified.code, ngrok_error_code: classified.ngrok_code } : {}),
        checked_at: new Date().toISOString(),
      };
    }
  } catch {
    // curl fallback also failed
  }
  return null;
}

function safeNormalizeNgrokDomain(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  try {
    return normalizeNgrokDomain(s);
  } catch {
    return "";
  }
}

export async function probePublicTunnelHealth(publicUrl, { force = false, timeoutMs = 4500, ttlMs = null } = {}) {
  const clean = String(publicUrl || "").trim().replace(/\/+$/, "");
  if (!clean || !/^https?:\/\//i.test(clean)) return null;
  const isNgrokUrl = /\.ngrok(?:-free)?\.(?:dev|app|io)\b/i.test(clean);
  const now = Date.now();
  const effectiveTtlMs = ttlMs !== null ? Number(ttlMs)
      : (isNgrokUrl ? getEffectivePublicProbeIntervalMs() : Math.min(getEffectivePublicProbeIntervalMs(), 60_000));
  const cached = publicProbeCache.get(clean);
  const cachedTtlMs =
    cached?.result && !cached.result.ok && cached.result.error_code !== "ngrok_quota_exhausted"
      ? Math.min(effectiveTtlMs, 3000)
      : effectiveTtlMs;
  if (!force && cached && now - cached.checkedAt < cachedTtlMs) {
    return cached.result;
  }
  const healthUrl = `${clean}/health`;
  const t0 = Date.now();
  let result;
  try {
    const res = await fetch(healthUrl, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "ngrok-skip-browser-warning": "1" },
    });
    const latencyMs = Date.now() - t0;
    let bodyOk = res.ok;
    let classified = null;
    if (res.ok) {
      const json = await res.json().catch(() => null);
      bodyOk = json?.ok === true;
      if (bodyOk && isNgrokUrl) clearNgrokQuotaExhausted(now);
    } else {
      const headerErr = res.headers?.get?.("ngrok-error-code") || "";
      const bodySnippet = await res.text().then((t) => String(t || "").slice(0, 2048)).catch(() => "");
      classified = classifyNgrokError(res.status, `${headerErr}\n${bodySnippet}`);
      if (classified?.exhausted) {
        markNgrokQuotaExhausted(classified.ngrok_code, now);
      }
    }
    result = {
      probed: true,
      ok: bodyOk,
      http_status: res.status,
      latency_ms: latencyMs,
      error: bodyOk ? null : (classified?.message || (res.ok ? "公网返回非 MCP 健康页（可能为网关拦截页）" : `HTTP ${res.status}`)),
      ...(classified ? { error_code: classified.code, ngrok_error_code: classified.ngrok_code } : {}),
      checked_at: new Date().toISOString(),
    };
  } catch (err) {
    const curlFallback = await probePublicViaCurl(healthUrl, Math.max(2, Math.round(timeoutMs / 1000)));
    if (curlFallback) {
      if (curlFallback.ok && isNgrokUrl) clearNgrokQuotaExhausted(now);
      else if (curlFallback.error_code === "ngrok_quota_exhausted") {
        markNgrokQuotaExhausted(curlFallback.ngrok_error_code, now);
      }
      result = curlFallback;
    } else {
      result = {
        probed: true,
        ok: false,
        http_status: null,
        latency_ms: Date.now() - t0,
        error: err?.name === "TimeoutError" ? "公网探测超时" : (err?.cause?.code || err?.message || "公网不可达"),
        checked_at: new Date().toISOString(),
      };
    }
  }
  publicProbeCache.set(clean, { checkedAt: now, result });
  return result;
}

const PROVIDER_LABELS = {
  ngrok: "ngrok",
  cloudflare: "Cloudflare Tunnel",
  tailscale: "Tailscale Funnel",
  custom: "自定义域名",
  off: "未开启",
};

function buildTunnelLayer({
  activeProvider,
  publicUrl = "",
  mcpUrl = "",
  starting = false,
  lastError = "",
  lastErrorCode = null,
  publicProbe = null,
  sessionConfirmed = false,
}) {
  const provider = activeProvider || "off";
  const label = PROVIDER_LABELS[provider] || provider;
  let state = "off";
  let effectiveProbeOk = publicProbe ? Boolean(publicProbe.ok) : null;
  let effectiveProbeError = publicProbe?.error || lastError || null;
  let effectiveErrorCode = publicProbe?.error_code || lastErrorCode || null;
  let probeNote = null;

  if (provider === "off") {
    state = "off";
  } else if (starting) {
    state = "connecting";
  } else if (effectiveErrorCode === "ngrok_quota_exhausted") {
    state = "disconnected";
    effectiveProbeOk = false;
    effectiveProbeError = NGROK_QUOTA_EXHAUSTED_MSG;
  } else if (lastError) {
    state = "disconnected";
  } else if (publicProbe?.probed) {
    if (publicProbe.ok) {
      state = "connected";
    } else if (sessionConfirmed && publicProbe.http_status === null) {
      // ngrok's local 4040 API confirms an active edge tunnel targeting local :3847
      // and local :3847 is healthy; only our local loopback fetch timed out (typical
      // behind macOS system proxies). Do not report a false red disconnection.
      state = "connected";
      effectiveProbeOk = true;
      effectiveProbeError = null;
      probeNote = "隧道在线（按 ngrok 会话确认连通）";
    } else {
      state = "disconnected";
    }
  } else if (provider === "custom") {
    state = publicUrl ? "unknown" : "disconnected";
  } else if (publicUrl) {
    state = "connected";
  } else {
    state = "disconnected";
  }

  return {
    provider,
    label,
    state,
    public_url: publicUrl,
    mcp_url: mcpUrl,
    probed: Boolean(publicProbe?.probed),
    probe_ok: effectiveProbeOk,
    probe_http_status: publicProbe?.http_status ?? null,
    probe_latency_ms: publicProbe?.latency_ms ?? null,
    probe_error: effectiveProbeError,
    ...(effectiveErrorCode ? { error_code: effectiveErrorCode } : {}),
    ...(publicProbe?.ngrok_error_code ? { ngrok_error_code: publicProbe.ngrok_error_code } : {}),
    ...(probeNote ? { probe_note: probeNote } : {}),
    checked_at: publicProbe?.checked_at || null,
  };
}

/**
 * Three-layer health attribution model:
 * 1) local_mcp (127.0.0.1:3847/health)
 * 2) tunnel_process (ngrok 4040 API / cloudflared PID / tailscale status)
 * 3) public_endpoint (low-frequency external URL health check)
 */
export function buildHealthLayers(localMcp, processInfo, tunnelLayer) {
  const provider = tunnelLayer?.provider || "off";
  const localLayer = localMcp
    ? {
        ok: Boolean(localMcp.healthy),
        state: localMcp.healthy ? "ok" : "down",
        label: "本地 MCP",
        detail: localMcp.healthy
          ? `127.0.0.1:${localMcp.port || 3847}${typeof localMcp.latency_ms === "number" ? ` · ${localMcp.latency_ms}ms` : ""}`
          : (localMcp.error || `127.0.0.1:${localMcp.port || 3847} 未响应`),
      }
    : {
        ok: null,
        state: "checking",
        label: "本地 MCP",
        detail: "待检测",
      };

  let processLayer;
  if (provider === "off") {
    processLayer = { ok: null, state: "off", label: "隧道进程", detail: "未开启" };
  } else if (provider === "custom") {
    processLayer = { ok: null, state: "external", label: "隧道进程", detail: "外部反代托管" };
  } else if (tunnelLayer?.state === "connecting") {
    processLayer = { ok: null, state: "checking", label: "隧道进程", detail: `${tunnelLayer.label} 启动中…` };
  } else if (processInfo?.running) {
    processLayer = {
      ok: true,
      state: "ok",
      label: "隧道进程",
      detail: processInfo.api_online
        ? `${tunnelLayer.label} 在线（本机 4040 API 正常）`
        : `${tunnelLayer.label} 运行中`,
    };
  } else {
    processLayer = {
      ok: false,
      state: "down",
      label: "隧道进程",
      detail: `${tunnelLayer.label} 进程未运行`,
    };
  }

  let publicLayer;
  if (provider === "off") {
    publicLayer = { ok: null, state: "off", label: "对外地址", detail: "仅本地模式" };
  } else if (tunnelLayer?.error_code === "ngrok_quota_exhausted") {
    publicLayer = { ok: false, state: "quota_exhausted", label: "对外地址", detail: NGROK_QUOTA_EXHAUSTED_MSG };
  } else if (tunnelLayer?.state === "connected") {
    publicLayer = {
      ok: true,
      state: "ok",
      label: "对外地址",
      detail: tunnelLayer.probe_note || (tunnelLayer.probed
        ? `已连通${typeof tunnelLayer.probe_latency_ms === "number" ? ` · ${tunnelLayer.probe_latency_ms}ms` : ""}`
        : "已就绪（每 12 小时低频巡检）"),
    };
  } else if (tunnelLayer?.state === "connecting") {
    publicLayer = { ok: null, state: "checking", label: "对外地址", detail: "等待分配地址…" };
  } else if (tunnelLayer?.state === "unknown") {
    publicLayer = { ok: null, state: "unknown", label: "对外地址", detail: "待低频探测" };
  } else {
    publicLayer = {
      ok: false,
      state: "down",
      label: "对外地址",
      detail: tunnelLayer?.probe_error || "公网地址不可达",
    };
  }

  return {
    local_mcp: localLayer,
    tunnel_process: processLayer,
    public_endpoint: publicLayer,
  };
}

function buildConnectivitySummary(localMcp, tunnelLayer, healthLayers = null) {
  if (localMcp && !localMcp.healthy) {
    return {
      status: "local_down",
      broken_layer: "local_mcp",
      label: "本地 MCP 未启动",
      detail: localMcp.error || `${LOOPBACK_HOST}:${localMcp.port} 未响应`,
    };
  }
  if (tunnelLayer?.error_code === "ngrok_quota_exhausted") {
    return {
      status: "quota_exhausted",
      broken_layer: "public_endpoint",
      label: "ngrok 额度已用完",
      detail: NGROK_QUOTA_EXHAUSTED_MSG,
    };
  }
  if (healthLayers?.tunnel_process?.state === "down") {
    return {
      status: "process_down",
      broken_layer: "tunnel_process",
      label: "仅本地 · 隧道进程未运行",
      detail: healthLayers.tunnel_process.detail || `${tunnelLayer.label} 进程已退出`,
    };
  }
  if (tunnelLayer.state === "connected") {
    return {
      status: "ready",
      broken_layer: null,
      label: "MCP 就绪",
      detail: `本地 :${localMcp?.port || 3847} 与公网隧道（${tunnelLayer.label}）均已连通`,
    };
  }
  if (tunnelLayer.state === "connecting") {
    return {
      status: "tunnel_connecting",
      broken_layer: null,
      label: "仅本地 · 隧道连接中",
      detail: `本地 :${localMcp?.port || 3847} 运行中，正在等待 ${tunnelLayer.label} 建立公网连接`,
    };
  }
  if (tunnelLayer.state === "disconnected") {
    return {
      status: "tunnel_error",
      broken_layer: "public_endpoint",
      label: "仅本地 · 对外地址未通",
      detail: tunnelLayer.probe_error || `${tunnelLayer.label} 公网不可达，Gemini 云端无法访问本机`,
    };
  }
  return {
    status: "local_only",
    broken_layer: null,
    label: "仅本地在线",
    detail: tunnelLayer.provider === "custom"
      ? "已配置自定义域名，等待公网可达性探测"
      : "本地 MCP 运行中，未开启公网隧道（Gemini 云端需隧道才可调用）",
  };
}

/**
 * Inspect installation and live running status of ngrok, Cloudflare Quick Tunnel, and Tailscale Funnel.
 */
export async function getTunnelStatus({
  port = Number(process.env.MAC_MCP_PORT || 3847),
  probePublic = false,
  forceProbe = false,
} = {}) {
  const [ngrok, cloudflare, tailscale, localMcp] = await Promise.all([
    probeNgrok(),
    probeCloudflare(),
    probeTailscale(port),
    probeLocalMcp(port),
  ]);
  const saved = loadTunnelState();
  const savedNgrokDomain =
    safeNormalizeNgrokDomain(saved.ngrok_domain) ||
    safeNormalizeNgrokDomain(process.env.MAC_MCP_NGROK_DOMAIN) ||
    "";
  const savedCustomPublicUrl =
    (typeof saved.custom_public_url === "string" ? saved.custom_public_url.trim() : "") ||
    process.env.MAC_MCP_PUBLIC_URL?.trim()?.replace(/\/+$/, "") ||
    "";

  const custom = {
    provider: "custom",
    label: "自定义域名",
    installed: true,
    running: saved.active_provider === "custom" && Boolean(savedCustomPublicUrl),
    public_url: savedCustomPublicUrl,
    mcp_url: savedCustomPublicUrl ? `${savedCustomPublicUrl}/mcp` : "",
  };

  const runningList = [tailscale, custom, cloudflare, ngrok].filter((p) => p.running);
  const preferred =
    runningList.find((p) => p.provider === saved.active_provider) ||
    runningList[0] ||
    null;

  let persistedUrl = "";
  try {
    persistedUrl = fs.readFileSync(getPublicUrlPath(), "utf8").trim();
  } catch {
    // ignore
  }

  const ngrokUsage = ngrok.installed || saved.active_provider === "ngrok"
    ? await sampleNgrokLocalUsage()
    : null;
  const ngrokExhausted = Boolean(ngrokUsage?.quota_exhausted || saved.error_code === "ngrok_quota_exhausted");

  const savedProvider = typeof saved.active_provider === "string" ? saved.active_provider.trim().toLowerCase() : "";
  const userDisabled = saved.user_disabled === true;
  let fallbackSavedProvider = "";
  if (!preferred && !userDisabled) {
    if (savedProvider === "ngrok" || savedProvider === "cloudflare" || savedProvider === "tailscale" || savedProvider === "custom") {
      fallbackSavedProvider = savedProvider;
    } else if (!savedProvider) {
      // Never blindly default to ngrok when active_provider is unset:
      // prefer stable zero-quota options (Tailscale / Custom) over ngrok, and skip exhausted ngrok.
      if (tailscale.installed && (tailscale.dns_name || tailscale.public_url)) {
        fallbackSavedProvider = "tailscale";
      } else if (savedCustomPublicUrl) {
        fallbackSavedProvider = "custom";
      } else if (savedNgrokDomain && ngrok.installed && !ngrokExhausted) {
        fallbackSavedProvider = "ngrok";
      }
    }
  }

  const activeProvider = preferred ? preferred.provider : (fallbackSavedProvider || "off");
  const activePublicUrl = preferred?.public_url || "";
  const activeMcpUrl =
    preferred?.mcp_url ||
    (preferred ? persistedUrl : (activeProvider === "ngrok" && savedNgrokDomain ? `https://${savedNgrokDomain}/mcp` : ""));
  const publicProbe =
    probePublic && activePublicUrl
      ? await probePublicTunnelHealth(activePublicUrl, { force: forceProbe })
      : null;
  const ngrokTargetsPort = !ngrok.target_addr || ngrok.target_addr.includes(String(port));
  const sessionConfirmed = Boolean(
    activeProvider === "ngrok" &&
    ngrok.api_online &&
    ngrokTargetsPort &&
    localMcp?.healthy,
  );
  const savedErrorCode = publicProbe?.ok
    ? null
    : (publicProbe?.error_code || saved.error_code || (ngrokUsage?.quota_exhausted && activeProvider === "ngrok" ? "ngrok_quota_exhausted" : null));
  const savedSelfHeal =
    saved.self_heal && typeof saved.self_heal === "object" && activeProvider !== "off" && (!saved.active_provider || saved.active_provider === activeProvider)
      ? saved.self_heal
      : null;
  const tsSelfHealError =
    activeProvider === "tailscale" && savedSelfHeal && (savedSelfHeal.status === "failed" || savedSelfHeal.status === "paused" || savedSelfHeal.status === "foreign_port")
      ? (savedSelfHeal.message || saved.last_error || "")
      : "";
  const tunnelLayer = buildTunnelLayer({
    activeProvider,
    publicUrl: activePublicUrl,
    mcpUrl: activeMcpUrl,
    starting: false,
    lastError: !preferred && fallbackSavedProvider
      ? (saved.last_error || "隧道未运行")
      : (savedErrorCode === "ngrok_quota_exhausted" ? NGROK_QUOTA_EXHAUSTED_MSG : tsSelfHealError),
    lastErrorCode: savedErrorCode,
    publicProbe,
    sessionConfirmed,
  });
  if (activeProvider === "tailscale" && tailscale?.label) {
    tunnelLayer.label = tailscale.label;
  }
  const activeProcessInfo = activeProvider === "ngrok"
    ? ngrok
    : (activeProvider === "cloudflare" ? cloudflare : (activeProvider === "tailscale" ? tailscale : null));
  const healthLayers = buildHealthLayers(localMcp, activeProcessInfo, tunnelLayer);
  const connectivity = buildConnectivitySummary(localMcp, tunnelLayer, healthLayers);
  const lastVerifiedAt = (publicProbe?.ok ? publicProbe.checked_at : null)
    || (activePublicUrl && publicProbeCache.get(activePublicUrl.replace(/\/+$/, ""))?.result?.ok
        ? publicProbeCache.get(activePublicUrl.replace(/\/+$/, "")).result.checked_at
        : null)
    || (saved.last_verified_at && saved.public_url === activePublicUrl ? saved.last_verified_at : null);

  return {
    ok: true,
    platform: process.platform,
    bash_scripts_available: Boolean(resolveBash()),
    active_provider: activeProvider,
    tailscale_mode: tailscale?.mode && tailscale.mode !== "off" ? tailscale.mode : (saved.tailscale_mode || "serve"),
    user_disabled: userDisabled,
    public_url: activePublicUrl,
    mcp_url: activeMcpUrl,
    last_verified_at: lastVerifiedAt,
    ngrok_domain: savedNgrokDomain,
    custom_public_url: savedCustomPublicUrl,
    running_providers: runningList.map((p) => p.provider),
    providers: { ngrok, cloudflare, tailscale, custom },
    oauth_persistence: getOAuthPersistenceStatus(),
    local_mcp: localMcp,
    tunnel_layer: tunnelLayer,
    health_layers: healthLayers,
    connectivity,
    ...(savedSelfHeal ? { self_heal: savedSelfHeal } : {}),
    ...(ngrokUsage ? { ngrok_usage: ngrokUsage } : {}),
    public_probe_interval_ms: getEffectivePublicProbeIntervalMs(),
    updated_at: saved.updated_at || null,
  };
}

let switchSeq = 0;

function tailFileSafe(filePath, maxChars = 400) {
  try {
    const text = fs.readFileSync(filePath, "utf8").trim();
    if (!text) return "";
    return text.length > maxChars ? text.slice(-maxChars) : text;
  } catch {
    return "";
  }
}

async function isLocalMcpHealthy(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(200) });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Ensure the local OAuth MCP server is running on `port` using the EXACT
 * current Node 22+ executable (`process.execPath`), never falling back to a
 * stale system `node` on PATH. Spawns detached in ~2-5ms.
 */
export async function ensureLocalMcpServer(port = Number(process.env.MAC_MCP_PORT || 3847)) {
  if (await isLocalMcpHealthy(port)) return { started: false, alreadyRunning: true };
  const runDir = getRunDir();
  await fsp.mkdir(runDir, { recursive: true });
  const pidFile = path.join(runDir, "mcp.pid");
  const existingPid = readPidFile(pidFile);
  if (existingPid && isPidAlive(existingPid)) {
    // Already booting — give it a tiny check rather than double-spawning
    return { started: false, alreadyRunning: true, pid: existingPid };
  }
  const logFile = path.join(runDir, "mcp.log");
  const entryJs = path.join(PROJECT_ROOT, "src", "index.js");
  const outFd = fs.openSync(logFile, "w");
  const child = spawn(process.execPath, [entryJs, "--oauth", "--port", String(port)], {
    detached: true,
    stdio: ["ignore", outFd, outFd],
    env: {
      ...process.env,
      MAC_MCP_PORT: String(port),
      MAC_MCP_NODE_BIN: process.execPath,
    },
  });
  child.unref();
  fs.closeSync(outFd);
  await fsp.writeFile(pidFile, `${child.pid}\n`, "utf8");
  return { started: true, pid: child.pid, logFile };
}

async function stopNgrokOnly() {
  const runDir = getRunDir();
  const pidFile = path.join(runDir, "ngrok.pid");
  const pid = readPidFile(pidFile);
  let killed = false;
  if (pid && isPidAlive(pid)) {
    try { process.kill(pid, "SIGTERM"); killed = true; } catch {}
  }
  await fsp.unlink(pidFile).catch(() => {});

  const uid = typeof process.getuid === "function" ? process.getuid() : null;
  if (process.platform === "darwin" && uid !== null && fs.existsSync(getNgrokPlistPath())) {
    await execFileAsync("/bin/launchctl", ["bootout", `gui/${uid}/${getNgrokLaunchdLabel()}`], {
      timeout: 1500,
    }).catch(() => {});
  }
  // If we killed a PID, wait briefly (max 150ms) for port 4040 / process exit so restart doesn't race
  if (killed && pid) {
    for (let i = 0; i < 6; i += 1) {
      if (!isPidAlive(pid)) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    if (isPidAlive(pid)) {
      try { process.kill(pid, "SIGKILL"); } catch {}
    }
  }
}

async function stopCloudflareOnly() {
  const pidFile = path.join(getRunDir(), "cloudflared.pid");
  const pid = readPidFile(pidFile);
  if (pid && isPidAlive(pid)) {
    try { process.kill(pid, "SIGTERM"); } catch {}
  }
  await fsp.unlink(pidFile).catch(() => {});
}

export async function stopTailscaleOnly(
  expectedPort = Number(process.env.MAC_MCP_PORT || 3847),
  { binOverride = null, execFn = execFileAsync } = {},
) {
  const bin = binOverride || findBinary([
    ...tunnelBinaryCandidates("tailscale"),
    ...(process.platform === "darwin"
      ? ["/Applications/Tailscale.app/Contents/MacOS/Tailscale"]
      : []),
  ]);
  // Zero-cost skip when Tailscale is not installed (avoids spawning bash on every switch!)
  if (!bin) return { stopped: false, reason: "not_installed" };

  // Non-destructive port-ownership guard:
  // Inspect `tailscale serve status --json` and `funnel status --json` via structured JSON parsing.
  // Fail closed if status cannot be read, and skip teardown if `/` proxies a foreign port/target.
  let cfg;
  try {
    const [serveRes, funnelRes] = await Promise.all([
      execFn(bin, ["serve", "status", "--json"], { timeout: 2500 }).catch((err) => ({ stdout: err?.stdout || "", error: err })),
      execFn(bin, ["funnel", "status", "--json"], { timeout: 2500 }).catch((err) => ({ stdout: err?.stdout || "", error: err })),
    ]);
    const serveJson = parseTailscaleJsonOutput(serveRes?.stdout);
    const funnelJson = parseTailscaleJsonOutput(funnelRes?.stdout);
    const rawText = String(funnelRes?.stdout || serveRes?.stdout || "").trim();
    if (!serveJson && !funnelJson && serveRes?.error && funnelRes?.error && !/no serve config/i.test(rawText)) {
      console.error("[tunnel] stopTailscaleOnly skipped: unable to inspect Tailscale serve/funnel config safely");
      return { stopped: false, reason: "status_unavailable" };
    }
    cfg = inspectTailscaleServeConfig({ funnelJson, serveJson, rawText, expectedPort });
  } catch {
    console.error("[tunnel] stopTailscaleOnly skipped: failed to inspect Tailscale config");
    return { stopped: false, reason: "status_unavailable" };
  }

  if (!cfg.hasConfig || !cfg.hasRootHandler) {
    return { stopped: false, reason: "no_config" };
  }
  if (!cfg.rootMatchesPort) {
    return { stopped: false, reason: "foreign_port", rootProxy: cfg.rootDescriptor || cfg.rootProxy };
  }

  // Never run `tailscale funnel reset` (which wipes all ports and routes).
  // If user has other paths on :443 (e.g. /api -> 9000), only remove `/`.
  if (cfg.hasOtherPathsOn443) {
    await execFn(bin, ["serve", "--https=443", "--set-path=/", "off"], { timeout: 3000 }).catch(() => {});
    return { stopped: true, scope: "root_path_only" };
  }

  if (cfg.allowFunnel) {
    await execFn(bin, ["funnel", "--https=443", "off"], { timeout: 3000 }).catch(() => {});
  }
  await execFn(bin, ["serve", "--https=443", "off"], { timeout: 3000 }).catch(() => {});
  return { stopped: true, scope: "https_443" };
}

async function spawnNgrokProcess({ port = 3847, ngrokDomain = "" } = {}) {
  const bin = findBinary(tunnelBinaryCandidates("ngrok"));
  if (!bin) throw new Error("ngrok 未安装，请先运行: brew install ngrok");

  const runDir = getRunDir();
  await fsp.mkdir(runDir, { recursive: true });
  const pidFile = path.join(runDir, "ngrok.pid");
  const logFile = path.join(runDir, "ngrok.log");

  // Ensure local OAuth MCP server on `port` is running using Node 22+
  await ensureLocalMcpServer(port);

  const args = ["http", `127.0.0.1:${port}`, "--log=stdout", "--log-format=term"];
  if (ngrokDomain) args.push(`--url=${ngrokDomain}`);

  const cleanEnv = { ...process.env, MAC_MCP_PORT: String(port) };
  // ngrok free tier refuses to start with ERR_NGROK_9009 if any proxy env var is present.
  for (const k of ["http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"]) {
    delete cleanEnv[k];
  }

  const outFd = fs.openSync(logFile, "w");
  const child = spawn(bin, args, {
    detached: true,
    stdio: ["ignore", outFd, outFd],
    env: cleanEnv,
  });
  child.unref();
  fs.closeSync(outFd);
  await fsp.writeFile(pidFile, `${child.pid}\n`, "utf8");
  return { pid: child.pid, logFile, bin };
}

async function waitForNgrokReady(pid, logFile, { maxWaitMs = 12_000, seq = null } = {}) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    if (seq !== null && seq !== switchSeq) return { cancelled: true };
    if (!isPidAlive(pid)) {
      const detail = tailFileSafe(logFile, 280);
      const classified = classifyNgrokError(null, detail);
      if (classified) {
        if (classified.exhausted) markNgrokQuotaExhausted(classified.ngrok_code);
        return { ok: false, error: classified.message, error_code: classified.code };
      }
      return { ok: false, error: `ngrok 提前退出${detail ? "：" + detail : `，请检查 ${logFile}`}` };
    }
    const probed = await probeNgrok();
    if (probed.running && probed.public_url) {
      return { ok: true, probed };
    }
    await new Promise((r) => setTimeout(r, 60));
  }
  const detail = tailFileSafe(logFile, 220);
  return { ok: false, error: `ngrok 等待公网地址超时${detail ? "：" + detail : `，请检查 ${logFile}`}` };
}

async function spawnCloudflareProcess({ port = 3847, protocolOverride = "" } = {}) {
  const bin = findBinary(tunnelBinaryCandidates("cloudflared"));
  if (!bin) throw new Error("cloudflared 未安装，请先运行: brew install cloudflared");

  const runDir = getRunDir();
  await fsp.mkdir(runDir, { recursive: true });
  const pidFile = path.join(runDir, "cloudflared.pid");
  const logFile = path.join(runDir, "cloudflared.log");
  const cfProto = protocolOverride || getEffectiveCloudflareProtocol();

  await ensureLocalMcpServer(port);

  const outFd = fs.openSync(logFile, "w");
  const child = spawn(
    bin,
    ["tunnel", "--no-autoupdate", "--protocol", cfProto, "--url", `http://127.0.0.1:${port}`],
    { detached: true, stdio: ["ignore", outFd, outFd] },
  );
  child.unref();
  fs.closeSync(outFd);
  await fsp.writeFile(pidFile, `${child.pid}\n`, "utf8");
  return { pid: child.pid, logFile, bin, protocol: cfProto };
}

async function waitForCloudflareReady(pid, logFile, { maxWaitMs = 15_000, seq = null } = {}) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    if (seq !== null && seq !== switchSeq) return { cancelled: true };
    const probed = await probeCloudflare();
    if (probed.running && probed.public_url) {
      return { ok: true, probed };
    }
    if (!isPidAlive(pid)) {
      const detail = tailFileSafe(logFile, 280);
      const quicTimeout = /failed to dial to edge with quic|QUIC connection failed/i.test(detail);
      return { ok: false, quicTimeout, error: `Cloudflare Tunnel 提前退出${detail ? "：" + detail : `，请检查 ${logFile}`}` };
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  const detail = tailFileSafe(logFile, 220);
  const quicTimeout = /failed to dial to edge with quic|QUIC connection failed/i.test(detail);
  return { ok: false, quicTimeout, error: `Cloudflare Tunnel 启动超时${detail ? "：" + detail : `，请检查 ${logFile}`}` };
}

async function startTailscaleTunnel({ port = 3847, mode = "funnel" } = {}) {
  await ensureLocalMcpServer(port);
  const bin = findBinary([
    ...tunnelBinaryCandidates("tailscale"),
    ...(process.platform === "darwin" ? ["/Applications/Tailscale.app/Contents/MacOS/Tailscale"] : []),
  ]);
  if (!bin) throw new Error("未检测到 Tailscale，请先安装并登录 Tailscale。");
  if (mode === "serve") {
    const before = await probeTailscale(port).catch(() => null);
    const hadFunnelOnOurPort = Boolean(before?.funnel_active && before?.root_matches_port);
    if (before?.funnel_active) {
      await execFileAsync(bin, ["funnel", "--https=443", "off"], { timeout: 5000 }).catch(() => {});
    }
    try {
      await execFileAsync(bin, ["serve", "--bg", String(port)], { timeout: 15_000 });
      const probed = await probeTailscale(port);
      if (!probed.running || !probed.public_url || !probed.root_matches_port) {
        throw new Error("Tailscale 私有组网启动后未获取到 ts.net 地址或端口代理未生效，请确认 Tailscale 已登录并开启 HTTPS。");
      }
      return probed;
    } catch (err) {
      // If turning off Funnel succeeded but `serve --bg` failed, restore Funnel immediately to avoid broken intermediate state
      if (hadFunnelOnOurPort) {
        await execFileAsync(bin, ["funnel", "--bg", String(port)], { timeout: 15_000 }).catch(() => {});
      }
      throw err;
    }
  }
  // Never run `funnel off` before enabling Funnel: `funnel --bg <port>` updates `/` in-place without tearing down other routes
  await execFileAsync(bin, ["funnel", "--bg", String(port)], { timeout: 15_000 });
  const probed = await probeTailscale(port);
  if (!probed.running || !probed.funnel_active || !probed.public_url || !probed.root_matches_port) {
    throw new Error("Tailscale 公网直连（Funnel）未生效，请确认已使用开源版命令行并在后台开启 Funnel 权限。");
  }
  return probed;
}

function buildFastStatusSnapshot({
  activeProvider,
  publicUrl = "",
  mcpUrl = "",
  ngrokDomain = "",
  customPublicUrl = "",
  starting = false,
  lastError = "",
  localMcp = null,
  publicProbe = null,
  sessionConfirmed = false,
  userDisabled = false,
  updatedAt = new Date().toISOString(),
  elapsedMs = 0,
}) {
  const ngrokBin = findBinary(tunnelBinaryCandidates("ngrok"));
  const cfBin = findBinary(tunnelBinaryCandidates("cloudflared"));
  const tsBin = findBinary([
    ...tunnelBinaryCandidates("tailscale"),
    ...(process.platform === "darwin" ? ["/Applications/Tailscale.app/Contents/MacOS/Tailscale"] : []),
  ]);
  const providers = {
    ngrok: {
      provider: "ngrok",
      label: "ngrok",
      installed: Boolean(ngrokBin),
      bin: ngrokBin || null,
      launchd_plist: fs.existsSync(getNgrokPlistPath()),
      running: activeProvider === "ngrok",
      managed_by: activeProvider === "ngrok" ? "pid" : "",
      public_url: activeProvider === "ngrok" ? publicUrl : "",
      mcp_url: activeProvider === "ngrok" ? mcpUrl : "",
    },
    cloudflare: {
      provider: "cloudflare",
      label: "Cloudflare Tunnel",
      installed: Boolean(cfBin),
      bin: cfBin || null,
      running: activeProvider === "cloudflare",
      protocol: getEffectiveCloudflareProtocol(),
      public_url: activeProvider === "cloudflare" ? publicUrl : "",
      mcp_url: activeProvider === "cloudflare" ? mcpUrl : "",
    },
    tailscale: {
      provider: "tailscale",
      label: "Tailscale Funnel",
      installed: Boolean(tsBin),
      bin: tsBin || null,
      running: activeProvider === "tailscale",
      public_url: activeProvider === "tailscale" ? publicUrl : "",
      mcp_url: activeProvider === "tailscale" ? mcpUrl : "",
    },
    custom: {
      provider: "custom",
      label: "自定义域名",
      installed: true,
      running: activeProvider === "custom" && Boolean(customPublicUrl),
      public_url: customPublicUrl,
      mcp_url: customPublicUrl ? `${customPublicUrl}/mcp` : "",
    },
  };
  const tunnelLayer = buildTunnelLayer({
    activeProvider,
    publicUrl,
    mcpUrl,
    starting,
    lastError,
    publicProbe,
    sessionConfirmed,
  });
  const healthLayers = buildHealthLayers(localMcp, providers[activeProvider] || null, tunnelLayer);
  const connectivity = buildConnectivitySummary(localMcp, tunnelLayer, healthLayers);
  return {
    ok: true,
    platform: process.platform,
    bash_scripts_available: Boolean(resolveBash()),
    active_provider: activeProvider,
    user_disabled: Boolean(userDisabled),
    public_url: publicUrl,
    mcp_url: mcpUrl,
    ngrok_domain: ngrokDomain,
    custom_public_url: customPublicUrl,
    running_providers: activeProvider !== "off" ? [activeProvider] : [],
    providers,
    oauth_persistence: getOAuthPersistenceStatus(),
    ...(localMcp ? { local_mcp: localMcp } : {}),
    tunnel_layer: tunnelLayer,
    health_layers: healthLayers,
    connectivity,
    public_probe_interval_ms: getEffectivePublicProbeIntervalMs(),
    starting,
    ...(lastError ? { last_error: lastError } : {}),
    elapsed_ms: elapsedMs,
    updated_at: updatedAt,
  };
}

const VALID_TUNNEL_PROVIDERS = new Set(["ngrok", "cloudflare", "tailscale", "custom", "off"]);

/**
 * Mutually exclusively switch the active public tunnel provider (or turn all tunnels off)
 * without disturbing the running mac-mcp-server process.
 *
 * When `waitForReady` is false (interactive UI mode), spawns processes natively and returns
 * in milliseconds (~5-25ms), then pushes the confirmed public URL (or early error) via `onUpdate`.
 */
export async function switchTunnel({
  provider,
  port = 3847,
  ngrokDomain,
  customPublicUrl,
  tailscaleMode = "funnel",
  verifyBeforeSwitch = false,
  rollbackOnFail = false,
  forceRestart = false,
  waitForReady = true,
  onUpdate = null,
} = {}) {
  const t0 = Date.now();
  clearPublicProbeCache();
  const clean = String(provider || "").trim().toLowerCase();
  const normalized =
    clean === "cf"
      ? "cloudflare"
      : clean === "ts"
        ? "tailscale"
        : clean === "self" || clean === "domain"
          ? "custom"
          : clean;
  if (!VALID_TUNNEL_PROVIDERS.has(normalized)) {
    throw new Error(`Unsupported tunnel provider "${provider}". Use ngrok, cloudflare, tailscale, custom, or off.`);
  }

  const prev = loadTunnelState();
  const prevTsProbe = prev.active_provider === "tailscale" ? await probeTailscale(port).catch(() => null) : null;
  const prevTsMode = prevTsProbe?.funnel_active ? "funnel" : (prevTsProbe?.serve_active ? "serve" : (prev.tailscale_mode || "funnel"));

  const nextNgrokDomain =
    ngrokDomain !== undefined
      ? normalizeNgrokDomain(ngrokDomain)
      : (typeof prev.ngrok_domain === "string" ? prev.ngrok_domain.trim() : "") ||
        process.env.MAC_MCP_NGROK_DOMAIN?.trim() ||
        "";
  const nextCustomPublicUrl =
    customPublicUrl !== undefined
      ? normalizeCustomPublicUrl(customPublicUrl)
      : (typeof prev.custom_public_url === "string" ? prev.custom_public_url.trim() : "") ||
        process.env.MAC_MCP_PUBLIC_URL?.trim()?.replace(/\/+$/, "") ||
        "";

  if (normalized === "custom" && !nextCustomPublicUrl) {
    throw new Error("请先输入自定义公网域名（例如 https://mcp.yourdomain.com）");
  }

  let customPreProbe = null;
  if (normalized === "custom" && verifyBeforeSwitch) {
    customPreProbe = await probePublicTunnelHealth(nextCustomPublicUrl, { force: true, timeoutMs: 6000 });
    if (!customPreProbe?.ok) {
      throw new Error(`新地址无法连通（${customPreProbe?.error || "健康检查未通过"}），已保持当前连接不变。`);
    }
  }

  let otherProvidersStopped = false;
  const shouldStopTailscale =
    normalized !== "tailscale" &&
    (prev.active_provider === "tailscale" || String(prev.public_url || "").includes(".ts.net"));

  const stopOtherProviders = async () => {
    if (otherProvidersStopped) return;
    otherProvidersStopped = true;
    await Promise.all([
      normalized !== "ngrok" ? stopNgrokOnly() : Promise.resolve(),
      normalized !== "cloudflare" ? stopCloudflareOnly() : Promise.resolve(),
      shouldStopTailscale ? stopTailscaleOnly(port) : Promise.resolve(),
    ]);
  };

  const tryRollback = async (errMessage) => {
    if (!rollbackOnFail || !prev?.active_provider || prev.active_provider === "off") return;
    if (prev.active_provider === normalized && (normalized !== "tailscale" || prevTsMode === tailscaleMode)) return;
    // Clean up failed newly-spawned provider process
    if (normalized === "ngrok" && prev.active_provider !== "ngrok") {
      await stopNgrokOnly().catch(() => {});
    } else if (normalized === "cloudflare" && prev.active_provider !== "cloudflare") {
      await stopCloudflareOnly().catch(() => {});
    }
    // If previous provider was never torn down (deferred stop), keep it untouched!
    if (!otherProvidersStopped && prev.active_provider !== normalized) {
      throw new Error(`切换失败（${errMessage}），已保持原连接不变。`);
    }
    try {
      await switchTunnel({
        provider: prev.active_provider,
        port,
        ngrokDomain: prev.ngrok_domain || "",
        customPublicUrl: prev.custom_public_url || "",
        tailscaleMode: prevTsMode,
        verifyBeforeSwitch: false,
        rollbackOnFail: false,
        waitForReady: true,
      });
    } catch {
      // best-effort rollback
    }
    throw new Error(`切换失败（${errMessage}），已自动恢复原连接。`);
  };

  const mySeq = ++switchSeq;
  const nowTs = new Date().toISOString();

  if (normalized === "off") {
    await stopOtherProviders();
    await saveTunnelState({
      active_provider: "off",
      user_disabled: true,
      public_url: "",
      mcp_url: "",
      ngrok_domain: nextNgrokDomain,
      custom_public_url: nextCustomPublicUrl,
      last_error: "",
      self_heal: null,
      updated_at: nowTs,
    });
    return buildFastStatusSnapshot({
      activeProvider: "off",
      userDisabled: true,
      ngrokDomain: nextNgrokDomain,
      customPublicUrl: nextCustomPublicUrl,
      updatedAt: nowTs,
      elapsedMs: Date.now() - t0,
    });
  }

  if (normalized === "custom") {
    await stopOtherProviders();
    const mcpUrl = `${nextCustomPublicUrl}/mcp`;
    await fsp.mkdir(getRunDir(), { recursive: true });
    await Promise.all([
      fsp.writeFile(getPublicUrlPath(), `${mcpUrl}\n`, "utf8"),
      saveTunnelState({
        active_provider: "custom",
        user_disabled: false,
        public_url: nextCustomPublicUrl,
        mcp_url: mcpUrl,
        ngrok_domain: nextNgrokDomain,
        custom_public_url: nextCustomPublicUrl,
        last_error: "",
        self_heal: null,
        ...(customPreProbe?.ok ? { last_verified_at: customPreProbe.checked_at } : {}),
        updated_at: nowTs,
      }),
    ]);
    return buildFastStatusSnapshot({
      activeProvider: "custom",
      publicUrl: nextCustomPublicUrl,
      mcpUrl,
      ngrokDomain: nextNgrokDomain,
      customPublicUrl: nextCustomPublicUrl,
      publicProbe: customPreProbe,
      updatedAt: nowTs,
      elapsedMs: Date.now() - t0,
    });
  }

  if (normalized === "ngrok" || normalized === "cloudflare") {
    const expectedPublicUrl = normalized === "ngrok" && nextNgrokDomain ? `https://${nextNgrokDomain}` : "";
    const expectedMcpUrl = expectedPublicUrl ? `${expectedPublicUrl}/mcp` : "";

    // Zero-downtime fast path: only when caller did NOT explicitly request a restart
    // and ngrok's 4040 API confirms an active session on the exact same fixed domain
    // with a healthy local :3847 MCP server.
    if (normalized === "ngrok" && expectedPublicUrl && !forceRestart) {
      const [probed, localMcp] = await Promise.all([probeNgrok(), probeLocalMcp(port)]);
      const targetsPort = !probed.target_addr || probed.target_addr.includes(String(port));
      if (probed.api_online && targetsPort && probed.public_url.toLowerCase() === expectedPublicUrl.toLowerCase()) {
        if (!localMcp.healthy) await ensureLocalMcpServer(port);
        const refreshedLocal = localMcp.healthy ? localMcp : await probeLocalMcp(port);
        await stopOtherProviders();
        await Promise.all([
          fsp.mkdir(getRunDir(), { recursive: true }).then(() =>
            fsp.writeFile(getPublicUrlPath(), `${expectedMcpUrl}\n`, "utf8").catch(() => {}),
          ),
          saveTunnelState({
            active_provider: "ngrok",
            user_disabled: false,
            public_url: probed.public_url,
            mcp_url: `${probed.public_url}/mcp`,
            ngrok_domain: nextNgrokDomain,
            custom_public_url: nextCustomPublicUrl,
            last_error: "",
            self_heal: null,
            updated_at: nowTs,
          }),
        ]);
        return buildFastStatusSnapshot({
          activeProvider: "ngrok",
          publicUrl: probed.public_url,
          mcpUrl: `${probed.public_url}/mcp`,
          ngrokDomain: nextNgrokDomain,
          customPublicUrl: nextCustomPublicUrl,
          starting: false,
          localMcp: refreshedLocal,
          sessionConfirmed: Boolean(probed.api_online && refreshedLocal.healthy),
          updatedAt: nowTs,
          elapsedMs: Date.now() - t0,
        });
      }
    }

    // Preserve previous provider (especially Tailscale Funnel) until the new provider is ready & verified.
    const preservePrevUntilReady = Boolean(
      (waitForReady && rollbackOnFail && prev?.active_provider && prev.active_provider !== normalized && prev.active_provider !== "off") ||
      shouldStopTailscale,
    );

    let procInfo;
    try {
      if (normalized === "ngrok") {
        await stopNgrokOnly();
        procInfo = await spawnNgrokProcess({ port, ngrokDomain: nextNgrokDomain });
      } else {
        await stopCloudflareOnly();
        procInfo = await spawnCloudflareProcess({ port });
      }
    } catch (err) {
      await tryRollback(err?.message || `${normalized} 启动失败`);
      throw err;
    }

    if (!preservePrevUntilReady) {
      await stopOtherProviders();
      await saveTunnelState({
        active_provider: normalized,
        user_disabled: false,
        public_url: expectedPublicUrl,
        mcp_url: expectedMcpUrl,
        ngrok_domain: nextNgrokDomain,
        custom_public_url: nextCustomPublicUrl,
        last_error: "",
        self_heal: null,
        updated_at: nowTs,
      });
      if (expectedMcpUrl) {
        await fsp.writeFile(getPublicUrlPath(), `${expectedMcpUrl}\n`, "utf8").catch(() => {});
      }
    }

    const finalizeBg = async () => {
      let result = normalized === "ngrok"
        ? await waitForNgrokReady(procInfo.pid, procInfo.logFile, { seq: mySeq })
        : await waitForCloudflareReady(procInfo.pid, procInfo.logFile, { seq: mySeq });
      // Auto-fallback to HTTP/2 when caller overrode protocol to QUIC/auto and QUIC timed out
      if (normalized === "cloudflare" && !result.ok && !result.cancelled && result.quicTimeout && procInfo.protocol !== "http2") {
        await stopCloudflareOnly();
        procInfo = await spawnCloudflareProcess({ port, protocolOverride: "http2" });
        result = await waitForCloudflareReady(procInfo.pid, procInfo.logFile, { seq: mySeq });
        if (result.ok && result.probed) {
          result.probed.quic_fallback_note = "检测到 QUIC 超时，已自动回退到 HTTP/2";
        }
      }
      if (result.cancelled || mySeq !== switchSeq) return null;
      const doneTs = new Date().toISOString();
      if (result.ok && result.probed?.public_url) {
        const pub = result.probed.public_url;
        const mcp = result.probed.mcp_url || `${pub}/mcp`;
        clearPublicProbeCache(pub);
        // When verifying synchronously before switching, defer tearing down previous provider & saving state until probe passes
        if (!(waitForReady && verifyBeforeSwitch)) {
          await stopOtherProviders();
          await Promise.all([
            fsp.writeFile(getPublicUrlPath(), `${mcp}\n`, "utf8").catch(() => {}),
            saveTunnelState({
              active_provider: normalized,
              user_disabled: false,
              public_url: pub,
              mcp_url: mcp,
              ngrok_domain: nextNgrokDomain,
              custom_public_url: nextCustomPublicUrl,
              last_error: "",
              self_heal: null,
              updated_at: doneTs,
            }),
          ]);
        }
        const localMcp = await probeLocalMcp(port);
        const sessionConfirmed = Boolean(normalized === "ngrok" && result.probed?.api_online && localMcp?.healthy);
        const readySnap = buildFastStatusSnapshot({
          activeProvider: normalized,
          publicUrl: pub,
          mcpUrl: mcp,
          ngrokDomain: nextNgrokDomain,
          customPublicUrl: nextCustomPublicUrl,
          starting: false,
          localMcp,
          sessionConfirmed,
          updatedAt: doneTs,
          elapsedMs: Date.now() - t0,
        });
        if (!(waitForReady && verifyBeforeSwitch)) {
          onUpdate?.(readySnap);
        }
        return readySnap;
      }
      const errMsg = result.error || `${normalized} 启动失败`;
      // When preserving previous healthy provider on rollback/deferred stop, do NOT overwrite tunnel-state.json with failed target
      if (!preservePrevUntilReady) {
        await saveTunnelState({
          active_provider: normalized,
          user_disabled: false,
          public_url: "",
          mcp_url: expectedMcpUrl,
          ngrok_domain: nextNgrokDomain,
          custom_public_url: nextCustomPublicUrl,
          last_error: errMsg,
          updated_at: doneTs,
        }).catch(() => {});
      }
      const localMcp = await probeLocalMcp(port);
      const failSnap = buildFastStatusSnapshot({
        activeProvider: normalized,
        publicUrl: "",
        mcpUrl: expectedMcpUrl,
        ngrokDomain: nextNgrokDomain,
        customPublicUrl: nextCustomPublicUrl,
        starting: false,
        lastError: errMsg,
        localMcp,
        updatedAt: doneTs,
        elapsedMs: Date.now() - t0,
      });
      if (!preservePrevUntilReady) {
        onUpdate?.(failSnap);
      }
      return failSnap;
    };

    if (!waitForReady) {
      finalizeBg().catch(() => {});
      return buildFastStatusSnapshot({
        activeProvider: normalized,
        publicUrl: expectedPublicUrl,
        mcpUrl: expectedMcpUrl,
        ngrokDomain: nextNgrokDomain,
        customPublicUrl: nextCustomPublicUrl,
        starting: true,
        updatedAt: nowTs,
        elapsedMs: Date.now() - t0,
      });
    }

    const done = await finalizeBg();
    if (done?.last_error) {
      await tryRollback(done.last_error);
      throw new Error(done.last_error);
    }
    if (verifyBeforeSwitch && done?.public_url) {
      const check = await probePublicTunnelHealth(done.public_url, { force: true, timeoutMs: 6000 });
      if (!check?.ok) {
        await tryRollback(check?.error || "新地址健康检查未通过");
        throw new Error(check?.error || "新地址健康检查未通过");
      }
      await stopOtherProviders();
      const verifiedMcp = done.mcp_url || `${done.public_url}/mcp`;
      await Promise.all([
        fsp.mkdir(getRunDir(), { recursive: true }).then(() =>
          fsp.writeFile(getPublicUrlPath(), `${verifiedMcp}\n`, "utf8").catch(() => {}),
        ),
        saveTunnelState({
          active_provider: normalized,
          user_disabled: false,
          public_url: done.public_url,
          mcp_url: verifiedMcp,
          ngrok_domain: nextNgrokDomain,
          custom_public_url: nextCustomPublicUrl,
          last_error: "",
          self_heal: null,
          last_verified_at: check.checked_at,
          updated_at: check.checked_at,
        }).catch(() => {}),
      ]);
      onUpdate?.(done);
    }
    return done || getTunnelStatus({ probePublic: true, forceProbe: true });
  }

  // Tailscale (Serve or Funnel)
  const targetTsMode = tailscaleMode === "serve" ? "serve" : "funnel";
  let started;
  try {
    started = await startTailscaleTunnel({ port, mode: targetTsMode });
  } catch (err) {
    await tryRollback(err?.message || "Tailscale 启动失败");
    throw err;
  }
  let tsProbe = null;
  if (verifyBeforeSwitch && started?.public_url) {
    tsProbe = await probePublicTunnelHealth(started.public_url, { force: true, timeoutMs: 6000 });
    if (!tsProbe?.ok && targetTsMode === "funnel") {
      await tryRollback(tsProbe?.error || "Tailscale Funnel 地址无法连通");
      throw new Error(tsProbe?.error || "Tailscale Funnel 地址无法连通");
    }
  }
  await stopOtherProviders();
  if (started?.mcp_url) {
    await fsp.mkdir(getRunDir(), { recursive: true });
    await fsp.writeFile(getPublicUrlPath(), `${started.mcp_url}\n`, "utf8");
  }
  await saveTunnelState({
    active_provider: normalized,
    tailscale_mode: started?.mode || targetTsMode,
    managed_port: port,
    user_disabled: false,
    public_url: started?.public_url || "",
    mcp_url: started?.mcp_url || "",
    ngrok_domain: nextNgrokDomain,
    custom_public_url: nextCustomPublicUrl,
    last_error: "",
    self_heal: null,
    ...(tsProbe?.ok ? { last_verified_at: tsProbe.checked_at } : {}),
    updated_at: nowTs,
  });
  return getTunnelStatus({ port, probePublic: Boolean(verifyBeforeSwitch), forceProbe: Boolean(verifyBeforeSwitch) });
}

/**
 * Pure helper: choose the initial provider to restore on boot when saved state has no
 * explicit active_provider. Never defaults blindly to ngrok when Tailscale or Custom is
 * running/available or when ngrok quota is exhausted.
 */
export function resolveAutoRestoreProvider({
  saved = {},
  prefs = {},
  tailscaleProbe = null,
  customPublicUrl = "",
  ngrokDomain = "",
  ngrokInstalled = false,
  ngrokExhausted = false,
} = {}) {
  if (saved?.user_disabled === true) return "off";
  const raw = String(saved?.active_provider || "").trim().toLowerCase();
  if (raw === "off") return "off";
  if (raw === "tailscale" || raw === "custom" || raw === "cloudflare" || raw === "ngrok") {
    return raw;
  }
  // Unset active_provider: prefer live/configured non-quota-capped providers over ngrok
  const tsReady = Boolean(
    tailscaleProbe?.running ||
    (tailscaleProbe?.installed && (tailscaleProbe?.dns_name || tailscaleProbe?.public_url)),
  );
  if (tsReady) return "tailscale";
  const effectiveCustom = String(customPublicUrl || saved?.custom_public_url || prefs?.cloudflare_named_url || "").trim();
  if (effectiveCustom) return "custom";
  if (ngrokDomain && ngrokInstalled && !ngrokExhausted) return "ngrok";
  return "off";
}

/**
 * Pure helper: resolve the user's configured auto-failover target when the primary tunnel fails.
 * Returns null unless auto_failover is enabled and a distinct, viable secondary_option is configured.
 */
export function resolveFailoverTarget({
  failedProvider = "",
  prefs = {},
  saved = {},
  ngrokExhausted = false,
} = {}) {
  if (!prefs?.auto_failover) return null;
  const secondary = String(prefs?.secondary_option || "").trim().toLowerCase();
  if (!secondary) return null;
  const failed = String(failedProvider || "").trim().toLowerCase();

  if (secondary === "tailscale_funnel" || secondary === "tailscale_serve") {
    if (failed === "tailscale") return null;
    return {
      optionId: secondary,
      provider: "tailscale",
      tailscaleMode: secondary === "tailscale_serve" ? "serve" : "funnel",
    };
  }
  if (secondary === "cloudflare_named") {
    if (failed === "custom") return null;
    const url = String(prefs?.cloudflare_named_url || saved?.custom_public_url || "").trim();
    if (!url) return null;
    return {
      optionId: secondary,
      provider: "custom",
      customPublicUrl: url,
    };
  }
  if (secondary === "cloudflare_quick") {
    if (failed === "cloudflare") return null;
    return {
      optionId: secondary,
      provider: "cloudflare",
    };
  }
  if (secondary === "ngrok") {
    if (failed === "ngrok" || ngrokExhausted) return null;
    const dom = safeNormalizeNgrokDomain(saved?.ngrok_domain) || safeNormalizeNgrokDomain(process.env.MAC_MCP_NGROK_DOMAIN) || "";
    if (!dom) return null;
    return {
      optionId: secondary,
      provider: "ngrok",
      ngrokDomain: dom,
    };
  }
  return null;
}

async function executeConfiguredFailover({
  failedProvider,
  reason,
  port,
  saved,
  prefs,
  ngrokExhausted = false,
  onUpdate = null,
}) {
  const target = resolveFailoverTarget({ failedProvider, prefs, saved, ngrokExhausted });
  if (!target) return null;
  try {
    const snap = await switchTunnel({
      provider: target.provider,
      port,
      ...(target.tailscaleMode ? { tailscaleMode: target.tailscaleMode } : {}),
      ...(target.customPublicUrl ? { customPublicUrl: target.customPublicUrl } : {}),
      ...(target.ngrokDomain ? { ngrokDomain: target.ngrokDomain } : {}),
      verifyBeforeSwitch: false,
      rollbackOnFail: false,
      forceRestart: true,
      waitForReady: true,
      onUpdate,
    });
    onUpdate?.(snap);
    if (process.env.MAC_MCP_DISABLE_NOTIFY !== "1") {
      notify(
        "公网隧道已自动切换备用通道",
        `主通道（${failedProvider}）不可用（${reason}），已切换至 ${target.provider}${snap?.mcp_url ? `：${snap.mcp_url}` : ""}（请到智能体侧更新地址并重新授权）。`,
      ).catch(() => {});
    }
    return {
      restored: true,
      failover: true,
      from: failedProvider,
      reason,
      provider: target.provider,
      option_id: target.optionId,
      public_url: snap?.public_url || "",
      mcp_url: snap?.mcp_url || "",
    };
  } catch (err) {
    return {
      restored: false,
      failover: true,
      from: failedProvider,
      provider: target.provider,
      error: err?.message || String(err),
    };
  }
}

/**
 * Auto-restore the user's saved tunnel (and local :3847 OAuth MCP server) on app/server
 * boot after a Mac reboot or service restart, without interrupting an already-running tunnel.
 * Guarantees local :3847 MCP is started even if the public tunnel is exhausted or unavailable,
 * prefers Tailscale/Custom over ngrok when no provider was explicitly saved, and executes
 * configured auto-failover when the primary tunnel fails.
 */
export async function restoreSavedTunnelIfNeeded({
  port = Number(process.env.MAC_MCP_PORT || 3847),
  alreadyServingMcpPort = false,
  onUpdate = null,
} = {}) {
  if (process.env.MAC_MCP_NO_AUTO_RESTORE_TUNNEL === "1") {
    return { restored: false, skipped: true, reason: "disabled_by_env" };
  }
  const saved = loadTunnelState();
  const prefs = loadNetworkingPrefs();
  const rawProvider = String(saved.active_provider || "").trim().toLowerCase();
  const userDisabled = saved.user_disabled === true;
  const fixedDomain =
    safeNormalizeNgrokDomain(saved.ngrok_domain) ||
    safeNormalizeNgrokDomain(process.env.MAC_MCP_NGROK_DOMAIN) ||
    "";
  const customPublicUrl =
    (typeof saved.custom_public_url === "string" ? saved.custom_public_url.trim() : "") ||
    String(prefs.cloudflare_named_url || "").trim() ||
    process.env.MAC_MCP_PUBLIC_URL?.trim()?.replace(/\/+$/, "") ||
    "";
  const usageStore = loadNgrokUsageStore();
  const ngrokExhausted = Boolean(saved.error_code === "ngrok_quota_exhausted" || usageStore.quota_exhausted);

  // Only probe Tailscale for default selection when active_provider is genuinely unset
  const tsProbeForDefault = (!userDisabled && !rawProvider)
    ? await probeTailscale().catch(() => ({ installed: false, running: false }))
    : null;
  const provider = resolveAutoRestoreProvider({
    saved,
    prefs,
    tailscaleProbe: tsProbeForDefault,
    customPublicUrl,
    ngrokDomain: fixedDomain,
    ngrokInstalled: Boolean(findBinary(tunnelBinaryCandidates("ngrok"))),
    ngrokExhausted,
  });

  // Always ensure local :3847 OAuth MCP server is running whenever remote mode is not explicitly disabled,
  // so a failed/exhausted public tunnel NEVER takes down local MCP.
  const ensureLocalReady = async () => {
    if (alreadyServingMcpPort) return;
    await ensureLocalMcpServer(port).catch(() => {});
    const waitDeadline = Date.now() + 2500;
    while (Date.now() < waitDeadline) {
      if (await isLocalMcpHealthy(port)) break;
      await new Promise((r) => setTimeout(r, 120));
    }
  };

  if (provider !== "off") {
    await ensureLocalReady();
  }

  if (provider === "ngrok") {
    if (!fixedDomain) {
      const fo = await executeConfiguredFailover({
        failedProvider: "ngrok",
        reason: "no_fixed_ngrok_domain",
        port,
        saved,
        prefs,
        ngrokExhausted,
        onUpdate,
      });
      if (fo?.restored) return fo;
      return { restored: false, skipped: true, reason: "no_fixed_ngrok_domain", provider: "ngrok" };
    }
    if (ngrokExhausted) {
      const fo = await executeConfiguredFailover({
        failedProvider: "ngrok",
        reason: "ngrok_quota_exhausted",
        port,
        saved,
        prefs,
        ngrokExhausted: true,
        onUpdate,
      });
      if (fo?.restored) return fo;
      return { restored: false, skipped: true, reason: "ngrok_quota_exhausted", provider: "ngrok" };
    }
    const expectedUrl = `https://${fixedDomain.toLowerCase()}`;
    const probed = await probeNgrok();
    const targetsPort = !probed.target_addr || probed.target_addr.includes(String(port));
    if (probed.api_online && targetsPort && probed.public_url.toLowerCase() === expectedUrl) {
      const localMcp = await probeLocalMcp(port);
      const liveSnap = buildFastStatusSnapshot({
        activeProvider: "ngrok",
        publicUrl: probed.public_url,
        mcpUrl: `${probed.public_url}/mcp`,
        ngrokDomain: fixedDomain,
        customPublicUrl: typeof saved.custom_public_url === "string" ? saved.custom_public_url.trim() : "",
        starting: false,
        localMcp,
        sessionConfirmed: Boolean(localMcp?.healthy),
      });
      onUpdate?.(liveSnap);
      return { restored: false, alreadyRunning: true, provider: "ngrok", public_url: probed.public_url };
    }

    const attemptStart = async (retryIdx = 0) => {
      const seqBefore = switchSeq;
      try {
        const snap = await switchTunnel({
          provider: "ngrok",
          port,
          ngrokDomain: fixedDomain,
          forceRestart: true,
          waitForReady: false,
          onUpdate: (nextSnap) => {
            onUpdate?.(nextSnap);
            if (nextSnap?.last_error && switchSeq === seqBefore + 1) {
              if (retryIdx < 2) {
                const delayMs = retryIdx === 0 ? 5000 : 15000;
                const timer = setTimeout(() => {
                  if (switchSeq !== seqBefore + 1) return;
                  attemptStart(retryIdx + 1).catch(() => {});
                }, delayMs);
                timer.unref?.();
              } else {
                executeConfiguredFailover({
                  failedProvider: "ngrok",
                  reason: nextSnap.last_error,
                  port,
                  saved: loadTunnelState(),
                  prefs: loadNetworkingPrefs(),
                  ngrokExhausted: Boolean(nextSnap?.tunnel_layer?.error_code === "ngrok_quota_exhausted"),
                  onUpdate,
                }).catch(() => {});
              }
            }
          },
        });
        onUpdate?.(snap);
        return { restored: true, provider: "ngrok", public_url: snap.public_url, mcp_url: snap.mcp_url };
      } catch (err) {
        const fo = await executeConfiguredFailover({
          failedProvider: "ngrok",
          reason: err?.message || String(err),
          port,
          saved,
          prefs,
          ngrokExhausted,
          onUpdate,
        });
        if (fo?.restored) return fo;
        return { restored: false, provider: "ngrok", error: err?.message || String(err) };
      }
    };
    return attemptStart(0);
  }

  if (provider === "tailscale") {
    const desiredMode = resolveDesiredTailscaleMode(saved, prefs);
    const probed = tsProbeForDefault || await probeTailscale(port).catch(() => ({ installed: false, running: false }));
    const tsEval = evaluateTailscaleConfigState({
      processInfo: probed,
      desiredMode,
      expectedPort: port,
      savedManagedPort: saved.managed_port,
    });
    if (tsEval.status === "ok" && probed.public_url) {
      const tsProbe = desiredMode === "funnel"
        ? await probePublicTunnelHealth(probed.public_url, { force: true, timeoutMs: 6000 }).catch(() => null)
        : null;
      await saveTunnelState({
        ...saved,
        active_provider: "tailscale",
        tailscale_mode: desiredMode,
        managed_port: port,
        public_url: probed.public_url,
        mcp_url: probed.mcp_url || `${probed.public_url}/mcp`,
        last_error: "",
        ...(tsProbe?.ok ? { last_verified_at: tsProbe.checked_at } : {}),
        updated_at: tsProbe?.checked_at || new Date().toISOString(),
      }).catch(() => {});
      const freshSnap = await getTunnelStatus({ port, probePublic: Boolean(tsProbe), forceProbe: false }).catch(() => null);
      if (freshSnap) onUpdate?.(freshSnap);
      return {
        restored: false,
        alreadyRunning: true,
        provider: "tailscale",
        public_url: probed.public_url,
        mcp_url: probed.mcp_url || `${probed.public_url}/mcp`,
      };
    }
    if (tsEval.status === "foreign_port") {
      const nowIso = new Date().toISOString();
      await saveTunnelState({
        ...saved,
        last_error: tsEval.skipMessage,
        self_heal: {
          status: "foreign_port",
          reason: "foreign_port",
          message: tsEval.skipMessage,
          foreign_proxy: tsEval.foreignProxy,
          at: nowIso,
        },
        updated_at: nowIso,
      }).catch(() => {});
      return {
        restored: false,
        skipped: true,
        provider: "tailscale",
        reason: "foreign_port",
        message: tsEval.skipMessage,
      };
    }
    if (probed.installed) {
      try {
        const snap = await switchTunnel({
          provider: "tailscale",
          port,
          tailscaleMode: desiredMode,
          verifyBeforeSwitch: desiredMode === "funnel",
          waitForReady: true,
          onUpdate,
        });
        onUpdate?.(snap);
        return { restored: true, provider: "tailscale", public_url: snap.public_url, mcp_url: snap.mcp_url };
      } catch (err) {
        const fo = await executeConfiguredFailover({
          failedProvider: "tailscale",
          reason: err?.message || String(err),
          port,
          saved,
          prefs,
          ngrokExhausted,
          onUpdate,
        });
        if (fo?.restored) return fo;
        return { restored: false, provider: "tailscale", error: err?.message || String(err) };
      }
    }
    const fo = await executeConfiguredFailover({
      failedProvider: "tailscale",
      reason: "tailscale_not_installed",
      port,
      saved,
      prefs,
      ngrokExhausted,
      onUpdate,
    });
    if (fo?.restored) return fo;
    return { restored: false, skipped: true, provider: "tailscale", reason: "tailscale_not_installed" };
  }

  if (provider === "custom" && customPublicUrl) {
    return { restored: true, provider: "custom", public_url: customPublicUrl };
  }

  return { restored: false, skipped: true, provider: provider || "off" };
}

/**
 * Local-first tunnel & MCP health watchdog (B1: stop ngrok free-tier probe burn).
 *
 * Strategy:
 * - Every tick (default 30s): check local :3847/health + local tunnel process state
 *   (ngrok 127.0.0.1:4040 loopback API / cloudflared PID / tailscale status) — ZERO public requests.
 * - Also samples ngrok's local 4040 request stats for the estimated monthly usage meter.
 * - Public /health probe runs at most once per `publicProbeIntervalMs` (default 12 hours),
 *   plus immediately after a local/process anomaly or self-heal/reconnect verification.
 * - When ERR_NGROK_727 / ERR_NGROK_725 is detected, classifies as `quota_exhausted` and
 *   stops futile restart loops with an actionable message.
 */
export async function runTunnelWatchdogTick({
  port = Number(process.env.MAC_MCP_PORT || 3847),
  alreadyServingMcpPort = false,
  state,
  nowMs = Date.now(),
  failureThreshold = 2,
  maxHealAttempts = DEFAULT_MAX_HEAL_ATTEMPTS,
  healCapCooldownMs = DEFAULT_HEAL_CAP_COOLDOWN_MS,
  publicProbeIntervalMs,
  loadStateFn = loadTunnelState,
  saveStateFn = saveTunnelState,
  loadPrefsFn = loadNetworkingPrefs,
  probeLocalFn = probeLocalMcp,
  ensureLocalFn = ensureLocalMcpServer,
  probeTunnelProcessFn = null,
  probePublicHealthFn = null,
  healTunnelFn = null,
  onUpdate = null,
} = {}) {
  const safePublicIntervalMs = getEffectivePublicProbeIntervalMs(publicProbeIntervalMs);
  const wd = state || {
    consecutiveFailures: 0,
    healFailureCount: 0,
    lastHealAtMs: 0,
    backoffMs: 15_000,
    healing: false,
    healCapNotified: false,
    lastForeignPortKey: "",
    lastPublicProbeAtMs: 0,
    pendingPublicVerify: false,
    publicProbeCount: 0,
  };
  if (wd.lastPublicProbeAtMs === undefined) wd.lastPublicProbeAtMs = 0;
  if (wd.pendingPublicVerify === undefined) wd.pendingPublicVerify = false;
  if (wd.publicProbeCount === undefined) wd.publicProbeCount = 0;
  if (wd.healFailureCount === undefined) wd.healFailureCount = 0;
  if (wd.healCapNotified === undefined) wd.healCapNotified = false;
  if (wd.lastForeignPortKey === undefined) wd.lastForeignPortKey = "";
  if (wd.healing) return { action: "busy", state: wd };

  const saved = loadStateFn() || {};
  if (saved.user_disabled === true) {
    wd.consecutiveFailures = 0;
    wd.healFailureCount = 0;
    wd.healCapNotified = false;
    wd.lastForeignPortKey = "";
    wd.pendingPublicVerify = false;
    return { action: "disabled", state: wd };
  }
  const provider = String(saved.active_provider || "").trim().toLowerCase();
  if (!provider || provider === "off") {
    wd.consecutiveFailures = 0;
    wd.healFailureCount = 0;
    wd.healCapNotified = false;
    wd.lastForeignPortKey = "";
    wd.pendingPublicVerify = false;
    return { action: "skip_no_fixed_tunnel", state: wd };
  }
  const prefs = typeof loadPrefsFn === "function" ? (loadPrefsFn() || {}) : {};
  const desiredTsMode = provider === "tailscale" ? resolveDesiredTailscaleMode(saved, prefs) : "funnel";
  const fixedDomain =
    safeNormalizeNgrokDomain(saved.ngrok_domain) ||
    safeNormalizeNgrokDomain(process.env.MAC_MCP_NGROK_DOMAIN) ||
    "";
  const savedPublicUrl = typeof saved.public_url === "string" ? saved.public_url.trim().replace(/\/+$/, "") : "";
  let publicBase =
    provider === "ngrok" && fixedDomain
      ? `https://${fixedDomain.toLowerCase()}`
      : (provider === "custom" && typeof saved.custom_public_url === "string"
          ? saved.custom_public_url.trim().replace(/\/+$/, "")
          : (provider === "cloudflare" || provider === "tailscale" ? savedPublicUrl : ""));

  if (!publicBase && provider !== "cloudflare" && provider !== "tailscale") {
    wd.consecutiveFailures = 0;
    wd.pendingPublicVerify = false;
    return { action: "skip_no_fixed_tunnel", state: wd };
  }

  // Stop futile heal loops when this month's ngrok quota is already confirmed exhausted
  const monthKey = currentMonthKey(nowMs);
  if (provider === "ngrok" && wd.quotaExhaustedMonth === monthKey && !probePublicHealthFn) {
    return {
      action: "quota_exhausted",
      error_code: "ngrok_quota_exhausted",
      message: NGROK_QUOTA_EXHAUSTED_MSG,
      publicProbeSkipped: true,
      state: wd,
    };
  }

  const persistState = (nextState) => {
    // Safety guard: if caller injected a mock loadStateFn without a custom saveStateFn,
    // never pollute the real ~/.gemini/mac-mcp-run/tunnel-state.json on disk!
    if (loadStateFn !== loadTunnelState && saveStateFn === saveTunnelState) {
      return Promise.resolve();
    }
    return Promise.resolve(saveStateFn(nextState)).catch(() => {});
  };

  // 1. Check local :3847 MCP server health first (loopback only)
  let localOk = alreadyServingMcpPort;
  let localSnap = alreadyServingMcpPort ? { port, healthy: true } : null;
  if (!alreadyServingMcpPort) {
    const localRes = await probeLocalFn(port).catch(() => ({ port, healthy: false }));
    localSnap = localRes;
    localOk = Boolean(localRes?.healthy);
    if (!localOk) {
      wd.pendingPublicVerify = true;
      await ensureLocalFn(port).catch(() => {});
    }
  }

  // 2. Check local tunnel process / Tailscale Funnel config state (loopback/local CLI only — zero public requests)
  let processOk = true;
  let processInfo = null;
  let tsConfigEval = null;
  const shouldCheckRealProcess = Boolean(probeTunnelProcessFn) || !probePublicHealthFn;
  if (shouldCheckRealProcess) {
    if (probeTunnelProcessFn) {
      processInfo = await probeTunnelProcessFn(provider).catch(() => ({ running: false }));
    } else if (provider === "ngrok") {
      processInfo = await probeNgrok().catch(() => ({ running: false }));
      // Sample local 4040 request stats for monthly estimate (pure loopback, no secrets saved)
      await sampleNgrokLocalUsage({ nowMs }).catch(() => {});
    } else if (provider === "cloudflare") {
      processInfo = await probeCloudflare().catch(() => ({ running: false }));
    } else if (provider === "tailscale") {
      processInfo = await probeTailscale(port).catch(() => ({ running: false }));
    } else {
      processInfo = { running: true, external: true };
    }
    if (!publicBase && processInfo?.public_url) {
      publicBase = String(processInfo.public_url).trim().replace(/\/+$/, "");
    }
    if (provider === "tailscale") {
      tsConfigEval = evaluateTailscaleConfigState({
        processInfo,
        desiredMode: desiredTsMode,
        expectedPort: port,
        savedManagedPort: saved.managed_port,
      });
      if (tsConfigEval.status === "ok") {
        processOk = true;
        wd.lastForeignPortKey = "";
        wd.healFailureCount = 0;
        wd.healCapNotified = false;
      } else if (tsConfigEval.status === "foreign_port") {
        // Protect user's manual `/` route pointing to another port/service — never silently overwrite!
        const fk = `${tsConfigEval.foreignProxy || ""}|${port}`;
        if (wd.lastForeignPortKey !== fk) {
          wd.lastForeignPortKey = fk;
          const nowIso = new Date(nowMs).toISOString();
          console.error(`[tunnel-watchdog] ${tsConfigEval.skipMessage}`);
          const selfHealRecord = {
            status: "foreign_port",
            reason: "foreign_port",
            message: tsConfigEval.skipMessage,
            foreign_proxy: tsConfigEval.foreignProxy,
            at: nowIso,
          };
          await persistState({
            ...saved,
            last_error: tsConfigEval.skipMessage,
            self_heal: selfHealRecord,
            updated_at: nowIso,
          });
          const conflictSnap = buildFastStatusSnapshot({
            activeProvider: "tailscale",
            publicUrl: processInfo?.public_url || savedPublicUrl,
            mcpUrl: saved.mcp_url || (savedPublicUrl ? `${savedPublicUrl}/mcp` : ""),
            ngrokDomain: fixedDomain,
            customPublicUrl: typeof saved.custom_public_url === "string" ? saved.custom_public_url : "",
            localMcp: localSnap,
            lastError: tsConfigEval.skipMessage,
            updatedAt: nowIso,
          });
          conflictSnap.self_heal = selfHealRecord;
          onUpdate?.(conflictSnap);
        }
        return {
          action: "tailscale_foreign_port_skipped",
          provider: "tailscale",
          reason: "foreign_port",
          foreignProxy: tsConfigEval.foreignProxy,
          message: tsConfigEval.skipMessage,
          publicProbeSkipped: true,
          state: wd,
        };
      } else {
        processOk = false;
        wd.pendingPublicVerify = true;
      }
    } else if (provider !== "custom") {
      processOk = Boolean(processInfo?.running);
      if (!processOk) {
        wd.pendingPublicVerify = true;
      }
    }
  }

  // 3. Decide whether a low-frequency public /health probe is due
  const dueForHourlyProbe = wd.lastPublicProbeAtMs === 0 || (nowMs - wd.lastPublicProbeAtMs) >= safePublicIntervalMs;
  const shouldProbePublic = dueForHourlyProbe || Boolean(wd.pendingPublicVerify) || !localOk || !processOk;

  if (!shouldProbePublic) {
    return {
      action: "healthy_local",
      provider,
      localOk,
      processOk,
      publicProbeSkipped: true,
      state: wd,
    };
  }

  // 4. If the tunnel process or Tailscale Funnel config is missing/mismatched, act without wasting a public request
  if (!processOk) {
    // Cloudflare Quick Tunnel has a random URL per restart — never rotate silently!
    if (provider === "cloudflare") {
      const downSnap = buildFastStatusSnapshot({
        activeProvider: "cloudflare",
        publicUrl: "",
        mcpUrl: "",
        ngrokDomain: fixedDomain,
        customPublicUrl: typeof saved.custom_public_url === "string" ? saved.custom_public_url : "",
        localMcp: localSnap,
        lastError: "Cloudflare Tunnel 进程已退出，请手动重新连接（Quick 地址重连后会变化）",
        updatedAt: new Date(nowMs).toISOString(),
      });
      downSnap.health_layers.tunnel_process = {
        ok: false,
        state: "down",
        label: "隧道进程",
        detail: "Cloudflare Tunnel 进程未运行",
      };
      downSnap.connectivity = buildConnectivitySummary(localSnap, downSnap.tunnel_layer, downSnap.health_layers);
      onUpdate?.(downSnap);
      return { action: "process_down", provider: "cloudflare", localOk, processOk: false, publicProbeSkipped: true, state: wd };
    }
    if ((provider === "ngrok" && fixedDomain) || provider === "tailscale") {
      if (provider === "tailscale" && processInfo?.installed === false) {
        return {
          action: "heal_skipped_not_installed",
          provider: "tailscale",
          reason: "tailscale_not_installed",
          publicProbeSkipped: true,
          state: wd,
        };
      }
      // Enforce consecutive heal failure cap with cooldown so we never hammer tailscaled or spam logs
      if (wd.healFailureCount >= maxHealAttempts) {
        if (wd.lastHealAtMs > 0 && nowMs - wd.lastHealAtMs < healCapCooldownMs) {
          return {
            action: "heal_cap_reached",
            provider,
            reason: tsConfigEval?.status || "process_down",
            consecutiveHealFailures: wd.healFailureCount,
            publicProbeSkipped: true,
            state: wd,
          };
        }
        // Cooldown elapsed: allow a fresh probe attempt
        wd.healFailureCount = Math.max(0, maxHealAttempts - 1);
      }

      wd.consecutiveFailures += 1;
      if (wd.lastHealAtMs > 0 && nowMs - wd.lastHealAtMs < wd.backoffMs) {
        return { action: "backoff_wait", consecutiveFailures: wd.consecutiveFailures, consecutiveHealFailures: wd.healFailureCount, publicProbeSkipped: true, state: wd };
      }
      wd.healing = true;
      wd.lastHealAtMs = nowMs;
      const healReason = provider === "tailscale" ? (tsConfigEval?.status || "missing_config") : "process_down";
      if (provider === "tailscale") {
        console.error(
          `[tunnel-watchdog] Tailscale ${desiredTsMode} 配置异常（${tsConfigEval?.reasonLabel || healReason}），正在自动恢复 -> 127.0.0.1:${port}...`,
        );
      }
      try {
        const doHeal = healTunnelFn || (async () =>
          switchTunnel({
            provider,
            port,
            ...(provider === "ngrok" ? { ngrokDomain: fixedDomain } : { tailscaleMode: desiredTsMode }),
            forceRestart: true,
            waitForReady: true,
            onUpdate,
          }));
        const snap = await doHeal();
        const nowIso = new Date(nowMs).toISOString();
        wd.consecutiveFailures = 0;
        wd.healFailureCount = 0;
        wd.healCapNotified = false;
        wd.lastForeignPortKey = "";
        wd.backoffMs = 15_000;
        wd.pendingPublicVerify = true; // Verify public endpoint once after reconnect

        const recoveryMessage = provider === "tailscale"
          ? (tsConfigEval?.recoveryMessage || (desiredTsMode === "funnel" ? "Funnel 配置丢失，已自动恢复" : "Tailscale 私有组网配置丢失，已自动恢复"))
          : `${PROVIDER_LABELS[provider] || provider} 进程异常，已自动恢复`;
        const selfHealRecord = {
          status: "recovered",
          reason: healReason,
          message: recoveryMessage,
          at: nowIso,
        };
        if (provider === "tailscale") {
          console.error(`[tunnel-watchdog] ${recoveryMessage}`);
        }
        await persistState({
          ...saved,
          ...(provider === "tailscale" ? { active_provider: "tailscale", tailscale_mode: desiredTsMode, managed_port: port } : {}),
          ...(snap?.public_url ? { public_url: snap.public_url } : {}),
          ...(snap?.mcp_url ? { mcp_url: snap.mcp_url } : {}),
          last_error: "",
          self_heal: selfHealRecord,
          updated_at: nowIso,
        });
        const outSnap = snap && typeof snap === "object" ? { ...snap, self_heal: selfHealRecord } : snap;
        onUpdate?.(outSnap);
        return {
          action: "healed",
          reason: healReason,
          provider,
          message: recoveryMessage,
          publicProbeSkipped: true,
          state: wd,
        };
      } catch (err) {
        const nowIso = new Date(nowMs).toISOString();
        wd.healFailureCount += 1;
        wd.backoffMs = Math.min(300_000, wd.backoffMs * 2);
        const errMsg = err?.message || String(err);
        const capReached = wd.healFailureCount >= maxHealAttempts;
        const failMsg = capReached
          ? `自动恢复失败（已连续失败 ${wd.healFailureCount} 次，暂缓重试）：${errMsg}`
          : `自动恢复失败：${errMsg}`;
        console.error(`[tunnel-watchdog] ${failMsg}`);
        const selfHealRecord = {
          status: capReached ? "paused" : "failed",
          reason: healReason,
          message: failMsg,
          error: errMsg,
          failures: wd.healFailureCount,
          at: nowIso,
        };
        await persistState({
          ...saved,
          last_error: failMsg,
          self_heal: selfHealRecord,
          updated_at: nowIso,
        });
        const failSnap = buildFastStatusSnapshot({
          activeProvider: provider,
          publicUrl: "",
          mcpUrl: saved.mcp_url || (publicBase ? `${publicBase}/mcp` : ""),
          ngrokDomain: fixedDomain,
          customPublicUrl: typeof saved.custom_public_url === "string" ? saved.custom_public_url : "",
          localMcp: localSnap,
          lastError: failMsg,
          updatedAt: nowIso,
        });
        failSnap.self_heal = selfHealRecord;
        onUpdate?.(failSnap);
        return {
          action: "heal_failed",
          reason: healReason,
          provider,
          error: errMsg,
          message: failMsg,
          consecutiveHealFailures: wd.healFailureCount,
          capReached,
          state: wd,
        };
      } finally {
        wd.healing = false;
      }
    }
  }

  if (!publicBase) {
    return { action: "healthy_local", provider, localOk, processOk, publicProbeSkipped: true, state: wd };
  }

  // 5. Run public /health probe (every 12h by default, or exception/post-heal verification)
  const checkPublic = probePublicHealthFn || (async (url) => {
    const r = await probePublicTunnelHealth(url, { force: true, timeoutMs: 5000 });
    return {
      ok: Boolean(r?.ok),
      status: r?.http_status ?? 0,
      error: r?.error || null,
      error_code: r?.error_code || null,
      ngrok_error_code: r?.ngrok_error_code || null,
    };
  });

  wd.publicProbeCount += 1;
  const pub = await checkPublic(publicBase);

  // Detect ERR_NGROK_727 / ERR_NGROK_725 quota exhaustion — never loop-restart!
  const classified = pub?.error_code === "ngrok_quota_exhausted"
    ? { code: "ngrok_quota_exhausted", ngrok_code: pub.ngrok_error_code || "ERR_NGROK_727", exhausted: true, message: NGROK_QUOTA_EXHAUSTED_MSG }
    : classifyNgrokError(pub?.status, pub?.error || "");
  if (classified?.exhausted) {
    wd.quotaExhaustedMonth = monthKey;
    wd.consecutiveFailures = 0;
    wd.pendingPublicVerify = false;
    wd.lastPublicProbeAtMs = nowMs;
    if (!probePublicHealthFn) {
      markNgrokQuotaExhausted(classified.ngrok_code, nowMs);
      await persistState({
        ...saved,
        last_error: NGROK_QUOTA_EXHAUSTED_MSG,
        error_code: "ngrok_quota_exhausted",
        updated_at: new Date(nowMs).toISOString(),
      });
      const fo = await executeConfiguredFailover({
        failedProvider: provider,
        reason: NGROK_QUOTA_EXHAUSTED_MSG,
        port,
        saved,
        prefs: loadNetworkingPrefs(),
        ngrokExhausted: true,
        onUpdate,
      });
      if (fo?.restored) {
        return {
          action: "failover",
          from: provider,
          provider: fo.provider,
          reason: "ngrok_quota_exhausted",
          state: wd,
        };
      }
    }
    const exhaustedSnap = buildFastStatusSnapshot({
      activeProvider: provider,
      publicUrl: "",
      mcpUrl: saved.mcp_url || `${publicBase}/mcp`,
      ngrokDomain: fixedDomain,
      customPublicUrl: typeof saved.custom_public_url === "string" ? saved.custom_public_url : "",
      localMcp: localSnap,
      lastError: NGROK_QUOTA_EXHAUSTED_MSG,
      updatedAt: new Date(nowMs).toISOString(),
    });
    exhaustedSnap.tunnel_layer.error_code = "ngrok_quota_exhausted";
    exhaustedSnap.health_layers.public_endpoint = {
      ok: false,
      state: "quota_exhausted",
      label: "对外地址",
      detail: NGROK_QUOTA_EXHAUSTED_MSG,
    };
    exhaustedSnap.connectivity = buildConnectivitySummary(localSnap, exhaustedSnap.tunnel_layer, exhaustedSnap.health_layers);
    onUpdate?.(exhaustedSnap);
    return {
      action: "quota_exhausted",
      status: pub?.status ?? 403,
      error_code: "ngrok_quota_exhausted",
      ngrok_error_code: classified.ngrok_code,
      message: NGROK_QUOTA_EXHAUSTED_MSG,
      state: wd,
    };
  }

  if (pub?.ok && localOk && processOk) {
    const shouldBroadcast = wd.consecutiveFailures > 0 || wd.pendingPublicVerify || wd.lastPublicProbeAtMs === 0;
    wd.consecutiveFailures = 0;
    wd.backoffMs = 15_000;
    wd.pendingPublicVerify = false;
    wd.lastPublicProbeAtMs = nowMs;
    if (shouldBroadcast && onUpdate) {
      const verifiedIso = new Date(nowMs).toISOString();
      await persistState({
        ...saved,
        last_error: "",
        last_verified_at: verifiedIso,
        updated_at: verifiedIso,
      });
      if (!probePublicHealthFn) {
        const freshSnap = await getTunnelStatus({ port, probePublic: true, forceProbe: false }).catch(() => null);
        if (freshSnap) onUpdate(freshSnap);
      }
    }
    return { action: "healthy", status: pub.status || 200, publicProbeSkipped: false, state: wd };
  }

  // Behind macOS system proxies, direct public probe may fail with status=0 even while ngrok 4040 confirms an active tunnel.
  if (!probePublicHealthFn && provider === "ngrok" && localOk && processOk && (pub?.status ?? 0) === 0) {
    const ngrokSnap = processInfo || await probeNgrok().catch(() => null);
    if (ngrokSnap?.running && String(ngrokSnap.public_url || "").toLowerCase().replace(/\/+$/, "") === publicBase) {
      wd.consecutiveFailures = 0;
      wd.backoffMs = 15_000;
      wd.pendingPublicVerify = false;
      wd.lastPublicProbeAtMs = nowMs;
      return { action: "healthy_session_confirmed", status: 0, publicProbeSkipped: false, state: wd };
    }
  }

  wd.consecutiveFailures += 1;
  wd.pendingPublicVerify = true;
  if (wd.consecutiveFailures < failureThreshold) {
    return { action: "degraded_wait", consecutiveFailures: wd.consecutiveFailures, status: pub?.status ?? 0, state: wd };
  }
  if (wd.healFailureCount >= maxHealAttempts) {
    if (wd.lastHealAtMs > 0 && nowMs - wd.lastHealAtMs < healCapCooldownMs) {
      return { action: "heal_cap_reached", provider, consecutiveHealFailures: wd.healFailureCount, status: pub?.status ?? 0, state: wd };
    }
    wd.healFailureCount = Math.max(0, maxHealAttempts - 1);
  }
  if (wd.lastHealAtMs > 0 && nowMs - wd.lastHealAtMs < wd.backoffMs) {
    return { action: "backoff_wait", consecutiveFailures: wd.consecutiveFailures, status: pub?.status ?? 0, state: wd };
  }

  wd.healing = true;
  wd.lastHealAtMs = nowMs;
  try {
    console.error(
      `[tunnel-watchdog] public /health failed (status=${pub?.status ?? 0}, localOk=${localOk}, processOk=${processOk}, streak=${wd.consecutiveFailures}); self-healing ${provider}...`,
    );
    if (!alreadyServingMcpPort) {
      await ensureLocalFn(port).catch(() => {});
    }
    if ((provider === "ngrok" && fixedDomain) || provider === "tailscale") {
      const doHeal = healTunnelFn || (async () =>
        switchTunnel({
          provider,
          port,
          ...(provider === "ngrok" ? { ngrokDomain: fixedDomain } : { tailscaleMode: desiredTsMode }),
          forceRestart: true,
          waitForReady: true,
          onUpdate,
        }));
      const snap = await doHeal();
      const nowIso = new Date(nowMs).toISOString();
      wd.consecutiveFailures = 0;
      wd.healFailureCount = 0;
      wd.backoffMs = 15_000;
      wd.pendingPublicVerify = true;
      const recoveryMsg = provider === "tailscale"
        ? (desiredTsMode === "funnel" ? "Funnel 连通异常，已自动恢复" : "Tailscale 私有组网异常，已自动恢复")
        : `${PROVIDER_LABELS[provider] || provider} 公网连通异常，已自动恢复`;
      const selfHealRecord = { status: "recovered", reason: "public_health_failed", message: recoveryMsg, at: nowIso };
      await persistState({
        ...saved,
        last_error: "",
        self_heal: selfHealRecord,
        updated_at: nowIso,
      });
      onUpdate?.(snap && typeof snap === "object" ? { ...snap, self_heal: selfHealRecord } : snap);
      return { action: "healed", provider, status: pub?.status ?? 0, message: recoveryMsg, state: wd };
    }
    wd.consecutiveFailures = 0;
    return { action: localOk ? "unhealable_custom" : "healed_local", provider, status: pub?.status ?? 0, state: wd };
  } catch (err) {
    const nowIso = new Date(nowMs).toISOString();
    wd.healFailureCount += 1;
    wd.backoffMs = Math.min(300_000, wd.backoffMs * 2);
    const errMsg = err?.message || String(err);
    const capReached = wd.healFailureCount >= maxHealAttempts;
    const failMsg = capReached
      ? `自动恢复失败（已连续失败 ${wd.healFailureCount} 次，暂缓重试）：${errMsg}`
      : `自动恢复失败：${errMsg}`;
    console.error(`[tunnel-watchdog] ${failMsg}`);
    const selfHealRecord = {
      status: capReached ? "paused" : "failed",
      reason: "public_health_failed",
      message: failMsg,
      error: errMsg,
      failures: wd.healFailureCount,
      at: nowIso,
    };
    await persistState({
      ...saved,
      last_error: failMsg,
      self_heal: selfHealRecord,
      updated_at: nowIso,
    });
    if (!probePublicHealthFn) {
      const fo = await executeConfiguredFailover({
        failedProvider: provider,
        reason: errMsg,
        port,
        saved,
        prefs: loadPrefsFn(),
        ngrokExhausted: false,
        onUpdate,
      });
      if (fo?.restored) {
        wd.consecutiveFailures = 0;
        wd.healFailureCount = 0;
        return { action: "failover", from: provider, provider: fo.provider, error: errMsg, state: wd };
      }
    }
    const failSnap = buildFastStatusSnapshot({
      activeProvider: provider,
      publicUrl: "",
      mcpUrl: saved.mcp_url || (publicBase ? `${publicBase}/mcp` : ""),
      ngrokDomain: fixedDomain,
      customPublicUrl: typeof saved.custom_public_url === "string" ? saved.custom_public_url : "",
      localMcp: localSnap,
      lastError: failMsg,
      updatedAt: nowIso,
    });
    failSnap.self_heal = selfHealRecord;
    onUpdate?.(failSnap);
    return { action: "heal_failed", error: errMsg, message: failMsg, consecutiveHealFailures: wd.healFailureCount, state: wd };
  } finally {
    wd.healing = false;
  }
}

let activeTunnelWatchdogTimer = null;

function tryClaimWatchdogLease(leaseMs = 90_000) {
  const lockFile = path.join(getRunDir(), "tunnel-watchdog.lock");
  const now = Date.now();
  try {
    const raw = JSON.parse(fs.readFileSync(lockFile, "utf8"));
    const ownerPid = Number(raw?.pid || 0);
    const expiresAt = Number(raw?.expires_at || 0);
    if (ownerPid && ownerPid !== process.pid && expiresAt > now) {
      try {
        process.kill(ownerPid, 0);
        return false; // another live process owns the watchdog lease
      } catch {
        // owner pid is dead; take over lease
      }
    }
  } catch {}
  try {
    fs.mkdirSync(path.dirname(lockFile), { recursive: true });
    const tmp = `${lockFile}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify({ pid: process.pid, expires_at: now + leaseMs }), "utf8");
    fs.renameSync(tmp, lockFile);
  } catch {}
  return true;
}

/**
 * Start background periodic health watchdog for fixed-domain tunnels (30s interval, unref'd).
 */
export function startTunnelHealthWatchdog({
  port = Number(process.env.MAC_MCP_PORT || 3847),
  alreadyServingMcpPort = false,
  intervalMs = Number(process.env.MAC_MCP_WATCHDOG_INTERVAL_MS || DEFAULT_WATCHDOG_INTERVAL_MS),
  publicProbeIntervalMs = Number(process.env.MAC_MCP_PUBLIC_PROBE_INTERVAL_MS || DEFAULT_PUBLIC_PROBE_INTERVAL_MS),
  onUpdate = null,
} = {}) {
  if (process.env.MAC_MCP_NO_AUTO_RESTORE_TUNNEL === "1") return () => {};
  if (activeTunnelWatchdogTimer) {
    clearInterval(activeTunnelWatchdogTimer);
    activeTunnelWatchdogTimer = null;
  }
  const safeInterval = Math.max(10_000, Math.min(300_000, Number(intervalMs) || DEFAULT_WATCHDOG_INTERVAL_MS));
  const safePublicInterval = getEffectivePublicProbeIntervalMs(publicProbeIntervalMs);
  const wdState = {
    consecutiveFailures: 0,
    healFailureCount: 0,
    lastHealAtMs: 0,
    backoffMs: 15_000,
    healing: false,
    healCapNotified: false,
    lastForeignPortKey: "",
    lastPublicProbeAtMs: 0,
    pendingPublicVerify: false,
    publicProbeCount: 0,
  };
  activeTunnelWatchdogTimer = setInterval(() => {
    if (!tryClaimWatchdogLease(Math.max(90_000, safeInterval * 3))) return;
    runTunnelWatchdogTick({
      port,
      alreadyServingMcpPort,
      publicProbeIntervalMs: safePublicInterval,
      state: wdState,
      onUpdate,
    }).catch(() => {});
  }, safeInterval);
  activeTunnelWatchdogTimer.unref?.();
  return () => {
    if (activeTunnelWatchdogTimer) {
      clearInterval(activeTunnelWatchdogTimer);
      activeTunnelWatchdogTimer = null;
    }
  };
}
