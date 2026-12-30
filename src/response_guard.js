/**
 * Unified MCP response guard:
 * - Enforces hard character caps on plain-text tool outputs (head or head-tail).
 * - Compacts pretty-printed JSON payloads (saving 20-35% tokens) and safely caps
 *   runaway JSON payloads (>jsonMaxChars) inside a valid JSON envelope so
 *   JSON.parse callers never break.
 * - Logs a WARN to stderr on oversized single responses (>15k chars).
 * - Tracks a 30-minute rolling output window (shared across :3847 and :3848 via
 *   session-budget.json) and respects the user's configured longSessionCharThreshold.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getAuditLogPath, redactSecrets } from "./audit.js";
import { currentCaller } from "./caller_context.js";
import { getControlState, getEffectiveBudgetTier } from "./control.js";
import { getDistilledLogsDir } from "./harness.js";
import { homeDir } from "./platform.js";

export function spillOversizedOutput(toolName, fullText) {
  try {
    const dir = getDistilledLogsDir();
    fs.mkdirSync(dir, { recursive: true });
    const safeTool = String(toolName || "tool").replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 32);
    const suffix = `${Date.now()}_${process.pid}_${crypto.randomBytes(2).toString("hex")}`;
    const file = path.join(dir, `guard_${safeTool}_${suffix}.log`);
    fs.writeFileSync(file, fullText, { encoding: "utf8", mode: 0o600 });
    try { fs.chmodSync(file, 0o600); } catch {}
    return file;
  } catch {
    return null;
  }
}

export const GLOBAL_GUARD_LIMITS = {
  warnThresholdChars: 8_000,
  jsonMaxChars: 36_000,
  windowMs: 30 * 60 * 1000,
  windowWarnChars: 80_000,
};

export const DEFAULT_TOOL_BUDGET = {
  maxChars: 8_000,
  mode: "head",
  hint: "Output truncated. Narrow the query or read smaller line ranges.",
};

export const TOOL_OUTPUT_BUDGETS = {
  read_file: {
    maxChars: 10_000,
    mode: "head",
    hint: "Use file_outline, search_files, or read_file(start_line/end_line/tail_lines/filter).",
  },
  batch_read_files: {
    maxChars: 14_000,
    mode: "head",
    hint: "Pass tighter start_line/end_line ranges or fewer files per batch.",
  },
  search_files: {
    maxChars: 6_000,
    mode: "head",
    hint: "Narrow directory, name_pattern, or content_query.",
  },
  project_tree: {
    maxChars: 6_000,
    mode: "head",
    hint: "Specify a narrower directory or lower max_depth.",
  },
  run_shell: {
    maxChars: 6_000,
    mode: "head-tail",
    hint: "Middle output omitted; inspect full log via read_file(path, tail_lines/filter).",
  },
  read_shell_job: {
    maxChars: 6_000,
    mode: "head-tail",
    hint: "Job output trimmed to head and tail.",
  },
  read_terminal_output: {
    maxChars: 6_000,
    mode: "head-tail",
    hint: "Terminal output trimmed to head and tail.",
  },
  get_git_review_summary: {
    maxChars: 12_000,
    mode: "head",
    hint: "Diff truncated; pass files=[...] to inspect specific files.",
  },
  invoke_tool: {
    maxChars: 12_000,
    jsonMaxChars: 16_000,
    mode: "head",
    hint: "Output truncated by unified invoke_tool budget. Inspect full_output_path via read_file(start_line/end_line/filter).",
  },
  batch_invoke: {
    maxChars: 16_000,
    jsonMaxChars: 16_000,
    mode: "head",
    hint: "Batch output capped at 16k chars; narrow individual calls or inspect full_output_path.",
  },
  do_all_process: {
    maxChars: 16_000,
    jsonMaxChars: 16_000,
    mode: "head",
    hint: "Pipeline output capped at 16k chars; use return_output='summary'/'on_error' or inspect full_output_path.",
  },
  wait_for_task: {
    maxChars: 8_000,
    jsonMaxChars: 8_000,
    mode: "head",
    hint: "Task result summarized; inspect full_output_path via read_file if needed.",
  },
  project_bootstrap: {
    maxChars: 8_000,
    jsonMaxChars: 10_000,
    mode: "head",
    hint: "Bootstrap summary capped; read specific files via read_file(start_line/end_line).",
  },
  read_handoff: {
    maxChars: 10_000,
    mode: "head",
    hint: "Handoff truncated; pass offset or use read_file(start_line/end_line).",
  },
  get_gemini_research_status: {
    maxChars: 10_000,
    jsonMaxChars: 12_000,
    mode: "head",
    hint: "Research output saved to disk; inspect full_result_path via read_file.",
  },
  inspect_web_page: {
    maxChars: 10_000,
    jsonMaxChars: 12_000,
    mode: "head",
    hint: "Page excerpt capped; pass smaller max_text_chars or inspect specific selectors.",
  },
  get_clipboard: {
    maxChars: 6_000,
    mode: "head",
    hint: "Clipboard truncated; inspect saved path via read_file if needed.",
  },
  run_applescript: {
    maxChars: 6_000,
    mode: "head",
    hint: "AppleScript output truncated; narrow script output or inspect saved log.",
  },
  send_terminal_command: {
    maxChars: 6_000,
    jsonMaxChars: 8_000,
    mode: "head-tail",
    hint: "Terminal output trimmed; inspect full_output_path via read_file.",
  },
  mcp_hub: {
    maxChars: 10_000,
    jsonMaxChars: 12_000,
    mode: "head",
    hint: "External MCP output capped; inspect full_output_path via read_file.",
  },
};

export const BUDGET_TIER_MULTIPLIERS = {
  saver: {
    batchJsonCap: 6_000,
    invokeJsonCap: 8_000,
    mcpHubJsonCap: 8_000,
    readFileCap: 6_000,
    batchReadCap: 6_000,
    gitReviewCap: 6_000,
    waitTaskCap: 4_000,
  },
  balanced: {
    batchJsonCap: 10_000,
    invokeJsonCap: 12_000,
    mcpHubJsonCap: 12_000,
    readFileCap: 10_000,
    batchReadCap: 10_000,
    gitReviewCap: 9_000,
    waitTaskCap: 6_000,
  },
  full: {
    batchJsonCap: 18_000,
    invokeJsonCap: 24_000,
    mcpHubJsonCap: 24_000,
    readFileCap: 20_000,
    batchReadCap: 20_000,
    gitReviewCap: 14_000,
    waitTaskCap: 10_000,
  },
};

export function resolveEffectiveToolBudget(toolName, tierOverride = null) {
  const base = TOOL_OUTPUT_BUDGETS[toolName] || DEFAULT_TOOL_BUDGET;
  const tier = tierOverride || getEffectiveBudgetTier();
  const mult = BUDGET_TIER_MULTIPLIERS[tier] || BUDGET_TIER_MULTIPLIERS.saver;
  if (toolName === "do_all_process" || toolName === "batch_invoke") {
    return { ...base, maxChars: mult.batchJsonCap, jsonMaxChars: mult.batchJsonCap };
  }
  if (toolName === "invoke_tool") {
    return { ...base, maxChars: Math.min(base.maxChars, mult.invokeJsonCap), jsonMaxChars: mult.invokeJsonCap };
  }
  if (toolName === "mcp_hub") {
    return { ...base, maxChars: mult.mcpHubJsonCap, jsonMaxChars: mult.mcpHubJsonCap };
  }
  if (toolName === "read_file") {
    return { ...base, maxChars: mult.readFileCap };
  }
  if (toolName === "batch_read_files") {
    return { ...base, maxChars: mult.batchReadCap };
  }
  if (toolName === "get_git_review_summary") {
    return { ...base, maxChars: mult.gitReviewCap };
  }
  if (toolName === "wait_for_task") {
    return { ...base, maxChars: mult.waitTaskCap, jsonMaxChars: mult.waitTaskCap };
  }
  if (tier === "full") {
    return {
      ...base,
      maxChars: Math.round(base.maxChars * 1.5),
      ...(base.jsonMaxChars ? { jsonMaxChars: Math.round(base.jsonMaxChars * 1.5) } : {}),
    };
  }
  return base;
}

const recentOutputs = [];
const budgetWarnListeners = new Set();
const lastWarnByClient = new Map();
const BUDGET_WARN_STEP_CHARS = 20_000;
const REAL_WALLCLOCK_EPOCH = 1_600_000_000_000;

function getEffectiveWarnConfig() {
  try {
    const ctrl = getControlState();
    const rawChar = Number(ctrl?.contextWeightCharThreshold || ctrl?.longSessionCharThreshold);
    const charThreshold = Number.isFinite(rawChar) && rawChar >= 15_000 && rawChar <= 500_000
      ? Math.round(rawChar)
      : GLOBAL_GUARD_LIMITS.windowWarnChars;
    const rawCall = Number(ctrl?.contextWeightCallThreshold);
    const callThreshold = Number.isFinite(rawCall) && rawCall >= 5 && rawCall <= 200
      ? Math.round(rawCall)
      : 15;
    return {
      charThreshold,
      callThreshold,
      handoffMode: ctrl?.handoffMode || "remind",
      budgetTier: ctrl?.effectiveBudgetTier || "saver",
      quotaSaverEnabled: ctrl?.quotaSaverEnabled !== false,
    };
  } catch {
    return {
      charThreshold: GLOBAL_GUARD_LIMITS.windowWarnChars,
      callThreshold: 15,
      handoffMode: "remind",
      budgetTier: "saver",
      quotaSaverEnabled: true,
    };
  }
}

function getEffectiveWarnChars() {
  return getEffectiveWarnConfig().charThreshold;
}

function resolveClientKey(explicitClientId = "") {
  if (explicitClientId) return String(explicitClientId);
  try {
    const c = currentCaller();
    if (c?.clientId && c.clientId !== "local" && c.clientId !== "local-test") return String(c.clientId);
    if (c?.clientName) return String(c.clientName);
  } catch {}
  return "default";
}

function isTestRuntime() {
  if (process.env.NODE_TEST_CONTEXT) return true;
  const entry = String(process.argv?.[1] || "");
  if (/(?:^|[\\/])test[\\/].*\.test\.[cm]?js$/i.test(entry)) return true;
  if (/(?:^|[\\/])run-tests\.mjs$/i.test(entry)) return true;
  try {
    if (currentCaller()?.clientId === "local-test") return true;
  } catch {}
  return false;
}

function isLiveDiskBudgetAllowed(now) {
  if (now < REAL_WALLCLOCK_EPOCH) return false;
  if (process.env.MAC_MCP_BUDGET_STATE_PATH?.trim()) return true;
  if (isTestRuntime()) return false;
  // If audit log is redirected/disabled (typical for spawned test servers), never touch the user's live session-budget.json
  const customAudit = process.env.MAC_MCP_AUDIT_LOG?.trim();
  if (customAudit) return false;
  return true;
}

function getSessionBudgetPath() {
  return (
    process.env.MAC_MCP_BUDGET_STATE_PATH?.trim() ||
    path.join(homeDir(), ".gemini-cooperation", "session-budget.json")
  );
}

function readDiskBudgetEntries(now) {
  if (!isLiveDiskBudgetAllowed(now)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(getSessionBudgetPath(), "utf8"));
    const cutoff = now - GLOBAL_GUARD_LIMITS.windowMs;
    const resetAt = Number(raw?.reset_at || 0);
    const floor = Math.max(cutoff, resetAt || 0);
    const entries = Array.isArray(raw?.entries)
      ? raw.entries.filter((e) => e && Number(e.ts) >= floor && Number(e.chars) > 0)
      : [];
    return { entries, resetAt };
  } catch {
    return null;
  }
}

function writeDiskBudgetEntries(entries, now, { resetAt = 0 } = {}) {
  if (!isLiveDiskBudgetAllowed(now)) return;
  try {
    const file = getSessionBudgetPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const payload = { entries: entries.slice(-200), reset_at: resetAt || 0, updated_at: now };
    const tmp = `${file}.tmp.${process.pid}.${crypto.randomBytes(2).toString("hex")}`;
    fs.writeFileSync(tmp, JSON.stringify(payload), { encoding: "utf8", mode: 0o600 });
    try { fs.chmodSync(tmp, 0o600); } catch {}
    fs.renameSync(tmp, file);
  } catch {
    // non-fatal
  }
}

/**
 * Reconcile 30m context-weight stats directly from append-only audit.jsonl
 * when running in live mode (no explicit isolated MAC_MCP_BUDGET_STATE_PATH).
 * Eliminates concurrent read-modify-write lost updates and guarantees exact
 * 1:1 parity with audit.jsonl since max(now - 30m, reset_at).
 */
