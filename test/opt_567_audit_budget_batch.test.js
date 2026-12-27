import assert from "node:assert/strict";
import { classifyToolOutcome, extractToolErrorSummary, textResult, withAudit } from "../src/utils.js";
import { summarizeAuditEntries } from "../src/audit.js";
import { guardPlainText, resetResponseGuardState } from "../src/response_guard.js";
import { registerPipelineTools } from "../src/tools/pipeline.js";

// 1. Outcome classification & error_kind (Ticket #6)
{
  const blocked = classifyToolOutcome(
    "run_shell",
    textResult(JSON.stringify({ ok: false, guardrail_blocked: true, message: "blocked force push" }), true),
  );
  assert.equal(blocked.outcome, "blocked");
  assert.equal(blocked.error_kind, "guardrail");

  const paused = classifyToolOutcome(
    "edit_file",
    textResult(JSON.stringify({ ok: false, control_paused: true, message: "paused" }), true),
  );
  assert.equal(paused.outcome, "blocked");
  assert.equal(paused.error_kind, "paused");

  const pending = classifyToolOutcome(
    "write_file",
    textResult(JSON.stringify({ ok: false, pin_approval_required: true, message: "need PIN" }), true),
  );
  assert.equal(pending.outcome, "pending_approval");

  const shellErr = classifyToolOutcome(
    "run_shell",
    textResult("Exit code: 1\n\nCWD: /tmp\n\n--- STDERR ---\nAssertionError: expected 1 to equal 2", true),
  );
  assert.equal(shellErr.outcome, "error");
  assert.equal(shellErr.error_kind, "shell_nonzero");

  const shellSummary = extractToolErrorSummary(
    textResult("Exit code: 2\n\nCWD: /tmp\n\n--- STDERR ---\nline 1\nError: test failed", true),
    "run_shell",
  );
  assert.ok(shellSummary.startsWith("exit=2:"), `expected exit=2 summary, got: ${shellSummary}`);
  assert.ok(shellSummary.includes("Error: test failed"));

  const pipeSummary = extractToolErrorSummary(
    textResult(JSON.stringify({ ok: false, results: [{ tool: "edit_file", ok: false, output: "old_text not found" }] }), true),
    "do_all_process",
  );
  assert.ok(pipeSummary.includes("edit_file") && pipeSummary.includes("old_text not found"));

  const editMismatch = classifyToolOutcome("edit_file", textResult("old_text not found in /tmp/a.js", true));
  assert.equal(editMismatch.outcome, "error");
  assert.equal(editMismatch.error_kind, "edit_mismatch");
}

// 2. Audit summary aggregation: 4-way counts, shell_nonzero toggle, caller char stats, saved calls (Tickets #5+#6+#7)
{
  const now = Date.parse("2026-12-27T12:00:00.000Z");
  const sample = [
    { timestamp: "2026-12-27T11:30:00.000Z", tool: "do_all_process", ok: true, outcome: "ok", caller: "Gemini", response_chars: 9500, batch_steps: 4 },
    { timestamp: "2026-12-27T11:31:00.000Z", tool: "wait_for_task", ok: true, outcome: "ok", caller: "Gemini", response_chars: 600, polls: 5 },
    { timestamp: "2026-12-27T11:32:00.000Z", tool: "run_shell", ok: false, outcome: "error", error_kind: "shell_nonzero", caller: "Gemini", response_chars: 400, error: "exit=1: test fail" },
    { timestamp: "2026-12-27T11:33:00.000Z", tool: "run_shell", ok: false, outcome: "blocked", error_kind: "guardrail", caller: "Muse", response_chars: 200, error: "guardrail blocked" },
    { timestamp: "2026-12-27T11:34:00.000Z", tool: "write_file", ok: false, outcome: "pending_approval", error_kind: "pin_required", caller: "Muse", response_chars: 200, error: "pin required" },
    { timestamp: "2026-12-27T11:35:00.000Z", tool: "edit_file", ok: false, outcome: "error", error_kind: "edit_mismatch", caller: "Gemini", response_chars: 300, error: "old_text mismatch" },
  ];

  const withShell = summarizeAuditEntries(sample, { nowMs: now, window: "24h", include_shell_nonzero: true });
  assert.equal(withShell.summary.counts.total, 6);
  assert.equal(withShell.summary.counts.ok, 2);
  assert.equal(withShell.summary.counts.error, 2);
  assert.equal(withShell.summary.counts.blocked, 1);
  assert.equal(withShell.summary.counts.pending_approval, 1);
  assert.equal(withShell.summary.effective_errors, 2);
  assert.equal(withShell.summary.batch_efficiency.estimated_saved_calls, 7, "(4-1) + (5-1) = 7 saved calls");
  const geminiStats = withShell.summary.by_caller.find((c) => c.caller === "Gemini");
  assert.ok(geminiStats && geminiStats.large_response_count === 1);

  const withoutShell = summarizeAuditEntries(sample, { nowMs: now, window: "24h", include_shell_nonzero: false });
  assert.equal(withoutShell.summary.effective_errors, 1);
  assert.ok(withoutShell.summary.error_rate < withShell.summary.error_rate);
}

