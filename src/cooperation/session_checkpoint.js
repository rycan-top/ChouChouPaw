/**
 * Server-side Lossless Session Checkpoint & Automatic Segmentation (P1 + P2):
 * - Builds structured checkpoints purely from local git state, audit.jsonl,
 *   queue/verify runs, and the exploration read ledger (0 model calls, 0 quota).
 * - Persists checkpoints to SQLite (gov_checkpoints) before any segment handoff;
 *   if checkpoint persistence fails, handoff aborts and segment counters are NOT reset.
 * - Pre-warms the new segment's read ledger with unchanged already-read files so
 *   the new session avoids re-bootstrapping or re-reading known files.
 * - Supports rollback to the previous session and emits segment audit entries
 *   for before/after return-size comparison.
 */

import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { appendAuditLog, getAuditLogPath } from "../audit.js";
import {
  getLatestCheckpointSnapshot,
  getReadLedgerSummary,
  getSegmentState,
  prewarmReadLedgerFromCheckpoint,
  saveCheckpointSnapshot,
  startNewSegmentAfterHandoff,
} from "../exploration_governance.js";
import { resolveGit } from "../platform.js";
import { clearRollingWindowForNewSegment } from "../response_guard.js";
import { getEffectiveWorkspaceDir } from "../tools/workspace.js";
import {
  getConversationById,
  getQueueRun,
  listConversations,
  listPromptHistory,
  listQueueItems,
} from "./db.js";
import {
  createHandoffCapsule,
  stripInjectedHandoffBlock,
} from "./handoff_capsule.js";

const execFileAsync = promisify(execFile);

async function runGitSafe(cwd, args, timeout = 3000) {
  if (!cwd || !fs.existsSync(cwd)) return "";
  try {
    const res = await execFileAsync(resolveGit(), ["-C", cwd, ...args], { timeout });
    return String(res?.stdout || "").trimEnd();
  } catch {
    return "";
  }
}

function readRecentAuditTestSummary(limitLines = 120) {
  try {
    const logPath = getAuditLogPath();
    if (!logPath || !fs.existsSync(logPath)) return null;
    const st = fs.statSync(logPath);
    if (!st.size) return null;
    const readBytes = Math.min(st.size, 128 * 1024);
    const fd = fs.openSync(logPath, "r");
    const buf = Buffer.allocUnsafe(readBytes);
    try {
      fs.readSync(fd, buf, 0, readBytes, st.size - readBytes);
    } finally {
      fs.closeSync(fd);
    }
    const text = buf.toString("utf8");
    const lines = (st.size > readBytes ? text.slice(text.indexOf("\n") + 1) : text)
      .split("\n")
      .filter((l) => l.trim().startsWith("{"))
      .slice(-limitLines);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      let rec;
      try { rec = JSON.parse(lines[i]); } catch { continue; }
      const tool = String(rec.tool || "");
      const summary = String(rec.args_summary || rec.summary || "");
      const isTestTool = tool === "run_shell" || tool === "verify_gate";
      if (!isTestTool) continue;
      if (tool === "verify_gate" || /(?:npm\s+(?:run\s+)?test|node\s+--test|pytest|vitest|jest|cargo\s+test|go\s+test|typecheck)/i.test(summary)) {
        return {
          source: tool,
          passed: rec.ok !== false && rec.outcome !== "error",
          command: summary.slice(0, 140),
          summary: String(rec.error_summary || rec.error || (rec.ok !== false ? "通过" : "失败")).slice(0, 220),
          at: rec.timestamp || "",
        };
      }
    }
  } catch {
    // non-fatal
  }
  return null;
}

function formatIntervalsCompact(intervals) {
  if (!Array.isArray(intervals) || !intervals.length) return "";
  return intervals
    .slice(0, 4)
    .map((iv) => (Array.isArray(iv) && iv.length >= 2 ? `L${iv[0]}-${iv[1]}` : ""))
    .filter(Boolean)
    .join(",");
}

function resolveWorkspaceDir(explicitDir = "") {
  if (explicitDir && fs.existsSync(explicitDir)) return path.resolve(explicitDir);
  try {
    const active = getEffectiveWorkspaceDir();
    if (active && fs.existsSync(active)) return path.resolve(active);
  } catch {}
  return "";
}

