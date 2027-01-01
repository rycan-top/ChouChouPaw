import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  hashResponseContent,
  isEligibleDesktopTarget,
  parseTranscriptSummary,
  pickDesktopTarget,
  readDevToolsPort,
  runGetDesktopTaskStatus,
  runStartDesktopTask,
} from "../src/tools/desktop.js";

async function testDiscoveryAndFiltering() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "mac-mcp-desktop-port-"));
  try {
    const portFile = path.join(tmpDir, "DevToolsActivePort");
    await fs.writeFile(portFile, "49455\n/devtools/browser/abc\n", "utf8");
    assert.equal(readDevToolsPort(portFile), 49455);
    assert.equal(readDevToolsPort(path.join(tmpDir, "missing")), null);

    assert.equal(
      isEligibleDesktopTarget({
        type: "page",
        url: "https://127.0.0.1:49459/c/a8155c63-64ff-4564-9506-22ec44aefe78",
        title: "demo-app - Antigravity",
        webSocketDebuggerUrl: "ws://127.0.0.1:49455/devtools/page/1",
      }),
      true,
    );
    assert.equal(
      isEligibleDesktopTarget({
        type: "page",
        url: "devtools://devtools/bundled/inspector.html",
        title: "DevTools",
        webSocketDebuggerUrl: "ws://127.0.0.1:49455/devtools/page/2",
      }),
      false,
    );
    assert.equal(
      isEligibleDesktopTarget({
        type: "page",
        url: "https://127.0.0.1:49459/viewer/doc.pdf",
        title: "Antigravity Viewer",
        webSocketDebuggerUrl: "ws://127.0.0.1:49455/devtools/page/3",
      }),
      false,
    );

    const pages = [
      { id: "p1", title: "Other - Antigravity", url: "https://127.0.0.1:49459/", webSocketDebuggerUrl: "ws://1" },
      {
        id: "p2",
        title: "demo-app - Antigravity",
        url: "https://127.0.0.1:49459/c/11111111-2222-4333-8444-555555555555",
        webSocketDebuggerUrl: "ws://2",
      },
    ];
    assert.equal(pickDesktopTarget(pages, { workspaceDir: "/tmp/example-workspace/demo-app" }).id, "p2");
    assert.equal(pickDesktopTarget(pages, { conversationId: "11111111-2222-4333-8444-555555555555" }).id, "p2");
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
  console.log("PASS: discovery & target filtering");
}

