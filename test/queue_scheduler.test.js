// Stage 2 tests: One-shot Scheduled Queue Send
// Covers: warning dialog copy & ack requirement, master toggle auto-pause,
// daily limit with confirmation, scheduler state machine with fake clock,
// on-time / late_sent (<=2h) / expired (>2h) / failed (no auto-retry) / manual retry,
// serial dispatch gap, atomic anti-duplicate claim, crash recovery, and reschedule/pause/resume/cancel.

import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-sched-stage2-"));
process.env.CHOUCHOUPAW_DB_PATH = path.join(tmpDir, "data.db");
process.env.GC_DISABLE_AUTO_DELIVER = "1";
process.env.GC_DISABLE_QUEUE_SCHEDULER = "1";

const {
  addQueueItem,
  claimNextQueueItem,
  claimScheduledQueueItem,
  getQueueItemById,
  popNextQueueItem,
  recoverStuckSendingScheduledItems,
  setSetting,
  updateQueueItem,
} = await import("../src/cooperation/db.js");
const {
  LATE_EXPIRE_WINDOW_MS,
  SCHEDULE_WARNING_CANCEL_LABEL,
  SCHEDULE_WARNING_CONFIRM_LABEL,
  SCHEDULE_WARNING_TEXT,
  createQueueScheduler,
  defaultCheckSessionBusy,
  evaluateScheduledItemAt,
  resetLiveSessionBusySnapshot,
  updateLiveSessionBusySnapshot,
} = await import("../src/cooperation/queue_scheduler.js");
const { getCooperationToken, handleCooperationRequest } = await import("../src/cooperation/web.js");
const { renderCooperationHtml } = await import("../src/cooperation/web_html.js");

