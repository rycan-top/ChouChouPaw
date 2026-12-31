// Stage 2: One-shot Scheduled Queue Send (local-only, single-shot, serial dispatch)
// - Pure local execution: never uploads credentials, never reads browser cookies, never replays private APIs.
// - One-shot only (no daily/weekly repeat).
// - Scans due items every 15-30s (default 15s), reuses atomic claim to prevent duplicate delivery.
// - Serial delivery with inter-task gap when multiple items are due at the same time.
// - Sleep/app-closed recovery: <= 2h late -> catch-up send marked `late_sent`; > 2h late -> marked `expired` + notify user.
// - No cascading auto-retries on failure: marks `failed` with clear `failure_reason` for manual retry.

import {
  claimScheduledQueueItem,
  cleanupQueueItemAttachments,
  composeQueueItemSendText,
  countTodayScheduledItems,
  getAllSettings,
  getQueueItemById,
  getSetting,
  listQueueItems,
  listScheduledQueueItems,
  markScheduledItemDue,
  markScheduledItemExpired,
  markScheduledItemFailed,
  recoverStuckSendingScheduledItems,
  settleScheduledQueueItem,
  updateQueueItem,
} from "./db.js";
import { deliverQueueItemToGeminiApp, hasTargetedExistingSession } from "./gemini_auto_deliver.js";
import { pasteToGeminiApp } from "./launcher.js";
import { createResearchJob, getWebBridgeStatus, waitForWebBridgeClaim } from "../research_bridge.js";
import { sendNotification } from "../platform.js";

export const SCHEDULE_WARNING_TEXT =
  "定时发送是自动操作你的 Gemini 账号。只支持单次定时，不支持每天/每周重复执行——重复自动执行容易被判定为机器人行为，有封号风险。请只在你自己的账号、低频使用。";
export const SCHEDULE_WARNING_CONFIRM_LABEL = "我知道了，开启";
export const SCHEDULE_WARNING_CANCEL_LABEL = "取消";

export const SCHEDULE_SCAN_INTERVAL_MS = 15_000; // 15s (within 15-30s spec)
export const LATE_SEND_THRESHOLD_MS = 60_000; // > 60s past scheduled_at counts as late catch-up
export const LATE_EXPIRE_WINDOW_MS = 2 * 60 * 60 * 1000; // > 2 hours late -> expired, no auto-send
export const SERIAL_DISPATCH_GAP_MS = 4_000; // gap between serially dispatched due tasks
export const DEFAULT_DAILY_SCHEDULE_LIMIT = 10;
export const LIVE_BUSY_SNAPSHOT_TTL_MS = 45_000;

const liveBusySnapshot = {
  updatedAtMs: 0,
  busy: false,
  composerHasText: false,
  activeSessionKey: "",
  sessions: new Map(), // sessionKey -> { busy: boolean, awaiting_approval: boolean, composer_has_text: boolean }
};

export function getScheduledSessionTargetKey(item) {
  if (!item || typeof item !== "object") return "";
  const rawKey = String(item.session_key || "").trim();
  const convId = String(item.gemini_conv_id || "").trim();
  const isWeb =
    item.target_channel === "web" ||
    rawKey.startsWith("web:") ||
    rawKey === "sess_gemini_web" ||
    rawKey === "web_new";
  if (isWeb) {
    if (convId) return `web:${convId}`;
    if (rawKey.startsWith("web:") && rawKey.length > 4) return rawKey;
    return "";
  }
  if (!rawKey || rawKey === "sess_default" || rawKey === "sess_new" || rawKey.startsWith("sess_new_")) {
    return convId ? `conv:${convId}` : "";
  }
  return rawKey;
}