async function testTranscriptAndLifecycle() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "mac-mcp-desktop-flow-"));
  const tasksRoot = path.join(tmpDir, "desktop-tasks");
  const brainRoot = path.join(tmpDir, "brain");
  const cid = "22222222-3333-4444-8555-666666666666";

  try {
    // Prepare mock CDP session
    const insertedTexts = [];
    let isGenerating = true;
    let submitted = false;
    const mockSession = {
      async evalJson(expr) {
        if (expr.includes("new-conversation-button")) return { clicked: false, alreadyHome: true };
        if (expr.includes("response_count") && expr.includes("ready: true")) {
          return { ready: true, tag: "DIV", pathname: "/", conversation_id: null, response_count: 0 };
        }
        if (expr.includes("selectNodeContents")) return { ok: true };
        if (expr.includes("send-button")) {
          submitted = true;
          return { ok: true, via: "send-button" };
        }
        if (expr.includes("activeRow")) return { cid: submitted ? cid : null };
        if (expr.includes("cancelVisible")) {
          return {
            pathname: `/c/${cid}`,
            active_conversation_id: cid,
            on_target: true,
            is_generating: isGenerating,
            cancel_visible: isGenerating,
            row_running: isGenerating,
            response_count: isGenerating ? 0 : 1,
            last_response_preview: isGenerating ? null : "Task completed cleanly.",
            title: "demo-app - Antigravity",
          };
        }
        return null;
      },
      async send(method, params) {
        if (method === "Input.insertText") insertedTexts.push(params.text);
        return {};
      },
      close() {},
    };

    const deps = {
      tasksRoot,
      brainRoot,
      readDevToolsPort: () => 49455,
      listDesktopPages: async () => [
        {
          id: "p1",
          type: "page",
          title: "demo-app - Antigravity",
          url: "https://127.0.0.1:49459/",
          webSocketDebuggerUrl: "ws://mock",
        },
      ],
      connectCdp: async () => mockSession,
    };

    const startRes = await runStartDesktopTask(
      { prompt: "Run tests and summarize", workspace_dir: "/tmp/example-workspace/demo-app", notify: false },
      deps,
    );
    assert.equal(startRes.status, "running");
    assert.equal(startRes.conversation_id, cid);
    assert.equal(insertedTexts.length, 1);
    assert.ok(insertedTexts[0].startsWith("Run tests and summarize"), "prompt sent verbatim first");
    assert.ok(insertedTexts[0].includes("[固定约束]"), "fixed constraints injected");

    // Write running transcript (pending tool call)
    const logDir = path.join(brainRoot, cid, ".system_generated", "logs");
    await fs.mkdir(logDir, { recursive: true });
    const transcriptPath = path.join(logDir, "transcript.jsonl");
    await fs.writeFile(
      transcriptPath,
      JSON.stringify({
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        model: "gemini-4-neon-high",
        input_tokens: 1200,
        cache_read_tokens: 8000,
        output_tokens: 120,
        tool_calls: [{ name: "run_command" }],
      }) + "\n",
      "utf8",
    );

    const runningStatus = await runGetDesktopTaskStatus({ task_id: startRes.task_id }, deps);
    assert.equal(runningStatus.status, "running");
    assert.equal(runningStatus.is_generating, true);
    assert.deepEqual(runningStatus.recent_tools, ["run_command"]);

    // Append final completed planner response and stop generating
    isGenerating = false;
    await fs.appendFile(
      transcriptPath,
      JSON.stringify({
        step_index: 2,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        model: "gemini-4-neon-high",
        input_tokens: 600,
        cache_read_tokens: 9000,
        output_tokens: 240,
        content: "All tests passed (10/10).",
      }) + "\n",
      "utf8",
    );

    const doneStatus = await runGetDesktopTaskStatus({ task_id: startRes.task_id }, deps);
    assert.equal(doneStatus.status, "completed");
    assert.equal(doneStatus.is_generating, false);
    assert.equal(doneStatus.response, "All tests passed (10/10).");
    assert.equal(doneStatus.usage.input_tokens, 1800);
    assert.equal(doneStatus.usage.output_tokens, 360);

    const summary = await parseTranscriptSummary(cid, { brainRoot });
    assert.equal(summary.has_new_final, true);
    assert.equal(summary.quota_exhausted, false);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
  console.log("PASS: desktop task start/status lifecycle & transcript parsing");
}

async function writeTranscriptLines(brainRoot, cid, steps) {
  const logDir = path.join(brainRoot, cid, ".system_generated", "logs");
  await fs.mkdir(logDir, { recursive: true });
  const transcriptPath = path.join(logDir, "transcript.jsonl");
  const body = steps.map((s) => JSON.stringify(s)).join("\n") + "\n";
  await fs.writeFile(transcriptPath, body, "utf8");
  return transcriptPath;
}

async function writeFixtureTaskMeta(tasksRoot, taskId, meta) {
  const taskDir = path.join(tasksRoot, taskId);
  await fs.mkdir(taskDir, { recursive: true });
  await fs.writeFile(path.join(taskDir, "meta.json"), JSON.stringify(meta, null, 2), "utf8");
  return taskDir;
}

function makeNoUiDeps(tasksRoot, brainRoot, extra = {}) {
  return {
    tasksRoot,
    brainRoot,
    readDevToolsPort: () => null,
    ...extra,
  };
}

