// Unified Quota Data Model, Adapter Skeleton, Error State Machine, Throttling & Last-Good Cache (B2).
//
// Single source of truth consumed by all four surfaces:
//   1. Quota Page (额度页)
//   2. MCP Dispatch Pre-check (派发前检查)
//   3. Settings · Pay-as-you-go Balances & Unofficial Channel Switches (设置·按量余额 + 非官方通道开关)
//   4. Low-Quota Alerts (低额度提醒)
//
// Hard boundaries:
//   - Credentials stay in memory or system Keychain only; never persisted in cache, never logged.
//   - No fabricated numbers, no zero-masquerading on failure, last-good retained with updatedAt on transient error.
//   - Unofficial endpoints labeled "非官方通道" with per-provider toggle; UI never uses the term "实验层".
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { homeDir } from "../platform.js";

const execFileAsync = promisify(execFile);

export const WINDOW_KINDS = Object.freeze([
  "window_5h",
  "window_week",
  "window_month",
  "credits_pool",
  "balance",
  "daily",
]);

export const WINDOW_UNITS = Object.freeze([
  "credits",
  "points",
  "usd",
  "cny",
  "percent",
  "requests",
]);

export const QUOTA_SOURCES = Object.freeze([
  "official",
  "panel_sync",
  "unofficial",
  "local_cache",
  "unavailable",
]);

export const QUOTA_SOURCE_LABELS = Object.freeze({
  official: "官方",
  panel_sync: "面板同步",
  unofficial: "非官方通道",
  local_cache: "本机缓存",
  unavailable: "查不到",
});

export const QUOTA_STATUSES = Object.freeze([
  "ok",
  "not_installed",
  "not_logged_in",
  "login_expired",
  "channel_invalid",
  "disabled",
  "paused_switched",
  "unavailable",
]);

export const ERROR_CODES = Object.freeze([
  "auth_expired",
  "channel_broken",
  "not_installed",
  "not_logged_in",
  "channel_disabled",
  "account_switched",
  "unavailable",
  "network",
  "rate_limited",
]);

export const SHARED_LOGIN_SWITCH_GROUPS = Object.freeze([
  Object.freeze(["zcode", "zhipu-coding"]),
]);

export function getCanonicalSwitchPair(providerId, accountId = "") {
  const pid = String(providerId || "").trim().toLowerCase();
  const aid = String(accountId || "").trim();
  return { providerId: pid, accountId: aid };
}

export function getSharedLoginSwitchSiblings(providerId) {
  const pid = String(providerId || "").trim().toLowerCase();
  if (!pid) return [];
  for (const grp of SHARED_LOGIN_SWITCH_GROUPS) {
    if (grp.includes(pid)) return grp.filter((x) => x !== pid);
  }
  return [];
}

export const COPY_UNOFFICIAL_NOTICE =
  "通过本机登录凭据调用厂商未公开接口，接口可能变更，账号风险自担；凭据仅在本机使用、不上传。";
export const COPY_UNAVAILABLE =
  "这家查不到额度，cooperation 不显示猜测数字。";
export const COPY_CREDITS_MULTIPLIER_NOTE =
  "不同模型消耗倍率不同，积分不可跨厂商比较";

export function formatLoginExpiredCopy(toolName = "原工具") {
  const name = String(toolName || "原工具").trim() || "原工具";
  return `登录已过期，去${name}重新登录后自动恢复。`;
}

export const CHANNEL_SWITCHES_SETTING_KEY = "quota_channel_switches_v1";
export const DEFAULT_MIN_REFRESH_INTERVAL_MS = 120_000;
export const DEFAULT_UNOFFICIAL_MIN_INTERVAL_MS = 360_000;
export const WAKE_MIN_REFRESH_INTERVAL_MS = 60_000;
export const UNOFFICIAL_WAKE_MIN_INTERVAL_MS = 90_000;
export const MAX_RATE_LIMIT_BACKOFF_MS = 60 * 60 * 1000; // 1 hour

// Strict allowlist for official-command adapters (no shell interpolation, ever)
export const ALLOWED_CLI_COMMANDS = new Set([
  "agy",
  "muse",
  "bl",
  "amp",
  "kiro-cli",
  "qoder",
  "codex",
  "claude",
  "opencode",
]);

/**
 * Per-provider channel classification metadata (source + toggle defaults).
 * Note: "defaultEnabled: false" marks opt-in unofficial adapters (B8);
 * user-facing UI NEVER uses the word "实验层".
 */
export const PROVIDER_CHANNEL_META = Object.freeze({
  gemini: { name: "Gemini / Antigravity", source: "official", defaultEnabled: true, toggleable: false },
  deepseek: { name: "DeepSeek", source: "official", defaultEnabled: true, toggleable: false },
  moonshot: { name: "Kimi", source: "official", defaultEnabled: true, toggleable: false },
  "moonshot-intl": { name: "Kimi（国际版）", source: "official", defaultEnabled: true, toggleable: false },
  "kimi-code": { name: "Kimi Code", source: "unofficial", defaultEnabled: false, toggleable: true, toolName: "Kimi Code" },
  "kimi-code-intl": { name: "Kimi Code（国际）", source: "unofficial", defaultEnabled: false, toggleable: true, toolName: "Kimi Code" },
  zhipu: { name: "智谱 GLM", source: "official", defaultEnabled: true, toggleable: false },
  "zhipu-coding": { name: "GLM Coding Plan", source: "unofficial", defaultEnabled: false, toggleable: true, toolName: "ZCode" },
  zcode: { name: "ZCode", source: "unofficial", defaultEnabled: false, toggleable: true, toolName: "ZCode" },
  zai: { name: "Z.ai", source: "official", defaultEnabled: true, toggleable: false },
  minimax: { name: "MiniMax", source: "official", defaultEnabled: true, toggleable: false },
  "minimax-intl": { name: "MiniMax（国际版）", source: "official", defaultEnabled: true, toggleable: false },
  "minimax-plan": { name: "MiniMax M Plan", source: "unofficial", defaultEnabled: false, toggleable: true, toolName: "MiniMax" },
  "minimax-plan-intl": { name: "MiniMax M Plan（国际版）", source: "unofficial", defaultEnabled: false, toggleable: true, toolName: "MiniMax" },
  openrouter: { name: "OpenRouter", source: "official", defaultEnabled: true, toggleable: false },
  "vercel-ai-gateway": { name: "Vercel AI Gateway", source: "official", defaultEnabled: true, toggleable: false, toolName: "Vercel" },
  aihubmix: { name: "AiHubMix", source: "official", defaultEnabled: true, toggleable: false, toolName: "AiHubMix" },
  "302ai": { name: "302.AI", source: "official", defaultEnabled: true, toggleable: false, toolName: "302.AI" },
  modelscope: { name: "ModelScope 魔搭", source: "official", defaultEnabled: true, toggleable: false, toolName: "ModelScope" },
  opencode: { name: "OpenCode Go", source: "official", defaultEnabled: true, toggleable: false },
  "opencode-go": { name: "OpenCode Go", source: "official", defaultEnabled: true, toggleable: false },
  openai: { name: "Codex / OpenAI", source: "unofficial", defaultEnabled: false, toggleable: true, toolName: "Codex" },
  codex: { name: "Codex", source: "unofficial", defaultEnabled: false, toggleable: true, toolName: "Codex" },
  anthropic: { name: "Claude", source: "unofficial", defaultEnabled: false, toggleable: true, toolName: "Claude Code" },
  claude: { name: "Claude", source: "unofficial", defaultEnabled: false, toggleable: true, toolName: "Claude Code" },
  workbuddy: { name: "WorkBuddy", source: "unofficial", defaultEnabled: false, toggleable: true, toolName: "WorkBuddy" },
  "workbuddy-intl": { name: "WorkBuddy（国际版）", source: "unofficial", defaultEnabled: false, toggleable: true, toolName: "WorkBuddy" },
  "github-copilot": { name: "GitHub Copilot", source: "unofficial", defaultEnabled: false, toggleable: true, toolName: "GitHub Copilot" },
  cursor: { name: "Cursor", source: "unofficial", defaultEnabled: false, toggleable: true, toolName: "Cursor" },
  "command-code": { name: "Command Code", source: "unofficial", defaultEnabled: false, toggleable: true, toolName: "Command Code" },
  windsurf: { name: "Windsurf", source: "local_cache", defaultEnabled: false, toggleable: true, toolName: "Windsurf" },
  kiro: { name: "Kiro", source: "official", defaultEnabled: true, toggleable: false, toolName: "Kiro" },
  "muse-code": { name: "Muse Code", source: "official", defaultEnabled: true, toggleable: false, toolName: "Muse Code" },
  qoder: { name: "Qoder", source: "official", defaultEnabled: true, toggleable: false, toolName: "Qoder" },
  amp: { name: "Amp", source: "official", defaultEnabled: true, toggleable: false, toolName: "Amp" },
  "factory-droid": { name: "Factory Droid", source: "official", defaultEnabled: true, toggleable: false, toolName: "Factory Droid" },
  "bailian-plan": { name: "阿里云百炼", source: "unofficial", defaultEnabled: false, toggleable: true, toolName: "百炼 CLI" },
  "bailian-intl": { name: "阿里云百炼（国际站）", source: "official", defaultEnabled: true, toggleable: false, toolName: "百炼国际站" },
  "bailian-api": { name: "阿里云百炼 按量 API", source: "unofficial", defaultEnabled: false, toggleable: true, toolName: "百炼 CLI" },
  supergrok: { name: "SuperGrok", source: "unofficial", defaultEnabled: false, toggleable: true, toolName: "Grok" },
  xai: { name: "xAI API", source: "official", defaultEnabled: true, toggleable: false, toolName: "xAI Console" },
  "opencode-zen": { name: "OpenCode Zen", source: "unofficial", defaultEnabled: false, toggleable: true, toolName: "OpenCode" },
  trae: { name: "Trae", source: "unofficial", defaultEnabled: false, toggleable: true, toolName: "Trae" },
  "trae-intl": { name: "Trae（国际版）", source: "unavailable", defaultEnabled: false, toggleable: false, toolName: "Trae" },
  muse: { name: "Muse（个人版）", source: "panel_sync", defaultEnabled: true, toggleable: false, toolName: "Muse.app" },
  siliconflow: { name: "SiliconFlow", source: "unavailable", defaultEnabled: true, toggleable: false, toolName: "SiliconFlow" },
  "siliconflow-intl": { name: "SiliconFlow（国际版）", source: "official", defaultEnabled: true, toggleable: false, toolName: "SiliconFlow" },
  qwen: { name: "阿里云百炼", source: "unavailable", defaultEnabled: true, toggleable: false, toolName: "阿里云百炼控制台" },
});

