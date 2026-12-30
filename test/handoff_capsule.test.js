// Stage 1 tests: Unified Handoff Entry + Structured Handoff Capsule
// Covers: freshness judgment, structured summary prompt (no 200-char limit),
// local record assembly, capsule creation/editing/carry/full-text send composition,
// HTTP /api/cooperation/sessions/handoff integration, and removal of auto long-session reminders.

import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";

import {
  assembleLocalHandoffStructured,
  buildStructuredSummarizePrompt,
  composeMessageWithHandoffCapsule,
  createHandoffCapsule,
  evaluateHandoffSummaryFreshness,
  formatHandoffCapsuleText,
  parseStructuredSummary,
  updateHandoffCapsuleContent,
} from "../src/cooperation/handoff_capsule.js";
import { getControlState } from "../src/control.js";
import { renderCooperationHtml } from "../src/cooperation/web_html.js";

// 1. Structured summarize prompt replaces legacy 200-char prompt
{
  const prompt = buildStructuredSummarizePrompt({
    title: "重构登录模块",
    session_key: "sess_auth",
    gemini_conv_id: "c_auth_123",
  });
  assert.ok(!prompt.includes("200 字") && !prompt.includes("200字"), "must not contain legacy 200-char limit");
  for (const field of ["目标", "已完成", "进行中", "关键文件与决策", "报错", "下一步"]) {
    assert.ok(prompt.includes(field), `structured summarize prompt must include ${field}`);
  }
  assert.ok(prompt.includes("conv_organize"), "prompt must instruct conv_organize persistence");
  assert.ok(prompt.includes("c_auth_123"), "prompt must pass gemini_conv_id when available");
}

// 2. Freshness judgment: missing / fresh / stale (new activity) / stale (age)
{
  const nowMs = Date.parse("2026-12-29T12:00:00.000Z");

  const miss = evaluateHandoffSummaryFreshness({ summary: "", nowMs });
  assert.equal(miss.freshness, "missing");

  const fresh = evaluateHandoffSummaryFreshness({
    summary: "- 目标：优化队列",
    summaryUpdatedAt: "2026-12-29T11:30:00.000Z",
    latestActivityAt: "2026-12-29T11:29:00.000Z",
    nowMs,
  });
  assert.equal(fresh.freshness, "fresh");
  assert.equal(fresh.has_newer_activity, false);

  const staleByActivity = evaluateHandoffSummaryFreshness({
    summary: "- 目标：优化队列",
    summaryUpdatedAt: "2026-12-29T11:00:00.000Z",
    latestActivityAt: "2026-12-29T11:10:00.000Z",
    nowMs,
  });
  assert.equal(staleByActivity.freshness, "stale");
  assert.equal(staleByActivity.reason, "new_activity_after_summary");
  assert.equal(staleByActivity.has_newer_activity, true);

  const staleByAge = evaluateHandoffSummaryFreshness({
    summary: "- 目标：优化队列",
    summaryUpdatedAt: "2026-12-29T03:00:00.000Z",
    latestActivityAt: "2026-12-29T02:50:00.000Z",
    nowMs,
  });
  assert.equal(staleByAge.freshness, "stale");
  assert.equal(staleByAge.reason, "summary_expired");
}

// 3. Structured parsing & local assembly (0 quota)
{
  const parsed = parseStructuredSummary([
    "- 目标：统一续接入口并支持胶囊编辑",
    "- 已完成：新建 handoff_capsule.js",
    "- 进行中：接入队列前端",
    "- 关键文件与决策：src/cooperation/handoff_capsule.js；不自动提醒",
    "- 报错：无",
    "- 下一步：补齐测试并验证发送附全文",
  ].join("\n"));
  assert.equal(parsed.goal, "统一续接入口并支持胶囊编辑");
  assert.equal(parsed.completed, "新建 handoff_capsule.js");
  assert.equal(parsed.in_progress, "接入队列前端");
  assert.ok(parsed.key_files_decisions.includes("handoff_capsule.js"));
  assert.equal(parsed.errors, "无");
  assert.equal(parsed.next_steps, "补齐测试并验证发送附全文");

  const assembled = assembleLocalHandoffStructured({
    existingSummary: "",
    notes: "用户指定只走手动触发",
    handoffSections: {
      goal: "实现统一续接胶囊",
      completed: "已完成调研",
      in_progress: "正在编码",
      next_steps: "跑核心测试",
    },
    recentPrompts: ["检查为什么报错 TypeError", "继续完善胶囊编辑"],
    git: {
      hasGit: true,
      workspaceName: "chouchoupaw",
      branch: "main",
      statusLines: ["M src/cooperation/web_client_send.js"],
      commits: ["abc1234 feat: baseline"],
    },
  });
  assert.equal(assembled.goal, "实现统一续接胶囊");
  assert.equal(assembled.completed, "已完成调研");
  assert.ok(assembled.in_progress.includes("正在编码"));
  assert.ok(assembled.key_files_decisions.includes("用户指定只走手动触发"));
  assert.ok(assembled.key_files_decisions.includes("main"));
  assert.ok(assembled.key_files_decisions.includes("web_client_send.js"));
  assert.ok(assembled.errors.includes("TypeError"));
  assert.equal(assembled.next_steps, "跑核心测试");
}