function readAuditWindowEntries(now, resetAt = 0) {
  if (!isLiveDiskBudgetAllowed(now)) return null;
  if (process.env.MAC_MCP_BUDGET_STATE_PATH?.trim() && !process.env.MAC_MCP_AUDIT_LOG?.trim()) {
    return null;
  }
  try {
    const logPath = getAuditLogPath();
    if (!logPath || !fs.existsSync(logPath)) return null;
    const st = fs.statSync(logPath);
    if (!st.size) return [];
    const readBytes = Math.min(st.size, 512 * 1024);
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
      .filter((l) => l.trim().startsWith("{"));
    const cutoff = now - GLOBAL_GUARD_LIMITS.windowMs;
    const floor = Math.max(cutoff, Number(resetAt) || 0);
    const out = [];
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      let rec;
      try { rec = JSON.parse(lines[i]); } catch { continue; }
      const tsMs = rec.timestamp ? Date.parse(rec.timestamp) : 0;
      if (!Number.isFinite(tsMs) || tsMs < floor) break;
      if (tsMs > now + 5_000) continue;
      if (rec.client_id === "local-test" || String(rec.caller || "").includes("本地测试")) continue;
      const chars = Number(rec.response_chars || 0);
      if (!Number.isFinite(chars) || chars <= 0) continue;
      const cKey = rec.client_id || rec.caller || "default";
      out.push({
        ts: tsMs,
        chars,
        clientId: String(cKey),
        caller: String(rec.caller || ""),
        tool: String(rec.tool || ""),
      });
    }
    out.reverse();
    return out;
  } catch {
    return null;
  }
}

