import { homeDir } from "./platform.js";
import { normalizeMcpCaller } from "./caller_context.js";
import { getControlState } from "./control.js";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolvePath } from "./utils.js";

export const toolEvents = new EventEmitter();
toolEvents.setMaxListeners(50);

const recentToolEvents = [];
const MAX_RECENT_TOOL_EVENTS = 1000;
export const RECENT_TOOL_EVENT_TTL_MS = 5 * 60 * 1000;

function pruneExpiredToolEvents(maxAgeMs = RECENT_TOOL_EVENT_TTL_MS) {
  const cutoff = Date.now() - Math.max(1000, Number(maxAgeMs) || RECENT_TOOL_EVENT_TTL_MS);
  for (let i = recentToolEvents.length - 1; i >= 0; i -= 1) {
    const item = recentToolEvents[i];
    if (item?.status === "running") continue;
    const tsMs = item?.ts ? Date.parse(item.ts) : 0;
    if (Number.isFinite(tsMs) && tsMs > 0 && tsMs < cutoff) {
      recentToolEvents.splice(i, 1);
    }
  }
}

export function formatToolArgHint(toolName, args) {
  if (!args || typeof args !== "object") return "";
  const pick =
    args.path ||
    args.command ||
    args.workspace_dir ||
    args.directory ||
    args.session_id ||
    args.query ||
    args.title ||
    args.id ||
    "";
  if (!pick) return "";
  const clean = redactSecrets(String(pick)).replace(/\s+/g, " ").trim();
  return clean.length > 90 ? `${clean.slice(0, 90)}…` : clean;
}

export function emitToolEvent(evt) {
  const outcome = evt.outcome || (evt.status === "ok" || evt.status === "error" || evt.status === "blocked" || evt.status === "pending_approval" ? evt.status : null);
  const record = {
    id: evt.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    tool: String(evt.tool || "unknown"),
    status: evt.status || "ok",
    ...(outcome ? { outcome } : {}),
    ...(evt.error_kind ? { error_kind: String(evt.error_kind) } : {}),
    ...(typeof evt.batch_steps === "number" && evt.batch_steps > 0 ? { batch_steps: evt.batch_steps } : {}),
    ...(typeof evt.polls === "number" && evt.polls > 0 ? { polls: evt.polls } : {}),
    hint: evt.hint !== undefined ? redactSecrets(String(evt.hint)) : formatToolArgHint(evt.tool, evt.args),
    elapsed_ms: typeof evt.elapsed_ms === "number" ? evt.elapsed_ms : null,
    response_chars: typeof evt.response_chars === "number" ? evt.response_chars : null,
    error: evt.error ? redactSecrets(String(evt.error)).slice(0, 300) : null,
    caller: normalizeMcpCaller(evt.caller),
    client_id: evt.client_id ? String(evt.client_id) : "",
    ts: evt.ts || new Date().toISOString(),
  };
  pruneExpiredToolEvents();
  const existingIdx = recentToolEvents.findIndex((item) => item.id === record.id);
  if (existingIdx >= 0) {
    recentToolEvents[existingIdx] = record;
  } else {
    recentToolEvents.unshift(record);
    if (recentToolEvents.length > MAX_RECENT_TOOL_EVENTS) {
      recentToolEvents.length = MAX_RECENT_TOOL_EVENTS;
    }
  }
  toolEvents.emit("tool_event", record);
  return record;
}