/**
 * Build a zero-quota structured checkpoint from git, audit, queue/verify state, and read ledger.
 */
export async function buildServerSessionCheckpoint({
  sessionKey = "",
  convId = "",
  geminiConvId = "",
  title = "",
  workspaceDir = "",
  nowMs = Date.now(),
} = {}) {
  const seg = getSegmentState(nowMs);
  const wsDir = resolveWorkspaceDir(workspaceDir);

  let conv = null;
  if (convId) {
    try { conv = getConversationById(convId); } catch {}
  }
  if (!conv && (sessionKey || title)) {
    try {
      const all = listConversations({ limit: 300 });
      conv = all.find((c) =>
        (sessionKey && c.session_key === sessionKey) ||
        (geminiConvId && c.gemini_conv_id === geminiConvId) ||
        (title && c.title === title),
      ) || null;
    } catch {}
  }

  const effSessionKey = String(conv?.session_key || sessionKey || "").trim();
  const effTitle = String(conv?.title || title || effSessionKey || "当前会话").trim();

  // 1. Goal & queue steps (from queue items + prompt history)
  const queueRows = (() => {
    try {
      const all = listQueueItems("");
      return all.filter((q) => {
        if (effSessionKey && effSessionKey !== "sess_default" && q.session_key === effSessionKey) return true;
        if (geminiConvId && q.gemini_conv_id === geminiConvId) return true;
        if (effTitle && q.session_title === effTitle) return true;
        return false;
      });
    } catch {
      return [];
    }
  })();

  const promptRows = (() => {
    try {
      if (!effSessionKey || effSessionKey === "sess_default") return [];
      return listPromptHistory({ session_key: effSessionKey, limit: 12 }) || [];
    } catch {
      return [];
    }
  })();

  const cleanLine = (raw, max = 220) => {
    const s = stripInjectedHandoffBlock(String(raw || "")).replace(/\s+/g, " ").trim();
    return s.length > max ? `${s.slice(0, max)}…` : s;
  };

  const latestQueueGoal = queueRows.length ? cleanLine(queueRows[0].content, 240) : "";
  const latestPromptGoal = promptRows.length ? cleanLine(promptRows[0].content, 240) : "";
  const goal = latestQueueGoal || latestPromptGoal || cleanLine(conv?.summary || "", 240) || effTitle;

  const completedQueueSteps = queueRows
    .filter((q) => q.status === "completed" || q.status === "done")
    .slice(0, 5)
    .map((q) => cleanLine(q.content, 120))
    .filter(Boolean);

  // 2. Git state: branch, changed files, diff --stat, recent commits
  const [branch, statusRaw, diffStatRaw, commitsRaw] = await Promise.all([
    runGitSafe(wsDir, ["rev-parse", "--abbrev-ref", "HEAD"]),
    runGitSafe(wsDir, ["status", "--short"]),
    runGitSafe(wsDir, ["diff", "--stat"]),
    runGitSafe(wsDir, ["log", "-n", "3", "--oneline"]),
  ]);

  const statusLines = statusRaw
    ? statusRaw.split("\n").map((l) => l.trimEnd()).filter(Boolean).slice(0, 20)
    : [];
  const changedFiles = statusLines
    .map((l) => l.slice(3).trim().replace(/^"|"$/g, ""))
    .filter(Boolean);
  const diffStat = diffStatRaw
    ? diffStatRaw.split("\n").slice(-12).join("\n").trim()
    : "";
  const recentCommits = commitsRaw
    ? commitsRaw.split("\n").map((l) => l.trim()).filter(Boolean)
    : [];

  // 3. Most recent test / Verify Gate result
  let lastTest = null;
  if (effSessionKey) {
    try {
      const run = getQueueRun(effSessionKey);
      if (run && (run.gate_status || run.last_output)) {
        lastTest = {
          source: "verify_gate",
          passed: run.gate_status === "passed",
          status: String(run.gate_status || ""),
          summary: String(run.last_output || "").split("\n").slice(-4).join(" | ").slice(0, 220),
          at: run.updated_at || "",
        };
      }
    } catch {}
  }
  if (!lastTest) {
    lastTest = readRecentAuditTestSummary();
  }

  // 4. Next steps (pending queue item or conv notes)
  const pendingQueue = queueRows.find((q) => q.status === "pending" || q.status === "queued");
  const nextSteps = pendingQueue
    ? cleanLine(pendingQueue.content, 200)
    : (String(conv?.notes || "").trim().slice(0, 200) || "基于上述检查点直接继续当前任务，无需重复探索已读文件。");

  // 5. Already-read files from governance ledger (used both in capsule & for new-segment pre-warming)
  const readFilesRaw = getReadLedgerSummary({ limit: 30, nowMs });
  const readFilesSummary = readFilesRaw.slice(0, 20).map((f) => {
    const rel = wsDir && f.full_path.startsWith(wsDir + path.sep)
      ? path.relative(wsDir, f.full_path)
      : path.basename(f.full_path);
    const iv = formatIntervalsCompact(f.intervals);
    return iv ? `${rel} (${iv})` : rel;
  });

  const completedList = [
    ...completedQueueSteps,
    ...recentCommits.slice(0, 2).map((c) => `最近提交：${c}`),
  ].filter(Boolean);

  return {
    segment_id: seg.segment_id,
    created_at: new Date(nowMs).toISOString(),
    session_key: effSessionKey,
    conv_id: String(conv?.id || convId || ""),
    gemini_conv_id: String(conv?.gemini_conv_id || geminiConvId || ""),
    title: effTitle,
    workspace_dir: wsDir,
    branch: branch || "",
    goal,
    completed: completedList,
    changed_files: changedFiles,
    diff_stat: diffStat,
    uncommitted_status: statusLines,
    last_test: lastTest,
    next_steps: nextSteps,
    read_files_summary: readFilesSummary,
    read_files_raw: readFilesRaw,
  };
}