/**
 * Rollback flag for B2 coexistence: set GC_QUOTA_UNIFIED_ENGINE=0 to fall back to legacy path.
 */
export function isUnifiedQuotaEngineEnabled() {
  return process.env.GC_QUOTA_UNIFIED_ENGINE !== "0";
}

/**
 * Strip tokens, API keys, JWTs, and Bearer headers from any log or persisted string.
 */
export function redactSensitiveText(input) {
  let s = String(input ?? "");
  if (!s) return "";
  s = s.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [REDACTED]");
  s = s.replace(/Cloud-IDE-JWT\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Cloud-IDE-JWT [REDACTED]");
  s = s.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_JWT]");
  s = s.replace(/\b(sk-(?:proj-|ant-|cp-|or-v1-)?[A-Za-z0-9_-]{8,})\b/g, "[REDACTED_KEY]");
  s = s.replace(/\b(ghp|gho|ghu|ghs|ghr|xai|ak|pat)[_-][A-Za-z0-9_-]{8,}\b/gi, "[REDACTED_TOKEN]");
  s = s.replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|secret|token)\s*[:=]\s*["']?)(?!(?:Bearer|Cloud-IDE-JWT)\s+\[REDACTED\])([^\s"',}]{6,})/gi, "$1[REDACTED]");
  return s;
}

export class QuotaAdapterError extends Error {
  constructor(errorCode, message = "", { httpStatus = null, detail = "" } = {}) {
    const code = ERROR_CODES.includes(errorCode) ? errorCode : "channel_broken";
    super(redactSensitiveText(message || code));
    this.name = "QuotaAdapterError";
    this.errorCode = code;
    this.httpStatus = httpStatus;
    this.detail = redactSensitiveText(detail);
  }
}

export function classifyAdapterError(err) {
  if (err instanceof QuotaAdapterError) return err.errorCode;
  const explicit = String(err?.errorCode || "").trim();
  if (ERROR_CODES.includes(explicit)) return explicit;

  const status = Number(err?.httpStatus ?? err?.status ?? 0);
  if (status === 401 || status === 403) return "auth_expired";
  if (status === 429) return "rate_limited";
  if (status === 404 || status === 410 || status === 422) return "channel_broken";

  const code = String(err?.code || err?.cause?.code || "").toUpperCase();
  if (code === "ENOENT") return "not_installed";
  if (code === "ETIMEDOUT" || code === "ECONNREFUSED" || code === "ECONNRESET" || code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return "network";
  }

  const msg = String(err?.message || err || "");
  if (err?.name === "TimeoutError" || err?.name === "AbortError" || /timeout|network|fetch failed|ECONN|ENOTFOUND/i.test(msg)) {
    return "network";
  }
  if (/401|403|unauthorized|forbidden|expired|invalid.*token|login/i.test(msg)) return "auth_expired";
  if (/429|rate\s*limit|too many requests/i.test(msg)) return "rate_limited";
  if (/404|parse|unexpected token|schema|missing field|invalid json/i.test(msg)) return "channel_broken";
  return "channel_broken";
}

function clampPercent(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n * 10) / 10));
}

export function inferWindowKind(label, explicitKind = "") {
  if (WINDOW_KINDS.includes(explicitKind)) return explicitKind;
  const s = String(label || "").trim();
  if (/5\s*(h|小时)/i.test(s)) return "window_5h";
  if (/7\s*(d|天)|周|week/i.test(s)) return "window_week";
  if (/30\s*(d|天)|月|month/i.test(s)) return "window_month";
  if (/日|天|daily|24\s*h/i.test(s)) return "daily";
  if (/积分|credit|point/i.test(s)) return "credits_pool";
  if (/余额|balance/i.test(s)) return "balance";
  return "window_week";
}

export function inferWindowUnit(unit, kind = "") {
  const u = String(unit || "").trim().toLowerCase();
  if (WINDOW_UNITS.includes(u)) return u;
  if (u === "cny" || u === "rmb" || u === "¥") return "cny";
  if (u === "usd" || u === "$") return "usd";
  if (u === "积分" || u === "credit" || u === "credits") return "credits";
  if (u === "point" || u === "points") return "points";
  if (u === "req" || u === "requests" || u === "次") return "requests";
  if (kind === "credits_pool") return "credits";
  if (kind === "balance") return "usd";
  return "percent";
}

export function normalizeQuotaWindow(raw) {
  if (!raw || typeof raw !== "object") return null;
  const label = String(raw.label || "").trim() || "周期限额";
  const kind = inferWindowKind(label, String(raw.kind || "").trim());
  const unit = inferWindowUnit(raw.unit, kind);
  const remNum = raw.remaining !== undefined && raw.remaining !== null && raw.remaining !== "" ? Number(raw.remaining) : null;
  const totNum = raw.total !== undefined && raw.total !== null && raw.total !== "" ? Number(raw.total) : null;
  const remaining = remNum !== null && Number.isFinite(remNum) ? remNum : null;
  const total = totNum !== null && Number.isFinite(totNum) && totNum > 0 ? totNum : null;

  let usedPercent = raw.usedPercent !== undefined && raw.usedPercent !== null && raw.usedPercent !== ""
    ? clampPercent(raw.usedPercent)
    : null;
  // Allowed presentation conversion when both remaining and total are known
  if (usedPercent === null && remaining !== null && total !== null && total > 0) {
    usedPercent = clampPercent(((total - remaining) / total) * 100);
  }

  return {
    kind,
    label,
    remaining,
    total,
    usedPercent,
    unit,
    resetAt: raw.resetAt ? String(raw.resetAt) : null,
    expiresAt: raw.expiresAt ? String(raw.expiresAt) : null,
    estimated: Boolean(raw.estimated),
  };
}

export function normalizeQuotaPackages(rawPackages) {
  if (!Array.isArray(rawPackages) || rawPackages.length === 0) return null;
  const out = [];
  for (const pkg of rawPackages) {
    if (!pkg || typeof pkg !== "object") continue;
    const rem = Number(pkg.remaining);
    if (!Number.isFinite(rem) || rem < 0) continue;
    const tot = pkg.total !== undefined && pkg.total !== null && Number.isFinite(Number(pkg.total)) ? Number(pkg.total) : null;
    out.push({
      name: String(pkg.name || "积分包").trim(),
      remaining: rem,
      ...(tot !== null ? { total: tot } : {}),
      expiresAt: pkg.expiresAt ? String(pkg.expiresAt) : null,
    });
  }
  return out.length ? out : null;
}

