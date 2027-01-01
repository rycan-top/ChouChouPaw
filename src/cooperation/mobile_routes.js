// 3847-side Mobile PWA Remote Routes (/m, /m/api/*).
// Security boundaries:
//   - Completely separate auth from /mcp OAuth (uses device SHA-256 bearer tokens).
//   - Master switch (mobile_remote_enabled, default OFF) gates all /m/api/* endpoints.
//   - Minimum-privilege surface: ONLY pairing exchange, status, queue (default target only),
//     quota (read-only, secret-free), and news (read-only + read-state sync).
//   - Never exposes settings editing, account editing, local files, tokens, or API keys.

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getCurrentAppVersion } from "./updater.js";
import {
  addQueueItem,
  findQueueItemByClientMsgId,
  getQueueItemById,
  getQueueItemImageFile,
  getSetting,
  listQueueItems,
  reorderQueueItem,
  setSetting,
  updateIntelItemState,
  updateQueueItem,
} from "./db.js";
import {
  getDefaultForwardTarget,
  isQueueAutoForwardOn,
  resolveQueueForwardChannel,
} from "./forward_channel.js";
import {
  getScheduleStatusSummary,
  LATE_EXPIRE_WINDOW_MS,
} from "./queue_scheduler.js";
import {
  fetchQuota,
  getCachedProviderSnapshot,
  getQuotaHistory,
  loadProvidersConfig,
} from "./providers.js";
import { defaultQuotaEngine } from "./quota_model.js";
import { getIntelFeedView } from "./news.js";
import {
  exchangePairingCode,
  isMobileRemoteEnabled,
  recordMobileAudit,
  verifyMobileBearerToken,
} from "./mobile_auth.js";
import {
  renderMobileHtml,
  renderMobileIconSvg,
  renderMobileManifest,
  renderMobileSw,
} from "./mobile_ui.js";

const __mobileRoutesDir = path.dirname(fileURLToPath(import.meta.url));
const MOBILE_ASSETS_DIR = path.join(__mobileRoutesDir, "hud", "assets");
const MOBILE_PNG_ROUTES = new Map([
  ["/m/icon-180.png", "mobile-icon-180.png"],
  ["/m/icon-192.png", "mobile-icon-192.png"],
  ["/m/icon-512.png", "mobile-icon-512.png"],
  ["/m/icon-maskable-192.png", "mobile-icon-maskable-192.png"],
  ["/m/icon-maskable-512.png", "mobile-icon-maskable-512.png"],
]);
const AUTO_ARCHIVE_FAILED_MS = 24 * 60 * 60 * 1000;
const MAX_MOBILE_BODY_BYTES = 16 * 1024 * 1024; // 16 MB for multi-image uploads
let _lastHolisticQuotaRefreshMs = 0;

function getDesktopSchedulePresets() {
  try {
    const raw = getSetting("queue_schedule_presets", "");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed.slice(0, 8);
    }
  } catch {}
  return [
    { id: "in_15m", label: "15 分钟后", offset_minutes: 15 },
    { id: "in_1h", label: "1 小时后", offset_minutes: 60 },
    { id: "tonight_22", label: "今晚 22:00", hour: 22, minute: 0 },
    { id: "tomorrow_09", label: "明早 09:00", hour: 9, minute: 0, next_day: true },
  ];
}

function getDesktopTheme() {
  const raw = String(getSetting("hud_theme", getSetting("theme", "system")) || "system").toLowerCase();
  if (raw.includes("dark") || raw === "night") return "dark";
  if (raw.includes("light") || raw === "day") return "light";
  return "system";
}

function isSystemAutoQueueItem(item) {
  if (!item) return false;
  const src = String(item.updated_by || item.source || "").toLowerCase();
  const content = String(item.content || "");
  if (src === "system" || src === "verify_gate" || src === "auto_repair" || src === "watchdog") return true;
  if (/^\[?(verify\s*gate|auto[-\s]?repair|系统自动)/i.test(content.trim())) return true;
  return false;
}

function sendJson(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req, maxBytes = MAX_MOBILE_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("请求体过大，请减少图片数量或压缩后重试"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("请求数据格式无效"));
      }
    });
    req.on("error", reject);
  });
}

function getClientIpKey(req) {
  const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return fwd || req.socket?.remoteAddress || "unknown";
}

function extractMobileBearer(req, url) {
  const auth = String(req.headers.authorization || "");
  if (auth.startsWith("Bearer ")) return auth.slice(7).trim();
  const qTok = url?.searchParams?.get("token");
  if (qTok) return String(qTok).trim();
  return "";
}