// Fixture 1: Quota immediately exhausted, no tool steps -> failed / quota_exhausted, empty response, no "任务完成" notification
async function testFixture1QuotaExhaustedImmediately() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "mac-mcp-desktop-fix1-"));
  const tasksRoot = path.join(tmpDir, "desktop-tasks");
  const brainRoot = path.join(tmpDir, "brain");
  const cid = "aaaaaaaa-1111-4111-8111-111111111111";
  const taskId = "desk_20270101010000_fix001";
  const notifications = [];

  try {
    const submittedAt = "2027-01-01T01:00:00.000Z";
    await writeFixtureTaskMeta(tasksRoot, taskId, {
      task_id: taskId,
      kind: "desktop",
      conversation_id: cid,
      workspace_dir: "/tmp/demo-app",
      baseline_conversation_id: cid,
      baseline_step_count: 2,
      baseline_final_response_hash: hashResponseContent("Old summary"),
      baseline_response_count: 1,
      submitted_at: submittedAt,
      started_at: submittedAt,
      notify: true,
      notified: false,
      status: "running",
      quota_exhausted: false,
      failure_reason: null,
      finished_at: null,
    });

    await writeTranscriptLines(brainRoot, cid, [
      { step_index: 1, type: "PLANNER_RESPONSE", status: "DONE", tool_calls: [{ name: "read_file" }], timestamp: "2027-01-01T00:50:00.000Z" },
      { step_index: 2, type: "PLANNER_RESPONSE", status: "DONE", content: "Old summary", timestamp: "2027-01-01T00:51:00.000Z" },
      {
        step_index: 3,
        type: "PLANNER_RESPONSE",
        status: "DONE",
        content: "RESOURCE_EXHAUSTED: You have reached your quota limit (429).",
        timestamp: "2027-01-01T01:00:05.000Z",
      },
    ]);

    const res = await runGetDesktopTaskStatus(
      { task_id: taskId },
      makeNoUiDeps(tasksRoot, brainRoot, {
        sendNotification: (title, body, sound) => notifications.push({ title, body, sound }),
      }),
    );

    assert.equal(res.status, "failed");
    assert.equal(res.failure_reason, "quota_exhausted");
    assert.equal(res.quota_exhausted, true);
    assert.equal(res.executed, false);
    assert.equal(res.response, null);
    assert.equal(res.response_step_index, null);
    assert.equal(res.baseline_step_count, 2);
    assert.equal(res.new_steps, 1);
    assert.ok(String(res.error || "").includes("RESOURCE_EXHAUSTED"));

    // Verify notification did NOT fire "任务完成" and meta.json matches
    assert.equal(notifications.length, 1);
    assert.ok(!notifications[0].title.includes("任务完成"), "failed task must not send 任务完成 notification");
    assert.ok(notifications[0].title.includes("任务失败"));
    const persisted = JSON.parse(await fs.readFile(path.join(tasksRoot, taskId, "meta.json"), "utf8"));
    assert.equal(persisted.status, "failed");
    assert.equal(persisted.quota_exhausted, true);
    assert.equal(persisted.failure_reason, "quota_exhausted");
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
  console.log("PASS: fixture 1 - quota exhausted immediately without tools -> failed");
}