// 4. Capsule creation, editing, carrying, and FULL-TEXT send composition
{
  const cap = createHandoffCapsule({
    session_key: "sess_old",
    conv_id: "conv_1",
    title: "旧会话 A",
    source_type: "fresh_summary",
    status: "ready",
    freshness: "fresh",
    structured: {
      goal: "重构调度器",
      completed: "完成数据字段设计",
      in_progress: "写状态机",
      key_files_decisions: "src/cooperation/db.js",
      errors: "无",
      next_steps: "补单测",
    },
  });
  assert.equal(cap.source_badge, "本地新鲜总结");
  assert.equal(cap.source_quota_hint, "0 额度");
  assert.ok(cap.text.includes("[续接历史会话：旧会话 A]"));
  assert.ok(cap.text.includes("- 目标：重构调度器"));
  assert.ok(cap.text.includes("- 下一步：补单测"));

  // Edit structured field -> full text updates immediately
  const edited = updateHandoffCapsuleContent(cap, {
    structured: { next_steps: "先修边界条件再补单测", errors: "发现 1 个时区问题" },
  });
  assert.ok(edited.text.includes("- 下一步：先修边界条件再补单测"));
  assert.ok(edited.text.includes("- 报错：发现 1 个时区问题"));
  assert.equal(edited.structured.goal, "重构调度器", "untouched fields must be preserved");

  // Carry to new chat / another session and compose final message -> sends FULL text, not just label
  const composed = composeMessageWithHandoffCapsule("请直接按上述下一步开始执行", edited);
  assert.ok(composed.includes("[续接历史会话：旧会话 A]"), "full header must be present");
  assert.ok(composed.includes("- 目标：重构调度器"), "full structured goal must be attached on send");
  assert.ok(composed.includes("- 报错：发现 1 个时区问题"), "edited field must be attached on send");
  assert.ok(composed.includes("- 下一步：先修边界条件再补单测"), "edited next_steps must be attached on send");
  assert.ok(composed.endsWith("请直接按上述下一步开始执行"), "user input must be appended after capsule");
  assert.notEqual(composed.trim(), edited.label + "\n\n请直接按上述下一步开始执行", "must never send only label");

  // Failed/summarizing capsule does NOT pollute or drop user input
  const failedCap = updateHandoffCapsuleContent(edited, { status: "failed", error: "连接超时" });
  const composedWhenFailed = composeMessageWithHandoffCapsule("保留我的输入", failedCap);
  assert.equal(composedWhenFailed, "保留我的输入");
}

// 5. HTTP API integration: /api/cooperation/sessions/handoff with fresh / stale / missing summaries
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-handoff-stage1-"));
process.env.CHOUCHOUPAW_DB_PATH = path.join(tmpDir, "data.db");
process.env.MAC_MCP_CONTROL_STATE_PATH = path.join(tmpDir, "control-state.json");

const { organizeConversation, addPromptHistory } = await import("../src/cooperation/db.js");
const { handleCooperationRequest } = await import("../src/cooperation/web.js");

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

async function getJson(pathname) {
  const res = await fetch(`http://127.0.0.1:${port}${pathname}`);
  return { status: res.status, data: await res.json() };
}