// 3. Response guard >8k plain-text budget reminder (Ticket #5)
{
  resetResponseGuardState();
  const txt = "a".repeat(8500);
  const out = guardPlainText(txt, "read_file", { now: 1_000_000 });
  assert.ok(out.includes("[Budget:"), "plain text >8k should include budget reminder");
}

// 4. do_all_process parallel=true, compact write summary, and wait_for_task desk_/shell + __suppressAudit (Ticket #7)
{
  const registered = new Map();
  const mockServer = {
    tool(name, _desc, _schema, _opts, handler) {
      registered.set(name, handler);
    },
  };
  let seenSuppressFlag = false;
  let deskCalls = 0;
  const handlers = new Map([
    ["read_file", async ({ path }) => textResult(`content of ${path}`)],
    ["edit_file", async () => textResult("Updated file\n" + "x".repeat(500))],
    ["get_desktop_task_status", async ({ task_id }, extra) => {
      deskCalls += 1;
      if (extra?.__suppressAudit === true) seenSuppressFlag = true;
      return textResult(JSON.stringify({ ok: true, task_id, status: deskCalls >= 2 ? "completed" : "running" }));
    }],
  ]);

  registerPipelineTools(mockServer, {
    hasTool: (n) => handlers.has(n),
    isToolEnabled: () => true,
    invokeTool: async (n, a, e) => handlers.get(n)(a, e),
    freezeToolList: true,
  });

  const doAll = registered.get("do_all_process");
  const waitTask = registered.get("wait_for_task");

  const parRes = await doAll({
    parallel: true,
    steps: [
      { id: "r1", tool: "read_file", args: { path: "a.js" } },
      { id: "w1", tool: "edit_file", args: { path: "b.js" } },
    ],
  });
  const parJson = JSON.parse(parRes.content[0].text);
  assert.equal(parJson.ok, true);
  assert.equal(parJson.parallel, true);
  assert.equal(parJson.results.length, 2);
  assert.equal(parJson.results[0].truncated, false, "read step should not be forced to 320c summary");
  assert.equal(parJson.results[1].truncated, true, "ok write step should default to compact summary");

  const badInterp = await doAll({
    parallel: true,
    steps: [
      { id: "r1", tool: "read_file", args: { path: "a.js" } },
      { id: "r2", tool: "read_file", args: { path: "{{steps.r1.text}}" } },
    ],
  });
  assert.equal(badInterp.isError, true, "parallel=true with interpolation must be rejected");

  const deskRes = await waitTask({ task_id: "desk_20261227_abc", kind: "auto", timeout_seconds: 5, poll_interval_ms: 50 });
  const deskJson = JSON.parse(deskRes.content[0].text);
  assert.equal(deskJson.ok, true);
  assert.equal(deskJson.kind, "desktop");
  assert.equal(deskJson.status_tool, "get_desktop_task_status");
  assert.equal(deskJson.polls, 2);
  assert.equal(seenSuppressFlag, true, "wait_for_task internal polls must pass __suppressAudit=true");

  // withAudit respects __suppressAudit
  let wrappedCalled = false;
  const wrapped = withAudit("dummy_tool", async () => {
    wrappedCalled = true;
    return textResult("ok");
  });
  await wrapped({}, { __suppressAudit: true });
  assert.equal(wrappedCalled, true);
}

console.log("PASS: opt_567_audit_budget_batch.test.js");