export function describeDefaultTarget() {
  const rawTarget = getDefaultForwardTarget(getSetting);
  const resolved = resolveQueueForwardChannel({ explicit: "", getSetting });
  const autoForward = isQueueAutoForwardOn(getSetting);
  const channelLabel = resolved.channel === "app" ? "Gemini 桌面版" : "Gemini 网页版";
  let label = channelLabel;
  if (rawTarget === "auto") {
    label = `自动（当前：${channelLabel}）`;
  } else if (resolved.fallback === "app_not_installed") {
    label = "Gemini 网页版（未检测到桌面版，已自动回退）";
  }
  return {
    channel: resolved.channel,
    raw_target: rawTarget,
    label,
    auto_forward: autoForward,
  };
}

function humanizeFailureReason(raw = "") {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/accessibility|辅助功能|AX|not trusted/i.test(s)) {
    return "电脑未开启辅助功能权限，无法自动投递到目标应用，请在电脑上授权后重试。";
  }
  if (/not running|未运行|未打开|window not found|找不到窗口/i.test(s)) {
    return "电脑上的目标应用未打开或处于隐藏状态，请打开后重试。";
  }
  if (/timeout|timed out|超时/i.test(s)) {
    return "投递超时，电脑可能正忙或网络波动，可稍后重试。";
  }
  if (/busy|忙|generating|正在生成/i.test(s)) {
    return "目标会话正在回复上一条消息，已等待或稍后重试。";
  }
  if (/expired|过期|2\s*小时/i.test(s)) {
    return "已超过原定发送时间 2 小时，本次定时自动过期取消。";
  }
  if (/rate|429|limit|上限/i.test(s)) {
    return "触发发送频率或每日上限，请稍后再试。";
  }
  return s.slice(0, 200);
}

function normalizeMobileQueueStatus(item) {
  const st = String(item.status || "pending");
  const sched = String(item.schedule_status || "");
  const deliv = String(item.delivery_status || "");
  if (sched === "failed" || deliv === "failed" || item.failure_reason || item.delivery_error) {
    return "failed";
  }
  if (sched === "cancelled" || st === "cancelled") return "cancelled";
  if (sched === "sending" || deliv === "sending" || deliv === "delivering" || st === "running" || st === "claimed") {
    return "running";
  }
  if (st === "done" || st === "sent" || sched === "sent" || sched === "late_sent") {
    return "done";
  }
  return "pending";
}

function sanitizeQueueItemForMobile(item, { autoForward = true } = {}) {
  if (!item) return null;
  const normalizedStatus = normalizeMobileQueueStatus(item);
  const rawFailure = item.failure_reason || item.delivery_error || "";
  const isSystemTask = isSystemAutoQueueItem(item);
  const isPaused = Boolean(item.is_paused);
  let pauseReason = "";
  let pauseText = "";
  if (isPaused) {
    if (!autoForward) {
      pauseReason = "master_off";
      pauseText = "已暂停（队列总开关关闭）· 在电脑上开启后自动继续";
    } else {
      pauseReason = "item_paused";
      pauseText = "已暂停 · 点 ▶ 继续";
    }
  } else if (normalizedStatus === "pending" && !autoForward && !item.scheduled_at) {
    pauseReason = "master_off";
    pauseText = "已暂停（队列总开关关闭）· 在电脑上开启后自动继续";
  }
  return {
    id: item.id,
    content: item.content || "",
    status: normalizedStatus,
    raw_status: item.status || "pending",
    is_paused: isPaused,
    pause_reason: pauseReason,
    pause_text: pauseText,
    is_system_task: isSystemTask,
    result_summary: item.result_summary || "",
    failure_reason: humanizeFailureReason(rawFailure),
    updated_by: item.updated_by || "User",
    target_channel: item.target_channel || "",
    scheduled_at: item.scheduled_at || "",
    schedule_status: item.schedule_status || "",
    image_count: Number(item.image_count || 0),
    images: (Array.isArray(item.images) ? item.images : []).map((im) => ({
      index: im.index,
      name: im.name || `image-${im.index + 1}.jpg`,
      url: `/m/api/queue/${encodeURIComponent(item.id)}/images/${im.index}`,
    })),
    client_msg_id: item.client_msg_id || "",
    sort_order: Number(item.sort_order || 0),
    created_at: item.created_at || "",
    updated_at: item.updated_at || "",
  };
}

