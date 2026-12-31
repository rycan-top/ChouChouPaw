import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { execFileSync } from "node:child_process";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-session-cont-"));
const controlFile = path.join(tmpDir, "control-state.json");
const wsStateFile = path.join(tmpDir, "workspace.json");
const budgetFile = path.join(tmpDir, "session-budget.json");
const auditFile = path.join(tmpDir, "audit.jsonl");
const dbFile = path.join(tmpDir, "data.db");
const govDbFile = path.join(tmpDir, "exploration-governance.db");
const repoDir = path.join(tmpDir, "repo");
fs.mkdirSync(path.join(repoDir, "src"), { recursive: true });

// Init a real git repo for checkpoint diff/status verification
execFileSync("git", ["init", "-q"], { cwd: repoDir });
execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir });
execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir });
fs.writeFileSync(path.join(repoDir, "src", "app.js"), "export const v = 1;\n", "utf8");
execFileSync("git", ["add", "."], { cwd: repoDir });
execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repoDir });
// Make an uncommitted modification (20 lines, >300 chars so read ledger records intervals & exact)
fs.writeFileSync(
  path.join(repoDir, "src", "app.js"),
  Array.from({ length: 20 }, (_, i) => `export const row_${i + 1} = "${"x".repeat(20)}";`).join("\n") + "\n",
  "utf8",
);

process.env.MAC_MCP_QUIET_GUARD = "1";
process.env.MAC_MCP_CONTROL_STATE_PATH = controlFile;
process.env.MAC_MCP_WORKSPACE_STATE_PATH = wsStateFile;
process.env.MAC_MCP_BUDGET_STATE_PATH = budgetFile;
process.env.MAC_MCP_AUDIT_LOG = auditFile;
process.env.CHOUCHOUPAW_DB_PATH = dbFile;
process.env.MAC_MCP_GOVERNANCE_DB_PATH = govDbFile;
delete process.env.MAC_MCP_SEGMENT_THRESHOLD_CHARS;

const {
  HANDOFF_REMIND_THRESHOLDS,
  getControlState,
  setControlQuotaSaver,
} = await import("../src/control.js");
const {
  closeGovernanceDb,
  getSegmentState,
  lookupFileReadLedger,
  recordFileReadLedger,
  recordSegmentChars,
} = await import("../src/exploration_governance.js");
const {
  evaluateSegmentBoundary,
  getResponseGuardStats,
  guardPlainText,
  onSessionBudgetWarn,
  resetResponseGuardState,
  snoozeCurrentSegmentReminder,
} = await import("../src/response_guard.js");
const {
  buildServerSessionCheckpoint,
  executeSegmentHandoff,
  getSegmentReport,
} = await import("../src/cooperation/session_checkpoint.js");
const { renderCooperationHtml } = await import("../src/cooperation/web_html.js");