export function normalizeFreeTier(raw) {
  if (!raw || typeof raw !== "object") return null;
  const rawModels = Array.isArray(raw.models) ? raw.models : [];
  const models = [];
  for (const item of rawModels.slice(0, 200)) {
    if (!item || typeof item !== "object") continue;
    const model = String(item.model || "").trim().slice(0, 120);
    if (!model) continue;
    const remaining = Number(item.remaining);
    const total = item.total !== null && item.total !== undefined && Number.isFinite(Number(item.total)) && Number(item.total) >= 0
      ? Number(item.total)
      : null;
    const used = item.used !== null && item.used !== undefined && Number.isFinite(Number(item.used)) && Number(item.used) >= 0
      ? Number(item.used)
      : null;
    models.push({
      model,
      remaining: Number.isFinite(remaining) && remaining >= 0 ? remaining : 0,
      total,
      used,
      expiresAt: item.expiresAt ? String(item.expiresAt).slice(0, 64) : null,
      active: Boolean(item.active),
      expired: Boolean(item.expired),
      exhausted: Boolean(item.exhausted),
    });
  }
  const totalModels = Number.isFinite(Number(raw.totalModels)) ? Math.max(0, Math.round(Number(raw.totalModels))) : models.length;
  if (totalModels === 0 && models.length === 0) return null;
  const activeModels = Number.isFinite(Number(raw.activeModels))
    ? Math.max(0, Math.round(Number(raw.activeModels)))
    : models.filter((m) => m.active).length;
  const exhaustedModels = Number.isFinite(Number(raw.exhaustedModels))
    ? Math.max(0, Math.round(Number(raw.exhaustedModels)))
    : models.filter((m) => !m.expired && m.exhausted).length;
  const expiredModels = Number.isFinite(Number(raw.expiredModels))
    ? Math.max(0, Math.round(Number(raw.expiredModels)))
    : models.filter((m) => m.expired).length;
  const totalRemainingTokens = Number.isFinite(Number(raw.totalRemainingTokens))
    ? Math.max(0, Math.round(Number(raw.totalRemainingTokens)))
    : models.filter((m) => m.active).reduce((s, m) => s + m.remaining, 0);
  const totalGrantTokens = Number.isFinite(Number(raw.totalGrantTokens))
    ? Math.max(0, Math.round(Number(raw.totalGrantTokens)))
    : models.filter((m) => m.active && m.total !== null).reduce((s, m) => s + m.total, 0);
  const activeWithDenom = models.filter((m) => m.active && m.total !== null && m.total > 0);
  const denomRemSum = activeWithDenom.reduce((s, m) => s + m.remaining, 0);
  const denomTotSum = activeWithDenom.reduce((s, m) => s + m.total, 0);
  const hasDenominator = denomTotSum > 0;
  const weightedRemainingPct = hasDenominator
    ? Math.max(0, Math.min(100, Math.round((denomRemSum / denomTotSum) * 1000) / 10))
    : null;
  return {
    totalModels,
    activeModels,
    exhaustedModels,
    expiredModels,
    totalRemainingTokens,
    totalGrantTokens,
    hasDenominator,
    weightedRemainingPct,
    earliestExpiresAt: raw.earliestExpiresAt ? String(raw.earliestExpiresAt).slice(0, 64) : null,
    stopOnExhaust: raw.stopOnExhaust === true ? true : (raw.stopOnExhaust === false ? false : null),
    models,
  };
}

export function resolveAccountDisplayLabel(rawLabel, { hasKey = false, providerId = "" } = {}) {
  const s = String(rawLabel || "").trim();
  if (s && s !== "主账号" && s !== "微信已登录") return s;
  if (providerId === "bailian-plan" || providerId === "bailian-intl") return hasKey ? "套餐 Key 账号" : "百炼 CLI 账号";
  if (providerId === "bailian-api") return hasKey ? "百炼按量 Key 账号" : "百炼 CLI 账号";
  return hasKey ? "API Key 账号" : "本机已登录";
}

export function maskAccountLabel(label) {
  const s = String(label || "").trim();
  if (!s || s === "主账号") return "本机已登录";
  if (s.includes("@")) {
    const [local, domain] = s.split("@");
    if (local && domain) {
      const keep = local.length <= 2 ? local[0] : local.slice(0, 2);
      return `${keep}***@${domain}`;
    }
  }
  return s;
}

export function statusMessageForRecord(record, toolName = "") {
  const name = toolName || PROVIDER_CHANNEL_META[record?.providerId]?.toolName || PROVIDER_CHANNEL_META[record?.providerId]?.name || record?.providerId || "原工具";
  if (record?.status === "login_expired" || record?.errorCode === "auth_expired") {
    return formatLoginExpiredCopy(name);
  }
  if (record?.status === "unavailable" || record?.errorCode === "unavailable") {
    return COPY_UNAVAILABLE;
  }
  if (record?.status === "paused_switched" || record?.errorCode === "account_switched") {
    return "本机已切换其他账号 · 已暂停同步";
  }
  if (record?.status === "disabled" || record?.errorCode === "channel_disabled") {
    const hasSaved = Boolean((Array.isArray(record?.windows) && record.windows.length > 0) || (Array.isArray(record?.packages) && record.packages.length > 0) || (record?.freeTier && record.freeTier.totalModels > 0) || record?.updatedAt);
    return hasSaved
      ? "非官方通道已关闭，已保留上次同步数据。"
      : "非官方通道未开启，开启后可自动查询。";
  }
  if (record?.status === "channel_invalid" || record?.errorCode === "channel_broken") {
    return "通道暂时失效，已保留上次同步数据，将在下个周期自动重试。";
  }
  if (record?.status === "not_logged_in" || record?.errorCode === "not_logged_in") {
    return `已安装 ${name}，还没登录。去 ${name} 登录后，额度会自动显示。`;
  }
  if (record?.status === "not_installed" || record?.errorCode === "not_installed") {
    return `未检测到 ${name}，安装并登录后即可自动显示额度。`;
  }
  if (record?.errorCode === "network") {
    return "网络暂时不可达，已保留上次同步数据，下个周期自动重试。";
  }
  if (record?.errorCode === "rate_limited") {
    return "请求过于频繁，已自动拉长刷新间隔并保留上次数据。";
  }
  return "";
}

/**
 * Normalize any partial record into the canonical Chapter 2.1 schema.
 */
export function normalizeQuotaRecord(raw = {}) {
  const providerId = String(raw.providerId || "").trim().toLowerCase();
  const meta = PROVIDER_CHANNEL_META[providerId] || {};
  const source = QUOTA_SOURCES.includes(raw.source) ? raw.source : (meta.source || "unavailable");
  const status = QUOTA_STATUSES.includes(raw.status) ? raw.status : (source === "unavailable" ? "unavailable" : "ok");
  const errorCode = ERROR_CODES.includes(raw.errorCode) ? raw.errorCode : (status === "unavailable" ? "unavailable" : null);
  const region = raw.region === "cn" || raw.region === "intl" ? raw.region : null;
  const windows = Array.isArray(raw.windows)
    ? raw.windows.map(normalizeQuotaWindow).filter(Boolean)
    : [];
  const packages = normalizeQuotaPackages(raw.packages);
  const freeTier = normalizeFreeTier(raw.freeTier);

    // Enforce iron rule: unavailable / not_installed / not_logged_in never expose fake numbers.
    // Disabled channels preserve last-good numbers (and clear nothing if none existed).
    const clearNumbers = status === "unavailable" || status === "not_installed" || status === "not_logged_in" || (status === "channel_invalid" && raw.clearWindows === true);

  const rec = {
    providerId,
    accountId: String(raw.accountId || `${providerId || "unknown"}-main`).trim(),
    accountLabel: resolveAccountDisplayLabel(raw.accountLabel, { providerId }),
    region,
    plan: raw.plan ? String(raw.plan).trim() : null,
    windows: clearNumbers ? [] : windows,
    packages: clearNumbers ? null : packages,
    ...(clearNumbers ? {} : (freeTier ? { freeTier } : {})),
    source,
    sourceLabel: QUOTA_SOURCE_LABELS[source] || QUOTA_SOURCE_LABELS.unavailable,
    status,
    updatedAt: raw.updatedAt ? String(raw.updatedAt) : null,
    errorCode,
    stale: Boolean(raw.stale),
    statusMessage: "",
  };
  rec.statusMessage = raw.statusMessage
    ? redactSensitiveText(raw.statusMessage)
    : statusMessageForRecord(rec);
  return rec;
}

