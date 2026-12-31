/**
 * Comprehensive unit & integration tests for Exploration Governance (P0 + P1 + P2)
 * and batch_invoke / do_all_process unified kernel refactoring.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";
import { appendTransportAuditEvent, queryAuditLog } from "../src/audit.js";
import { runWithCaller } from "../src/caller_context.js";
import { getControlState, setControlQuotaSaver } from "../src/control.js";
import {
  LEDGER_TTL_MS,
  NON_GIT_CMD_CACHE_TTL_MS,
  checkFanoutBudget,
  closeGovernanceDb,
  coalesceInFlightRequest,
  computeArgsFingerprint,
  computeUncoveredRanges,
  getAggregatedExplorationStats,
  getExplorationBudgetState,
  getShadowModeStatus,
  invalidateCommandCacheForPath,
  isSpillLogRead,
  lookupCommandCache,
  lookupFileReadLedger,
  mergeIntervals,
  parseShellReadCommand,
  pruneExpiredGovernanceRows,
  reconcileFileReadLedgerAfterTruncation,
  recordCommandCache,
  recordExplorationUsage,
  recordFanoutUsage,
  recordFileReadLedger,
  recordProgressRefill,
  resetAllExplorationGovernanceState,
  setGovernanceShadowMode,
  summarizeFailureResult,
  summarizePendingApprovalResult,
} from "../src/exploration_governance.js";
import { recordSharedMutation } from "../src/shared_memory_sync.js";
import { getResponseGuardStats, resetResponseGuardState, spillOversizedOutput } from "../src/response_guard.js";
import { createMacMcpServer } from "../src/server.js";
import { formatSearchOutput } from "../src/tools/files.js";
import { registerPipelineTools } from "../src/tools/pipeline.js";
import { rotateHandoffFile, setActiveWorkspaceDirect } from "../src/tools/workspace.js";
import { textResult } from "../src/utils.js";
import { closeDb } from "../src/cooperation/db.js";
import {
  dedupeAndMeterQueueAttachments,
  normalizeQueueFileAttachments,
  resetQueueAttachmentDedupCache,
} from "../src/cooperation/queue_attachments.js";
import {
  listQuotaSnapshots,
  recordQuotaSnapshotSample,
  resetQuotaSnapshotsSchemaCache,
} from "../src/cooperation/quota_snapshots.js";
import { renderCooperationHtml } from "../src/cooperation/web_html.js";

process.env.MAC_MCP_QUIET_GUARD = "1";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-exp-gov-"));
const prevControlPath = process.env.MAC_MCP_CONTROL_STATE_PATH;
const prevWsPath = process.env.MAC_MCP_WORKSPACE_STATE_PATH;
const prevBudgetPath = process.env.MAC_MCP_BUDGET_STATE_PATH;
const prevAuditPath = process.env.MAC_MCP_AUDIT_LOG;
const prevTierEnv = process.env.MAC_MCP_BUDGET_TIER;
const prevAllowed = process.env.MAC_MCP_ALLOWED_DIRS;

const controlFile = path.join(tmpDir, "control-state.json");
const wsStateFile = path.join(tmpDir, "workspace.json");
const budgetFile = path.join(tmpDir, "session-budget.json");
const auditFile = path.join(tmpDir, "audit.jsonl");
const workspaceDir = path.join(tmpDir, "repo");
fs.mkdirSync(path.join(workspaceDir, "src"), { recursive: true });

process.env.MAC_MCP_CONTROL_STATE_PATH = controlFile;
process.env.MAC_MCP_WORKSPACE_STATE_PATH = wsStateFile;
process.env.MAC_MCP_BUDGET_STATE_PATH = budgetFile;
process.env.MAC_MCP_AUDIT_LOG = auditFile;
delete process.env.MAC_MCP_BUDGET_TIER;
delete process.env.MAC_MCP_ALLOWED_DIRS;

const runAsClient = (clientId, fn) =>
  runWithCaller({ clientId, clientName: `Client-${clientId}`, transport: "http" }, fn);

try {
  setControlQuotaSaver({
    quotaSaverEnabled: true,
    explorationGuardEnabled: true,
    budgetTier: "saver",
    handoffMode: "remind",
  });
  await setActiveWorkspaceDirect(workspaceDir, "gov-repo");

  const fileA = path.join(workspaceDir, "src", "alpha.js");
  const fileB = path.join(workspaceDir, "src", "beta.js");
  const linesA = Array.from({ length: 120 }, (_, i) => `export const alpha_${i + 1} = "${"a".repeat(30)}";`).join("\n");
  const linesB = Array.from({ length: 60 }, (_, i) => `export const beta_${i + 1} = "${"b".repeat(30)}";`).join("\n");
  fs.writeFileSync(fileA, linesA, "utf8");
  fs.writeFileSync(fileB, linesB, "utf8");

  const server = createMacMcpServer("all");
  const reg = server._registeredTools;

  // 1. Unchanged re-read -> stub (<=200 chars); force_reread -> full content; external edit -> fresh content
  {
    resetAllExplorationGovernanceState();
    const r1 = await runAsClient("c1", () => reg.read_file.handler({ path: "src/alpha.js", start_line: 1, end_line: 40 }, {}));
    assert.ok(r1.content[0].text.includes("1: export const alpha_1"));

    const r2 = await runAsClient("c1", () => reg.read_file.handler({ path: "src/alpha.js", start_line: 1, end_line: 40 }, {}));
    assert.ok(r2.content[0].text.includes("[已读过]"), `expected stub, got: ${r2.content[0].text}`);
    assert.ok(r2.content[0].text.includes("force_reread: true"));
    assert.ok(r2.content[0].text.length <= 220, `stub should be compact, got ${r2.content[0].text.length}`);

    // force_reread retrieves full text
    const rForce = await runAsClient("c1", () =>
      reg.read_file.handler({ path: "src/alpha.js", start_line: 1, end_line: 40, force_reread: true }, {}),
    );
    assert.ok(rForce.content[0].text.includes("1: export const alpha_1"), "force_reread must return full text");

    // Different client_id is isolated
    const rOther = await runAsClient("c2", () => reg.read_file.handler({ path: "src/alpha.js", start_line: 1, end_line: 40 }, {}));
    assert.ok(rOther.content[0].text.includes("1: export const alpha_1"), "different client_id must not share ledger");

    // External modification invalidates stub via mtime+size stat
    fs.writeFileSync(fileA, `${linesA}\nexport const alpha_121 = "externally_added";`, "utf8");
    const rAfterExt = await runAsClient("c1", () => reg.read_file.handler({ path: "src/alpha.js", start_line: 1, end_line: 40 }, {}));
    assert.ok(rAfterExt.content[0].text.includes("1: export const alpha_1"), "external file edit must invalidate stub");
  }

  // 2. Interval union & partial overlap returns only uncovered delta lines
  {
    const merged = mergeIntervals(
      [
        { start: 1, end: 30, ts: 1000, chars: 1200 },
        { start: 25, end: 50, ts: 1000, chars: 1200 },
        { start: 70, end: 90, ts: 1000, chars: 900 },
      ],
      1000,
    );
    assert.equal(merged.length, 2);
    assert.deepEqual(merged.map((m) => [m.start, m.end]), [[1, 50], [70, 90]]);
    const uncov = computeUncoveredRanges(40, 80, merged);
    assert.deepEqual(uncov, [{ start: 51, end: 69 }]);

    resetAllExplorationGovernanceState();
    await runAsClient("c1", () => reg.read_file.handler({ path: "src/alpha.js", start_line: 1, end_line: 40 }, {}));
    const rPart = await runAsClient("c1", () => reg.read_file.handler({ path: "src/alpha.js", start_line: 20, end_line: 60 }, {}));
    assert.ok(rPart.content[0].text.includes("[Skipped unchanged lines 20-40"), `expected partial skip, got: ${rPart.content[0].text.slice(0, 160)}`);
    assert.ok(rPart.content[0].text.includes("41: export const alpha_41"));
    assert.ok(!rPart.content[0].text.includes("25: export const alpha_25"));
  }

  // 3. TTL expiry restores full read
  {
    resetAllExplorationGovernanceState();
    const st = fs.statSync(fileB);
    const t0 = 1_700_000_000_000;
    recordFileReadLedger({
      clientKey: "id:ttl_client",
      fullPath: fileB,
      start: 1,
      end: 30,
      stat: st,
      totalLines: 60,
      outputChars: 1200,
      untruncatedRange: true,
      nowMs: t0,
    });
    const hitBefore = lookupFileReadLedger({
      clientKey: "id:ttl_client",
      fullPath: fileB,
      start: 1,
      end: 30,
      stat: st,
      totalLines: 60,
      nowMs: t0 + 10_000,
    });
    assert.equal(hitBefore.hit, "stub");
    const hitAfter = lookupFileReadLedger({
      clientKey: "id:ttl_client",
      fullPath: fileB,
      start: 1,
      end: 30,
      stat: st,
      totalLines: 60,
      nowMs: t0 + 10_000 + LEDGER_TTL_MS + 1000,
    });
    assert.equal(hitAfter.hit, "miss", "expired TTL entry must return miss");
  }

  // 4. batch_read_files: 1 unchanged file -> stub, 1 modified/new file -> full content
  {
    resetAllExplorationGovernanceState();
    await runAsClient("c1", () => reg.read_file.handler({ path: "src/beta.js", start_line: 1, end_line: 30 }, {}));
    const br = await runAsClient("c1", () =>
      reg.batch_read_files.handler({
        files: [
          { path: "src/beta.js", start_line: 1, end_line: 30 },
          { path: "src/alpha.js", start_line: 1, end_line: 25 },
        ],
      }, {}),
    );
    assert.ok(br.content[0].text.includes("[已读过]"), "unchanged file in batch_read_files must get stub");
    assert.ok(br.content[0].text.includes("1: export const alpha_1"), "new file in batch_read_files must get full content");
  }

  // 5. search_files unchanged repeat -> stub; edit_file bumps workspace version -> fresh search
  {
    resetAllExplorationGovernanceState();
    const s1 = await runAsClient("c1", () =>
      reg.search_files.handler({ directory: "src", content_query: "beta_10", max_results: 10 }, {}),
    );
    assert.ok(s1.content[0].text.includes("beta_10"));

    const s2 = await runAsClient("c1", () =>
      reg.search_files.handler({ directory: "src", content_query: "beta_10", max_results: 10 }, {}),
    );
    assert.ok(s2.content[0].text.includes("[已搜过"), `repeat search should return stub, got: ${s2.content[0].text}`);

    await runAsClient("c1", () =>
      reg.edit_file.handler({ path: "src/beta.js", old_text: 'export const beta_10 = "' + "b".repeat(30) + '";', new_text: 'export const beta_10 = "updated_beta_10";' }, {}),
    );
    const s3 = await runAsClient("c1", () =>
      reg.search_files.handler({ directory: "src", content_query: "beta_10", max_results: 10 }, {}),
    );
    assert.ok(s3.content[0].text.includes("updated_beta_10"), "edit_file must invalidate search cache");
  }

  // 6. project_bootstrap unchanged repeat -> stub; write_handoff clears ledger
  {
    resetAllExplorationGovernanceState();
    const b1 = await runAsClient("c1", () => reg.project_bootstrap.handler({ workspace_dir: workspaceDir }, {}));
    const j1 = JSON.parse(b1.content[0].text);
    assert.equal(j1.ok, true);
    assert.ok(!j1.unchanged);

    const b2 = await runAsClient("c1", () => reg.project_bootstrap.handler({ workspace_dir: workspaceDir }, {}));
    const j2 = JSON.parse(b2.content[0].text);
    assert.equal(j2.unchanged, true, "repeat project_bootstrap must return stub");

    // Handoff clears ledger
    await runAsClient("c1", () =>
      reg.write_handoff.handler({ workspace_dir: workspaceDir, goal: "Finish governance", completed: ["P0"] }, {}),
    );
    const b3 = await runAsClient("c1", () => reg.project_bootstrap.handler({ workspace_dir: workspaceDir }, {}));
    const j3 = JSON.parse(b3.content[0].text);
    assert.ok(!j3.unchanged, "write_handoff must clear ledger");
  }

  // 7. Exploration budget 4 stages + edit/test refill + stage cap clamping
  {
    resetAllExplorationGovernanceState();
    const now = Date.now();
    recordExplorationUsage({ clientKey: "id:b1", toolName: "read_file", chars: 35_000, nowMs: now });
    assert.equal(getExplorationBudgetState("id:b1", { nowMs: now }).stage, 1);
    assert.equal(getExplorationBudgetState("id:b1", { nowMs: now }).stageCap, 4_000);

    recordExplorationUsage({ clientKey: "id:b1", toolName: "read_file", chars: 35_000, nowMs: now });
    assert.equal(getExplorationBudgetState("id:b1", { nowMs: now }).stage, 2);
    assert.equal(getExplorationBudgetState("id:b1", { nowMs: now }).stageCap, 3_000);

    recordExplorationUsage({ clientKey: "id:b1", toolName: "read_file", chars: 60_000, nowMs: now });
    assert.equal(getExplorationBudgetState("id:b1", { nowMs: now }).stage, 3);
    assert.equal(getExplorationBudgetState("id:b1", { nowMs: now }).stageCap, 2_500);

    // Refill from edits & test passes drops stage back down
    for (let i = 0; i < 6; i += 1) recordProgressRefill({ clientKey: "id:b1", kind: "edit", nowMs: now });
    recordProgressRefill({ clientKey: "id:b1", kind: "test_pass", nowMs: now });
    assert.equal(getExplorationBudgetState("id:b1", { nowMs: now }).stage, 1, "edit+test refills should lower stage");

    // Stage cap clamps large max_total_chars on batch_read_files
    recordExplorationUsage({ clientKey: "id:c_clamp", toolName: "read_file", chars: 130_000, nowMs: now });
    const clamped = await runAsClient("c_clamp", () =>
      reg.batch_read_files.handler({
        files: [{ path: "src/alpha.js", start_line: 1, end_line: 100 }],
        max_total_chars: 18_000,
      }, {}),
    );
    const clampedText = clamped.content[0].text.replace(/\n\[Shared-Sync\][\s\S]*$/, "");
    assert.ok(clampedText.length <= 2_600, `L3 stage cap (2500) must clamp large request, got ${clampedText.length}`);
  }

  // 8. Master switch OFF disables governance cleanly
  {
    resetAllExplorationGovernanceState();
    setControlQuotaSaver({ explorationGuardEnabled: false });
    assert.equal(getControlState().explorationGuardEnabled, false);
    const r1 = await runAsClient("c_off", () => reg.read_file.handler({ path: "src/beta.js", start_line: 1, end_line: 30 }, {}));
    const r2 = await runAsClient("c_off", () => reg.read_file.handler({ path: "src/beta.js", start_line: 1, end_line: 30 }, {}));
    assert.ok(r2.content[0].text.includes("1: export const beta_1"), "switch OFF must return full content without stub");
    setControlQuotaSaver({ explorationGuardEnabled: true });
  }

  // 9. Design C: 30-way parallel fanout stays within pool with explicit degradation + in-flight coalescing
  {
    resetAllExplorationGovernanceState();
    const now = Date.now();
    // Pre-fill fanout pool via 30 concurrent exploration recordings
    let totalReturned = 0;
    let degradedCount = 0;
    for (let i = 0; i < 30; i += 1) {
      const f = checkFanoutBudget("id:fan1", { nowMs: now });
      if (f.exhausted) {
        degradedCount += 1;
        totalReturned += 600;
      } else {
        const chunk = 5_000;
        recordFanoutUsage({ clientKey: "id:fan1", toolName: "read_file", chars: chunk, nowMs: now });
        totalReturned += chunk;
      }
    }
    assert.ok(degradedCount >= 20, `30-way fanout should degrade excess calls, degraded=${degradedCount}`);
    assert.ok(totalReturned < 60_000, `fanout total should stay bounded, got ${totalReturned}`);

    // In-flight coalescing: 2 identical concurrent requests execute underlying fn only once
    let execCount = 0;
    const fn = async () => {
      execCount += 1;
      await new Promise((r) => setTimeout(r, 40));
      return textResult("primary-result");
    };
    const [p1, p2] = await Promise.all([
      coalesceInFlightRequest({ clientKey: "id:coal", toolName: "read_file", fingerprint: "fp123", executeFn: fn }),
      coalesceInFlightRequest({ clientKey: "id:coal", toolName: "read_file", fingerprint: "fp123", executeFn: fn }),
    ]);
    assert.equal(execCount, 1, "in-flight coalescing must run executeFn only once");
    assert.equal(p1.coalesced, false);
    assert.equal(p2.coalesced, true);
    assert.ok(p2.stubText.includes("在途合并"));
  }

  // 10. Design D: Failure <=800 chars with spill handle + pending_approval <=300 chars
  {
    const hugeErr = `Error: boom\n${"stack line\n".repeat(200)}AssertionError: expected true\n`;
    const sum = summarizeFailureResult("run_shell", hugeErr, { maxChars: 800, spillFn: spillOversizedOutput });
    assert.equal(sum.summarized, true);
    assert.ok(sum.text.length <= 800, `failure summary must be <=800 chars, got ${sum.text.length}`);
    assert.ok(sum.spillPath && fs.existsSync(sum.spillPath), "failure spill handle must exist");
    const spilled = fs.readFileSync(sum.spillPath, "utf8");
    assert.ok(spilled.includes("AssertionError: expected true"));
    fs.unlinkSync(sum.spillPath);

    const bigPending = JSON.stringify({
      ok: false,
      pin_approval_required: true,
      reason: "pin_approval_denied",
      message: "x".repeat(600),
      extra_blob: "y".repeat(5000),
    });
    const pendSum = summarizePendingApprovalResult("batch_invoke", bigPending, { maxChars: 300 });
    assert.ok(pendSum.length <= 300, `pending approval summary must be <=300 chars, got ${pendSum.length}`);
  }

  // 11. do_all_process preflight rejects invalid step before executing ANY step + write-batch duplicate confirm
  {
    resetAllExplorationGovernanceState();
    const registered = new Map();
    const mockServer = { tool(name, _d, _s, _o, h) { registered.set(name, h); } };
    let sideEffectRuns = 0;
    const handlers = new Map([
      ["write_file", async () => { sideEffectRuns += 1; return textResult("wrote"); }],
      ["read_file", async () => textResult("read-ok")],
    ]);
    registerPipelineTools(mockServer, {
      hasTool: (n) => handlers.has(n),
      isToolEnabled: () => true,
      invokeTool: async (n, a, e) => handlers.get(n)(a, e),
    });

    const doAll = registered.get("do_all_process");
    // Step 2 uses nonexistent tool -> preflight fails and Step 1 write_file must NOT execute!
    const preFail = await doAll({
      steps: [
        { tool: "write_file", args: { path: "x.txt", content: "hi" } },
        { tool: "nonexistent_tool", args: {} },
      ],
    });
    const preJson = JSON.parse(preFail.content[0].text);
    assert.equal(preFail.isError, true);
    assert.equal(preJson.preflight_failed, true);
    assert.equal(preJson.executed_steps, 0);
    assert.equal(sideEffectRuns, 0, "preflight failure must execute ZERO steps");

    // Write-batch duplicate confirmation guard
    const w1 = await doAll({ steps: [{ tool: "write_file", args: { path: "x.txt", content: "hi" } }] });
    assert.equal(JSON.parse(w1.content[0].text).ok, true);
    assert.equal(sideEffectRuns, 1);

    const w2 = await doAll({ steps: [{ tool: "write_file", args: { path: "x.txt", content: "hi" } }] });
    assert.equal(w2.isError, true);
    assert.equal(JSON.parse(w2.content[0].text).confirm_repeat_required, true, "duplicate write batch must require confirm_repeat");
    assert.equal(sideEffectRuns, 1, "duplicate write batch must not auto-execute");

    const w3 = await doAll({ steps: [{ tool: "write_file", args: { path: "x.txt", content: "hi" } }], confirm_repeat: true });
    assert.equal(JSON.parse(w3.content[0].text).ok, true);
    assert.equal(sideEffectRuns, 2, "confirm_repeat=true must execute");
  }

  // 12. wait_for_task unchanged status returns <=200 chars + concurrent wait coalescing
  {
    resetAllExplorationGovernanceState();
    const registered = new Map();
    const mockServer = { tool(name, _d, _s, _o, h) { registered.set(name, h); } };
    let pollCalls = 0;
    const handlers = new Map([
      ["read_shell_job", async ({ job_id }) => {
        pollCalls += 1;
        return textResult(JSON.stringify({ ok: true, job_id, status: "running", running: true, output_tail: "working...".repeat(100) }));
      }],
    ]);
    registerPipelineTools(mockServer, {
      hasTool: (n) => handlers.has(n),
      isToolEnabled: () => true,
      invokeTool: async (n, a, e) => handlers.get(n)(a, e),
    });

    const waitTask = registered.get("wait_for_task");
    // First wait times out (records status="running")
    await waitTask({ task_id: "job_coal_1", kind: "shell", timeout_seconds: 0.1, poll_interval_ms: 50 });
    // Second wait sees unchanged status -> <=200 char minimal JSON
    const w2 = await waitTask({ task_id: "job_coal_1", kind: "shell", timeout_seconds: 0.1, poll_interval_ms: 50 });
    assert.ok(w2.content[0].text.length <= 200, `unchanged wait status must be <=200 chars, got ${w2.content[0].text.length}`);
    assert.equal(JSON.parse(w2.content[0].text).unchanged, true);

    // Concurrent waits on same task_id coalesce
    pollCalls = 0;
    await Promise.all([
      waitTask({ task_id: "job_coal_2", kind: "shell", timeout_seconds: 0.12, poll_interval_ms: 80 }),
      waitTask({ task_id: "job_coal_2", kind: "shell", timeout_seconds: 0.12, poll_interval_ms: 80 }),
    ]);
    assert.ok(pollCalls <= 3, `concurrent waits should coalesce, got ${pollCalls} polls`);
  }

  // 13. Design E: Idempotent command cache (hit when unchanged, invalidated when file changes, bypassed by force_rerun)
  {
    resetAllExplorationGovernanceState();
    const cmdDir = path.join(tmpDir, "cmd-cache-repo");
    fs.mkdirSync(cmdDir, { recursive: true });
    const srcFile = path.join(cmdDir, "index.js");
    fs.writeFileSync(srcFile, "export const x = 1;\n", "utf8");

    const cmd = "npm run test:core";
    const miss1 = await lookupCommandCache({ command: cmd, cwd: cmdDir });
    assert.equal(miss1.hit, false);
    await recordCommandCache({ command: cmd, cwd: cmdDir, ok: true, outputText: "core: 51/51 passed\n" + "x".repeat(500) });

    const hit1 = await lookupCommandCache({ command: cmd, cwd: cmdDir });
    assert.equal(hit1.hit, true);
    assert.ok(hit1.text.includes("缓存结论"));

    const forced = await lookupCommandCache({ command: cmd, cwd: cmdDir, forceRerun: true });
    assert.equal(forced.hit, false, "force_rerun must bypass cache");

    // Modify file -> fingerprint changes -> cache invalidates
    fs.writeFileSync(srcFile, "export const x = 2; // changed\n", "utf8");
    const missAfterEdit = await lookupCommandCache({ command: cmd, cwd: cmdDir });
    assert.equal(missAfterEdit.hit, false, "file edit must invalidate command cache");
  }

  // 14. Hidden issue #1: shell read command parser
  {
    const p1 = parseShellReadCommand("sed -n '10,50p' src/alpha.js", workspaceDir);
    assert.equal(p1.kind, "file_range");
    assert.equal(p1.start, 10);
    assert.equal(p1.end, 50);
    assert.equal(p1.path, path.resolve(workspaceDir, "src/alpha.js"));

    const p2 = parseShellReadCommand("head -n 30 src/beta.js", workspaceDir);
    assert.equal(p2.kind, "file_range");
    assert.equal(p2.end, 30);

    const p3 = parseShellReadCommand("cat src/beta.js", workspaceDir);
    assert.equal(p3.kind, "file_whole");

    assert.equal(parseShellReadCommand("cat src/beta.js > out.txt", workspaceDir), null, "redirection must not be treated as pure read");
  }

  // 15. Design F: explore_context composite entry + UI controls compile cleanly
  {
    resetAllExplorationGovernanceState();
    const exp = await runAsClient("c_exp", () =>
      reg.explore_context.handler({ query: "alpha_5", directory: workspaceDir, max_total_chars: 3000 }, {}),
    );
    const expJson = JSON.parse(exp.content[0].text);
    assert.equal(expJson.ok, true);
    assert.ok(expJson.matched_files >= 1);
    assert.ok(expJson.snippets.length >= 1);

    const stats = getResponseGuardStats();
    assert.equal(stats.basis, "tool_outputs_only");
    assert.equal(typeof stats.dedup_saved_chars, "number");

    const html = renderCooperationHtml("test-token");
    assert.ok(html.includes('id="chkExplorationGuardEnabled"'), "UI must include exploration guard switch");
    assert.equal(html.includes('id="mcpSegmentStatsLine"'), false, "MCP hero summary must not render segment stats line");
    const opsJs = fs.readFileSync(path.resolve("src/cooperation/hud/ops.js"), "utf8");
    assert.ok(opsJs.includes("影子模式"), "HUD ops.js must include shadow mode indicator");
    new vm.Script(opsJs, { filename: "hud-ops.js" });
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    for (let i = 0; i < scripts.length; i += 1) {
      new vm.Script(scripts[i], { filename: `cooperation-gov-${i}.js` });
    }
  }

  // 16. Item 2: SQLite persistence across process restart + dual-process sharing + TTL pruning
  {
    const prevGovDb = process.env.MAC_MCP_GOVERNANCE_DB_PATH;
    const govDbFile = path.join(tmpDir, "shared-gov.db");
    process.env.MAC_MCP_GOVERNANCE_DB_PATH = govDbFile;
    closeGovernanceDb();
    try {
      resetAllExplorationGovernanceState();
      const stB = fs.statSync(fileB);
      const tNow = Date.now();
      recordFileReadLedger({
        clientKey: "id:persist_client",
        fullPath: fileB,
        start: 1,
        end: 40,
        stat: stB,
        totalLines: 60,
        outputChars: 1600,
        untruncatedRange: true,
        nowMs: tNow,
      });
      recordExplorationUsage({ clientKey: "id:persist_client", toolName: "read_file", chars: 20_000, nowMs: tNow });

      // Simulate full process restart by closing & reopening SQLite handle
      closeGovernanceDb();
      const afterRestart = lookupFileReadLedger({
        clientKey: "id:persist_client",
        fullPath: fileB,
        start: 1,
        end: 40,
        stat: stB,
        totalLines: 60,
        nowMs: tNow + 5000,
      });
      assert.equal(afterRestart.hit, "stub", "file ledger must survive process restart via SQLite");
      const budgetAfterRestart = getExplorationBudgetState("id:persist_client", { nowMs: tNow + 5000 });
      assert.equal(budgetAfterRestart.rawExploreChars, 20_000, "exploration metering must survive restart");

      // Dual-process test: child process writes to same SQLite DB; parent observes continuous metering & stub
      const childScript = `
        import fs from "node:fs";
        import { recordFileReadLedger, recordExplorationUsage } from ${JSON.stringify(pathToFileURL(path.resolve("src/exploration_governance.js")).href)};
        const st = fs.statSync(${JSON.stringify(fileA)});
        const now = ${tNow + 6000};
        recordFileReadLedger({
          clientKey: "id:persist_client",
          fullPath: ${JSON.stringify(fileA)},
          start: 1,
          end: 30,
          stat: st,
          totalLines: 120,
          outputChars: 1500,
          untruncatedRange: true,
          nowMs: now,
        });
        recordExplorationUsage({ clientKey: "id:persist_client", toolName: "read_file", chars: 15000, nowMs: now });
      `;
      execFileSync(process.execPath, ["--input-type=module", "-e", childScript], {
        env: { ...process.env, MAC_MCP_GOVERNANCE_DB_PATH: govDbFile },
        stdio: "pipe",
      });

      const stA = fs.statSync(fileA);
      const crossProcHit = lookupFileReadLedger({
        clientKey: "id:persist_client",
        fullPath: fileA,
        start: 1,
        end: 30,
        stat: stA,
        totalLines: 120,
        nowMs: tNow + 8000,
      });
      assert.equal(crossProcHit.hit, "stub", "second process ledger write must hit stub in first process");
      const crossBudget = getExplorationBudgetState("id:persist_client", { nowMs: tNow + 8000 });
      assert.equal(crossBudget.rawExploreChars, 35_000, "dual-process exploration metering must be continuous");
      assert.equal(crossBudget.stage, 1, "combined 35k chars across two processes must enter stage 1");

      // TTL pruning cleans expired rows
      const pruned = pruneExpiredGovernanceRows(tNow + LEDGER_TTL_MS + 60_000, { force: true });
      assert.ok(pruned >= 2, `expected expired rows pruned, got ${pruned}`);
    } finally {
      closeGovernanceDb();
      if (prevGovDb === undefined) delete process.env.MAC_MCP_GOVERNANCE_DB_PATH;
      else process.env.MAC_MCP_GOVERNANCE_DB_PATH = prevGovDb;
    }
  }

  // 17. Item 3: readOnlyHint annotations accurately reflect mutating capabilities
  {
    assert.equal(reg.do_all_process.annotations?.readOnlyHint, false, "do_all_process must have readOnlyHint=false");
    assert.equal(reg.batch_invoke.annotations?.readOnlyHint, false, "batch_invoke must have readOnlyHint=false");
    assert.equal(reg.invoke_tool.annotations?.readOnlyHint, false, "invoke_tool must have readOnlyHint=false");
    assert.equal(reg.mcp_hub.annotations?.readOnlyHint, false, "mcp_hub must have readOnlyHint=false");
  }

  // 18. Item 4a: Transport-layer initialize & tools/list counted separately from tool calls
  {
    const transportAuditFile = path.join(tmpDir, "transport-audit.jsonl");
    appendTransportAuditEvent({ rpcMethod: "initialize", caller: "Gemini", clientId: "c1", responseChars: 420 }, transportAuditFile);
    appendTransportAuditEvent({ rpcMethod: "tools/list", caller: "Gemini", clientId: "c1", responseChars: 9400 }, transportAuditFile);
    const q = await queryAuditLog({ logPathOverride: transportAuditFile, window: "24h" });
    assert.equal(q.summary.counts.total, 0, "transport events must not mix into tool call counts");
    assert.equal(q.summary.transport_calls.total, 2);
    assert.equal(q.summary.transport_calls.initialize, 1);
    assert.equal(q.summary.transport_calls.tools_list, 1);
    assert.equal(q.summary.transport_calls.total_response_chars, 9820);
  }

  // 19. Item 4b: HANDOFF.md rotation & compression preserves archive without data loss
  {
    const rotWs = path.join(tmpDir, "handoff-rot-ws");
    fs.mkdirSync(rotWs, { recursive: true });
    const bigHandoff = `# HANDOFF\n\n## Goal\nShip governance\n\n## Completed\n${(`- Done item ${"x".repeat(200)}\n`).repeat(20)}\n## Next Steps\n- Verify\n`;
    fs.writeFileSync(path.join(rotWs, "HANDOFF.md"), bigHandoff, "utf8");
    const rot = await rotateHandoffFile(rotWs, { maxBytes: 2000 });
    assert.equal(rot.rotated, true);
    assert.ok(rot.archivePath && fs.existsSync(rot.archivePath), "archive file must be created");
    assert.equal(fs.readFileSync(rot.archivePath, "utf8"), bigHandoff, "archived HANDOFF must retain full content");
    const compactText = fs.readFileSync(path.join(rotWs, "HANDOFF.md"), "utf8");
    assert.ok(Buffer.byteLength(compactText, "utf8") < Buffer.byteLength(bigHandoff, "utf8"), "active HANDOFF must shrink");
    assert.ok(compactText.includes("Ship governance"), "compressed HANDOFF must keep Goal");
  }

  // 20. Item 4c: Quota snapshot sampling persisted to SQLite & throttled
  {
    const prevCoopDb = process.env.CHOUCHOUPAW_DB_PATH;
    process.env.CHOUCHOUPAW_DB_PATH = path.join(tmpDir, "coop-snapshots.db");
    closeDb();
    resetQuotaSnapshotsSchemaCache();
    try {
      const t0 = Date.now();
      const s1 = recordQuotaSnapshotSample({
        provider: "gemini",
        accountId: "acct-1",
        accountLabel: "main@example.com",
        snapshot: { status: "ok", windows: [{ label: "5h", remainingPercent: 82.5 }] },
        nowMs: t0,
      });
      assert.equal(s1.recorded, true);
      assert.equal(s1.remaining_pct, 82.5);

      // Same percentage within 5m is throttled
      const s2 = recordQuotaSnapshotSample({
        provider: "gemini",
        accountId: "acct-1",
        snapshot: { status: "ok", windows: [{ label: "5h", remainingPercent: 82.3 }] },
        nowMs: t0 + 30_000,
      });
      assert.equal(s2.recorded, false);
      assert.equal(s2.reason, "throttled");

      // >1% drop records immediately
      const s3 = recordQuotaSnapshotSample({
        provider: "gemini",
        accountId: "acct-1",
        snapshot: { status: "ok", windows: [{ label: "5h", remainingPercent: 75.0 }] },
        nowMs: t0 + 60_000,
      });
      assert.equal(s3.recorded, true);

      const list = listQuotaSnapshots({ provider: "gemini", accountId: "acct-1" });
      assert.equal(list.length, 2);
      assert.equal(list[0].remaining_pct, 75);
      assert.equal(list[1].remaining_pct, 82.5);
    } finally {
      closeDb();
      resetQuotaSnapshotsSchemaCache();
      if (prevCoopDb === undefined) delete process.env.CHOUCHOUPAW_DB_PATH;
      else process.env.CHOUCHOUPAW_DB_PATH = prevCoopDb;
    }
  }

  // 21. Item 4d: Queue attachment deduplication & byte metering
  {
    resetQueueAttachmentDedupCache();
    const bigBody = "HANDOFF content line\n".repeat(100);
    // Intra-message exact duplicate removed
    const norm = normalizeQueueFileAttachments([
      { name: "HANDOFF.md", text: bigBody },
      { name: "HANDOFF-copy.md", text: bigBody },
    ]);
    assert.equal(norm.length, 1, "identical intra-message attachments must be deduplicated");

    const first = dedupeAndMeterQueueAttachments({
      sessionKey: "sess_1",
      attachments: [{ name: "HANDOFF.md", text: bigBody }],
    });
    assert.equal(first.dedupedCount, 0);
    assert.equal(first.savedBytes, 0);
    assert.ok(first.sections[0].includes("HANDOFF content line"));

    const second = dedupeAndMeterQueueAttachments({
      sessionKey: "sess_1",
      attachments: [{ name: "HANDOFF.md", text: bigBody }],
    });
    assert.equal(second.dedupedCount, 1);
    assert.ok(second.savedBytes > 1000, `expected savedBytes > 1000, got ${second.savedBytes}`);
    assert.ok(second.sections[0].includes("[附件未变，已去重]"));

    // Different session gets full attachment
    const otherSess = dedupeAndMeterQueueAttachments({
      sessionKey: "sess_2",
      attachments: [{ name: "HANDOFF.md", text: bigBody }],
    });
    assert.equal(otherSess.dedupedCount, 0);
  }

  // 22. Item 4e: Search pollution exclusion & per-file aggregation
  {
    const rawLines = [
      "dist/bundle.min.js:1:const target = 1;",
      "src/i18n/zh.js:10:target: '目标'",
      "src/styles/app.css:20:.target { color: red; }",
      "src/core/engine.js:1:const target = 1;",
      "src/core/engine.js:2:const target = 2;",
      "src/core/engine.js:3:const target = 3;",
      "src/core/engine.js:4:const target = 4;",
      "src/core/engine.js:5:const target = 5;",
      "src/core/runner.js:9:export function target() {}",
    ];
    const formatted = formatSearchOutput(rawLines, 10, "No matches found.", { maxPerFile: 2 });
    assert.ok(!formatted.includes("bundle.min.js"), "minified/dist files must be excluded");
    assert.ok(!formatted.includes("app.css"), "CSS should be deprioritized when code files match");
    assert.ok(!formatted.includes("i18n/zh.js"), "i18n should be deprioritized when code files match");
    assert.ok(formatted.includes("engine.js:1:"), "code file hits must appear");
    assert.ok(formatted.includes("(+3 more hits in engine.js)"), "per-file aggregation must collapse excess hits");
    assert.ok(formatted.includes("runner.js:9:"), "other code files must not be crowded out");
    assert.ok(formatted.includes("已降权排除 2 条 i18n/样式命中"));
  }

  // 23. Item 5: False-positive monitor & automatic downgrade to shadow mode (>20% force_reread)
  {
    resetAllExplorationGovernanceState();
    const stB = fs.statSync(fileB);
    const t0 = Date.now();
    recordFileReadLedger({
      clientKey: "id:fp_client",
      fullPath: fileB,
      start: 1,
      end: 30,
      stat: stB,
      totalLines: 60,
      outputChars: 1400,
      untruncatedRange: true,
      nowMs: t0,
    });
    // 3 stub hits + 2 force_rereads -> 2/5 = 40% > 20% -> triggers auto shadow mode!
    for (let i = 0; i < 3; i += 1) {
      const h = lookupFileReadLedger({
        clientKey: "id:fp_client",
        fullPath: fileB,
        start: 1,
        end: 30,
        stat: stB,
        totalLines: 60,
        nowMs: t0 + i * 1000,
      });
      assert.equal(h.hit, "stub");
    }
    for (let i = 0; i < 2; i += 1) {
      lookupFileReadLedger({
        clientKey: "id:fp_client",
        fullPath: fileB,
        start: 1,
        end: 30,
        stat: stB,
        totalLines: 60,
        forceReread: true,
        nowMs: t0 + 5000 + i * 1000,
      });
    }
    const sh = getShadowModeStatus(t0 + 8000);
    assert.equal(sh.active, true, "force_reread > 20% with >=5 samples must auto-downgrade to shadow mode");
    assert.equal(sh.reason, "force_reread_rate_exceeded");
    assert.ok(sh.forceRereadRate > 0.2);

    // Subsequent lookup in shadow mode must NOT stub (observe-only)
    const duringShadow = lookupFileReadLedger({
      clientKey: "id:fp_client",
      fullPath: fileB,
      start: 1,
      end: 30,
      stat: stB,
      totalLines: 60,
      nowMs: t0 + 9000,
    });
    assert.equal(duringShadow.hit, "miss", "shadow mode must not block/stub");
    assert.equal(duringShadow.shadowHit, true, "shadow mode must record shadowHit");

    const agg = getAggregatedExplorationStats(t0 + 9000);
    assert.equal(agg.shadow_mode_active, true);
    assert.ok(agg.shadow_hits >= 1);

    // Manual override back to off restores active stubbing
    setGovernanceShadowMode("off");
    const restored = lookupFileReadLedger({
      clientKey: "id:fp_client",
      fullPath: fileB,
      start: 1,
      end: 30,
      stat: stB,
      totalLines: 60,
      nowMs: t0 + 10_000,
    });
    assert.equal(restored.hit, "stub", "disabling shadow mode override must restore stubbing");
    setGovernanceShadowMode("auto");
  }

  // ===== 14. Hardening regressions (6 hidden-risk fixes) =====
  {
    resetAllExplorationGovernanceState();
    const t0 = Date.now();

    // 14.1 batch_invoke(parallel=true) read/write same-file ordering + path normalization + multi-file edits[]
    {
      const events = [];
      const mockTools = new Map();
      const mockServer = {
        tool(name, ...rest) {
          mockTools.set(name, rest[rest.length - 1]);
        },
        registerTool(name, _meta, handler) {
          mockTools.set(name, handler);
        },
      };
      const invokeTool = async (toolName, args) => {
        const label = `${toolName}:${args.path || (args.edits ? args.edits.map((e) => e.path).join(",") : "")}`;
        events.push(`start:${label}`);
        await new Promise((r) => setTimeout(r, toolName === "edit_file" ? 30 : 5));
        events.push(`end:${label}`);
        return textResult(`ok:${label}`);
      };
      registerPipelineTools(mockServer, {
        invokeTool,
        isToolEnabled: () => true,
        hasTool: () => true,
      });
      const batchHandler = mockTools.get("batch_invoke");
      const targetRel = "src/alpha.js";
      const targetDot = "./src/alpha.js";
      const targetAbs = path.join(workspaceDir, "src/alpha.js");
      await runAsClient("client-race", () =>
        batchHandler({
          parallel: true,
          calls: [
            { id: "e1", tool: "edit_file", args: { path: targetRel, old_text: "a", new_text: "b" } },
            { id: "r1", tool: "read_file", args: { path: targetDot } },
            { id: "e2", tool: "edit_file", args: { edits: [{ path: targetAbs, old_text: "b", new_text: "c" }] } },
          ],
        }),
      );
      const endE1 = events.indexOf(`end:edit_file:${targetRel}`);
      const startR1 = events.indexOf(`start:read_file:${targetDot}`);
      const endR1 = events.indexOf(`end:read_file:${targetDot}`);
      const startE2 = events.indexOf(`start:edit_file:${targetAbs}`);
      assert.ok(endE1 >= 0 && startR1 > endE1, `read_file on same normalized file must wait for prior edit_file (${events.join(" -> ")})`);
      assert.ok(endR1 >= 0 && startE2 > endR1, `multi-file edit_file on same normalized file must wait for prior read_file (${events.join(" -> ")})`);
    }

    // 14.2 read_file outer truncation reconciles ledger so unshown lines are NOT marked read
    {
      const fileC = path.join(workspaceDir, "src", "gamma.js");
      fs.writeFileSync(
        fileC,
        Array.from({ length: 120 }, (_, i) => `export const g${i + 1} = ${i + 1};`).join("\n") + "\n",
        "utf8",
      );
      const stC = fs.statSync(fileC);
      recordFileReadLedger({
        clientKey: "id:trunc_client",
        fullPath: fileC,
        start: 1,
        end: 120,
        stat: stC,
        totalLines: 120,
        outputChars: 3600,
        untruncatedRange: true,
        nowMs: t0,
      });
      // Simulate outer response_guard truncating after line 40
      const truncatedOut = [
        `File: ${fileC} (lines 1-120 of 120)`,
        "",
        ...Array.from({ length: 40 }, (_, i) => `${i + 1}: export const g${i + 1} = ${i + 1};`),
        "[MCP-Guard] Output truncated.",
      ].join("\n");
      const rec = reconcileFileReadLedgerAfterTruncation({
        clientKey: "id:trunc_client",
        fullPath: fileC,
        recordedRanges: [{ start: 1, end: 120 }],
        exactKey: "1|120|||2",
        finalText: truncatedOut,
        wasDegraded: false,
        nowMs: t0 + 100,
      });
      assert.equal(rec.adjusted, true);
      assert.equal(rec.maxVisibleLine, 40);
      // Reading lines 1-40 should still hit stub; reading lines 41-120 must NOT hit stub
      const seen = lookupFileReadLedger({
        clientKey: "id:trunc_client",
        fullPath: fileC,
        start: 1,
        end: 40,
        stat: stC,
        totalLines: 120,
        nowMs: t0 + 200,
      });
      assert.equal(seen.hit, "stub", "lines 1-40 actually shown should stay in ledger");
      const unseen = lookupFileReadLedger({
        clientKey: "id:trunc_client",
        fullPath: fileC,
        start: 41,
        end: 120,
        stat: stC,
        totalLines: 120,
        nowMs: t0 + 200,
      });
      assert.equal(unseen.hit, "miss", "lines 41-120 stripped by outer guard must NOT be marked read");
    }

    // 14.3 Command cache: non-Git dir short TTL (10s) + mutation invalidation
    {
      const nonGitDir = fs.mkdtempSync(path.join(tmpDir, "nongit-"));
      fs.writeFileSync(path.join(nonGitDir, "a.js"), "export const x = 1;\n", "utf8");
      await recordCommandCache({ command: "npm test", cwd: nonGitDir, ok: true, outputText: "PASS 1", nowMs: t0 });
      const hitSoon = await lookupCommandCache({ command: "npm test", cwd: nonGitDir, nowMs: t0 + 2_000 });
      assert.equal(hitSoon.hit, true, "non-Git dir command cache should hit within 10s");
      const missAfterShortTtl = await lookupCommandCache({
        command: "npm test",
        cwd: nonGitDir,
        nowMs: t0 + NON_GIT_CMD_CACHE_TTL_MS + 1_000,
      });
      assert.equal(missAfterShortTtl.hit, false, "non-Git dir command cache must expire after 10s short TTL");

      // Git repo cache invalidation when a file inside repo is mutated
      await recordCommandCache({ command: "npm run test:core", cwd: workspaceDir, ok: true, outputText: "core: ok", nowMs: t0 });
      const gitHit = await lookupCommandCache({ command: "npm run test:core", cwd: workspaceDir, nowMs: t0 + 1_000 });
      assert.equal(gitHit.hit, true);
      const removed = invalidateCommandCacheForPath(path.join(workspaceDir, "src", "alpha.js"));
      assert.ok(removed >= 1, "invalidateCommandCacheForPath must delete overlapping cwd cache entries");
      const gitMiss = await lookupCommandCache({ command: "npm run test:core", cwd: workspaceDir, nowMs: t0 + 2_000 });
      assert.equal(gitMiss.hit, false, "mutating a file inside repo must invalidate cached command");
    }

    // 14.4 Shared-Sync isolation in test runtime (must not pollute prod client-sync-state.json)
    {
      const prodSyncPath = path.join(os.homedir(), ".chouchoupaw", "client-sync-state.json");
      const beforeRaw = fs.existsSync(prodSyncPath) ? fs.readFileSync(prodSyncPath, "utf8") : null;
      recordSharedMutation({ caller: "test-isolation", tool: "edit_file", paths: ["/tmp/fake.js"], summary: "should not write prod" });
      const afterRaw = fs.existsSync(prodSyncPath) ? fs.readFileSync(prodSyncPath, "utf8") : null;
      assert.equal(afterRaw, beforeRaw, "test runtime must NOT write to production client-sync-state.json");
    }

    // 14.5 In-flight coalescing: workspace-aware fingerprint + result cloning
    {
      const fpA = computeArgsFingerprint("read_file", { path: "src/index.js" }, "/tmp/ws-a");
      const fpB = computeArgsFingerprint("read_file", { path: "src/index.js" }, "/tmp/ws-b");
      assert.notEqual(fpA, fpB, "computeArgsFingerprint must distinguish identical relative paths across workspaces");

      const original = { content: [{ type: "text", text: "hello" }] };
      const res = await coalesceInFlightRequest({
        clientKey: "id:clone_client",
        toolName: "read_file",
        fingerprint: fpA,
        enabled: true,
        executeFn: async () => original,
      });
      res.result.content[0].text = "mutated";
      assert.equal(original.content[0].text, "hello", "coalesceInFlightRequest must clone returned result to prevent cross-mutation");
    }

    // 14.6 Spill log read exemption
    {
      const spillPath = path.join(os.homedir(), ".chouchoupaw", "logs", "guard_read_file_12345.log");
      assert.equal(isSpillLogRead("read_file", { path: spillPath }, workspaceDir), true);
      assert.equal(isSpillLogRead("read_file", { path: path.join(workspaceDir, "src/alpha.js") }, workspaceDir), false);
      assert.equal(isSpillLogRead("search_files", { path: spillPath }, workspaceDir), false);
    }
  }
} finally {
  resetResponseGuardState(Date.now());
  resetAllExplorationGovernanceState();
  if (prevControlPath === undefined) delete process.env.MAC_MCP_CONTROL_STATE_PATH;
  else process.env.MAC_MCP_CONTROL_STATE_PATH = prevControlPath;
  if (prevWsPath === undefined) delete process.env.MAC_MCP_WORKSPACE_STATE_PATH;
  else process.env.MAC_MCP_WORKSPACE_STATE_PATH = prevWsPath;
  if (prevBudgetPath === undefined) delete process.env.MAC_MCP_BUDGET_STATE_PATH;
  else process.env.MAC_MCP_BUDGET_STATE_PATH = prevBudgetPath;
  if (prevAuditPath === undefined) delete process.env.MAC_MCP_AUDIT_LOG;
  else process.env.MAC_MCP_AUDIT_LOG = prevAuditPath;
  if (prevTierEnv === undefined) delete process.env.MAC_MCP_BUDGET_TIER;
  else process.env.MAC_MCP_BUDGET_TIER = prevTierEnv;
  if (prevAllowed === undefined) delete process.env.MAC_MCP_ALLOWED_DIRS;
  else process.env.MAC_MCP_ALLOWED_DIRS = prevAllowed;
  try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
}

console.log("PASS: exploration_governance.test.js (P0+P1+P2 + batch kernel + UI)");