export function updateLiveSessionBusySnapshot(payload = {}, nowMs = Date.now()) {
  const prevBusyKeys = new Set();
  for (const [k, v] of liveBusySnapshot.sessions.entries()) {
    if (v?.busy || v?.awaiting_approval || v?.composer_has_text) prevBusyKeys.add(k);
  }
  const prevGlobalBlocked = liveBusySnapshot.busy || liveBusySnapshot.composerHasText;

  const nextSessions = new Map();
  const list = Array.isArray(payload.sessions) ? payload.sessions : [];
  for (const s of list) {
    const k = String(s?.session_key || s?.key || "").trim();
    if (!k) continue;
    nextSessions.set(k, {
      busy: Boolean(s.busy),
      awaiting_approval: Boolean(s.awaiting_approval),
      composer_has_text: Boolean(s.composer_has_text),
    });
  }
  const activeKey = String(payload.active_session_key || payload.session_key || "").trim();
  if (activeKey && !nextSessions.has(activeKey)) {
    nextSessions.set(activeKey, {
      busy: Boolean(payload.busy),
      awaiting_approval: Boolean(payload.awaiting_approval),
      composer_has_text: Boolean(payload.composer_has_text),
    });
  }

  liveBusySnapshot.updatedAtMs = Number(nowMs) || Date.now();
  liveBusySnapshot.busy = Boolean(payload.busy);
  liveBusySnapshot.composerHasText = Boolean(payload.composer_has_text);
  liveBusySnapshot.activeSessionKey = activeKey;
  liveBusySnapshot.sessions = nextSessions;

  const becameIdleKeys = [];
  for (const k of prevBusyKeys) {
    const cur = nextSessions.get(k);
    if (!cur || (!cur.busy && !cur.awaiting_approval && !cur.composer_has_text)) {
      becameIdleKeys.push(k);
    }
  }
  const curGlobalBlocked = liveBusySnapshot.busy || liveBusySnapshot.composerHasText;
  const becameIdle = becameIdleKeys.length > 0 || (prevGlobalBlocked && !curGlobalBlocked);
  return { becameIdle, becameIdleKeys };
}

export function getLiveSessionBusySnapshot(nowMs = Date.now()) {
  const ageMs = nowMs - liveBusySnapshot.updatedAtMs;
  if (!liveBusySnapshot.updatedAtMs || ageMs > LIVE_BUSY_SNAPSHOT_TTL_MS) {
    return null;
  }
  return {
    updatedAtMs: liveBusySnapshot.updatedAtMs,
    busy: liveBusySnapshot.busy,
    composerHasText: liveBusySnapshot.composerHasText,
    activeSessionKey: liveBusySnapshot.activeSessionKey,
    sessions: liveBusySnapshot.sessions,
  };
}

export function resetLiveSessionBusySnapshot() {
  liveBusySnapshot.updatedAtMs = 0;
  liveBusySnapshot.busy = false;
  liveBusySnapshot.composerHasText = false;
  liveBusySnapshot.activeSessionKey = "";
  liveBusySnapshot.sessions = new Map();
}

export function defaultCheckSessionBusy(item, nowMs = Date.now()) {
  const targetKey = getScheduledSessionTargetKey(item);
  if (targetKey) {
    try {
      const inProgress = listQueueItems("in_progress");
      const conflict = inProgress.find(
        (x) => x && x.id !== item.id && getScheduledSessionTargetKey(x) === targetKey,
      );
      if (conflict) {
        return { busy: true, reason: "当前会话有正在发送中的任务，完成后自动顺延发送" };
      }
    } catch {}
  }

  const rawKey = String(item?.session_key || "").trim();
  const isWeb =
    item?.target_channel === "web" ||
    rawKey.startsWith("web:") ||
    rawKey === "sess_gemini_web" ||
    rawKey === "web_new";

  if (isWeb) {
    const wb = getWebBridgeStatus();
    if (wb?.online && wb?.busy) {
      return { busy: true, reason: "Gemini 网页版正在回复上一条消息，完成后自动顺延发送" };
    }
    return { busy: false, reason: "" };
  }

  const snap = getLiveSessionBusySnapshot(nowMs);
  if (!snap) return { busy: false, reason: "" };

  if (targetKey && snap.sessions.has(targetKey)) {
    const st = snap.sessions.get(targetKey);
    if (st?.busy || st?.awaiting_approval || st?.composer_has_text) {
      return {
        busy: true,
        reason: st.composer_has_text
          ? "Gemini 输入框已有未发送内容，清空或发出后自动顺延发送"
          : st.awaiting_approval
            ? "当前会话正在等待确认，完成后自动顺延发送"
            : "当前会话正在回复上一条消息，完成后自动顺延发送",
      };
    }
    return { busy: false, reason: "" };
  }

  const isNewChat = rawKey === "sess_new" || rawKey.startsWith("sess_new_");
  if (!isNewChat && snap.composerHasText && (!targetKey || snap.activeSessionKey === targetKey)) {
    return { busy: true, reason: "Gemini 输入框已有未发送内容，清空或发出后自动顺延发送" };
  }
  if (snap.busy && (!targetKey || !snap.activeSessionKey || snap.activeSessionKey === targetKey)) {
    return { busy: true, reason: "当前会话正在回复上一条消息，完成后自动顺延发送" };
  }
  return { busy: false, reason: "" };
}