// Fixture 2: Baseline lagged, old final summary leaks into relevant steps -> must NOT complete or return old summary
async function testFixture2StaleBaselineLag() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "mac-mcp-desktop-fix2-"));
  const tasksRoot = path.join(tmpDir, "desktop-tasks");
  const brainRoot = path.join(tmpDir, "brain");
  const cid = "bbbbbbbb-2222-4222-8222-222222222222";
  const taskId = "desk_20270101010100_fix002";

  try {
    const oldSummary = "Previous task summary: i18n patch completed.";
    const submittedAt = "2027-01-01T01:01:00.000Z";
    await writeFixtureTaskMeta(tasksRoot, taskId, {
      task_id: taskId,
      kind: "desktop",
      conversation_id: cid,
      workspace_dir: "/tmp/demo-app",
      baseline_conversation_id: cid,
      baseline_step_count: 1, // lagged! actual old conversation had 2 steps
      baseline_final_response_hash: hashResponseContent(oldSummary),
      baseline_response_count: 1,
      submitted_at: submittedAt,
      started_at: submittedAt,
      notify: false,
      notified: false,
      status: "running",
      quota_exhausted: false,
      failure_reason: null,
      finished_at: null,
    });

    await writeTranscriptLines(brainRoot, cid, [
      { step_index: 1, type: "PLANNER_RESPONSE", status: "DONE", tool_calls: [{ name: "edit_file" }], timestamp: "2027-01-01T00:55:00.000Z" },
      { step_index: 2, type: "PLANNER_RESPONSE", status: "DONE", content: oldSummary, timestamp: "2027-01-01T00:56:00.000Z" },
    ]);

    const res = await runGetDesktopTaskStatus({ task_id: taskId }, makeNoUiDeps(tasksRoot, brainRoot));
    assert.equal(res.status, "running");
    assert.equal(res.response_preview, undefined);
    assert.equal(res.response_step_index, null);
    assert.equal(res.executed, false);

    // Even without timestamps, identical content hash must reject stale response
    await writeTranscriptLines(brainRoot, cid, [
      { step_index: 1, type: "PLANNER_RESPONSE", status: "DONE", tool_calls: [{ name: "edit_file" }] },
      { step_index: 2, type: "PLANNER_RESPONSE", status: "DONE", content: oldSummary },
    ]);
    const resHashOnly = await runGetDesktopTaskStatus({ task_id: taskId }, makeNoUiDeps(tasksRoot, brainRoot));
    assert.equal(resHashOnly.status, "running");
    assert.equal(resHashOnly.response_preview, undefined);

    // Even with different content, step timestamp <= submitted_at must be rejected
    await writeTranscriptLines(brainRoot, cid, [
      { step_index: 1, type: "PLANNER_RESPONSE", status: "DONE", tool_calls: [{ name: "edit_file" }], timestamp: "2027-01-01T00:55:00.000Z" },
      { step_index: 2, type: "PLANNER_RESPONSE", status: "DONE", content: "Another pre-submit summary", timestamp: "2027-01-01T01:00:59.000Z" },
    ]);
    const resTimeOnly = await runGetDesktopTaskStatus({ task_id: taskId }, makeNoUiDeps(tasksRoot, brainRoot));
    assert.equal(resTimeOnly.status, "running");
    assert.equal(resTimeOnly.response_preview, undefined);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
  console.log("PASS: fixture 2 - stale baseline lag cannot falsely complete or return old summary");
}

// Fixture 3: Executed tools and produced normal final response, then quota exhausted -> completed + quota_exhausted warning
async function testFixture3CompletedThenQuotaExhausted() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "mac-mcp-desktop-fix3-"));
  const tasksRoot = path.join(tmpDir, "desktop-tasks");
  const brainRoot = path.join(tmpDir, "brain");
  const cid = "cccccccc-3333-4333-8333-333333333333";
  const taskId = "desk_20270101010200_fix003";

  try {
    const submittedAt = "2027-01-01T01:02:00.000Z";
    await writeFixtureTaskMeta(tasksRoot, taskId, {
      task_id: taskId,
      kind: "desktop",
      conversation_id: cid,
      workspace_dir: "/tmp/demo-app",
      baseline_conversation_id: cid,
      baseline_step_count: 0,
      baseline_final_response_hash: null,
      baseline_response_count: 0,
      submitted_at: submittedAt,
      started_at: submittedAt,
      notify: false,
      notified: false,
      status: "running",
      quota_exhausted: false,
      failure_reason: null,
      finished_at: null,
    });

    await writeTranscriptLines(brainRoot, cid, [
      { step_index: 1, type: "PLANNER_RESPONSE", status: "DONE", tool_calls: [{ name: "edit_file" }], timestamp: "2027-01-01T01:02:10.000Z" },
      {
        step_index: 2,
        type: "PLANNER_RESPONSE",
        status: "DONE",
        content: "Finished editing src/app.js and verified all unit tests pass.",
        timestamp: "2027-01-01T01:02:40.000Z",
      },
      {
        step_index: 3,
        type: "SYSTEM",
        status: "ERROR",
        error: "RESOURCE_EXHAUSTED: quota limit reached after completion",
        timestamp: "2027-01-01T01:02:41.000Z",
      },
    ]);

    const res = await runGetDesktopTaskStatus({ task_id: taskId }, makeNoUiDeps(tasksRoot, brainRoot));
    assert.equal(res.status, "completed");
    assert.equal(res.quota_exhausted, true);
    assert.equal(res.executed, true);
    assert.equal(res.failure_reason, null);
    assert.equal(res.response_step_index, 2);
    assert.equal(res.response, "Finished editing src/app.js and verified all unit tests pass.");
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
  console.log("PASS: fixture 3 - completed with tools then quota exhausted -> completed + quota warning");
}