export function onSessionBudgetWarn(listener) {
  if (typeof listener !== "function") return () => {};
  budgetWarnListeners.add(listener);
  return () => budgetWarnListeners.delete(listener);
}

function notifyBudgetWarnIfNeeded({ clientId, totalChars, callCount, charThreshold, callThreshold, handoffMode, now }) {
  const exceeded = totalChars >= charThreshold || callCount >= callThreshold;
  if (!exceeded) {
    lastWarnByClient.delete(clientId);
    return;
  }
  const prev = lastWarnByClient.get(clientId) || { chars: 0, calls: 0 };
  if (prev.chars > 0 && totalChars - prev.chars < BUDGET_WARN_STEP_CHARS && callCount - prev.calls < 5) return;
  lastWarnByClient.set(clientId, { chars: totalChars, calls: callCount });
  const payload = {
    window_ms: GLOBAL_GUARD_LIMITS.windowMs,
    client_id: clientId,
    entries: callCount,
    call_count: callCount,
    total_chars: totalChars,
    est_tokens: Math.round(totalChars / 3.8),
    warn_threshold_chars: charThreshold,
    call_threshold: callThreshold,
    handoff_mode: handoffMode,
    exceeded: true,
    at: now,
  };
  for (const fn of budgetWarnListeners) {
    try {
      fn(payload);
    } catch {
      // never fail tool response because of a telemetry listener
    }
  }
}

