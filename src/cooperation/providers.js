// Multi-provider quota/account panel: Provider Registry + Account Vault + Quota Adapter.
// Config (non-secret) lives in ~/.chouchoupaw/providers.json (user data dir, not repo).
// Secrets live in macOS Keychain (service: com.gemini.cooperation.providers) on macOS,
// with automatic 0600 local file fallback (~/.chouchoupaw/provider-secrets.json)
// on non-macOS or isolated test directories; never returned to UI, never logged.
import { execFile, execFileSync } from "node:child_process";
import { createDecipheriv, createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { getAuditLogPath } from "../audit.js";
import { normalizeMcpCaller } from "../caller_context.js";
import { homeDir } from "../platform.js";
import { findCliBinary, pathExists } from "../local_tools_scanner.js";
import {
  PROVIDER_CHANNEL_META,
  applyErrorTransition,
  defaultQuotaEngine,
  isUnifiedQuotaEngineEnabled,
  legacySnapshotToUnifiedRecord,
  redactSensitiveText,
} from "./quota_model.js";
import { recordQuotaSnapshotSample } from "./quota_snapshots.js";

const execFileAsync = promisify(execFile);
const KEYCHAIN_SERVICE = "com.gemini.cooperation.providers";

export const PRESET_PROVIDERS = [
  { id: "gemini", name: "Gemini", adapter: "gemini_existing", baseUrl: "" },
  { id: "openai", name: "GPT / Codex", adapter: "balance_api", baseUrl: "https://api.openai.com" },
  { id: "anthropic", name: "Claude", adapter: "local_auto", baseUrl: "https://api.anthropic.com" },
  { id: "xai", name: "Grok", adapter: "balance_api", baseUrl: "https://api.x.ai" },
  { id: "moonshot", name: "Kimi", adapter: "balance_api", baseUrl: "https://api.moonshot.cn" },
  { id: "deepseek", name: "DeepSeek", adapter: "balance_api", baseUrl: "https://api.deepseek.com" },
  { id: "zhipu", name: "GLM", adapter: "balance_api", baseUrl: "https://open.bigmodel.cn" },
];

export const AUTH_TYPES = new Set(["api_key", "oauth_cli", "session_ref"]);
const VALID_ADAPTERS = new Set(["gemini_existing", "balance_api", "opencode_go", "local_auto", "muse_app", "unavailable"]);
export const UNAVAILABLE_PROVIDER_IDS = new Set([
  "trae-intl", "siliconflow", "qwen",
]);
// No-quota local/BYOK/retired tools: strictly excluded from quota accounts & add-account lists (dispatch/scan only)
export const NO_QUOTA_TOOL_IDS = new Set([
  "cline", "aider", "goose", "klaus", "cherry-studio", "lm-studio", "ollama", "ollama-app", "hunyuan",
  "zed", "cherry-cloud", "lmstudio-cloud",
]);

/**
 * Canonical 7 dual-region brands (Plan 1).
 * Single source of truth for brand-merged cards, region tabs, ledger separation,
 * Manage Models brand grouping, and Add Account region auto-detection.
 * Non-region separate ledgers (kimi-code, qoder, muse vs muse-code, opencode vs zen,
 * supergrok vs xai) are intentionally NOT listed as region tabs here.
 */
export const DUAL_REGION_BRANDS = Object.freeze([
  Object.freeze({
    brand: "zcode",
    name: "ZCode / Z.ai",
    category: "vendor",
    cn: Object.freeze({
      providerId: "zcode",
      ledger: "zcode-cn",
      region: "cn",
      tabLabel: "国内版（ZCode）",
      badgeLabel: "国内版",
      baseUrl: "https://open.bigmodel.cn",
      apiKeyUrl: "https://bigmodel.cn/usercenter/apikeys",
      homeUrl: "https://bigmodel.cn/",
      homeLabel: "bigmodel.cn",
    }),
    intl: Object.freeze({
      providerId: "zai",
      ledger: "zcode-intl",
      region: "intl",
      tabLabel: "国际版（Z.ai）",
      badgeLabel: "国际版",
      baseUrl: "https://api.z.ai",
      apiKeyUrl: "https://z.ai/manage-apikey/apikey-list",
      homeUrl: "https://z.ai/",
      homeLabel: "z.ai",
    }),
  }),
  Object.freeze({
    brand: "kimi",
    name: "Kimi",
    category: "vendor",
    cn: Object.freeze({
      providerId: "moonshot",
      ledger: "kimi-cn",
      region: "cn",
      tabLabel: "国内版",
      badgeLabel: "国内版",
      baseUrl: "https://api.moonshot.cn",
      apiKeyUrl: "https://platform.moonshot.cn/console/api-keys",
      homeUrl: "https://platform.moonshot.cn/",
      homeLabel: "platform.moonshot.cn",
    }),
    intl: Object.freeze({
      providerId: "moonshot-intl",
      ledger: "kimi-intl",
      region: "intl",
      tabLabel: "国际版",
      badgeLabel: "国际版",
      baseUrl: "https://api.moonshot.ai",
      apiKeyUrl: "https://platform.moonshot.ai/console/api-keys",
      homeUrl: "https://platform.moonshot.ai/",
      homeLabel: "platform.moonshot.ai",
    }),
  }),
  Object.freeze({
    brand: "kimi-code",
    name: "Kimi Code",
    category: "vendor",
    cn: Object.freeze({
      providerId: "kimi-code",
      ledger: "kimi-code-cn",
      region: "cn",
      tabLabel: "国内版",
      badgeLabel: "国内版",
      baseUrl: "https://api.kimi.com/coding/v1",
      apiKeyUrl: "https://www.kimi.com/code/console",
      homeUrl: "https://www.kimi.com/code",
      homeLabel: "kimi.com",
    }),
    intl: Object.freeze({
      providerId: "kimi-code-intl",
      ledger: "kimi-code-intl",
      region: "intl",
      tabLabel: "国际版",
      badgeLabel: "国际版",
      baseUrl: "https://api.kimi.ai/coding/v1",
      apiKeyUrl: "https://www.kimi.ai/code/console",
      homeUrl: "https://www.kimi.ai/code",
      homeLabel: "kimi.ai",
    }),
  }),
  Object.freeze({
    brand: "minimax",
    name: "MiniMax",
    category: "vendor",
    cn: Object.freeze({
      providerId: "minimax",
      ledger: "minimax-cn",
      region: "cn",
      tabLabel: "国内版",
      badgeLabel: "国内版",
      baseUrl: "https://api.minimax.cn",
      apiKeyUrl: "https://platform.minimaxi.com/",
      homeUrl: "https://platform.minimaxi.com/",
      homeLabel: "platform.minimaxi.com",
    }),
    intl: Object.freeze({
      providerId: "minimax-intl",
      ledger: "minimax-intl",
      region: "intl",
      tabLabel: "国际版",
      badgeLabel: "国际版",
      baseUrl: "https://api.minimax.io",
      apiKeyUrl: "https://platform.minimax.io/",
      homeUrl: "https://platform.minimax.io/",
      homeLabel: "platform.minimax.io",
    }),
  }),
  Object.freeze({
    brand: "minimax-plan",
    name: "MiniMax M Plan",
    category: "vendor",
    cn: Object.freeze({
      providerId: "minimax-plan",
      ledger: "minimax-plan-cn",
      region: "cn",
      tabLabel: "国内版",
      badgeLabel: "国内版",
      baseUrl: "https://api.minimax.cn",
      apiKeyUrl: "https://platform.minimaxi.com/",
      homeUrl: "https://platform.minimaxi.com/",
      homeLabel: "platform.minimaxi.com",
    }),
    intl: Object.freeze({
      providerId: "minimax-plan-intl",
      ledger: "minimax-plan-intl",
      region: "intl",
      tabLabel: "国际版",
      badgeLabel: "国际版",
      baseUrl: "https://api.minimax.io",
      apiKeyUrl: "https://platform.minimax.io/",
      homeUrl: "https://platform.minimax.io/",
      homeLabel: "platform.minimax.io",
    }),
  }),
  Object.freeze({
    brand: "siliconflow",
    name: "SiliconFlow",
    category: "relay",
    cn: Object.freeze({
      providerId: "siliconflow",
      ledger: "siliconflow-cn",
      region: "cn",
      tabLabel: "国内版",
      badgeLabel: "国内版",
      baseUrl: "https://api.siliconflow.cn",
      apiKeyUrl: "https://cloud.siliconflow.cn/account/ak",
      homeUrl: "https://cloud.siliconflow.cn/bills",
      homeLabel: "cloud.siliconflow.cn",
      unavailableNote: "国内站余额接口已下线，请去官网查看。",
    }),
    intl: Object.freeze({
      providerId: "siliconflow-intl",
      ledger: "siliconflow-intl",
      region: "intl",
      tabLabel: "国际版",
      badgeLabel: "国际版",
      baseUrl: "https://api.siliconflow.com",
      apiKeyUrl: "https://cloud.siliconflow.com/account/ak",
      homeUrl: "https://cloud.siliconflow.com/",
      homeLabel: "cloud.siliconflow.com",
    }),
  }),
  Object.freeze({
    brand: "workbuddy",
    name: "WorkBuddy",
    category: "relay",
    cn: Object.freeze({
      providerId: "workbuddy",
      ledger: "workbuddy-cn",
      region: "cn",
      tabLabel: "国内版",
      badgeLabel: "国内版",
      baseUrl: "https://www.codebuddy.cn",
      apiKeyUrl: "https://www.codebuddy.cn/",
      homeUrl: "https://www.codebuddy.cn/",
      homeLabel: "codebuddy.cn",
    }),
    intl: Object.freeze({
      providerId: "workbuddy-intl",
      ledger: "workbuddy-intl",
      region: "intl",
      tabLabel: "国际版",
      badgeLabel: "国际版",
      baseUrl: "https://www.workbuddy.ai",
      apiKeyUrl: "https://www.workbuddy.ai/",
      homeUrl: "https://www.workbuddy.ai/",
      homeLabel: "workbuddy.ai",
    }),
  }),
  Object.freeze({
    brand: "trae",
    name: "Trae",
    category: "relay",
    cn: Object.freeze({
      providerId: "trae",
      ledger: "trae-cn",
      region: "cn",
      tabLabel: "国内版（积分）",
      badgeLabel: "国内版",
      baseUrl: "https://api.trae.cn",
      homeUrl: "https://www.trae.cn/",
      homeLabel: "trae.cn",
    }),
    intl: Object.freeze({
      providerId: "trae-intl",
      ledger: "trae-intl",
      region: "intl",
      tabLabel: "国际版（美元）",
      badgeLabel: "国际版",
      baseUrl: "",
      homeUrl: "https://www.trae.ai/account-setting#usage",
      homeLabel: "trae.ai",
    }),
  }),
  Object.freeze({
    brand: "bailian",
    name: "阿里云百炼",
    category: "vendor",
    cn: Object.freeze({
      providerId: "bailian-plan",
      ledger: "bailian-cn",
      region: "cn",
      tabLabel: "国内站",
      badgeLabel: "国内站",
      baseUrl: "https://coding.dashscope.aliyuncs.com",
      apiKeyUrl: "https://bailian.console.aliyun.com/",
      homeUrl: "https://bailian.console.aliyun.com/",
      homeLabel: "bailian.console.aliyun.com",
    }),
    intl: Object.freeze({
      providerId: "bailian-intl",
      ledger: "bailian-intl",
      region: "intl",
      tabLabel: "国际站",
      badgeLabel: "国际站",
      baseUrl: "https://dashscope-intl.aliyuncs.com",
      apiKeyUrl: "https://modelstudio.console.alibabacloud.com/",
      homeUrl: "https://modelstudio.console.alibabacloud.com/",
      homeLabel: "modelstudio.console.alibabacloud.com",
    }),
  }),
]);

const DUAL_BRAND_BY_PROVIDER_ID = new Map();
const DUAL_BRAND_BY_ID = new Map();
for (const b of DUAL_REGION_BRANDS) {
  DUAL_BRAND_BY_ID.set(b.brand, b);
  DUAL_BRAND_BY_PROVIDER_ID.set(b.cn.providerId, { brandDef: b, slot: b.cn });
  DUAL_BRAND_BY_PROVIDER_ID.set(b.intl.providerId, { brandDef: b, slot: b.intl });
}

export function getDualRegionBrand(brandOrProviderId) {
  const key = String(brandOrProviderId || "").trim().toLowerCase();
  if (!key) return null;
  if (DUAL_BRAND_BY_ID.has(key)) return DUAL_BRAND_BY_ID.get(key);
  return DUAL_BRAND_BY_PROVIDER_ID.get(key)?.brandDef || null;
}

export function resolveProviderRegionMeta(providerOrId) {
  const isObj = providerOrId && typeof providerOrId === "object";
  const id = String(isObj ? providerOrId.id : providerOrId || "").trim().toLowerCase();
  const baseUrl = String(isObj ? providerOrId.baseUrl : "").trim().toLowerCase();
  const explicitRegion = String(isObj ? providerOrId.region : "").trim().toLowerCase();
  const hit = DUAL_BRAND_BY_PROVIDER_ID.get(id);
  if (hit) {
    const { brandDef, slot } = hit;
    let region = slot.region;
    if (explicitRegion === "cn" || explicitRegion === "intl") {
      region = explicitRegion;
    } else if (baseUrl) {
      if (id === "moonshot" && baseUrl.includes("moonshot.ai")) region = "intl";
      else if (id === "kimi-code" && baseUrl.includes("kimi.ai")) region = "intl";
      else if ((id === "minimax" || id === "minimax-plan") && baseUrl.includes("minimax.io")) region = "intl";
      else if ((id === "zcode" || id === "zhipu") && baseUrl.includes("z.ai")) region = "intl";
      else if (id === "siliconflow" && baseUrl.includes("siliconflow.com")) region = "intl";
      else if (id === "workbuddy" && baseUrl.includes("workbuddy.ai")) region = "intl";
      else if (id === "bailian-plan" && (baseUrl.includes("dashscope-intl") || baseUrl.includes("alibabacloud"))) region = "intl";
    }
    const resolvedSlot = region === "intl" ? brandDef.intl : brandDef.cn;
    return {
      brand: brandDef.brand,
      brandName: brandDef.name,
      ledger: resolvedSlot.ledger,
      region,
    };
  }
  return {
    brand: String(isObj && providerOrId.brand ? providerOrId.brand : id),
    brandName: String(isObj && providerOrId.name ? providerOrId.name : id),
    ledger: String(isObj && providerOrId.ledger ? providerOrId.ledger : id),
    region: explicitRegion === "cn" || explicitRegion === "intl" ? explicitRegion : "",
  };
}

/**
 * Read-only, zero-decryption ZCode metadata reader.
 * Only inspects ~/.zcode/v2/setting.json and key names of ~/.zcode/v2/credentials.json
 * (never decrypts or returns credential values).
 */
export function detectZCodeLocalMeta({ homeOverride = "", appsDirOverride = "" } = {}) {
  const isHermetic = !homeOverride && !appsDirOverride && Boolean(process.env.GC_PROVIDERS_DIR);
  if (isHermetic) return { installed: false, loggedIn: false, region: "", encrypted: false, sources: [] };
  const h = homeOverride || homeDir();
  const appsDir = appsDirOverride || "/Applications";
  const sources = [];
  if (pathExists(path.join(appsDir, "ZCode.app")) || pathExists(path.join(h, "Applications", "ZCode.app"))) {
    sources.push("ZCode.app");
  }
  const zcodeDir = path.join(h, ".zcode");
  if (pathExists(zcodeDir)) sources.push("~/.zcode");
  const appSupDir = path.join(h, "Library", "Application Support", "ZCode");
  if (pathExists(appSupDir)) sources.push("Application Support/ZCode");
  if (!sources.length) return { installed: false, loggedIn: false, region: "", encrypted: false, sources: [] };

  let region = "";
  let loggedIn = false;
  let encrypted = false;
  let planHint = "";
  let userId = "";
  try {
    const settingPath = path.join(zcodeDir, "v2", "setting.json");
    if (fs.existsSync(settingPath)) {
      const s = JSON.parse(fs.readFileSync(settingPath, "utf8"));
      const dom = String(s?.providerFamilyDomain || "").toLowerCase();
      if (dom.includes("z.ai") || dom.includes("intl") || dom.includes("global")) region = "intl";
      else if (dom.includes("bigmodel") || dom.includes("zhipu") || dom.includes("cn")) region = "cn";
      const selKind = String(s?.providerFamilyConnectionSelections?.bigmodel?.kind || "").trim();
      if (selKind) planHint = selKind;
    }
  } catch {}
  try {
    const onboardingPath = path.join(zcodeDir, "v2", "onboarding-record.json");
    if (fs.existsSync(onboardingPath)) {
      const ob = JSON.parse(fs.readFileSync(onboardingPath, "utf8"));
      const entries = Array.isArray(ob?.entries) ? ob.entries : [];
      for (let i = entries.length - 1; i >= 0; i--) {
        const uid = String(entries[i]?.userId || "").trim();
        if (uid) {
          userId = uid;
          break;
        }
      }
    }
  } catch {}
  try {
    const credSrcPath = path.join(zcodeDir, "v2", "credential-source");
    if (fs.existsSync(credSrcPath)) {
      const srcVal = fs.readFileSync(credSrcPath, "utf8").trim().toLowerCase();
      if (srcVal === "os" || srcVal === "keychain" || srcVal === "safeStorage") encrypted = true;
    }
  } catch {}
  try {
    const credPath = path.join(zcodeDir, "v2", "credentials.json");
    if (fs.existsSync(credPath)) {
      const credObj = JSON.parse(fs.readFileSync(credPath, "utf8"));
      const keys = Object.keys(credObj || {});
      if (keys.some((k) => /oauth:linked_bigmodel|oauth:zai_cn|oauth:zai_intl|zcodejwttoken|oauth:active_provider/i.test(k))) {
        loggedIn = true;
        encrypted = true;
      }
      if (!region) {
        if (keys.some((k) => /zai_intl|api\.z\.ai|https%3A%2F%2Fz\.ai/i.test(k))) region = "intl";
        else if (keys.some((k) => /zai_cn|bigmodel\.cn|bigmodel/i.test(k))) region = "cn";
      }
    }
  } catch {}
  const uidLast4 = userId ? userId.slice(-4) : "";
  return { installed: true, loggedIn, region: region || "cn", encrypted, planHint, userId, uidLast4, sources };
}

/**
 * Read-only tail parser for ZCode v2 desktop logs (~/.zcode/v2/logs/YYYY-MM-DD.log).
 * Extracts the latest billing/balance plan buckets and official MCP usage snapshot
 * without decrypting credentials.json or touching Keychain.
 */
export function readZCodeLocalLogQuota({ homeOverride = "" } = {}) {
  const empty = { ok: false, plan: "", windows: [], syncedAt: "", sourceFile: "" };
  const isHermetic = !homeOverride && Boolean(process.env.GC_PROVIDERS_DIR);
  if (isHermetic) return empty;
  const h = homeOverride || homeDir();
  const logsDir = path.join(h, ".zcode", "v2", "logs");
  if (!fs.existsSync(logsDir)) return empty;

  let logFiles = [];
  try {
    logFiles = fs.readdirSync(logsDir)
      .filter((name) => /\.log$/i.test(name))
      .sort()
      .reverse()
      .slice(0, 14);
  } catch {
    return empty;
  }
  if (!logFiles.length) return empty;

  const parseLogTs = (line) => {
    const m = String(line || "").match(/^\[(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2}(?:\.\d+)?)\]/);
    if (!m) return "";
    const d = new Date(`${m[1]}T${m[2]}`);
    return Number.isFinite(d.getTime()) ? d.toISOString() : "";
  };
  const toIsoSec = (sec) => {
    const n = Number(sec);
    if (!Number.isFinite(n) || n <= 0) return "";
    const ms = n > 1e12 ? n : n * 1000;
    const d = new Date(ms);
    return Number.isFinite(d.getTime()) ? d.toISOString() : "";
  };

  let bestPlan = "";
  let balanceWindows = [];
  let mcpWindow = null;
  let syncedAt = "";
  let sourceFile = "";

  for (const name of logFiles) {
    const fullPath = path.join(logsDir, name);
    let tailText = "";
    try {
      const st = fs.statSync(fullPath);
      const maxBytes = 4 * 1024 * 1024;
      const start = Math.max(0, st.size - maxBytes);
      const len = st.size - start;
      if (len <= 0) continue;
      const buf = Buffer.allocUnsafe(len);
      const fd = fs.openSync(fullPath, "r");
      try {
        fs.readSync(fd, buf, 0, len, start);
      } finally {
        fs.closeSync(fd);
      }
      tailText = buf.toString("utf8");
    } catch {
      continue;
    }

    const lines = tailText.split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line) continue;

      if ((!balanceWindows.length || !bestPlan) && line.includes("billing/balance 请求完成")) {
        const jsonIdx = line.indexOf("{");
        if (jsonIdx >= 0) {
          try {
            const obj = JSON.parse(line.slice(jsonIdx));
            const data = obj?.payload?.data || {};
            const plans = Array.isArray(data.plans) ? data.plans : (Array.isArray(obj.plans) ? obj.plans : []);
            const activePlan = plans.find((p) => p?.status === "active") || plans[0];
            if (activePlan?.name && !bestPlan) bestPlan = String(activePlan.name).trim();
            if (!balanceWindows.length) {
              const balances = Array.isArray(data.balances) ? data.balances : (Array.isArray(obj.balances) ? obj.balances : []);
              const parsedWins = [];
              for (const b of balances) {
                const total = Number(b?.total_units);
                if (!Number.isFinite(total) || total <= 0) continue;
                const used = Number.isFinite(Number(b?.used_units)) ? Number(b.used_units) : Math.max(0, total - Number(b?.remaining_units || 0));
                const usedPct = Math.max(0, Math.min(100, Math.round((used / total) * 100)));
                const resetAt = toIsoSec(b?.period_end || b?.expires_at);
                const label = String(b?.show_name || b?.entitlement_id || "ZCode").trim();
                parsedWins.push({
                  label,
                  usedPercent: usedPct,
                  usedPct,
                  remainingPct: 100 - usedPct,
                  used,
                  limit: total,
                  unit: String(b?.unit_type || "token"),
                  ...(resetAt ? { resetAt } : {}),
                });
              }
              if (parsedWins.length) {
                balanceWindows = parsedWins;
                if (!syncedAt) syncedAt = parseLogTs(line) || toIsoSec(data.server_time);
                if (!sourceFile) sourceFile = fullPath;
              }
            }
          } catch {}
        }
      }

      if (!mcpWindow && line.includes("官方 MCP 额度响应")) {
        const jsonIdx = line.indexOf("{");
        if (jsonIdx >= 0) {
          try {
            const obj = JSON.parse(line.slice(jsonIdx));
            const body = typeof obj?.body === "string" ? JSON.parse(obj.body) : obj?.body;
            const d = body?.data || {};
            const tu = d?.total_usage || {};
            const limit = Number(tu.limit);
            const used = Number(tu.used || 0);
            if (Number.isFinite(limit) && limit > 0) {
              const usedPct = Math.max(0, Math.min(100, Math.round((used / limit) * 100)));
              const resetAt = toIsoSec(d.next_refresh_at);
              mcpWindow = {
                label: "MCP",
                usedPercent: usedPct,
                usedPct,
                remainingPct: 100 - usedPct,
                used,
                limit,
                unit: "次",
                ...(resetAt ? { resetAt } : {}),
              };
              if (!syncedAt) syncedAt = parseLogTs(line) || toIsoSec(d.server_time);
              if (!sourceFile) sourceFile = fullPath;
            }
          } catch {}
        }
      }

      if (balanceWindows.length && mcpWindow && bestPlan) break;
    }
    if (balanceWindows.length) break;
  }

  const windows = [...balanceWindows, ...(mcpWindow ? [mcpWindow] : [])];
  if (!windows.length) return empty;
  return {
    ok: true,
    plan: bestPlan,
    windows,
    syncedAt,
    sourceFile,
  };
}

const KNOWN_REGISTERED_APP_BUNDLES = new Set([
  "antigravity.app", "gemini.app", "chouchoupaw.app", "gemini cooperation.app", "claude.app", "chatgpt.app",
  "codex.app", "cursor.app", "windsurf.app", "trae.app", "kiro.app", "zed.app", "muse.app",
  "deepseek.app", "deepseek harness.app", "kimi.app", "workbuddy ai.app", "workbuddy.app",
  "codebuddy.app", "klaus.app", "qoder.app", "zcode.app", "cherry studio.app", "lm studio.app",
  "ollama.app", "opencode.app",
]);
const NON_AGENT_APP_EXCLUDE = new Set([
  "visual studio code.app", "code.app", "xcode.app", "android studio.app", "studio 3t.app",
  "obs studio.app", "fl studio.app", "logic pro.app", "final cut pro.app", "garageband.app",
  "photos.app", "safari.app", "mail.app", "messages.app", "facetime.app", "notes.app",
  "reminders.app", "calendar.app", "contacts.app", "music.app", "tv.app", "podcasts.app",
  "books.app", "app store.app", "system settings.app", "system preferences.app",
  "wechat.app", "weixin.app", "qq.app", "feishu.app", "lark.app", "dingtalk.app",
  "slack.app", "discord.app", "telegram.app", "zoom.us.app", "tencent meeting.app",
  "voov meeting.app", "notion.app", "obsidian.app", "figma.app", "sketch.app",
  "docker.app", "iterm.app", "warp.app", "ghostty.app", "kitty.app", "wezterm.app",
  "google chrome.app", "arc.app", "firefox.app", "edge.app", "microsoft edge.app",
  "brave browser.app", "chatgpt atlas.app", "wpsoffice.app", "microsoft word.app",
  "microsoft excel.app", "microsoft powerpoint.app", "microsoft outlook.app",
  "raycast.app", "alfred 5.app", "1password.app", "bitwarden.app", "tailscale.app",
  "clashx.app", "surge.app", "orbstack.app", "postman.app", "insomnia.app",
  "datagrip.app", "intellij idea.app", "pycharm.app", "webstorm.app", "goland.app",
]);
const AGENT_APP_NAME_RE = /\b(ai|agent|coder|copilot|llm|gpt|bot|buddy|claw|devin|cody|continue|cline|roo|augment|tabnine|codeium|supermaven|marscode|lingma|comate|fitten|doubao|yuanbao|kimi|qwen|minimax|zhipu|deepseek|perplexity|poe|jan|msty|anythingllm|chatbox|lobechat|bolt|lovable|v0|replit)\b/i;

/**
 * Generic fallback scanner for suspected AI/Agent desktop apps not yet in the
 * known dictionary. Returned as read-only "已发现·未登记" rows in Manage Models.
 */
export function scanUnregisteredAgentApps({ homeOverride = "", appsDirsOverride = null, platformOverride = "" } = {}) {
  const platform = platformOverride || process.platform;
  if (platform !== "darwin") return [];
  const isHermetic = !homeOverride && !appsDirsOverride && Boolean(process.env.GC_PROVIDERS_DIR);
  if (isHermetic) return [];
  const h = homeOverride || homeDir();
  const dirs = Array.isArray(appsDirsOverride)
    ? appsDirsOverride
    : ["/Applications", path.join(h, "Applications")];
  const seen = new Set();
  const found = [];
  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      if (!ent.name.endsWith(".app")) continue;
      const lower = ent.name.toLowerCase();
      if (seen.has(lower)) continue;
      if (KNOWN_REGISTERED_APP_BUNDLES.has(lower) || NON_AGENT_APP_EXCLUDE.has(lower)) continue;
      const baseName = ent.name.slice(0, -4);
      if (!AGENT_APP_NAME_RE.test(baseName)) continue;
      seen.add(lower);
      found.push({
        name: baseName,
        path: path.join(dir, ent.name),
        kind: "desktop",
        status: "unregistered",
      });
    }
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Auto-detect region (cn vs intl) for a dual-region brand when adding a key.
 * Uses baseUrl hints, local client metadata (ZCode / WorkBuddy), and live API probe.
 * Returns { ok: true, region, providerId } or { ok: false, needsRegionChoice: true, ... }.
 */
export async function detectRegionForBrandKey(brandOrPid, rawKey, {
  baseUrl = "",
  explicitRegion = "",
  fetchImpl = fetch,
  homeOverride = "",
} = {}) {
  const brandDef = getDualRegionBrand(brandOrPid);
  if (!brandDef) return { ok: true, region: "", providerId: String(brandOrPid || "").trim().toLowerCase() };
  const expReg = String(explicitRegion || "").trim().toLowerCase();
  if (expReg === "cn" || expReg === "intl") {
    const slot = expReg === "intl" ? brandDef.intl : brandDef.cn;
    return { ok: true, region: expReg, providerId: slot.providerId, baseUrl: slot.baseUrl };
  }
  const u = String(baseUrl || "").trim().toLowerCase();
  if (u) {
    if (/z\.ai|moonshot\.ai|minimax\.io|siliconflow\.com|workbuddy\.ai|dashscope-intl|alibabacloud|trae\.ai/.test(u)) {
      return { ok: true, region: "intl", providerId: brandDef.intl.providerId, baseUrl: brandDef.intl.baseUrl };
    }
    if (/bigmodel\.cn|moonshot\.cn|minimax\.cn|minimaxi\.com|siliconflow\.cn|codebuddy\.cn|workbuddy\.cn|aliyuncs\.com|trae\.cn/.test(u)) {
      return { ok: true, region: "cn", providerId: brandDef.cn.providerId, baseUrl: brandDef.cn.baseUrl };
    }
  }
  const key = String(rawKey || "").trim();
  if (!key) {
    // No key yet: check local client region hint
    if (brandDef.brand === "zcode" || brandDef.brand === "zhipu") {
      const zc = detectZCodeLocalMeta({ homeOverride });
      if (zc.installed && (zc.region === "cn" || zc.region === "intl")) {
        const slot = zc.region === "intl" ? brandDef.intl : brandDef.cn;
        return { ok: true, region: zc.region, providerId: slot.providerId, baseUrl: slot.baseUrl, source: "zcode_local" };
      }
    }
    if (brandDef.brand === "workbuddy") {
      const wb = readWorkBuddyLocalAuth({ homeOverride });
      if (wb.region === "cn" || wb.region === "intl") {
        const slot = wb.region === "intl" ? brandDef.intl : brandDef.cn;
        return { ok: true, region: wb.region, providerId: slot.providerId, baseUrl: slot.baseUrl, source: "workbuddy_local" };
      }
    }
    return { ok: true, region: "cn", providerId: brandDef.cn.providerId, baseUrl: brandDef.cn.baseUrl };
  }

  // Probe CN vs INTL endpoints cleanly for brands with distinct regional auth
  const tryProbe = async (probeUrl, opts = {}) => {
    try {
      const res = await fetchImpl(probeUrl, {
        method: opts.method || "GET",
        headers: { Authorization: opts.auth || `Bearer ${key}`, Accept: "application/json", ...(opts.method === "POST" ? { "Content-Type": "application/json" } : {}) },
        ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
        signal: AbortSignal.timeout(7000),
      });
      return res.status;
    } catch {
      return 0;
    }
  };

  if (brandDef.brand === "zcode" || brandDef.brand === "zhipu") {
    const cnSt = await tryProbe("https://open.bigmodel.cn/api/monitor/usage/quota/limit");
    if (cnSt === 200) return { ok: true, region: "cn", providerId: brandDef.cn.providerId, baseUrl: brandDef.cn.baseUrl };
    const intlSt = await tryProbe("https://api.z.ai/api/monitor/usage/quota/limit");
    if (intlSt === 200) return { ok: true, region: "intl", providerId: brandDef.intl.providerId, baseUrl: brandDef.intl.baseUrl };
    // Check ZCode local region as fallback before asking user
    const zc = detectZCodeLocalMeta({ homeOverride });
    if (zc.installed && zc.loggedIn && (zc.region === "cn" || zc.region === "intl")) {
      const slot = zc.region === "intl" ? brandDef.intl : brandDef.cn;
      return { ok: true, region: zc.region, providerId: slot.providerId, baseUrl: slot.baseUrl };
    }
    return {
      ok: false,
      needsRegionChoice: true,
      brand: brandDef.brand,
      brandName: brandDef.name,
      choices: [
        { region: "cn", label: brandDef.cn.tabLabel, providerId: brandDef.cn.providerId },
        { region: "intl", label: brandDef.intl.tabLabel, providerId: brandDef.intl.providerId },
      ],
    };
  }
  if (brandDef.brand === "kimi-code") {
    const cnSt = await tryProbe("https://api.kimi.com/coding/v1/usages");
    if (cnSt === 200) return { ok: true, region: "cn", providerId: "kimi-code", baseUrl: brandDef.cn.baseUrl };
    const intlSt = await tryProbe("https://api.kimi.ai/coding/v1/usages");
    if (intlSt === 200) return { ok: true, region: "intl", providerId: "kimi-code-intl", baseUrl: brandDef.intl.baseUrl };
    return {
      ok: false,
      needsRegionChoice: true,
      brand: brandDef.brand,
      brandName: brandDef.name,
      choices: [
        { region: "cn", label: brandDef.cn.tabLabel, providerId: brandDef.cn.providerId },
        { region: "intl", label: brandDef.intl.tabLabel, providerId: brandDef.intl.providerId },
      ],
    };
  }
  if (brandDef.brand === "kimi") {
    const cnSt = await tryProbe("https://api.moonshot.cn/v1/users/me/balance");
    if (cnSt === 200) return { ok: true, region: "cn", providerId: "moonshot", baseUrl: brandDef.cn.baseUrl };
    const intlSt = await tryProbe("https://api.moonshot.ai/v1/users/me/balance");
    if (intlSt === 200) return { ok: true, region: "intl", providerId: "moonshot-intl", baseUrl: brandDef.intl.baseUrl };
    return {
      ok: false,
      needsRegionChoice: true,
      brand: brandDef.brand,
      brandName: brandDef.name,
      choices: [
        { region: "cn", label: brandDef.cn.tabLabel, providerId: brandDef.cn.providerId },
        { region: "intl", label: brandDef.intl.tabLabel, providerId: brandDef.intl.providerId },
      ],
    };
  }
  if (brandDef.brand === "minimax" || brandDef.brand === "minimax-plan") {
    const isPlan = brandDef.brand === "minimax-plan" || key.startsWith("sk-cp-");
    const pathSuffix = isPlan ? "/v1/token_plan/remains" : "/account/query_balance";
    const cnSt = await tryProbe(`https://api.minimax.cn${pathSuffix}`);
    if (cnSt === 200) return { ok: true, region: "cn", providerId: brandDef.cn.providerId, baseUrl: brandDef.cn.baseUrl };
    const intlSt = await tryProbe(`https://api.minimax.io${pathSuffix}`);
    if (intlSt === 200) return { ok: true, region: "intl", providerId: brandDef.intl.providerId, baseUrl: brandDef.intl.baseUrl };
    return {
      ok: false,
      needsRegionChoice: true,
      brand: brandDef.brand,
      brandName: brandDef.name,
      choices: [
        { region: "cn", label: brandDef.cn.tabLabel, providerId: brandDef.cn.providerId },
        { region: "intl", label: brandDef.intl.tabLabel, providerId: brandDef.intl.providerId },
      ],
    };
  }
  if (brandDef.brand === "workbuddy") {
    const cnSt = await tryProbe("https://www.codebuddy.cn/billing/meter/get-user-resource-summary", { method: "POST", body: {} });
    if (cnSt === 200) return { ok: true, region: "cn", providerId: "workbuddy", baseUrl: brandDef.cn.baseUrl };
    const intlSt = await tryProbe("https://www.workbuddy.ai/v2/billing/meter/get-user-resource", {
      method: "POST",
      body: { PageNumber: 1, PageSize: 100, ProductCode: "p_tcaca", Status: [0, 3] },
    });
    if (intlSt === 200) return { ok: true, region: "intl", providerId: "workbuddy-intl", baseUrl: brandDef.intl.baseUrl };
    return {
      ok: false,
      needsRegionChoice: true,
      brand: brandDef.brand,
      brandName: brandDef.name,
      choices: [
        { region: "cn", label: brandDef.cn.tabLabel, providerId: brandDef.cn.providerId },
        { region: "intl", label: brandDef.intl.tabLabel, providerId: brandDef.intl.providerId },
      ],
    };
  }
  if (brandDef.brand === "siliconflow") {
    const intlSt = await tryProbe("https://api.siliconflow.com/v1/user/info");
    if (intlSt === 200) return { ok: true, region: "intl", providerId: "siliconflow-intl", baseUrl: brandDef.intl.baseUrl };
    return { ok: true, region: "cn", providerId: "siliconflow", baseUrl: brandDef.cn.baseUrl };
  }
  return { ok: true, region: "cn", providerId: brandDef.cn.providerId, baseUrl: brandDef.cn.baseUrl };
}

function defaultAuthType(adapter) {
  if (adapter === "gemini_existing" || adapter === "local_auto") return "oauth_cli";
  if (adapter === "balance_api" || adapter === "opencode_go") return "api_key";
  return "session_ref";
}