try {
  // 1. Legacy settings migration: auto/remind/off preserved, old numeric thresholds dropped
  {
    fs.writeFileSync(
      controlFile,
      JSON.stringify({
        quotaSaverEnabled: true,
        budgetTier: "saver",
        handoffMode: "auto",
        contextWeightCharThreshold: 25_000,
        contextWeightCallThreshold: 8,
      }),
      "utf8",
    );
    const migrated = getControlState();
    assert.equal(migrated.handoffMode, "auto", "legacy auto mode must migrate cleanly");
    assert.equal(migrated.handoffRemindLevel, "standard", "default remind level must be standard");
    assert.equal(migrated.segmentCharThreshold, HANDOFF_REMIND_THRESHOLDS.standard, "old 25k threshold must be dropped, not migrated");
    assert.equal(migrated.contextWeightCharThreshold, undefined, "legacy char threshold must not be exposed");
    assert.equal(migrated.contextWeightCallThreshold, undefined, "legacy call threshold must not be exposed");
    assert.equal(migrated.heavyTaskHintEnabled, true);

    const quiet = setControlQuotaSaver({ handoffMode: "remind", handoffRemindLevel: "quiet" });
    assert.equal(quiet.handoffMode, "remind");
    assert.equal(quiet.handoffRemindLevel, "quiet");
    assert.equal(quiet.segmentCharThreshold, HANDOFF_REMIND_THRESHOLDS.quiet);

    setControlQuotaSaver({ handoffMode: "remind", handoffRemindLevel: "standard", heavyTaskHintEnabled: true });
  }

  // 2. Acceptance #1: No mid-task alert; below 250k or high call count alone never triggers
  {
    const now = Date.now();
    resetResponseGuardState(now);
    let midTaskWarnCount = 0;
    const unsub = onSessionBudgetWarn(() => { midTaskWarnCount += 1; });

    // Simulate 30 small MCP calls (total 30k chars << 250k)
    for (let i = 0; i < 30; i += 1) {
      guardPlainText("a".repeat(1000), "read_file", { now: now + i * 100 });
    }
    unsub();
    assert.equal(midTaskWarnCount, 0, "mid-task warn listener must never fire");
    const evalUnder = evaluateSegmentBoundary({ now: now + 5000, trigger: "reply_idle" });
    assert.equal(evalUnder.should_remind, false, "30 calls / 30k chars must NOT trigger reminder");
    assert.equal(evalUnder.should_auto_handoff, false);
  }

  // 3. Acceptance #2: Boundary reminder fires once at 250k; snooze silences for a full +250k step
  {
    const now = Date.now();
    resetResponseGuardState(now);
    recordSegmentChars(250_000, { nowMs: now });

    const first = evaluateSegmentBoundary({ now: now + 1000, trigger: "reply_idle" });
    assert.equal(first.should_remind, true, "reaching 250k at boundary must trigger remind");
    assert.equal(first.already_active, false);

    // Snooze ("继续本会话" or "×") silences until +250k more (500k)
    const sn = snoozeCurrentSegmentReminder(now + 2000);
    assert.equal(sn.next_remind_at_chars, 500_000);

    recordSegmentChars(100_000, { nowMs: now + 3000 }); // 350k < 500k
    const mid = evaluateSegmentBoundary({ now: now + 4000, trigger: "reply_idle" });
    assert.equal(mid.should_remind, false, "350k after snooze must stay silent until 500k");

    recordSegmentChars(150_000, { nowMs: now + 5000 }); // 500k >= 500k
    const second = evaluateSegmentBoundary({ now: now + 6000, trigger: "reply_idle" });
    assert.equal(second.should_remind, true, "reaching next full step (500k) must remind again");
    assert.equal(second.already_active, false);
  }

  // 4. Acceptance #3: Lossless checkpoint, pre-warmed read ledger, audit record, zero quota
  {
    const now = Date.now();
    resetResponseGuardState(now);
    const appPath = path.join(repoDir, "src", "app.js");
    const appContent = fs.readFileSync(appPath, "utf8");
    const appStat = fs.statSync(appPath);

    recordFileReadLedger({
      fullPath: appPath,
      stat: appStat,
      start: 1,
      end: 20,
      totalLines: 20,
      outputChars: appContent.length,
      untruncatedRange: true,
      nowMs: now,
    });
    recordSegmentChars(260_000, { nowMs: now });

    const handoffRes = await executeSegmentHandoff({
      sessionKey: "sess_test_1",
      title: "重构测试任务",
      workspaceDir: repoDir,
      reason: "user_click_switch",
      nowMs: now + 1000,
    });
    assert.equal(handoffRes.ok, true);
    assert.equal(handoffRes.segment_reset, true);
    assert.equal(handoffRes.capsule.source_type, "checkpoint");
    assert.equal(handoffRes.capsule.source_quota_hint, "0 额度");
    assert.ok(handoffRes.capsule.text.includes("src/app.js"), "checkpoint capsule must list changed file from git");
    assert.ok(handoffRes.prewarm_files_count >= 1, "new segment ledger must pre-warm unchanged read files");

    // Verify new segment counter reset to 0 and read ledger is STILL warm (hits unchanged stub!)
    const afterStats = getResponseGuardStats(now + 2000);
    assert.equal(afterStats.segment_chars, 0);
    const ledgerHit = lookupFileReadLedger({
      fullPath: appPath,
      stat: appStat,
      start: 1,
      end: 20,
      totalLines: 20,
      nowMs: now + 2000,
    });
    assert.equal(ledgerHit.hit, "stub", "pre-warmed read ledger must hit stub in new segment without re-reading");

    // Verify audit.jsonl recorded segment_handoff
    const auditText = fs.readFileSync(auditFile, "utf8");
    assert.ok(auditText.includes('"kind":"segment_handoff"'), "audit must record segment_handoff");
    assert.ok(auditText.includes(handoffRes.segment_id), "audit must include new segment_id");

    // Verify first-turn post-handoff return tracking & segment report
    recordSegmentChars(4_200, { nowMs: now + 3000 });
    evaluateSegmentBoundary({ now: now + 4000, trigger: "reply_idle" });
    const report = getSegmentReport(now + 5000);
    assert.equal(report.ok, true);
    assert.ok(report.history.length >= 1);
    assert.equal(report.history[report.history.length - 1].first_turn_return_chars, 4_200);
  }

  // 5. Acceptance #4: Auto mode + checkpoint failure MUST abort handoff and NOT reset counters
  {
    const now = Date.now();
    resetResponseGuardState(now);
    setControlQuotaSaver({ handoffMode: "auto", handoffRemindLevel: "standard" });
    recordSegmentChars(260_000, { nowMs: now });

    const autoEval = evaluateSegmentBoundary({ now: now + 1000, trigger: "verify_gate_passed" });
    assert.equal(autoEval.should_auto_handoff, true);
    assert.equal(autoEval.should_remind, false);

    const segBefore = getSegmentState(now + 1000);
    const failed = await executeSegmentHandoff({
      sessionKey: "sess_fail_test",
      title: "失败保护测试",
      workspaceDir: repoDir,
      reason: "auto_boundary",
      nowMs: now + 1500,
      saveCheckpointFn: () => { throw new Error("disk_full_simulated"); },
    });
    assert.equal(failed.ok, false);
    assert.equal(failed.error, "checkpoint_save_failed");
    assert.equal(failed.segment_reset, false);

    const segAfter = getSegmentState(now + 2000);
    assert.equal(segAfter.segment_id, segBefore.segment_id, "segment_id must NOT change when checkpoint fails");
    assert.equal(segAfter.segment_chars, 260_000, "segment_chars must NOT reset when checkpoint fails");
  }

  // 6. Acceptance #5: Settings panel slimming, no numeric thresholds, no persistent banner, no +10 button, MCP passive stats
  {
    const html = renderCooperationHtml("test-token");
    assert.ok(!html.includes('id="inpCtxWeightCharsK"'), "numeric char threshold input must be removed");
    assert.ok(!html.includes('id="inpCtxWeightCalls"'), "numeric call threshold input must be removed");
    assert.ok(!html.includes('id="contextWeightHandoffBanner"'), "persistent top warning banner must be removed");
    assert.ok(!html.includes('id="btnCtxWeightSnooze"'), "continue (+10) button must be removed");
    assert.ok(!html.includes("继续(+10次)"), "continue (+10) copy must be removed");

    assert.ok(html.includes('id="chkExplorationGuardEnabled"'), "settings must include exploration governance toggle");
    assert.ok(html.includes('data-budget-tier="saver"'), "settings must include budget tier segmented control");
    assert.ok(html.includes('data-handoff-mode="remind"'), "settings must include continuation mode segmented control");
    assert.ok(html.includes('data-handoff-remind-level="standard"'), "settings must include remind level control");
    assert.ok(html.includes('id="chkHeavyTaskHintEnabled"'), "settings must include heavy task hint toggle");

    assert.ok(html.includes('id="sessionContinueHintBar"'), "UI must include neutral boundary light hint bar");
    assert.ok(html.includes('id="btnSessionContinueSwitch"'), "light hint must include 续接并切换");
    assert.ok(html.includes('id="btnSessionContinueStay"'), "light hint must include 继续本会话");
    assert.ok(html.includes('id="btnSessionRollbackOld"'), "auto notice must include 回到旧会话 rollback button");
    assert.equal(html.includes('id="mcpSegmentStatsLine"'), false, "MCP hero summary must not render segment stats line");
    assert.ok(html.includes('id="queueHeavyTaskHint"'), "queue composer must include non-blocking heavy-task hint");

    // Ensure rendered inline client JS parses cleanly
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch && scriptMatch[1], "rendered HTML must contain inline client script");
    new vm.Script(scriptMatch[1]);
  }

  console.log("session_continuation.test.js: all checks passed!");
} finally {
  closeGovernanceDb();
  try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows EBUSY: DB handle may still be closing */ }
}