/**
 * Format a server checkpoint into a canonical handoff capsule (0 quota, no model summary).
 */
export function buildCheckpointCapsule(checkpoint) {
  const cp = checkpoint || {};
  const keyParts = [];
  if (cp.workspace_dir) {
    keyParts.push(`工作区：${path.basename(cp.workspace_dir)}${cp.branch ? ` (${cp.branch})` : ""}`);
  }
  if (Array.isArray(cp.changed_files) && cp.changed_files.length) {
    keyParts.push(`改动文件：${cp.changed_files.slice(0, 12).join("、")}`);
  }
  if (cp.diff_stat) {
    keyParts.push(`Diff 统计：${cp.diff_stat.replace(/\n/g, " ; ").slice(0, 320)}`);
  }
  if (Array.isArray(cp.read_files_summary) && cp.read_files_summary.length) {
    keyParts.push(`已读文件范围（已预热台账，无需重读）：${cp.read_files_summary.slice(0, 12).join("、")}`);
  }

  const errText = cp.last_test
    ? (cp.last_test.passed
      ? `最近验证通过（${cp.last_test.source || "test"}）`
      : `最近验证未通过（${cp.last_test.source || "test"}）：${cp.last_test.summary || "请查看日志"}`)
    : "无";

  const structured = {
    goal: cp.goal || "",
    completed: Array.isArray(cp.completed) && cp.completed.length ? cp.completed.join("\n") : "已保存服务端结构化检查点",
    in_progress: Array.isArray(cp.uncommitted_status) && cp.uncommitted_status.length
      ? `未提交改动 ${cp.uncommitted_status.length} 项`
      : "当前工作区无未提交改动",
    key_files_decisions: keyParts.join("\n"),
    errors: errText,
    next_steps: cp.next_steps || "",
  };

  return createHandoffCapsule({
    session_key: cp.session_key || "",
    conv_id: cp.conv_id || "",
    gemini_conv_id: cp.gemini_conv_id || "",
    title: cp.title || "当前会话",
    source_type: "checkpoint",
    status: "ready",
    freshness: "fresh",
    freshness_reason: "server_checkpoint",
    freshness_label: "服务端结构化检查点（0 额度，无损续接）",
    structured,
    created_at: cp.created_at || new Date().toISOString(),
  });
}

/**
 * Persist a checkpoint snapshot safely (incremental update on edit/test/boundary).
 */