function resolveAdapterForId(id, rawAdapter) {
  if (id === "gemini") return "gemini_existing";
  if (id === "muse" || rawAdapter === "muse_app") return "muse_app";
  if (UNAVAILABLE_PROVIDER_IDS.has(id)) return "unavailable";
  if (id === "opencode" || id === "opencode-go") return "opencode_go";
  if (
    id === "bailian-plan" || id === "bailian-intl" || id === "anthropic" || id === "claude" || id === "muse-code" ||
    id === "workbuddy" || id === "workbuddy-intl" || id === "cursor" || id === "github-copilot" || id === "windsurf" ||
    id === "kiro" || id === "command-code" || id === "qoder" || id === "amp" || id === "trae" ||
    id === "factory-droid" || id === "ollama-cloud" || id === "supergrok" || id === "opencode-zen"
  ) {
    return "local_auto";
  }
  if (VALID_ADAPTERS.has(rawAdapter)) return rawAdapter;
  if (rawAdapter === "manual") return "local_auto";
  return "balance_api";
}

function sanitizeMuseSync(raw) {
  if (!raw || typeof raw !== "object") return null;
  const pct = Number(raw.usedPercent ?? raw.used_pct);
  if (!Number.isFinite(pct)) return null;
  const resetLabel = String(raw.resetLabel || raw.reset_label || "").trim().slice(0, 60);
  const syncedAt = String(raw.syncedAt || raw.synced_at || new Date().toISOString()).slice(0, 40);
  const syncedMs = Date.parse(syncedAt);
  const rawResetAt = String(raw.resetAt || raw.reset_at || "").trim().slice(0, 40);
  const parsedLabelIso = resetLabel ? parseResetLabelToIso(resetLabel, Number.isFinite(syncedMs) ? syncedMs : Date.now()) : "";
  // Re-derive synthesized resetAt for date-only labels so persisted legacy midnight-start timestamps self-heal.
  const isDateOnlyLabel = Boolean(resetLabel && !/\d{1,2}:\d{2}/.test(resetLabel) && parsedLabelIso);
  const resetAt = isDateOnlyLabel ? parsedLabelIso : (rawResetAt || parsedLabelIso);
  return {
    label: String(raw.label || "周限额").trim().slice(0, 24) || "周限额",
    usedPercent: clampPct(pct),
    resetLabel,
    resetAt,
    source: "muse_app_ax",
    syncedAt,
  };
}

/**
 * Check whether a WorkBuddy reward pool's expiresAt timestamp/date has passed.
 * Date-only strings ("YYYY-MM-DD") are treated as local end-of-day (23:59:59.999)
 * so rewards remain visible throughout their final valid calendar day.
 */
export function isWorkBuddyPoolExpired(expiresAt, nowMs = Date.now()) {
  const raw = String(expiresAt || "").trim();
  if (!raw) return false;
  let expMs = NaN;
  const dateOnly = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (dateOnly) {
    expMs = new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]), 23, 59, 59, 999).getTime();
  } else {
    expMs = Date.parse(raw);
  }
  return Number.isFinite(expMs) && nowMs > expMs;
}

function sanitizeWorkBuddyPanelSync(raw) {
  if (!raw || typeof raw !== "object") return null;
  const round2 = (n) => Math.round(Number(n) * 100) / 100;
  const reportedRem = Number(raw.reported_remaining ?? raw.reportedRemaining ?? raw.remaining ?? raw.credits?.remaining);
  const bRaw = raw.breakdown || raw.credits?.breakdown;
  const breakdown = {};
  if (bRaw && typeof bRaw === "object") {
    for (const k of ["plan", "addon", "reward"]) {
      const v = Number(bRaw[k]);
      if (Number.isFinite(v) && v >= 0) breakdown[k] = round2(v);
    }
  }
  const packages = [];
  if (Array.isArray(raw.packages)) {
    for (const pk of raw.packages.slice(0, 16)) {
      if (!pk || typeof pk !== "object") continue;
      const pkRem = Number(pk.remaining);
      if (!Number.isFinite(pkRem) || pkRem < 0) continue;
      const explicitTotal = pk.total !== undefined && pk.total !== null && Number.isFinite(Number(pk.total)) && Number(pk.total) > 0
        ? round2(Number(pk.total))
        : null;
      const explicitUsed = pk.used !== undefined && pk.used !== null && Number.isFinite(Number(pk.used)) && Number(pk.used) >= 0
        ? round2(Number(pk.used))
        : null;
      // Never back-calculate total from rounded remainingPct; only use explicit total or explicit used + remaining
      const derivedTotal = explicitTotal ?? (explicitUsed !== null ? round2(explicitUsed + pkRem) : null);
      const explicitPct = pk.remainingPct !== undefined && pk.remainingPct !== null && Number.isFinite(Number(pk.remainingPct))
        ? clampPct(Number(pk.remainingPct))
        : null;
      const computedPct = derivedTotal && derivedTotal > 0 ? clampPct((pkRem / derivedTotal) * 100) : explicitPct;
      packages.push({
        name: String(pk.name || "积分包").trim().slice(0, 32) || "积分包",
        remaining: round2(pkRem),
        total: derivedTotal,
        used: explicitUsed !== null ? explicitUsed : (derivedTotal !== null ? round2(Math.max(0, derivedTotal - pkRem)) : null),
        remainingPct: computedPct,
        pool: String(pk.pool || "").trim().slice(0, 16),
        expiresAt: String(pk.expiresAt || "").trim().slice(0, 40) || null,
      });
    }
  }
  // Authoritative backend summation from pools (packages first, then breakdown, then fallback to reportedRem)
  const pkgRemSum = packages.length ? round2(packages.reduce((s, pk) => s + pk.remaining, 0)) : null;
  const bdKeys = Object.keys(breakdown);
  const bdRemSum = bdKeys.length ? round2(bdKeys.reduce((s, k) => s + breakdown[k], 0)) : null;
  const authoritativeRem = pkgRemSum !== null ? pkgRemSum : (bdRemSum !== null ? bdRemSum : (Number.isFinite(reportedRem) && reportedRem >= 0 ? round2(reportedRem) : NaN));
  if (!Number.isFinite(authoritativeRem) || authoritativeRem < 0) return null;

  // Consistency check between panel-reported total and summed pools
  const mismatchDelta = Number.isFinite(reportedRem) && (pkgRemSum !== null || bdRemSum !== null)
    ? round2(Math.abs(reportedRem - authoritativeRem))
    : 0;
  const consistencyAdjusted = mismatchDelta > 1;

  const pkgTotalSum = packages.length && packages.every((pk) => pk.total !== null && pk.total > 0)
    ? round2(packages.reduce((s, pk) => s + pk.total, 0))
    : null;
  const totRaw = raw.total ?? raw.credits?.total;
  const explicitTot = totRaw !== undefined && totRaw !== null && totRaw !== "" && Number.isFinite(Number(totRaw)) && Number(totRaw) > 0
    ? round2(Number(totRaw))
    : null;
  const total = pkgTotalSum ?? explicitTot ?? null;

  return {
    remaining: authoritativeRem,
    ...(Number.isFinite(reportedRem) ? { reportedRemaining: round2(reportedRem) } : {}),
    ...(consistencyAdjusted ? { consistencyAdjusted: true, mismatchDelta } : {}),
    ...(raw.syncAnomaly ? { syncAnomaly: true, syncAnomalyNote: String(raw.syncAnomalyNote || "同步异常：分池之和与页面总计不一致，已保留上次可信值").slice(0, 120) } : {}),
    total,
    unit: "积分",
    plan: String(raw.plan || "").trim().slice(0, 24),
    accountName: String(raw.accountName || "").trim().slice(0, 48),
    resetAt: String(raw.resetAt || raw.reset_at || "").trim().slice(0, 40),
    region: String(raw.region || "cn").trim().toLowerCase() === "intl" ? "intl" : "cn",
    ...(bdKeys.length ? { breakdown } : {}),
    ...(packages.length ? { packages } : {}),
    source: "workbuddy_panel_ax",
    syncedAt: String(raw.syncedAt || raw.synced_at || new Date().toISOString()).slice(0, 40),
  };
}

function dataDir() {
  return process.env.GC_PROVIDERS_DIR || path.join(homeDir(), ".chouchoupaw");
}
export function providersConfigPath() { return path.join(dataDir(), "providers.json"); }
function secretsPath() { return path.join(dataDir(), "provider-secrets.json"); }
function keychainIndexPath() { return path.join(dataDir(), "provider-keychain-index.json"); }
function quotaHistoryPath() { return path.join(dataDir(), "provider-quota-history.json"); }

function shouldUseKeychain() {
  if (process.platform !== "darwin") return false;
  if (process.env.GC_PROVIDERS_USE_FILE_VAULT === "1") return false;
  // Keep isolated temp-dir tests hermetically on 0600 file vault without touching the user's Keychain.
  if (process.env.GC_PROVIDERS_DIR) return false;
  return true;
}

export function vaultBackend() {
  return shouldUseKeychain() ? "keychain" : "file";
}

export function parseResetLabelToIso(label, nowMs = Date.now()) {
  const s = String(label || "").trim();
  if (!s) return "";
  // Date-only ISO "YYYY-MM-DD" means valid through that calendar day -> resets at next local 00:00:00
  const dateOnly = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (dateOnly) {
    return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]) + 1, 0, 0, 0, 0).toISOString();
  }
  const direct = Date.parse(s);
  if (Number.isFinite(direct) && /^\d{4}-\d{2}-\d{2}/.test(s)) return new Date(direct).toISOString();
  // Match Chinese "12月23日" / "12月23号" (date-only -> end of that day = next local 00:00) or "12月23日 08:00" (exact)
  const mZh = s.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号](?:\s*(\d{1,2}):(\d{2}))?/);
  if (mZh) {
    const now = new Date(nowMs);
    const month = Number(mZh[1]) - 1;
    const day = Number(mZh[2]);
    const hasTime = mZh[3] !== undefined;
    const hour = hasTime ? Number(mZh[3]) : 0;
    const minute = hasTime ? Number(mZh[4]) : 0;
    const targetDay = hasTime ? day : day + 1;
    let year = now.getFullYear();
    let candidate = new Date(year, month, targetDay, hour, minute, 0, 0);
    if (candidate.getTime() < nowMs - 24 * 3600 * 1000) {
      candidate = new Date(year + 1, month, targetDay, hour, minute, 0, 0);
    }
    return candidate.toISOString();
  }
  return "";
}

function sanitizeCredits(cred) {
  if (!cred || typeof cred !== "object") return undefined;
  const rem = Number(cred.remaining);
  if (!Number.isFinite(rem) || rem < 0) return undefined;
  const totRaw = cred.total !== undefined && cred.total !== "" && cred.total !== null ? Number(cred.total) : null;
  const total = totRaw !== null && Number.isFinite(totRaw) && totRaw > 0 ? totRaw : null;
  const unit = String(cred.unit || "积分").trim().slice(0, 12) || "积分";
  const out = { remaining: rem, total, unit };
  if (cred.breakdown && typeof cred.breakdown === "object") {
    const b = {};
    for (const k of ["plan", "addon", "reward"]) {
      const v = Number(cred.breakdown[k]);
      if (Number.isFinite(v) && v >= 0) b[k] = v;
    }
    if (Object.keys(b).length) out.breakdown = b;
  }
  return out;
}

function sanitizeCalibration(cal) {
  if (!cal || typeof cal !== "object") return undefined;
  const resetLabel = String(cal.resetLabel || "").trim().slice(0, 60);
  const resetAt = String(cal.resetAt || "") || parseResetLabelToIso(resetLabel);
  const credits = sanitizeCredits(cal.credits);
  const hasPct = cal.usedPercent !== undefined && cal.usedPercent !== "" && cal.usedPercent !== null && Number.isFinite(Number(cal.usedPercent));
  const out = {
    label: String(cal.label || "周限额").trim().slice(0, 24) || "周限额",
    usedPercent: hasPct ? clampPct(cal.usedPercent) : (credits?.total ? clampPct(((credits.total - credits.remaining) / credits.total) * 100) : 0),
    resetAt,
    ...(resetLabel ? { resetLabel } : {}),
    ...(cal.source ? { source: String(cal.source).slice(0, 32) } : {}),
    ...(credits ? { credits } : {}),
    syncedAt: String(cal.syncedAt || ""),
  };
  if (cal.secondaryWindow && typeof cal.secondaryWindow === "object" && cal.secondaryWindow.usedPercent !== undefined && cal.secondaryWindow.usedPercent !== "") {
    out.secondaryWindow = {
      label: String(cal.secondaryWindow.label || "5h 窗口").trim().slice(0, 24) || "5h 窗口",
      usedPercent: clampPct(cal.secondaryWindow.usedPercent),
      resetAt: String(cal.secondaryWindow.resetAt || ""),
    };
  }
  return out;
}

function defaultConfig() {
  return {
    version: 2,
    activeProviderId: "gemini",
    providers: PRESET_PROVIDERS.map((p, i) => ({
      ...p,
      enabled: p.id === "gemini",
      order: i + 1,
      activeAccountId: `${p.id}-main`,
      accounts: [{
        id: `${p.id}-main`,
        label: "主账号",
        plan: "",
        authType: defaultAuthType(p.adapter),
        authRef: `keychain:quota:${p.id}-main`,
      }],
    })),
  };
}

/**
 * Pure one-time B3 migration (v1 -> v2):
 * - Removes all manual calibration values.
 * - Drops manual-only accounts that have NO pasted Key and NO auto-discovery fingerprint/slotRef.
 * - Preserves ALL pasted API Keys (authType -> "api_key") and confirmed discovered accounts.
 * - Retires legacy `manual` & `muse_app` adapters and `authType: "manual"`.
 */
export function migrateLegacyProvidersConfig(raw, { hasSecretFn = hasAccountSecret } = {}) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.providers)) {
    return { migrated: false, config: defaultConfig(), stats: { removedCalibrations: 0, removedManualAccounts: 0, preservedKeys: 0 } };
  }
  const stats = { removedCalibrations: 0, removedManualAccounts: 0, preservedKeys: 0 };
  const needsMigration = Number(raw.version || 1) < 2 || raw.providers.some((p) =>
    p?.adapter === "manual" ||
    (String(p?.id || "").toLowerCase() === "muse" && p?.adapter === "unavailable") ||
    NO_QUOTA_TOOL_IDS.has(String(p?.id || "").toLowerCase()) ||
    (Array.isArray(p?.accounts) && p.accounts.some((a) => a?.calibration || a?.authType === "manual"))
  );
  if (!needsMigration) {
    return { migrated: false, config: sanitizeConfig(raw), stats };
  }

  const nextProviders = [];
  for (const p of raw.providers) {
    const id = String(p?.id || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    if (!id || NO_QUOTA_TOOL_IDS.has(id)) continue;
    const adapter = resolveAdapterForId(id, p.adapter);
    const keptAccounts = [];
    for (const a of Array.isArray(p.accounts) ? p.accounts : []) {
      if (!a || !a.id) continue;
      if (a.calibration) stats.removedCalibrations += 1;
      const authRef = String(a.authRef || `keychain:quota:${a.id}`);
      const hasKey = Boolean(hasSecretFn(authRef));
      const hasDiscovered = Boolean(a.fingerprint || a.slotRef || a.sourceTool);
      if (hasKey) stats.preservedKeys += 1;
      const isPureManual = a.authType === "manual" && !hasKey && !hasDiscovered;
      if (isPureManual && id !== "gemini") {
        stats.removedManualAccounts += 1;
        continue;
      }
      const nextAuthType = hasKey
        ? "api_key"
        : (AUTH_TYPES.has(a.authType) ? a.authType : defaultAuthType(adapter));
      const museSync = (id === "muse" || adapter === "muse_app") ? sanitizeMuseSync(a.museSync) : null;
      const workbuddySync = (id === "workbuddy" || id === "workbuddy-intl") ? sanitizeWorkBuddyPanelSync(a.workbuddySync) : null;
      const cleaned = {
        id: String(a.id).trim(),
        label: String(a.label || "主账号").slice(0, 40),
        plan: String(a.plan || "").slice(0, 20),
        authType: nextAuthType,
        authRef,
        ...(a.fingerprint ? { fingerprint: String(a.fingerprint).slice(0, 32) } : {}),
        ...(a.slotRef ? { slotRef: String(a.slotRef).slice(0, 120) } : {}),
        ...(a.sourceTool ? { sourceTool: String(a.sourceTool).slice(0, 40) } : {}),
        ...(museSync ? { museSync } : {}),
        ...(workbuddySync ? { workbuddySync } : {}),
      };
      keptAccounts.push(cleaned);
    }

    if (!keptAccounts.length && !PRESET_PROVIDERS.some((x) => x.id === id)) {
      continue;
    }
    const finalAccounts = keptAccounts.length
      ? keptAccounts
      : [{ id: `${id}-main`, label: "主账号", plan: "", authType: defaultAuthType(adapter), authRef: `keychain:quota:${id}-main` }];
    nextProviders.push({
      ...p,
      id,
      adapter,
      enabled: keptAccounts.length > 0 ? p.enabled !== false : false,
      activeAccountId: finalAccounts.some((a) => a.id === p.activeAccountId) ? p.activeAccountId : finalAccounts[0].id,
      accounts: finalAccounts,
    });
  }

  return {
    migrated: true,
    config: sanitizeConfig({ ...raw, version: 2, providers: nextProviders }),
    stats,
  };
}

export function sanitizeConfig(raw) {
  const base = defaultConfig();
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.providers)) return base;
  const seen = new Set();
  const providers = [];
  for (const p of raw.providers) {
    const id = String(p?.id || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    if (!id || seen.has(id) || NO_QUOTA_TOOL_IDS.has(id)) continue;
    seen.add(id);
    const adapter = resolveAdapterForId(id, p.adapter);
    const accounts = (Array.isArray(p.accounts) ? p.accounts : []).map((a) => {
      // B3: manual calibration and authType "manual" are retired; Muse.app AX sync is preserved via museSync
      const museSync = (id === "muse" || adapter === "muse_app") ? sanitizeMuseSync(a?.museSync) : null;
      const workbuddySync = (id === "workbuddy" || id === "workbuddy-intl") ? sanitizeWorkBuddyPanelSync(a?.workbuddySync) : null;
      const extraIds = a?.extraIds && typeof a.extraIds === "object"
        ? {
            ...(String(a.extraIds.groupId || "").trim() ? { groupId: String(a.extraIds.groupId).trim().slice(0, 80) } : {}),
            ...(String(a.extraIds.orgId || "").trim() ? { orgId: String(a.extraIds.orgId).trim().slice(0, 80) } : {}),
            ...(String(a.extraIds.projectId || "").trim() ? { projectId: String(a.extraIds.projectId).trim().slice(0, 80) } : {}),
          }
        : null;
      const hasExtraIds = extraIds && Object.keys(extraIds).length > 0;
      return {
        id: String(a?.id || `${id}-main`).trim(),
        label: String(a?.label || "主账号").slice(0, 40),
        plan: String(a?.plan || "").slice(0, 20),
        authType: AUTH_TYPES.has(a?.authType) ? a.authType : defaultAuthType(adapter),
        authRef: String(a?.authRef || `keychain:quota:${a?.id || id + "-main"}`),
        ...(a?.fingerprint ? { fingerprint: String(a.fingerprint).slice(0, 32) } : {}),
        ...(a?.slotRef ? { slotRef: String(a.slotRef).slice(0, 120) } : {}),
        ...(a?.sourceTool ? { sourceTool: String(a.sourceTool).slice(0, 40) } : {}),
        ...(a?.pausedBySwitch ? { pausedBySwitch: true } : {}),
        ...(a?.pausedBySwitch && a?.pausedAt ? { pausedAt: String(a.pausedAt).slice(0, 40) } : {}),
        ...(hasExtraIds ? { extraIds } : {}),
        ...(museSync ? { museSync } : {}),
        ...(workbuddySync ? { workbuddySync } : {}),
      };
    }).filter((a) => a.id);
    if (!accounts.length) {
      accounts.push({ id: `${id}-main`, label: "主账号", plan: "", authType: defaultAuthType(adapter), authRef: `keychain:quota:${id}-main` });
    }
    const regionMeta = resolveProviderRegionMeta({ id, baseUrl: p.baseUrl, region: p.region, brand: p.brand, ledger: p.ledger, name: p.name });
    providers.push({
      id,
      name: String(p.name || id).slice(0, 30),
      brand: regionMeta.brand,
      ledger: regionMeta.ledger,
      ...(regionMeta.region ? { region: regionMeta.region } : {}),
      adapter,
      baseUrl: String(p.baseUrl || "").slice(0, 200),
      enabled: p.enabled !== false,
      order: Number(p.order) || providers.length + 1,
      activeAccountId: accounts.some((a) => a.id === p.activeAccountId) ? p.activeAccountId : accounts[0].id,
      accounts,
    });
  }
  if (!providers.length) return base;
  providers.sort((a, b) => a.order - b.order);
  return { version: 2, activeProviderId: providers.some((p) => p.id === raw.activeProviderId) ? raw.activeProviderId : providers[0].id, providers };
}
function clampPct(v) { const n = Number(v); return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0; }

export function loadProvidersConfig() {
  const cfgPath = providersConfigPath();
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
  } catch {
    return defaultConfig();
  }
  const res = migrateLegacyProvidersConfig(raw);
  if (res.migrated) {
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const backupPath = path.join(dataDir(), `providers.pre-b3-backup-${stamp}.json`);
      fs.mkdirSync(dataDir(), { recursive: true });
      fs.writeFileSync(backupPath, JSON.stringify(raw, null, 2), { encoding: "utf8", mode: 0o600 });
      saveProvidersConfig(res.config);
    } catch {}
  }
  return res.config;
}
export function saveProvidersConfig(cfg) {
  const clean = sanitizeConfig(cfg);
  fs.mkdirSync(dataDir(), { recursive: true });
  const tmp = providersConfigPath() + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(clean, null, 2));
  fs.renameSync(tmp, providersConfigPath());
  return clean;
}

// --- Account Vault (macOS Keychain with 0600 file fallback; secrets never exposed) ---
function loadFileSecrets() { try { return JSON.parse(fs.readFileSync(secretsPath(), "utf8")); } catch { return {}; } }
function saveFileSecrets(all) {
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(secretsPath(), JSON.stringify(all), { mode: 0o600 });
  try { fs.chmodSync(secretsPath(), 0o600); } catch {}
}
function loadKeychainIndex() {
  try {
    const arr = JSON.parse(fs.readFileSync(keychainIndexPath(), "utf8"));
    return new Set(Array.isArray(arr) ? arr.map((x) => String(x || "")) : []);
  } catch {
    return new Set();
  }
}
function saveKeychainIndex(set) {
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(keychainIndexPath(), JSON.stringify([...set].filter(Boolean)));
}

const keychainMemCache = new Map(); // ref -> { val, ts }
const KEYCHAIN_MEM_TTL_MS = 5 * 60 * 1000;

export function setAccountSecret(authRef, secret) {
  const ref = String(authRef || "").trim();
  if (!ref) return;
  const val = String(secret || "");
  keychainMemCache.delete(ref);
  if (shouldUseKeychain()) {
    try {
      const idx = loadKeychainIndex();
      if (val) {
        execFileSync("/usr/bin/security", ["add-generic-password", "-U", "-s", KEYCHAIN_SERVICE, "-a", ref, "-w", val], {
          stdio: "ignore",
          timeout: 3000,
        });
        idx.add(ref);
        keychainMemCache.set(ref, { val, ts: Date.now() });
      } else {
        try {
          execFileSync("/usr/bin/security", ["delete-generic-password", "-s", KEYCHAIN_SERVICE, "-a", ref], {
            stdio: "ignore",
            timeout: 3000,
          });
        } catch {
          // already absent
        }
        idx.delete(ref);
      }
      saveKeychainIndex(idx);
      // Clean any legacy plaintext file entry for this ref so Keychain is the single source of truth.
      const legacy = loadFileSecrets();
      if (Object.prototype.hasOwnProperty.call(legacy, ref)) {
        delete legacy[ref];
        saveFileSecrets(legacy);
      }
      return;
    } catch {
      // Fall back to 0600 local file if Keychain is locked/unavailable
    }
  }
  const all = loadFileSecrets();
  if (val) all[ref] = val; else delete all[ref];
  saveFileSecrets(all);
}

export function hasAccountSecret(authRef) {
  const ref = String(authRef || "").trim();
  if (!ref) return false;
  if (shouldUseKeychain() && loadKeychainIndex().has(ref)) return true;
  return Boolean(loadFileSecrets()[ref]);
}

export function getAccountSecret(authRef) {
  const ref = String(authRef || "").trim();
  if (!ref) return "";
  if (shouldUseKeychain() && loadKeychainIndex().has(ref)) {
    const cached = keychainMemCache.get(ref);
    if (cached && (Date.now() - cached.ts) < KEYCHAIN_MEM_TTL_MS) {
      return cached.val;
    }
    try {
      const val = execFileSync("/usr/bin/security", ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", ref, "-w"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 3000,
      }).trim();
      keychainMemCache.set(ref, { val, ts: Date.now() });
      return val;
    } catch {
      // fall through to legacy file
    }
  }
  const legacyVal = loadFileSecrets()[ref] || "";
  // Lazily migrate legacy file secret into macOS Keychain on first read
  if (legacyVal && shouldUseKeychain()) {
    try { setAccountSecret(ref, legacyVal); } catch {}
  }
  return legacyVal;
}

export const EXTRA_DETECTABLE_PROVIDERS = [
  { id: "zcode", name: "ZCode", adapter: "balance_api", baseUrl: "https://open.bigmodel.cn" },
  { id: "zhipu-coding", name: "GLM Coding Plan", adapter: "balance_api", baseUrl: "https://open.bigmodel.cn" },
  { id: "kimi-code", name: "Kimi Code", adapter: "balance_api", baseUrl: "https://api.kimi.com/coding/v1" },
  { id: "kimi-code-intl", name: "Kimi Code（国际）", adapter: "balance_api", baseUrl: "https://api.kimi.ai/coding/v1" },
  { id: "moonshot-intl", name: "Kimi（国际版）", adapter: "balance_api", baseUrl: "https://api.moonshot.ai" },
  { id: "zai", name: "Z.ai", adapter: "balance_api", baseUrl: "https://api.z.ai" },
  { id: "bailian-plan", name: "阿里云百炼 Coding Plan", adapter: "local_auto", baseUrl: "https://coding.dashscope.aliyuncs.com" },
  { id: "bailian-token", name: "阿里云百炼 Token Plan", adapter: "balance_api", baseUrl: "https://dashscope.aliyuncs.com" },
  { id: "bailian-api", name: "阿里云百炼 按量 API", adapter: "balance_api", baseUrl: "https://dashscope.aliyuncs.com" },
  { id: "bailian-intl", name: "阿里云百炼（国际站）", adapter: "local_auto", baseUrl: "https://dashscope-intl.aliyuncs.com" },
  { id: "minimax-plan", name: "MiniMax M Plan", adapter: "balance_api", baseUrl: "https://api.minimax.cn" },
  { id: "minimax-plan-intl", name: "MiniMax M Plan（国际）", adapter: "balance_api", baseUrl: "https://api.minimax.io" },
  { id: "minimax", name: "MiniMax", adapter: "balance_api", baseUrl: "https://api.minimax.cn" },
  { id: "minimax-intl", name: "MiniMax（国际版）", adapter: "balance_api", baseUrl: "https://api.minimax.io" },
  { id: "gemini-api", name: "Gemini API", adapter: "balance_api", baseUrl: "https://generativelanguage.googleapis.com" },
  { id: "anthropic-api", name: "Anthropic API", adapter: "balance_api", baseUrl: "https://api.anthropic.com" },
  { id: "openai-api", name: "OpenAI API", adapter: "balance_api", baseUrl: "https://api.openai.com" },
  { id: "openrouter", name: "OpenRouter", adapter: "balance_api", baseUrl: "https://openrouter.ai/api" },
  { id: "vercel-ai-gateway", name: "Vercel AI Gateway", adapter: "balance_api", baseUrl: "https://ai-gateway.vercel.sh" },
  { id: "aihubmix", name: "AiHubMix", adapter: "balance_api", baseUrl: "https://aihubmix.com" },
  { id: "302ai", name: "302.AI", adapter: "balance_api", baseUrl: "https://api.302.ai" },
  { id: "modelscope", name: "ModelScope 魔搭", adapter: "balance_api", baseUrl: "https://www.modelscope.cn" },
  { id: "opencode", name: "OpenCode Go", adapter: "opencode_go", baseUrl: "https://opencode.ai/zen/go/v1" },
  { id: "muse-code", name: "Muse Code", adapter: "local_auto", baseUrl: "" },
  { id: "command-code", name: "Command Code", adapter: "local_auto", baseUrl: "" },
  { id: "github-copilot", name: "GitHub Copilot", adapter: "local_auto", baseUrl: "" },
  { id: "cursor", name: "Cursor", adapter: "local_auto", baseUrl: "" },
  { id: "windsurf", name: "Windsurf", adapter: "local_auto", baseUrl: "" },
  { id: "kiro", name: "Kiro", adapter: "local_auto", baseUrl: "" },
  { id: "workbuddy", name: "WorkBuddy", adapter: "local_auto", baseUrl: "https://www.codebuddy.cn" },
  { id: "workbuddy-intl", name: "WorkBuddy（国际版）", adapter: "local_auto", baseUrl: "https://www.workbuddy.ai" },
  { id: "qoder", name: "Qoder", adapter: "local_auto", baseUrl: "" },
  { id: "amp", name: "Amp", adapter: "local_auto", baseUrl: "" },
  { id: "factory-droid", name: "Factory Droid", adapter: "local_auto", baseUrl: "https://api.factory.ai" },
  { id: "supergrok", name: "SuperGrok", adapter: "local_auto", baseUrl: "" },
  { id: "opencode-zen", name: "OpenCode Zen", adapter: "local_auto", baseUrl: "https://opencode.ai" },
  // Muse personal desktop app: read-only macOS Accessibility sync from Muse.app Settings -> Usage
  { id: "muse", name: "Muse（个人版）", adapter: "muse_app", baseUrl: "" },
  // Unavailable-quota providers: 1-line explanation + official deep link only (no numeric card)
  { id: "trae", name: "Trae", adapter: "local_auto", baseUrl: "https://api.trae.cn" },
  { id: "trae-intl", name: "Trae（国际版）", adapter: "unavailable", baseUrl: "" },
  { id: "siliconflow", name: "SiliconFlow", adapter: "unavailable", baseUrl: "https://api.siliconflow.cn" },
  { id: "siliconflow-intl", name: "SiliconFlow（国际版）", adapter: "balance_api", baseUrl: "https://api.siliconflow.com" },
  { id: "qwen", name: "阿里云百炼", adapter: "unavailable", baseUrl: "" },
];

// Canonical universe of providers supported by the Home Quota page (single source of truth).
// Settings and MCP panels must remain strict subsets of this universe.
export function getQuotaSupportedProviderIds({ includeUnavailable = false } = {}) {
  const ids = new Set(["gemini", "gemini-app"]);
  for (const p of PRESET_PROVIDERS) {
    if (!p?.id || NO_QUOTA_TOOL_IDS.has(p.id)) continue;
    if (!includeUnavailable && (p.adapter === "unavailable" || UNAVAILABLE_PROVIDER_IDS.has(p.id))) continue;
    ids.add(p.id);
  }
  for (const p of EXTRA_DETECTABLE_PROVIDERS) {
    if (!p?.id || NO_QUOTA_TOOL_IDS.has(p.id)) continue;
    if (!includeUnavailable && (p.adapter === "unavailable" || UNAVAILABLE_PROVIDER_IDS.has(p.id))) continue;
    ids.add(p.id);
  }
  return ids;
}

export function findCliBinaryInPath(binNameOrList, { platform = process.platform, env = process.env, home = homeDir(), systemDirs = null } = {}) {
  const names = Array.isArray(binNameOrList) ? binNameOrList : [binNameOrList];
  const hit = findCliBinary(names, { platform, env, home, systemDirs });
  return hit?.binary || "";
}

function detectDeepSeekViaClaudeSettings(home) {
  try {
    const p = path.join(home, ".claude", "settings.json");
    if (!fs.existsSync(p)) return false;
    const cfg = JSON.parse(fs.readFileSync(p, "utf8"));
    return /deepseek\.com/i.test(String(cfg?.env?.ANTHROPIC_BASE_URL || ""));
  } catch {
    return false;
  }
}