/**
 * Pure state-machine error transition (Chapter 2.3).
 * Preserves last-good windows/packages/updatedAt on transient or expired failures.
 */
export function applyErrorTransition(prevRecord, errorCode, {
  providerId = "",
  accountId = "",
  accountLabel = "主账号",
  region = null,
  source = "official",
  toolName = "",
} = {}) {
  const code = ERROR_CODES.includes(errorCode) ? errorCode : "channel_broken";
  const prev = prevRecord ? normalizeQuotaRecord(prevRecord) : null;
  const pid = providerId || prev?.providerId || "";
  const aid = accountId || prev?.accountId || `${pid}-main`;
  const albl = accountLabel || prev?.accountLabel || "主账号";
  const effSource = QUOTA_SOURCES.includes(source) ? source : (prev?.source || PROVIDER_CHANNEL_META[pid]?.source || "unavailable");
  const hasLastGood = Boolean(prev && (prev.windows.length > 0 || prev.packages?.length > 0 || (prev.freeTier && prev.freeTier.totalModels > 0) || prev.updatedAt));

  let nextStatus;
  let keepLastGood = false;
  switch (code) {
    case "auth_expired":
      nextStatus = "login_expired";
      keepLastGood = true;
      break;
    case "channel_broken":
      nextStatus = "channel_invalid";
      keepLastGood = true;
      break;
    case "not_installed":
      nextStatus = "not_installed";
      keepLastGood = false;
      break;
    case "not_logged_in":
      nextStatus = "not_logged_in";
      keepLastGood = false;
      break;
    case "channel_disabled":
      nextStatus = "disabled";
      keepLastGood = true;
      break;
    case "account_switched":
      nextStatus = "paused_switched";
      keepLastGood = true;
      break;
    case "unavailable":
      nextStatus = "unavailable";
      keepLastGood = false;
      break;
    case "network":
    case "rate_limited":
      nextStatus = prev?.status || (hasLastGood ? "ok" : "channel_invalid");
      keepLastGood = true;
      break;
    default:
      nextStatus = "channel_invalid";
      keepLastGood = true;
  }

  const next = normalizeQuotaRecord({
    providerId: pid,
    accountId: aid,
    accountLabel: albl,
    region: region ?? prev?.region ?? null,
    plan: keepLastGood ? (prev?.plan ?? null) : null,
    windows: keepLastGood && prev ? prev.windows : [],
    packages: keepLastGood && prev ? prev.packages : null,
    freeTier: keepLastGood && prev ? (prev.freeTier ?? null) : null,
    source: code === "unavailable" ? "unavailable" : effSource,
    status: nextStatus,
    updatedAt: keepLastGood ? (prev?.updatedAt ?? null) : null,
    errorCode: code,
    stale: keepLastGood && hasLastGood,
  });
  next.statusMessage = statusMessageForRecord(next, toolName);
  return next;
}

function defaultCachePath() {
  const dir = process.env.GC_PROVIDERS_DIR || path.join(homeDir(), ".chouchoupaw");
  return path.join(dir, "quota-records-cache.json");
}

function defaultSwitchesFilePath() {
  const dir = process.env.GC_PROVIDERS_DIR || path.join(homeDir(), ".chouchoupaw");
  return path.join(dir, "quota-channel-switches.json");
}

export function recordKey(providerId, accountId) {
  return `${String(providerId || "").trim().toLowerCase()}:${String(accountId || "main").trim()}`;
}

/**
 * Create a QuotaEngine instance (adapter registry + throttling + backoff + last-good cache + switches).
 */