// Fixture 4: Normal completion (coding task with tools + pure Q&A without tools)
async function testFixture4NormalCompletion() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "mac-mcp-desktop-fix4-"));
  const tasksRoot = path.join(tmpDir, "desktop-tasks");
  const brainRoot = path.join(tmpDir, "brain");
  const cid = "dddddddd-4444-4444-8444-444444444444";
  const taskId = "desk_20270101010300_fix004";
  const qaTaskId = "desk_20270101010400_fix004b";

  try {
    const submittedAt = "2027-01-01T01:03:00.000Z";
    await writeFixtureTaskMeta(tasksRoot, taskId, {
      task_id: taskId,
      kind: "desktop",
      conversation_id: cid,
      workspace_dir: "/tmp/demo-app",
      baseline_conversation_id: cid,
      baseline_step_count: 1,
      baseline_final_response_hash: hashResponseContent("Earlier reply"),
      baseline_response_count: 1,
      submitted_at: submittedAt,
      started_at: submittedAt,
      notify: false,
      notified: false,
      status: "running",
      quota_exhausted: false,
      failure_reason: null,
      finished_at: null,
    });

    await writeTranscriptLines(brainRoot, cid, [
      { step_index: 1, type: "PLANNER_RESPONSE", status: "DONE", content: "Earlier reply", timestamp: "2027-01-01T01:00:00.000Z" },
      { step_index: 2, type: "PLANNER_RESPONSE", status: "DONE", tool_calls: [{ name: "run_command" }], timestamp: "2027-01-01T01:03:10.000Z" },
      { step_index: 3, type: "PLANNER_RESPONSE", status: "DONE", content: "New final reply: 12/12 tests green.", timestamp: "2027-01-01T01:03:25.000Z" },
    ]);

    const res = await runGetDesktopTaskStatus({ task_id: taskId }, makeNoUiDeps(tasksRoot, brainRoot));
    assert.equal(res.status, "completed");
    assert.equal(res.quota_exhausted, false);
    assert.equal(res.executed, true);
    assert.equal(res.failure_reason, null);
    assert.equal(res.baseline_step_count, 1);
    assert.equal(res.new_steps, 2);
    assert.equal(res.response_step_index, 3);
    assert.equal(res.response, "New final reply: 12/12 tests green.");

    // Pure Q&A task (no tools, passes P0-2 checks, non-quota text) -> completed with executed: false
    const qaCid = "dddddddd-4444-4444-8444-444444444445";
    await writeFixtureTaskMeta(tasksRoot, qaTaskId, {
      task_id: qaTaskId,
      kind: "desktop",
      conversation_id: qaCid,
      workspace_dir: "/tmp/demo-app",
      baseline_conversation_id: qaCid,
      baseline_step_count: 0,
      baseline_final_response_hash: null,
      baseline_response_count: 0,
      submitted_at: "2027-01-01T01:04:00.000Z",
      started_at: "2027-01-01T01:04:00.000Z",
      notify: false,
      notified: false,
      status: "running",
      quota_exhausted: false,
      failure_reason: null,
      finished_at: null,
    });
    await writeTranscriptLines(brainRoot, qaCid, [
      { step_index: 1, type: "PLANNER_RESPONSE", status: "DONE", content: "HTTP 429 means Too Many Requests.", timestamp: "2027-01-01T01:04:05.000Z" },
    ]);
    // Wait: note "Too Many Requests" / "429" triggers quota detector, so use normal Q&A text:
    await writeTranscriptLines(brainRoot, qaCid, [
      { step_index: 1, type: "PLANNER_RESPONSE", status: "DONE", content: "Event delegation attaches one listener on the parent.", timestamp: "2027-01-01T01:04:05.000Z" },
    ]);
    const qaRes = await runGetDesktopTaskStatus({ task_id: qaTaskId }, makeNoUiDeps(tasksRoot, brainRoot));
    assert.equal(qaRes.status, "completed");
    assert.equal(qaRes.executed, false);
    assert.equal(qaRes.failure_reason, null);
    assert.equal(qaRes.response, "Event delegation attaches one listener on the parent.");
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
  console.log("PASS: fixture 4 - normal completion & pure Q&A with execution evidence");
}