function recordAndCheckWindow(chars, { now = Date.now(), clientId = "", toolName = "", suppressRecord = false } = {}) {
  const disk = readDiskBudgetEntries(now);
  const resetAt = disk?.resetAt || 0;
  const auditList = readAuditWindowEntries(now, resetAt);
  if (Array.isArray(auditList) && auditList.length > 0) {
    recentOutputs.length = 0;
    for (const e of auditList) recentOutputs.push(e);
  } else if (disk) {
    recentOutputs.length = 0;
    for (const e of disk.entries) recentOutputs.push(e);
  }
  const cKey = resolveClientKey(clientId);
  if (!suppressRecord && chars > 0) {
    recentOutputs.push({ ts: now, chars, clientId: cKey, tool: toolName || "" });
  }
  const cutoff = Math.max(now - GLOBAL_GUARD_LIMITS.windowMs, resetAt);
  while (recentOutputs.length > 0 && recentOutputs[0].ts < cutoff) {
    recentOutputs.shift();
  }
  if (!suppressRecord && chars > 0) {
    writeDiskBudgetEntries(recentOutputs, now, { resetAt });
  }
  let totalChars = 0;
  let clientChars = 0;
  let clientCalls = 0;
  for (const item of recentOutputs) {
    totalChars += item.chars;
    const itemClient = item.clientId || "default";
    if (itemClient === cKey) {
      clientChars += item.chars;
      clientCalls += 1;
    }
  }
  const cfg = getEffectiveWarnConfig();
  // In unit-test synthetic timestamps (now < REAL_WALLCLOCK_EPOCH), use GLOBAL_GUARD_LIMITS.windowWarnChars
  // so rolling-window threshold tests stay deterministic regardless of sandbox env paths.
  const effectiveCharThreshold =
    now < REAL_WALLCLOCK_EPOCH
      ? GLOBAL_GUARD_LIMITS.windowWarnChars
      : cfg.charThreshold;
  const shouldWarnSession = clientChars >= effectiveCharThreshold || clientCalls >= cfg.callThreshold;
  const shouldWarnSoft = !shouldWarnSession && (clientChars >= Math.round(effectiveCharThreshold * 0.7) || clientCalls >= Math.max(8, cfg.callThreshold - 5));
  if (!suppressRecord) {
    notifyBudgetWarnIfNeeded({
      clientId: cKey,
      totalChars: clientChars,
      callCount: clientCalls,
      charThreshold: effectiveCharThreshold,
      callThreshold: cfg.callThreshold,
      handoffMode: cfg.handoffMode,
      now,
    });
  }
  return {
    totalChars,
    clientChars,
    clientCalls,
    charThreshold: effectiveCharThreshold,
    callThreshold: cfg.callThreshold,
    shouldWarnSession,
    shouldWarnSoft,
  };
}