export function scanInstalledProviders({ homeOverride = "", appsDirOverride = "", skipEnv = false, platformOverride = "", envOverride = null, systemDirsOverride = null } = {}) {
  const platform = platformOverride || process.platform;
  const isWin = platform === "win32";
  const isHermetic = !homeOverride && !appsDirOverride && !platformOverride && Boolean(process.env.GC_PROVIDERS_DIR);
  const home = homeOverride || homeDir({ platform, env: envOverride || process.env });
  const env = envOverride || (skipEnv || isHermetic ? {} : process.env);
  const localAppData = String(env.LOCALAPPDATA || path.join(home, "AppData", "Local"));
  const appData = String(env.APPDATA || path.join(home, "AppData", "Roaming"));
  const appsDir = appsDirOverride || (isWin ? path.join(localAppData, "Programs") : "/Applications");
  const appPath = (name) => path.join(appsDir, name);
  const winAppPath = (...segs) => path.join(appsDir, ...segs);
  const cliHit = (bin) => Boolean(findCliBinaryInPath(bin, { platform, env, home, systemDirs: systemDirsOverride !== null ? systemDirsOverride : (skipEnv ? [] : null) }));
  const cfg = loadProvidersConfig();
  const keyMap = new Map();
  for (const p of cfg.providers) {
    const anyKey = p.accounts.some((a) => hasAccountSecret(a.authRef));
    keyMap.set(p.id, anyKey);
  }

  const checkAny = (checks) => {
    const hits = [];
    for (const [label, ok] of checks) {
      if (ok) hits.push(label);
    }
    return hits;
  };

  const specs = [
    {
      id: "openai",
      name: "GPT / Codex",
      agentId: "codex",
      adapter: "balance_api",
      baseUrl: "https://api.openai.com",
      quotaMode: "本地自动读 5h/周限额",
      checks: isHermetic ? [] : [
        ["~/.codex/auth.json", pathExists(path.join(home, ".codex", "auth.json"))],
        ["~/.codex", pathExists(path.join(home, ".codex"))],
        ...(isWin
          ? [["ChatGPT / Codex", pathExists(winAppPath("ChatGPT", "ChatGPT.exe")) || pathExists(path.join(appData, "ChatGPT"))]]
          : [["ChatGPT.app", pathExists(appPath("ChatGPT.app"))], ["Codex.app", pathExists(appPath("Codex.app"))]]),
        ["codex CLI", cliHit("codex")],
        ["OPENAI_API_KEY", Boolean(env.OPENAI_API_KEY)],
        ["已配 Key", Boolean(keyMap.get("openai"))],
      ],
    },
    {
      id: "anthropic",
      name: "Claude",
      agentId: "claude",
      adapter: "local_auto",
      baseUrl: "https://api.anthropic.com",
      quotaMode: "本地登录自动查 5h/周限额",
      checks: isHermetic ? [] : [
        ["~/.claude/settings.json", pathExists(path.join(home, ".claude", "settings.json"))],
        ["~/.claude", pathExists(path.join(home, ".claude"))],
        ...(isWin
          ? [["Claude Desktop", pathExists(path.join(localAppData, "AnthropicClaude", "claude.exe")) || pathExists(path.join(appData, "Claude"))]]
          : [["Claude.app", pathExists(appPath("Claude.app"))]]),
        ["claude CLI", cliHit("claude")],
        ["ANTHROPIC_API_KEY", Boolean(env.ANTHROPIC_API_KEY)],
      ],
    },
    {
      id: "muse",
      name: "Muse",
      adapter: "muse_app",
      baseUrl: "",
      quotaMode: "本机 Muse.app 周额度同步",
      extra: true,
      checks: isHermetic ? [] : [
        ...(isWin
          ? [
              ["Muse.exe", pathExists(winAppPath("Muse", "Muse.exe"))],
              ["AppData/Muse", pathExists(path.join(appData, "Muse")) || pathExists(path.join(localAppData, "Muse"))],
            ]
          : [
              ["Muse.app", pathExists(appPath("Muse.app")) || pathExists(path.join(home, "Applications", "Muse.app"))],
              ["Application Support/Muse", pathExists(path.join(home, "Library", "Application Support", "Muse")) || pathExists(path.join(home, "Library", "Application Support", "com.meta.muse"))],
            ]),
      ],
    },
    {
      id: "muse-code",
      name: "Muse Code",
      adapter: "local_auto",
      baseUrl: "",
      quotaMode: "官方 CLI 额度",
      extra: true,
      checks: isHermetic ? [] : [
        ["muse CLI", cliHit("muse")],
      ],
    },
    {
      id: "deepseek",
      name: "DeepSeek",
      adapter: "balance_api",
      baseUrl: "https://api.deepseek.com",
      quotaMode: "官方余额 API",
      checks: isHermetic ? [] : [
        ...(isWin ? [] : [["DeepSeek Harness.app", pathExists(appPath("DeepSeek Harness.app"))]]),
        ["已配 Key", Boolean(keyMap.get("deepseek"))],
        ["~/.claude 代理指向 DeepSeek", detectDeepSeekViaClaudeSettings(home)],
        ["~/.deepseek", pathExists(path.join(home, ".deepseek"))],
        ["DEEPSEEK_API_KEY", Boolean(env.DEEPSEEK_API_KEY)],
      ],
    },
    {
      id: "moonshot",
      name: "Kimi",
      adapter: "balance_api",
      baseUrl: "https://api.moonshot.cn",
      quotaMode: "官方余额 API",
      checks: isHermetic ? [] : [
        ...(isWin ? [] : [["Kimi.app", pathExists(appPath("Kimi.app"))]]),
        ["~/.kimi", pathExists(path.join(home, ".kimi")) || pathExists(path.join(home, ".config", "kimi"))],
        ["kimi CLI", cliHit("kimi")],
        ["MOONSHOT_API_KEY", Boolean(env.MOONSHOT_API_KEY || env.KIMI_API_KEY)],
        ["已配 Key", Boolean(keyMap.get("moonshot"))],
      ],
    },
    {
      id: "zhipu",
      name: "智谱 GLM",
      adapter: "balance_api",
      baseUrl: "https://open.bigmodel.cn",
      quotaMode: "Coding Plan 5h/7天窗口 + API 余额",
      checks: isHermetic ? [] : [
        ["~/.zhipu", pathExists(path.join(home, ".zhipu")) || pathExists(path.join(home, ".glm"))],
        ["ZHIPU_API_KEY", Boolean(env.ZHIPU_API_KEY || env.BIGMODEL_API_KEY || env.GLM_API_KEY)],
        ["已配 Key", Boolean(keyMap.get("zhipu")) || Boolean(keyMap.get("zhipu-coding"))],
      ],
    },
    {
      id: "zcode",
      name: "ZCode",
      agentId: "zcode",
      adapter: "balance_api",
      baseUrl: "https://open.bigmodel.cn",
      quotaMode: "本机 ZCode 登录态自动扫描",
      checks: isHermetic ? [] : [
        ...(isWin
          ? [["ZCode.exe", pathExists(winAppPath("ZCode", "ZCode.exe"))]]
          : [
              ["ZCode.app", pathExists(appPath("ZCode.app")) || pathExists(path.join(home, "Applications", "ZCode.app"))],
              ["Application Support/ZCode", pathExists(path.join(home, "Library", "Application Support", "ZCode"))],
            ]),
        ["~/.zcode", pathExists(path.join(home, ".zcode"))],
        ["已配 Key", Boolean(keyMap.get("zcode"))],
      ],
    },
    {
      id: "zai",
      name: "Z.ai",
      adapter: "balance_api",
      baseUrl: "https://api.z.ai",
      quotaMode: "Coding Plan 5h/7天窗口",
      extra: true,
      checks: isHermetic ? [] : [
        ["ZAI_API_KEY", Boolean(env.ZAI_API_KEY)],
        ["已配 Key", Boolean(keyMap.get("zai"))],
      ],
    },
    {
      id: "kimi-code",
      name: "Kimi Code",
      adapter: "balance_api",
      baseUrl: "https://api.kimi.com/coding/v1",
      quotaMode: "官方 5h / 7天窗口 API",
      extra: true,
      checks: isHermetic ? [] : [
        ["~/.kimi", pathExists(path.join(home, ".kimi")) || pathExists(path.join(home, ".config", "kimi"))],
        ["KIMI_CODE_API_KEY", Boolean(env.KIMI_CODE_API_KEY)],
        ["已配 Key", Boolean(keyMap.get("kimi-code"))],
      ],
    },
    {
      id: "minimax",
      name: "MiniMax",
      adapter: "balance_api",
      baseUrl: "https://api.minimax.cn",
      quotaMode: "Coding Plan 5h/7天窗口 或 余额 API",
      extra: true,
      checks: isHermetic ? [] : [
        ["MINIMAX_API_KEY", Boolean(env.MINIMAX_API_KEY)],
        ["已配 Key", Boolean(keyMap.get("minimax"))],
      ],
    },
    {
      id: "bailian-plan",
      name: "阿里云百炼",
      adapter: "local_auto",
      baseUrl: "https://coding.dashscope.aliyuncs.com",
      quotaMode: "百炼 CLI (bl) 自动读套餐与免费额度",
      extra: true,
      checks: isHermetic ? [] : [
        ["bl CLI", cliHit("bl")],
        ["~/.bailian", pathExists(path.join(home, ".bailian")) || pathExists(path.join(home, ".config", "bailian"))],
        ["~/.bl", pathExists(path.join(home, ".bl")) || pathExists(path.join(home, ".config", "bl"))],
        ["BAILIAN_PLAN_API_KEY", Boolean(env.BAILIAN_PLAN_API_KEY)],
        ["已配 Key", Boolean(keyMap.get("bailian-plan")) || Boolean(keyMap.get("bailian-api"))],
      ],
    },
    {
      id: "qwen",
      name: "阿里云百炼",
      adapter: "unavailable",
      baseUrl: "https://dashscope.aliyuncs.com/compatible-mode",
      quotaMode: "查不到",
      extra: true,
      checks: isHermetic ? [] : [
        ["~/.qwen", pathExists(path.join(home, ".qwen"))],
        ["DASHSCOPE_API_KEY", Boolean(env.DASHSCOPE_API_KEY || env.QWEN_API_KEY)],
        ["已配 Key", Boolean(keyMap.get("qwen"))],
      ],
    },
    {
      id: "openrouter",
      name: "OpenRouter",
      adapter: "balance_api",
      baseUrl: "https://openrouter.ai/api",
      quotaMode: "官方 Credits 余额 API",
      extra: true,
      checks: isHermetic ? [] : [
        ["OPENROUTER_API_KEY", Boolean(env.OPENROUTER_API_KEY)],
        ["已配 Key", Boolean(keyMap.get("openrouter"))],
      ],
    },
    {
      id: "siliconflow",
      name: "SiliconFlow",
      adapter: "unavailable",
      baseUrl: "https://api.siliconflow.cn",
      quotaMode: "查不到",
      extra: true,
      checks: isHermetic ? [] : [
        ["SILICONFLOW_API_KEY", Boolean(env.SILICONFLOW_API_KEY)],
        ["已配 Key", Boolean(keyMap.get("siliconflow"))],
      ],
    },
    {
      id: "xai",
      name: "Grok",
      adapter: "balance_api",
      baseUrl: "https://api.x.ai",
      quotaMode: "官方管理 Key / SuperGrok",
      checks: isHermetic ? [] : [
        ["grok CLI", cliHit("grok")],
        ["~/.xai", pathExists(path.join(home, ".xai")) || pathExists(path.join(home, ".grok"))],
        ["XAI_API_KEY", Boolean(env.XAI_API_KEY)],
        ["已配 Key", Boolean(keyMap.get("xai"))],
      ],
    },
    {
      id: "cursor",
      name: "Cursor",
      agentId: "cursor",
      adapter: "local_auto",
      baseUrl: "",
      quotaMode: "本机登录自动查",
      extra: true,
      checks: isHermetic ? [] : [
        ["cursor-agent CLI", cliHit(["cursor-agent", "cursor"])],
        ...(isWin
          ? [
              ["Cursor.exe", pathExists(winAppPath("cursor", "Cursor.exe")) || pathExists(winAppPath("Cursor", "Cursor.exe"))],
              ["AppData/Cursor", pathExists(path.join(appData, "Cursor"))],
            ]
          : [
              ["Cursor.app", pathExists(appPath("Cursor.app"))],
              ["Application Support/Cursor", pathExists(path.join(home, "Library", "Application Support", "Cursor"))],
            ]),
        ["~/.cursor", pathExists(path.join(home, ".cursor"))],
      ],
    },
    {
      id: "windsurf",
      name: "Windsurf",
      adapter: "local_auto",
      baseUrl: "",
      quotaMode: "本机缓存只读",
      extra: true,
      checks: isHermetic ? [] : [
        ...(isWin
          ? [["Windsurf.exe", pathExists(winAppPath("Windsurf", "Windsurf.exe")) || pathExists(path.join(appData, "Windsurf"))]]
          : [["Windsurf.app", pathExists(appPath("Windsurf.app"))]]),
        ["~/.codeium/windsurf", pathExists(path.join(home, ".codeium", "windsurf"))],
      ],
    },
    {
      id: "trae",
      name: "Trae",
      adapter: "local_auto",
      baseUrl: "https://api.trae.cn",
      quotaMode: "本机登录态积分（非官方通道）",
      extra: true,
      checks: isHermetic ? [] : [
        ...(isWin
          ? [
              ["Trae CN", pathExists(winAppPath("Trae CN", "Trae CN.exe")) || pathExists(winAppPath("Trae", "Trae.exe"))],
              ["AppData/Trae CN", pathExists(path.join(appData, "Trae CN", "User", "globalStorage", "storage.json")) || pathExists(path.join(appData, "Trae CN"))],
            ]
          : [
              ["Trae.app", pathExists(appPath("Trae.app")) || pathExists(path.join(home, "Applications", "Trae.app")) || pathExists(appPath("Trae CN.app")) || pathExists(path.join(home, "Applications", "Trae CN.app"))],
              ["Application Support/Trae CN", pathExists(path.join(home, "Library", "Application Support", "Trae CN", "User", "globalStorage", "storage.json")) || pathExists(path.join(home, "Library", "Application Support", "Trae CN"))],
            ]),
        ["traecli CLI", cliHit("traecli")],
        ["~/.trae/cli", pathExists(path.join(home, ".trae", "cli"))],
        ["~/.trae", pathExists(path.join(home, ".trae"))],
      ],
    },
    {
      id: "kiro",
      name: "Kiro",
      adapter: "local_auto",
      baseUrl: "",
      quotaMode: "官方 CLI 额度",
      extra: true,
      checks: isHermetic ? [] : [
        ...(isWin
          ? [["Kiro.exe", pathExists(winAppPath("Kiro", "Kiro.exe")) || pathExists(path.join(appData, "Kiro"))]]
          : [["Kiro.app", pathExists(appPath("Kiro.app"))]]),
        ["~/.kiro", pathExists(path.join(home, ".kiro"))],
      ],
    },
    {
      id: "workbuddy",
      name: "WorkBuddy AI",
      adapter: "local_auto",
      baseUrl: "",
      quotaMode: "积分接口（国内/国际）",
      extra: true,
      checks: isHermetic ? [] : [
        ...(isWin
          ? [
              ["WorkBuddy AI.exe", pathExists(winAppPath("WorkBuddy AI", "WorkBuddy AI.exe")) || pathExists(winAppPath("WorkBuddy", "WorkBuddy.exe"))],
              ["AppData/WorkBuddy", pathExists(path.join(appData, "WorkBuddy AI")) || pathExists(path.join(appData, "WorkBuddy"))],
            ]
          : [
              ["WorkBuddy AI.app", pathExists(appPath("WorkBuddy AI.app")) || pathExists(path.join(home, "Applications", "WorkBuddy AI.app"))],
              ["WorkBuddy.app", pathExists(appPath("WorkBuddy.app")) || pathExists(path.join(home, "Applications", "WorkBuddy.app"))],
              ["Application Support/WorkBuddy", pathExists(path.join(home, "Library", "Application Support", "WorkBuddy AI")) || pathExists(path.join(home, "Library", "Application Support", "com.workbuddy.workbuddy-ai")) || pathExists(path.join(home, "Library", "Application Support", "WorkBuddy")) || pathExists(path.join(home, "Library", "Application Support", "com.tencent.workbuddy.mac"))],
            ]),
        ["~/.workbuddy", pathExists(path.join(home, ".workbuddy"))],
      ],
    },
    {
      id: "opencode",
      name: "OpenCode Go",
      agentId: "opencode",
      adapter: "opencode_go",
      baseUrl: "https://opencode.ai/zen/go/v1",
      quotaMode: "5h / 7天 / 本月窗口",
      extra: true,
      checks: isHermetic ? [] : [
        ["opencode CLI", cliHit("opencode")],
        ["~/.opencode", pathExists(path.join(home, ".opencode"))],
        ["~/.local/share/opencode/auth.json", pathExists(path.join(env.XDG_DATA_HOME || path.join(home, ".local", "share"), "opencode", "auth.json"))],
        ["~/.config/opencode/auth.json", pathExists(path.join(home, ".config", "opencode", "auth.json"))],
        ["~/.opencode/auth.json", pathExists(path.join(home, ".opencode", "auth.json"))],
        ["已配 Key", Boolean(keyMap.get("opencode"))],
      ],
    },
    {
      id: "command-code",
      name: "Command Code",
      agentId: "command-code",
      adapter: "local_auto",
      baseUrl: "",
      quotaMode: "本机登录自动查",
      extra: true,
      checks: isHermetic ? [] : [
        ["command-code CLI", cliHit(["command-code", "commandCode", ...(isWin ? [] : ["cmd"])])],
        ["~/.command-code", pathExists(path.join(home, ".command-code")) || pathExists(path.join(home, ".commandcode")) || pathExists(path.join(home, ".config", "command-code"))],
        ["COMMAND_CODE_API_KEY", Boolean(env.COMMAND_CODE_API_KEY)],
      ],
    },
    {
      id: "gemini",
      name: "Gemini",
      agentId: "gemini",
      adapter: "gemini_existing",
      baseUrl: "",
      quotaMode: "本机 Gemini.app / CLI 自动同步",
      checks: isHermetic ? [] : [
        ...(isWin
          ? [
              ["Gemini.exe", pathExists(winAppPath("Gemini", "Gemini.exe")) || pathExists(path.join(localAppData, "Gemini", "Gemini.exe"))],
            ]
          : [
              ["Gemini.app", pathExists(appPath("Gemini.app")) || pathExists(path.join(home, "Applications", "Gemini.app")) || pathExists(appPath("Google Gemini.app")) || pathExists(path.join(home, "Applications", "Google Gemini.app"))],
              ["GeminiMacOS", pathExists(path.join(home, "Library", "Caches", "com.google.GeminiMacOS")) || pathExists(path.join(home, "Library", "Application Support", "com.google.GeminiMacOS"))],
            ]),
        ["gemini CLI", cliHit("gemini")],
        ["~/.gemini", pathExists(path.join(home, ".gemini", "google_accounts.json")) || pathExists(path.join(home, ".gemini", "oauth_creds.json")) || pathExists(path.join(home, ".gemini"))],
        ["GEMINI_API_KEY", Boolean(env.GEMINI_API_KEY || env.GOOGLE_API_KEY)],
        ["已配 Key", Boolean(keyMap.get("gemini-api"))],
      ],
    },
    {
      id: "github-copilot",
      name: "GitHub Copilot",
      agentId: "copilot",
      adapter: "local_auto",
      baseUrl: "",
      quotaMode: "本机登录自动查",
      extra: true,
      checks: isHermetic ? [] : [
        ["copilot CLI", cliHit("copilot")],
        ["~/.config/github-copilot", pathExists(path.join(home, ".config/github-copilot"))],
      ],
    },
  ];

  return specs.map((s) => {
    const sources = checkAny(s.checks);
    const meta = resolveProviderRegionMeta(s);
    const zcodeMeta = s.id === "zcode" && !isHermetic
      ? detectZCodeLocalMeta({ homeOverride: home, appsDirOverride: appsDir })
      : null;
    const wbLocal = s.id === "workbuddy" && !isHermetic ? readWorkBuddyLocalAuth({ homeOverride: home, envOverride: env }) : null;
    const traeMeta = s.id === "trae" && !isHermetic ? readTraeCnLocalMeta({ homeOverride: home, envOverride: env, platformOverride: platform }) : null;
    const extraZcodeSources = s.id === "zcode" && zcodeMeta?.installed
      ? zcodeMeta.sources.filter((src) => !sources.includes(src))
      : [];
    const mergedSources = extraZcodeSources.length ? [...sources, ...extraZcodeSources] : sources;
    return {
      id: s.id,
      name: s.name,
      brand: meta.brand,
      ledger: meta.ledger,
      ...(meta.region ? { region: meta.region } : {}),
      ...(s.agentId ? { agentId: s.agentId } : {}),
      adapter: s.adapter,
      baseUrl: s.baseUrl,
      quotaMode: s.quotaMode,
      extra: Boolean(s.extra),
      detected: mergedSources.length > 0 || Boolean(zcodeMeta?.installed && s.id === "zcode") || Boolean(traeMeta?.found && s.id === "trae"),
      sources: mergedSources,
      ...(zcodeMeta && zcodeMeta.installed ? { clientMeta: { client: "ZCode", installed: true, loggedIn: zcodeMeta.loggedIn, region: zcodeMeta.region, encrypted: zcodeMeta.encrypted } } : {}),
      ...(wbLocal && (wbLocal.loggedIn || wbLocal.encrypted || wbLocal.token) ? { clientMeta: { client: "WorkBuddy", installed: true, loggedIn: Boolean(wbLocal.loggedIn || wbLocal.token), region: wbLocal.region || "cn", encrypted: Boolean(wbLocal.encrypted), loginMethod: wbLocal.loginMethod || "", accountType: wbLocal.accountType || "" } } : {}),
      ...(traeMeta && traeMeta.found ? { clientMeta: { client: "Trae CN", installed: true, loggedIn: !traeMeta.expired && !traeMeta.decryptFailed, region: "cn", encrypted: true } } : {}),
    };
  });
}

// Public view: config + hasKey flags + preset templates + vaultBackend, no secrets.
export function publicProvidersView() {
  const cfg = loadProvidersConfig();
  return {
    ...cfg,
    vaultBackend: vaultBackend(),
    presets: PRESET_PROVIDERS,
    extraPresets: EXTRA_DETECTABLE_PROVIDERS,
    dualRegionBrands: DUAL_REGION_BRANDS,
    detected: scanInstalledProviders(),
    unregisteredApps: [],
    providers: cfg.providers.map((p) => ({
      ...p,
      accounts: p.accounts.map((a) => ({
        ...a,
        hasKey: hasAccountSecret(a.authRef),
        hasCliSlot: hasCliAuthSlot(p.id, a.id),
      })),
    })),
  };
}

function calibrationWindows(account) {
  const c = account?.calibration;
  if (!c) return [];
  const list = [{
    label: c.label || "周限额",
    usedPercent: clampPct(c.usedPercent),
    resetAt: c.resetAt || "",
    ...(c.resetLabel ? { resetLabel: c.resetLabel } : {}),
  }];
  if (c.secondaryWindow && c.secondaryWindow.usedPercent !== undefined) {
    list.push({
      label: c.secondaryWindow.label || "5h 窗口",
      usedPercent: clampPct(c.secondaryWindow.usedPercent),
      resetAt: c.secondaryWindow.resetAt || "",
    });
  }
  return list;
}

function countLocalMuseCallsSince(sinceIso) {
  try {
    const sinceMs = sinceIso ? Date.parse(sinceIso) : 0;
    if (!Number.isFinite(sinceMs) || sinceMs <= 0) return 0;
    const logPath = getAuditLogPath();
    if (!logPath || !fs.existsSync(logPath)) return 0;
    const st = fs.statSync(logPath);
    if (!st.size) return 0;
    const readBytes = Math.min(st.size, 131072);
    const fd = fs.openSync(logPath, "r");
    const buf = Buffer.allocUnsafe(readBytes);
    try { fs.readSync(fd, buf, 0, readBytes, st.size - readBytes); } finally { fs.closeSync(fd); }
    const text = buf.toString("utf8");
    const lines = (st.size > readBytes ? text.slice(text.indexOf("\n") + 1) : text).split("\n");
    let count = 0;
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const l = lines[i].trim();
      if (!l.startsWith("{")) continue;
      try {
        const rec = JSON.parse(l);
        const tsMs = Date.parse(rec.timestamp || rec.ts || "");
        if (!Number.isFinite(tsMs) || tsMs < sinceMs) break;
        if (normalizeMcpCaller(rec.caller) === "Muse") count += 1;
      } catch {}
    }
    return count;
  } catch {
    return 0;
  }
}

export function createDefaultMuseHooks() {
  return {
    async cliJson() {
      const cliBin = String(process.env.MAC_MCP_MUSE_QUOTA_CLI || "").trim();
      if (!cliBin) return null;
      try {
        const { stdout } = await execFileAsync(cliBin, ["quota", "--json"], { timeout: 2500 });
        const parsed = JSON.parse(String(stdout || "").trim());
        if (parsed && Array.isArray(parsed.windows) && parsed.windows.length) return parsed;
      } catch {}
      return null;
    },
    async localEstimate(_provider, account) {
      const c = account?.calibration;
      if (!c) return null;
      const now = Date.now();
      const resetMs = c.resetAt ? Date.parse(c.resetAt) : NaN;
      const windows = calibrationWindows(account);
      // If calibrated resetAt has already passed, transparently reflect the new reset cycle.
      if (Number.isFinite(resetMs) && resetMs > 0 && resetMs <= now) {
        const nextWindows = windows.map((w, idx) => {
          const wReset = w.resetAt ? Date.parse(w.resetAt) : NaN;
          if (idx === 0 || (Number.isFinite(wReset) && wReset > 0 && wReset <= now)) {
            return { ...w, usedPercent: 0 };
          }
          return w;
        });
        return {
          windows: nextWindows,
          note: "上次校准周期已过重置时间，按新周期估算为已用 0%（可在下方重新校准）",
        };
      }
      const museCalls = countLocalMuseCallsSince(c.syncedAt);
      if (museCalls > 0) {
        return {
          windows,
          note: `${c.syncedAt ? `校准于 ${c.syncedAt.slice(0, 16).replace("T", " ")}` : "已校准"} · 校准后本机记录 Muse 工具调用 ${museCalls} 次`,
        };
      }
      return null;
    },
  };
}

// --- Read-only Local CLI Quota Probes (Codex ~/.codex & Claude Code ~/.claude) ---
// Strictly reads non-secret local metadata & session JSONL telemetry; never exposes tokens/keys.
function collectNewestJsonlFiles(rootDir, { maxDepth = 4, limit = 6 } = {}) {
  const found = [];
  function walk(dir, depth) {
    if (depth > maxDepth) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile() && ent.name.endsWith(".jsonl")) {
        try {
          const st = fs.statSync(full);
          if (st.size > 0) found.push({ file: full, mtimeMs: st.mtimeMs, size: st.size });
        } catch {}
      }
    }
  }
  walk(rootDir, 0);
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found.slice(0, limit);
}

function readTailLines(filePath, maxBytes = 131072) {
  try {
    const st = fs.statSync(filePath);
    if (!st.size) return [];
    const readBytes = Math.min(st.size, maxBytes);
    const fd = fs.openSync(filePath, "r");
    const buf = Buffer.allocUnsafe(readBytes);
    try { fs.readSync(fd, buf, 0, readBytes, st.size - readBytes); } finally { fs.closeSync(fd); }
    const text = buf.toString("utf8");
    return (st.size > readBytes ? text.slice(text.indexOf("\n") + 1) : text).split(/\r?\n/);
  } catch {
    return [];
  }
}

function formatWindowMinutesLabel(mins, fallback) {
  const m = Number(mins);
  if (!Number.isFinite(m) || m <= 0) return fallback;
  if (m >= 10000) return "周限额";
  if (m >= 1440) return `${Math.round(m / 1440)}天窗口`;
  if (m >= 60) return `${Math.round(m / 60)}h 窗口`;
  return `${Math.round(m)}m 窗口`;
}

function normalizeResetEpochToIso(val) {
  if (val === undefined || val === null || val === "") return "";
  if (typeof val === "number" && Number.isFinite(val) && val > 0) {
    const ms = val > 1e12 ? val : val * 1000;
    return new Date(ms).toISOString();
  }
  const s = String(val).trim();
  if (/^\d{10,13}$/.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n) && n > 0) return new Date(n > 1e12 ? n : n * 1000).toISOString();
  }
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : "";
}

function shouldRunDefaultLocalCliProbe(envOverrideKey) {
  if (process.env[envOverrideKey]) return true;
  // Keep isolated temp-dir tests hermetic unless explicitly configured via CODEX_HOME / CLAUDE_CONFIG_DIR.
  if (process.env.GC_PROVIDERS_DIR) return false;
  return true;
}

export function probeCodexLocalQuota({ codexDir = "", nowMs = Date.now() } = {}) {
  if (!codexDir && !shouldRunDefaultLocalCliProbe("CODEX_HOME")) return null;
  const dir = codexDir || process.env.CODEX_HOME || path.join(homeDir(), ".codex");
  if (!dir || !fs.existsSync(dir)) return null;

  let plan = "";
  let email = "";
  let authMode = "";
  let hasAuth = false;
  try {
    const authPath = path.join(dir, "auth.json");
    if (fs.existsSync(authPath)) {
      const raw = JSON.parse(fs.readFileSync(authPath, "utf8"));
      hasAuth = true;
      authMode = String(raw?.auth_mode || "").trim();
      const idTok = String(raw?.tokens?.id_token || "");
      const parts = idTok.split(".");
      if (parts.length >= 2) {
        const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
        email = String(payload?.email || "").trim();
        const openaiAuth = payload?.["https://api.openai.com/auth"];
        if (openaiAuth && typeof openaiAuth === "object") {
          plan = String(openaiAuth.chatgpt_plan_type || "").trim();
        }
      }
    }
  } catch {}

  let latestRateLimits = null;
  let latestTsMs = 0;
  const sessionRoot = path.join(dir, "sessions");
  const files = fs.existsSync(sessionRoot) ? collectNewestJsonlFiles(sessionRoot, { maxDepth: 4, limit: 6 }) : [];
  for (const f of files) {
    const lines = readTailLines(f.file, 131072);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i].trim();
      if (!line || !line.includes("rate_limits")) continue;
      try {
        const obj = JSON.parse(line);
        const rl = obj?.payload?.rate_limits || obj?.rate_limits || null;
        if (!rl || typeof rl !== "object") continue;
        if (!rl.primary && !rl.secondary) continue;
        const tsMs = Date.parse(obj?.timestamp || "") || f.mtimeMs;
        if (tsMs >= latestTsMs) {
          latestTsMs = tsMs;
          latestRateLimits = rl;
        }
        break;
      } catch {}
    }
  }

  if (!hasAuth && !latestRateLimits) return null;

  const windows = [];
  const pushWindow = (wObj, fallbackLabel) => {
    if (!wObj || typeof wObj !== "object") return;
    const rawPct = Number(wObj.used_percent ?? wObj.usedPercent);
    if (!Number.isFinite(rawPct)) return;
    const resetAt = normalizeResetEpochToIso(wObj.resets_at ?? wObj.reset_at ?? wObj.resetAt);
    const resetMs = resetAt ? Date.parse(resetAt) : NaN;
    const expired = Number.isFinite(resetMs) && resetMs > 0 && resetMs <= nowMs;
    windows.push({
      label: formatWindowMinutesLabel(wObj.window_minutes ?? wObj.windowMinutes, fallbackLabel),
      usedPercent: expired ? 0 : clampPct(rawPct),
      resetAt,
    });
  };
  if (latestRateLimits) {
    // Show weekly/secondary or primary first cleanly (matching UI: primary window at top, secondary below)
    pushWindow(latestRateLimits.primary, "5h 窗口");
    pushWindow(latestRateLimits.secondary, "周限额");
  }

  const planLabel = plan ? `Codex ${plan}` : (authMode ? `Codex (${authMode})` : "Codex");
  const syncedAt = latestTsMs ? new Date(latestTsMs).toISOString() : "";
  const note = windows.length
    ? `已从 ~/.codex 本地会话自动读取实时限额${email ? `（${email}）` : ""}${syncedAt ? ` · 最近记录 ${syncedAt.slice(0, 16).replace("T", " ")}` : ""}`
    : `已检测到本机 ~/.codex 登录（${planLabel}${email ? ` · ${email}` : ""}），暂无最近会话限额记录；使用 Codex 对话一次后自动读取 5h / 周限额`;

  return {
    plan: planLabel,
    email,
    windows,
    syncedAt,
    note,
  };
}

function formatClaudeSubscriptionPlan(rawSub, rawTier = "") {
  const s = String(rawSub || "").trim();
  if (s) {
    const lower = s.toLowerCase();
    if (lower === "max") return "Claude Max";
    if (lower === "pro") return "Claude Pro";
    if (lower === "team") return "Claude Team";
    if (lower === "enterprise") return "Claude Enterprise";
    if (lower === "free") return "Claude Free";
    return s.length <= 20 ? s : s.slice(0, 20);
  }
  const t = String(rawTier || "").trim().toLowerCase();
  if (t.includes("max")) return "Claude Max";
  if (t.includes("pro")) return "Claude Pro";
  if (t.includes("team")) return "Claude Team";
  if (t.includes("enterprise")) return "Claude Enterprise";
  return "";
}

/**
 * Read-only local-file plan/tier detector for a provider.
 * Strictly returns ONLY { plan, source, reason } — never reads, logs, or returns
 * tokens, API keys, or other credentials.
 */
export function detectLocalProviderPlan(providerId, { codexDir = "", claudeDir = "", home = "", env = process.env } = {}) {
  const pid = String(providerId || "").trim().toLowerCase();
  const h = home || homeDir();

  if (pid === "openai" || pid === "codex") {
    const dir = codexDir || env?.CODEX_HOME || path.join(h, ".codex");
    const authPath = path.join(dir, "auth.json");
    if (!fs.existsSync(authPath)) {
      return { plan: "", source: "", reason: "未找到 ~/.codex/auth.json" };
    }
    const probed = probeCodexLocalQuota({ codexDir: dir });
    if (probed?.plan) {
      return { plan: probed.plan.slice(0, 20), source: "~/.codex/auth.json", reason: "" };
    }
    return { plan: "", source: "", reason: "~/.codex/auth.json 未包含档位字段" };
  }

  if (pid === "anthropic" || pid === "claude") {
    const dir = claudeDir || env?.CLAUDE_CONFIG_DIR || path.join(h, ".claude");
    const credPath = path.join(dir, ".credentials.json");
    if (fs.existsSync(credPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(credPath, "utf8"));
        const oauth = raw?.claudeAiOauth || raw?.oauth || null;
        const plan = formatClaudeSubscriptionPlan(oauth?.subscriptionType || raw?.subscriptionType, oauth?.rateLimitTier || raw?.rateLimitTier);
        if (plan) {
          return { plan, source: "~/.claude/.credentials.json", reason: "" };
        }
      } catch {
        // fall through
      }
    }
    return { plan: "", source: "", reason: "未找到 ~/.claude 订阅档位字段" };
  }

  if (pid === "opencode") {
    const xdgData = env?.XDG_DATA_HOME || path.join(h, ".local", "share");
    const candidates = [
      path.join(xdgData, "opencode", "auth.json"),
      path.join(h, ".opencode", "auth.json"),
      path.join(h, ".config", "opencode", "auth.json"),
    ];
    for (const p of candidates) {
      if (!fs.existsSync(p)) continue;
      try {
        const raw = JSON.parse(fs.readFileSync(p, "utf8"));
        if (raw && typeof raw === "object" && (raw["opencode-go"] || raw.opencode)) {
          return { plan: "Go", source: p.replace(h, "~"), reason: "" };
        }
      } catch {
        // ignore parse errors
      }
    }
    return { plan: "", source: "", reason: "未找到 opencode/auth.json" };
  }

  if (pid === "deepseek" || pid === "moonshot" || pid === "openrouter" || pid === "siliconflow") {
    return { plan: "按量", source: "balance_api", reason: "" };
  }

  return { plan: "", source: "", reason: "该工具暂无公开本地档位文件" };
}

// --- Per-account CLI auth-file slot snapshots (0600, never exposed to UI/logs) ---
function resolveCliAuthFileForProvider(providerId, { home = "", env = process.env } = {}) {
  const pid = String(providerId || "").trim().toLowerCase();
  const h = home || homeDir();
  if (pid === "openai" || pid === "codex") {
    return path.join(env?.CODEX_HOME || path.join(h, ".codex"), "auth.json");
  }
  if (pid === "anthropic" || pid === "claude") {
    return path.join(env?.CLAUDE_CONFIG_DIR || path.join(h, ".claude"), ".credentials.json");
  }
  if (pid === "opencode") {
    const xdgData = env?.XDG_DATA_HOME || path.join(h, ".local", "share");
    const cands = [
      path.join(xdgData, "opencode", "auth.json"),
      path.join(h, ".opencode", "auth.json"),
      path.join(h, ".config", "opencode", "auth.json"),
    ];
    return cands.find((p) => fs.existsSync(p)) || cands[0];
  }
  return "";
}

function cliAuthSlotPath(providerId, accountId) {
  const safePid = String(providerId || "").replace(/[^a-z0-9_-]/gi, "");
  const safeAid = String(accountId || "").replace(/[^a-z0-9_-]/gi, "");
  if (!safePid || !safeAid) return "";
  return path.join(dataDir(), "cli-auth-slots", safePid, `${safeAid}.json`);
}

export function hasCliAuthSlot(providerId, accountId) {
  const p = cliAuthSlotPath(providerId, accountId);
  return Boolean(p && fs.existsSync(p));
}

export function bindCliAuthSlot(providerId, accountId, opts = {}) {
  const srcFile = resolveCliAuthFileForProvider(providerId, opts);
  if (!srcFile || !fs.existsSync(srcFile)) {
    return { ok: false, error: "未找到本机 CLI 登录凭证文件，请先在终端登录" };
  }
  const dst = cliAuthSlotPath(providerId, accountId);
  if (!dst) return { ok: false, error: "无效账号 ID" };
  fs.mkdirSync(path.dirname(dst), { recursive: true, mode: 0o700 });
  const raw = fs.readFileSync(srcFile, "utf8");
  fs.writeFileSync(dst, raw, { encoding: "utf8", mode: 0o600 });
  return { ok: true, slotSaved: true };
}

export function activateCliAuthSlot(providerId, accountId, opts = {}) {
  const slot = cliAuthSlotPath(providerId, accountId);
  if (!slot || !fs.existsSync(slot)) return { ok: false, activated: false };
  const dstFile = resolveCliAuthFileForProvider(providerId, opts);
  if (!dstFile) return { ok: false, activated: false };
  fs.mkdirSync(path.dirname(dstFile), { recursive: true });
  const raw = fs.readFileSync(slot, "utf8");
  fs.writeFileSync(dstFile, raw, { encoding: "utf8", mode: 0o600 });
  return { ok: true, activated: true };
}

export function probeClaudeLocalQuota({ claudeDir = "", nowMs = Date.now() } = {}) {
  if (!claudeDir && !shouldRunDefaultLocalCliProbe("CLAUDE_CONFIG_DIR")) return null;
  const dir = claudeDir || process.env.CLAUDE_CONFIG_DIR || path.join(homeDir(), ".claude");
  if (!dir || !fs.existsSync(dir)) return null;

  let proxyHost = "";
  let proxyModel = "";
  let hasSettings = false;
  try {
    const settingsPath = path.join(dir, "settings.json");
    if (fs.existsSync(settingsPath)) {
      hasSettings = true;
      const cfg = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
      const baseUrl = String(cfg?.env?.ANTHROPIC_BASE_URL || "").trim();
      proxyModel = String(cfg?.env?.ANTHROPIC_MODEL || "").trim();
      if (baseUrl && !/anthropic\.com/i.test(baseUrl)) {
        try { proxyHost = new URL(baseUrl).host; } catch { proxyHost = baseUrl; }
      }
    }
  } catch {}

  let turns5h = 0;
  let turns7d = 0;
  const windows = [];
  const cutoff5h = nowMs - 5 * 3600 * 1000;
  const cutoff7d = nowMs - 7 * 24 * 3600 * 1000;
  const projRoot = path.join(dir, "projects");
  const files = fs.existsSync(projRoot) ? collectNewestJsonlFiles(projRoot, { maxDepth: 3, limit: 8 }) : [];
  for (const f of files) {
    if (f.mtimeMs < cutoff7d && windows.length) continue;
    const lines = readTailLines(f.file, 131072);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i].trim();
      if (!line) continue;
      try {
        const obj = JSON.parse(line);
        const tsMs = Date.parse(obj?.timestamp || "") || 0;
        if (obj?.type === "assistant" && tsMs >= cutoff7d) {
          turns7d += 1;
          if (tsMs >= cutoff5h) turns5h += 1;
        }
        // Parse structured rate-limit snapshot if written by Claude Code telemetry/logs
        const rl = obj?.rate_limits || obj?.rate_limit_info || obj?.quota || null;
        if (!windows.length && rl && typeof rl === "object") {
          const w5 = rl.five_hour || rl.primary;
          const w7 = rl.seven_day || rl.secondary;
          for (const [wObj, lbl] of [[w5, "5h 窗口"], [w7, "周限额"]]) {
            if (!wObj || typeof wObj !== "object") continue;
            const rawPct = Number(wObj.utilization ?? wObj.used_percent ?? wObj.usedPercent);
            if (!Number.isFinite(rawPct)) continue;
            const pct = rawPct <= 1 && rawPct > 0 ? Math.round(rawPct * 1000) / 10 : rawPct;
            const resetAt = normalizeResetEpochToIso(wObj.resets_at ?? wObj.reset_at ?? wObj.resetAt);
            const resetMs = resetAt ? Date.parse(resetAt) : NaN;
            const expired = Number.isFinite(resetMs) && resetMs > 0 && resetMs <= nowMs;
            windows.push({ label: lbl, usedPercent: expired ? 0 : clampPct(pct), resetAt });
          }
        }
      } catch {}
    }
  }

  if (!hasSettings && !files.length) return null;

  const notes = [];
  if (proxyHost) {
    notes.push(`检测到 ~/.claude/settings.json 当前指向 ${proxyHost}${proxyModel ? `（${proxyModel}）` : ""}，非 Anthropic 官方订阅`);
  } else if (windows.length) {
    notes.push("已从 ~/.claude 本地记录读取实时限额");
  } else {
    notes.push("已检测到本机 ~/.claude 配置，请执行 claude login 以自动读取订阅额度");
  }
  if (turns7d > 0) {
    notes.push(`本地记录：近 5h ${turns5h} 轮 · 近 7天 ${turns7d} 轮`);
  }

  return {
    plan: proxyHost ? `代理 (${proxyHost})` : "",
    windows,
    turns5h,
    turns7d,
    note: notes.join("；"),
  };
}