// Fixture 5: Appending to a quota-exhausted conversation is rejected with clear error; new conversation unaffected
async function testFixture5RejectAppendToExhaustedConversation() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "mac-mcp-desktop-fix5-"));
  const tasksRoot = path.join(tmpDir, "desktop-tasks");
  const brainRoot = path.join(tmpDir, "brain");
  const exhaustedCid = "eeeeeeee-5555-4555-8555-555555555555";
  const freshCid = "ffffffff-6666-4666-8666-666666666666";

  try {
    await writeFixtureTaskMeta(tasksRoot, "desk_20270101005900_prev01", {
      task_id: "desk_20270101005900_prev01",
      kind: "desktop",
      conversation_id: exhaustedCid,
      workspace_dir: "/tmp/demo-app",
      status: "failed",
      quota_exhausted: true,
      failure_reason: "quota_exhausted",
      started_at: "2027-01-01T00:59:00.000Z",
      finished_at: "2027-01-01T00:59:10.000Z",
    });

    const insertedTexts = [];
    let submitted = false;
    const mockSession = {
      async evalJson(expr) {
        if (expr.includes("new-conversation-button")) return { clicked: false, alreadyHome: true };
        if (expr.includes("response_count") && expr.includes("ready: true")) {
          return { ready: true, tag: "DIV", pathname: "/", conversation_id: null, response_count: 0 };
        }
        if (expr.includes("selectNodeContents")) return { ok: true };
        if (expr.includes("send-button")) {
          submitted = true;
          return { ok: true, via: "send-button" };
        }
        if (expr.includes("activeRow")) return { cid: submitted ? freshCid : null };
        return null;
      },
      async send(method, params) {
        if (method === "Input.insertText") insertedTexts.push(params.text);
        return {};
      },
      close() {},
    };

    const deps = {
      tasksRoot,
      brainRoot,
      sleep: async () => {},
      baselinePollIntervalMs: 0,
      readDevToolsPort: () => 49455,
      listDesktopPages: async () => [
        {
          id: "p1",
          type: "page",
          title: "demo-app - Antigravity",
          url: "https://127.0.0.1:49459/",
          webSocketDebuggerUrl: "ws://mock",
        },
      ],
      connectCdp: async () => mockSession,
    };

    // Appending to exhausted conversation must throw clear error and not touch composer
    await assert.rejects(
      () =>
        runStartDesktopTask(
          { prompt: "Follow-up task", conversation_id: exhaustedCid, workspace_dir: "/tmp/demo-app", notify: false },
          deps,
        ),
      (err) => {
        assert.ok(err.message.includes("quota-exhausted"), `expected quota-exhausted in error, got: ${err.message}`);
        assert.ok(err.message.includes("new conversation"), `expected new conversation hint, got: ${err.message}`);
        return true;
      },
    );
    assert.equal(insertedTexts.length, 0);

    // Starting a new conversation must remain unaffected
    const freshRes = await runStartDesktopTask(
      { prompt: "Fresh task", new_conversation: true, workspace_dir: "/tmp/demo-app", notify: false },
      deps,
    );
    assert.equal(freshRes.status, "running");
    assert.equal(freshRes.conversation_id, freshCid);
    assert.equal(insertedTexts.length, 1);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
  console.log("PASS: fixture 5 - append to quota-exhausted conversation rejected, new conversation unaffected");
}

await testDiscoveryAndFiltering();
await testTranscriptAndLifecycle();
await testFixture1QuotaExhaustedImmediately();
await testFixture2StaleBaselineLag();
await testFixture3CompletedThenQuotaExhausted();
await testFixture4NormalCompletion();
await testFixture5RejectAppendToExhaustedConversation();
console.log("ALL DESKTOP TESTS PASSED!");