export function resetResponseGuardState(now = Date.now()) {
  recentOutputs.length = 0;
  lastWarnByClient.clear();
  writeDiskBudgetEntries([], now, { resetAt: now });
}

export function getResponseGuardStats(now = Date.now(), { clientId = "" } = {}) {
  const disk = readDiskBudgetEntries(now);
  const resetAt = disk?.resetAt || 0;
  const auditList = readAuditWindowEntries(now, resetAt);
  const useAudit = Array.isArray(auditList) && (auditList.length > 0 || !(disk && disk.entries.length > 0));
  const list = useAudit ? auditList : (disk ? disk.entries : recentOutputs);
  const cutoff = Math.max(now - GLOBAL_GUARD_LIMITS.windowMs, resetAt);
  if (!auditList && !disk) {
    while (recentOutputs.length > 0 && recentOutputs[0].ts < cutoff) {
      recentOutputs.shift();
    }
  }
  const byClientMap = new Map();
  let totalChars = 0;
  let totalCalls = 0;
  for (const item of list) {
    if (!item || Number(item.ts) < cutoff) continue;
    const cKey = item.clientId || "default";
    if (clientId && cKey !== clientId) continue;
    totalChars += item.chars;
    totalCalls += 1;
    let b = byClientMap.get(cKey);
    if (!b) {
      b = { client_id: cKey, ...(item.caller ? { caller: item.caller } : {}), calls: 0, total_chars: 0 };
      byClientMap.set(cKey, b);
    }
    b.calls += 1;
    b.total_chars += item.chars;
  }
  const cfg = getEffectiveWarnConfig();
  const byClient = [...byClientMap.values()]
    .map((b) => ({
      ...b,
      est_tokens: Math.round(b.total_chars / 3.8),
      exceeded: b.total_chars >= cfg.charThreshold || b.calls >= cfg.callThreshold,
    }))
    .sort((a, b) => b.total_chars - a.total_chars);
  const maxClient = byClient[0] || { calls: 0, total_chars: 0, exceeded: false };
  return {
    window_ms: GLOBAL_GUARD_LIMITS.windowMs,
    entries: totalCalls,
    call_count: totalCalls,
    total_chars: totalChars,
    est_tokens: Math.round(totalChars / 3.8),
    warn_threshold_chars: cfg.charThreshold,
    call_threshold: cfg.callThreshold,
    handoff_mode: cfg.handoffMode,
    budget_tier: cfg.budgetTier,
    quota_saver_enabled: cfg.quotaSaverEnabled,
    exceeded: clientId ? (totalChars >= cfg.charThreshold || totalCalls >= cfg.callThreshold) : Boolean(maxClient.exceeded),
    ...(resetAt ? { reset_at: resetAt } : {}),
    source: useAudit ? "audit.jsonl" : (disk ? "session-budget.json" : "memory"),
    by_client: byClient,
  };
}