const TOKEN = getCooperationToken();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host}`);
  const handled = await handleCooperationRequest(req, res, url.pathname, url);
  if (!handled) {
    res.writeHead(404);
    res.end("not found");
  }
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();

async function reqJson(method, pathname, body = null) {
  const res = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-Cooperation-Token": TOKEN,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json() };
}

try {
  // 1. UI copy & scope boundaries (exact warning copy, no repeat options, no quota-reset preset, valid JS)
  const html = renderCooperationHtml("test-tok");
  assert.ok(html.includes(SCHEDULE_WARNING_TEXT), "HTML must contain exact warning dialog copy");
  assert.ok(html.includes(SCHEDULE_WARNING_CONFIRM_LABEL), "HTML must contain exact confirm button label");
  assert.ok(html.includes(SCHEDULE_WARNING_CANCEL_LABEL), "HTML must contain exact cancel button label");
  assert.ok(!html.includes("额度刷新后"), "Phase 2 preset 额度刷新后 must NOT be present");
  const schedBarMatch = html.match(/<div id="queueScheduleBar"[\s\S]*?<div class="unified-composer-footer">/);
  assert.ok(schedBarMatch, "queueScheduleBar must exist in queue composer");
  const schedBarHtml = schedBarMatch[0];
  assert.ok(schedBarHtml.includes("queueScheduleInput"), "Schedule bar must include custom datetime input");
  assert.ok(!schedBarHtml.includes("btnSchedQuick1h") && !schedBarHtml.includes("btnSchedQuickTom8"), "Schedule bar must NOT include quick preset buttons");
  assert.ok(!schedBarHtml.includes("仅支持单次定时"), "Schedule bar must NOT include one-shot hint text");
  assert.ok(!schedBarHtml.includes("每天") && !schedBarHtml.includes("每周") && !schedBarHtml.includes("重复"), "Schedule bar must NOT offer daily/weekly repeat options");
  assert.ok(!schedBarHtml.includes("模型") && !schedBarHtml.includes("思考强度"), "Schedule bar must NOT offer model or thinking-level selectors");
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  for (let i = 0; i < scripts.length; i += 1) {
    new vm.Script(scripts[i], { filename: `sched-inline-${i}.js` });
  }

  // 2. First-time enable MUST require warning ack; confirming records schedule_ack_at
  const rNoAck = await reqJson("POST", "/api/cooperation/settings", { scheduled_send_enabled: true });
  assert.equal(rNoAck.status, 400);
  assert.equal(rNoAck.data.code, "SCHEDULE_ACK_REQUIRED");

  const rAck = await reqJson("POST", "/api/cooperation/settings", {
    scheduled_send_enabled: true,
    schedule_ack_confirm: true,
    scheduled_daily_limit: 2,
  });
  assert.equal(rAck.status, 200);
  assert.equal(rAck.data.settings.scheduled_send_enabled, true);
  assert.ok(rAck.data.settings.schedule_ack_at, "schedule_ack_at must be persisted");
  assert.equal(rAck.data.settings.scheduled_daily_limit, 2);

  // 3. No daily limit enforcement: creating tasks beyond scheduled_daily_limit succeeds directly
  const baseNow = Date.parse("2026-12-29T10:00:00.000Z");
  const t1 = new Date(Date.now() + 3600_000).toISOString();
  const q1 = await reqJson("POST", "/api/cooperation/queue", { content: "定时任务 1", scheduled_at: t1 });
  assert.equal(q1.status, 200);
  assert.equal(q1.data.item.schedule_status, "scheduled");
  assert.equal(q1.data.auto_delivery_scheduled, false, "scheduled task must never immediate-deliver");

  const q2 = await reqJson("POST", "/api/cooperation/queue", { content: "定时任务 2", scheduled_at: t1 });
  assert.equal(q2.status, 200);

  const q3Confirmed = await reqJson("POST", "/api/cooperation/queue", {
    content: "定时任务 3（不限次数）",
    scheduled_at: t1,
  });
  assert.equal(q3Confirmed.status, 200);

  // Future scheduled items must NEVER be popped or claimed by non-scheduled queue consumers
  assert.equal(popNextQueueItem(), null, "popNextQueueItem must skip future scheduled tasks");
  assert.equal(claimNextQueueItem("Gemini"), null, "claimNextQueueItem must skip future scheduled tasks");

  // 4. Master toggle OFF pauses all active scheduled items and reports count
  const rOff = await reqJson("POST", "/api/cooperation/settings", { scheduled_send_enabled: false });
  assert.equal(rOff.status, 200);
  assert.equal(rOff.data.paused_scheduled_count, 3);
  assert.equal(getQueueItemById(q1.data.item.id).is_paused, true);
  assert.equal(getQueueItemById(q2.data.item.id).is_paused, true);

  // Re-enable master toggle (already acked -> no ack error)
  const rOnAgain = await reqJson("POST", "/api/cooperation/settings", { scheduled_send_enabled: true });
  assert.equal(rOnAgain.status, 200);

  // Cancel q2 and q3 so subsequent fake-clock scheduler tests have a clean slate
  const rCancel2 = await reqJson("POST", `/api/cooperation/queue/${q2.data.item.id}/schedule-action`, { action: "cancel" });
  assert.equal(rCancel2.data.item.schedule_status, "cancelled");
  await reqJson("POST", `/api/cooperation/queue/${q3Confirmed.data.item.id}/schedule-action`, { action: "cancel" });

  // Pause & resume & reschedule on q1
  const rResched1 = await reqJson("POST", `/api/cooperation/queue/${q1.data.item.id}/schedule-action`, {
    action: "reschedule",
    scheduled_at: new Date(baseNow + 60_000).toISOString(),
  });
  assert.equal(rResched1.status, 200);
  assert.equal(rResched1.data.item.is_paused, false);
  assert.equal(rResched1.data.item.schedule_status, "scheduled");

  // Pause q1 -> scheduler at due time must NOT send it
  await reqJson("POST", `/api/cooperation/queue/${q1.data.item.id}/schedule-action`, { action: "pause" });
  assert.equal(getQueueItemById(q1.data.item.id).is_paused, true);

  let fakeNow = baseNow + 65_000;
  const dispatchedIds = [];
  const notifications = [];
  const sleepCalls = [];
  const scheduler = createQueueScheduler({
    nowFn: () => fakeNow,
    sleepFn: async (ms) => { sleepCalls.push(ms); },
    isEnabledFn: () => true,
    dispatchFn: async (item) => {
      dispatchedIds.push({ id: item.id, at: fakeNow });
      return { ok: true };
    },
    notifyFn: (title, body) => {
      notifications.push({ title, body });
      return { ok: true };
    },
    serialGapMs: 3000,
  });

  // Paused item is skipped even when due
  const tickPaused = await scheduler.runTick();
  assert.equal(tickPaused.dispatched, 0);
  assert.equal(dispatchedIds.length, 0);

  // Resume q1 -> fires exactly once, marked `sent`
  updateQueueItem(q1.data.item.id, { is_paused: false });
  const tickOnTime = await scheduler.runTick();
  assert.equal(tickOnTime.sent, 1);
  assert.equal(dispatchedIds.length, 1);
  const q1After = getQueueItemById(q1.data.item.id);
  assert.equal(q1After.status, "sent");
  assert.equal(q1After.schedule_status, "sent");
  assert.equal(q1After.attempts, 1);

  // Re-running tick MUST NOT send again
  const tickRepeat = await scheduler.runTick();
  assert.equal(tickRepeat.dispatched, 0);
  assert.equal(dispatchedIds.length, 1);

  // 5. Sleep / App-closed catch-up: <= 2h late -> `late_sent` + notify
  const lateItem = addQueueItem({
    content: "睡眠错过 45 分钟的任务",
    scheduled_at: new Date(baseNow).toISOString(),
    schedule_status: "scheduled",
  });
  fakeNow = baseNow + 45 * 60 * 1000;
  const tickLate = await scheduler.runTick();
  assert.equal(tickLate.late_sent, 1);
  const lateAfter = getQueueItemById(lateItem.id);
  assert.equal(lateAfter.status, "sent");
  assert.equal(lateAfter.schedule_status, "late_sent");
  assert.ok(notifications.some((n) => n.title.includes("迟发")), "late send should notify user");

  // 6. Sleep / App-closed > 2h -> `expired`, NOT sent, notifies user
  const expItem = addQueueItem({
    content: "睡眠错过 3 小时的任务",
    scheduled_at: new Date(baseNow).toISOString(),
    schedule_status: "scheduled",
  });
  fakeNow = baseNow + LATE_EXPIRE_WINDOW_MS + 300_000;
  const prevDispatches = dispatchedIds.length;
  const tickExp = await scheduler.runTick();
  assert.equal(tickExp.expired, 1);
  assert.equal(dispatchedIds.length, prevDispatches, "expired item must NOT be dispatched");
  const expAfter = getQueueItemById(expItem.id);
  assert.equal(expAfter.schedule_status, "expired");
  assert.equal(expAfter.status, "failed");
  assert.ok(expAfter.failure_reason.includes("2 小时"), "expired item must explain 2-hour cutoff");
  assert.ok(notifications.some((n) => n.title.includes("作废")), "expired item must notify user");

  // 7. Serial dispatch with gap when multiple items are due at the same time
  const serialBase = baseNow + 10 * 3600 * 1000;
  const sA = addQueueItem({ content: "同时到期 A", scheduled_at: new Date(serialBase).toISOString(), schedule_status: "scheduled" });
  const sB = addQueueItem({ content: "同时到期 B", scheduled_at: new Date(serialBase).toISOString(), schedule_status: "scheduled" });
  fakeNow = serialBase + 5_000;
  const serialOrder = [];
  let inFlight = 0;
  let maxConcurrent = 0;
  const serialSched = createQueueScheduler({
    nowFn: () => fakeNow,
    sleepFn: async (ms) => { serialOrder.push(`gap:${ms}`); },
    isEnabledFn: () => true,
    dispatchFn: async (item) => {
      inFlight += 1;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      serialOrder.push(`send:${item.id}`);
      await new Promise((r) => setTimeout(r, 15));
      inFlight -= 1;
      return { ok: true };
    },
    notifyFn: () => ({ ok: true }),
    serialGapMs: 4000,
  });
  const tickSerial = await serialSched.runTick();
  assert.equal(tickSerial.sent, 2);
  assert.equal(maxConcurrent, 1, "simultaneous due items must dispatch strictly serially");
  assert.deepEqual(serialOrder, [`send:${sA.id}`, "gap:4000", `send:${sB.id}`]);

  // 8. Failure does NOT cascade auto-retry; manual retry executes once and succeeds
  const failTime = serialBase + 3600 * 1000;
  const failItem = addQueueItem({ content: "首次失败任务", scheduled_at: new Date(failTime).toISOString(), schedule_status: "scheduled" });
  fakeNow = failTime + 5_000;
  let shouldFail = true;
  let failDispatchCalls = 0;
  const failSched = createQueueScheduler({
    nowFn: () => fakeNow,
    sleepFn: async () => {},
    isEnabledFn: () => true,
    dispatchFn: async () => {
      failDispatchCalls += 1;
      if (shouldFail) return { ok: false, error: "Gemini.app 未打开" };
      return { ok: true };
    },
    notifyFn: () => ({ ok: true }),
  });
  const tickFail1 = await failSched.runTick();
  assert.equal(tickFail1.failed, 1);
  assert.equal(failDispatchCalls, 1);
  const f1 = getQueueItemById(failItem.id);
  assert.equal(f1.schedule_status, "failed");
  assert.equal(f1.failure_reason, "Gemini.app 未打开");
  assert.equal(f1.attempts, 1);

  // Subsequent automatic ticks MUST NOT retry failed item
  const tickFail2 = await failSched.runTick();
  assert.equal(tickFail2.dispatched, 0);
  assert.equal(failDispatchCalls, 1, "failed scheduled task must not auto-retry");

  // Manual retry succeeds
  shouldFail = false;
  const manualRes = await failSched.retryItemManually(failItem.id);
  assert.equal(manualRes.ok, true);
  assert.equal(failDispatchCalls, 2);
  const f2 = getQueueItemById(failItem.id);
  assert.equal(f2.schedule_status, "sent");
  assert.equal(f2.attempts, 2);
  assert.equal(f2.failure_reason, "");

  // 9. Atomic anti-duplicate claim: two racers -> exactly one wins
  const raceItem = addQueueItem({ content: "防重复竞争测试", scheduled_at: new Date(failTime).toISOString(), schedule_status: "scheduled" });
  const c1 = claimScheduledQueueItem(raceItem.id, "tok_A");
  const c2 = claimScheduledQueueItem(raceItem.id, "tok_B");
  assert.ok(c1, "first claimer must win");
  assert.equal(c2, null, "second claimer must be rejected");
  assert.equal(c1.schedule_status, "sending");

  // 10. Crash recovery: item stuck in `sending` becomes `failed` instead of blind re-send
  const recovered = recoverStuckSendingScheduledItems();
  assert.equal(recovered, 1);
  const raceAfterRecover = getQueueItemById(raceItem.id);
  assert.equal(raceAfterRecover.schedule_status, "failed");
  assert.ok(raceAfterRecover.failure_reason.includes("中断"));

  // 11. Cross-day unlimited scheduling: scheduling > limit on a future day (+48h) succeeds without 409
  {
    const futureDay = new Date(Date.now() + 48 * 3600_000).toISOString();
    const f1 = await reqJson("POST", "/api/cooperation/queue", { content: "跨日任务 1", scheduled_at: futureDay });
    assert.equal(f1.status, 200);
    const f2 = await reqJson("POST", "/api/cooperation/queue", { content: "跨日任务 2", scheduled_at: futureDay });
    assert.equal(f2.status, 200);
    const f3Ok = await reqJson("POST", "/api/cooperation/queue", { content: "跨日任务 3（不限次数）", scheduled_at: futureDay });
    assert.equal(f3Ok.status, 200);
  }

  // 12. Unschedule action converts scheduled task back to normal pending queue item
  {
    const unschedTarget = new Date(Date.now() + 3600_000).toISOString();
    const created = await reqJson("POST", "/api/cooperation/queue", {
      content: "需要取消定时的任务",
      scheduled_at: unschedTarget,
      session_key: "sess_unsched_test",
    });
    assert.equal(created.status, 200);
    const qId = created.data.item.id;
    const unRes = await reqJson("POST", `/api/cooperation/queue/${encodeURIComponent(qId)}/schedule-action`, {
      action: "unschedule",
    });
    assert.equal(unRes.status, 200);
    assert.equal(unRes.data.ok, true);
    const afterUn = getQueueItemById(qId);
    assert.equal(afterUn.status, "pending");
    assert.equal(afterUn.scheduled_at, "");
    assert.equal(afterUn.schedule_status, "");
    assert.equal(afterUn.content, "需要取消定时的任务");
  }

  // 13. Same-session scheduled conflict protection: defer when busy or just dispatched, never block other sessions
  {
    const {
      resetLiveSessionBusySnapshot,
      updateLiveSessionBusySnapshot,
    } = await import("../src/cooperation/queue_scheduler.js");
    resetLiveSessionBusySnapshot();

    const conflictBase = baseNow + 20 * 3600 * 1000;
    const t01 = addQueueItem({
      content: "19:01 同会话任务",
      session_key: "sess_conflict_a",
      scheduled_at: new Date(conflictBase).toISOString(),
      schedule_status: "scheduled",
    });
    const t02 = addQueueItem({
      content: "19:02 同会话任务",
      session_key: "sess_conflict_a",
      scheduled_at: new Date(conflictBase + 60_000).toISOString(),
      schedule_status: "scheduled",
    });
    const tOther = addQueueItem({
      content: "19:02 另一会话任务",
      session_key: "sess_conflict_b",
      scheduled_at: new Date(conflictBase + 60_000).toISOString(),
      schedule_status: "scheduled",
    });

    fakeNow = conflictBase + 65_000;
    const dispatchedIds = [];
    const conflictSched = createQueueScheduler({
      nowFn: () => fakeNow,
      sleepFn: async () => {},
      isEnabledFn: () => true,
      dispatchFn: async (item) => {
        dispatchedIds.push(item.id);
        return { ok: true };
      },
      notifyFn: () => ({ ok: true }),
      serialGapMs: 0,
    });

    // Tick 1: t01 dispatches, t02 (same session) is deferred, tOther (different session) still dispatches!
    const tick1 = await conflictSched.runTick();
    assert.deepEqual(dispatchedIds, [t01.id, tOther.id]);
    assert.equal(tick1.deferred, 1);
    const t02After1 = getQueueItemById(t02.id);
    assert.equal(t02After1.status, "pending");
    assert.equal(t02After1.schedule_status, "due");
    assert.ok(t02After1.failure_reason.includes("顺延"));

    // Tick 2: session A still actively generating -> t02 stays deferred without failing
    updateLiveSessionBusySnapshot({
      busy: true,
      active_session_key: "sess_conflict_a",
      sessions: [{ session_key: "sess_conflict_a", busy: true, awaiting_approval: false }],
    }, fakeNow);
    fakeNow += 15_000;
    const tick2 = await conflictSched.runTick();
    assert.equal(tick2.dispatched, 0);
    assert.equal(tick2.deferred, 1);
    assert.equal(getQueueItemById(t02.id).schedule_status, "due");

    // Tick 3: session A transitions to idle -> t02 dispatches and clears defer reason
    const trans = updateLiveSessionBusySnapshot({
      busy: false,
      active_session_key: "sess_conflict_a",
      sessions: [{ session_key: "sess_conflict_a", busy: false, awaiting_approval: false }],
    }, fakeNow);
    assert.equal(trans.becameIdle, true);
    const tick3 = await conflictSched.runTick();
    assert.equal(tick3.dispatched, 1);
    assert.deepEqual(dispatchedIds, [t01.id, tOther.id, t02.id]);
    const t02Final = getQueueItemById(t02.id);
    assert.equal(t02Final.status, "sent");
    assert.equal(t02Final.failure_reason, "");
    resetLiveSessionBusySnapshot();
  }

  // Pure evaluator sanity
  assert.equal(evaluateScheduledItemAt({ scheduled_at: new Date(failTime + 60_000).toISOString(), status: "pending", schedule_status: "scheduled" }, failTime).action, "wait");

  // 11. Composer non-empty guard: scheduled task defers while Gemini composer has unsent draft, then dispatches once cleared
  {
    const t0 = failTime + 60_000;
    const draftItem = addQueueItem({
      content: "composer draft guard task",
      session_key: "sess_draft_guard",
      session_title: "Draft Guard",
      scheduled_at: new Date(t0 - 1_000).toISOString(),
      schedule_status: "scheduled",
    });
    updateLiveSessionBusySnapshot({
      busy: false,
      composer_has_text: true,
      active_session_key: "sess_draft_guard",
      sessions: [{ session_key: "sess_draft_guard", busy: false, awaiting_approval: false, composer_has_text: true }],
    }, t0);
    const busyRes = defaultCheckSessionBusy(draftItem, t0);
    assert.equal(busyRes.busy, true, "Must defer when target session composer_has_text is true");
    assert.ok(busyRes.reason.includes("输入框"), "Defer reason should mention composer input");

    // Unsent draft in current session must NOT block new-chat or cross-session dispatches
    const newChatItem = addQueueItem({
      content: "new chat while draft exists",
      session_key: "sess_new_draft_bypass",
      session_title: "新会话",
      scheduled_at: new Date(t0 - 1_000).toISOString(),
      schedule_status: "scheduled",
    });
    assert.equal(defaultCheckSessionBusy(newChatItem, t0).busy, false, "Current-session draft must not block new-chat dispatch");

    const otherSessItem = addQueueItem({
      content: "other session while draft exists",
      session_key: "sess_other_draft_bypass",
      session_title: "Other Session",
      scheduled_at: new Date(t0 - 1_000).toISOString(),
      schedule_status: "scheduled",
    });
    assert.equal(defaultCheckSessionBusy(otherSessItem, t0).busy, false, "Current-session draft must not block cross-session dispatch");

    const cleared = updateLiveSessionBusySnapshot({
      busy: false,
      composer_has_text: false,
      active_session_key: "sess_draft_guard",
      sessions: [{ session_key: "sess_draft_guard", busy: false, awaiting_approval: false, composer_has_text: false }],
    }, t0 + 1_000);
    assert.equal(cleared.becameIdle, true, "Clearing composer_has_text must trigger becameIdle");
    const readyRes = defaultCheckSessionBusy(draftItem, t0 + 1_000);
    assert.equal(readyRes.busy, false, "Should be ready to dispatch once composer_has_text is false");
    resetLiveSessionBusySnapshot();
  }

  // 12. Unified single-box date+time input & custom calendar/HMS popover (no native <input type="date">)
  assert.ok(html.includes('id="queueScheduleText"'), "Queue bar must have unified datetime text input");
  assert.ok(html.includes('id="queueSchedulePopover"'), "Queue bar must have custom calendar/HMS popover");
  assert.ok(html.includes('id="rescheduleText"'), "Reschedule dialog must have unified datetime text input");
  assert.ok(html.includes('id="reschedulePopover"'), "Reschedule dialog must have custom calendar/HMS popover");
  assert.ok(!html.includes('id="queueScheduleDate"'), "Queue bar must not use native date input");
  assert.ok(!html.includes('id="rescheduleDate"'), "Reschedule dialog must not use native date input");
  assert.ok(!html.includes('id="btnReschedQuick1h"'), "Reschedule dialog must not have default 1h preset button");
  assert.ok(!html.includes('id="btnReschedQuickTom8"'), "Reschedule dialog must not have default tomorrow 8:00 preset button");

  // 13. Requeue clears scheduled_at / schedule_status so sent scheduled items return to pending queue
  {
    const sentSched = addQueueItem({
      content: "requeue sent scheduled item",
      session_key: "sess_requeue_sched",
      session_title: "Requeue Sched",
      scheduled_at: new Date(failTime - 5_000).toISOString(),
      schedule_status: "sent",
    });
    updateQueueItem(sentSched.id, { status: "sent" });
    const patchRes = await reqJson("PATCH", `/api/cooperation/queue/${encodeURIComponent(sentSched.id)}`, {
      status: "pending",
      is_paused: false,
      scheduled_at: "",
      schedule_status: "",
      failure_reason: "",
      updated_by: "User",
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.data.item.status, "pending");
    assert.equal(patchRes.data.item.scheduled_at, "");
    assert.equal(patchRes.data.item.schedule_status, "");
  }

  // 14. Normal pending queue item can be converted to scheduled via PATCH or schedule-action reschedule
  {
    const normalItem = addQueueItem({
      content: "normal pending item to convert to scheduled",
      session_key: "sess_normal_to_sched",
      session_title: "Normal To Sched",
    });
    assert.equal(normalItem.scheduled_at || "", "");
    const targetIso = new Date(Date.now() + 120_000).toISOString();
    const patchToSched = await reqJson("PATCH", `/api/cooperation/queue/${encodeURIComponent(normalItem.id)}`, {
      scheduled_at: targetIso,
      updated_by: "User",
    });
    assert.equal(patchToSched.status, 200);
    assert.equal(patchToSched.data.item.status, "pending");
    assert.equal(patchToSched.data.item.schedule_status, "scheduled");
    assert.equal(patchToSched.data.item.scheduled_at, targetIso);
    assert.equal(Boolean(patchToSched.data.item.is_paused), false);

    // Unschedule back to normal, then convert via schedule-action reschedule
    const unschedRes = await reqJson("POST", `/api/cooperation/queue/${encodeURIComponent(normalItem.id)}/schedule-action`, {
      action: "unschedule",
    });
    assert.equal(unschedRes.status, 200);
    assert.equal(unschedRes.data.item.scheduled_at, "");
    assert.equal(unschedRes.data.item.schedule_status, "");

    const targetIso2 = new Date(Date.now() + 180_000).toISOString();
    const actionRes = await reqJson("POST", `/api/cooperation/queue/${encodeURIComponent(normalItem.id)}/schedule-action`, {
      action: "reschedule",
      scheduled_at: targetIso2,
    });
    assert.equal(actionRes.status, 200);
    assert.equal(actionRes.data.item.status, "pending");
    assert.equal(actionRes.data.item.schedule_status, "scheduled");
    assert.equal(actionRes.data.item.scheduled_at, targetIso2);
  }

  console.log("queue_scheduler.test.js: all Stage 2 assertions passed!");
} finally {
  server.close();
  try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* Windows: sqlite handle may still be closing; temp dir cleanup is best-effort */ }
}