export const VALID_SCHEDULE_STATUSES = new Set([
  "",
  "scheduled",
  "due",
  "sending",
  "sent",
  "late_sent",
  "expired",
  "cancelled",
  "failed",
]);

/**
 * Pure classification of a scheduled item at `nowMs`.
 * Returns:
 * - { action: "skip", reason }
 * - { action: "wait", remainingMs }
 * - { action: "expire", lateMs, reason }
 * - { action: "dispatch", lateMs, isLate }
 */
export function evaluateScheduledItemAt(
  item,
  nowMs = Date.now(),
  { lateThresholdMs = LATE_SEND_THRESHOLD_MS, expireWindowMs = LATE_EXPIRE_WINDOW_MS } = {},
) {
  if (!item || !item.scheduled_at) {
    return { action: "skip", reason: "not_scheduled" };
  }
  if (item.is_paused) {
    return { action: "skip", reason: "paused" };
  }
  if (item.status !== "pending") {
    return { action: "skip", reason: `status_${item.status || "unknown"}` };
  }
  const st = String(item.schedule_status || "");
  if (st !== "scheduled" && st !== "due") {
    return { action: "skip", reason: `schedule_status_${st || "empty"}` };
  }
  const targetMs = Date.parse(String(item.scheduled_at));
  if (!Number.isFinite(targetMs)) {
    return { action: "expire", lateMs: 0, reason: "定时时间格式无效，已作废" };
  }
  const diffMs = nowMs - targetMs;
  if (diffMs < 0) {
    return { action: "wait", remainingMs: -diffMs };
  }
  if (diffMs > expireWindowMs) {
    const hours = (diffMs / (60 * 60 * 1000)).toFixed(1);
    return {
      action: "expire",
      lateMs: diffMs,
      reason: `错过预定发送时间超过 2 小时（已超时 ${hours} 小时），已自动作废不再发送`,
    };
  }
  return {
    action: "dispatch",
    lateMs: diffMs,
    isLate: diffMs > lateThresholdMs,
  };
}

/**
 * Default local delivery adapter reusing existing queue delivery layers
 * (Web bridge for web-targeted items; Gemini.app paste/auto-deliver for desktop items).
 */