// --- Window Pace & Local Quota History (Magpie-inspired) ---
export function inferWindowSpanMs(label, explicitSpanMs = 0) {
  if (Number(explicitSpanMs) > 0) return Number(explicitSpanMs);
  const s = String(label || "").trim().toLowerCase();
  const mHr = s.match(/(\d+)\s*(?:h|hr|hour|小时)/i);
  if (mHr) return Number(mHr[1]) * 3600 * 1000;
  const mDay = s.match(/(\d+)\s*(?:d|day|天)/i);
  if (mDay) return Number(mDay[1]) * 86400 * 1000;
  if (/周|week/i.test(s)) return 7 * 86400 * 1000;
  if (/月|month/i.test(s)) return 30 * 86400 * 1000;
  return 0;
}

export function enrichWindowPace(win, nowMs = Date.now()) {
  if (!win || typeof win !== "object") return win;
  const spanMs = inferWindowSpanMs(win.label, win.spanMs);
  const used = clampPct(win.usedPercent ?? win.usedPct);
  const rem = Math.max(0, Math.round((100 - used) * 10) / 10);
  const resetMs = win.resetAt ? Date.parse(win.resetAt) : NaN;
  const out = { ...win, usedPercent: used, ...(spanMs > 0 ? { spanMs } : {}) };
  if (spanMs > 0 && Number.isFinite(resetMs) && resetMs > nowMs) {
    const leftMs = resetMs - nowMs;
    if (leftMs <= spanMs) {
      const elapsedPct = Math.round(((spanMs - leftMs) / spanMs) * 1000) / 10;
      const expectedRem = Math.max(0, 100 - elapsedPct);
      out.elapsedPct = elapsedPct;
      // Magpie pace convention: positive = surplus (ahead of reset), negative = burning too fast
      out.pacePct = Math.round(rem - expectedRem);
    }
  }
  return out;
}