export function createQuotaEngine({
  cachePath = null,
  switchesPath = null,
  getSettingFn = null,
  setSettingFn = null,
  getSecretFn = null,
  setSecretFn = null,
  fetchImpl = fetch,
  execFileFn = execFileAsync,
  logger = console,
  nowFn = () => Date.now(),
  minIntervalMs = DEFAULT_MIN_REFRESH_INTERVAL_MS,
  unofficialMinIntervalMs = DEFAULT_UNOFFICIAL_MIN_INTERVAL_MS,
} = {}) {
  const adapters = new Map();
  const throttleState = new Map(); // "providerId:accountId" -> { lastAttemptMs, backoffMs, rateLimited, authPaused }
  let memoryCache = null; // Map<key, record>

  function throttleKey(providerId, accountId = "") {
    const pid = String(providerId || "").trim().toLowerCase();
    const aid = String(accountId || `${pid}-main`).trim();
    return `${pid}:${aid}`;
  }

  function clearThrottleKeys(providerId = "", accountId = "") {
    const pid = String(providerId || "").trim().toLowerCase();
    const aid = String(accountId || "").trim();
    if (!pid) {
      throttleState.clear();
      return;
    }
    if (aid) {
      throttleState.delete(`${pid}:${aid}`);
      return;
    }
    const prefix = `${pid}:`;
    for (const k of [...throttleState.keys()]) {
      if (k === pid || k.startsWith(prefix)) throttleState.delete(k);
    }
  }

  const resolveCachePath = () => cachePath || defaultCachePath();
  const resolveSwitchesPath = () => switchesPath || defaultSwitchesFilePath();

  function loadCacheMap() {
    if (memoryCache) return memoryCache;
    memoryCache = new Map();
    try {
      const p = resolveCachePath();
      if (fs.existsSync(p)) {
        const raw = JSON.parse(fs.readFileSync(p, "utf8"));
        const entries = raw?.records && typeof raw.records === "object" ? raw.records : {};
        for (const [k, v] of Object.entries(entries)) {
          if (v && typeof v === "object" && v.providerId) {
            memoryCache.set(k, normalizeQuotaRecord(v));
          }
        }
      }
    } catch {
      // corrupt cache starts fresh
    }
    return memoryCache;
  }

  function persistCacheMap() {
    const map = loadCacheMap();
    const p = resolveCachePath();
    const records = {};
    for (const [k, rec] of map.entries()) {
      // Strictly serialize only whitelisted Chapter 2.1 fields (never secrets)
      records[k] = normalizeQuotaRecord(rec);
    }
    const payload = redactSensitiveText(JSON.stringify({ version: 1, updatedAt: new Date(nowFn()).toISOString(), records }, null, 2));
    try {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      const tmp = `${p}.tmp.${process.pid}`;
      fs.writeFileSync(tmp, payload, { encoding: "utf8", mode: 0o600 });
      fs.renameSync(tmp, p);
    } catch {
      // best-effort persistence
    }
  }

  function isWildcardSwitchKey(key) {
    const raw = String(key || "").trim();
    if (!raw) return true;
    const idx = raw.indexOf(":");
    if (idx <= 0) return true;
    const pid = raw.slice(0, idx).trim().toLowerCase();
    const aid = raw.slice(idx + 1).trim();
    return !pid || pid === "*" || pid === "all" || !aid || aid === "*" || aid.toLowerCase() === "all";
  }

  function normalizeAccountSwitchKey(providerId, accountId = "") {
    const canon = getCanonicalSwitchPair(providerId, accountId);
    const pid = canon.providerId;
    const aid = canon.accountId;
    if (!pid || !aid || pid === "*" || pid === "all" || aid === "*" || aid.toLowerCase() === "all") {
      return "";
    }
    return `${pid}:${aid}`;
  }

  function loadSwitchStore() {
    let rawObj = null;
    if (typeof getSettingFn === "function") {
      try {
        const raw = getSettingFn(CHANNEL_SWITCHES_SETTING_KEY);
        if (raw) {
          const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) rawObj = parsed;
        }
      } catch {}
    }
    if (!rawObj) {
      try {
        const p = resolveSwitchesPath();
        if (fs.existsSync(p)) {
          const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) rawObj = parsed;
        }
      } catch {}
    }
    if (!rawObj || rawObj.version !== 2 || !rawObj.accounts || typeof rawObj.accounts !== "object" || Array.isArray(rawObj.accounts)) {
      return {
        version: 2,
        bailianSplitMigrated: true,
        accounts: {},
      };
    }
    const cleanAccounts = {};
    const droppedWildcards = [];
    for (const [k, v] of Object.entries(rawObj.accounts)) {
      if (typeof v !== "boolean" || !k) continue;
      if (isWildcardSwitchKey(k)) {
        droppedWildcards.push(String(k));
        continue;
      }
      const rawKey = String(k);
      const sep = rawKey.indexOf(":");
      const rawPid = sep > 0 ? rawKey.slice(0, sep).trim().toLowerCase() : "";
      const rawAid = sep > 0 ? rawKey.slice(sep + 1).trim() : "";
      const normKey = normalizeAccountSwitchKey(rawPid, rawAid);
      if (!normKey) continue;
      cleanAccounts[normKey] = v;
    }

    // One-time migration from unified bailian-api:* switch storage to independent
    // bailian-plan:* and bailian-api:* switches: preserve user's existing choice on both.
    let migratedBailianSplit = false;
    if (rawObj.bailianSplitMigrated !== true) {
      for (const [k, v] of Object.entries(cleanAccounts)) {
        if (!k.startsWith("bailian-api:")) continue;
        const aid = k.slice("bailian-api:".length);
        const planAid = aid === "bailian-api-main" ? "bailian-plan-main" : aid;
        const planKey = `bailian-plan:${planAid}`;
        if (!Object.prototype.hasOwnProperty.call(cleanAccounts, planKey)) {
          cleanAccounts[planKey] = v;
          migratedBailianSplit = true;
        }
      }
    }

    const store = {
      version: 2,
      bailianSplitMigrated: true,
      accounts: cleanAccounts,
    };
    if (droppedWildcards.length > 0 || migratedBailianSplit) {
      if (droppedWildcards.length > 0) {
        try {
          logger?.warn?.(`[quota] dropped legacy wildcard channel switches: ${droppedWildcards.join(", ")}`);
        } catch {}
      }
      saveSwitchStore(store);
    }
    return store;
  }

  function saveSwitchStore(store) {
    const cleanAccounts = {};
    for (const [k, v] of Object.entries(store?.accounts || {})) {
      if (typeof v === "boolean" && k && !isWildcardSwitchKey(k)) cleanAccounts[String(k)] = v;
    }
    const payload = {
      version: 2,
      bailianSplitMigrated: true,
      accounts: cleanAccounts,
    };
    if (typeof setSettingFn === "function") {
      try {
        setSettingFn(CHANNEL_SWITCHES_SETTING_KEY, JSON.stringify(payload));
      } catch {}
    }
    try {
      const p = resolveSwitchesPath();
      fs.mkdirSync(path.dirname(p), { recursive: true });
      const tmp = `${p}.tmp.${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: "utf8", mode: 0o600 });
      fs.renameSync(tmp, p);
    } catch {}
    return payload;
  }

  function getProviderChannelMeta(providerId) {
    const pid = String(providerId || "").trim().toLowerCase();
    const adapter = adapters.get(pid);
    const meta = PROVIDER_CHANNEL_META[pid] || {};
    const source = adapter?.source || meta.source || "unavailable";
    const defaultEnabled = adapter?.defaultEnabled !== undefined
      ? Boolean(adapter.defaultEnabled)
      : (meta.defaultEnabled !== undefined ? Boolean(meta.defaultEnabled) : source !== "unavailable");
    const toggleable = adapter?.toggleable !== undefined
      ? Boolean(adapter.toggleable)
      : (meta.toggleable !== undefined ? Boolean(meta.toggleable) : source === "unofficial");
    return {
      providerId: pid,
      name: adapter?.name || meta.name || pid,
      toolName: adapter?.toolName || meta.toolName || adapter?.name || meta.name || pid,
      source,
      defaultEnabled,
      toggleable,
    };
  }

  function isChannelEnabled(providerId, accountId = "") {
    const info = getProviderChannelMeta(providerId);
    if (!info.toggleable) return info.source !== "unavailable";
    const store = loadSwitchStore();
    const acctKey = normalizeAccountSwitchKey(info.providerId, accountId);
    if (acctKey && Object.prototype.hasOwnProperty.call(store.accounts, acctKey)) {
      return Boolean(store.accounts[acctKey]);
    }
    return info.defaultEnabled;
  }

  function setChannelEnabled(providerId, enabled, accountId = "", { syncSiblings = true } = {}) {
    const pid = String(providerId || "").trim().toLowerCase();
    const aid = String(accountId || "").trim();
    const key = normalizeAccountSwitchKey(pid, aid);
    if (!key) {
      return getChannelSwitchesView();
    }
    const info = getProviderChannelMeta(pid);
    const store = loadSwitchStore();
    store.accounts[key] = Boolean(enabled);
    const targetPairs = [[pid, aid]];
    if (syncSiblings) {
      for (const sibPid of getSharedLoginSwitchSiblings(pid)) {
        const sibMeta = getProviderChannelMeta(sibPid);
        if (!sibMeta.toggleable) continue;
        // Sync matching accountId and any existing switch keys for that sibling provider
        const sibExactKey = normalizeAccountSwitchKey(sibPid, aid);
        if (sibExactKey) store.accounts[sibExactKey] = Boolean(enabled);
        const prefix = `${sibPid}:`;
        for (const existingKey of Object.keys(store.accounts)) {
          if (existingKey.startsWith(prefix)) {
            store.accounts[existingKey] = Boolean(enabled);
          }
        }
        targetPairs.push([sibPid, aid]);
        if (aid === `${pid}-main`) {
          targetPairs.push([sibPid, `${sibPid}-main`]);
        }
      }
    }
    saveSwitchStore(store);
    for (const [tPid, tAid] of targetPairs) {
      if (enabled) {
        clearThrottleKeys(tPid, tAid);
      }
    }
    if (!enabled && info.toggleable) {
      // Transition cached records for this provider/account (and synced siblings) to disabled while preserving last-good numbers & updatedAt
      const map = loadCacheMap();
      let changed = false;
      const pidSet = new Set(targetPairs.map(([p]) => p));
      for (const [k, rec] of map.entries()) {
        if (pidSet.has(rec.providerId) && (!aid || rec.accountId === aid || rec.providerId !== pid)) {
          const recMeta = getProviderChannelMeta(rec.providerId);
          map.set(k, applyErrorTransition(rec, "channel_disabled", {
            providerId: rec.providerId,
            accountId: rec.accountId,
            accountLabel: rec.accountLabel,
            source: rec.source || "unofficial",
            toolName: recMeta.toolName,
          }));
          changed = true;
        }
      }
      if (changed) persistCacheMap();
    }
    return getChannelSwitchesView();
  }

  function clearAccountChannelSwitch(providerId, accountId) {
    const pid = String(providerId || "").trim().toLowerCase();
    const aid = String(accountId || "").trim();
    if (!pid || !aid) return getChannelSwitchesView();
    const store = loadSwitchStore();
    const key = normalizeAccountSwitchKey(pid, aid);
    if (Object.prototype.hasOwnProperty.call(store.accounts, key)) {
      delete store.accounts[key];
      saveSwitchStore(store);
    }
    const map = loadCacheMap();
    const rk = recordKey(pid, aid);
    if (map.has(rk)) {
      map.delete(rk);
      persistCacheMap();
    }
    clearThrottleKeys(pid, aid);
    return getChannelSwitchesView();
  }

  function getChannelSwitchesView() {
    const store = loadSwitchStore();
    const seen = new Set();
    const items = [];
    const allIds = [...new Set([...Object.keys(PROVIDER_CHANNEL_META), ...adapters.keys()])];
    for (const pid of allIds) {
      if (pid === "codex" || pid === "claude" || pid === "opencode-go") continue; // canonical aliases
      if (seen.has(pid)) continue;
      seen.add(pid);
      const info = getProviderChannelMeta(pid);
      if (!info.toggleable) continue;
      const hasAnyAcctOn = Object.entries(store.accounts).some(([k, v]) => v === true && k.startsWith(`${pid}:`));
      const enabled = hasAnyAcctOn ? true : info.defaultEnabled;
      items.push({
        providerId: pid,
        name: info.name,
        source: info.source,
        sourceLabel: QUOTA_SOURCE_LABELS[info.source],
        defaultEnabled: info.defaultEnabled,
        enabled,
      });
    }
    return {
      notice: COPY_UNOFFICIAL_NOTICE,
      items,
      accountSwitches: { ...store.accounts },
      anyEnabled: items.some((x) => x.enabled) || Object.values(store.accounts).some(Boolean),
    };
  }

  function buildAdapterContext(overrideFetch = null) {
    const effectiveFetch = overrideFetch || fetchImpl;
    return {
      pathExists: (p) => {
        try { return fs.existsSync(p); } catch { return false; }
      },
      readFileSafe: (p, maxBytes = 256 * 1024) => {
        try {
          const stat = fs.statSync(p);
          if (!stat.isFile() || stat.size > maxBytes) return null;
          return fs.readFileSync(p, "utf8");
        } catch {
          return null;
        }
      },
      getSecret: (authRef) => (typeof getSecretFn === "function" ? getSecretFn(authRef) : ""),
      setSecret: (authRef, val) => (typeof setSecretFn === "function" ? setSecretFn(authRef, val) : false),
      execCli: async (cmd, args = [], { timeoutMs = 10_000, maxBuffer = 512 * 1024 } = {}) => {
        const base = path.basename(String(cmd || "")).replace(/\.exe$/i, "");
        if (!ALLOWED_CLI_COMMANDS.has(base)) {
          throw new QuotaAdapterError("channel_broken", `CLI command not in allowlist: ${base}`);
        }
        try {
          const res = await execFileFn(cmd, Array.isArray(args) ? args.map(String) : [], {
            timeout: Math.max(1000, Math.min(30_000, Number(timeoutMs) || 10_000)),
            maxBuffer,
          });
          return { stdout: String(res?.stdout || ""), stderr: String(res?.stderr || "") };
        } catch (err) {
          if (err?.code === "ENOENT") {
            throw new QuotaAdapterError("not_installed", `${base} CLI not installed`);
          }
          throw new QuotaAdapterError(classifyAdapterError(err), redactSensitiveText(err?.stderr || err?.message || "CLI failed"));
        }
      },
      httpFetch: async (url, { method = "GET", headers = {}, body = undefined, timeoutMs = 10_000, retries = 1 } = {}) => {
        const maxAttempts = 1 + Math.max(0, Math.min(1, Number(retries) || 0));
        let lastErr = null;
        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
          try {
            const res = await effectiveFetch(url, {
              method,
              headers: {
                "User-Agent": "ChouChouPaw/1.5",
                Accept: "application/json",
                ...headers,
              },
              ...(body !== undefined ? { body } : {}),
              signal: AbortSignal.timeout(timeoutMs),
            });
            if (res.status === 401 || res.status === 403) {
              throw new QuotaAdapterError("auth_expired", `HTTP ${res.status}`, { httpStatus: res.status });
            }
            if (res.status === 429) {
              throw new QuotaAdapterError("rate_limited", "HTTP 429", { httpStatus: 429 });
            }
            if (res.status === 404 || res.status === 410) {
              throw new QuotaAdapterError("channel_broken", `HTTP ${res.status}`, { httpStatus: res.status });
            }
            return res;
          } catch (err) {
            if (err instanceof QuotaAdapterError) throw err;
            lastErr = err;
            if (attempt + 1 < maxAttempts) continue;
            throw new QuotaAdapterError(classifyAdapterError(err), redactSensitiveText(err?.message || "network error"));
          }
        }
        throw new QuotaAdapterError("network", redactSensitiveText(lastErr?.message || "network error"));
      },
      log: (level, msg) => {
        const safe = redactSensitiveText(msg);
        if (level === "error") logger?.error?.(`[quota-engine] ${safe}`);
        else if (level === "warn") logger?.warn?.(`[quota-engine] ${safe}`);
        else logger?.info?.(`[quota-engine] ${safe}`);
      },
    };
  }

  function registerAdapter(adapter) {
    if (!adapter || !adapter.id) throw new Error("Quota adapter requires an id");
    const id = String(adapter.id).trim().toLowerCase();
    adapters.set(id, { ...adapter, id });
    return adapters.get(id);
  }

  function getCachedRecord(providerId, accountId) {
    return loadCacheMap().get(recordKey(providerId, accountId)) || null;
  }

  function putRecord(record) {
    const norm = normalizeQuotaRecord(record);
    const map = loadCacheMap();
    map.set(recordKey(norm.providerId, norm.accountId), norm);
    persistCacheMap();
    return norm;
  }

  function getAllCachedRecords() {
    return [...loadCacheMap().values()];
  }

  function clearCache() {
    memoryCache = new Map();
    try {
      const p = resolveCachePath();
      if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch {}
    throttleState.clear();
  }

  async function runUsage(providerId, account, { force = false, fetchImpl: overrideFetch = null, nowMs = nowFn() } = {}) {
    const pid = String(providerId || "").trim().toLowerCase();
    const aid = String(account?.id || account?.accountId || `${pid}-main`).trim();
    const albl = resolveAccountDisplayLabel(account?.label || account?.accountLabel, { hasKey: Boolean(account?.hasKey), providerId: pid });
    const info = getProviderChannelMeta(pid);
    const prev = getCachedRecord(pid, aid);

    if (info.source === "unavailable") {
      const unavail = applyErrorTransition(null, "unavailable", {
        providerId: pid,
        accountId: aid,
        accountLabel: albl,
        source: "unavailable",
        toolName: info.toolName,
      });
      return putRecord(unavail);
    }

    if (info.toggleable && !isChannelEnabled(pid, aid)) {
      const disabledRec = applyErrorTransition(prev, "channel_disabled", {
        providerId: pid,
        accountId: aid,
        accountLabel: albl,
        source: info.source || "unofficial",
        toolName: info.toolName,
      });
      return putRecord(disabledRec);
    }

    const adapter = adapters.get(pid);
    if (!adapter || typeof adapter.usage !== "function") {
      if (prev) return prev;
      return normalizeQuotaRecord({
        providerId: pid,
        accountId: aid,
        accountLabel: albl,
        source: info.source,
        status: "unavailable",
        errorCode: "unavailable",
      });
    }

    // Throttle / rate-limit backoff check (scoped per providerId + accountId)
    const baseMin = info.source === "unofficial" ? unofficialMinIntervalMs : minIntervalMs;
    const tKey = throttleKey(pid, aid);
    const tState = throttleState.get(tKey) || { lastAttemptMs: 0, backoffMs: baseMin, rateLimited: false };
    const elapsed = nowMs - tState.lastAttemptMs;
    if (tState.lastAttemptMs > 0) {
      if (tState.rateLimited && elapsed < tState.backoffMs) {
        return prev || applyErrorTransition(prev, "rate_limited", {
          providerId: pid,
          accountId: aid,
          accountLabel: albl,
          source: info.source,
          toolName: info.toolName,
        });
      }
      if (!force && prev && prev.status === "ok" && elapsed < baseMin) {
        return prev;
      }
    }

    tState.lastAttemptMs = nowMs;
    throttleState.set(tKey, tState);

    const ctx = buildAdapterContext(overrideFetch);
    try {
      const rawRes = await adapter.usage(ctx, account);
      const next = normalizeQuotaRecord({
        providerId: pid,
        accountId: aid,
        accountLabel: rawRes?.accountLabel || albl,
        region: rawRes?.region ?? account?.region ?? null,
        plan: rawRes?.plan ?? account?.plan ?? null,
        windows: Array.isArray(rawRes?.windows) ? rawRes.windows : [],
        packages: rawRes?.packages ?? null,
        source: rawRes?.source || adapter.source || info.source,
        status: rawRes?.status || "ok",
        updatedAt: rawRes?.updatedAt || new Date(nowMs).toISOString(),
        errorCode: rawRes?.errorCode || null,
        stale: false,
        statusMessage: rawRes?.statusMessage || "",
      });
      // Reset rate-limit backoff on success
      throttleState.set(tKey, { lastAttemptMs: nowMs, backoffMs: baseMin, rateLimited: false });
      return putRecord(next);
    } catch (err) {
      const errCode = classifyAdapterError(err);
      if (errCode === "rate_limited") {
        const nextBackoff = Math.min(MAX_RATE_LIMIT_BACKOFF_MS, Math.max(baseMin * 2, (tState.backoffMs || baseMin) * 2));
        throttleState.set(tKey, { lastAttemptMs: nowMs, backoffMs: nextBackoff, rateLimited: true });
      }
      ctx.log("warn", `${pid} usage failed (${errCode}): ${err?.message || err}`);
      const degraded = applyErrorTransition(prev, errCode, {
        providerId: pid,
        accountId: aid,
        accountLabel: albl,
        region: account?.region ?? prev?.region ?? null,
        source: adapter.source || info.source,
        toolName: info.toolName,
      });
      return putRecord(degraded);
    }
  }

  function checkThrottle(providerId, accountId = "", { force = false, reason = "", nowMs = nowFn() } = {}) {
    const pid = String(providerId || "").trim().toLowerCase();
    const aid = String(accountId || `${pid}-main`).trim();
    const info = getProviderChannelMeta(pid);
    const prev = getCachedRecord(pid, aid);
    if (force) return { allowed: true, cachedRecord: prev };
    const isWake = reason === "wake" || reason === "startup" || reason === "system_wake";
    const baseMin = info.source === "unofficial"
      ? (isWake ? Math.min(unofficialMinIntervalMs, UNOFFICIAL_WAKE_MIN_INTERVAL_MS) : unofficialMinIntervalMs)
      : (isWake ? Math.min(minIntervalMs, WAKE_MIN_REFRESH_INTERVAL_MS) : minIntervalMs);
    const tKey = throttleKey(pid, aid);
    const tState = throttleState.get(tKey);
    if (!tState || !(tState.lastAttemptMs > 0)) return { allowed: true, cachedRecord: prev };
    const elapsed = Math.max(0, nowMs - tState.lastAttemptMs);
    if (tState.rateLimited && elapsed < tState.backoffMs) {
      return {
        allowed: false,
        reason: "rate_limited",
        retryAfterMs: tState.backoffMs - elapsed,
        cachedRecord: prev,
      };
    }
    if (tState.authPaused) {
      return {
        allowed: false,
        reason: "auth_paused",
        retryAfterMs: 0,
        cachedRecord: prev,
      };
    }
    if (prev && prev.status === "ok" && elapsed < baseMin) {
      return {
        allowed: false,
        reason: "min_interval",
        retryAfterMs: baseMin - elapsed,
        cachedRecord: prev,
      };
    }
    return { allowed: true, cachedRecord: prev };
  }

  function recordThrottleOutcome(providerId, record, { nowMs = nowFn(), accountId = "" } = {}) {
    const pid = String(providerId || "").trim().toLowerCase();
    const aid = String(accountId || record?.accountId || `${pid}-main`).trim();
    const tKey = throttleKey(pid, aid);
    const info = getProviderChannelMeta(pid);
    const baseMin = info.source === "unofficial" ? unofficialMinIntervalMs : minIntervalMs;
    const prevState = throttleState.get(tKey) || { lastAttemptMs: 0, backoffMs: baseMin, rateLimited: false, authPaused: false };
    if (record?.status === "ok") {
      throttleState.set(tKey, { lastAttemptMs: nowMs, backoffMs: baseMin, rateLimited: false, authPaused: false });
      return;
    }
    if (record?.errorCode === "rate_limited") {
      const nextBackoff = Math.min(MAX_RATE_LIMIT_BACKOFF_MS, Math.max(baseMin * 2, (prevState.backoffMs || baseMin) * 2));
      throttleState.set(tKey, { lastAttemptMs: nowMs, backoffMs: nextBackoff, rateLimited: true, authPaused: false });
      return;
    }
    if (record?.errorCode === "auth_expired" || record?.status === "login_expired") {
      throttleState.set(tKey, { lastAttemptMs: nowMs, backoffMs: baseMin, rateLimited: false, authPaused: true });
      return;
    }
    throttleState.set(tKey, { ...prevState, lastAttemptMs: nowMs });
  }

  function clearThrottle(providerId = "", accountId = "") {
    clearThrottleKeys(providerId, accountId);
  }

  return {
    registerAdapter,
    getAdapter: (id) => adapters.get(String(id || "").trim().toLowerCase()) || null,
    listAdapters: () => [...adapters.values()],
    isChannelEnabled,
    setChannelEnabled,
    clearAccountChannelSwitch,
    getChannelSwitchesView,
    getProviderChannelMeta,
    getCachedRecord,
    getAllCachedRecords,
    putRecord,
    clearCache,
    runUsage,
    checkThrottle,
    recordThrottleOutcome,
    clearThrottle,
    getThrottleState: (id, accountId = "") => {
      const pid = String(id || "").trim().toLowerCase();
      const aid = String(accountId || "").trim();
      if (!pid) return null;
      if (aid) return throttleState.get(throttleKey(pid, aid)) || null;
      const direct = throttleState.get(throttleKey(pid, "")) || throttleState.get(pid);
      if (direct) return direct;
      const prefix = `${pid}:`;
      let latest = null;
      for (const [k, v] of throttleState.entries()) {
        if (k.startsWith(prefix) && (!latest || (v?.lastAttemptMs || 0) >= (latest?.lastAttemptMs || 0))) {
          latest = v;
        }
      }
      return latest;
    },
  };
}

/**
 * Convert a legacy provider fetchQuota() snapshot into a canonical Chapter 2.1 unified record.
 */
export function legacySnapshotToUnifiedRecord(provider, account, snapshot, { prevRecord = null, channelEnabled = true } = {}) {
  const pid = String(provider?.id || snapshot?.providerId || "").trim().toLowerCase();
  const aid = String(account?.id || snapshot?.accountId || `${pid}-main`).trim();
  const albl = resolveAccountDisplayLabel(account?.label, { hasKey: Boolean(account?.hasKey), providerId: pid });
  const meta = PROVIDER_CHANNEL_META[pid] || {};
  const toolName = meta.toolName || provider?.name || pid;

  const rawSource = String(snapshot?.source || "");
  const isOfficialKeyMode = (pid === "zcode" || pid === "zhipu-coding") && Boolean(account?.hasKey) && rawSource !== "zcode_local" && rawSource !== "unofficial";
  const isBailianApiWithKey = pid === "bailian-api" && Boolean(account?.hasKey || snapshot?.keyConnected);
  if (meta.source === "unofficial" && !channelEnabled && !isOfficialKeyMode && !isBailianApiWithKey) {
    return applyErrorTransition(prevRecord, "channel_disabled", {
      providerId: pid,
      accountId: aid,
      accountLabel: albl,
      source: "unofficial",
      toolName,
    });
  }

  if (snapshot?.error) {
    const errCode = classifyAdapterError({ message: snapshot.error, httpStatus: Number((String(snapshot.error).match(/HTTP\s+(\d{3})/) || [])[1] || 0) });
    return applyErrorTransition(prevRecord, errCode, {
      providerId: pid,
      accountId: aid,
      accountLabel: albl,
      source: isOfficialKeyMode ? "official" : (meta.source || "official"),
      toolName,
    });
  }

  let source = isOfficialKeyMode ? "official" : (meta.source || "official");
  if (rawSource === "codex_local" || rawSource === "claude_local" || rawSource === "workbuddy_api" || rawSource === "zcode_local" || rawSource === "unofficial") {
    source = "unofficial";
  } else if (rawSource === "muse_app_ax" || rawSource === "workbuddy_panel_ax") {
    source = "panel_sync";
  } else if (rawSource === "local_cache") {
    source = "local_cache";
  } else if (rawSource === "manual" || rawSource === "local_detected") {
    source = meta.source || "unavailable";
  }

  const windows = [];
  for (const w of Array.isArray(snapshot?.windows) ? snapshot.windows : []) {
    const norm = normalizeQuotaWindow({
      kind: inferWindowKind(w.label, w.kind),
      label: w.label || "周期限额",
      remaining: w.remaining ?? null,
      total: w.total ?? null,
      usedPercent: w.usedPercent,
      unit: w.unit || "percent",
      resetAt: w.resetAt || null,
      expiresAt: w.expiresAt || null,
      // Only GLM/Z.ai absolute-value conversion may set estimated=true
      estimated: Boolean(w.estimated) && (pid === "zhipu" || pid === "zai"),
    });
    if (norm) windows.push(norm);
  }

  if (snapshot?.balance && snapshot.balance.amount !== null && snapshot.balance.amount !== undefined && Number.isFinite(Number(snapshot.balance.amount))) {
    const cur = String(snapshot.balance.currency || "USD").trim().toLowerCase();
    windows.push(normalizeQuotaWindow({
      kind: "balance",
      label: "账户余额",
      remaining: Number(snapshot.balance.amount),
      total: null,
      usedPercent: null,
      unit: cur === "cny" || cur === "rmb" ? "cny" : "usd",
      resetAt: null,
      expiresAt: null,
      estimated: false,
    }));
  }

  let packages = null;
  if (snapshot?.credits && Number.isFinite(Number(snapshot.credits.remaining))) {
    const hasCreditsWin = windows.some((w) => w.kind === "credits_pool");
    if (!hasCreditsWin) {
      windows.push(normalizeQuotaWindow({
        kind: "credits_pool",
        label: "积分池",
        remaining: Number(snapshot.credits.remaining),
        total: snapshot.credits.total ?? null,
        usedPercent: snapshot.credits.total > 0
          ? clampPercent(((snapshot.credits.total - snapshot.credits.remaining) / snapshot.credits.total) * 100)
          : null,
        unit: "credits",
        resetAt: snapshot.credits.resetAt || null,
        expiresAt: snapshot.credits.expiresAt || null,
        estimated: false,
      }));
    }
    if (Array.isArray(snapshot.credits.packages) && snapshot.credits.packages.length) {
      packages = normalizeQuotaPackages(snapshot.credits.packages);
    } else if (snapshot.credits.breakdown && typeof snapshot.credits.breakdown === "object") {
      const pkgs = [];
      const labels = { plan: "基础包", addon: "加购包", reward: "赠送/奖励包" };
      for (const [k, label] of Object.entries(labels)) {
        const v = Number(snapshot.credits.breakdown[k]);
        if (Number.isFinite(v) && v > 0) {
          pkgs.push({ name: label, remaining: v, expiresAt: snapshot.credits.breakdownExpiresAt?.[k] || null });
        }
      }
      packages = pkgs.length ? pkgs : null;
    }
  }

  let region = snapshot?.region === "cn" || snapshot?.region === "intl" ? snapshot.region : null;
  const baseUrl = String(provider?.baseUrl || "").toLowerCase();
  if (!region) {
    if (baseUrl.includes(".cn") || baseUrl.includes("bigmodel") || baseUrl.includes("aliyun") || baseUrl.includes("tencent")) {
      region = "cn";
    } else if (baseUrl.includes("z.ai") || baseUrl.includes("workbuddy.ai") || baseUrl.includes(".com") || baseUrl.includes(".ai")) {
      if (pid === "zhipu" || pid === "zai" || pid === "zcode" || pid === "zhipu-coding" || pid === "workbuddy" || pid === "minimax" || pid === "moonshot" || pid === "siliconflow") {
        region = baseUrl.includes("moonshot.cn") || baseUrl.includes("minimax.cn") || baseUrl.includes("siliconflow.cn") ? "cn" : "intl";
      }
    }
  }

  const freeTier = normalizeFreeTier(snapshot?.freeTier);
  const hasData = (windows.length > 0 || Boolean(packages?.length) || Boolean(freeTier && freeTier.totalModels > 0))
    && snapshot?.status !== "channel_invalid"
    && snapshot?.status !== "login_expired"
    && snapshot?.status !== "disabled"
    && snapshot?.status !== "not_logged_in"
    && snapshot?.status !== "not_installed"
    && snapshot?.status !== "unavailable";
  let status = "ok";
  let errorCode = null;
  if (!hasData) {
    if (source === "unavailable" || snapshot?.balance?.raw || snapshot?.status === "unavailable") {
      status = "unavailable";
      errorCode = "unavailable";
      source = "unavailable";
    } else if (snapshot?.status === "disabled" || snapshot?.errorCode === "channel_disabled") {
      status = "disabled";
      errorCode = "channel_disabled";
    } else if (snapshot?.status === "login_expired" || snapshot?.errorCode === "auth_expired") {
      status = "login_expired";
      errorCode = "auth_expired";
    } else if (snapshot?.status === "channel_invalid" || snapshot?.status === "local_logged_in" || snapshot?.errorCode === "channel_broken") {
      status = "channel_invalid";
      errorCode = "channel_broken";
    } else if (snapshot?.status === "not_installed") {
      status = "not_installed";
      errorCode = "not_installed";
    } else if (
      snapshot?.status === "not_logged_in" ||
      rawSource === "balance_api" ||
      rawSource === "opencode_go" ||
      rawSource === "claude_local" ||
      rawSource === "codex_local" ||
      rawSource === "zcode_local" ||
      rawSource === "workbuddy_api" ||
      rawSource === "unofficial" ||
      rawSource === "official" ||
      rawSource === "local_cache" ||
      rawSource === "muse_app_ax" ||
      rawSource === "workbuddy_panel_ax"
    ) {
      status = "not_logged_in";
      errorCode = "not_logged_in";
    } else {
      status = "unavailable";
      errorCode = "unavailable";
      source = "unavailable";
    }
  }

  const resolvedLabel = snapshot?.accountLabel
    ? resolveAccountDisplayLabel(snapshot.accountLabel, { hasKey: Boolean(account?.hasKey), providerId: pid })
    : albl;

  return normalizeQuotaRecord({
    providerId: pid,
    accountId: aid,
    accountLabel: maskAccountLabel(resolvedLabel),
    region,
    plan: snapshot?.plan || account?.plan || null,
    windows,
    packages,
    ...(freeTier ? { freeTier } : {}),
    source,
    status,
    updatedAt: hasData ? (snapshot?.updatedAt || new Date().toISOString()) : (prevRecord?.updatedAt || null),
    errorCode,
    stale: false,
    ...(status !== "ok" ? { clearWindows: true } : {}),
    ...(status !== "ok" && snapshot?.note ? { statusMessage: snapshot.note } : {}),
  });
}

/**
 * Convert built-in getCooperationQuota() snapshot (Antigravity + Gemini App) into unified records.
 */
export function geminiQuotaToUnifiedRecords(quotaSnap) {
  if (!quotaSnap || typeof quotaSnap !== "object") return [];
  const records = [];
  const acctId = String(quotaSnap.active_account_id || "gemini-main").trim();
  const acctLabel = maskAccountLabel(quotaSnap.account_email || quotaSnap.account_label || "Gemini");
  const updatedAt = quotaSnap.fetched_at || quotaSnap.updated_at || new Date().toISOString();

  const pools = Array.isArray(quotaSnap.agy_pools) && quotaSnap.agy_pools.length
    ? quotaSnap.agy_pools
    : (Array.isArray(quotaSnap.pools) ? quotaSnap.pools : []);
  const agyWindows = [];
  for (const pool of pools) {
    const title = String(pool?.title || pool?.pool || "").trim();
    const wins = Array.isArray(pool?.windows) ? pool.windows : [];
    if (wins.length) {
      for (const w of wins) {
        if (w?.pct === null || w?.pct === undefined || !Number.isFinite(Number(w.pct))) continue;
        const remPct = Number(w.pct);
        agyWindows.push(normalizeQuotaWindow({
          kind: w.kind === "5h" ? "window_5h" : (w.kind === "weekly" ? "window_week" : inferWindowKind(w.label)),
          label: `${title}${w.label ? ` · ${w.label}` : ""}`,
          remaining: null,
          total: null,
          usedPercent: clampPercent(100 - remPct),
          unit: "percent",
          resetAt: w.reset_iso || null,
          estimated: false,
        }));
      }
    } else if (pool?.pct !== null && pool?.pct !== undefined && Number.isFinite(Number(pool.pct))) {
      agyWindows.push(normalizeQuotaWindow({
        kind: "window_5h",
        label: title || "Antigravity",
        remaining: null,
        total: null,
        usedPercent: clampPercent(100 - Number(pool.pct)),
        unit: "percent",
        resetAt: null,
        estimated: false,
      }));
    }
  }
  if (agyWindows.length) {
    records.push(normalizeQuotaRecord({
      providerId: "gemini",
      accountId: acctId,
      accountLabel: acctLabel,
      region: null,
      plan: quotaSnap.plan || quotaSnap.tier || null,
      windows: agyWindows,
      packages: null,
      source: "official",
      status: "ok",
      updatedAt,
      errorCode: null,
      stale: false,
    }));
  }

  const gem = quotaSnap.gemini_app;
  if (gem && gem.official_synced) {
    const gemWins = [];
    if (Number.isFinite(Number(gem.current_remaining_pct))) {
      gemWins.push(normalizeQuotaWindow({
        kind: "window_5h",
        label: "5 小时",
        remaining: null,
        total: null,
        usedPercent: clampPercent(100 - Number(gem.current_remaining_pct)),
        unit: "percent",
        resetAt: gem.current_reset_iso || null,
        estimated: false,
      }));
    }
    if (Number.isFinite(Number(gem.weekly_remaining_pct))) {
      gemWins.push(normalizeQuotaWindow({
        kind: "window_week",
        label: "每周限额",
        remaining: null,
        total: null,
        usedPercent: clampPercent(100 - Number(gem.weekly_remaining_pct)),
        unit: "percent",
        resetAt: gem.weekly_reset_iso || null,
        estimated: false,
      }));
    }
    if (gemWins.length) {
      records.push(normalizeQuotaRecord({
        providerId: "gemini-app",
        accountId: acctId,
        accountLabel: acctLabel,
        region: null,
        plan: quotaSnap.plan || quotaSnap.tier || null,
        windows: gemWins,
        packages: null,
        source: "official",
        status: "ok",
        updatedAt: gem.synced_at || updatedAt,
        errorCode: null,
        stale: false,
      }));
    }
  }
  return records;
}

export const defaultQuotaEngine = createQuotaEngine();