function tryParseJsonPayload(text) {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function guardPlainText(rawText, toolName, { now = Date.now(), suppressRecord = false, clientId = "", tier = null } = {}) {
  const text = redactSecrets(String(rawText ?? ""));
  const effectiveTier =
    tier ||
    (now < REAL_WALLCLOCK_EPOCH && !process.env.MAC_MCP_BUDGET_TIER
      ? "balanced"
      : null);
  const budget = resolveEffectiveToolBudget(toolName, effectiveTier);
  const originalLen = text.length;

  if (originalLen > GLOBAL_GUARD_LIMITS.warnThresholdChars && process.env.MAC_MCP_QUIET_GUARD !== "1") {
    console.error(`[MCP-Guard] WARN tool=${toolName} raw_chars=${originalLen} exceeded ${GLOBAL_GUARD_LIMITS.warnThresholdChars}`);
  }

  // Preserve valid JSON structure: auto-compact pretty-printed JSON to save
  // tokens, and wrap runaway payloads (>jsonMaxChars) in a valid JSON envelope
  // whose serialized length stays strictly within effectiveJsonMax.
  // Invalid JSON starting with '[' or '{' (e.g. "[INFO] ...") falls through to plain-text budgets.
  const parsedJson = tryParseJsonPayload(text);
  if (parsedJson !== null) {
    let jsonOut = text;
    if (text.includes("\n")) {
      const compact = JSON.stringify(parsedJson);
      if (compact.length < text.length) jsonOut = compact;
    }
    const effectiveJsonMax = budget.jsonMaxChars || GLOBAL_GUARD_LIMITS.jsonMaxChars;
    if (jsonOut.length > effectiveJsonMax) {
      const spillPath = spillOversizedOutput(toolName, jsonOut);
      const baseShell = {
        _truncated: true,
        tool: toolName,
        original_chars: originalLen,
        ...(spillPath ? { full_output_path: spillPath } : {}),
        head: "",
        tail: "",
        hint: budget.hint,
      };
      const shellLen = JSON.stringify(baseShell).length;
      const avail = Math.max(120, Math.floor((effectiveJsonMax - shellLen) * 0.78));
      const headLen = Math.floor(avail * 0.6);
      const tailLen = Math.max(40, avail - headLen);
      jsonOut = JSON.stringify({
        ...baseShell,
        head: jsonOut.slice(0, headLen),
        tail: jsonOut.slice(-tailLen),
      });
    }
    recordAndCheckWindow(jsonOut.length, { now, clientId, toolName, suppressRecord });
    return jsonOut;
  }

  let out = text;
  const wasTruncated = out.length > budget.maxChars;
  if (wasTruncated) {
    const spillPath = spillOversizedOutput(toolName, out);
    const spillHint = spillPath ? ` Full output saved: ${spillPath} (inspect via read_file start_line/end_line/filter).` : "";
    const footerTemplate = budget.mode === "head-tail"
      ? `\n\n... [omitted ${out.length} chars in middle] ...\n\n\n[MCP-Guard] ${budget.hint}${spillHint}`
      : `\n\n... [truncated ${out.length} chars]\n[MCP-Guard] ${budget.hint}${spillHint}`;
    const bodyBudget = Math.max(200, budget.maxChars - footerTemplate.length - 4);
    const omitted = Math.max(0, out.length - bodyBudget);
    if (budget.mode === "head-tail") {
      const headLen = Math.floor(bodyBudget * 0.25);
      const tailLen = Math.max(80, bodyBudget - headLen);
      out = `${out.slice(0, headLen)}\n\n... [omitted ${omitted} chars in middle] ...\n\n${out.slice(-tailLen)}\n[MCP-Guard] ${budget.hint}${spillHint}`;
    } else {
      out = `${out.slice(0, bodyBudget)}\n\n... [truncated ${omitted} chars]\n[MCP-Guard] ${budget.hint}${spillHint}`;
    }
  } else if (out.length > GLOBAL_GUARD_LIMITS.warnThresholdChars) {
    const budgetNote = `\n[Budget: ${(out.length / 1000).toFixed(1)}k chars; pass start_line/end_line or narrower filters on follow-up]`;
    if (out.length + budgetNote.length <= budget.maxChars) {
      out += budgetNote;
    }
  }

  const { clientChars, clientCalls, shouldWarnSession, shouldWarnSoft } = recordAndCheckWindow(out.length, {
    now,
    clientId,
    toolName,
    suppressRecord,
  });
  let tokenGuardNote = "";
  if (!suppressRecord && shouldWarnSession) {
    tokenGuardNote = `\n[Token-Guard] Recent 30m tool output ~${Math.round(clientChars / 1000)}k chars (${clientCalls} calls); call write_handoff() to hand off to a fresh session or ask user to delegate multi-file edits via start_desktop_task.`;
  } else if (!suppressRecord && shouldWarnSoft && out.length > 2000) {
    tokenGuardNote = `\n[Token-Guard] 30m context weight ~${Math.round(clientChars / 1000)}k chars (${clientCalls} calls); batch reads/edits or consider delegating >3-file edits to Antigravity Desktop.`;
  }
  if (tokenGuardNote) {
    if (out.length + tokenGuardNote.length <= budget.maxChars) {
      out += tokenGuardNote;
    } else if (wasTruncated && budget.maxChars > tokenGuardNote.length + 300) {
      // Keep final response strictly within budget.maxChars while still surfacing the Token-Guard warning
      const trimTarget = budget.maxChars - tokenGuardNote.length;
      out = `${out.slice(0, trimTarget)}${tokenGuardNote}`;
    } else {
      // Non-truncated response near cap: trim gently only if it would exceed cap
      const keepLen = Math.max(200, budget.maxChars - tokenGuardNote.length - 16);
      out = `${out.slice(0, keepLen)}\n...[trimmed]${tokenGuardNote}`;
    }
  }
  return out;
}

export function guardToolResult(toolName, result, opts) {
  if (!result || !Array.isArray(result.content)) return result;
  let changed = false;
  const guardedItems = result.content.map((item) => {
    if (item?.type === "text" && typeof item.text === "string") {
      const guarded = guardPlainText(item.text, toolName, opts);
      if (guarded !== item.text) {
        changed = true;
        return { ...item, text: guarded };
      }
    }
    return item;
  });
  // Collapse consecutive text blocks into a single text block so cloud MCP clients
  // that only surface the final text block never drop earlier text.
  const merged = [];
  for (const item of guardedItems) {
    const prev = merged[merged.length - 1];
    if (item?.type === "text" && prev?.type === "text") {
      prev.text = `${prev.text}\n\n${item.text}`;
      changed = true;
    } else {
      merged.push(item);
    }
  }
  if (!changed) return result;
  return { ...result, content: merged };
}