function loadQuotaHistoryMap() {
  try {
    const raw = JSON.parse(fs.readFileSync(quotaHistoryPath(), "utf8"));
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function saveQuotaHistoryMap(map) {
  try {
    fs.mkdirSync(dataDir(), { recursive: true });
    const tmp = quotaHistoryPath() + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(map));
    fs.renameSync(tmp, quotaHistoryPath());
  } catch {}
}

export function recordQuotaHistory(snapshot) {
  if (!snapshot || !snapshot.providerId || !snapshot.accountId) return;
  const hasWins = Array.isArray(snapshot.windows) && snapshot.windows.length > 0;
  const balNum = snapshot.balance && snapshot.balance.amount !== null && snapshot.balance.amount !== undefined
    ? Number(snapshot.balance.amount)
    : null;
  const hasBal = balNum !== null && Number.isFinite(balNum);
  const credNum = snapshot.credits && snapshot.credits.remaining !== null && snapshot.credits.remaining !== undefined
    ? Number(snapshot.credits.remaining)
    : null;
  const hasCred = credNum !== null && Number.isFinite(credNum);
  const ftRem = snapshot.freeTier && snapshot.freeTier.totalRemainingTokens !== null && snapshot.freeTier.totalRemainingTokens !== undefined
    ? Number(snapshot.freeTier.totalRemainingTokens)
    : null;
  const hasFreeTier = ftRem !== null && Number.isFinite(ftRem) && Number(snapshot.freeTier.totalModels || 0) > 0;
  if (!hasWins && !hasBal && !hasCred && !hasFreeTier) return;

  const key = `${snapshot.providerId}:${snapshot.accountId}`;
  const now = Date.now();
  const point = {
    ts: now,
    ...(hasBal ? { balance: balNum, currency: String(snapshot.balance.currency || "") } : {}),
    ...(hasCred ? { credits: credNum, creditsUnit: String(snapshot.credits.unit || "积分") } : {}),
    ...(hasFreeTier ? {
      freeTierRemaining: Math.max(0, Math.round(ftRem)),
      freeTierTotal: Math.max(0, Math.round(Number(snapshot.freeTier.totalGrantTokens || 0))),
      freeTierActiveModels: Math.max(0, Math.round(Number(snapshot.freeTier.activeModels || 0))),
    } : {}),
    ...(hasWins ? {
      windows: snapshot.windows.map((w) => ({
        label: String(w.label || ""),
        rem: Math.max(0, Math.round((100 - clampPct(w.usedPercent)) * 10) / 10),
        used: clampPct(w.usedPercent),
      })),
    } : {}),
  };

  const map = loadQuotaHistoryMap();
  const list = Array.isArray(map[key]) ? map[key] : [];
  const last = list[list.length - 1];
  const unchanged = last
    && (now - Number(last.ts || 0)) < 5 * 60 * 1000
    && last.balance === point.balance
    && last.credits === point.credits
    && last.freeTierRemaining === point.freeTierRemaining
    && JSON.stringify(last.windows || []) === JSON.stringify(point.windows || []);
  if (unchanged) return;

  const cutoff = now - 35 * 86400 * 1000;
  const next = list.filter((p) => Number(p?.ts || 0) >= cutoff);
  next.push(point);
  map[key] = next.slice(-300);
  saveQuotaHistoryMap(map);
}

export function getQuotaHistory(providerId, accountId, days = 30) {
  const key = `${providerId}:${accountId}`;
  const map = loadQuotaHistoryMap();
  const list = Array.isArray(map[key]) ? map[key] : [];
  if (!days || days <= 0) return list;
  const cutoff = Date.now() - Number(days) * 86400 * 1000;
  return list.filter((p) => Number(p?.ts || 0) >= cutoff);
}

export function readOpenCodeLocalKey({ accountId = "", homeOverride = "", envOverride = null } = {}) {
  const extractKey = (raw) => {
    if (!raw || typeof raw !== "object") return "";
    const go = raw["opencode-go"] && typeof raw["opencode-go"] === "object" ? raw["opencode-go"] : null;
    const oc = raw.opencode && typeof raw.opencode === "object" ? raw.opencode : null;
    const zen = raw.zen && typeof raw.zen === "object" ? raw.zen : null;
    return String(
      go?.key || go?.access || go?.token || go?.apiKey ||
      oc?.key || oc?.access || oc?.token || oc?.apiKey ||
      zen?.key || zen?.access || zen?.token ||
      raw?.apiKey || raw?.key || raw?.access || raw?.token || "",
    ).trim();
  };
  if (accountId) {
    const slot = cliAuthSlotPath("opencode", accountId);
    if (slot && fs.existsSync(slot)) {
      try {
        const k = extractKey(JSON.parse(fs.readFileSync(slot, "utf8")));
        if (k) return { key: k, path: slot };
      } catch {}
    }
  }
  const isHermetic = !homeOverride && Boolean(process.env.GC_PROVIDERS_DIR);
  if (isHermetic) return { key: "", path: "" };
  const env = envOverride || process.env;
  const home = homeOverride || homeDir({ env });
  const xdgData = String(env.XDG_DATA_HOME || path.join(home, ".local", "share"));
  const candidates = [
    path.join(xdgData, "opencode", "auth.json"),
    path.join(home, ".opencode", "auth.json"),
    path.join(home, ".config", "opencode", "auth.json"),
  ];
  for (const p of candidates) {
    try {
      if (!fs.existsSync(p)) continue;
      const cand = extractKey(JSON.parse(fs.readFileSync(p, "utf8")));
      if (cand) return { key: cand, path: p };
    } catch {}
  }
  return { key: "", path: "" };
}

export async function fetchOpenCodeGoQuota(key, fetchImpl = fetch, baseUrl = "https://opencode.ai/zen/go/v1") {
  const cleanBase = String(baseUrl || "https://opencode.ai/zen/go/v1").replace(/\/+$/, "");
  const urls = /\/inference$/i.test(cleanBase)
    ? [`${cleanBase}/usage`, `${cleanBase.replace(/\/inference$/i, "")}/usage`]
    : [`${cleanBase}/inference/usage`, `${cleanBase}/usage`];
  let res = null;
  for (let i = 0; i < urls.length; i += 1) {
    res = await fetchImpl(urls[i], {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok || (res.status !== 404 && res.status !== 405)) break;
  }
  if (!res || !res.ok) {
    const txt = res ? await res.text().catch(() => "") : "";
    return { ok: false, error: `HTTP ${res?.status || 0}${txt ? `: ${txt.slice(0, 80)}` : ""}`, windows: [] };
  }
  const data = await res.json();
  const usage = data?.usage || data || {};
  const specs = [
    ["rolling", "5 小时", 5 * 3600 * 1000],
    ["weekly", "7 天", 7 * 86400 * 1000],
    ["monthly", "本月", 30 * 86400 * 1000],
  ];
  const windows = [];
  for (const [k, label, spanMs] of specs) {
    const w = usage[k];
    if (!w || typeof w !== "object" || w.percent === undefined || w.percent === null) continue;
    const pct = clampPct(w.percent);
    const resetAt = pct > 0 && w.resetsAt ? normalizeResetEpochToIso(w.resetsAt) : "";
    windows.push(enrichWindowPace({
      label,
      spanMs,
      usedPercent: pct,
      resetAt,
      status: String(w.status || ""),
    }));
  }
  if (!windows.length) {
    return { ok: false, error: "接口未返回 5h / 7天 / 本月窗口数据", windows: [] };
  }
  return { ok: true, windows };
}

// --- Mainstream Domestic & International Plan Quota Parsers (GLM / Kimi Code / MiniMax / Claude / Codex / OpenRouter / SiliconFlow) ---
export function parseZhipuPlanQuota(data) {
  if (!data || typeof data !== "object") return null;
  if (data.success === false || !data.data || !Array.isArray(data.data.limits)) return null;
  const windows = [];
  for (const l of data.data.limits) {
    if (!l || typeof l !== "object") continue;
    let pct = Number(l.percentage);
    let estimated = false;
    if (!Number.isFinite(pct)) {
      const cur = Number(l.currentValue ?? l.used ?? NaN);
      const tot = Number(l.usage ?? l.total ?? NaN);
      if (Number.isFinite(cur) && Number.isFinite(tot) && tot > 0) {
        pct = (cur / tot) * 100;
        estimated = true;
      } else {
        continue;
      }
    }
    const resetAt = l.nextResetTime > 0 ? normalizeResetEpochToIso(l.nextResetTime) : "";
    let label = "周期限额";
    let spanMs = 0;
    const typeUpper = String(l.type || "").toUpperCase();
    if (typeUpper === "TIME_LIMIT") {
      label = "本月 MCP";
      spanMs = 30 * 86400 * 1000;
    } else if (Number(l.unit) === 3) {
      const n = Number(l.number) > 0 ? Number(l.number) : 5;
      label = `${n} 小时`;
      spanMs = n * 3600 * 1000;
    } else if (Number(l.unit) === 6 || (Number(l.unit) === 5 && Number(l.number) === 7) || /WEEK|7D|7_DAY/.test(typeUpper)) {
      label = "7 天";
      spanMs = 7 * 86400 * 1000;
    }
    const usedPercent = clampPct(pct);
    const remainingPercent = clampPct(100 - usedPercent);
    windows.push(enrichWindowPace({ label, spanMs, usedPercent, remainingPercent, resetAt, ...(estimated ? { estimated: true } : {}) }));
  }
  if (!windows.length) return null;
  return { plan: String(data.data.level || "Coding Plan"), windows };
}

export function parseKimiCodeQuota(data) {
  if (!data || typeof data !== "object") return null;
  const toNum = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const resetOf = (d) => {
    if (!d || typeof d !== "object") return "";
    for (const k of ["resetTime", "resetAt", "reset_at", "reset_time"]) {
      if (d[k]) {
        const iso = normalizeResetEpochToIso(d[k]);
        if (iso) return iso;
      }
    }
    return "";
  };
  const makeWin = (d, label, spanMs) => {
    if (!d || typeof d !== "object") return null;
    const limit = toNum(d.limit);
    if (!limit || limit <= 0) return null;
    let used = toNum(d.used);
    if (used === null) {
      const rem = toNum(d.remaining);
      if (rem === null) return null;
      used = limit - rem;
    }
    const pct = clampPct((used / limit) * 100);
    return enrichWindowPace({ label, spanMs, usedPercent: pct, resetAt: resetOf(d) });
  };
  // B4: Kimi Code /coding/v1/usages outputs 5h window only; monthly pool is explicitly unavailable
  const windows = [];
  if (Array.isArray(data.limits)) {
    for (const l of data.limits) {
      const d = l?.detail || l?.window;
      const dur = toNum(l?.window?.duration) || 0;
      const unit = String(l?.window?.timeUnit || "").toUpperCase();
      const is5h = (unit.includes("HOUR") && dur > 0 && dur <= 12) || (unit.includes("MINUTE") && dur >= 60 && dur <= 720);
      if (!is5h) continue;
      const spanMs = unit.includes("MINUTE") ? dur * 60 * 1000 : dur * 3600 * 1000;
      const label = unit.includes("MINUTE") && dur === 300 ? "5 小时" : `${unit.includes("MINUTE") ? Math.round(dur / 60) : dur} 小时`;
      const w = makeWin(d, label, spanMs);
      if (w) {
        windows.push(w);
        break;
      }
    }
  }
  const usages = data.usages && typeof data.usages === "object" ? data.usages : {};
  if (!windows.length) {
    const w5h = makeWin(usages.limit_5h || usages.five_hour || data.limit_5h, "5 小时", 5 * 3600 * 1000);
    if (w5h) windows.push(w5h);
  }
  return windows.length ? { plan: "Kimi Code", windows, monthlyUnavailable: true } : null;
}

export function parseMiniMaxPlanQuota(data) {
  if (!data || typeof data !== "object") return null;
  if (data.base_resp && Number(data.base_resp.status_code) !== 0) return null;
  const list = Array.isArray(data.model_remains) ? data.model_remains : [];
  const windows = [];
  for (const b of list) {
    if (!b || typeof b !== "object") continue;
    if (b.current_interval_remaining_percent !== undefined && b.current_interval_remaining_percent !== null) {
      const rem = clampPct(b.current_interval_remaining_percent);
      const resetAt = b.end_time > 0 ? normalizeResetEpochToIso(b.end_time) : "";
      if (!windows.some((w) => w.label === "5 小时")) {
        windows.push(enrichWindowPace({ label: "5 小时", spanMs: 5 * 3600 * 1000, usedPercent: clampPct(100 - rem), resetAt }));
      }
    }
    if (b.current_weekly_remaining_percent !== undefined && b.current_weekly_remaining_percent !== null) {
      const rem = clampPct(b.current_weekly_remaining_percent);
      const resetAt = b.weekly_end_time > 0 ? normalizeResetEpochToIso(b.weekly_end_time) : "";
      if (!windows.some((w) => w.label === "7 天")) {
        windows.push(enrichWindowPace({ label: "7 天", spanMs: 7 * 86400 * 1000, usedPercent: clampPct(100 - rem), resetAt }));
      }
    }
  }
  return windows.length ? { plan: "Token Plan", windows } : null;
}

function readCodexAccessAuth({ codexDir = "", accountId = "" } = {}) {
  const parseAuthFile = (authPath) => {
    try {
      if (!authPath || !fs.existsSync(authPath)) return null;
      const raw = JSON.parse(fs.readFileSync(authPath, "utf8"));
      const token = String(raw?.tokens?.access_token || "").trim();
      if (!token) return null;
      const chatgptAccountId = String(raw?.tokens?.account_id || raw?.account_id || "").trim();
      return { token, chatgptAccountId };
    } catch {
      return null;
    }
  };
  if (accountId) {
    const slotAuth = parseAuthFile(cliAuthSlotPath("openai", accountId));
    if (slotAuth) return slotAuth;
  }
  if (!codexDir && !shouldRunDefaultLocalCliProbe("CODEX_HOME")) return null;
  const dir = codexDir || process.env.CODEX_HOME || path.join(homeDir(), ".codex");
  return parseAuthFile(path.join(dir, "auth.json"));
}

async function fetchCodexWhamQuota(fetchImpl = fetch, { codexDir = "", accountId = "" } = {}) {
  const auth = readCodexAccessAuth({ codexDir, accountId });
  if (!auth?.token) return null;
  try {
    const headers = {
      Authorization: `Bearer ${auth.token}`,
      Accept: "application/json",
      ...(auth.chatgptAccountId ? { "ChatGPT-Account-Id": auth.chatgptAccountId } : {}),
    };
    const res = await fetchImpl("https://chatgpt.com/backend-api/wham/usage", {
      headers,
      signal: AbortSignal.timeout(6000),
    });
    if (res.status === 401 || res.status === 403) {
      return { authExpired: true, httpStatus: res.status };
    }
    if (!res.ok) return null;
    const data = await res.json();
    const rl = data?.rate_limit || data?.rate_limits || data;
    const windows = [];
    const pushW = (obj, label, fallbackSpan) => {
      if (!obj || typeof obj !== "object") return;
      const pct = Number(obj.used_percent ?? obj.usedPercent);
      if (!Number.isFinite(pct)) return;
      const resetAt = normalizeResetEpochToIso(obj.reset_at ?? obj.resets_at ?? obj.resetAt);
      const spanMs = Number(obj.limit_window_seconds) > 0 ? Number(obj.limit_window_seconds) * 1000 : fallbackSpan;
      windows.push(enrichWindowPace({ label, spanMs, usedPercent: clampPct(pct), resetAt }));
    };
    pushW(rl?.primary_window || rl?.primary, "5 小时", 5 * 3600 * 1000);
    pushW(rl?.secondary_window || rl?.secondary, "7 天", 7 * 86400 * 1000);
    if (!windows.length) return null;
    const plan = data?.plan_type ? `Codex ${data.plan_type}` : "Codex";
    return { plan, windows, note: "ChatGPT / Codex 官方实时接口" };
  } catch {
    return null;
  }
}

export function listClaudeConfigDirs({ homeOverride = "", envOverride = null } = {}) {
  const env = envOverride || process.env;
  const h = homeOverride || homeDir({ env });
  const dirs = [];
  const pushDir = (d) => {
    const clean = String(d || "").trim();
    if (clean && !dirs.includes(clean)) dirs.push(clean);
  };
  if (env.CLAUDE_CONFIG_DIR) pushDir(env.CLAUDE_CONFIG_DIR);
  pushDir(path.join(h, ".claude"));
  pushDir(path.join(h, ".config", "claude"));
  try {
    for (const ent of fs.readdirSync(h, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      if (/^\.claude[-_.].+/.test(ent.name)) pushDir(path.join(h, ent.name));
    }
  } catch {}
  return dirs;
}

export function readClaudeOAuthToken({ claudeDir = "", accountId = "", homeOverride = "", envOverride = null, keychainReader = null } = {}) {
  const parseCredFile = (credPath) => {
    try {
      if (!credPath || !fs.existsSync(credPath)) return "";
      const raw = JSON.parse(fs.readFileSync(credPath, "utf8"));
      return String(raw?.claudeAiOauth?.accessToken || raw?.oauth?.accessToken || "").trim();
    } catch {
      return "";
    }
  };
  if (accountId) {
    const slotTok = parseCredFile(cliAuthSlotPath("anthropic", accountId));
    if (slotTok) return slotTok;
  }
  if (!claudeDir && !homeOverride && !keychainReader && !shouldRunDefaultLocalCliProbe("CLAUDE_CONFIG_DIR")) return "";
  const dirs = claudeDir ? [claudeDir] : listClaudeConfigDirs({ homeOverride, envOverride });
  for (const dir of dirs) {
    const fileTok = parseCredFile(path.join(dir, ".credentials.json"));
    if (fileTok) return fileTok;
  }
  if (typeof keychainReader === "function") {
    try {
      const raw = String(keychainReader() || "").trim();
      if (!raw) return "";
      const parsed = JSON.parse(raw);
      return String(parsed?.claudeAiOauth?.accessToken || parsed?.oauth?.accessToken || "").trim();
    } catch {
      return "";
    }
  }
  if (process.platform === "darwin" && !process.env.GC_PROVIDERS_DIR) {
    try {
      const raw = execFileSync("/usr/bin/security", ["find-generic-password", "-s", "Claude Code-credentials", "-w"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 1500,
      }).trim();
      const parsed = JSON.parse(raw);
      return String(parsed?.claudeAiOauth?.accessToken || parsed?.oauth?.accessToken || "").trim();
    } catch {}
  }
  return "";
}

async function fetchClaudeOAuthQuota(fetchImpl = fetch, { claudeDir = "", accountId = "", tokenOverride = "" } = {}) {
  const token = String(tokenOverride || "").trim() || readClaudeOAuthToken({ claudeDir, accountId });
  if (!token) return null;
  try {
    const res = await fetchImpl("https://api.anthropic.com/api/oauth/usage", {
      headers: {
        Authorization: `Bearer ${token}`,
        "anthropic-beta": "oauth-2025-04-20",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(6000),
    });
    if (res.status === 401 || res.status === 403) {
      return { authExpired: true, httpStatus: res.status };
    }
    if (!res.ok) return null;
    const data = await res.json();
    const windows = [];
    for (const [k, label, spanMs] of [
      ["five_hour", "5 小时", 5 * 3600 * 1000],
      ["seven_day", "7 天", 7 * 86400 * 1000],
    ]) {
      const w = data?.[k];
      if (!w || typeof w !== "object") continue;
      const rawPct = Number(w.utilization ?? w.used_percent);
      if (!Number.isFinite(rawPct)) continue;
      const pct = rawPct <= 1 && rawPct > 0 ? Math.round(rawPct * 1000) / 10 : rawPct;
      const resetAt = normalizeResetEpochToIso(w.resets_at ?? w.reset_at);
      windows.push(enrichWindowPace({ label, spanMs, usedPercent: clampPct(pct), resetAt }));
    }
    return windows.length ? { windows, note: "Claude 官方 OAuth 实时接口" } : null;
  } catch {
    return null;
  }
}

export function readKimiCodeLocalToken({ homeOverride = "", envOverride = null } = {}) {
  const isHermetic = !homeOverride && Boolean(process.env.GC_PROVIDERS_DIR);
  if (isHermetic) return { token: "", path: "" };
  const env = envOverride || process.env;
  const home = homeOverride || homeDir({ env });
  const jsonCandidates = [
    path.join(home, ".kimi", "credentials.json"),
    path.join(home, ".config", "kimi", "credentials.json"),
    path.join(home, ".config", "kimi", "config.json"),
  ];
  for (const p of jsonCandidates) {
    try {
      if (!fs.existsSync(p)) continue;
      const raw = JSON.parse(fs.readFileSync(p, "utf8"));
      const tok = String(raw?.access_token || raw?.oauth?.access_token || raw?.token || raw?.api_key || raw?.apiKey || "").trim();
      if (tok) return { token: tok, path: p };
    } catch {}
  }
  const tomlPath = path.join(home, ".kimi", "config.toml");
  try {
    if (fs.existsSync(tomlPath)) {
      const txt = fs.readFileSync(tomlPath, "utf8");
      const m = txt.match(/^\s*api_key\s*=\s*["']([^"'\n]{8,})["']/m);
      if (m && m[1]) return { token: m[1].trim(), path: tomlPath };
    }
  } catch {}
  return { token: "", path: "" };
}

export function parseGitHubCopilotQuota(data) {
  if (!data || typeof data !== "object") return null;
  const plan = String(data.copilot_plan || data.access_type_sku || "Copilot").trim();
  const snaps = data.quota_snapshots && typeof data.quota_snapshots === "object" ? data.quota_snapshots : null;
  const resetAt = normalizeResetEpochToIso(data.quota_reset_date_utc || data.quota_reset_date || "");
  const windows = [];
  let credits = null;
  const prem = snaps?.premium_interactions || snaps?.chat || null;
  if (prem && typeof prem === "object") {
    const pctRem = Number(prem.percent_remaining);
    const rem = Number(prem.remaining);
    const ent = Number(prem.entitlement);
    let usedPct = null;
    if (Number.isFinite(pctRem)) {
      usedPct = clampPct(100 - pctRem);
    } else if (Number.isFinite(rem) && Number.isFinite(ent) && ent > 0) {
      usedPct = clampPct(((ent - rem) / ent) * 100);
    }
    if (usedPct !== null) {
      windows.push(enrichWindowPace({
        label: "本月高级请求",
        spanMs: 30 * 86400 * 1000,
        usedPercent: usedPct,
        resetAt,
        ...(Number.isFinite(rem) ? { remaining: rem } : {}),
        ...(Number.isFinite(ent) && ent > 0 ? { total: ent } : {}),
      }));
    }
    if (Number.isFinite(rem) && Number.isFinite(ent) && ent > 0) {
      credits = { remaining: rem, total: ent, unit: "次" };
    }
  }
  if (!windows.length && !credits) return null;
  return { plan, windows, ...(credits ? { credits } : {}) };
}

export function readGitHubCopilotLocalToken({ homeOverride = "", envOverride = null, ghExec = null } = {}) {
  const isHermetic = !homeOverride && !ghExec && Boolean(process.env.GC_PROVIDERS_DIR);
  if (isHermetic) return "";
  const env = envOverride || process.env;
  const home = homeOverride || homeDir({ env });
  const paths = [
    path.join(home, ".config", "github-copilot", "apps.json"),
    path.join(home, ".config", "github-copilot", "hosts.json"),
  ];
  for (const p of paths) {
    try {
      if (!fs.existsSync(p)) continue;
      const raw = JSON.parse(fs.readFileSync(p, "utf8"));
      if (!raw || typeof raw !== "object") continue;
      for (const v of Object.values(raw)) {
        const tok = String(v?.oauth_token || v?.token || "").trim();
        if (tok) return tok;
      }
    } catch {}
  }
  if (typeof ghExec === "function") {
    try {
      const tok = String(ghExec() || "").trim();
      if (tok) return tok;
    } catch {}
    return "";
  }
  if (!process.env.GC_PROVIDERS_DIR) {
    try {
      const ghBin = findCliBinaryInPath("gh", { env, home });
      if (ghBin) {
        const tok = execFileSync(ghBin, ["auth", "token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 1500 }).trim();
        if (tok) return tok;
      }
    } catch {}
  }
  return "";
}

async function fetchGitHubCopilotQuota(account, fetchImpl = fetch) {
  const token = getAccountSecret(account?.authRef) || readGitHubCopilotLocalToken();
  if (!token) {
    return {
      ok: false,
      status: "not_logged_in",
      note: "未检测到 GitHub Copilot 本机登录态；请先在编辑器 / CLI 登录 GitHub Copilot，或在编辑弹窗填入 Token。",
    };
  }
  try {
    const res = await fetchImpl("https://api.github.com/copilot_internal/user", {
      headers: {
        Authorization: `token ${token}`,
        Accept: "application/json",
        "Editor-Version": "vscode/1.99.0",
      },
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: `HTTP ${res.status}`, note: "GitHub Copilot 登录态已过期，请重新登录后刷新。" };
    }
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}`, note: `GitHub Copilot 查询失败 HTTP ${res.status}` };
    const data = await res.json();
    const parsed = parseGitHubCopilotQuota(data);
    if (!parsed) return { ok: false, error: "接口未返回高级请求额度字段", note: "GitHub Copilot 接口未返回额度字段" };
    return { ok: true, ...parsed, note: "GitHub Copilot AI Credits 月池（1 credit=$0.01，非官方通道）" };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 80) };
  }
}

export function parseCursorUsageQuota(data) {
  if (!data || typeof data !== "object") return null;
  const windows = [];
  const resetAt = normalizeResetEpochToIso(data.billingCycleEnd || data.resetAt || data.resetsAt || data.startOfMonth || "");
  const weekly = data.weeklyUsage || data.weekly || null;
  if (weekly && typeof weekly === "object") {
    const pctRaw = Number(weekly.usedPercent ?? weekly.percentUsed ?? weekly.utilization);
    if (Number.isFinite(pctRaw)) {
      const pct = pctRaw <= 1 && pctRaw > 0 ? pctRaw * 100 : pctRaw;
      windows.push(enrichWindowPace({
        label: "周用量池",
        spanMs: 7 * 86400 * 1000,
        usedPercent: clampPct(pct),
        resetAt: normalizeResetEpochToIso(weekly.resetAt || weekly.resetsAt || resetAt),
      }));
    }
  }
  const indPlan = data.individualUsage?.plan || null;
  if (!windows.length && indPlan && typeof indPlan === "object") {
    const pctRaw = Number(indPlan.usedPercent ?? indPlan.percentUsed);
    if (Number.isFinite(pctRaw)) {
      windows.push(enrichWindowPace({
        label: "周用量池",
        spanMs: 7 * 86400 * 1000,
        usedPercent: clampPct(pctRaw),
        resetAt,
      }));
    } else if (Number.isFinite(Number(indPlan.limit)) && Number(indPlan.limit) > 0) {
      const used = Number(indPlan.used || 0);
      const limit = Number(indPlan.limit);
      windows.push(enrichWindowPace({
        label: "本月套餐",
        spanMs: 30 * 86400 * 1000,
        usedPercent: clampPct((used / limit) * 100),
        resetAt,
      }));
    }
  }
  const gpt4 = data["gpt-4"] || data.gpt4 || null;
  if (!windows.length && gpt4 && Number.isFinite(Number(gpt4.maxRequestUsage)) && Number(gpt4.maxRequestUsage) > 0) {
    const used = Number(gpt4.numRequests || 0);
    const max = Number(gpt4.maxRequestUsage);
    windows.push(enrichWindowPace({
      label: "本月快速请求",
      spanMs: 30 * 86400 * 1000,
      usedPercent: clampPct((used / max) * 100),
      resetAt,
    }));
  }
  if (!windows.length) return null;
  return { plan: String(data.membershipType || data.plan || "Cursor").trim(), windows };
}

function readSqliteItemTableValue(dbPath, keys) {
  if (!dbPath || !fs.existsSync(dbPath)) return "";
  let db = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const stmt = db.prepare("SELECT value FROM ItemTable WHERE key = ? LIMIT 1");
    for (const k of keys) {
      const row = stmt.get(k);
      if (row && row.value !== undefined && row.value !== null) {
        const s = String(row.value).trim();
        if (s) return s;
      }
    }
  } catch {
    return "";
  } finally {
    try { db?.close(); } catch {}
  }
  return "";
}

export function readCursorLocalToken({ homeOverride = "", envOverride = null, stateDbPath = "" } = {}) {
  const isHermetic = !homeOverride && !stateDbPath && Boolean(process.env.GC_PROVIDERS_DIR);
  if (isHermetic) return "";
  const env = envOverride || process.env;
  const home = homeOverride || homeDir({ env });
  const paths = [
    path.join(home, ".cursor", "auth.json"),
    path.join(home, ".cursor", "cli-config.json"),
  ];
  for (const p of paths) {
    try {
      if (!fs.existsSync(p)) continue;
      const raw = JSON.parse(fs.readFileSync(p, "utf8"));
      const tok = String(raw?.accessToken || raw?.token || raw?.auth?.token || raw?.apiKey || "").trim();
      if (tok) return tok;
    } catch {}
  }
  const dbCandidates = stateDbPath
    ? [stateDbPath]
    : [
        path.join(home, "Library", "Application Support", "Cursor", "User", "globalStorage", "state.vscdb"),
        path.join(home, ".config", "Cursor", "User", "globalStorage", "state.vscdb"),
        path.join(String(env.APPDATA || path.join(home, "AppData", "Roaming")), "Cursor", "User", "globalStorage", "state.vscdb"),
      ];
  for (const dbp of dbCandidates) {
    const rawVal = readSqliteItemTableValue(dbp, ["cursorAuth/accessToken", "cursorAuth/cachedSignUpType"]);
    if (rawVal && rawVal.length >= 16) return rawVal;
  }
  return "";
}

async function fetchCursorQuota(account, fetchImpl = fetch) {
  const token = getAccountSecret(account?.authRef) || readCursorLocalToken();
  if (!token) {
    return {
      ok: false,
      status: "not_logged_in",
      note: "未检测到 Cursor 本机登录凭证；请在 Cursor 登录或在编辑弹窗粘贴 Token 后刷新。",
    };
  }
  try {
    let res = await fetchImpl("https://www.cursor.com/api/usage-summary", {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    if (!res || (!res.ok && res.status !== 401 && res.status !== 403)) {
      res = await fetchImpl("https://api2.cursor.sh/auth/usage", {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      });
    }
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: `HTTP ${res.status}`, note: "Cursor 登录态已过期，请重新登录后刷新。" };
    }
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}`, note: `Cursor 查询失败 HTTP ${res.status}` };
    const data = await res.json();
    const parsed = parseCursorUsageQuota(data);
    if (!parsed) return { ok: false, error: "接口未返回可用额度字段", note: "Cursor 接口未返回额度字段" };
    return { ok: true, ...parsed, note: "Cursor 实时用量接口" };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 80) };
  }
}

export function readCommandCodeLocalToken({ homeOverride = "", envOverride = null } = {}) {
  const isHermetic = !homeOverride && Boolean(process.env.GC_PROVIDERS_DIR);
  if (isHermetic) return "";
  const env = envOverride || process.env;
  const home = homeOverride || homeDir({ env });
  const paths = [
    path.join(home, ".commandcode", "auth.json"),
    path.join(home, ".commandcode", "config.json"),
    path.join(home, ".config", "command-code", "auth.json"),
  ];
  for (const p of paths) {
    try {
      if (!fs.existsSync(p)) continue;
      const raw = JSON.parse(fs.readFileSync(p, "utf8"));
      const tok = String(raw?.access_token || raw?.accessToken || raw?.token || raw?.apiKey || "").trim();
      if (tok) return tok;
    } catch {}
  }
  return "";
}

export function parseCommandCodeQuota(data) {
  if (!data || typeof data !== "object") return null;
  const root = (data.data && typeof data.data === "object") ? data.data : data;
  const windows = [];
  let credits = null;
  const rem = Number(root.credits_remaining ?? root.remaining_credits ?? root.remaining ?? root.credits?.remaining ?? NaN);
  const tot = Number(root.credits_total ?? root.total_credits ?? root.total ?? root.credits?.total ?? NaN);
  const resetAt = normalizeResetEpochToIso(root.reset_at ?? root.resetAt ?? root.billing_cycle_end ?? root.credits?.resetAt ?? "");
  if (Number.isFinite(rem)) {
    const totalVal = Number.isFinite(tot) && tot > 0 ? tot : null;
    credits = { remaining: rem, total: totalVal, unit: "积分" };
    if (totalVal) {
      windows.push(enrichWindowPace({
        label: "积分月池",
        spanMs: 30 * 86400 * 1000,
        usedPercent: clampPct(((totalVal - rem) / totalVal) * 100),
        remaining: rem,
        total: totalVal,
        resetAt,
      }));
    }
  }
  const winMap = root.windows && typeof root.windows === "object" ? root.windows : root;
  for (const [k, label, spanMs] of [
    ["five_hour", "5 小时", 5 * 3600 * 1000],
    ["window_5h", "5 小时", 5 * 3600 * 1000],
    ["weekly", "7 天", 7 * 86400 * 1000],
    ["seven_day", "7 天", 7 * 86400 * 1000],
  ]) {
    const w = winMap[k];
    if (!w || typeof w !== "object") continue;
    if (windows.some((x) => x.label === label)) continue;
    const pct = Number(w.usedPercent ?? w.used_percent ?? w.percent);
    if (!Number.isFinite(pct)) continue;
    windows.push(enrichWindowPace({
      label,
      spanMs,
      usedPercent: clampPct(pct <= 1 && pct > 0 ? pct * 100 : pct),
      resetAt: normalizeResetEpochToIso(w.resetAt ?? w.reset_at ?? ""),
    }));
  }
  if (!windows.length && !credits) return null;
  return { plan: String(root.plan || root.tier || "Command Code").trim(), windows, ...(credits ? { credits } : {}) };
}

async function fetchCommandCodeQuota(provider, account, fetchImpl = fetch) {
  const token = getAccountSecret(account?.authRef) || readCommandCodeLocalToken();
  if (!token) {
    return { ok: false, status: "not_logged_in", note: "未检测到 Command Code 本机登录态，请在终端登录后刷新。" };
  }
  const base = String(provider?.baseUrl || "https://api.commandcode.ai").replace(/\/+$/, "");
  try {
    const res = await fetchImpl(`${base}/v1/billing/credits`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: `HTTP ${res.status}`, note: "Command Code 登录态已过期，请重新登录后刷新。" };
    }
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}`, note: `Command Code 查询失败 HTTP ${res.status}` };
    const data = await res.json();
    const parsed = parseCommandCodeQuota(data);
    if (!parsed) return { ok: false, error: "接口未返回积分或窗口字段" };
    return { ok: true, ...parsed, note: "Command Code 计费接口" };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 80) };
  }
}

export function readWindsurfCachedPlanInfo({ homeOverride = "", envOverride = null, stateDbPath = "" } = {}) {
  const isHermetic = !homeOverride && !stateDbPath && Boolean(process.env.GC_PROVIDERS_DIR);
  if (isHermetic) return null;
  const env = envOverride || process.env;
  const home = homeOverride || homeDir({ env });
  const parsePlanObj = (raw, updatedAtIso) => {
    if (!raw || typeof raw !== "object") return null;
    const info = raw.cachedPlanInfo || raw.planInfo || raw;
    const windows = [];
    const pushWin = (obj, label, spanMs) => {
      if (!obj || typeof obj !== "object") return;
      let pct = Number(obj.usedPercent ?? obj.used_percent ?? obj.percent ?? NaN);
      const used = Number(obj.used ?? obj.usedCredits ?? NaN);
      const total = Number(obj.total ?? obj.limit ?? obj.maxCredits ?? NaN);
      if (!Number.isFinite(pct) && Number.isFinite(used) && Number.isFinite(total) && total > 0) {
        pct = (used / total) * 100;
      }
      if (!Number.isFinite(pct)) return;
      windows.push(enrichWindowPace({
        label,
        spanMs,
        usedPercent: clampPct(pct),
        resetAt: normalizeResetEpochToIso(obj.resetAt ?? obj.reset_at ?? ""),
      }));
    };
    pushWin(info.daily || info.dailyUsage || info.dailyPromptCredits, "日限额", 86400 * 1000);
    pushWin(info.weekly || info.weeklyUsage || info.weeklyPromptCredits, "7 天", 7 * 86400 * 1000);
    if (!windows.length) return null;
    return {
      plan: String(info.planName || info.tier || "Windsurf").trim(),
      windows,
      updatedAt: updatedAtIso || new Date().toISOString(),
    };
  };
  const jsonPaths = [
    path.join(home, ".codeium", "windsurf", "cached_plan_info.json"),
    path.join(home, ".codeium", "windsurf", "plan_info.json"),
  ];
  for (const p of jsonPaths) {
    try {
      if (!fs.existsSync(p)) continue;
      const stat = fs.statSync(p);
      const parsed = parsePlanObj(JSON.parse(fs.readFileSync(p, "utf8")), stat.mtime.toISOString());
      if (parsed) return parsed;
    } catch {}
  }
  const dbCandidates = stateDbPath
    ? [stateDbPath]
    : [
        path.join(home, "Library", "Application Support", "Windsurf", "User", "globalStorage", "state.vscdb"),
        path.join(home, ".config", "Windsurf", "User", "globalStorage", "state.vscdb"),
      ];
  for (const dbp of dbCandidates) {
    try {
      const val = readSqliteItemTableValue(dbp, ["windsurf.cachedPlanInfo", "cachedPlanInfo"]);
      if (!val) continue;
      const stat = fs.statSync(dbp);
      const parsed = parsePlanObj(JSON.parse(val), stat.mtime.toISOString());
      if (parsed) return parsed;
    } catch {}
  }
  return null;
}

export function parseAgyUsageOutput(stdout) {
  const txt = String(stdout || "").trim();
  if (!txt) return null;
  try {
    const j = JSON.parse(txt);
    const root = (j.data && typeof j.data === "object") ? j.data : j;
    const windows = [];
    const list = Array.isArray(root.windows) ? root.windows : [];
    for (const w of list) {
      if (!w || typeof w !== "object") continue;
      const pct = Number(w.usedPercent ?? w.used_percent ?? w.percent ?? NaN);
      if (!Number.isFinite(pct)) continue;
      windows.push(enrichWindowPace({
        label: String(w.label || w.name || "周期限额"),
        spanMs: Number(w.spanMs || 0),
        usedPercent: clampPct(pct),
        resetAt: normalizeResetEpochToIso(w.resetAt ?? w.reset_at ?? ""),
      }));
    }
    if (!windows.length) {
      for (const [k, label, spanMs] of [["five_hour", "5 小时", 5 * 3600 * 1000], ["weekly", "7 天", 7 * 86400 * 1000]]) {
        const w = root[k];
        if (!w || typeof w !== "object") continue;
        const pct = Number(w.usedPercent ?? w.used_percent ?? w.percent ?? NaN);
        if (!Number.isFinite(pct)) continue;
        windows.push(enrichWindowPace({ label, spanMs, usedPercent: clampPct(pct), resetAt: normalizeResetEpochToIso(w.resetAt ?? w.reset_at ?? "") }));
      }
    }
    return windows.length ? { plan: String(root.plan || "Antigravity").trim(), windows } : null;
  } catch {
    return null;
  }
}

export function parseMuseUsageOutput(stdout) {
  const txt = String(stdout || "").trim();
  if (!txt) return null;
  try {
    const j = JSON.parse(txt);
    const root = (j.data && typeof j.data === "object") ? j.data : j;
    const windows = [];
    if (Array.isArray(root.windows)) {
      for (const w of root.windows) {
        const pct = Number(w?.usedPercent ?? w?.used_percent ?? w?.percent ?? NaN);
        if (!Number.isFinite(pct)) continue;
        windows.push(enrichWindowPace({
          label: String(w.label || "周期限额"),
          spanMs: Number(w.spanMs || 0),
          usedPercent: clampPct(pct),
          resetAt: normalizeResetEpochToIso(w.resetAt ?? w.reset_at ?? ""),
        }));
      }
    }
    if (!windows.length && Number.isFinite(Number(root.usedPercent ?? root.used_percent))) {
      windows.push(enrichWindowPace({
        label: "周期限额",
        spanMs: 7 * 86400 * 1000,
        usedPercent: clampPct(Number(root.usedPercent ?? root.used_percent)),
        resetAt: normalizeResetEpochToIso(root.resetAt ?? root.reset_at ?? ""),
      }));
    }
    return windows.length ? { plan: String(root.plan || "Muse Code").trim(), windows } : null;
  } catch {}
  const m = txt.match(/(\d+(?:\.\d+)?)\s*%/);
  if (m) {
    return {
      plan: "Muse Code",
      windows: [enrichWindowPace({ label: "周期限额", spanMs: 7 * 86400 * 1000, usedPercent: clampPct(Number(m[1])) })],
    };
  }
  return null;
}

export function parseQoderUsageInfo(data) {
  if (!data || typeof data !== "object") return null;
  const root = (data.data && typeof data.data === "object") ? data.data : data;
  const rem = Number(root.remainingCredits ?? root.remaining ?? root.credits?.remaining ?? NaN);
  const tot = Number(root.totalCredits ?? root.total ?? root.credits?.total ?? NaN);
  const resetAt = normalizeResetEpochToIso(root.resetAt ?? root.reset_at ?? root.cycleEnd ?? "");
  const packages = [];
  if (Array.isArray(root.packages)) {
    for (const pk of root.packages) {
      if (!pk || typeof pk !== "object") continue;
      const pkRem = Number(pk.remaining ?? pk.remain ?? NaN);
      if (!Number.isFinite(pkRem)) continue;
      packages.push({
        name: String(pk.name || pk.type || "积分包").trim(),
        remaining: pkRem,
        total: Number.isFinite(Number(pk.total)) ? Number(pk.total) : null,
        expiresAt: normalizeResetEpochToIso(pk.expiresAt ?? pk.expireTime ?? "") || null,
      });
    }
  }
  if (!Number.isFinite(rem) && !packages.length) return null;
  const effRem = Number.isFinite(rem) ? rem : packages.reduce((s, p) => s + p.remaining, 0);
  const effTot = Number.isFinite(tot) && tot > 0 ? tot : null;
  const windows = effTot
    ? [enrichWindowPace({ label: "积分月池", spanMs: 30 * 86400 * 1000, usedPercent: clampPct(((effTot - effRem) / effTot) * 100), remaining: effRem, total: effTot, resetAt })]
    : [];
  return {
    plan: String(root.plan || root.tier || "Qoder").trim(),
    region: String(root.region || "").toLowerCase().includes("intl") ? "intl" : "cn",
    credits: { remaining: effRem, total: effTot, unit: "积分" },
    packages: packages.length ? packages : null,
    windows,
  };
}

export function parseAmpUsageOutput(stdout) {
  const txt = String(stdout || "").trim();
  if (!txt) return null;
  try {
    const j = JSON.parse(txt);
    const root = (j.data && typeof j.data === "object") ? j.data : j;
    const rem = Number(root.remaining ?? root.creditsRemaining ?? root.credits?.remaining ?? NaN);
    const tot = Number(root.total ?? root.creditsTotal ?? root.credits?.total ?? NaN);
    if (Number.isFinite(rem)) {
      const effTot = Number.isFinite(tot) && tot > 0 ? tot : null;
      return {
        plan: String(root.plan || "Amp").trim(),
        credits: { remaining: rem, total: effTot, unit: "积分" },
        windows: effTot
          ? [enrichWindowPace({ label: "Credits", spanMs: 30 * 86400 * 1000, usedPercent: clampPct(((effTot - rem) / effTot) * 100), remaining: rem, total: effTot })]
          : [],
      };
    }
  } catch {}
  const m = txt.match(/(\d+(?:\.\d+)?)\s*(?:\/|of)\s*(\d+(?:\.\d+)?)\s*(?:credits|积分)?/i);
  if (m) {
    const rem = Number(m[1]);
    const tot = Number(m[2]);
    if (Number.isFinite(rem) && Number.isFinite(tot) && tot > 0) {
      return {
        plan: "Amp",
        credits: { remaining: rem, total: tot, unit: "积分" },
        windows: [enrichWindowPace({ label: "Credits", spanMs: 30 * 86400 * 1000, usedPercent: clampPct(((tot - rem) / tot) * 100), remaining: rem, total: tot })],
      };
    }
  }
  return null;
}

export function parseFactoryDroidQuota(data) {
  if (!data || typeof data !== "object") return null;
  const root = (data.data && typeof data.data === "object") ? data.data : data;
  const list = Array.isArray(root.limits) ? root.limits : (Array.isArray(root.windows) ? root.windows : []);
  const windows = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    let pct = Number(item.usedPercent ?? item.used_percent ?? item.percent ?? NaN);
    if (!Number.isFinite(pct)) {
      const used = Number(item.used ?? NaN);
      const limit = Number(item.limit ?? item.total ?? NaN);
      if (Number.isFinite(used) && Number.isFinite(limit) && limit > 0) pct = (used / limit) * 100;
    }
    if (!Number.isFinite(pct)) continue;
    windows.push(enrichWindowPace({
      label: String(item.label || item.window || "滚动窗口"),
      spanMs: Number(item.windowSeconds ? Number(item.windowSeconds) * 1000 : 0),
      usedPercent: clampPct(pct),
      resetAt: normalizeResetEpochToIso(item.resetAt ?? item.reset_at ?? ""),
    }));
  }
  return windows.length ? { plan: String(root.plan || "Factory Droid").trim(), windows } : null;
}

export function parseOllamaCloudQuota(balanceData, usageData = null) {
  const bal = (balanceData && typeof balanceData === "object") ? (balanceData.data || balanceData) : null;
  const usg = (usageData && typeof usageData === "object") ? (usageData.data || usageData) : null;
  let balance = null;
  if (bal) {
    const amt = Number(bal.balance ?? bal.available_balance ?? bal.remaining ?? NaN);
    if (Number.isFinite(amt)) balance = { amount: amt.toFixed(2), currency: String(bal.currency || "USD") };
  }
  const windows = [];
  if (usg) {
    const list = Array.isArray(usg.windows) ? usg.windows : [];
    for (const w of list) {
      const pct = Number(w?.usedPercent ?? w?.used_percent ?? w?.percent ?? NaN);
      if (!Number.isFinite(pct)) continue;
      windows.push(enrichWindowPace({
        label: String(w.label || "周期用量"),
        spanMs: Number(w.spanMs || 0),
        usedPercent: clampPct(pct),
        resetAt: normalizeResetEpochToIso(w.resetAt ?? w.reset_at ?? ""),
      }));
    }
  }
  if (!balance && !windows.length) return null;
  return { plan: "Ollama Cloud", ...(balance ? { balance } : {}), windows };
}

async function runAllowlistedCliQuota({ bin, argsList, parser, execOverride = null, notInstalledNote, notLoggedInNote, formatChangedNote }) {
  if (!bin) {
    return { ok: false, status: "not_installed", errorCode: "not_installed", note: notInstalledNote };
  }
  const runner = typeof execOverride === "function"
    ? execOverride
    : async (args) => execFileAsync(bin, args, { timeout: 6000, maxBuffer: 512 * 1024 });
  let sawOutput = false;
  for (const args of argsList) {
    try {
      const { stdout } = await runner(args);
      const out = String(stdout || "").trim();
      if (out) sawOutput = true;
      const parsed = parser(out);
      if (parsed) return { ok: true, parsed };
    } catch (err) {
      const msg = String(err?.stderr || err?.message || "");
      if (err?.code === "ENOENT") {
        return { ok: false, status: "not_installed", errorCode: "not_installed", note: notInstalledNote };
      }
      if (/not logged in|unauthenticated|unauthorized|login|expired|401|403/i.test(msg)) {
        return { ok: false, status: "not_logged_in", errorCode: "auth_expired", error: "HTTP 401", note: notLoggedInNote };
      }
    }
  }
  if (sawOutput) {
    return { ok: false, status: "channel_invalid", errorCode: "channel_broken", error: "输出格式变化", note: formatChangedNote };
  }
  return { ok: false, status: "not_logged_in", errorCode: "not_logged_in", note: notLoggedInNote };
}

export function parseBailianUsageOutput(stdout, planHint = "") {
  const txt = String(stdout || "").trim();
  if (!txt) return { empty: true, windows: [] };
  let parsed = null;
  try {
    parsed = JSON.parse(txt);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  if (!Array.isArray(parsed) && Object.keys(parsed).length === 0) {
    return { empty: true, windows: [] };
  }
  const root = (parsed.data && typeof parsed.data === "object") ? parsed.data : parsed;
  if (!Array.isArray(root) && Object.keys(root).length === 0) {
    return { empty: true, windows: [] };
  }
  const windows = [];
  const pushWin = (obj, fallbackLabel = "周期限额", fallbackSpan = 0) => {
    if (!obj || typeof obj !== "object") return;
    let pct = Number(obj.usedPercent ?? obj.used_percent ?? obj.percent ?? obj.utilization ?? NaN);
    const used = Number(obj.used ?? obj.consumed ?? NaN);
    const total = Number(obj.total ?? obj.limit ?? obj.quota ?? NaN);
    const rem = Number(obj.remaining ?? obj.remain ?? NaN);
    if (!Number.isFinite(pct)) {
      if (Number.isFinite(used) && Number.isFinite(total) && total > 0) pct = (used / total) * 100;
      else if (Number.isFinite(rem) && Number.isFinite(total) && total > 0) pct = ((total - rem) / total) * 100;
    }
    if (!Number.isFinite(pct)) return;
    const label = String(obj.label || obj.window || obj.period || fallbackLabel).trim();
    const spanMs = Number(obj.spanMs || 0) || fallbackSpan;
    windows.push(enrichWindowPace({
      label,
      spanMs,
      usedPercent: clampPct(pct <= 1 && pct > 0 && !Number.isFinite(total) ? pct * 100 : pct),
      resetAt: normalizeResetEpochToIso(obj.resetAt ?? obj.reset_at ?? obj.nextResetTime ?? ""),
      ...(Number.isFinite(rem) ? { remaining: rem } : {}),
      ...(Number.isFinite(total) && total > 0 ? { total } : {}),
    }));
  };
  // Dynamically render whatever windows JSON actually returns (supports window drift: 5h+week OR monthly OR windows[])
  const list = Array.isArray(root.windows) ? root.windows : (Array.isArray(root.quotas) ? root.quotas : (Array.isArray(root) ? root : []));
  for (const item of list) pushWin(item);
  if (!windows.length) {
    for (const [k, lbl, span] of [
      ["five_hour", "5 小时", 5 * 3600 * 1000],
      ["window_5h", "5 小时", 5 * 3600 * 1000],
      ["weekly", "7 天", 7 * 86400 * 1000],
      ["seven_day", "7 天", 7 * 86400 * 1000],
      ["monthly", "本月", 30 * 86400 * 1000],
      ["month", "本月", 30 * 86400 * 1000],
    ]) {
      if (root[k] && typeof root[k] === "object") pushWin(root[k], lbl, span);
    }
  }
  const plan = String(root.plan || root.planName || root.tier || planHint || "百炼套餐").trim();
  return { empty: false, plan, windows };
}

function parseBailianBoolFlag(v) {
  if (v === true || v === "true" || v === 1 || v === "1") return true;
  if (v === false || v === "false" || v === 0 || v === "0") return false;
  return null;
}

function parseBailianTokenNum(v) {
  if (v === null || v === undefined || v === "") return NaN;
  if (typeof v === "number") return Number.isFinite(v) ? v : NaN;
  const s = String(v).trim().replace(/,/g, "");
  if (!s) return NaN;
  const m = s.match(/^(-?\d+(?:\.\d+)?)\s*([kKmMbB万亿])?(?:\s*tokens?)?$/i);
  if (m) {
    const base = Number(m[1]);
    if (!Number.isFinite(base)) return NaN;
    const unit = (m[2] || "").toLowerCase();
    if (unit === "k") return Math.round(base * 1_000);
    if (unit === "m") return Math.round(base * 1_000_000);
    if (unit === "b") return Math.round(base * 1_000_000_000);
    if (unit === "万") return Math.round(base * 10_000);
    if (unit === "亿") return Math.round(base * 100_000_000);
    return Math.round(base);
  }
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n) : NaN;
}

/**
 * Parse `bl benefit free-tier --output json` (or legacy `bl usage free --output json`).
 * Never logs or persists any credential values; computes authoritative summary over active models only.
 */
export function parseBailianFreeTierOutput(stdout, nowMs = Date.now()) {
  const txt = String(stdout || "").trim();
  if (!txt) return { empty: true, freeTier: null };
  let parsed = null;
  try {
    parsed = JSON.parse(txt);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  if (!Array.isArray(parsed) && Object.keys(parsed).length === 0) {
    return { empty: true, freeTier: null };
  }
  const root = (parsed.data && typeof parsed.data === "object" && !Array.isArray(parsed.data))
    ? parsed.data
    : parsed;
  const listCandidates = [
    Array.isArray(parsed) ? parsed : null,
    Array.isArray(parsed.data) ? parsed.data : null,
    Array.isArray(root.models) ? root.models : null,
    Array.isArray(root.items) ? root.items : null,
    Array.isArray(root.quotas) ? root.quotas : null,
    Array.isArray(root.freeTier) ? root.freeTier : null,
    Array.isArray(root.free_tier) ? root.free_tier : null,
    Array.isArray(root.benefits) ? root.benefits : null,
    Array.isArray(root.list) ? root.list : null,
  ];
  const rawList = listCandidates.find((x) => Array.isArray(x)) || null;
  if (!rawList) {
    if (!Array.isArray(root) && Object.keys(root).length === 0) return { empty: true, freeTier: null };
    return null;
  }
  if (rawList.length === 0) return { empty: true, freeTier: null };

  let rootStop = parseBailianBoolFlag(
    root.stopOnExhaust ?? root.stop_on_exhaust ?? root.stopWhenExhausted ?? root.stop_when_exhausted
    ?? root.freeOnly ?? root.free_only ?? root.billingProtection ?? root.autoStop ?? root.preventOverage
    ?? parsed.stopOnExhaust ?? parsed.stop_on_exhaust ?? parsed.freeOnly ?? parsed.free_only,
  );
  let itemStopTrue = 0;
  let itemStopFalse = 0;
  const models = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const model = String(item.model || item.modelName || item.model_name || item.name || item.modelId || item.model_id || item.id || "").trim().slice(0, 120);
    if (!model) continue;
    const totalNum = parseBailianTokenNum(item.total ?? item.totalTokens ?? item.total_tokens ?? item.quota ?? item.limit ?? item.totalQuota ?? item.grantAmount ?? item.amount);
    const usedNum = parseBailianTokenNum(item.used ?? item.usedTokens ?? item.used_tokens ?? item.consumed);
    let remNum = parseBailianTokenNum(item.remaining ?? item.remainingTokens ?? item.remaining_tokens ?? item.remain ?? item.left ?? item.available ?? item.freeRemaining);
    const total = Number.isFinite(totalNum) && totalNum >= 0 ? totalNum : null;
    if (!Number.isFinite(remNum) && total !== null && Number.isFinite(usedNum)) {
      remNum = Math.max(0, total - usedNum);
    }
    if (!Number.isFinite(remNum)) continue;
    const remaining = Math.max(0, remNum);
    const used = Number.isFinite(usedNum) && usedNum >= 0
      ? usedNum
      : (total !== null ? Math.max(0, total - remaining) : null);
    const rawExp = item.expires ?? item.expiresAt ?? item.expires_at ?? item.expire ?? item.expireAt ?? item.expire_at ?? item.expiredAt ?? item.expired_at ?? item.expireTime ?? item.expire_time ?? item.endTime ?? item.end_time ?? item.deadline ?? item.validUntil ?? item.valid_until ?? item.expiration ?? "";
    const expiresAt = normalizeResetEpochToIso(rawExp) || null;
    const expMs = expiresAt ? Date.parse(expiresAt) : NaN;
    const rawStatus = String(item.status || "").trim().toLowerCase();
    const expired = rawStatus === "expired" || (Number.isFinite(expMs) && expMs <= nowMs);
    const exhausted = rawStatus === "exhausted" || remaining <= 0;
    const active = !expired && !exhausted && remaining > 0;
    const itemStop = parseBailianBoolFlag(item.stopOnExhaust ?? item.stop_on_exhaust ?? item.freeOnly ?? item.free_only ?? item.autoStop);
    if (itemStop === true) itemStopTrue += 1;
    else if (itemStop === false) itemStopFalse += 1;
    models.push({ model, remaining, total, used, expiresAt, active, expired, exhausted, autoStop: itemStop });
  }
  if (!models.length) return { empty: true, freeTier: null };

  // Sort: active models first (earliest expiry first, then highest remaining), then exhausted, then expired
  models.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    if (a.expired !== b.expired) return a.expired ? 1 : -1;
    if (a.active && b.active) {
      const ea = a.expiresAt ? Date.parse(a.expiresAt) : Number.POSITIVE_INFINITY;
      const eb = b.expiresAt ? Date.parse(b.expiresAt) : Number.POSITIVE_INFINITY;
      if (ea !== eb) return ea - eb;
      if (a.remaining !== b.remaining) return b.remaining - a.remaining;
    }
    return a.model.localeCompare(b.model);
  });

  const activeList = models.filter((m) => m.active);
  const expiredModels = models.filter((m) => m.expired).length;
  const exhaustedModels = models.filter((m) => !m.expired && m.exhausted).length;
  const totalRemainingTokens = activeList.reduce((sum, m) => sum + m.remaining, 0);
  const totalGrantTokens = activeList.reduce((sum, m) => sum + (m.total !== null ? m.total : 0), 0);
  const activeWithDenom = activeList.filter((m) => m.total !== null && m.total > 0);
  const denomRemSum = activeWithDenom.reduce((sum, m) => sum + m.remaining, 0);
  const denomTotSum = activeWithDenom.reduce((sum, m) => sum + m.total, 0);
  const hasDenominator = denomTotSum > 0;
  const weightedRemainingPct = hasDenominator
    ? Math.max(0, Math.min(100, Math.round((denomRemSum / denomTotSum) * 1000) / 10))
    : null;
  let earliestExpiresAt = null;
  let earliestMs = Number.POSITIVE_INFINITY;
  for (const m of activeList) {
    if (!m.expiresAt) continue;
    const ms = Date.parse(m.expiresAt);
    if (Number.isFinite(ms) && ms < earliestMs) {
      earliestMs = ms;
      earliestExpiresAt = m.expiresAt;
    }
  }
  const activeAutoStopOff = activeList.filter((m) => m.autoStop === false).length;
  const autoStopOffModels = activeAutoStopOff > 0 ? activeAutoStopOff : itemStopFalse;
  if (rootStop === null) {
    if (itemStopTrue > 0 && itemStopFalse === 0) rootStop = true;
    else if (itemStopFalse > 0) rootStop = false;
  } else if (rootStop === true && itemStopFalse > 0) {
    rootStop = false;
  }
  return {
    empty: false,
    freeTier: {
      totalModels: models.length,
      activeModels: activeList.length,
      exhaustedModels,
      expiredModels,
      totalRemainingTokens,
      totalGrantTokens,
      hasDenominator,
      weightedRemainingPct,
      earliestExpiresAt,
      stopOnExhaust: rootStop,
      autoStopOffModels,
      models,
    },
  };
}

/**
 * Parse non-secret account identity from `bl auth status --output json` (or plain text).
 * Never returns tokens, cookies, or secrets.
 */
export function parseBailianAuthStatusOutput(stdout) {
  const txt = String(stdout || "").trim();
  if (!txt) return { loggedIn: null, expired: false, accountLabel: "" };
  try {
    const parsed = JSON.parse(txt);
    if (parsed && typeof parsed === "object") {
      const root = (parsed.data && typeof parsed.data === "object") ? parsed.data : parsed;
      const loggedIn = typeof root.loggedIn === "boolean" ? root.loggedIn
        : (typeof root.authenticated === "boolean" ? root.authenticated
          : (typeof root.logged_in === "boolean" ? root.logged_in : null));
      const expired = Boolean(root.expired || /expired/i.test(String(root.status || "")));
      const directName = String(
        root.email || root.account || root.accountName || root.account_name || root.username || root.userName
        || root.nickName || root.displayName || root.ramUser || root.aliyunId
        || root.user?.email || root.user?.name || root.profile?.email || root.profile?.name || "",
      ).trim();
      const uid = String(root.uid || root.userId || root.user_id || root.accountId || root.account_id || root.profile?.uid || "").trim();
      const accountLabel = (directName && directName !== "主账号")
        ? directName.slice(0, 48)
        : (uid ? `百炼账号 ···${uid.slice(-4)}` : "");
      return { loggedIn, expired, accountLabel };
    }
  } catch {
    // Plain-text fallback
  }
  if (/not\s+logged\s+in|未登录|unauthenticated/i.test(txt)) {
    return { loggedIn: false, expired: false, accountLabel: "" };
  }
  if (/expired|已过期/i.test(txt)) {
    return { loggedIn: false, expired: true, accountLabel: "" };
  }
  const mEmail = txt.match(/([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/);
  if (mEmail) return { loggedIn: true, expired: false, accountLabel: mEmail[1].slice(0, 48) };
  const mAcct = txt.match(/(?:account|user|username|账号|用户)\s*[:：]\s*([^\s,;]+)/i);
  if (mAcct && mAcct[1] && mAcct[1] !== "主账号") {
    return { loggedIn: true, expired: false, accountLabel: mAcct[1].slice(0, 48) };
  }
  const mUid = txt.match(/(?:uid|account[_-]?id|user[_-]?id)\s*[:：]\s*([A-Za-z0-9_-]{4,})/i);
  if (mUid) return { loggedIn: true, expired: false, accountLabel: `百炼账号 ···${mUid[1].slice(-4)}` };
  return { loggedIn: null, expired: false, accountLabel: "" };
}

function readBailianLocalAccountLabel({ homeOverride = "", envOverride = null } = {}) {
  const isHermetic = !homeOverride && Boolean(process.env.GC_PROVIDERS_DIR);
  if (isHermetic) return "";
  const env = envOverride || process.env;
  const h = homeOverride || homeDir({ env });
  const paths = [
    path.join(h, ".bailian", "auth.json"),
    path.join(h, ".bailian", "config.json"),
    path.join(h, ".bl", "auth.json"),
    path.join(h, ".bl", "config.json"),
    path.join(h, ".config", "bailian", "auth.json"),
    path.join(h, ".config", "bailian", "config.json"),
    path.join(h, ".config", "bl", "auth.json"),
  ];
  for (const p of paths) {
    try {
      if (!fs.existsSync(p)) continue;
      const bj = JSON.parse(fs.readFileSync(p, "utf8"));
      if (!bj || typeof bj !== "object") continue;
      const name = String(bj.email || bj.account || bj.username || bj.user?.name || bj.profile?.name || "").trim();
      if (name && name !== "主账号") return name.slice(0, 48);
      const uid = String(bj.uid || bj.userId || bj.profile?.uid || "").trim();
      if (uid) return `百炼账号 ···${uid.slice(-4)}`;
    } catch {}
  }
  return "";
}

/**
 * Probe local Bailian official CLI (`bl`) installation, OAuth/console login status,
 * and subscribed Coding Plan / Token Plan usage windows without returning any secrets.
 */
export async function probeBailianCliStatus(hooks = {}) {
  const installCmd = "npm i -g bailian-cli";
  const loginCmd = "bl auth login --oauth";
  const emptyPlans = {
    codingPlan: { subscribed: false, plan: "", windows: [] },
    tokenPlan: { subscribed: false, plan: "", windows: [] },
  };
  const blBin = hooks?.blBin || (process.env.GC_PROVIDERS_DIR ? "" : findCliBinaryInPath("bl"));
  if (!blBin) {
    return {
      ok: true,
      installed: false,
      loggedIn: false,
      expired: false,
      installCmd,
      loginCmd,
      accountLabel: "",
      plans: emptyPlans,
    };
  }
  const runBl = typeof hooks?.execBl === "function"
    ? hooks.execBl
    : async (args) => execFileAsync(blBin, args, { timeout: 8000, maxBuffer: 512 * 1024 });

  let accountLabel = "";
  let authLoggedIn = null;
  let authExpired = false;
  try {
    const { stdout: authOut } = await runBl(["auth", "status", "--output", "json"]);
    const info = parseBailianAuthStatusOutput(authOut);
    if (info.accountLabel) accountLabel = info.accountLabel;
    if (info.expired) authExpired = true;
    if (typeof info.loggedIn === "boolean") authLoggedIn = info.loggedIn;
  } catch (err) {
    const msg = String(err?.stderr || err?.message || "");
    if (/expired|unauthorized|401|403/i.test(msg)) authExpired = true;
    else if (/not\s+logged\s+in|未登录/i.test(msg)) authLoggedIn = false;
  }
  if (!accountLabel) {
    accountLabel = readBailianLocalAccountLabel({ homeOverride: hooks?.homeOverride });
  }
  if (authExpired || authLoggedIn === false) {
    return {
      ok: true,
      installed: true,
      loggedIn: false,
      expired: authExpired,
      installCmd,
      loginCmd,
      accountLabel,
      plans: emptyPlans,
    };
  }

  const probePlan = async (subcmd, labelHint) => {
    try {
      const { stdout } = await runBl(["usage", subcmd, "--output", "json"]);
      const parsed = parseBailianUsageOutput(stdout, labelHint);
      if (parsed && !parsed.empty && Array.isArray(parsed.windows) && parsed.windows.length > 0) {
        return {
          subscribed: true,
          plan: parsed.plan || labelHint,
          windows: parsed.windows,
          authExpired: false,
          notLoggedIn: false,
        };
      }
      return { subscribed: false, plan: "", windows: [], authExpired: false, notLoggedIn: false };
    } catch (err) {
      const msg = String(err?.stderr || err?.message || "");
      return {
        subscribed: false,
        plan: "",
        windows: [],
        authExpired: /expired|unauthorized|401|403/i.test(msg),
        notLoggedIn: /not\s+logged\s+in|未登录|login|auth/i.test(msg),
      };
    }
  };

  const [codingRes, tokenRes] = await Promise.all([
    probePlan("coding-plan", "Coding Plan"),
    probePlan("token-plan", "Token Plan"),
  ]);
  const anySubscribed = codingRes.subscribed || tokenRes.subscribed;
  if (!anySubscribed && (codingRes.authExpired || tokenRes.authExpired)) {
    return {
      ok: true,
      installed: true,
      loggedIn: false,
      expired: true,
      installCmd,
      loginCmd,
      accountLabel,
      plans: emptyPlans,
    };
  }
  if (!anySubscribed && authLoggedIn !== true && (codingRes.notLoggedIn || tokenRes.notLoggedIn)) {
    return {
      ok: true,
      installed: true,
      loggedIn: false,
      expired: false,
      installCmd,
      loginCmd,
      accountLabel,
      plans: emptyPlans,
    };
  }
  return {
    ok: true,
    installed: true,
    loggedIn: true,
    expired: false,
    installCmd,
    loginCmd,
    accountLabel,
    plans: {
      codingPlan: { subscribed: codingRes.subscribed, plan: codingRes.plan, windows: codingRes.windows },
      tokenPlan: { subscribed: tokenRes.subscribed, plan: tokenRes.plan, windows: tokenRes.windows },
    },
  };
}

export function readSuperGrokLocalToken({ homeOverride = "", envOverride = null } = {}) {
  const isHermetic = !homeOverride && Boolean(process.env.GC_PROVIDERS_DIR);
  if (isHermetic) return "";
  const env = envOverride || process.env;
  const home = homeOverride || homeDir({ env });
  const paths = [
    path.join(home, ".grok", "auth.json"),
    path.join(home, ".config", "grok", "auth.json"),
  ];
  for (const p of paths) {
    try {
      if (!fs.existsSync(p)) continue;
      const raw = JSON.parse(fs.readFileSync(p, "utf8"));
      const tok = String(raw?.access_token || raw?.accessToken || raw?.token || raw?.sessionToken || "").trim();
      if (tok) return tok;
    } catch {}
  }
  return "";
}

export function parseSuperGrokQuota(data) {
  if (!data || typeof data !== "object") return null;
  const root = (data.data && typeof data.data === "object") ? data.data : data;
  const wk = root.weekly || root.rateLimits?.weekly || root;
  let pct = Number(wk.usedPercent ?? wk.used_percent ?? wk.percent ?? NaN);
  const rem = Number(wk.remainingQueries ?? wk.remaining ?? NaN);
  const tot = Number(wk.totalQueries ?? wk.total ?? wk.limit ?? NaN);
  if (!Number.isFinite(pct) && Number.isFinite(rem) && Number.isFinite(tot) && tot > 0) {
    pct = ((tot - rem) / tot) * 100;
  }
  if (!Number.isFinite(pct)) return null;
  return {
    plan: String(root.plan || root.tier || "SuperGrok").trim(),
    windows: [enrichWindowPace({
      label: "周限额",
      spanMs: 7 * 86400 * 1000,
      usedPercent: clampPct(pct),
      resetAt: normalizeResetEpochToIso(wk.resetAt ?? wk.reset_at ?? root.resetAt ?? ""),
      ...(Number.isFinite(rem) ? { remaining: rem } : {}),
      ...(Number.isFinite(tot) && tot > 0 ? { total: tot } : {}),
    })],
  };
}

export function readOpenCodeZenLocalAuth({ dbPath = "", homeOverride = "", envOverride = null } = {}) {
  const isHermetic = !dbPath && !homeOverride && Boolean(process.env.GC_PROVIDERS_DIR);
  if (isHermetic) return { token: "", orgId: "", email: "", path: "" };
  const env = envOverride || process.env;
  const h = homeOverride || homeDir({ env });
  const xdgData = String(env.XDG_DATA_HOME || path.join(h, ".local", "share"));
  const candidate = dbPath || path.join(xdgData, "opencode", "opencode.db");
  if (!candidate || !fs.existsSync(candidate)) return { token: "", orgId: "", email: "", path: "" };
  let db = null;
  try {
    db = new DatabaseSync(candidate, { readOnly: true });
    let orgId = "";
    let token = "";
    let email = "";
    try {
      const st = db.prepare("SELECT active_account_id, active_org_id FROM account_state LIMIT 1").get();
      if (st?.active_org_id) orgId = String(st.active_org_id).trim();
      if (st?.active_account_id) {
        const acct = db.prepare("SELECT email, access_token FROM account WHERE id = ? LIMIT 1").get(st.active_account_id);
        if (acct?.access_token) token = String(acct.access_token).trim();
        if (acct?.email) email = String(acct.email).trim();
      }
    } catch {}
    if (!token) {
      try {
        const ca = db.prepare("SELECT email, access_token FROM control_account WHERE active = 1 ORDER BY time_updated DESC LIMIT 1").get();
        if (ca?.access_token) token = String(ca.access_token).trim();
        if (!email && ca?.email) email = String(ca.email).trim();
      } catch {}
    }
    if (!token) {
      try {
        const cred = db.prepare("SELECT value FROM credential WHERE (active = 1 OR active IS NULL) ORDER BY time_updated DESC LIMIT 5").all();
        for (const row of cred) {
          const val = String(row?.value || "").trim();
          if (!val) continue;
          if (val.startsWith("{")) {
            try {
              const j = JSON.parse(val);
              const t = String(j?.access_token || j?.accessToken || j?.token || "").trim();
              if (t) {
                token = t;
                if (!orgId && (j?.orgId || j?.org_id)) orgId = String(j.orgId || j.org_id).trim();
                break;
              }
            } catch {}
          } else if (val.length >= 16) {
            token = val;
            break;
          }
        }
      } catch {}
    }
    return { token, orgId, email, path: candidate };
  } catch {
    return { token: "", orgId: "", email: "", path: "" };
  } finally {
    try { db?.close(); } catch {}
  }
}

export function parseOpenCodeZenBilling(data) {
  if (!data || typeof data !== "object") return null;
  const root = (data.data && typeof data.data === "object") ? data.data : data;
  // B8 spec: strictly balanceMicroCents / 1e8 = USD; NEVER substitute availableMicroCents
  if (root.balanceMicroCents === undefined || root.balanceMicroCents === null) return null;
  const micro = Number(root.balanceMicroCents);
  if (!Number.isFinite(micro)) return null;
  const usd = Math.max(0, micro / 1e8);
  return {
    plan: String(root.plan || "OpenCode Zen").trim(),
    balance: { amount: usd.toFixed(2), currency: "USD" },
  };
}

export function parseXaiManagementBalance(data) {
  if (!data || typeof data !== "object") return null;
  const root = (data.data && typeof data.data === "object") ? data.data : data;
  const valRaw = root.total?.val ?? root.balance?.val ?? root.remainingBalance ?? root.balance ?? NaN;
  const val = Number(valRaw);
  if (!Number.isFinite(val)) return null;
  // xAI Management API prepaid balance is often returned in cents or negative-cents or USD
  const isCents = root.total?.val !== undefined || root.balance?.val !== undefined;
  const usd = isCents ? Math.abs(val) / 100 : Math.max(0, val);
  return { amount: usd.toFixed(2), currency: "USD" };
}

export function parseKiroUsageOutput(stdout) {
  const txt = String(stdout || "").trim();
  if (!txt) return null;
  try {
    const j = JSON.parse(txt);
    const root = (j.data && typeof j.data === "object") ? j.data : j;
    const rem = Number(root.remaining ?? root.creditsRemaining ?? root.credits?.remaining ?? NaN);
    const tot = Number(root.total ?? root.limit ?? root.creditsTotal ?? root.credits?.total ?? NaN);
    const resetAt = normalizeResetEpochToIso(root.resetAt ?? root.reset_at ?? root.credits?.resetAt ?? "");
    if (Number.isFinite(rem)) {
      const totalVal = Number.isFinite(tot) && tot > 0 ? tot : null;
      const windows = totalVal
        ? [enrichWindowPace({ label: "积分月池", spanMs: 30 * 86400 * 1000, usedPercent: clampPct(((totalVal - rem) / totalVal) * 100), remaining: rem, total: totalVal, resetAt })]
        : [];
      return {
        plan: String(root.plan || "Kiro").trim(),
        credits: { remaining: rem, total: totalVal, unit: "积分" },
        windows,
      };
    }
  } catch {}
  // Fallback: parse plain-text `/usage` output such as "Credits: 120 / 500" or "Remaining: 120 of 500 credits"
  const m = txt.match(/(\d+(?:\.\d+)?)\s*(?:\/|of)\s*(\d+(?:\.\d+)?)\s*(?:credits|积分)?/i);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (Number.isFinite(a) && Number.isFinite(b) && b > 0) {
      const isUsed = /used|已用/i.test(txt.slice(Math.max(0, m.index - 24), m.index));
      const rem = isUsed ? Math.max(0, b - a) : Math.min(a, b);
      return {
        plan: "Kiro",
        credits: { remaining: rem, total: b, unit: "积分" },
        windows: [enrichWindowPace({ label: "积分月池", spanMs: 30 * 86400 * 1000, usedPercent: clampPct(((b - rem) / b) * 100), remaining: rem, total: b })],
      };
    }
  }
  return null;
}

// --- Quota Adapters: fetchQuota(provider, account) -> QuotaSnapshot ---
// Snapshot: { providerId, accountId, plan, windows:[{label,usedPercent,resetAt}], balance, updatedAt, source, note }
// Muse adapter 3-tier fallback: cli_json -> local_estimate -> manual_sync (no risky traffic sniffing).
export const WORKBUDDY_ENDPOINTS = {
  cn: "https://www.codebuddy.cn",
  intl: "https://www.workbuddy.ai",
};

function wbNum(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function readWorkBuddyLocalAuth({ homeOverride = "", envOverride = null } = {}) {
  const isHermetic = !homeOverride && Boolean(process.env.GC_PROVIDERS_DIR);
  if (isHermetic) {
    return { token: "", region: "", encrypted: false, loggedIn: false, loginMethod: "", accountType: "", uidLast4: "", path: "" };
  }
  const env = envOverride || process.env;
  const h = homeOverride || homeDir({ env });

  // 1) Inspect modern WorkBuddy Desktop auth info (CN + Global/Intl across macOS & Windows)
  // STRICT BOUNDARY: Read ONLY plaintext non-secret metadata (domain, type, loginMethod, lastLogin, uid suffix).
  // NEVER decrypt $wbEncrypted envelopes, NEVER return or log any token/secret.
  const winAppData = env.APPDATA || path.join(h, "AppData", "Roaming");
  const infoDirs = [
    path.join(h, ".workbuddy", "auth"),
    path.join(h, ".workbuddy-intl", "auth"),
    path.join(h, "Library", "Application Support", "com.workbuddy.workbuddy-ai", "auth"),
    path.join(h, "Library", "Application Support", "com.workbuddy.workbuddy-ai"),
    path.join(h, "Library", "Application Support", "WorkBuddy AI", "auth"),
    path.join(h, "Library", "Application Support", "WorkBuddy AI"),
    path.join(h, "Library", "Application Support", "WorkBuddy", "auth"),
    path.join(h, "Library", "Application Support", "CodeBuddyExtension", "Data", "Public", "auth"),
    path.join(winAppData, "WorkBuddy AI", "auth"),
    path.join(winAppData, "com.workbuddy.workbuddy-ai", "auth"),
    path.join(winAppData, "WorkBuddy", "auth"),
  ];
  const desktopInfoPaths = [];
  const seenInfoPaths = new Set();
  const pushInfoPath = (p) => {
    if (!p || seenInfoPaths.has(p)) return;
    seenInfoPaths.add(p);
    desktopInfoPaths.push(p);
  };
  pushInfoPath(path.join(h, ".workbuddy", "auth", "workbuddy-desktop.info"));
  for (const dir of infoDirs) {
    try {
      if (!fs.existsSync(dir)) continue;
      const entries = fs.readdirSync(dir);
      for (const name of entries) {
        if (/\.info$/i.test(name)) pushInfoPath(path.join(dir, name));
      }
    } catch {}
  }

  let sawEncrypted = false;
  let encPath = "";
  let metaRegion = "";
  let metaLoggedIn = false;
  let metaLoginMethod = "";
  let metaAccountType = "";
  let metaUidLast4 = "";
  for (const desktopInfoPath of desktopInfoPaths) {
    try {
      if (!fs.existsSync(desktopInfoPath)) continue;
      const parsed = JSON.parse(fs.readFileSync(desktopInfoPath, "utf8"));
      const authObj = parsed?.auth && typeof parsed.auth === "object" ? parsed.auth : {};
      const acctObj = parsed?.account && typeof parsed.account === "object" ? parsed.account : {};
      const domainHint = String(authObj.domain || authObj.endpoint || authObj.baseUrl || parsed?.domain || "").toLowerCase();
      const pathIsIntl = /workbuddy-ai|workbuddy ai|workbuddy-intl/i.test(desktopInfoPath);
      let fileRegion = "";
      if (/workbuddy\.ai|codebuddy\.ai|intl|global/.test(domainHint)) fileRegion = "intl";
      else if (/workbuddy\.cn|codebuddy\.cn|cn/.test(domainHint)) fileRegion = "cn";
      else if (pathIsIntl) fileRegion = "intl";
      if (!metaRegion && fileRegion) metaRegion = fileRegion;
      const loginMethod = String(acctObj.loginMethod || "").trim().toLowerCase();
      const accountType = String(acctObj.type || "").trim().toLowerCase();
      const uidStr = String(acctObj.uid || acctObj.userId || "").trim();
      const uidLast4 = uidStr.length >= 4 ? uidStr.slice(-4) : "";
      const tokenIsEncrypted = Boolean(authObj?.accessToken && typeof authObj.accessToken === "object" && authObj.accessToken.$wbEncrypted);
      const hasPlainToken = typeof authObj?.accessToken === "string" && authObj.accessToken.trim().length > 0;
      const loggedIn = Boolean(acctObj.lastLogin || uidStr || acctObj.email || acctObj.username || tokenIsEncrypted || hasPlainToken);
      if (hasPlainToken) {
        return {
          token: authObj.accessToken.trim(),
          region: fileRegion || metaRegion,
          encrypted: false,
          loggedIn: true,
          loginMethod: loginMethod || metaLoginMethod,
          accountType: accountType || metaAccountType,
          uidLast4: uidLast4 || metaUidLast4,
          path: desktopInfoPath,
        };
      }
      if (loggedIn) {
        metaLoggedIn = true;
        if (fileRegion) metaRegion = fileRegion;
        if (loginMethod) metaLoginMethod = loginMethod;
        if (accountType) metaAccountType = accountType;
        if (uidLast4) metaUidLast4 = uidLast4;
        if (!encPath) encPath = desktopInfoPath;
      }
      if (tokenIsEncrypted) {
        sawEncrypted = true;
        encPath = desktopInfoPath;
      }
    } catch {}
  }

  // 2) Fallback: check legacy/plaintext auth.json locations (CN + Intl, macOS + Windows)
  const candidates = [
    path.join(h, ".workbuddy", "auth.json"),
    path.join(h, ".workbuddy-intl", "auth.json"),
    path.join(h, ".codebuddy", "auth.json"),
    path.join(h, "Library", "Application Support", "com.workbuddy.workbuddy-ai", "auth.json"),
    path.join(h, "Library", "Application Support", "WorkBuddy AI", "auth.json"),
    path.join(h, "Library", "Application Support", "WorkBuddy", "auth.json"),
    path.join(h, "Library", "Application Support", "CodeBuddy", "auth.json"),
    path.join(h, "Library", "Application Support", "CodeBuddyExtension", "Data", "Public", "auth.json"),
    path.join(winAppData, "WorkBuddy AI", "auth.json"),
    path.join(winAppData, "com.workbuddy.workbuddy-ai", "auth.json"),
    path.join(winAppData, "WorkBuddy", "auth.json"),
  ];
  for (const p of candidates) {
    try {
      if (!fs.existsSync(p)) continue;
      const rawText = fs.readFileSync(p, "utf8").trim();
      if (!rawText) continue;
      let parsed = null;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        sawEncrypted = true;
        encPath = p;
        continue;
      }
      if (parsed?.encrypted || parsed?.ciphertext || parsed?.iv || parsed?.auth?.accessToken?.$wbEncrypted) {
        sawEncrypted = true;
        encPath = p;
        if (!metaRegion && /workbuddy-ai|workbuddy ai|workbuddy-intl/i.test(p)) metaRegion = "intl";
        continue;
      }
      const rawTok = parsed?.accessToken || parsed?.access_token || parsed?.token || parsed?.auth?.accessToken || "";
      const tok = typeof rawTok === "string" ? rawTok.trim() : "";
      if (tok) {
        const domainHint = String(parsed?.endpoint || parsed?.baseUrl || parsed?.region || "").toLowerCase();
        const region = /workbuddy\.ai|codebuddy\.ai|intl|global/.test(domainHint)
          ? "intl"
          : (/codebuddy\.cn|workbuddy\.cn|cn/.test(domainHint)
            ? "cn"
            : (/workbuddy-ai|workbuddy ai|workbuddy-intl/i.test(p) ? "intl" : metaRegion));
        return {
          token: tok,
          region,
          encrypted: false,
          loggedIn: true,
          loginMethod: metaLoginMethod,
          accountType: metaAccountType,
          uidLast4: metaUidLast4,
          path: p,
        };
      }
    } catch {}
  }
  return {
    token: "",
    region: metaRegion,
    encrypted: sawEncrypted,
    loggedIn: metaLoggedIn,
    loginMethod: metaLoginMethod,
    accountType: metaAccountType,
    uidLast4: metaUidLast4,
    path: encPath,
  };
}

export function parseWorkBuddySummary(data) {
  if (!data || typeof data !== "object") return null;
  const root = (data.data && typeof data.data === "object") ? data.data : data;
  const plan = wbNum(root.packageRemain ?? root.planRemain ?? root.PackageRemain ?? root.CycleCapacityRemain ?? root.baseRemain ?? root.basicRemain);
  const addon = wbNum(root.addonRemain ?? root.addOnRemain ?? root.extraRemain ?? root.ExtraRemain ?? root.purchaseRemain);
  const reward = wbNum(root.rewardRemain ?? root.bonusRemain ?? root.BonusRemain ?? root.giftRemain);
  const directRem = wbNum(root.totalRemain ?? root.TotalRemain ?? root.remaining ?? root.availableCredits ?? root.available ?? root.remain);
  const sumParts = (plan ?? 0) + (addon ?? 0) + (reward ?? 0);
  const hasParts = plan !== null || addon !== null || reward !== null;
  const remaining = directRem !== null ? directRem : (hasParts ? sumParts : null);
  if (remaining === null) return null;
  const totalRaw = wbNum(root.totalCapacity ?? root.total ?? root.packageTotal ?? root.CycleCapacitySize);
  const total = totalRaw !== null && totalRaw > 0 ? totalRaw : null;
  const resetAt = root.nextResetTime || root.resetAt || root.expireTime
    ? normalizeResetEpochToIso(root.nextResetTime || root.resetAt || root.expireTime)
    : "";
  const packages = [];
  const rawPkgs = Array.isArray(root.packages) ? root.packages : (Array.isArray(root.Packages) ? root.Packages : []);
  for (const pk of rawPkgs) {
    if (!pk || typeof pk !== "object") continue;
    const pkRem = wbNum(pk.remain ?? pk.remaining ?? pk.CycleCapacityRemain ?? pk.CapacityRemain);
    if (pkRem === null) continue;
    packages.push({
      name: String(pk.name || pk.PackageName || pk.type || "积分包").trim(),
      remaining: pkRem,
      total: wbNum(pk.total ?? pk.CapacitySize ?? pk.CycleCapacitySize),
      expiresAt: pk.expiresAt || pk.expireTime || pk.ExpireTime ? normalizeResetEpochToIso(pk.expiresAt || pk.expireTime || pk.ExpireTime) : (resetAt || null),
    });
  }
  if (!packages.length && hasParts) {
    if (plan !== null && plan > 0) packages.push({ name: "基础套餐", remaining: plan, total: null, expiresAt: resetAt || null });
    if (addon !== null && addon > 0) packages.push({ name: "加购包", remaining: addon, total: null, expiresAt: root.addonExpireTime ? normalizeResetEpochToIso(root.addonExpireTime) : (resetAt || null) });
    if (reward !== null && reward > 0) packages.push({ name: "赠送/奖励", remaining: reward, total: null, expiresAt: root.rewardExpireTime || root.bonusExpireTime ? normalizeResetEpochToIso(root.rewardExpireTime || root.bonusExpireTime) : (resetAt || null) });
  }
  const credits = {
    remaining,
    total,
    unit: "积分",
    ...(hasParts ? {
      breakdown: {
        ...(plan !== null ? { plan } : {}),
        ...(addon !== null ? { addon } : {}),
        ...(reward !== null ? { reward } : {}),
      },
    } : {}),
  };
  return {
    plan: String(root.packageName || root.planName || root.level || "").trim(),
    credits,
    packages: packages.length ? packages : null,
    resetAt,
  };
}

export function parseWorkBuddyResources(data) {
  if (!data || typeof data !== "object") return null;
  const root = (data.data && typeof data.data === "object") ? data.data : data;
  const arr = Array.isArray(root.Accounts)
    ? root.Accounts
    : Array.isArray(root.accounts)
      ? root.accounts
      : Array.isArray(root.list)
        ? root.list
        : Array.isArray(root.resources)
          ? root.resources
          : Array.isArray(root.Resources)
            ? root.Resources
            : [];
  if (!arr.length) return null;
  let remaining = 0;
  let total = 0;
  let planRem = 0;
  let addonRem = 0;
  let rewardRem = 0;
  let resetAt = "";
  let matched = 0;
  const packages = [];
  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    const isCycle = item.CycleCapacityRemain !== undefined && item.CycleCapacityRemain !== null && item.CycleCapacityRemain !== "";
    const rem = isCycle
      ? wbNum(item.CycleCapacityRemain)
      : wbNum(item.CapacityRemain ?? item.remain ?? item.remaining);
    if (rem === null) continue;
    matched += 1;
    remaining += rem;
    const cap = isCycle
      ? wbNum(item.CycleCapacitySize ?? item.CapacitySize)
      : wbNum(item.CapacitySize ?? item.total);
    if (cap !== null) total += cap;
    const typeHint = String(item.PackageName || item.ResourceType || item.type || item.name || "").toLowerCase();
    if (/reward|bonus|gift|奖励|赠送/.test(typeHint)) rewardRem += rem;
    else if (/addon|add-on|extra|purchase|加购|补充/.test(typeHint)) addonRem += rem;
    else planRem += rem;
    const itemReset = item.CycleEndTime || item.ExpireTime || item.nextResetTime || "";
    const itemExpIso = itemReset ? normalizeResetEpochToIso(itemReset) : "";
    if (!resetAt && itemExpIso) resetAt = itemExpIso;
    packages.push({
      name: String(item.PackageName || item.name || item.ResourceType || "积分包").trim(),
      remaining: rem,
      total: cap,
      expiresAt: itemExpIso || null,
    });
  }
  if (!matched) return null;
  return {
    plan: "WorkBuddy",
    credits: {
      remaining,
      total: total > 0 ? total : null,
      unit: "积分",
      breakdown: { plan: planRem, addon: addonRem, reward: rewardRem },
    },
    packages: packages.length ? packages : null,
    resetAt,
  };
}

export async function fetchWorkBuddyCredits(token, { region = "cn", baseUrl = "", fetchImpl = fetch } = {}) {
  const cleanTok = String(token || "").trim();
  if (!cleanTok) return { ok: false, error: "缺少 WorkBuddy 登录凭证" };
  const isIntl = region === "intl" || /workbuddy\.ai/i.test(String(baseUrl || ""));
  const endpoint = String(baseUrl || "").trim().replace(/\/+$/, "") || (isIntl ? WORKBUDDY_ENDPOINTS.intl : WORKBUDDY_ENDPOINTS.cn);
  const url = isIntl
    ? `${endpoint}/v2/billing/meter/get-user-resource`
    : `${endpoint}/billing/meter/get-user-resource-summary`;
  const reqBody = isIntl
    ? { PageNumber: 1, PageSize: 100, ProductCode: "p_tcaca", Status: [0, 3] }
    : {};
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cleanTok}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(reqBody),
      signal: AbortSignal.timeout(10000),
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: "登录态已过期或无权限（HTTP " + res.status + "），请重新粘贴 WorkBuddy Access Token" };
    }
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = await res.json();
    const parsed = isIntl ? parseWorkBuddyResources(data) : parseWorkBuddySummary(data);
    if (!parsed) return { ok: false, error: "接口已连通，但未解析出积分字段" };
    return { ok: true, region: isIntl ? "intl" : "cn", ...parsed };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 80) };
  }
}

function unifiedRecordToThrottledSnapshot(provider, account, rec, th) {
  const wins = Array.isArray(rec?.windows) ? rec.windows : [];
  const balWin = wins.find((w) => w.kind === "balance");
  const credWin = wins.find((w) => w.kind === "credits_pool");
  const hasFt = Boolean(rec?.freeTier && Number(rec.freeTier.totalModels) > 0);
  const isBailianApiKeyOk = provider?.id === "bailian-api"
    && Boolean(account?.hasKey || getAccountSecret(account?.authRef))
    && rec?.status === "ok";
  return {
    providerId: provider.id,
    accountId: account.id,
    ...(rec?.accountLabel ? { accountLabel: rec.accountLabel } : {}),
    plan: rec?.plan || account.plan || "",
    windows: wins.filter((w) => w.kind !== "balance").map((w) => enrichWindowPace({
      label: w.label,
      usedPercent: w.usedPercent,
      remaining: w.remaining,
      total: w.total,
      unit: w.unit,
      resetAt: w.resetAt,
      kind: w.kind,
    })),
    balance: balWin ? { amount: balWin.remaining, currency: String(balWin.unit || "usd").toUpperCase() } : null,
    ...(credWin ? {
      credits: {
        remaining: credWin.remaining,
        total: credWin.total,
        unit: "积分",
        ...(credWin.expiresAt ? { expiresAt: credWin.expiresAt } : {}),
        ...(credWin.resetAt ? { resetAt: credWin.resetAt } : {}),
      },
    } : {}),
    ...(hasFt ? {
      freeTier: rec.freeTier,
      freeTierStatus: rec?.status === "ok" ? "ok" : (rec?.status || "ok"),
      freeTierUpdatedAt: rec?.updatedAt || null,
    } : {}),
    ...(isBailianApiKeyOk ? {
      keyConnected: true,
      keyStatus: "connected",
      keyNote: "Key 连通有效（按量余额官方未开放 API 查询，请去百炼控制台查看）",
    } : {}),
    source: rec?.source || "local_cache",
    status: rec?.status || "ok",
    errorCode: rec?.errorCode || null,
    stale: Boolean(rec?.stale),
    updatedAt: rec?.updatedAt || null,
    note: rec?.statusMessage || "",
    throttled: true,
    throttleReason: th.reason,
    retryAfterMs: th.retryAfterMs || 0,
    unifiedRecord: rec,
  };
}

export function getCachedProviderSnapshot(provider, account) {
  if (!isUnifiedQuotaEngineEnabled() || !provider?.id) return null;
  const pid = String(provider.id).trim().toLowerCase();
  const aid = account?.id || `${pid}-main`;
  const rec = defaultQuotaEngine.getCachedRecord(pid, aid);
  if (!rec) return null;
  const hasMetrics = (Array.isArray(rec.windows) && rec.windows.length > 0)
    || Boolean(rec.freeTier && rec.freeTier.totalModels > 0)
    || rec.status === "ok"
    || Boolean(rec.updatedAt);
  if (!hasMetrics) return null;
  const snap = unifiedRecordToThrottledSnapshot(provider, account || { id: aid }, rec, {
    reason: "cached_only",
    retryAfterMs: 0,
  });
  return {
    ...snap,
    throttled: false,
    throttleReason: "",
    cached: true,
  };
}

// --- Trae CN Read-Only Credits Adapter (Exception: memory-only tc envelope decrypt, no refreshToken) ---
// Static salt constants & tc envelope algorithm from MIT-licensed marsma-101/dsh-trae-connect (credentials.js).
const TRAE_STORAGE_KEY = "iCubeAuthInfo://icube.cloudide";
const TRAE_CN_USAGE_URL = "https://api.trae.cn/trae/api/v2/pay/web_user_ent_usage";
const TRAE_SALT_A = Buffer.from([
  82, 9, 106, 213, 48, 54, 165, 56, 191, 64, 163, 158, 129, 243, 215, 251,
  124, 227, 57, 130, 155, 47, 255, 135, 52, 142, 67, 68, 196, 222, 233, 203,
  84, 123, 148, 50, 166, 194, 35, 61, 238, 76, 149, 11, 66, 250, 195, 78,
  8, 46, 161, 102, 40, 217, 36, 178, 118, 91, 162, 73, 109, 139, 209, 37,
]);
const TRAE_SALT_B = Buffer.from([
  31, 221, 168, 51, 136, 7, 199, 49, 177, 18, 16, 89, 39, 128, 236, 95,
  96, 81, 127, 169, 25, 181, 74, 13, 45, 229, 122, 159, 147, 201, 156, 239,
  160, 224, 59, 77, 174, 42, 245, 176, 200, 235, 187, 60, 131, 83, 153, 97,
  23, 43, 4, 126, 186, 119, 214, 38, 225, 105, 20, 99, 85, 33, 12, 125,
]);

function traeXorSalt(a, b) {
  const out = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i += 1) out[i] = a[i] ^ b[i];
  return out;
}

export function decryptTraeStorageValue(base64Value) {
  const raw = String(base64Value ?? "").trim();
  if (!raw) throw new Error("trae: empty storage value");
  if (raw.startsWith("{")) return raw;
  const buffer = Buffer.from(raw, "base64");
  if (buffer.length < 38 + 64) throw new Error("trae: tc envelope too short");
  const header = buffer.subarray(0, 6);
  const isTc = header[0] === 0x74 && header[1] === 0x63
    && header[2] === 0x05 && header[3] === 0x10 && header[4] === 0x00 && header[5] === 0x00;
  const isPrivate = header[0] === 18 && header[1] === 57 && header[2] === 32
    && header[3] === 32 && header[4] === 2 && header[5] === 3;
  if (!isTc && !isPrivate) {
    throw new Error("trae: unknown encryption header");
  }
  const random = buffer.subarray(6, 38);
  const encrypted = buffer.subarray(38);
  const salt = traeXorSalt(TRAE_SALT_A, TRAE_SALT_B);
  const hashOfRandom = createHash("sha512").update(random).digest();
  const finalHash = createHash("sha512").update(Buffer.concat([hashOfRandom, salt])).digest();
  const key = finalHash.subarray(0, 16);
  const iv = finalHash.subarray(16, 32);
  const decipher = createDecipheriv("aes-128-cbc", key, iv);
  decipher.setAutoPadding(false);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  const storedHash = decrypted.subarray(0, 64);
  let body = decrypted.subarray(64);
  const pad = body[body.length - 1];
  if (pad >= 1 && pad <= 16 && body.length > pad) {
    let valid = true;
    for (let i = body.length - pad; i < body.length; i += 1) {
      if (body[i] !== pad) { valid = false; break; }
    }
    if (valid) body = body.subarray(0, body.length - pad);
  }
  const computed = createHash("sha512").update(body).digest();
  if (!storedHash.equals(computed)) throw new Error("trae: credential hash verification failed");
  return body.toString("utf8");
}

function parseTraeExpiryMs(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return n < 1e12 ? n * 1000 : n;
  const ms = Date.parse(String(raw).trim());
  return Number.isFinite(ms) ? ms : null;
}

export function getTraeCnStoragePaths({ homeOverride = "", envOverride = null, platformOverride = "" } = {}) {
  const platform = platformOverride || process.platform;
  const env = envOverride || process.env;
  const h = homeOverride || homeDir({ platform, env });
  const dirs = ["Trae CN", "TRAE SOLO CN"];
  if (platform === "win32") {
    const appData = String(env.APPDATA || path.join(h, "AppData", "Roaming"));
    return dirs.map((d) => path.join(appData, d, "User", "globalStorage", "storage.json"));
  }
  if (platform === "darwin") {
    return dirs.map((d) => path.join(h, "Library", "Application Support", d, "User", "globalStorage", "storage.json"));
  }
  const xdgConfig = String(env.XDG_CONFIG_HOME || path.join(h, ".config"));
  return dirs.map((d) => path.join(xdgConfig, d, "User", "globalStorage", "storage.json"));
}

export function readTraeCnLocalAuth({ storagePath = "", homeOverride = "", envOverride = null, platformOverride = "", nowMs = Date.now() } = {}) {
  const candidates = storagePath
    ? [storagePath]
    : getTraeCnStoragePaths({ homeOverride, envOverride, platformOverride });
  for (const p of candidates) {
    if (!p || !fs.existsSync(p)) continue;
    let storage;
    try {
      storage = JSON.parse(fs.readFileSync(p, "utf8"));
    } catch {
      continue;
    }
    const rawVal = storage?.[TRAE_STORAGE_KEY];
    if (typeof rawVal !== "string" || !rawVal.trim()) continue;
    let auth;
    try {
      const plain = decryptTraeStorageValue(rawVal);
      auth = JSON.parse(plain);
    } catch {
      return { found: true, decryptFailed: true, expired: false, token: "", userId: "", accountLabel: "", region: "cn", path: p };
    }
    if (!auth || typeof auth !== "object") {
      return { found: true, decryptFailed: true, expired: false, token: "", userId: "", accountLabel: "", region: "cn", path: p };
    }
    const host = String(auth.host || "").trim();
    const region = String(auth.userRegion || "").trim().toUpperCase();
    // International Trae (SG / trae.ai) is intentionally excluded; CN only.
    if (/trae\.ai/i.test(host) || (region && region !== "CN")) {
      continue;
    }
    const userId = String(auth.userId || auth.account?.userId || auth.account?.uid || "").trim();
    const accountLabel = String(
      auth.account?.username || auth.account?.nickname || auth.account?.email || auth.account?.mobile || auth.account?.name || "",
    ).trim();
    const expiryMs = parseTraeExpiryMs(auth.expiredAt);
    const expired = expiryMs !== null && expiryMs <= nowMs;
    const token = !expired && typeof auth.token === "string" ? auth.token.trim() : "";
    // Deliberately never reads or returns refreshToken / refreshExpiredAt.
    return {
      found: true,
      decryptFailed: false,
      expired: expired || !token,
      token,
      userId,
      accountLabel,
      region: "cn",
      path: p,
    };
  }
  return { found: false, decryptFailed: false, expired: false, token: "", userId: "", accountLabel: "", region: "cn", path: "" };
}

export function readTraeCnLocalMeta(opts = {}) {
  const res = readTraeCnLocalAuth(opts);
  return {
    found: res.found,
    decryptFailed: res.decryptFailed,
    expired: res.expired,
    userId: res.userId,
    accountLabel: res.accountLabel,
    region: res.region,
    path: res.path,
  };
}

export function parseTraeCnUsage(payload) {
  if (!payload || typeof payload !== "object") return null;
  const root = (payload.data && typeof payload.data === "object" && (
    payload.data.total_balance !== undefined
    || payload.data.total_quota !== undefined
    || Array.isArray(payload.data.credit_category_summaries)
  ))
    ? payload.data
    : ((payload.result && typeof payload.result === "object" && (
      payload.result.total_balance !== undefined
      || payload.result.total_quota !== undefined
      || Array.isArray(payload.result.credit_category_summaries)
    ))
      ? payload.result
      : payload);

  const remRaw = Number(root.total_balance);
  const totRaw = Number(root.total_quota);
  if (!Number.isFinite(remRaw) && !Number.isFinite(totRaw)) return null;

  const round2 = (v) => Math.round(v * 100) / 100;
  const remaining = Number.isFinite(remRaw) ? Math.max(0, round2(remRaw)) : 0;
  const total = Number.isFinite(totRaw) && totRaw > 0 ? round2(totRaw) : null;
  const usedPercent = total && total > 0
    ? clampPct(((total - remaining) / total) * 100)
    : null;

  const categories = Array.isArray(root.credit_category_summaries) ? root.credit_category_summaries : [];
  let minExpireMs = null;
  let earliestExpiringFromCat = 0;
  const packages = [];

  for (const cat of categories) {
    if (!cat || typeof cat !== "object") continue;
    const catRem = Number(cat.remaining_credits);
    const catTot = Number(cat.quota_credits);
    const rawExp = Number(cat.earliest_expire_time_ms);
    const expMs = Number.isFinite(rawExp) && rawExp > 0 ? (rawExp < 1e12 ? rawExp * 1000 : rawExp) : null;
    const expCredits = Number(cat.earliest_expiring_credits);
    if (expMs !== null) {
      if (minExpireMs === null || expMs < minExpireMs) {
        minExpireMs = expMs;
        earliestExpiringFromCat = Number.isFinite(expCredits) && expCredits > 0 ? expCredits : 0;
      } else if (expMs === minExpireMs && Number.isFinite(expCredits) && expCredits > 0) {
        earliestExpiringFromCat += expCredits;
      }
    }
    if (Number.isFinite(catRem) && catRem > 0) {
      const catName = String(cat.category_name || cat.name || cat.category || "积分包").trim();
      packages.push({
        name: catName,
        remaining: round2(catRem),
        ...(Number.isFinite(catTot) && catTot > 0 ? { total: round2(catTot) } : {}),
        ...(expMs !== null ? { expiresAt: new Date(expMs).toISOString() } : {}),
      });
    }
  }

  const earliestExpireAt = minExpireMs !== null ? new Date(minExpireMs).toISOString() : null;
  const topExpiringSoon = Number(root.expiring_soon_credits);
  const expiringSoonCredits = Number.isFinite(topExpiringSoon) && topExpiringSoon > 0
    ? round2(topExpiringSoon)
    : (earliestExpiringFromCat > 0 ? round2(earliestExpiringFromCat) : 0);

  const credits = {
    remaining,
    ...(total !== null ? { total } : {}),
    unit: "积分",
    ...(earliestExpireAt ? { expiresAt: earliestExpireAt } : {}),
    ...(expiringSoonCredits > 0 ? { expiringSoonCredits } : {}),
    ...(packages.length ? { packages } : {}),
  };

  const windows = total !== null
    ? [{
        label: "套餐积分",
        kind: "credits_pool",
        usedPercent,
        remaining,
        total,
        unit: "credits",
        resetAt: earliestExpireAt || "",
        expiresAt: earliestExpireAt || "",
      }]
    : [];

  return {
    plan: root.is_credits_billing ? "积分版" : "国内版",
    credits,
    windows,
    packages,
    earliestExpireAt,
    expiringSoonCredits,
  };
}

export async function fetchQuota(provider, account, fetchImpl = fetch, hooks = undefined, options = {}) {
  const useUnified = isUnifiedQuotaEngineEnabled();
  const pid = String(provider?.id || "").trim().toLowerCase();
  const prevUnified = useUnified ? defaultQuotaEngine.getCachedRecord(pid, account?.id) : null;
  const meta = PROVIDER_CHANNEL_META[pid] || {};
  const auto = Boolean(options?.auto);
  const force = options?.force !== undefined ? Boolean(options.force) : !auto;
  const reason = String(options?.reason || "");

  // Local login switched to another account: preserve last-good data and pause sync without erroring.
  if (account?.pausedBySwitch === true) {
    const pausedRecord = applyErrorTransition(prevUnified, "account_switched", {
      providerId: pid,
      accountId: account?.id || `${pid}-main`,
      accountLabel: account?.label || "主账号",
      source: prevUnified?.source || meta.source || "local_cache",
      toolName: meta.toolName || provider?.name || pid,
    });
    if (useUnified) defaultQuotaEngine.putRecord(pausedRecord);
    const preserved = unifiedRecordToThrottledSnapshot(provider, account, pausedRecord, { reason: "account_switched", retryAfterMs: 0 });
    return {
      ...preserved,
      throttled: false,
      throttleReason: "",
      retryAfterMs: 0,
      pausedBySwitch: true,
      status: "paused_switched",
      errorCode: "account_switched",
      stale: Boolean(pausedRecord.stale),
      note: "本机已切换其他账号 · 已暂停同步",
      unifiedRecord: pausedRecord,
    };
  }

  // Respect per-provider, per-account unofficial channel switch before making any request.
  // Exception 1: WorkBuddy C-route panel sync (workbuddySync) is local read-only AX (5x rule) and does NOT hit any unofficial API.
  // Exception 2: Plan-window providers with a user-configured official API Key use the official key channel.
  // Exception 3: bailian-api with a configured API Key still runs its official Key connectivity probe while keeping bl CLI free-tier strictly gated by the unofficial switch.
  const hasWorkBuddyPanelSync = (pid === "workbuddy" || pid === "workbuddy-intl") && Boolean(sanitizeWorkBuddyPanelSync(account?.workbuddySync));
  const hasOfficialPlanKey = (pid === "zcode" || pid === "zhipu-coding" || pid === "kimi-code" || pid === "kimi-code-intl" || pid === "minimax-plan" || pid === "minimax-plan-intl") && Boolean(getAccountSecret(account?.authRef));
  const hasBailianApiKey = pid === "bailian-api" && Boolean(getAccountSecret(account?.authRef));
  if (useUnified && meta.toggleable && !defaultQuotaEngine.isChannelEnabled(pid, account?.id) && !hasWorkBuddyPanelSync && !hasOfficialPlanKey && !hasBailianApiKey) {
    const disabledRecord = applyErrorTransition(prevUnified, "channel_disabled", {
      providerId: pid,
      accountId: account?.id || `${pid}-main`,
      accountLabel: account?.label || "主账号",
      source: meta.source || "unofficial",
      toolName: meta.toolName || provider?.name || pid,
    });
    defaultQuotaEngine.putRecord(disabledRecord);
    const preserved = unifiedRecordToThrottledSnapshot(provider, account, disabledRecord, { reason: "channel_disabled", retryAfterMs: 0 });
    return {
      ...preserved,
      throttled: false,
      throttleReason: "",
      retryAfterMs: 0,
      source: meta.source || "unofficial",
      status: "disabled",
      errorCode: "channel_disabled",
      stale: Boolean(disabledRecord.stale),
      note: disabledRecord.statusMessage,
      unifiedRecord: disabledRecord,
    };
  }

  // Server-side throttle, 429 exponential backoff, and 401/403 auto-pause for background/auto refreshes
  if (useUnified && !force) {
    const th = defaultQuotaEngine.checkThrottle(pid, account?.id, { force: false, reason });
    if (!th.allowed) {
      if (th.cachedRecord) {
        return unifiedRecordToThrottledSnapshot(provider, account, th.cachedRecord, th);
      }
      if (th.reason === "rate_limited") {
        const rlRec = applyErrorTransition(prevUnified, "rate_limited", {
          providerId: pid,
          accountId: account?.id || `${pid}-main`,
          accountLabel: account?.label || "主账号",
          source: meta.source || "official",
          toolName: meta.toolName || provider?.name || pid,
        });
        return unifiedRecordToThrottledSnapshot(provider, account, rlRec, th);
      }
    }
  }

  const rawResult = await fetchQuotaCore(provider, account, fetchImpl, hooks, { ...options, prevUnified });
  if (!useUnified) return rawResult;

  // Redact any accidental credential tokens in error/note strings before persisting or returning
  const safeResult = {
    ...rawResult,
    ...(rawResult.error ? { error: redactSensitiveText(rawResult.error) } : {}),
    ...(rawResult.note ? { note: redactSensitiveText(rawResult.note) } : {}),
  };
  const unifiedRecord = legacySnapshotToUnifiedRecord(provider, account, safeResult, {
    prevRecord: prevUnified,
    channelEnabled: defaultQuotaEngine.isChannelEnabled(pid, account?.id),
  });
  defaultQuotaEngine.recordThrottleOutcome(pid, unifiedRecord, { accountId: account?.id });
  defaultQuotaEngine.putRecord(unifiedRecord);
  try {
    recordQuotaSnapshotSample({
      provider: pid,
      accountId: account?.id || `${pid}-main`,
      accountLabel: safeResult.accountLabel || account?.label || "",
      status: safeResult.status || unifiedRecord.status || "",
      source: safeResult.source || meta.source || "",
      snapshot: safeResult,
    });
  } catch {
    // non-fatal: never interrupt quota fetch
  }
  const hasFreshMetrics = (Array.isArray(safeResult.windows) && safeResult.windows.length > 0)
    || (safeResult.balance && safeResult.balance.amount !== null && safeResult.balance.amount !== undefined)
    || (safeResult.credits && Number.isFinite(Number(safeResult.credits.remaining)))
    || Boolean(safeResult.freeTier && safeResult.freeTier.totalModels > 0);
  const hasPreservedUnified = (Array.isArray(unifiedRecord.windows) && unifiedRecord.windows.length > 0)
    || Boolean(unifiedRecord.freeTier && unifiedRecord.freeTier.totalModels > 0);
  if (!hasFreshMetrics && unifiedRecord.stale && hasPreservedUnified) {
    const preserved = unifiedRecordToThrottledSnapshot(provider, account, unifiedRecord, { reason: unifiedRecord.errorCode || "", retryAfterMs: 0 });
    return {
      ...safeResult,
      plan: safeResult.plan || preserved.plan,
      ...(preserved.accountLabel && !safeResult.accountLabel ? { accountLabel: preserved.accountLabel } : {}),
      windows: preserved.windows,
      balance: safeResult.balance || preserved.balance,
      ...(preserved.credits && !safeResult.credits ? { credits: preserved.credits } : {}),
      ...(preserved.freeTier && !safeResult.freeTier ? { freeTier: preserved.freeTier } : {}),
      updatedAt: preserved.updatedAt || safeResult.updatedAt,
      stale: true,
      unifiedRecord,
    };
  }
  return {
    ...safeResult,
    unifiedRecord,
  };
}

async function fetchQuotaCore(provider, account, fetchImpl = fetch, hooks = undefined, options = {}) {
  const finalize = (snap) => {
    const enriched = {
      ...snap,
      windows: Array.isArray(snap.windows) ? snap.windows.map((w) => enrichWindowPace(w)) : [],
    };
    recordQuotaHistory(enriched);
    return enriched;
  };
  const base = { providerId: provider.id, accountId: account.id, plan: account.plan || "", windows: [], balance: null, updatedAt: new Date().toISOString() };
  const pid = String(provider.id || "").trim().toLowerCase();
  if (provider.adapter === "gemini_existing") {
    return { ...base, source: "gemini_existing", note: "Gemini 账号与双周期额度见上方主面板" };
  }
  // Muse personal desktop app: read-only macOS Accessibility sync from Muse.app Settings -> Usage (no guessed numbers)
  if (pid === "muse" || provider.adapter === "muse_app") {
    const ms = sanitizeMuseSync(account?.museSync);
    if (ms) {
      return finalize({
        ...base,
        plan: account.plan || "Muse 个人版",
        source: "muse_app_ax",
        updatedAt: ms.syncedAt || base.updatedAt,
        note: "Muse.app 设置页无障碍同步",
        windows: [{
          label: ms.label || "周限额",
          usedPercent: ms.usedPercent,
          resetAt: ms.resetAt || "",
          resetLabel: ms.resetLabel || "",
          spanMs: 7 * 86400 * 1000,
        }],
      });
    }
    return {
      ...base,
      source: "muse_app_ax",
      status: "not_logged_in",
      note: "打开 Muse.app 设置页或点击「同步 Muse.app」读取周限额（不显示猜测数字）",
    };
  }
  // B3: Unavailable providers never call deprecated APIs and never show guessed numbers
  if (UNAVAILABLE_PROVIDER_IDS.has(pid) || provider.adapter === "unavailable") {
    return {
      ...base,
      source: "unavailable",
      status: "unavailable",
      note: "这家查不到额度，cooperation 不显示猜测数字。",
    };
  }
  // B7: Bailian Plan (CN uses shared unofficial `bl` CLI switch; Alibaba Cloud INTL stays independent official CLI)
  if (pid === "bailian-plan" || pid === "bailian-intl") {
    const isBailianIntl = pid === "bailian-intl";
    const bailianSource = isBailianIntl ? "official" : "unofficial";
    const blBin = hooks?.blBin || (process.env.GC_PROVIDERS_DIR ? "" : findCliBinaryInPath("bl"));
    if (!blBin) {
      return {
        ...base,
        source: bailianSource,
        status: "not_installed",
        note: isBailianIntl
          ? "未安装阿里云百炼 CLI：请执行 npm i -g bailian-cli 并登录国际站（bl auth login --console）后自动读取额度（套餐 API Key 无法查询额度）。"
          : "未安装阿里云百炼 CLI：请执行 npm i -g bailian-cli 并运行 bl auth login --console 后自动读取额度（套餐 API Key 无法查询额度）。",
      };
    }
    const runBl = typeof hooks?.execBl === "function"
      ? hooks.execBl
      : async (args) => execFileAsync(blBin, args, { timeout: 8000, maxBuffer: 512 * 1024 });

    let detectedAccountLabel = (account?.label && account.label !== "主账号") ? account.label : "";
    if (!detectedAccountLabel) {
      try {
        const { stdout: authOut } = await runBl(["auth", "status", "--output", "json"]);
        const authInfo = parseBailianAuthStatusOutput(authOut);
        if (authInfo.accountLabel) detectedAccountLabel = authInfo.accountLabel;
      } catch {}
    }
    if (!detectedAccountLabel) {
      detectedAccountLabel = readBailianLocalAccountLabel({ homeOverride: hooks?.homeOverride });
    }

    const allWindows = [];
    let detectedPlan = "";
    let sawEmpty = false;
    let sawAuthExpired = false;
    let sawBroken = false;
    for (const [subcmd, labelHint] of [["coding-plan", "Coding Plan"], ["token-plan", "Token Plan"]]) {
      try {
        const { stdout } = await runBl(["usage", subcmd, "--output", "json"]);
        const parsed = parseBailianUsageOutput(stdout, labelHint);
        if (!parsed) {
          sawBroken = true;
        } else if (parsed.empty) {
          sawEmpty = true;
        } else {
          if (!detectedPlan && parsed.plan) detectedPlan = parsed.plan;
          for (const w of parsed.windows) {
            if (!allWindows.some((x) => x.label === w.label)) allWindows.push(w);
          }
        }
      } catch (err) {
        const msg = String(err?.stderr || err?.message || "");
        if (/expired|unauthorized|not logged in|login|auth|401|403/i.test(msg)) {
          sawAuthExpired = true;
        } else {
          sawBroken = true;
        }
      }
    }
    if (allWindows.length) {
      return finalize({
        ...base,
        ...(detectedAccountLabel ? { accountLabel: detectedAccountLabel } : {}),
        plan: base.plan || detectedPlan || (isBailianIntl ? "百炼国际站套餐" : "百炼套餐"),
        windows: allWindows,
        source: bailianSource,
        note: isBailianIntl ? "阿里云百炼国际站官方 CLI（bl usage）" : "阿里云百炼本机 CLI（bl usage · 非官方通道）",
      });
    }
    if (sawAuthExpired) {
      return {
        ...base,
        ...(detectedAccountLabel ? { accountLabel: detectedAccountLabel } : {}),
        source: bailianSource,
        error: "HTTP 401",
        note: "百炼 CLI 会话已过期，请在终端重新运行 bl auth login --console 后自动恢复。",
      };
    }
    if (sawEmpty) {
      return {
        ...base,
        ...(detectedAccountLabel ? { accountLabel: detectedAccountLabel } : {}),
        source: bailianSource,
        status: "not_logged_in",
        note: "当前百炼账号未订阅 Coding Plan / Token Plan（官方未返回该窗口）。",
      };
    }
    return {
      ...base,
      ...(detectedAccountLabel ? { accountLabel: detectedAccountLabel } : {}),
      source: bailianSource,
      status: sawBroken ? "channel_invalid" : "not_logged_in",
      ...(sawBroken ? { error: "输出格式变化" } : {}),
      note: sawBroken ? "百炼 CLI 输出格式变化，官方未返回该窗口。" : "请运行 bl auth login --console 登录后自动读取额度。",
    };
  }
  // Bailian Pay-as-you-go API (`bailian-api`): TWO separate pools on the same card —
  //   (1) Free Tier via local `bl` CLI (unofficial channel, per-account default OFF, 360s 2x interval, never mixes with pay-as-you-go)
  //   (2) Pay-as-you-go API Key connectivity status (existing official /compatible-mode/v1/models probe)
  if (pid === "bailian-api") {
    const prevUnified = options?.prevUnified || null;
    const prevFreeTier = prevUnified?.freeTier && prevUnified.freeTier.totalModels > 0 ? prevUnified.freeTier : null;
    const key = getAccountSecret(account?.authRef);
    let keyConnected = false;
    let keyStatus = key ? "unknown" : "not_configured";
    let keyNote = key ? "" : "未配置按量 API Key（仅用于模型调用与连通检测，API Key 无法查询额度）";
    let keyBalance = null;
    if (key) {
      try {
        const probeUrl = balanceUrl(provider, key);
        const res = await fetchImpl(probeUrl, {
          headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
          signal: AbortSignal.timeout(8000),
        });
        if (res.status === 401 || res.status === 403) {
          keyStatus = "invalid";
          keyNote = `按量 API Key 无效或已过期（HTTP ${res.status}）`;
        } else if (!res.ok) {
          keyStatus = "error";
          keyNote = `按量 API Key 连通检测失败（HTTP ${res.status}）`;
        } else {
          const data = await res.json().catch(() => ({}));
          keyConnected = true;
          keyStatus = "connected";
          keyBalance = parseBalance(pid, data);
          keyNote = "Key 连通有效（按量余额官方未开放 API 查询，请去百炼控制台查看）";
        }
      } catch (e) {
        keyStatus = "error";
        keyNote = `按量 API Key 连通检测失败：${String(e?.message || e).slice(0, 80)}`;
      }
    }

    const freeTierChannelOn = defaultQuotaEngine.isChannelEnabled("bailian-api", account?.id);
    let freeTier = null;
    let freeTierStatus = "disabled";
    let freeTierNote = "非官方通道未开启（开启后经本机 bl CLI 读取免费额度，360 秒级刷新）";
    let freeTierStale = false;
    let freeTierUpdatedAt = null;
    let detectedAccountLabel = (account?.label && account.label !== "主账号") ? account.label : "";

    if (!freeTierChannelOn) {
      if (prevFreeTier) {
        freeTier = prevFreeTier;
        freeTierStale = true;
        freeTierUpdatedAt = prevUnified?.updatedAt || null;
        freeTierNote = "非官方通道已关闭，已保留上次同步的免费额度数据。";
      }
    } else {
      const blBin = hooks?.blBin || (process.env.GC_PROVIDERS_DIR ? "" : findCliBinaryInPath("bl"));
      if (!blBin) {
        freeTierStatus = "not_installed";
        freeTierNote = "未安装阿里云百炼 CLI（bl）：请执行 npm i -g bailian-cli 安装，再运行 bl auth login --oauth（或 --console）登录后读取免费额度。";
      } else {
        const runBl = typeof hooks?.execBl === "function"
          ? hooks.execBl
          : async (args) => execFileAsync(blBin, args, { timeout: 8000, maxBuffer: 1024 * 1024 });
        let sawNotLoggedIn = false;
        let sawAuthExpired = false;
        let sawEmpty = false;
        let sawBroken = false;
        try {
          const { stdout: authOut } = await runBl(["auth", "status", "--output", "json"]);
          const authInfo = parseBailianAuthStatusOutput(authOut);
          if (authInfo.accountLabel) detectedAccountLabel = authInfo.accountLabel;
          if (authInfo.expired) sawAuthExpired = true;
          else if (authInfo.loggedIn === false) sawNotLoggedIn = true;
        } catch (err) {
          const msg = String(err?.stderr || err?.message || "");
          if (/expired|401|403/i.test(msg)) sawAuthExpired = true;
          else if (/not\s+logged\s+in|未登录/i.test(msg)) sawNotLoggedIn = true;
        }
        if (!detectedAccountLabel) {
          detectedAccountLabel = readBailianLocalAccountLabel({ homeOverride: hooks?.homeOverride });
        }

        if (!sawAuthExpired && !sawNotLoggedIn) {
          for (const ftArgs of [
            ["benefit", "free-tier", "--all", "--output", "json"],
            ["benefit", "free-tier", "--output", "json"],
            ["usage", "free", "--output", "json"],
          ]) {
            try {
              const { stdout } = await runBl(ftArgs);
              const parsedFt = parseBailianFreeTierOutput(stdout);
              if (parsedFt && !parsedFt.empty && parsedFt.freeTier) {
                freeTier = parsedFt.freeTier;
                freeTierStatus = "ok";
                freeTierUpdatedAt = base.updatedAt;
                freeTierNote = freeTier.autoStopOffModels > 0
                  ? `免费额度（独立池 · ${freeTier.autoStopOffModels} 个模型未开启用完即停，可能转按量扣费 · 非官方 CLI 通道）`
                  : (freeTier.stopOnExhaust === false
                    ? "免费额度（独立池 · 未开启用完即停，可能转按量扣费 · 非官方 CLI 通道）"
                    : (freeTier.stopOnExhaust === true
                      ? "免费额度（独立池 · 用完即停不走按量扣费 · 非官方 CLI 通道）"
                      : "免费额度（独立池 · 不与按量 API 混算 · 非官方 CLI 通道）"));
                break;
              }
              if (parsedFt && parsedFt.empty) {
                sawEmpty = true;
                break;
              }
              sawBroken = true;
            } catch (err) {
              const msg = String(err?.stderr || err?.message || "");
              if (/expired|unauthorized|401|403/i.test(msg)) {
                sawAuthExpired = true;
                break;
              }
              if (/not\s+logged\s+in|未登录/i.test(msg)) {
                sawNotLoggedIn = true;
                break;
              }
              sawBroken = true;
            }
          }
        }

        if (!freeTier) {
          if (sawAuthExpired) {
            freeTierStatus = "login_expired";
            freeTierNote = "百炼 CLI 会话已过期，请在终端重新运行 bl auth login --oauth（或 --console）后自动恢复。";
            if (prevFreeTier) {
              freeTier = prevFreeTier;
              freeTierStale = true;
              freeTierUpdatedAt = prevUnified?.updatedAt || null;
            }
          } else if (sawNotLoggedIn) {
            freeTierStatus = "not_logged_in";
            freeTierNote = "已安装百炼 CLI（bl），但尚未登录：请在终端运行 bl auth login --oauth（或 --console）登录后刷新。";
          } else if (sawEmpty) {
            freeTierStatus = "empty";
            freeTierNote = "已登录百炼 CLI，当前账号未查询到可用免费额度。";
          } else if (sawBroken) {
            freeTierStatus = "channel_invalid";
            freeTierNote = "百炼 CLI 免费额度输出格式变化，已保留上次数据（如有）。";
            if (prevFreeTier) {
              freeTier = prevFreeTier;
              freeTierStale = true;
              freeTierUpdatedAt = prevUnified?.updatedAt || null;
            }
          }
        }
      }
    }

    const combinedNote = [freeTier && freeTierStatus === "ok" ? freeTierNote : "", keyNote].filter(Boolean).join(" · ") || freeTierNote;
    const effectiveStatus = freeTierStatus === "ok"
      ? "ok"
      : (freeTierStatus === "login_expired"
          ? "login_expired"
          : (keyConnected ? "ok" : freeTierStatus));

    const snap = {
      ...base,
      ...(detectedAccountLabel ? { accountLabel: detectedAccountLabel } : {}),
      plan: base.plan || "按量 API",
      windows: [],
      balance: keyBalance,
      keyConnected,
      keyStatus,
      keyNote,
      ...(freeTier ? { freeTier } : {}),
      freeTierStatus,
      freeTierNote,
      freeTierStale,
      ...(freeTierUpdatedAt ? { freeTierUpdatedAt } : {}),
      source: freeTierChannelOn ? "unofficial" : (keyConnected ? "balance_api" : "unofficial"),
      status: effectiveStatus,
      ...(freeTierStatus === "login_expired" ? { error: "HTTP 401", errorCode: "auth_expired" } : {}),
      ...(freeTierStale ? { stale: true, updatedAt: freeTierUpdatedAt || base.updatedAt } : {}),
      note: combinedNote,
    };
    return freeTier && freeTierStatus === "ok" ? finalize(snap) : snap;
  }
  if (pid === "trae") {
    const auth = hooks?.traeAuth || readTraeCnLocalAuth({
      storagePath: hooks?.traeStoragePath || "",
      homeOverride: hooks?.homeOverride || "",
      envOverride: hooks?.envOverride || null,
      platformOverride: hooks?.platformOverride || "",
    });
    if (!auth?.found) {
      return {
        ...base,
        source: "unofficial",
        status: "not_logged_in",
        note: "未检测到本机 Trae 国内版登录态，请先在 Trae 登录后刷新。",
      };
    }
    if (auth.decryptFailed || auth.expired || !auth.token) {
      return {
        ...base,
        source: "unofficial",
        error: "HTTP 401",
        errorCode: "auth_expired",
        note: auth.decryptFailed
          ? "Trae 登录态解密失败，去Trae重新登录后自动恢复。"
          : "登录已过期，去Trae重新登录后自动恢复。",
      };
    }
    try {
      const res = await fetchImpl(TRAE_CN_USAGE_URL, {
        method: "POST",
        headers: {
          Authorization: `Cloud-IDE-JWT ${auth.token}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: "{}",
        signal: AbortSignal.timeout(10000),
      });
      if (res.status === 401 || res.status === 403) {
        return {
          ...base,
          source: "unofficial",
          error: `HTTP ${res.status}`,
          errorCode: "auth_expired",
          note: "登录已过期，去Trae重新登录后自动恢复。",
        };
      }
      if (res.status === 429) {
        return { ...base, source: "unofficial", error: "HTTP 429", note: "Trae 积分查询触发限流，已自动退避。" };
      }
      if (!res.ok) {
        return { ...base, source: "unofficial", error: `HTTP ${res.status}`, note: `Trae 积分查询失败 HTTP ${res.status}` };
      }
      const data = await res.json();
      const bizCode = Number(data?.code);
      if (bizCode === 1001 || bizCode === 401 || bizCode === 403) {
        return {
          ...base,
          source: "unofficial",
          error: "HTTP 401",
          errorCode: "auth_expired",
          note: "登录已过期，去Trae重新登录后自动恢复。",
        };
      }
      const parsed = parseTraeCnUsage(data);
      if (!parsed) {
        return { ...base, source: "unofficial", error: "输出格式变化", note: "Trae 积分接口未返回预期字段" };
      }
      return finalize({
        ...base,
        ...(auth.accountLabel ? { accountLabel: auth.accountLabel } : {}),
        plan: base.plan || parsed.plan,
        windows: parsed.windows,
        credits: parsed.credits,
        ...(parsed.packages?.length ? { packages: parsed.packages } : {}),
        source: "unofficial",
        note: "Trae 国内版积分（非官方通道，令牌仅内存使用）",
      });
    } catch (e) {
      return { ...base, source: "unofficial", error: String(e?.message || e).slice(0, 80) };
    }
  }
  if (pid === "opencode-zen") {
    const auth = hooks?.zenAuth || readOpenCodeZenLocalAuth();
    if (!auth?.token) {
      return {
        ...base,
        source: "unofficial",
        status: "not_logged_in",
        note: "未检测到本机 OpenCode Console 登录态；请先在 OpenCode 登录后刷新。",
      };
    }
    if (!auth.orgId) {
      return {
        ...base,
        source: "unofficial",
        status: "not_logged_in",
        note: "未确定 OpenCode 当前组织（x-org-id）；请在 OpenCode 切换当前组织后重试。",
      };
    }
    const baseUrl = String(provider.baseUrl || "https://opencode.ai").replace(/\/+$/, "");
    try {
      const res = await fetchImpl(`${baseUrl}/console/api/billing/status`, {
        headers: {
          Authorization: `Bearer ${auth.token}`,
          "x-org-id": auth.orgId,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 401 || res.status === 403) {
        return {
          ...base,
          source: "unofficial",
          error: `HTTP ${res.status}`,
          note: "登录已过期，去OpenCode重新登录后自动恢复。",
        };
      }
      if (!res.ok) {
        return { ...base, source: "unofficial", error: `HTTP ${res.status}`, note: `OpenCode Zen 余额查询失败 HTTP ${res.status}` };
      }
      const parsed = parseOpenCodeZenBilling(await res.json());
      if (!parsed) {
        return { ...base, source: "unofficial", error: "输出格式变化", note: "OpenCode Zen 接口未返回 balanceMicroCents 字段" };
      }
      return finalize({
        ...base,
        plan: base.plan || parsed.plan,
        balance: parsed.balance,
        source: "unofficial",
        note: "OpenCode Zen 余额（非官方通道，本机只读引用）",
      });
    } catch (e) {
      return { ...base, source: "unofficial", error: String(e?.message || e).slice(0, 80) };
    }
  }
  if (pid === "supergrok") {
    const token = getAccountSecret(account?.authRef) || readSuperGrokLocalToken();
    if (!token) {
      return { ...base, source: "unofficial", status: "not_logged_in", note: "未检测到 ~/.grok/auth.json 本机登录态，请先登录后刷新。" };
    }
    const baseUrl = String(provider.baseUrl || "https://grok.com").replace(/\/+$/, "");
    try {
      const res = await fetchImpl(`${baseUrl}/rest/rate-limits`, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 401 || res.status === 403) {
        return { ...base, source: "unofficial", error: `HTTP ${res.status}`, note: "SuperGrok 登录已过期，请重新登录后自动恢复。" };
      }
      if (!res.ok) return { ...base, source: "unofficial", error: `HTTP ${res.status}`, note: `SuperGrok 查询失败 HTTP ${res.status}` };
      const parsed = parseSuperGrokQuota(await res.json());
      if (!parsed) return { ...base, source: "unofficial", error: "输出格式变化", note: "SuperGrok 接口未返回周限额字段" };
      return finalize({ ...base, plan: base.plan || parsed.plan, windows: parsed.windows, source: "unofficial", note: "SuperGrok 周池（非官方通道）" });
    } catch (e) {
      return { ...base, source: "unofficial", error: String(e?.message || e).slice(0, 80) };
    }
  }
  if (pid === "xai") {
    const rawKey = getAccountSecret(account?.authRef);
    const explicitTeamId = String(account?.teamId || provider?.teamId || "").trim();
    let teamId = explicitTeamId;
    let mgmtKey = rawKey;
    if (!teamId && rawKey && rawKey.includes(":")) {
      const idx = rawKey.indexOf(":");
      teamId = rawKey.slice(0, idx).trim();
      mgmtKey = rawKey.slice(idx + 1).trim();
    }
    if (!rawKey) {
      return { ...base, source: "official", status: "not_logged_in", note: "配置 xAI Management Key 与 Team ID 可查询团队余额（普通 API Key 钱包余额官方未提供查询）。" };
    }
    if (!teamId) {
      return { ...base, source: "unavailable", status: "unavailable", note: "普通 API Key 钱包余额官方未提供查询；如需查询团队余额，请提供 Team ID 与 Management Key（格式 teamId:managementKey）。" };
    }
    const mgmtBase = String(hooks?.xaiMgmtBase || "https://management-api.x.ai").replace(/\/+$/, "");
    try {
      const res = await fetchImpl(`${mgmtBase}/v1/billing/teams/${encodeURIComponent(teamId)}/prepaid/balance`, {
        headers: { Authorization: `Bearer ${mgmtKey}`, Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 401 || res.status === 403) {
        return { ...base, source: "official", error: `HTTP ${res.status}`, note: "xAI Management Key 无效或无团队账单权限。" };
      }
      if (!res.ok) return { ...base, source: "official", error: `HTTP ${res.status}`, note: `xAI 团队余额查询失败 HTTP ${res.status}` };
      const bal = parseXaiManagementBalance(await res.json());
      if (!bal) return { ...base, source: "official", error: "输出格式变化", note: "xAI Management API 未返回余额字段" };
      return finalize({ ...base, plan: base.plan || "xAI Team", balance: bal, source: "official", note: "xAI 官方 Management API 团队余额" });
    } catch (e) {
      return { ...base, source: "official", error: String(e?.message || e).slice(0, 80) };
    }
  }

  if (provider.adapter === "opencode_go" || pid === "opencode") {
    const vaultKey = getAccountSecret(account.authRef);
    const localHit = vaultKey ? { key: "", path: "" } : readOpenCodeLocalKey({ accountId: account.id });
    const key = vaultKey || localHit.key;
    if (!key) {
      return { ...base, plan: base.plan || "Go", source: "opencode_go", note: "粘贴 OpenCode Go API Key，或在本地执行 opencode auth login 后自动读取 5h / 7天 / 本月窗口" };
    }
    try {
      const r = await fetchOpenCodeGoQuota(key, fetchImpl, provider.baseUrl);
      if (!r.ok) {
        return {
          ...base,
          plan: base.plan || "Go",
          source: "opencode_go",
          error: r.error,
          note: `暂时无法获取额度：${r.error}`,
        };
      }
      return finalize({
        ...base,
        plan: base.plan || "Go",
        source: vaultKey ? "opencode_go" : "opencode_local",
        windows: r.windows,
        note: vaultKey ? "OpenCode Go 官方接口" : `已从 ${localHit.path.replace(homeDir(), "~")} 自动读取`,
      });
    } catch (e) {
      return {
        ...base,
        plan: base.plan || "Go",
        source: "opencode_go",
        error: String(e?.message || e).slice(0, 80),
        note: `暂时无法获取额度：${String(e?.message || e).slice(0, 80)}`,
      };
    }
  }

  if (provider.adapter === "local_auto" || provider.adapter === "manual") {
    if (pid === "workbuddy" || pid === "workbuddy-intl") {
      const vaultTok = getAccountSecret(account.authRef);
      const localWb = vaultTok ? { token: "", region: "", encrypted: false, loggedIn: false, loginMethod: "", accountType: "" } : readWorkBuddyLocalAuth();
      const wbToken = vaultTok || localWb.token;
      const explicitBase = String(provider.baseUrl || "").trim();
      const isIntl = pid === "workbuddy-intl" || /workbuddy\.ai/i.test(explicitBase) || /国际|intl/i.test(String(account.plan || "")) || localWb.region === "intl";
      const wbMeta = PROVIDER_CHANNEL_META[pid] || {};
      const channelOn = !isUnifiedQuotaEngineEnabled() || !wbMeta.toggleable || defaultQuotaEngine.isChannelEnabled(pid, account?.id);
      if (wbToken && channelOn) {
        const primaryRegion = isIntl ? "intl" : "cn";
        let wbRes = await fetchWorkBuddyCredits(wbToken, { region: primaryRegion, baseUrl: explicitBase, fetchImpl });
        // Auto-retry sibling region when user hasn't pinned an explicit baseUrl
        if (!wbRes.ok && !explicitBase && pid === "workbuddy") {
          const siblingRegion = primaryRegion === "intl" ? "cn" : "intl";
          const sibRes = await fetchWorkBuddyCredits(wbToken, { region: siblingRegion, fetchImpl });
          if (sibRes.ok) wbRes = sibRes;
        }
        if (wbRes.ok) {
          const wins = wbRes.credits?.total
            ? [{
                label: "套餐积分",
                usedPercent: clampPct(((wbRes.credits.total - wbRes.credits.remaining) / wbRes.credits.total) * 100),
                resetAt: wbRes.resetAt || "",
                remaining: wbRes.credits.remaining,
                total: wbRes.credits.total,
              }]
            : [];
          return finalize({
            ...base,
            plan: base.plan || wbRes.plan || (wbRes.region === "intl" ? "国际版" : "国内版"),
            windows: wins,
            credits: wbRes.credits,
            ...(Array.isArray(wbRes.packages) && wbRes.packages.length ? { packages: wbRes.packages } : {}),
            ...(Array.isArray(wbRes.freeModels) && wbRes.freeModels.length ? { freeModels: wbRes.freeModels } : {}),
            source: "workbuddy_api",
            note: vaultTok
              ? (wbRes.region === "intl" ? "Access Token · 国际版计费接口" : "Access Token · 国内版计费接口")
              : (wbRes.region === "intl" ? "本机登录 · 国际版计费接口" : "本机登录 · 国内版计费接口"),
          });
        }
        return {
          ...base,
          source: "workbuddy_api",
          error: wbRes.error,
          note: `WorkBuddy 积分查询失败：${wbRes.error}`,
        };
      }
      // C-route: WorkBuddy read-only credits panel AX sync (authoritative backend pool sum + consistency check)
      const wbPanel = sanitizeWorkBuddyPanelSync(account?.workbuddySync);
      if (wbPanel) {
        const creditsObj = {
          remaining: wbPanel.remaining,
          total: wbPanel.total,
          unit: "积分",
          ...(wbPanel.breakdown ? { breakdown: wbPanel.breakdown } : {}),
          ...(wbPanel.consistencyAdjusted ? { consistencyAdjusted: true } : {}),
          ...(wbPanel.syncAnomaly ? { syncAnomaly: true, syncAnomalyNote: wbPanel.syncAnomalyNote || "同步异常：已保留上次可信值" } : {}),
        };
        // Aggregate packages into two clear pools (套餐基础积分 + 平台奖励/加购积分) without ever back-calculating total from rounded %
        // Expired reward pools are excluded so they stop showing once past expiresAt.
        const nowMs = Date.now();
        const poolMap = new Map();
        for (const pk of wbPanel.packages || []) {
          const poolKey = pk.pool === "plan" || /套餐基础/.test(pk.name) ? "plan" : "reward";
          if (poolKey === "reward" && isWorkBuddyPoolExpired(pk.expiresAt, nowMs)) continue;
          const cur = poolMap.get(poolKey) || {
            label: poolKey === "plan" ? "套餐基础积分" : "平台奖励/加购积分",
            pool: poolKey,
            remaining: 0,
            total: 0,
            hasAllTotals: true,
            used: 0,
            hasAllUsed: true,
            resetAt: "",
            fallbackPct: null,
          };
          cur.remaining = Math.round((cur.remaining + pk.remaining) * 100) / 100;
          if (pk.total !== null && pk.total > 0) cur.total = Math.round((cur.total + pk.total) * 100) / 100;
          else cur.hasAllTotals = false;
          if (pk.used !== null && pk.used >= 0) cur.used = Math.round((cur.used + pk.used) * 100) / 100;
          else cur.hasAllUsed = false;
          if (pk.expiresAt && (!cur.resetAt || pk.expiresAt < cur.resetAt)) cur.resetAt = pk.expiresAt;
          if (cur.fallbackPct === null && pk.remainingPct !== null) cur.fallbackPct = pk.remainingPct;
          poolMap.set(poolKey, cur);
        }
        const pkgWins = ["plan", "reward"]
          .map((k) => poolMap.get(k))
          .filter(Boolean)
          .map((g) => {
            const effTotal = g.hasAllTotals && g.total > 0 ? g.total : null;
            const remPct = effTotal
              ? clampPct((g.remaining / effTotal) * 100)
              : (g.fallbackPct !== null ? clampPct(g.fallbackPct) : null);
            return {
              label: g.label,
              pool: g.pool,
              usedPercent: remPct !== null ? clampPct(100 - remPct) : 0,
              remainingPercent: remPct,
              used: g.hasAllUsed ? g.used : (effTotal !== null ? Math.round(Math.max(0, effTotal - g.remaining) * 100) / 100 : null),
              resetAt: g.resetAt || (g.pool === "plan" ? wbPanel.resetAt : "") || "",
              remaining: g.remaining,
              total: effTotal,
              unit: "积分",
            };
          });
        const wins = pkgWins.length
          ? pkgWins
          : (wbPanel.total && wbPanel.total > 0
            ? [{
                label: "可用积分",
                usedPercent: clampPct(((wbPanel.total - wbPanel.remaining) / wbPanel.total) * 100),
                resetAt: wbPanel.resetAt || "",
                remaining: wbPanel.remaining,
                total: wbPanel.total,
                unit: "积分",
              }]
            : []);
        return finalize({
          ...base,
          plan: base.plan || wbPanel.plan || (isIntl ? "国际版" : "国内版"),
          windows: wins,
          credits: creditsObj,
          ...(wbPanel.packages?.length ? { packages: wbPanel.packages } : {}),
          updatedAt: wbPanel.syncedAt || base.updatedAt,
          source: "workbuddy_panel_ax",
          note: wbPanel.syncAnomaly
            ? (wbPanel.syncAnomalyNote || "同步异常：已保留上次可信值")
            : (wbPanel.consistencyAdjusted
              ? "WorkBuddy 面板同步（已按分池之和校正总剩余）"
              : "WorkBuddy 面板同步"),
        });
      }
      const isPersonalWechat = localWb.loggedIn && localWb.encrypted && (localWb.accountType === "personal" || localWb.loginMethod === "wechat");
      return {
        ...base,
        source: "workbuddy_panel_ax",
        status: "not_logged_in",
        note: isPersonalWechat
          ? "已检测到 WorkBuddy 本机微信登录（凭据已加密，不解密）。点击「打开 WorkBuddy 查看积分」只读同步积分面板（个人/免费版无需升级，标准版以上也可在编辑页粘贴 Access Token）。"
          : (localWb.encrypted
              ? "检测到 WorkBuddy 本机加密登录态（不解密），点击「打开 WorkBuddy 查看积分」只读同步，或标准版以上在编辑页粘贴 Access Token。"
              : "点击「打开 WorkBuddy 查看积分」只读同步积分面板，或标准版以上在编辑页粘贴 Access Token（仅存钥匙串）。"),
      };
    }
    if (pid === "anthropic" || pid === "claude") {
      const vaultTok = getAccountSecret(account.authRef);
      const claudeLive = await fetchClaudeOAuthQuota(fetchImpl, { accountId: account.id, tokenOverride: vaultTok });
      if (claudeLive?.windows?.length) {
        return finalize({
          ...base,
          plan: base.plan || "Claude",
          windows: claudeLive.windows,
          source: "claude_local",
          note: claudeLive.note,
        });
      }
      const claudeLocal = probeClaudeLocalQuota();
      if (claudeLocal?.windows?.length) {
        return finalize({
          ...base,
          plan: base.plan || claudeLocal.plan,
          windows: claudeLocal.windows,
          source: "claude_local",
          note: claudeLocal.note,
        });
      }
      if (claudeLive?.authExpired) {
        return {
          ...base,
          plan: base.plan || claudeLocal?.plan || "",
          source: "claude_local",
          error: `HTTP ${claudeLive.httpStatus || 401}`,
          note: "Claude Code 登录态已过期，请在终端执行 claude login 后自动恢复。",
        };
      }
      return {
        ...base,
        plan: base.plan || claudeLocal?.plan || "",
        source: "claude_local",
        status: "not_logged_in",
        note: claudeLocal?.note || "未检测到 Claude Code 有效登录态，请在终端执行 claude login 后自动恢复。",
      };
    }
    if (pid === "github-copilot") {
      const ghRes = await fetchGitHubCopilotQuota(account, fetchImpl);
      if (ghRes.ok) {
        return finalize({
          ...base,
          plan: base.plan || ghRes.plan,
          windows: ghRes.windows,
          ...(ghRes.credits ? { credits: ghRes.credits } : {}),
          source: "unofficial",
          note: ghRes.note,
        });
      }
      return {
        ...base,
        source: "unofficial",
        ...(ghRes.status ? { status: ghRes.status } : {}),
        ...(ghRes.error ? { error: ghRes.error } : {}),
        note: ghRes.note || ghRes.error || "未检测到 GitHub Copilot 登录态",
      };
    }
    if (pid === "cursor") {
      const curRes = await fetchCursorQuota(account, fetchImpl);
      if (curRes.ok) {
        return finalize({
          ...base,
          plan: base.plan || curRes.plan,
          windows: curRes.windows,
          source: "unofficial",
          note: curRes.note,
        });
      }
      return {
        ...base,
        source: "unofficial",
        ...(curRes.status ? { status: curRes.status } : {}),
        ...(curRes.error ? { error: curRes.error } : {}),
        note: curRes.note || curRes.error || "未检测到 Cursor 登录态",
      };
    }
    if (pid === "muse-code") {
      const museBin = hooks?.museBin || (process.env.GC_PROVIDERS_DIR ? "" : findCliBinaryInPath("muse"));
      const r = await runAllowlistedCliQuota({
        bin: museBin,
        argsList: [["usage", "--json"], ["usage"]],
        parser: parseMuseUsageOutput,
        execOverride: hooks?.execMuse,
        notInstalledNote: "未检测到 Muse Code CLI，安装并登录后自动读取额度。",
        notLoggedInNote: "已安装 Muse Code CLI，请先在终端完成登录后刷新。",
        formatChangedNote: "Muse Code CLI 输出格式变化，暂无法解析额度。",
      });
      if (r.ok) {
        return finalize({ ...base, plan: base.plan || r.parsed.plan, windows: r.parsed.windows, source: "official", note: "Muse Code 官方 CLI（muse usage）" });
      }
      return { ...base, source: "official", status: r.status, ...(r.error ? { error: r.error } : {}), note: r.note };
    }
    if (pid === "qoder") {
      const qoderBin = hooks?.qoderBin || (process.env.GC_PROVIDERS_DIR ? "" : findCliBinaryInPath("qoder"));
      const pat = getAccountSecret(account?.authRef);
      if (pat && !hooks?.execQoder) {
        const explicitBase = String(provider.baseUrl || "").trim().replace(/\/+$/, "");
        const bases = explicitBase ? [explicitBase] : ["https://api.qoder.com", "https://api.qoder.cn"];
        for (const b of bases) {
          try {
            const res = await fetchImpl(`${b}/v1/usage`, {
              headers: { Authorization: `Bearer ${pat}`, Accept: "application/json" },
              signal: AbortSignal.timeout(8000),
            });
            if (res.status === 401 || res.status === 403) continue;
            if (!res.ok) continue;
            const parsed = parseQoderUsageInfo(await res.json());
            if (parsed) {
              return finalize({
                ...base,
                plan: base.plan || parsed.plan,
                windows: parsed.windows,
                credits: parsed.credits,
                ...(parsed.packages ? { packages: parsed.packages } : {}),
                source: "official",
                note: "Qoder 官方接口",
              });
            }
          } catch {}
        }
        return { ...base, source: "official", error: "HTTP 401", note: "Qoder PAT 无效或已过期，请更新后重试。" };
      }
      const r = await runAllowlistedCliQuota({
        bin: qoderBin,
        argsList: [["usage", "--json"]],
        parser: (out) => { try { return parseQoderUsageInfo(JSON.parse(out)); } catch { return null; } },
        execOverride: hooks?.execQoder,
        notInstalledNote: "未检测到 Qoder CLI，安装登录或配置 PAT 后自动读取额度。",
        notLoggedInNote: "已安装 Qoder，请先登录或配置 PAT 后刷新。",
        formatChangedNote: "Qoder 输出格式变化，暂无法解析额度。",
      });
      if (r.ok) {
        return finalize({
          ...base,
          plan: base.plan || r.parsed.plan,
          windows: r.parsed.windows,
          credits: r.parsed.credits,
          ...(r.parsed.packages ? { packages: r.parsed.packages } : {}),
          source: "official",
          note: "Qoder 官方 CLI",
        });
      }
      return { ...base, source: "official", status: r.status, ...(r.error ? { error: r.error } : {}), note: r.note };
    }
    if (pid === "amp") {
      const ampBin = hooks?.ampBin || (process.env.GC_PROVIDERS_DIR ? "" : findCliBinaryInPath("amp"));
      const r = await runAllowlistedCliQuota({
        bin: ampBin,
        argsList: [["usage", "--json"], ["usage"]],
        parser: parseAmpUsageOutput,
        execOverride: hooks?.execAmp,
        notInstalledNote: "未检测到 Amp CLI，安装并登录后自动读取积分。",
        notLoggedInNote: "已安装 Amp，请先登录后刷新。",
        formatChangedNote: "Amp CLI 输出格式变化，暂无法解析积分。",
      });
      if (r.ok) {
        return finalize({
          ...base,
          plan: base.plan || r.parsed.plan,
          windows: r.parsed.windows,
          ...(r.parsed.credits ? { credits: r.parsed.credits } : {}),
          source: "official",
          note: "Amp 官方 CLI（amp usage）",
        });
      }
      return { ...base, source: "official", status: r.status, ...(r.error ? { error: r.error } : {}), note: r.note };
    }
    if (pid === "factory-droid") {
      const key = getAccountSecret(account?.authRef) || String(hooks?.factoryKey || "").trim();
      if (!key) {
        return { ...base, source: "official", status: "not_logged_in", note: "请配置 Factory Droid API Key 后自动查询滚动窗口额度。" };
      }
      const baseUrl = String(provider.baseUrl || "https://api.factory.ai").replace(/\/+$/, "");
      try {
        const res = await fetchImpl(`${baseUrl}/api/billing/limits`, {
          headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
          signal: AbortSignal.timeout(8000),
        });
        if (res.status === 401 || res.status === 403) {
          return { ...base, source: "official", error: `HTTP ${res.status}`, note: "Factory Droid 凭据无效或已过期，请重新配置。" };
        }
        if (!res.ok) return { ...base, source: "official", error: `HTTP ${res.status}`, note: `Factory Droid 查询失败 HTTP ${res.status}` };
        const parsed = parseFactoryDroidQuota(await res.json());
        if (!parsed) return { ...base, source: "official", error: "输出格式变化", note: "Factory Droid 接口未返回滚动窗口字段" };
        return finalize({ ...base, plan: base.plan || parsed.plan, windows: parsed.windows, source: "official", note: "Factory Droid 官方计费接口" });
      } catch (e) {
        return { ...base, source: "official", error: String(e?.message || e).slice(0, 80) };
      }
    }
    if (pid === "ollama-cloud") {
      const key = getAccountSecret(account?.authRef);
      if (!key) {
        return { ...base, source: "official", status: "not_logged_in", note: "请配置 Ollama Cloud API Key（本地 Ollama 无额度不建卡）。" };
      }
      const baseUrl = String(provider.baseUrl || "https://ollama.com").replace(/\/+$/, "");
      try {
        const [balRes, usgRes] = await Promise.all([
          fetchImpl(`${baseUrl}/api/balance`, { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" }, signal: AbortSignal.timeout(8000) }).catch(() => null),
          fetchImpl(`${baseUrl}/api/usage`, { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" }, signal: AbortSignal.timeout(8000) }).catch(() => null),
        ]);
        if (balRes?.status === 401 || balRes?.status === 403 || usgRes?.status === 401 || usgRes?.status === 403) {
          return { ...base, source: "official", error: "HTTP 401", note: "Ollama Cloud API Key 无效或已过期。" };
        }
        const balJson = balRes?.ok ? await balRes.json().catch(() => null) : null;
        const usgJson = usgRes?.ok ? await usgRes.json().catch(() => null) : null;
        const parsed = parseOllamaCloudQuota(balJson, usgJson);
        if (!parsed) return { ...base, source: "official", error: "输出格式变化", note: "Ollama Cloud 接口未返回余额或用量字段" };
        return finalize({
          ...base,
          plan: base.plan || parsed.plan,
          windows: parsed.windows,
          ...(parsed.balance ? { balance: parsed.balance } : {}),
          source: "official",
          note: "Ollama Cloud 官方接口",
        });
      } catch (e) {
        return { ...base, source: "official", error: String(e?.message || e).slice(0, 80) };
      }
    }
    if (pid === "kiro") {
      const kiroBin = hooks?.kiroBin || (process.env.GC_PROVIDERS_DIR ? "" : findCliBinaryInPath(["kiro-cli", "kiro"]));
      if (!kiroBin) {
        return { ...base, source: "official", status: "not_installed", note: "未检测到 Kiro CLI，安装并执行 kiro-cli login 后自动读取额度。" };
      }
      const runKiro = typeof hooks?.execKiro === "function"
        ? hooks.execKiro
        : async (args) => execFileAsync(kiroBin, args, { timeout: 6000 });
      for (const args of [["usage", "--json"], ["/usage"]]) {
        try {
          const { stdout } = await runKiro(args);
          const parsed = parseKiroUsageOutput(stdout);
          if (parsed) {
            return finalize({
              ...base,
              plan: base.plan || parsed.plan,
              windows: parsed.windows,
              ...(parsed.credits ? { credits: parsed.credits } : {}),
              source: "official",
              note: "Kiro 官方 CLI",
            });
          }
        } catch (err) {
          const msg = String(err?.stderr || err?.message || "");
          if (/not logged in|unauthenticated|login required|401/i.test(msg)) {
            return { ...base, source: "official", status: "not_logged_in", note: "已安装 Kiro，还没登录。去 Kiro 登录后，额度会自动显示。" };
          }
        }
      }
      return { ...base, source: "official", status: "not_logged_in", note: "已安装 Kiro，还没登录。去 Kiro 登录后，额度会自动显示。" };
    }
    if (pid === "windsurf") {
      const ws = hooks?.windsurfCache || readWindsurfCachedPlanInfo();
      if (ws?.windows?.length) {
        return finalize({
          ...base,
          plan: base.plan || ws.plan,
          windows: ws.windows,
          updatedAt: ws.updatedAt || base.updatedAt,
          source: "local_cache",
          note: "只读本机 Windsurf 缓存（无网络请求）",
        });
      }
      return { ...base, source: "local_cache", status: "not_logged_in", note: "未检测到 Windsurf 本机登录缓存，在 Windsurf 登录后自动同步。" };
    }
    if (pid === "command-code") {
      const ccRes = await fetchCommandCodeQuota(provider, account, fetchImpl);
      if (ccRes.ok) {
        return finalize({
          ...base,
          plan: base.plan || ccRes.plan,
          windows: ccRes.windows,
          ...(ccRes.credits ? { credits: ccRes.credits } : {}),
          source: "unofficial",
          note: ccRes.note,
        });
      }
      return {
        ...base,
        source: "unofficial",
        ...(ccRes.status ? { status: ccRes.status } : {}),
        ...(ccRes.error ? { error: ccRes.error } : {}),
        note: ccRes.note || ccRes.error || "未检测到 Command Code 本机登录态，请在终端登录后刷新。",
      };
    }
    return {
      ...base,
      source: "unavailable",
      status: "unavailable",
      note: "这家查不到额度，cooperation 不显示猜测数字。",
    };
  }
  // balance_api (supports official API balance, plan quota APIs, and local Codex CLI/wham quota)
  const codexLive = (pid === "openai" || pid === "codex") ? await fetchCodexWhamQuota(fetchImpl, { accountId: account.id }) : null;
  const codexLocal = (pid === "openai" || pid === "codex") ? probeCodexLocalQuota() : null;
  const effWindows = codexLive?.windows?.length ? codexLive.windows : (codexLocal?.windows?.length ? codexLocal.windows : []);
  const effPlan = base.plan || codexLive?.plan || codexLocal?.plan || "";
  const vaultKey = getAccountSecret(account.authRef);
  const kimiLocal = (!vaultKey && (pid === "kimi-code" || pid === "kimi-code-intl")) ? readKimiCodeLocalToken() : { token: "", path: "" };
  const key = vaultKey || kimiLocal.token;
  if (!key) {
    if (codexLive?.windows?.length) {
      return finalize({ ...base, plan: effPlan, source: "codex_local", windows: codexLive.windows, note: codexLive.note });
    }
    if (codexLocal?.windows?.length) {
      return finalize({ ...base, plan: effPlan, source: "codex_local", windows: codexLocal.windows, note: codexLocal.note });
    }
    if (codexLive?.authExpired) {
      return { ...base, plan: effPlan, source: "codex_local", error: `HTTP ${codexLive.httpStatus || 401}`, note: "Codex 登录态已过期，请在终端执行 codex login 后自动恢复。" };
    }
    if (codexLocal) {
      return { ...base, plan: effPlan, source: "codex_local", windows: [], note: codexLocal.note };
    }
    if (pid === "zcode" || pid === "zhipu-coding" || pid === "zai") {
      const zcHomeOverride = options?.homeOverride || hooks?.homeOverride || "";
      const zcMeta = detectZCodeLocalMeta({ homeOverride: zcHomeOverride });
      const resolvedRegion = zcMeta.region === "intl" ? "intl" : "cn";
      const resolvedLabel = zcMeta.uidLast4 ? `ZCode ···${zcMeta.uidLast4}` : "ZCode 本机登录";
      // Official Key -> Local ZCode log only (no direct HTTP calls with ZCode local credentials).
      // For international `zai` ledger without an API Key, only use local ZCode logs when ZCode itself
      // is logged into the international (z.ai) region and the zcode unofficial channel is explicitly enabled.
      const allowLocalZcode = pid !== "zai" || (zcMeta?.installed && resolvedRegion === "intl");
      if (allowLocalZcode) {
        const zcodeUnofficialEnabled =
          pid === "zai"
            ? defaultQuotaEngine.isChannelEnabled("zcode", account?.id)
            : defaultQuotaEngine.isChannelEnabled(pid, account?.id);
        if (!zcodeUnofficialEnabled) {
          return finalize({
            ...base,
            plan: effPlan || zcMeta?.planHint || (resolvedRegion === "intl" ? "ZCode 国际版" : "ZCode 国内版"),
            accountLabel: resolvedLabel,
            region: resolvedRegion,
            source: "unofficial",
            status: "disabled",
            errorCode: "channel_disabled",
            windows: [],
            note: "非官方通道已关闭；可开启非官方通道读取 ZCode 本地日志，或配置官方 API Key。",
          });
        }
        if (zcMeta?.installed || zcMeta?.loggedIn) {
          const logQuota = readZCodeLocalLogQuota({ homeOverride: zcHomeOverride });
          if (logQuota.ok && logQuota.windows.length > 0) {
            return finalize({
              ...base,
              plan: effPlan || logQuota.plan || zcMeta?.planHint || (resolvedRegion === "intl" ? "ZCode 国际版" : "ZCode 国内版"),
              accountLabel: resolvedLabel,
              region: resolvedRegion,
              source: "unofficial",
              localLoggedIn: true,
              windows: logQuota.windows,
              ...(logQuota.syncedAt ? { updatedAt: logQuota.syncedAt } : {}),
              note: "ZCode 本机日志只读同步（免解密；打开 ZCode 刷新后自动更新）",
            });
          }
        }
        if (!zcMeta?.installed) {
          return finalize({
            ...base,
            plan: effPlan || (resolvedRegion === "intl" ? "ZCode 国际版" : "ZCode 国内版"),
            region: resolvedRegion,
            source: "unofficial",
            status: "not_installed",
            errorCode: "not_installed",
            windows: [],
            note: "未检测到本机 ZCode；安装并登录后打开 ZCode 刷新即可读取本地日志，或配置官方 API Key。",
          });
        }
        return finalize({
          ...base,
          plan: effPlan || zcMeta?.planHint || (resolvedRegion === "intl" ? "ZCode 国际版" : "ZCode 国内版"),
          accountLabel: resolvedLabel,
          region: resolvedRegion,
          source: "unofficial",
          localLoggedIn: Boolean(zcMeta?.loggedIn),
          status: zcMeta?.loggedIn ? "channel_invalid" : "not_logged_in",
          errorCode: zcMeta?.loggedIn ? "channel_broken" : "not_logged_in",
          windows: [],
          note: zcMeta?.loggedIn
            ? "已检测到本机 ZCode 登录，暂未在本地日志中读取到额度；请打开 ZCode 刷新一次，或配置官方 API Key。"
            : "请先在 ZCode 登录并刷新一次以生成本地日志，或配置官方 API Key。",
        });
      }
    }
    return { ...base, source: "balance_api", status: "not_logged_in", note: "请配置官方 API Key 以查询余额或套餐窗口。" };
  }
  const url = balanceUrl(provider, key);
  const reqHeaders = pid === "anthropic-api"
    ? { "x-api-key": key, "anthropic-version": "2023-06-01", Accept: "application/json" }
    : (pid === "gemini-api"
      ? { "x-goog-api-key": key, Accept: "application/json" }
      : (pid === "aihubmix"
      ? { Authorization: key, Accept: "application/json" }
      : { Authorization: `Bearer ${key}`, Accept: "application/json" }));
  try {
    let res = await fetchImpl(url, { headers: reqHeaders, signal: AbortSignal.timeout(10000) });
    if (!res.ok && (pid === "zhipu" || pid === "zhipu-coding" || pid === "zcode" || pid === "zai") && (res.status === 401 || res.status === 403 || res.status === 404)) {
      const primaryBase = pid === "zai" ? "https://api.z.ai" : "https://open.bigmodel.cn";
      const siblingBase = pid === "zai" ? "https://open.bigmodel.cn" : "https://api.z.ai";
      const tries = [
        [`${primaryBase}/api/monitor/usage/quota/limit`, key],
        [`${siblingBase}/api/monitor/usage/quota/limit`, `Bearer ${key}`],
        [`${siblingBase}/api/monitor/usage/quota/limit`, key],
      ];
      for (const [tryUrl, authVal] of tries) {
        const tryRes = await fetchImpl(tryUrl, {
          headers: { Authorization: authVal, Accept: "application/json" },
          signal: AbortSignal.timeout(8000),
        }).catch(() => null);
        if (tryRes && tryRes.ok) { res = tryRes; break; }
      }
    }
    if (!res.ok && (pid === "moonshot" || pid === "moonshot-intl") && (res.status === 401 || res.status === 403)) {
      const altBase = String(provider.baseUrl || "").includes("moonshot.ai") || pid === "moonshot-intl" ? "https://api.moonshot.cn" : "https://api.moonshot.ai";
      const altRes = await fetchImpl(`${altBase}/v1/users/me/balance`, {
        headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      }).catch(() => null);
      if (altRes && altRes.ok) res = altRes;
    }
    if (!res.ok && (pid === "minimax" || pid === "minimax-intl" || pid === "minimax-plan" || pid === "minimax-plan-intl") && (res.status === 401 || res.status === 403 || res.status === 404)) {
      const isMmIntl = pid === "minimax-intl" || pid === "minimax-plan-intl";
      const isMmPlan = pid === "minimax-plan" || pid === "minimax-plan-intl";
      const mmBases = [
        "https://api.minimaxi.com",
        "https://api.minimax.io",
        "https://api.minimax.cn",
      ].filter((b) => !url.startsWith(b));
      const mmPaths = (isMmPlan || key.startsWith("sk-cp-"))
        ? ["/v1/api/openplatform/coding_plan/remains", "/v1/token_plan/remains"]
        : ["/v1/api/openplatform/coding_plan/remains", "/account/query_balance"];
      outer: for (const mb of [String(provider.baseUrl || (isMmIntl ? "https://api.minimax.io" : "https://api.minimax.cn")).replace(/\/+$/, ""), ...mmBases]) {
        for (const mp of mmPaths) {
          const candidateUrl = `${mb}${mp}`;
          if (candidateUrl === url) continue;
          const tryRes = await fetchImpl(candidateUrl, {
            headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
            signal: AbortSignal.timeout(8000),
          }).catch(() => null);
          if (tryRes && tryRes.ok) { res = tryRes; break outer; }
        }
      }
    }
    if (!res.ok && pid === "openrouter") {
      const orBase = String(provider.baseUrl || "https://openrouter.ai/api").replace(/\/+$/, "");
      const altOrUrl = url.endsWith("/v1/credits") ? `${orBase}/v1/key` : `${orBase}/v1/credits`;
      const altOrRes = await fetchImpl(altOrUrl, {
        headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      }).catch(() => null);
      if (altOrRes && altOrRes.ok) res = altOrRes;
    }
    if (!res.ok) return { ...base, plan: effPlan, windows: effWindows.map((w) => enrichWindowPace(w)), source: effWindows.length ? "codex_local" : "balance_api", error: `HTTP ${res.status}`, note: `查询失败 HTTP ${res.status}` };
    let data = await res.json();
    if (pid === "openrouter" && parseBalance("openrouter", data).raw) {
      const orBase = String(provider.baseUrl || "https://openrouter.ai/api").replace(/\/+$/, "");
      const fallbackOrUrl = `${orBase}/v1/key`;
      const fbRes = await fetchImpl(fallbackOrUrl, {
        headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      }).catch(() => null);
      if (fbRes && fbRes.ok) {
        const fbData = await fbRes.json().catch(() => null);
        if (fbData && !parseBalance("openrouter", fbData).raw) data = fbData;
      }
    }
    // Plan-window providers (GLM Coding Plan / ZCode / Z.ai / Kimi Code / MiniMax Token Plan)
    if (pid === "zhipu" || pid === "zhipu-coding" || pid === "zcode" || pid === "zai") {
      const zPlan = parseZhipuPlanQuota(data);
      if (zPlan) return finalize({ ...base, plan: effPlan || zPlan.plan, windows: zPlan.windows, source: "balance_api", note: pid === "zai" ? "Z.ai 官方套餐接口" : "智谱 GLM 官方套餐接口" });
      const siblingBase = pid === "zai" ? "https://open.bigmodel.cn" : "https://api.z.ai";
      if (!String(provider.baseUrl || "").includes(siblingBase.replace("https://", ""))) {
        try {
          const sibRes = await fetchImpl(`${siblingBase}/api/monitor/usage/quota/limit`, {
            headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
            signal: AbortSignal.timeout(8000),
          });
          if (sibRes.ok) {
            const sibData = await sibRes.json();
            const sibPlan = parseZhipuPlanQuota(sibData);
            if (sibPlan) {
              return finalize({
                ...base,
                plan: effPlan || sibPlan.plan,
                windows: sibPlan.windows,
                source: "balance_api",
                note: siblingBase.includes("z.ai") ? "Z.ai 官方套餐接口" : "智谱 GLM 官方套餐接口",
              });
            }
          }
        } catch {}
      }
    }
    if (pid === "kimi-code" || pid === "kimi-code-intl") {
      const kPlan = parseKimiCodeQuota(data);
      if (kPlan) return finalize({ ...base, plan: effPlan || kPlan.plan, windows: kPlan.windows, source: "balance_api", note: (kimiLocal.token ? "Kimi Code 本机官方登录" : "Kimi Code 官方窗口接口") + "（仅 5h 窗口，月池官方未提供查询）" });
    }
    if (pid === "minimax" || pid === "minimax-intl" || pid === "minimax-plan" || pid === "minimax-plan-intl") {
      const mPlan = parseMiniMaxPlanQuota(data);
      if (mPlan) return finalize({ ...base, plan: effPlan || mPlan.plan, windows: mPlan.windows, source: "balance_api", note: (pid === "minimax-intl" || pid === "minimax-plan-intl") ? "MiniMax 国际版 M Plan 官方接口" : "MiniMax M Plan 官方接口" });
    }
    const bal = parseBalance(pid, data);
    const probeOnlyIds = new Set(["bailian-token", "bailian-api", "doubao-coding", "doubao-agent", "doubao-api", "gemini-api", "anthropic-api", "openai-api"]);
    const note = bal.raw
      ? (effWindows.length
          ? `${codexLocal?.note || ""} · Key 有效`
          : (pid === "zhipu" || pid === "zhipu-coding" || pid === "zcode" || pid === "zai")
            ? "Key 可用（仅 Coding Plan 订阅可查窗口额度，按量余额无公开接口）"
            : probeOnlyIds.has(pid)
              ? "Key 连通有效（该产品线官方未开放余额查询接口，请去官网控制台查看）"
              : "这家查不到额度，cooperation 不显示猜测数字。")
      : "官方余额接口";
    return finalize({ ...base, plan: effPlan, windows: effWindows, source: effWindows.length ? "codex_local" : "balance_api", balance: bal, note });
  } catch (e) {
    return { ...base, plan: effPlan, windows: effWindows.map((w) => enrichWindowPace(w)), source: effWindows.length ? "codex_local" : "balance_api", error: String(e?.message || e).slice(0, 80), note: `查询失败：${String(e?.message || e).slice(0, 80)}` };
  }
}
function balanceUrl(p, key = "") {
  const b = (p.baseUrl || "").replace(/\/+$/, "");
  if (p.id === "deepseek") return `${b}/user/balance`;
  if (p.id === "moonshot" || p.id === "moonshot-intl") return `${b || (p.id === "moonshot-intl" ? "https://api.moonshot.ai" : "https://api.moonshot.cn")}/v1/users/me/balance`;
  if (p.id === "kimi-code" || p.id === "kimi-code-intl") return `${b || (p.id === "kimi-code-intl" ? "https://api.kimi.ai/coding/v1" : "https://api.kimi.com/coding/v1")}/usages`;
  if (p.id === "zhipu" || p.id === "zhipu-coding" || p.id === "zcode" || p.id === "zai") return `${b || (p.id === "zai" ? "https://api.z.ai" : "https://open.bigmodel.cn")}/api/monitor/usage/quota/limit`;
  if (p.id === "minimax-plan" || p.id === "minimax-plan-intl") {
    const mmBase = b || (p.id === "minimax-plan-intl" ? "https://api.minimax.io" : "https://api.minimax.cn");
    return `${mmBase}/v1/token_plan/remains`;
  }
  if (p.id === "minimax" || p.id === "minimax-intl") {
    const mmBase = b || (p.id === "minimax-intl" ? "https://api.minimax.io" : "https://api.minimax.cn");
    return key.startsWith("sk-cp-") ? `${mmBase}/v1/token_plan/remains` : `${mmBase}/account/query_balance`;
  }
  if (p.id === "bailian-token" || p.id === "bailian-api") return `${b || "https://dashscope.aliyuncs.com"}/compatible-mode/v1/models`;
  if (p.id === "doubao-coding" || p.id === "doubao-agent" || p.id === "doubao-api") return `${b || "https://ark.cn-beijing.volces.com"}/api/v3/models`;
  if (p.id === "gemini-api") return `${b || "https://generativelanguage.googleapis.com"}/v1beta/models`;
  if (p.id === "anthropic-api") return `${b || "https://api.anthropic.com"}/v1/models`;
  if (p.id === "openai-api") return `${b || "https://api.openai.com"}/v1/models`;
  if (p.id === "siliconflow-intl") return `${b || "https://api.siliconflow.com"}/v1/user/info`;
  if (p.id === "openrouter") return `${b}/v1/credits`;
  if (p.id === "vercel-ai-gateway") return `${b || "https://ai-gateway.vercel.sh"}/v1/credits`;
  if (p.id === "aihubmix") return `${b || "https://aihubmix.com"}/api/user/self`;
  if (p.id === "302ai") return `${b || "https://api.302.ai"}/dashboard/balance`;
  if (p.id === "modelscope") return `${b || "https://www.modelscope.cn"}/openapi/v1/magicubes/balance`;
  return `${b}/v1/models`; // connectivity check for OpenAI / xAI / custom
}
function parseBalance(id, data) {
  if (id === "deepseek" && Array.isArray(data?.balance_infos)) {
    const i = data.balance_infos[0] || {};
    return { amount: i.total_balance ?? null, currency: i.currency || "CNY" };
  }
  if ((id === "moonshot" || id === "moonshot-intl") && data?.data) {
    return { amount: data.data.available_balance ?? null, currency: id === "moonshot-intl" ? "USD" : "CNY" };
  }
  if ((id === "minimax" || id === "minimax-intl") && data) {
    const amt = data.total_balance ?? data.data?.total_balance ?? data.available_balance ?? null;
    if (amt !== null && amt !== undefined) return { amount: amt, currency: id === "minimax-intl" ? "USD" : "CNY" };
  }
  if (id === "siliconflow-intl" && data?.data) {
    const amt = data.data.totalBalance ?? data.data.balance ?? null;
    if (amt !== null && amt !== undefined) return { amount: amt, currency: "USD" };
  }
  if (id === "openrouter" && data?.data) {
    if (data.data.total_credits !== undefined && data.data.total_credits !== null) {
      const total = Number(data.data.total_credits ?? 0);
      const used = Number(data.data.total_usage ?? 0);
      if (Number.isFinite(total)) return { amount: (Math.max(0, total - used)).toFixed(2), currency: "USD" };
    }
    if (data.data.limit_remaining !== undefined && data.data.limit_remaining !== null) {
      const rem = Number(data.data.limit_remaining);
      if (Number.isFinite(rem)) return { amount: Math.max(0, rem).toFixed(2), currency: "USD" };
    }
    if (data.data.limit !== undefined && data.data.limit !== null) {
      const lim = Number(data.data.limit);
      const used = Number(data.data.usage ?? 0);
      if (Number.isFinite(lim)) return { amount: Math.max(0, lim - used).toFixed(2), currency: "USD" };
    }
  }
  if (id === "vercel-ai-gateway" && data) {
    const amt = data.balance ?? data.data?.balance ?? null;
    if (amt !== null && amt !== undefined && Number.isFinite(Number(amt))) return { amount: Number(amt).toFixed(2), currency: "USD" };
  }
  if (id === "aihubmix" && data) {
    const q = data.data?.quota ?? data.quota ?? null;
    if (q !== null && q !== undefined && Number.isFinite(Number(q))) return { amount: (Number(q) / 500000).toFixed(2), currency: "USD" };
  }
  if (id === "302ai" && data) {
    const amt = data.data?.balance ?? data.balance ?? null;
    if (amt !== null && amt !== undefined && Number.isFinite(Number(amt))) return { amount: Number(amt).toFixed(2), currency: "USD" };
  }
  if (id === "modelscope" && data) {
    const amt = data.data?.available_balance ?? data.available_balance ?? null;
    if (amt !== null && amt !== undefined && Number.isFinite(Number(amt))) return { amount: Number(amt), currency: "魔粒" };
  }
  return { amount: null, currency: "", raw: "接口可达，该厂商无公开余额字段" };
}

// ===== UNIFIED 5H WINDOW ONE-CLICK WAKEUP (CLI FIRST -> MINIMAL API KEY PROBE -> MANUAL GUIDANCE) =====
export const FIVE_HOUR_WAKEUP_SPECS = Object.freeze({
  claude: { cli: "claude", args: ["-p", "ok", "--model", "haiku", "--max-turns", "1"], api: { kind: "anthropic", url: "https://api.anthropic.com/v1/messages", model: "claude-3-5-haiku-latest" } },
  anthropic: { cli: "claude", args: ["-p", "ok", "--model", "haiku", "--max-turns", "1"], api: { kind: "anthropic", url: "https://api.anthropic.com/v1/messages", model: "claude-3-5-haiku-latest" } },
  codex: { cli: "codex", args: ["exec", "ok", "--skip-git-repo-check"], api: { kind: "openai", url: "https://api.openai.com/v1/chat/completions", model: "gpt-4o-mini" } },
  openai: { cli: "codex", args: ["exec", "ok", "--skip-git-repo-check"], api: { kind: "openai", url: "https://api.openai.com/v1/chat/completions", model: "gpt-4o-mini" } },
  gemini: { cli: "agy", args: ["--model", "gemini-4-hydrogen-low", "--disable-slash-commands", "--print-timeout", "25s", "--print=ok"], api: { kind: "gemini", url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent", model: "gemini-2.5-flash-lite" } },
  opencode: { cli: "opencode", args: ["run", "ok"], api: { kind: "openai", url: "https://opencode.ai/zen/v1/chat/completions", model: "big-pickle" } },
  "opencode-go": { cli: "opencode", args: ["run", "ok"], api: { kind: "openai", url: "https://opencode.ai/zen/v1/chat/completions", model: "big-pickle" } },
  "muse-code": { cli: "muse", args: ["-p", "ok"] },
  "bailian-plan": { cli: "bl", args: ["-p", "ok"] },
  "bailian-intl": { cli: "bl", args: ["-p", "ok"] },
  "factory-droid": { cli: "droid", args: ["exec", "ok"] },
  "command-code": { cli: "command", args: ["-p", "ok"] },
  "kimi-code": { api: { kind: "anthropic", url: "https://api.kimi.com/coding/v1/messages", model: "kimi-for-coding" } },
  "kimi-code-intl": { api: { kind: "anthropic", url: "https://api.kimi.com/coding/v1/messages", model: "kimi-for-coding" } },
  "zhipu-coding": { api: { kind: "openai", url: "https://open.bigmodel.cn/api/coding/paas/v4/chat/completions", model: "glm-4.5-air" } },
  zcode: { api: { kind: "openai", url: "https://open.bigmodel.cn/api/coding/paas/v4/chat/completions", model: "glm-4.5-air" } },
  zai: { api: { kind: "openai", url: "https://api.z.ai/api/coding/paas/v4/chat/completions", model: "glm-4.5-air" } },
  "minimax-plan": { api: { kind: "openai", url: "https://api.minimaxi.com/v1/text/chatcompletion_v2", model: "MiniMax-Text-01" } },
  "minimax-plan-intl": { api: { kind: "openai", url: "https://api.minimax.io/v1/text/chatcompletion_v2", model: "MiniMax-Text-01" } },
  "doubao-coding": { api: { kind: "openai", url: "https://ark.cn-beijing.volces.com/api/coding/v3/chat/completions", model: "doubao-seed-code-preview-latest" } },
  "doubao-agent": { api: { kind: "openai", url: "https://ark.cn-beijing.volces.com/api/coding/v3/chat/completions", model: "doubao-seed-code-preview-latest" } },
});

const providerWakeupInflight = new Map(); // key -> Promise
const providerWakeupCooldown = new Map(); // key -> finishedAtMs

async function sendMinimalApiWakeup(apiSpec, apiKey, customBaseUrl, fetchImpl) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 18_000);
  try {
    const baseClean = String(customBaseUrl || "").trim().replace(/\/+$/, "");
    let url = apiSpec.url;
    if (baseClean && apiSpec.kind === "openai" && !/open\.bigmodel\.cn|api\.z\.ai|minimaxi\.com|minimax\.io|api\.openai\.com/.test(url)) {
      url = `${baseClean}/v1/chat/completions`;
    }
    if (apiSpec.kind === "anthropic") {
      const res = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          Authorization: `Bearer ${apiKey}`,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: apiSpec.model,
          max_tokens: 1,
          messages: [{ role: "user", content: "hi" }],
        }),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const bodyTxt = await res.text().catch(() => "");
        throw new Error(`HTTP ${res.status}${bodyTxt ? `: ${redactSensitiveText(bodyTxt).slice(0, 120)}` : ""}`);
      }
      return { ok: true, via: "api_key" };
    }
    if (apiSpec.kind === "gemini") {
      const res = await fetchImpl(`${url}?key=${encodeURIComponent(apiKey)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: "hi" }] }],
          generationConfig: { maxOutputTokens: 1 },
        }),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { ok: true, via: "api_key" };
    }
    // OpenAI-compatible minimal completion
    const res = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: apiSpec.model,
        max_tokens: 1,
        messages: [{ role: "user", content: "hi" }],
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const bodyTxt = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}${bodyTxt ? `: ${redactSensitiveText(bodyTxt).slice(0, 120)}` : ""}`);
    }
    return { ok: true, via: "api_key" };
  } finally {
    clearTimeout(timer);
  }
}

export async function wakeupProvider5hWindow(provider, account, fetchImpl = fetch) {
  const pid = String(provider?.id || "").trim().toLowerCase();
  const aid = String(account?.id || "default").trim();
  const lockKey = `${pid}:${aid}`;
  const label = String(provider?.name || pid || "模型");

  if (providerWakeupInflight.has(lockKey)) {
    return { ok: true, deduped: true, message: `${label} 正在唤醒中，请稍候…` };
  }
  const lastDone = providerWakeupCooldown.get(lockKey) || 0;
  if (lastDone && Date.now() - lastDone < 12_000) {
    return { ok: true, deduped: true, message: `${label} 刚刚已完成唤醒` };
  }

  const run = (async () => {
    const startedMs = Date.now();
    const spec = FIVE_HOUR_WAKEUP_SPECS[pid] || null;
    const apiKey = getAccountSecret(account?.authRef);
    const errors = [];

    // Channel A: Local CLI ultra-light headless probe
    if (spec?.cli) {
      const cliBin = findCliBinary(spec.cli);
      if (cliBin) {
        try {
          const isWinShim = process.platform === "win32" && /\.(cmd|bat)$/i.test(cliBin);
          const cmd = isWinShim ? (process.env.ComSpec || "cmd.exe") : cliBin;
          const argv = isWinShim ? ["/d", "/s", "/c", cliBin, ...spec.args] : spec.args;
          await execFileAsync(cmd, argv, {
            cwd: os.tmpdir(),
            timeout: 25_000,
            maxBuffer: 1024 * 1024,
            env: { ...process.env },
          });
          providerWakeupCooldown.set(lockKey, Date.now());
          defaultQuotaEngine.clearThrottle(provider.id, account?.id);
          const snapshot = await fetchQuota(provider, account, fetchImpl, undefined, { force: true, reason: "wakeup" }).catch(() => null);
          const sec = ((Date.now() - startedMs) / 1000).toFixed(1);
          return {
            ok: true,
            via: `cli:${spec.cli}`,
            elapsed_ms: Date.now() - startedMs,
            snapshot,
            message: `已通过本机 ${spec.cli} CLI 唤醒 ${label}（${sec}s），5h 滚动计时已启动`,
          };
        } catch (err) {
          errors.push(`${spec.cli} CLI: ${redactSensitiveText(String(err?.stderr || err?.message || err)).slice(0, 120)}`);
        }
      }
    }

    // Channel B: Stored API Key ultra-light max_tokens=1 probe
    const apiSpec = spec?.api || (provider?.baseUrl ? { kind: "openai", url: `${String(provider.baseUrl).replace(/\/+$/, "")}/v1/chat/completions`, model: "gpt-4o-mini" } : null);
    if (apiKey && apiSpec) {
      try {
        await sendMinimalApiWakeup(apiSpec, apiKey, provider?.baseUrl || "", fetchImpl);
        providerWakeupCooldown.set(lockKey, Date.now());
        defaultQuotaEngine.clearThrottle(provider.id, account?.id);
        const snapshot = await fetchQuota(provider, account, fetchImpl, undefined, { force: true, reason: "wakeup" }).catch(() => null);
        const sec = ((Date.now() - startedMs) / 1000).toFixed(1);
        return {
          ok: true,
          via: "api_key",
          elapsed_ms: Date.now() - startedMs,
          snapshot,
          message: `已通过 API Key 极轻探测唤醒 ${label}（${sec}s），5h 滚动计时已启动`,
        };
      } catch (err) {
        errors.push(`API: ${redactSensitiveText(String(err?.message || err)).slice(0, 120)}`);
      }
    }

    // Channel C: Graceful manual guidance when neither CLI nor API key is available
    return {
      ok: false,
      needs_manual: errors.length === 0,
      elapsed_ms: Date.now() - startedMs,
      message: errors.length
        ? `唤醒 ${label} 失败（${errors.join("；")}）`
        : `未检测到 ${label} 的本机 CLI 或 API Key，请在该客户端发送任意一条消息以启动 5h 计时`,
    };
  })();

  providerWakeupInflight.set(lockKey, run);
  try {
    return await run;
  } finally {
    providerWakeupInflight.delete(lockKey);
  }
}