function readRecentDiskAuditEvents(maxAgeMs, limit) {
  try {
    const logPath = getAuditLogPath();
    if (!logPath || !fs.existsSync(logPath)) return [];
    const st = fs.statSync(logPath);
    if (!st.size) return [];
    // Tail at most 64 KiB so frequent HUD polls stay sub-millisecond even on large logs.
    const readBytes = Math.min(st.size, 65536);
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
    const cutoff = Date.now() - Math.max(1000, Number(maxAgeMs) || RECENT_TOOL_EVENT_TTL_MS);
    const out = [];
    for (let i = lines.length - 1; i >= 0 && out.length < limit; i -= 1) {
      let rec;
      try { rec = JSON.parse(lines[i]); } catch { continue; }
      const tsStr = String(rec.timestamp || rec.ts || "");
      const tsMs = tsStr ? Date.parse(tsStr) : 0;
      if (!Number.isFinite(tsMs) || tsMs < cutoff) break;
      // Exclude local test-runner, transport-layer, and internal non-MCP entries from the live MCP execution feed.
      if (rec.kind === "transport" || String(rec.tool || "").startsWith("__transport__:")) continue;
      if (rec.client_id === "local-test" || String(rec.caller || "").includes("本地测试")) continue;
      const cleanCaller = normalizeMcpCaller(rec.caller);
      if (!cleanCaller) continue;
      out.push({
        id: `disk-${tsMs}-${rec.tool || "unknown"}-${i}`,
        tool: String(rec.tool || "unknown"),
        status: rec.outcome || (rec.ok === false ? "error" : "ok"),
        ...(rec.outcome ? { outcome: rec.outcome } : {}),
        ...(rec.error_kind ? { error_kind: rec.error_kind } : {}),
        ...(typeof rec.batch_steps === "number" && rec.batch_steps > 0 ? { batch_steps: rec.batch_steps } : {}),
        ...(typeof rec.polls === "number" && rec.polls > 0 ? { polls: rec.polls } : {}),
        hint: formatToolArgHint(rec.tool, rec.args),
        elapsed_ms: typeof rec.durationMs === "number" ? rec.durationMs : null,
        response_chars: typeof rec.response_chars === "number" ? rec.response_chars : null,
        error: rec.error ? redactSecrets(String(rec.error)).slice(0, 300) : null,
        caller: cleanCaller,
        client_id: rec.client_id || "",
        ts: tsStr,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function getRecentToolEvents(limit = MAX_RECENT_TOOL_EVENTS, maxAgeMs = RECENT_TOOL_EVENT_TTL_MS) {
  pruneExpiredToolEvents(maxAgeMs);
  const n = Math.max(1, Math.min(Number(limit) || MAX_RECENT_TOOL_EVENTS, MAX_RECENT_TOOL_EVENTS));
  const mem = recentToolEvents.slice(0, n);
  const disk = readRecentDiskAuditEvents(maxAgeMs, n);
  if (!disk.length) return mem;
  // Merge in-memory live events (including "running") with cross-process audit.jsonl entries (:3847 -> :3848).
  const seen = new Set(
    mem.map((e) => `${e.tool}|${Math.floor((Date.parse(e.ts || "") || 0) / 1000)}|${e.elapsed_ms ?? ""}`),
  );
  const merged = [...mem];
  for (const d of disk) {
    const key = `${d.tool}|${Math.floor((Date.parse(d.ts || "") || 0) / 1000)}|${d.elapsed_ms ?? ""}`;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(d);
    }
  }
  merged.sort((a, b) => (Date.parse(b.ts || "") || 0) - (Date.parse(a.ts || "") || 0));
  return merged.slice(0, n);
}

export function emitWorkspaceChange(detail = {}) {
  toolEvents.emit("changes_updated", {
    ts: new Date().toISOString(),
    ...detail,
  });
}

const SECRET_PATTERNS = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /\b(?:sk|pk|rk|ak|ghp|gho|ghu|ghs|glpat|xoxb|xoxp|xoxa|xoxr|AIza)[-_]?[A-Za-z0-9]{16,}\b/g,
  /\b(?:Bearer|Bot)\s+[A-Za-z0-9._\-~+/=]{16,}\b/gi,
  /((?:api[_-]?key|secret[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|auth[_-]?token)\s*[:=]\s*["']?)([^\s"',;)}\]]{8,})(["']?)/gi,
];

/**
 * Redact common secrets, tokens, private keys, and credential assignments from text.
 */
export function redactSecrets(input) {
  if (typeof input !== "string" || !input) return input;
  let output = input;

  output = output.replace(SECRET_PATTERNS[0], "[REDACTED_PRIVATE_KEY]");
  output = output.replace(SECRET_PATTERNS[1], (match) => {
    const prefix = match.slice(0, 4);
    return `${prefix}***[REDACTED]***`;
  });
  output = output.replace(SECRET_PATTERNS[2], (match) => {
    const spaceIdx = match.indexOf(" ");
    const scheme = spaceIdx > 0 ? match.slice(0, spaceIdx) : "Bearer";
    return `${scheme} [REDACTED_TOKEN]`;
  });
  output = output.replace(SECRET_PATTERNS[3], (_match, prefix, _secret, suffix) => {
    return `${prefix}[REDACTED]${suffix || ""}`;
  });

  return output;
}

/**
 * Resolve the path for the JSONL audit log.
 * Disabled when MAC_MCP_AUDIT_LOG is explicitly set to "off" or "false" or "0".
 */
export function getAuditLogPath(overridePath) {
  if (overridePath) return resolvePath(overridePath);
  const envVal = process.env.MAC_MCP_AUDIT_LOG?.trim();
  if (envVal && ["off", "false", "0", "none"].includes(envVal.toLowerCase())) {
    return null;
  }
  if (envVal) {
    return resolvePath(envVal);
  }
  return path.join(homeDir(), ".gemini", "mac-mcp-run", "audit.jsonl");
}

function summarizeArgs(args) {
  if (!args || typeof args !== "object") return {};
  const summary = {};
  for (const [k, v] of Object.entries(args)) {
    if (typeof v === "string") {
      const redacted = redactSecrets(v);
      summary[k] = redacted.length > 200 ? `${redacted.slice(0, 200)}...[len=${redacted.length}]` : redacted;
    } else if (Array.isArray(v)) {
      summary[k] = `[Array(${v.length})]`;
    } else if (v && typeof v === "object") {
      summary[k] = "[Object]";
    } else {
      summary[k] = v;
    }
  }
  return summary;
}

/**
 * Append a dedicated MCP transport-layer audit event (initialize / tools/list)
 * kept strictly separate from tool invocation counts and exploration budgets.
 */
export function appendTransportAuditEvent(entry, logPathOverride) {
  const rpcMethod = String(entry?.rpcMethod || entry?.rpc_method || "unknown").trim();
  appendAuditLog(
    {
      kind: "transport",
      tool: `__transport__:${rpcMethod}`,
      rpc_method: rpcMethod,
      ok: entry?.ok !== false,
      outcome: entry?.ok === false ? "error" : "ok",
      status: entry?.status ?? 200,
      durationMs: typeof entry?.durationMs === "number" ? entry.durationMs : 0,
      response_chars: typeof entry?.responseChars === "number" ? entry.responseChars : (Number(entry?.response_chars) || 0),
      caller: entry?.caller || null,
      client_id: entry?.clientId ?? entry?.client_id ?? null,
    },
    logPathOverride,
  );
}

/**
 * Append a single redacted audit record as JSONL. Best-effort; never throws.
 */
export function appendAuditLog(entry, logPathOverride) {
  try {
    const targetPath = getAuditLogPath(logPathOverride);
    if (!targetPath) return;
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const record = {
      timestamp: new Date().toISOString(),
      ...entry,
      args: entry.args !== undefined ? summarizeArgs(entry.args) : undefined,
      error: entry.error ? redactSecrets(String(entry.error)) : undefined,
    };
    fs.appendFileSync(targetPath, `${JSON.stringify(record)}\n`, { encoding: "utf8", mode: 0o600 });
  } catch {
    // Ignore audit write failures so tool execution is never disrupted
  }
}

const WINDOW_MS_MAP = {
  "5h": 5 * 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  all: null,
};

export function inferAuditOutcome(rec) {
  if (!rec || typeof rec !== "object") return { outcome: "ok", error_kind: null };
  if (rec.outcome === "ok" || rec.outcome === "error" || rec.outcome === "blocked" || rec.outcome === "pending_approval") {
    return { outcome: rec.outcome, error_kind: rec.error_kind || null };
  }
  if (rec.ok !== false) return { outcome: "ok", error_kind: null };
  const errText = String(rec.error || "");
  if (/guardrail|control_paused|paused locally|紧急暂停|护栏|暂停/i.test(errText)) {
    return { outcome: "blocked", error_kind: /paused|暂停/i.test(errText) ? "paused" : "guardrail" };
  }
  if (/pin_approval|handoff_required|user_confirmed|requires.*approval|审批/i.test(errText)) {
    return { outcome: "pending_approval", error_kind: /pin/i.test(errText) ? "pin_required" : "approval_required" };
  }
  const tool = String(rec.tool || "");
  if (tool === "run_shell" && (/exit=\-?[1-9]|Exit code:\s*-?[1-9]/i.test(errText) || !errText)) {
    return { outcome: "error", error_kind: /timed?\s*out|timeout/i.test(errText) ? "timeout" : "shell_nonzero" };
  }
  if (tool === "edit_file" && /old_text|not found|no match|ambiguous|mismatch/i.test(errText)) {
    return { outcome: "error", error_kind: "edit_mismatch" };
  }
  if (tool === "do_all_process" || tool === "batch_invoke") {
    return { outcome: "error", error_kind: "step_failed" };
  }
  if (/timed?\s*out|timeout/i.test(errText)) return { outcome: "error", error_kind: "timeout" };
  if (/ENOENT|not found|does not exist|no such file/i.test(errText)) return { outcome: "error", error_kind: "not_found" };
  if (/EACCES|EPERM|permission|outside allowed|not allowed/i.test(errText)) return { outcome: "error", error_kind: "permission" };
  return { outcome: "error", error_kind: rec.error_kind || "runtime" };
}

function calcPercentile(sortedNums, p) {
  if (!sortedNums.length) return 0;
  const idx = Math.min(sortedNums.length - 1, Math.max(0, Math.ceil(sortedNums.length * p) - 1));
  return sortedNums[idx];
}

function aggregateByCaller(records) {
  const map = new Map();
  for (const r of records) {
    const caller = normalizeMcpCaller(r.caller) || (r.caller ? String(r.caller).trim() : "未标注");
    let bucket = map.get(caller);
    if (!bucket) {
      bucket = { caller, calls: 0, total_response_chars: 0, large_response_count: 0, error_count: 0, sizes: [] };
      map.set(caller, bucket);
    }
    bucket.calls += 1;
    const chars = typeof r.response_chars === "number" && Number.isFinite(r.response_chars) && r.response_chars > 0 ? r.response_chars : 0;
    bucket.total_response_chars += chars;
    if (chars > 0) bucket.sizes.push(chars);
    if (chars > 8000) bucket.large_response_count += 1;
    if (r._outcome === "error") bucket.error_count += 1;
  }
  return [...map.values()]
    .map((b) => {
      b.sizes.sort((a, c) => a - c);
      return {
        caller: b.caller,
        calls: b.calls,
        total_response_chars: b.total_response_chars,
        p90_response_chars: calcPercentile(b.sizes, 0.9),
        large_response_count: b.large_response_count,
        large_response_rate: b.calls ? Number(((b.large_response_count / b.calls) * 100).toFixed(1)) : 0,
        error_count: b.error_count,
      };
    })
    .sort((a, b) => b.total_response_chars - a.total_response_chars || b.calls - a.calls);
}

export function summarizeAuditEntries(rawEntries, opts = {}) {
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const windowKey = Object.prototype.hasOwnProperty.call(WINDOW_MS_MAP, opts.window) ? opts.window : "24h";
  const windowMs = WINDOW_MS_MAP[windowKey];
  const cutoffMs = windowMs ? nowMs - windowMs : 0;
  const includeShellNonZero = opts.include_shell_nonzero !== false && opts.include_shell_nonzero !== "0" && opts.include_shell_nonzero !== "false";

  const enriched = [];
  const last5h = [];
  const last24h = [];
  const cutoff5h = nowMs - WINDOW_MS_MAP["5h"];
  const cutoff24h = nowMs - WINDOW_MS_MAP["24h"];
  const transportCalls = {
    total: 0,
    initialize: 0,
    tools_list: 0,
    other: 0,
    total_response_chars: 0,
  };

  for (const rec of rawEntries || []) {
    if (!rec || typeof rec !== "object") continue;
    const tsMs = rec.timestamp ? Date.parse(rec.timestamp) : (rec.ts ? Date.parse(rec.ts) : 0);
    const safeTsMs = Number.isFinite(tsMs) ? tsMs : 0;
    const isTransport = rec.kind === "transport" || String(rec.tool || "").startsWith("__transport__:");
    if (isTransport) {
      if (!cutoffMs || safeTsMs >= cutoffMs) {
        transportCalls.total += 1;
        const m = String(rec.rpc_method || String(rec.tool || "").replace(/^__transport__:/, ""));
        if (m === "initialize") transportCalls.initialize += 1;
        else if (m === "tools/list") transportCalls.tools_list += 1;
        else transportCalls.other += 1;
        const rc = Number(rec.response_chars || 0);
        if (Number.isFinite(rc) && rc > 0) transportCalls.total_response_chars += rc;
      }
      continue;
    }
    const { outcome, error_kind } = inferAuditOutcome(rec);
    const item = {
      ...rec,
      outcome,
      ...(error_kind ? { error_kind } : {}),
      _outcome: outcome,
      _error_kind: error_kind,
      _tsMs: safeTsMs,
    };
    if (item._tsMs >= cutoff5h) last5h.push(item);
    if (item._tsMs >= cutoff24h) last24h.push(item);
    if (!cutoffMs || item._tsMs >= cutoffMs) {
      enriched.push(item);
    }
  }

  const counts = { total: 0, ok: 0, error: 0, blocked: 0, pending_approval: 0, shell_nonzero: 0 };
  const byErrorKind = {};
  let doAllCalls = 0;
  let doAllStepsTotal = 0;
  let batchInvokeCalls = 0;
  let batchInvokeStepsTotal = 0;
  let waitCalls = 0;
  let waitPollsTotal = 0;
  let estimatedSavedCalls = 0;
  let dedupHitsTotal = 0;
  let dedupSavedCharsTotal = 0;
  let forceRereadTotal = 0;
  let subStepsTotal = 0;

  for (const r of enriched) {
    counts.total += 1;
    subStepsTotal += Math.max(1, Number(r.sub_steps ?? r.batch_steps ?? 1) || 1);
    if (r.stub_reason) dedupHitsTotal += 1;
    if (typeof r.dedup_saved_chars === "number" && r.dedup_saved_chars > 0) dedupSavedCharsTotal += r.dedup_saved_chars;
    if (r.force_reread) forceRereadTotal += 1;
    if (r._outcome === "ok") counts.ok += 1;
    else if (r._outcome === "blocked") counts.blocked += 1;
    else if (r._outcome === "pending_approval") counts.pending_approval += 1;
    else {
      counts.error += 1;
      const k = r._error_kind || "runtime";
      byErrorKind[k] = (byErrorKind[k] || 0) + 1;
      if (k === "shell_nonzero") counts.shell_nonzero += 1;
    }

    if (r.tool === "do_all_process") {
      doAllCalls += 1;
      const steps = Number(r.batch_steps) || 0;
      doAllStepsTotal += steps;
      if (steps > 1) estimatedSavedCalls += steps - 1;
    } else if (r.tool === "batch_invoke") {
      batchInvokeCalls += 1;
      const steps = Number(r.batch_steps) || 0;
      batchInvokeStepsTotal += steps;
      if (steps > 1) estimatedSavedCalls += steps - 1;
    } else if (r.tool === "wait_for_task") {
      waitCalls += 1;
      const polls = Number(r.polls) || 0;
      waitPollsTotal += polls;
      if (polls > 1) estimatedSavedCalls += polls - 1;
    }
  }

  const effectiveErrors = includeShellNonZero ? counts.error : Math.max(0, counts.error - counts.shell_nonzero);
  const errorRate = counts.total ? Number(((effectiveErrors / counts.total) * 100).toFixed(2)) : 0;

  const toolFilter = opts.tool ? String(opts.tool).trim().toLowerCase() : "";
  const callerFilter = opts.caller ? String(opts.caller).trim().toLowerCase() : "";
  const outcomeFilter = opts.outcome ? String(opts.outcome).trim().toLowerCase() : "";
  const kindFilter = opts.error_kind ? String(opts.error_kind).trim().toLowerCase() : "";

  const filtered = enriched.filter((r) => {
    if (toolFilter && String(r.tool || "").toLowerCase() !== toolFilter) return false;
    if (callerFilter) {
      const c = (normalizeMcpCaller(r.caller) || String(r.caller || "")).toLowerCase();
      if (!c.includes(callerFilter)) return false;
    }
    if (outcomeFilter && r._outcome !== outcomeFilter) return false;
    if (kindFilter && String(r._error_kind || "").toLowerCase() !== kindFilter) return false;
    return true;
  });

  const limit = Math.min(1000, Math.max(1, Number(opts.limit) || 120));
  const entries = filtered
    .slice(-limit)
    .reverse()
    .map(({ _outcome, _error_kind, _tsMs, ...clean }) => clean);

  return {
    entries,
    summary: {
      window: windowKey,
      window_start: cutoffMs ? new Date(cutoffMs).toISOString() : null,
      window_end: new Date(nowMs).toISOString(),
      include_shell_nonzero: includeShellNonZero,
      counts,
      effective_errors: effectiveErrors,
      error_rate: errorRate,
      by_error_kind: byErrorKind,
      by_caller: aggregateByCaller(enriched),
      by_caller_5h: aggregateByCaller(last5h),
      by_caller_24h: aggregateByCaller(last24h),
      batch_efficiency: {
        do_all_process_calls: doAllCalls,
        avg_batch_steps: doAllCalls ? Number((doAllStepsTotal / doAllCalls).toFixed(1)) : 0,
        batch_invoke_calls: batchInvokeCalls,
        avg_batch_invoke_steps: batchInvokeCalls ? Number((batchInvokeStepsTotal / batchInvokeCalls).toFixed(1)) : 0,
        wait_for_task_calls: waitCalls,
        avg_wait_polls: waitCalls ? Number((waitPollsTotal / waitCalls).toFixed(1)) : 0,
        estimated_saved_calls: estimatedSavedCalls,
      },
      exploration_governance: {
        sub_steps_total: subStepsTotal,
        dedup_hits: dedupHitsTotal,
        dedup_saved_chars: dedupSavedCharsTotal,
        force_reread_count: forceRereadTotal,
        force_reread_rate:
          dedupHitsTotal + forceRereadTotal > 0
            ? Number((forceRereadTotal / (dedupHitsTotal + forceRereadTotal)).toFixed(4))
            : 0,
      },
      transport_calls: transportCalls,
    },
  };
}

export async function queryAuditLog(opts = {}) {
  const logPath = getAuditLogPath(opts.logPathOverride);
  if (!logPath || !fs.existsSync(logPath)) {
    const empty = summarizeAuditEntries([], opts);
    return { path: logPath, ...empty };
  }
  const raw = await fs.promises.readFile(logPath, "utf8").catch(() => "");
  const lines = raw.trim().split("\n").filter(Boolean);
  const parsed = [];
  for (const line of lines) {
    try {
      parsed.push(JSON.parse(line));
    } catch {
      // skip malformed line
    }
  }
  const result = summarizeAuditEntries(parsed, opts);
  return { path: logPath, ...result };
}

const TRACE_MAX_BYTES = 1024 * 1024; // 1 MiB rotation threshold

/**
 * Whether opt-in /mcp HTTP transport diagnostic tracing is enabled.
 * Disabled by default; can be toggled at runtime via control-state.json (UI switch)
 * or enabled via MAC_MCP_TRACE_TRANSPORT=1 when unset in control state.
 */
export function isTransportTraceEnabled(controlStatePathOverride) {
  try {
    const ctrl = getControlState(controlStatePathOverride);
    if (typeof ctrl.transportTraceEnabled === "boolean") {
      return ctrl.transportTraceEnabled;
    }
  } catch {
    // fall through to env check
  }
  const raw = (process.env.MAC_MCP_TRACE_TRANSPORT || "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

export function getTransportTracePath(overridePath) {
  if (overridePath) return resolvePath(overridePath);
  const envPath = process.env.MAC_MCP_TRACE_PATH?.trim();
  if (envPath) return resolvePath(envPath);
  return path.join(homeDir(), ".gemini", "mac-mcp-run", "transport-trace.jsonl");
}

/**
 * Append a compact metadata-only /mcp HTTP transport trace entry (no bodies or tokens).
 * Automatically rotates to .1 when file exceeds 1 MiB. Best-effort; never throws.
 */
export function appendTransportTrace(entry, tracePathOverride) {
  try {
    if (!tracePathOverride && !isTransportTraceEnabled()) return;
    const targetPath = getTransportTracePath(tracePathOverride);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });

    try {
      const st = fs.statSync(targetPath);
      if (st.size >= TRACE_MAX_BYTES) {
        fs.renameSync(targetPath, `${targetPath}.1`);
      }
    } catch {
      // file does not exist yet
    }

    const record = {
      timestamp: new Date().toISOString(),
      method: entry.method || "",
      path: entry.path || "",
      status: entry.status ?? null,
      durationMs: entry.durationMs ?? null,
      aborted: Boolean(entry.aborted),
      rpcMethod: entry.rpcMethod || null,
      toolName: entry.toolName || null,
      error: entry.error ? redactSecrets(String(entry.error)).slice(0, 300) : null,
    };
    fs.appendFileSync(targetPath, `${JSON.stringify(record)}\n`, { encoding: "utf8", mode: 0o600 });
  } catch {
    // Ignore trace failures
  }
}