function inferBillingInfo(provider, account, snapshot) {
  const pid = String(provider?.id || "").toLowerCase();
  const adapter = String(provider?.adapter || "").toLowerCase();
  const authType = String(account?.authType || "").toLowerCase();
  const planStr = String(snapshot?.plan || account?.plan || "").trim();
  const planLower = planStr.toLowerCase();

  if (/体验|trial|beta|preview/i.test(planLower)) {
    return { billing_type: "trial", billing_label: "体验版" };
  }
  if (/免费|free/i.test(planLower)) {
    return { billing_type: "free", billing_label: "免费版" };
  }
  if (/积分|credit|point/i.test(planLower)) {
    return { billing_type: "credits", billing_label: "积分" };
  }
  if (
    pid.includes("-api")
    || pid.endsWith("api")
    || adapter.includes("api_balance")
    || adapter === "deepseek"
    || adapter === "openrouter"
    || adapter === "siliconflow"
    || authType === "api_key"
    || (snapshot?.balance !== undefined && snapshot?.balance !== null && Number.isFinite(Number(snapshot.balance)))
  ) {
    if (/(plan|pro|max|plus|ultra|coding|套餐|订阅)/i.test(planLower)) {
      return { billing_type: "plan", billing_label: "套餐订阅" };
    }
    return { billing_type: "api", billing_label: "API 按量" };
  }
  if (/(pro|max|plus|ultra|team|enterprise|coding|plan|套餐|订阅|vip|svip|标准版|专业版)/i.test(planLower)) {
    return { billing_type: "plan", billing_label: "套餐订阅" };
  }
  if (pid.includes("muse") || pid.includes("workbuddy")) {
    return { billing_type: "free", billing_label: "免费版" };
  }
  return { billing_type: "plan", billing_label: "套餐订阅" };
}

function formatResetCountdown(resetAt, explicitLabel = "") {
  const cleanLabel = String(explicitLabel || "").trim();
  if (resetAt) {
    const ms = Date.parse(resetAt);
    if (Number.isFinite(ms)) {
      const diff = ms - Date.now();
      if (diff <= 0) return "即将重置";
      const totalMin = Math.floor(diff / 60000);
      const days = Math.floor(totalMin / (24 * 60));
      const hours = Math.floor((totalMin % (24 * 60)) / 60);
      const mins = totalMin % 60;
      if (days > 0) return `${days}天${hours}小时后重置`;
      if (hours > 0) return `${hours}小时${mins}分钟后重置`;
      return `${Math.max(1, mins)}分钟后重置`;
    }
  }
  // Only return explicitLabel if it actually describes reset timing (not a pool name)
  if (cleanLabel && /(重置|刷新|reset|后|明天|今日|月|周|日|\d+\s*[hdm天时分])/i.test(cleanLabel)) {
    return cleanLabel;
  }
  return "";
}

function formatCurrencySymbol(currency = "") {
  const c = String(currency || "").trim().toUpperCase();
  if (c === "CNY" || c === "RMB" || c === "¥" || c === "￥") return "¥";
  if (c === "USD" || c === "$") return "$";
  if (c === "EUR" || c === "€") return "€";
  return c ? `${c} ` : "¥";
}

function computeQuotaTrend(history = []) {
  const list = Array.isArray(history) ? history : [];
  if (list.length < 2) return { direction: "flat", delta_pct: 0, label: "暂无趋势变化" };
  const recent = list[list.length - 1];
  const prev = list[Math.max(0, list.length - 2)];
  const curUsed = Number(recent?.usedPercent ?? recent?.used_pct);
  const prevUsed = Number(prev?.usedPercent ?? prev?.used_pct);
  if (!Number.isFinite(curUsed) || !Number.isFinite(prevUsed)) {
    return { direction: "flat", delta_pct: 0, label: "平稳" };
  }
  const delta = Math.round((curUsed - prevUsed) * 10) / 10;
  if (Math.abs(delta) < 0.5) return { direction: "flat", delta_pct: 0, label: "平稳" };
  if (delta > 0) return { direction: "up", delta_pct: delta, label: `较上次多用 ${delta}%` };
  return { direction: "down", delta_pct: delta, label: `较上次恢复 ${Math.abs(delta)}%` };
}