export async function defaultDispatchScheduledItem(item) {
  const composedText = composeQueueItemSendText(item);
  if (!composedText && !item.has_image) {
    return { ok: false, error: "任务内容为空，无法发送" };
  }

  const isWeb =
    item.target_channel === "web" ||
    String(item.session_key || "").startsWith("web:") ||
    item.session_key === "sess_gemini_web" ||
    item.session_key === "web_new";

  if (isWeb) {
    const wb = getWebBridgeStatus();
    if (!wb?.online || !wb?.tab_url) {
      return {
        ok: false,
        error: "未检测到已连接的 Gemini 网页版扩展或打开的标签页，请打开 gemini.google.com 后手动重试",
      };
    }
    const sKey = String(item.session_key || "");
    const convId = String(item.gemini_conv_id || "").trim();
    const targetUrl = convId
      ? `https://gemini.google.com/app/${convId}`
      : sKey.startsWith("web:")
        ? `https://gemini.google.com/app/${sKey.slice(4)}`
        : "https://gemini.google.com/app";
    const job = createResearchJob({
      title: composedText.slice(0, 48) || "定时队列任务",
      prompt: composedText,
      target: "gemini_web",
      target_url: targetUrl,
      mode: "chat",
    });
    const claimRes = await waitForWebBridgeClaim(job.id, { timeoutMs: 12_000 });
    if (claimRes?.claimed) {
      return { ok: true, channel: "web" };
    }
    return {
      ok: false,
      error: claimRes?.error || "网页版扩展未能在超时内领取该定时任务，请检查标签页状态后手动重试",
    };
  }

  // Desktop Gemini.app channel
  if (hasTargetedExistingSession(item)) {
    const pasteRes = await pasteToGeminiApp(composedText, {
      autoSend: true,
      createNewChat: false,
      appName: "Gemini",
    });
    if (pasteRes?.pasted) {
      return { ok: true, channel: "app" };
    }
    const errMsg = pasteRes?.needs_accessibility
      ? "缺少 macOS 辅助功能权限，定时发送失败，请授权后手动重试"
      : (pasteRes?.hint || pasteRes?.error || "未能将定时任务投递到 Gemini.app，请检查窗口状态后手动重试");
    return { ok: false, error: errMsg };
  }

  // New-chat / default Gemini.app delivery: reuse deliverQueueItemToGeminiApp (without internal re-claim since scheduler holds atomic claim)
  const delRes = await deliverQueueItemToGeminiApp(
    { ...item, is_paused: false },
    {
      composedText,
      manualRetry: true,
      autoDeliverEnabled: true,
      claimFn: null,
      settleFn: null,
      updateDeliveryStateFn: null,
    },
  );
  if (delRes?.delivered) {
    return { ok: true, channel: "app" };
  }
  return {
    ok: false,
    error: delRes?.error || "定时投递到 Gemini.app 失败，请检查 Gemini.app 状态后手动重试",
  };
}

/**
 * Create a self-contained, testable one-shot queue scheduler.
 * Supports fake clocks (`nowFn`), custom sleep (`sleepFn`), custom dispatcher (`dispatchFn`),
 * and custom notification/broadcast callbacks for deterministic unit tests.
 */
