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

const MAX_MOBILE_BODY_BYTES = 16 * 1024 * 1024; // 16 MB for multi-image uploads
let _lastHolisticQuotaRefreshMs = 0;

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

function sanitizeQueueItemForMobile(item) {
  if (!item) return null;
  const normalizedStatus = normalizeMobileQueueStatus(item);
  const rawFailure = item.failure_reason || item.delivery_error || "";
  return {
    id: item.id,
    content: item.content || "",
    status: normalizedStatus,
    raw_status: item.status || "pending",
    is_paused: Boolean(item.is_paused),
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

function inferBillingType(provider, account, snapshot) {
  const pid = String(provider?.id || "").toLowerCase();
  const adapter = String(provider?.adapter || "").toLowerCase();
  const authType = String(account?.authType || "").toLowerCase();
  const planStr = String(snapshot?.plan || account?.plan || "").toLowerCase();
  if (
    pid.includes("-api")
    || pid.endsWith("api")
    || adapter.includes("api_balance")
    || adapter === "deepseek"
    || adapter === "openrouter"
    || adapter === "siliconflow"
    || authType === "api_key"
  ) {
    // Unless explicitly a coding/subscription plan
    if (/(plan|pro|max|plus|ultra|coding|套餐|订阅)/i.test(planStr)) return "plan";
    return "api";
  }
  return "plan";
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

function extractPrimaryMetrics(snapshot, unifiedRec) {
  const windows = Array.isArray(snapshot?.windows) && snapshot.windows.length
    ? snapshot.windows
    : (Array.isArray(unifiedRec?.windows) ? unifiedRec.windows : []);

  let usedPct = null;
  let remainingText = "";
  let resetAt = "";
  let resetLabel = "";

  if (windows.length > 0) {
    const w0 = windows[0];
    if (Number.isFinite(Number(w0.usedPercent))) {
      usedPct = Math.max(0, Math.min(100, Math.round(Number(w0.usedPercent) * 10) / 10));
    }
    resetAt = String(w0.resetAt || "");
    resetLabel = String(w0.resetLabel || w0.label || "");
    if (Number.isFinite(Number(w0.remaining)) && Number.isFinite(Number(w0.total)) && Number(w0.total) > 0) {
      remainingText = `剩余 ${w0.remaining} / ${w0.total}`;
    } else if (usedPct !== null) {
      remainingText = `剩余 ${Math.max(0, Math.round((100 - usedPct) * 10) / 10)}%`;
    }
  }

  if (usedPct === null && Number.isFinite(Number(snapshot?.usedPercent))) {
    usedPct = Math.max(0, Math.min(100, Math.round(Number(snapshot.usedPercent) * 10) / 10));
  }
  if (!remainingText) {
    const bal = snapshot?.balance ?? unifiedRec?.balance;
    const cur = snapshot?.currency || unifiedRec?.currency || "";
    if (bal !== undefined && bal !== null && Number.isFinite(Number(bal))) {
      remainingText = `余额 ${cur ? `${cur} ` : ""}${Number(bal).toFixed(2)}`;
    } else if (Number.isFinite(Number(snapshot?.remaining))) {
      remainingText = `剩余 ${snapshot.remaining}`;
    } else if (usedPct !== null) {
      remainingText = `剩余 ${Math.max(0, Math.round((100 - usedPct) * 10) / 10)}%`;
    } else {
      remainingText = "暂无实时数据";
    }
  }

  const remainingPct = usedPct !== null ? Math.max(0, Math.min(100, Math.round((100 - usedPct) * 10) / 10)) : null;
  const low = remainingPct !== null && remainingPct <= 20;

  return {
    used_percent: usedPct,
    remaining_percent: remainingPct,
    remaining_text: remainingText,
    reset_at: resetAt || String(snapshot?.resetAt || ""),
    reset_label: resetLabel || String(snapshot?.resetLabel || ""),
    low,
    windows: windows.slice(0, 4).map((w) => ({
      label: String(w.label || "额度窗口"),
      used_percent: Number.isFinite(Number(w.usedPercent)) ? Math.max(0, Math.min(100, Math.round(Number(w.usedPercent) * 10) / 10)) : null,
      remaining_percent: Number.isFinite(Number(w.usedPercent)) ? Math.max(0, Math.min(100, Math.round((100 - Number(w.usedPercent)) * 10) / 10)) : null,
      reset_at: String(w.resetAt || ""),
      reset_label: String(w.resetLabel || ""),
    })),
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
      const billingType = inferBillingType(p, a, snap);
      const metrics = extractPrimaryMetrics(snap, uRec);
      const history = getQuotaHistory(p.id, a.id, 7);
      const trend = computeQuotaTrend(history);
      const accountLabel = String(
        snap?.accountLabel
        || uRec?.accountLabel
        || a.label
        || "主账号",
      ).slice(0, 60);

      // Strictly whitelist safe read-only fields — NEVER include authRef, apiKey, token, cookie, secret
      cards.push({
        provider_id: p.id,
        provider_name: p.name || p.id,
        account_id: a.id,
        account_label: accountLabel,
        plan: String(snap?.plan || a.plan || ""),
        billing_type: billingType,
        billing_label: billingType === "api" ? "API 按量" : "套餐订阅",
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

  // Pairing exchange (single-use 5-min token -> device bearer token)
  if (pathname === "/m/api/pair/exchange" && req.method === "POST") {
    try {
      const body = await readJsonBody(req, 32 * 1024);
      const result = exchangePairingCode({
        pairToken: body?.pair_token || body?.token || "",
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
      server_time: new Date().toISOString(),
      device,
      default_target: describeDefaultTarget(),
      schedule: getScheduleStatusSummary(),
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
    const items = listQueueItems().map(sanitizeQueueItemForMobile);
    sendJson(res, 200, {
      ok: true,
      items,
      default_target: describeDefaultTarget(),
      schedule: getScheduleStatusSummary(),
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