try {
  // 5a. Fresh structured summary -> recommended_action = use_fresh, source_type = fresh_summary
  const freshConv = organizeConversation({
    title: "新鲜总结会话",
    session_key: "sess_fresh_1",
    gemini_conv_id: "c_fresh_1",
    summary: "- 目标：上线续接胶囊\n- 已完成：核心模块\n- 进行中：集成测试\n- 关键文件与决策：handoff_capsule.js\n- 报错：无\n- 下一步：验收",
  });
  assert.ok(freshConv.summary_updated_at, "organizeConversation must populate summary_updated_at");

  const rFresh = await getJson("/api/cooperation/sessions/handoff?session_key=sess_fresh_1");
  assert.equal(rFresh.status, 200);
  assert.equal(rFresh.data.freshness, "fresh");
  assert.equal(rFresh.data.recommended_action, "use_fresh");
  assert.equal(rFresh.data.source_type, "fresh_summary");
  assert.equal(rFresh.data.structured.goal, "上线续接胶囊");
  assert.ok(rFresh.data.text.includes("上线续接胶囊"));
  assert.ok(!rFresh.data.summarize_prompt.includes("200 字"));

  // 5b. Missing summary -> recommended_action = choose_source, provides local assembly fallback
  organizeConversation({
    title: "无总结会话",
    session_key: "sess_missing_1",
    notes: "备注：需要检查端口冲突",
  });
  addPromptHistory({
    session_key: "sess_missing_1",
    content: "排查一下 3848 端口为什么报错 EADDRINUSE",
  });
  const rMiss = await getJson("/api/cooperation/sessions/handoff?session_key=sess_missing_1");
  assert.equal(rMiss.status, 200);
  assert.equal(rMiss.data.freshness, "missing");
  assert.equal(rMiss.data.recommended_action, "choose_source");
  assert.equal(rMiss.data.source_type, "assembled_local");
  assert.ok(rMiss.data.assembled_text.includes("备注：需要检查端口冲突"));
  assert.ok(rMiss.data.assembled_text.includes("EADDRINUSE"));

  // 5c. Stale summary (summary saved earlier than latest activity) -> freshness = stale, choose_source
  const oldTs = new Date(Date.now() - 8 * 3600 * 1000).toISOString();
  organizeConversation({
    title: "过期总结会话",
    session_key: "sess_stale_1",
    summary: "- 目标：老目标",
    summary_updated_at: oldTs,
    updated_at: oldTs,
  });
  const rStale = await getJson("/api/cooperation/sessions/handoff?session_key=sess_stale_1");
  assert.equal(rStale.status, 200);
  assert.equal(rStale.data.freshness, "stale");
  assert.equal(rStale.data.recommended_action, "choose_source");
  assert.equal(rStale.data.freshness_reason, "summary_expired");

  // 6. Rendered UI contract & removal of auto long-session reminder
  const html = renderCooperationHtml("test-tok");
  assert.ok(!html.includes('id="btnQueueHandoff"'), "handoff button should not be shown in queue target bar");
  assert.ok(html.includes('id="handoffPickerDialog"'), "unified handoff picker dialog must exist");
  assert.ok(!html.includes('id="longSessionBanner"'), "auto long-session banner must be removed");
  assert.ok(!html.includes('id="chkLongSessionRemindEnabled"'), "auto long-session setting must be removed");
  assert.ok(!html.includes("不超过 200 字"), "legacy 200-char summarize prompt must be removed");
  // Full-text preview directly (no 6-field grid or toggle button), always show choice step even on fresh summary,
  // and bypassIdleGate wired through JS + Swift for manual live summarize
  const hudSrc = fs.readFileSync(path.join(process.cwd(), "src/cooperation/hud/hud.js"), "utf8");
  assert.ok(hudSrc.includes("data-hc-raw-text"), "handoff capsule must render editable full-text preview directly");
  assert.ok(!hudSrc.includes("handoff-fields-grid"), "6-field split grid must be removed");
  assert.ok(!hudSrc.includes("data-hc-toggle-raw"), "toggle-raw button must be removed");
  const sendSrc = fs.readFileSync(path.join(process.cwd(), "src/cooperation/web_client_send.js"), "utf8");
  assert.ok(sendSrc.includes("bypassIdleGate: true"), "manual live summarize must pass bypassIdleGate: true");
  assert.ok(!sendSrc.includes('if (data.freshness === "fresh") {'), "inspectAndAttachHandoffSource must not bypass user choice on fresh summary");
  const swiftBridge = fs.readFileSync(path.join(process.cwd(), "apps/chouchoupaw-menubar/bridge.swift"), "utf8");
  assert.ok(swiftBridge.includes('body["bypassIdleGate"]'), "Swift bridge must honor bypassIdleGate for manual handoff");

  // Validate inline script syntax compiles cleanly
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length >= 3);
  for (let i = 0; i < scripts.length; i += 1) {
    new vm.Script(scripts[i], { filename: `cooperation-inline-${i}.js` });
  }

  // Control state defaults auto reminder OFF
  const ctrl = getControlState(path.join(tmpDir, "control-state.json"));
  assert.equal(ctrl.longSessionRemindEnabled, false, "longSessionRemindEnabled must default to false");

  console.log("handoff_capsule.test.js: all Stage 1 assertions passed!");
} finally {
  server.close();
  try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* Windows: sqlite handle may still be closing; temp dir cleanup is best-effort */ }
}