function extractPrimaryMetrics(snapshot, unifiedRec, providerId = "") {
  const rawWindows = Array.isArray(snapshot?.windows) && snapshot.windows.length
    ? snapshot.windows
    : (Array.isArray(unifiedRec?.windows) ? unifiedRec.windows : []);

  // Prevent Antigravity ledger from mixing onto Gemini App card
  const pidLower = String(providerId || "").toLowerCase();
  const isGeminiAppCard = pidLower === "gemini" || pidLower === "gemini-app" || pidLower === "gemini_app";
  const windows = isGeminiAppCard
    ? rawWindows.filter((w) => !/antigravity/i.test(String(w?.label || w?.name || "")))
    : rawWindows;

  const bal = snapshot?.balance ?? unifiedRec?.balance;
  const hasBalance = bal !== undefined && bal !== null && Number.isFinite(Number(bal));
  const curSym = formatCurrencySymbol(snapshot?.currency || unifiedRec?.currency || "");

  let usedPct = null;
  let remainingText = "";
  let resetAt = "";
  let resetLabel = "";

  const normalizedWindows = windows.slice(0, 8).map((w) => {
    const wUsed = Number.isFinite(Number(w.usedPercent))
      ? Math.max(0, Math.min(100, Math.round(Number(w.usedPercent) * 10) / 10))
      : null;
    const wRemPct = wUsed !== null ? Math.max(0, Math.min(100, Math.round((100 - wUsed) * 10) / 10)) : null;
    const wResetAt = String(w.resetAt || "");
    const wResetText = formatResetCountdown(wResetAt, w.resetLabel || "");
    let wRemText = "";
    if (Number.isFinite(Number(w.remaining)) && Number.isFinite(Number(w.total)) && Number(w.total) > 0) {
      wRemText = `剩余 ${w.remaining} / ${w.total}`;
    } else if (wRemPct !== null) {
      wRemText = `剩余 ${wRemPct}%`;
    }
    return {
      label: String(w.label || w.name || "额度池"),
      used_percent: wUsed,
      remaining_percent: wRemPct,
      remaining_text: wRemText,
      reset_at: wResetAt,
      reset_label: wResetText,
    };
  });

  if (hasBalance) {
    remainingText = `余额 ${curSym}${Number(bal).toFixed(2)}`;
  } else if (normalizedWindows.length > 0) {
    const w0 = normalizedWindows[0];
    usedPct = w0.used_percent;
    resetAt = w0.reset_at;
    resetLabel = w0.reset_label;
    remainingText = w0.remaining_text || "";
  }

  if (!hasBalance && usedPct === null && Number.isFinite(Number(snapshot?.usedPercent))) {
    usedPct = Math.max(0, Math.min(100, Math.round(Number(snapshot.usedPercent) * 10) / 10));
  }
  if (!remainingText) {
    if (Number.isFinite(Number(snapshot?.remaining))) {
      remainingText = `剩余 ${snapshot.remaining}`;
    } else if (usedPct !== null) {
      remainingText = `剩余 ${Math.max(0, Math.round((100 - usedPct) * 10) / 10)}%`;
    } else {
      remainingText = "暂无数据";
    }
  }

  const remainingPct = !hasBalance && usedPct !== null
    ? Math.max(0, Math.min(100, Math.round((100 - usedPct) * 10) / 10))
    : null;
  const low = (remainingPct !== null && remainingPct <= 20) || (hasBalance && Number(bal) <= 5);
  const finalResetAt = resetAt || String(snapshot?.resetAt || "");
  const finalResetLabel = resetLabel || formatResetCountdown(finalResetAt, snapshot?.resetLabel || "");

  return {
    is_balance: hasBalance,
    balance_amount: hasBalance ? Number(bal) : null,
    balance_currency: hasBalance ? curSym : "",
    used_percent: usedPct,
    remaining_percent: remainingPct,
    remaining_text: remainingText,
    reset_at: finalResetAt,
    reset_label: finalResetLabel,
    low,
    windows: hasBalance ? [] : normalizedWindows,
  };
}

export async function buildMobileQuotaPayload({ refresh = false } = {}) {
  const cfg = loadProvidersConfig();
  const unifiedList = defaultQuotaEngine.getAllCachedRecords?.() || [];
  const unifiedMap = new Map();
  for (const r of unifiedList) {
    if (r?.providerId && r?.accountId) {
      unifiedMap.set(`${r.providerId}::${r.accountId}`, r);
    }
  }
  const channelSwitches = defaultQuotaEngine.getChannelSwitchesView?.() || {};
  const enabledProviders = (cfg.providers || []).filter((p) => p && p.enabled !== false);

  const now = Date.now();
  const shouldRefresh = refresh && (now - _lastHolisticQuotaRefreshMs >= 15_000);
  if (shouldRefresh) {
    _lastHolisticQuotaRefreshMs = now;
    await Promise.allSettled(
      enabledProviders.flatMap((p) =>
        (p.accounts || []).map((a) =>
          fetchQuota(p, a, fetch, undefined, { auto: true, force: false, reason: "mobile_pull_refresh" }).catch(() => null),
        ),
      ),
    );
  }

  const groups = [];
  for (const p of enabledProviders) {
    const accounts = Array.isArray(p.accounts) ? p.accounts : [];
    const cards = [];
    for (const a of accounts) {
      const snap = getCachedProviderSnapshot(p, a) || null;
      const uRec = unifiedMap.get(`${p.id}::${a.id}`) || null;
      const swMeta = channelSwitches[p.id] || null;
      const isUnofficial = Boolean(
        uRec?.source === "unofficial"
        || snap?.source === "unofficial"
        || swMeta?.source === "unofficial"
        || p.unofficial === true,
      );
      const billing = inferBillingInfo(p, a, snap);
      const metrics = extractPrimaryMetrics(snap, uRec, p.id);
      const history = getQuotaHistory(p.id, a.id, 7);
      const trend = computeQuotaTrend(history);
      const rawAcct = String(
        snap?.email
        || snap?.accountEmail
        || uRec?.email
        || snap?.accountLabel
        || uRec?.accountLabel
        || a.email
        || a.label
        || "",
      ).trim();
      const accountLabel = (rawAcct && rawAcct !== "本机已登录" ? rawAcct : "本机已登录").slice(0, 60);
      const planName = String(snap?.plan || uRec?.plan || a.plan || "").trim();

      // Strictly whitelist safe read-only fields — NEVER include authRef, apiKey, token, cookie, secret
      cards.push({
        provider_id: p.id,
        provider_name: p.name || p.id,
        account_id: a.id,
        account_label: accountLabel,
        plan: planName,
        billing_type: billing.billing_type,
        billing_label: billing.billing_label,
        unofficial: isUnofficial,
        ...metrics,
        trend,
        synced_at: String(snap?.fetchedAt || snap?.syncedAt || uRec?.fetchedAt || ""),
      });
    }
    if (cards.length > 0) {
      groups.push({
        provider_id: p.id,
        provider_name: p.name || p.id,
        cards,
      });
    }
  }

  return {
    ok: true,
    groups,
    refreshed: shouldRefresh,
    updated_at: new Date().toISOString(),
  };
}