export async function refreshAndSaveSessionCheckpoint(opts = {}) {
  const nowMs = opts.nowMs || Date.now();
  const cp = await buildServerSessionCheckpoint({ ...opts, nowMs });
  saveCheckpointSnapshot(cp, nowMs);
  return cp;
}

/**
 * Execute lossless boundary segment handoff:
 * 1. Build & persist checkpoint FIRST (if save fails, abort without resetting counters).
 * 2. Build continuation capsule.
 * 3. Advance segment_id, reset cumulative counters, save rollback pointer.
 * 4. Pre-warm read ledger from checkpoint so the new session doesn't re-explore.
 * 5. Write segment_handoff audit record.
 */
export async function executeSegmentHandoff({
  sessionKey = "",
  convId = "",
  geminiConvId = "",
  title = "",
  workspaceDir = "",
  reason = "boundary_handoff",
  nowMs = Date.now(),
  saveCheckpointFn = saveCheckpointSnapshot,
} = {}) {
  let checkpoint;
  try {
    checkpoint = await buildServerSessionCheckpoint({
      sessionKey,
      convId,
      geminiConvId,
      title,
      workspaceDir,
      nowMs,
    });
    // Must persist checkpoint BEFORE advancing segment or clearing counters
    saveCheckpointFn(checkpoint, nowMs);
  } catch (err) {
    return {
      ok: false,
      error: "checkpoint_save_failed",
      detail: err?.message || String(err),
      segment_reset: false,
    };
  }

  const capsule = buildCheckpointCapsule(checkpoint);
  const checkpointChars = String(capsule?.text || "").length;
  const previousSession = {
    session_key: checkpoint.session_key || "",
    conv_id: checkpoint.conv_id || "",
    gemini_conv_id: checkpoint.gemini_conv_id || "",
    title: checkpoint.title || "旧会话",
    segment_id: checkpoint.segment_id,
    saved_at: new Date(nowMs).toISOString(),
  };

  // Pre-warm read ledger with valid unchanged files from checkpoint
  const prewarmCount = prewarmReadLedgerFromCheckpoint(checkpoint.read_files_raw || [], { nowMs });

  // Advance segment & clear rolling buffer (WITHOUT wiping the pre-warmed ledger)
  const { prev, next } = startNewSegmentAfterHandoff({
    nowMs,
    reason,
    previousSession,
    checkpointChars,
    prewarmFilesCount: prewarmCount,
  });
  clearRollingWindowForNewSegment(nowMs);

  // Record audit trail for segment handoff & effectiveness comparison
  try {
    appendAuditLog({
      tool: "segment_handoff",
      kind: "segment_handoff",
      ok: true,
      outcome: "ok",
      segment_id: next.segment_id,
      prev_segment_id: prev.segment_id,
      reason: String(reason || "boundary_handoff"),
      prev_segment_chars: prev.segment_chars,
      prev_segment_calls: prev.segment_calls,
      checkpoint_chars: checkpointChars,
      prewarm_files_count: prewarmCount,
      args_summary: `segment ${prev.segment_id} (${prev.segment_chars} chars) -> ${next.segment_id} (${reason})`,
    });
  } catch {
    // non-fatal
  }

  return {
    ok: true,
    segment_reset: true,
    segment_id: next.segment_id,
    prev_segment_id: prev.segment_id,
    prev_segment_chars: prev.segment_chars,
    checkpoint_chars: checkpointChars,
    prewarm_files_count: prewarmCount,
    previous_session: previousSession,
    checkpoint,
    capsule,
  };
}

export function getSegmentReport(nowMs = Date.now()) {
  const seg = getSegmentState(nowMs);
  const latestCheckpoint = getLatestCheckpointSnapshot(seg.prev_segment_id || seg.segment_id);
  return {
    ok: true,
    current_segment: {
      segment_id: seg.segment_id,
      segment_chars: seg.segment_chars,
      segment_calls: seg.segment_calls,
      step_chars: seg.step_chars,
      next_remind_at_chars: seg.next_remind_at_chars,
      first_turn_after_handoff_chars: seg.first_turn_after_handoff_chars,
      first_turn_after_handoff_calls: seg.first_turn_after_handoff_calls,
      previous_session: seg.previous_session || null,
    },
    history: seg.history || [],
    has_checkpoint: Boolean(latestCheckpoint),
  };
}