export function createQueueScheduler({
  nowFn = () => Date.now(),
  sleepFn = (ms) => new Promise((r) => setTimeout(r, ms)),
  isEnabledFn = () => getSetting("scheduled_send_enabled", "0") === "1",
  dispatchFn = defaultDispatchScheduledItem,
  checkSessionBusyFn = defaultCheckSessionBusy,
  notifyFn = (title, body) => {
    try {
      return sendNotification(title, body);
    } catch {
      return { ok: false };
    }
  },
  onEventFn = null,
  scanIntervalMs = SCHEDULE_SCAN_INTERVAL_MS,
  lateThresholdMs = LATE_SEND_THRESHOLD_MS,
  expireWindowMs = LATE_EXPIRE_WINDOW_MS,
  serialGapMs = SERIAL_DISPATCH_GAP_MS,
} = {}) {
  let timer = null;
  let running = false;

  const emitEvt = (type, payload) => {
    if (typeof onEventFn === "function") {
      try {
        onEventFn(type, payload);
      } catch {}
    }
  };

  async function dispatchSingleItem(item, { isLate = false, isManualRetry = false } = {}) {
    const claimToken = `sched_${nowFn().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const claimed = claimScheduledQueueItem(item.id, claimToken, { allowFailedRetry: isManualRetry });
    if (!claimed) {
      return { ok: false, skipped: true, reason: "already_claimed" };
    }
    emitEvt("sending", { id: item.id, item: claimed });

    let result;
    try {
      result = await dispatchFn(claimed);
    } catch (err) {
      result = { ok: false, error: err?.message || String(err) };
    }

    if (result?.ok) {
      const finalScheduleStatus = isLate ? "late_sent" : "sent";
      const settled = settleScheduledQueueItem(item.id, claimToken, {
        outcome: finalScheduleStatus,
        failure_reason: "",
      });
      if (settled) {
        cleanupQueueItemAttachments(item.id);
      }
      emitEvt(finalScheduleStatus, { id: item.id, item: settled });
      if (isLate) {
        notifyFn(
          "定时任务已补发（迟发）",
          `原定任务已补发完成：${String(claimed.content || "").replace(/\s+/g, " ").slice(0, 60)}`,
        );
      }
      return { ok: true, status: finalScheduleStatus, item: settled };
    }

    const reason = String(result?.error || "定时发送失败，请检查 Gemini 状态后手动重试").slice(0, 400);
    const failed = settleScheduledQueueItem(item.id, claimToken, {
      outcome: "failed",
      failure_reason: reason,
    });
    emitEvt("failed", { id: item.id, reason, item: failed });
    notifyFn("定时发送失败", `${reason.slice(0, 90)}`);
    return { ok: false, status: "failed", error: reason, item: failed };
  }

  async function runTick() {
    if (running) return { ok: true, skipped: true, reason: "tick_in_flight" };
    if (!isEnabledFn()) {
      return { ok: true, skipped: true, reason: "disabled" };
    }
    running = true;
    const summary = {
      scanned: 0,
      dispatched: 0,
      sent: 0,
      late_sent: 0,
      expired: 0,
      failed: 0,
      deferred: 0,
      skipped: 0,
    };
    try {
      const candidates = listScheduledQueueItems({ activeOnly: true });
      const dueQueue = [];

      for (const item of candidates) {
        summary.scanned += 1;
        const evalRes = evaluateScheduledItemAt(item, nowFn(), {
          lateThresholdMs,
          expireWindowMs,
        });
        if (evalRes.action === "skip" || evalRes.action === "wait") {
          summary.skipped += 1;
          continue;
        }
        if (evalRes.action === "expire") {
          const expiredItem = markScheduledItemExpired(item.id, evalRes.reason);
          if (expiredItem) {
            summary.expired += 1;
            emitEvt("expired", { id: item.id, reason: evalRes.reason, item: expiredItem });
            notifyFn(
              "定时任务已作废",
              `${evalRes.reason}（${String(item.content || "").replace(/\s+/g, " ").slice(0, 48)}）`,
            );
          }
          continue;
        }
        if (evalRes.action === "dispatch") {
          if (item.schedule_status === "scheduled") {
            markScheduledItemDue(item.id);
          }
          dueQueue.push({ item, isLate: evalRes.isLate });
        }
      }

      // Serial dispatch with gap between multiple simultaneously due tasks
      const dispatchedSessionsInTick = new Set();
      let dispatchedAnyInTick = false;
      for (let i = 0; i < dueQueue.length; i += 1) {
        if (!isEnabledFn()) break; // stop immediately if user toggled off mid-batch
        const entry = dueQueue[i];
        // Re-check latest DB row before claiming (user may have paused/cancelled/rescheduled during gap)
        const freshItem = getQueueItemById(entry.item.id);
        const reEval = evaluateScheduledItemAt(freshItem, nowFn(), {
          lateThresholdMs,
          expireWindowMs,
        });
        if (reEval.action !== "dispatch") {
          summary.skipped += 1;
          continue;
        }

        const targetSessKey = getScheduledSessionTargetKey(freshItem);
        let busyCheck = null;
        if (targetSessKey && dispatchedSessionsInTick.has(targetSessKey)) {
          busyCheck = {
            busy: true,
            reason: "同会话上一条定时任务刚发出，等待回复完成后自动顺延",
          };
        } else if (typeof checkSessionBusyFn === "function") {
          try {
            busyCheck = await checkSessionBusyFn(freshItem, nowFn());
          } catch {
            busyCheck = null;
          }
        }
        if (busyCheck?.busy) {
          const deferReason = String(busyCheck.reason || "当前会话正在回复中，完成后自动顺延发送").slice(0, 240);
          const deferredItem = updateQueueItem(freshItem.id, {
            schedule_status: "due",
            failure_reason: deferReason,
            updated_by: "Scheduler",
          });
          summary.deferred += 1;
          emitEvt("deferred", { id: freshItem.id, reason: deferReason, item: deferredItem || freshItem });
          continue;
        }

        if (dispatchedAnyInTick && serialGapMs > 0) {
          await sleepFn(serialGapMs);
        }
        const out = await dispatchSingleItem(freshItem, { isLate: reEval.isLate });
        if (!out.skipped) {
          dispatchedAnyInTick = true;
          summary.dispatched += 1;
          if (out.status === "sent") summary.sent += 1;
          else if (out.status === "late_sent") summary.late_sent += 1;
          else if (out.status === "failed") summary.failed += 1;
          if (out.ok && targetSessKey) {
            dispatchedSessionsInTick.add(targetSessKey);
          }
        }
      }

      return { ok: true, ...summary };
    } finally {
      running = false;
    }
  }

  async function retryItemManually(id) {
    const item = getQueueItemById(id);
    if (!item || !item.scheduled_at) {
      return { ok: false, error: "未找到对应的定时任务" };
    }
    if (item.schedule_status !== "failed" && item.schedule_status !== "expired") {
      return { ok: false, error: "仅支持重试失败或作废的定时任务" };
    }
    const targetMs = Date.parse(String(item.scheduled_at));
    const isLate = Number.isFinite(targetMs) && (nowFn() - targetMs > lateThresholdMs);
    return dispatchSingleItem(item, { isLate, isManualRetry: true });
  }

  function start() {
    if (timer) return;
    // On startup/recovery: never blindly re-send items left in `sending` across a crash
    try {
      const recovered = recoverStuckSendingScheduledItems();
      if (recovered > 0) {
        emitEvt("recovered", { count: recovered });
      }
    } catch {}
    // Run an immediate catch-up tick shortly after boot, then poll on interval
    const bootTimer = setTimeout(() => {
      runTick().catch(() => {});
    }, 1500);
    bootTimer.unref?.();

    const interval = Math.max(5_000, Math.min(30_000, Number(scanIntervalMs) || SCHEDULE_SCAN_INTERVAL_MS));
    timer = setInterval(() => {
      runTick().catch(() => {});
    }, interval);
    timer.unref?.();
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    runTick,
    retryItemManually,
    start,
    stop,
    isRunning: () => running,
  };
}

let singletonScheduler = null;

export function getOrStartQueueScheduler({ onEventFn = null } = {}) {
  if (singletonScheduler) return singletonScheduler;
  singletonScheduler = createQueueScheduler({ onEventFn });
  if (process.env.GC_DISABLE_QUEUE_SCHEDULER !== "1" && process.env.NODE_ENV !== "test") {
    singletonScheduler.start();
  }
  return singletonScheduler;
}

export function getScheduleStatusSummary(nowMs = Date.now()) {
  const settings = getAllSettings();
  const dailyLimit = Number(settings.scheduled_daily_limit || DEFAULT_DAILY_SCHEDULE_LIMIT);
  const todayCount = countTodayScheduledItems(nowMs);
  return {
    enabled: Boolean(settings.scheduled_send_enabled),
    ack_at: settings.schedule_ack_at || "",
    acknowledged: Boolean(settings.schedule_ack_at),
    daily_limit: dailyLimit,
    today_count: todayCount,
    remaining_today: Math.max(0, dailyLimit - todayCount),
    over_limit: todayCount >= dailyLimit,
    warning_text: SCHEDULE_WARNING_TEXT,
    confirm_label: SCHEDULE_WARNING_CONFIRM_LABEL,
    cancel_label: SCHEDULE_WARNING_CANCEL_LABEL,
  };
}