/**
 * Handle 3847-side Mobile PWA requests (/m, /m/api/*).
 * Returns true if handled, false otherwise.
 */
export async function handleMobileRemoteRequest(req, res, pathname, url, { triggerAutoDelivery, broadcastSse } = {}) {
  if (pathname !== "/m" && !pathname.startsWith("/m/")) {
    return false;
  }

  // --- Static PWA shell routes (no bearer required so phone can open & pair or load cached shell) ---
  if ((pathname === "/m" || pathname === "/m/") && req.method === "GET") {
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Frame-Options": "DENY",
    });
    res.end(renderMobileHtml());
    return true;
  }

  if (pathname === "/m/manifest.webmanifest" && req.method === "GET") {
    res.writeHead(200, {
      "Content-Type": "application/manifest+json; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    });
    res.end(renderMobileManifest());
    return true;
  }

  if (pathname === "/m/sw.js" && req.method === "GET") {
    res.writeHead(200, {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "no-cache",
      "Service-Worker-Allowed": "/m",
    });
    res.end(renderMobileSw());
    return true;
  }

  if (MOBILE_PNG_ROUTES.has(pathname) && req.method === "GET") {
    const filePath = path.join(MOBILE_ASSETS_DIR, MOBILE_PNG_ROUTES.get(pathname));
    if (fs.existsSync(filePath)) {
      const buf = await fsp.readFile(filePath);
      res.writeHead(200, {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=86400",
      });
      res.end(buf);
      return true;
    }
  }

  if (pathname === "/m/icon.svg" && req.method === "GET") {
    res.writeHead(200, {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    });
    res.end(renderMobileIconSvg());
    return true;
  }

  // --- API routes (/m/api/*) ---
  if (!pathname.startsWith("/m/api/")) {
    sendJson(res, 404, { ok: false, error: "Not found" });
    return true;
  }

  // Master switch gate (default OFF)
  if (!isMobileRemoteEnabled()) {
    sendJson(res, 403, {
      ok: false,
      code: "MOBILE_DISABLED",
      error: "电脑已关闭移动连接",
    });
    return true;
  }

  // Pairing exchange (single-use 5-min QR token OR 6-digit pair code -> device bearer token)
  if (pathname === "/m/api/pair/exchange" && req.method === "POST") {
    try {
      const body = await readJsonBody(req, 32 * 1024);
      const result = exchangePairingCode({
        pairToken: body?.pair_token || body?.token || "",
        pairCode: body?.pair_code || body?.code || "",
        deviceName: body?.device_name || "",
        userAgent: String(req.headers["user-agent"] || ""),
        ipKey: getClientIpKey(req),
      });
      if (result.ok) {
        broadcastSse?.("mobile_updated", { action: "paired", device: result.device });
      }
      sendJson(res, result.status, result);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err?.message || "配对请求无效" });
    }
    return true;
  }

  // Client JS error reporting (best-effort, allowed even if unpaired so boot crashes are visible on Mac)
  if (pathname === "/m/api/client-error" && req.method === "POST") {
    try {
      const body = await readJsonBody(req, 16 * 1024);
      const msg = String(body?.message || "unknown error").slice(0, 300);
      const stack = String(body?.stack || "").slice(0, 400);
      console.error(`[mobile-client-error] v=${body?.version || "?"} ${msg}${stack ? ` | ${stack}` : ""}`);
      sendJson(res, 200, { ok: true });
    } catch {
      sendJson(res, 200, { ok: true });
    }
    return true;
  }

  // All remaining /m/api/* routes require valid device bearer token
  const authRes = verifyMobileBearerToken(extractMobileBearer(req, url));
  if (!authRes.ok) {
    sendJson(res, authRes.status, {
      ok: false,
      code: authRes.code,
      error: authRes.error,
    });
    return true;
  }
  const device = authRes.device;

  // --- Status / ping ---
  if (pathname === "/m/api/status" && req.method === "GET") {
    sendJson(res, 200, {
      ok: true,
      online: true,
      app_version: getCurrentAppVersion(),
      theme: getDesktopTheme(),
      server_time: new Date().toISOString(),
      device,
      default_target: describeDefaultTarget(),
      schedule: getScheduleStatusSummary(),
      schedule_presets: getDesktopSchedulePresets(),
    });
    return true;
  }

  // --- Queue image serving (authenticated) ---
  const imgMatch = pathname.match(/^\/m\/api\/queue\/([^/]+)\/images\/(\d+)$/);
  if (imgMatch && req.method === "GET") {
    const imgFile = getQueueItemImageFile(decodeURIComponent(imgMatch[1]), Number(imgMatch[2]));
    if (!imgFile || !imgFile.path || !fs.existsSync(imgFile.path)) {
      sendJson(res, 404, { ok: false, error: "图片不存在或已清理" });
      return true;
    }
    const ext = path.extname(imgFile.path).toLowerCase();
    const mimeMap = {
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".webp": "image/webp",
      ".gif": "image/gif",
    };
    const buf = await fsp.readFile(imgFile.path);
    res.writeHead(200, {
      "Content-Type": mimeMap[ext] || "application/octet-stream",
      "Cache-Control": "private, max-age=300",
    });
    res.end(buf);
    return true;
  }

  // --- Queue list ---
  if (pathname === "/m/api/queue" && req.method === "GET") {
    const defaultTarget = describeDefaultTarget();
    const autoForward = defaultTarget.auto_forward;
    const nowMs = Date.now();
    const allSanitized = listQueueItems()
      .map((it) => sanitizeQueueItemForMobile(it, { autoForward }))
      .filter(Boolean);
    const items = [];
    const systemItems = [];
    let archivedCount = 0;
    for (const it of allSanitized) {
      if (it.is_system_task) {
        const ts = Date.parse(it.updated_at || it.created_at || "");
        if (it.status === "failed" && Number.isFinite(ts) && nowMs - ts > AUTO_ARCHIVE_FAILED_MS) {
          archivedCount++;
          continue;
        }
        systemItems.push(it);
      } else {
        items.push(it);
      }
    }
    const userPendingCount = items.filter((it) => it.status === "pending" || it.status === "running").length;
    sendJson(res, 200, {
      ok: true,
      items,
      system_items: systemItems,
      archived_system_count: archivedCount,
      user_pending_count: userPendingCount,
      default_target: defaultTarget,
      schedule: getScheduleStatusSummary(),
      schedule_presets: getDesktopSchedulePresets(),
      updated_at: new Date().toISOString(),
    });
    return true;
  }

  // --- Queue create / dispatch (default target ONLY, idempotent via client_msg_id, multi-image) ---
  if (pathname === "/m/api/queue" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const content = String(body?.content || "").trim();
      const rawImages = Array.isArray(body?.images) ? body.images.slice(0, 10) : [];
      const cleanImages = rawImages
        .map((im, idx) => ({
          base64: String(typeof im === "string" ? im : im?.base64 || "").trim(),
          name: String((typeof im === "object" && im?.name) || `photo-${idx + 1}.jpg`).slice(0, 80),
        }))
        .filter((im) => im.base64.length > 0);

      if (!content && cleanImages.length === 0) {
        sendJson(res, 400, { ok: false, error: "请输入消息内容或添加图片" });
        return true;
      }

      const clientMsgId = String(body?.client_msg_id || "").trim().slice(0, 120);
      if (clientMsgId) {
        const existingDup = findQueueItemByClientMsgId(clientMsgId);
        if (existingDup) {
          sendJson(res, 200, {
            ok: true,
            duplicate: true,
            item: sanitizeQueueItemForMobile(existingDup),
            default_target: describeDefaultTarget(),
          });
          return true;
        }
      }

      const mode = String(body?.mode || "immediate").trim().toLowerCase();
      const isScheduled = mode === "schedule" || Boolean(String(body?.scheduled_at || "").trim());
      const isEnqueueOnly = mode === "enqueue";

      let scheduledAtIso = "";
      if (isScheduled) {
        if (body?.acknowledge_schedule_risk === true) {
          setSetting("scheduled_send_risk_ack", "1");
          setSetting("scheduled_send_enabled", "1");
        }
        const schedStatus = getScheduleStatusSummary();
        if (!schedStatus.enabled) {
          sendJson(res, 400, {
            ok: false,
            code: schedStatus.acknowledged ? "SCHEDULE_DISABLED" : "SCHEDULE_ACK_REQUIRED",
            error: schedStatus.acknowledged
              ? "定时发送开关已关闭，请确认开启后再使用单次定时"
              : "首次使用单次定时前，请先阅读并确认封号风险提示",
            schedule: schedStatus,
          });
          return true;
        }
        const targetMs = Date.parse(String(body?.scheduled_at || "").trim());
        if (!Number.isFinite(targetMs)) {
          sendJson(res, 400, { ok: false, error: "请选择有效的定时发送时间" });
          return true;
        }
        if (targetMs < Date.now() - 60_000) {
          sendJson(res, 400, { ok: false, error: "定时时间不能早于当前时间" });
          return true;
        }
        scheduledAtIso = new Date(targetMs).toISOString();
      }

      // ALWAYS use desktop queue default target — ignore any client-provided target/agent/channel
      const resolved = resolveQueueForwardChannel({ explicit: "", getSetting });
      const forwardOn = !isScheduled && !isEnqueueOnly
        && isQueueAutoForwardOn(getSetting)
        && process.env.GC_DISABLE_AUTO_DELIVER !== "1";

      const actorLabel = `手机 · ${device.name}`;
      const item = addQueueItem({
        content,
        images: cleanImages,
        updated_by: actorLabel,
        target_channel: resolved.channel,
        scheduled_at: scheduledAtIso,
        schedule_status: isScheduled ? "scheduled" : "",
        status: "pending",
        client_msg_id: clientMsgId,
      });

      const autoDeliverOn = forwardOn && resolved.channel === "app" && !item.is_paused;
      if (autoDeliverOn && typeof triggerAutoDelivery === "function") {
        const t = setTimeout(() => {
          Promise.resolve(triggerAutoDelivery(item.id)).catch(() => {});
        }, 120);
        if (typeof t.unref === "function") t.unref();
      }

      const actionType = isScheduled ? "schedule" : (isEnqueueOnly ? "enqueue" : "dispatch");
      const summaryText = [
        content ? content.slice(0, 60) : "(仅图片)",
        cleanImages.length ? `[${cleanImages.length}张图]` : "",
        isScheduled ? `(定时 ${scheduledAtIso})` : "",
      ].filter(Boolean).join(" ");

      recordMobileAudit({
        device,
        action: actionType,
        target_id: item.id,
        summary: summaryText,
      });

      sendJson(res, 200, {
        ok: true,
        duplicate: false,
        item: sanitizeQueueItemForMobile(item),
        auto_delivery_scheduled: Boolean(autoDeliverOn),
        default_target: describeDefaultTarget(),
        ...(isScheduled ? { schedule: getScheduleStatusSummary() } : {}),
      });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err?.message || "发送失败，请重试" });
    }
    return true;
  }

  // --- Queue item action (pause / resume / cancel / move_up / move_down) ---
  const actionMatch = pathname.match(/^\/m\/api\/queue\/([^/]+)\/action$/);
  if (actionMatch && req.method === "POST") {
    try {
      const qId = decodeURIComponent(actionMatch[1]);
      const existing = getQueueItemById(qId);
      if (!existing) {
        sendJson(res, 404, { ok: false, error: "队列条目不存在" });
        return true;
      }
      const body = await readJsonBody(req, 16 * 1024);
      const action = String(body?.action || "").trim().toLowerCase();
      const actorLabel = `手机 · ${device.name}`;

      if (action === "pause") {
        const updated = updateQueueItem(qId, { is_paused: true, updated_by: actorLabel });
        recordMobileAudit({ device, action: "pause", target_id: qId, summary: (existing.content || "").slice(0, 60) });
        sendJson(res, 200, { ok: true, action, item: sanitizeQueueItemForMobile(updated) });
        return true;
      }
      if (action === "resume") {
        if (existing.scheduled_at) {
          const targetMs = Date.parse(existing.scheduled_at);
          if (Number.isFinite(targetMs) && (Date.now() - targetMs > LATE_EXPIRE_WINDOW_MS)) {
            sendJson(res, 400, { ok: false, error: "原定时间已超过 2 小时，无法恢复" });
            return true;
          }
        }
        const updated = updateQueueItem(qId, { is_paused: false, updated_by: actorLabel });
        recordMobileAudit({ device, action: "resume", target_id: qId, summary: (existing.content || "").slice(0, 60) });
        sendJson(res, 200, { ok: true, action, item: sanitizeQueueItemForMobile(updated) });
        return true;
      }
      if (action === "cancel") {
        const updated = updateQueueItem(qId, {
          status: "done",
          schedule_status: "cancelled",
          is_paused: false,
          updated_by: actorLabel,
        });
        recordMobileAudit({ device, action: "cancel", target_id: qId, summary: (existing.content || "").slice(0, 60) });
        sendJson(res, 200, { ok: true, action, item: sanitizeQueueItemForMobile(updated) });
        return true;
      }
      if (action === "move_up" || action === "move_down") {
        const dir = action === "move_down" ? "down" : "up";
        const moved = reorderQueueItem(qId, dir);
        recordMobileAudit({ device, action, target_id: qId, summary: dir === "up" ? "上移队列条目" : "下移队列条目" });
        sendJson(res, 200, { ok: true, action, moved: Boolean(moved?.moved), item: sanitizeQueueItemForMobile(getQueueItemById(qId)) });
        return true;
      }

      sendJson(res, 400, { ok: false, error: `不支持的操作: ${action}` });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err?.message || "操作失败" });
    }
    return true;
  }

  // --- Quota (READ-ONLY) ---
  if (pathname === "/m/api/quota") {
    if (req.method !== "GET") {
      sendJson(res, 405, { ok: false, error: "额度页为只读接口" });
      return true;
    }
    const refresh = url?.searchParams?.get("refresh") === "1";
    const payload = await buildMobileQuotaPayload({ refresh });
    sendJson(res, 200, payload);
    return true;
  }

  // --- News (READ-ONLY + read state writeback) ---
  if (pathname === "/m/api/news" && req.method === "GET") {
    if (getSetting("news_enabled", "1") === "0") {
      sendJson(res, 200, {
        ok: true,
        disabled: true,
        items: [],
        days: [],
        tab_counts: {},
        total_unread: 0,
        updated_at: new Date().toISOString(),
      });
      return true;
    }
    const rawTab = String(url?.searchParams?.get("tab") || "hot").trim().toLowerCase();
    const tab = ["hot", "official", "freebies", "github", "forum"].includes(rawTab) ? rawTab : "hot";
    const onlyUnread = url?.searchParams?.get("onlyUnread") === "1";
    const force = url?.searchParams?.get("force") === "1";
    const extraSourcesEnabled = getSetting("news_extra_sources_enabled", "0") === "1";
    const mixFreebiesInHot = getSetting("freebies_mix_into_hot", "0") === "1";
    const result = await getIntelFeedView({
      tab,
      onlyUnread,
      mixFreebiesInHot,
      force,
      includeExtraSources: extraSourcesEnabled,
    });
    const days = Array.isArray(result.days) ? result.days : [];
    const flatItems = Array.isArray(result.items) && result.items.length
      ? result.items
      : days.flatMap((d) => (Array.isArray(d?.items) ? d.items : []));
    const sanitizedItems = flatItems.slice(0, 120).map((it) => ({
      id: it.id,
      tab: it.tab_group || it.tab || tab,
      is_freebie: (it.tab_group || it.tab) === "freebies" || Boolean(it.is_freebie),
      source_name: it.source_label || it.source_name || "",
      title: it.title || "",
      title_zh: it.title_zh || it.title || "",
      summary: it.summary || "",
      summary_zh: it.summary_zh || it.summary || "",
      url: it.url || it.canonical_url || "",
      user_state: it.user_state || "unread",
      published_at: it.published_at || "",
      fetched_at: it.fetched_at || "",
    }));
    sendJson(res, 200, {
      ok: true,
      tab,
      days,
      items: sanitizedItems,
      tab_counts: result.tab_counts || {},
      total_unread: Number(result.total_unread || 0),
      updated_at: new Date().toISOString(),
    });
    return true;
  }

  const newsReadMatch = pathname.match(/^\/m\/api\/news\/(\d+)\/read$/);
  if (newsReadMatch && req.method === "POST") {
    const id = Number(newsReadMatch[1]);
    const outcome = updateIntelItemState(id, "read");
    if (!outcome.ok) {
      sendJson(res, 400, outcome);
      return true;
    }
    broadcastSse?.("news_updated", {
      action: "state",
      id,
      state: outcome.item?.user_state || "read",
      tab_counts: outcome.tab_counts,
      total_unread: outcome.total_unread,
    });
    sendJson(res, 200, {
      ok: true,
      id,
      state: outcome.item?.user_state || "read",
      tab_counts: outcome.tab_counts,
      total_unread: outcome.total_unread,
    });
    return true;
  }

  // Explicitly refuse any other path (minimum privilege)
  sendJson(res, 404, { ok: false, error: "手机端不支持该接口" });
  return true;
}
