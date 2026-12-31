import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appendAuditLog, emitToolEvent, emitWorkspaceChange, redactSecrets } from "./audit.js";
import { currentCaller, callerLabel } from "./caller_context.js";
import {
  computeArgsFingerprint,
  consumeCallGovernanceMeta,
  resolveGovernanceClientKey,
} from "./exploration_governance.js";
import { expandTilde, homeDir, splitPathList } from "./platform.js";

/**
 * Expand leading ~ to the user's home directory and resolve to an absolute path.
 */
export function resolvePath(inputPath) {
  if (!inputPath || typeof inputPath !== "string") {
    throw new Error("Path must be a non-empty string.");
  }
  return path.resolve(expandTilde(inputPath));
}

/**
 * Resolve a path against the active workspace when inputPath is relative
 * (avoiding ENOENT when the MCP server's process.cwd() is ~/.chouchoupaw).
 */
export function resolveWorkspacePath(inputPath, activeWorkspace = null, { preferExisting = true } = {}) {
  if (!inputPath || typeof inputPath !== "string") {
    throw new Error("Path must be a non-empty string.");
  }
  const trimmed = inputPath.trim();
  const expanded = expandTilde(trimmed);
  if (path.isAbsolute(expanded) || !activeWorkspace) {
    return path.resolve(expanded);
  }
  const wsCandidate = path.resolve(expandTilde(activeWorkspace), expanded);
  if (preferExisting) {
    if (fs.existsSync(wsCandidate)) return wsCandidate;
    const cwdCandidate = path.resolve(expanded);
    if (fs.existsSync(cwdCandidate)) return cwdCandidate;
  }
  return wsCandidate;
}

/**
 * Resolve symlinks on an existing path, or on its nearest existing ancestor
 * when the target file/directory has not been created yet.
 */
export function resolveRealPathOrAncestor(targetPath) {
  const normalized = path.resolve(targetPath);
  const missingSegments = [];
  let current = normalized;

  while (true) {
    try {
      const real = fs.realpathSync(current);
      return missingSegments.length > 0
        ? path.join(real, ...missingSegments.reverse())
        : real;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) {
        return normalized;
      }
      missingSegments.push(path.basename(current));
      current = parent;
    }
  }
}

const SENSITIVE_DIR_RELATIVE = [
  ".ssh",
  ".gnupg",
  path.join("Library", "Keychains"),
  path.join("Library", "Cookies"),
];

const SENSITIVE_FILE_RELATIVE = [
  path.join(".aws", "credentials"),
  path.join(".netrc"),
  path.join(".npmrc"),
];

const WINDOWS_BROWSER_PROFILE_ROOTS = [
  path.join("AppData", "Local", "Google", "Chrome", "User Data"),
  path.join("AppData", "Local", "Google", "Chrome Beta", "User Data"),
  path.join("AppData", "Local", "Chromium", "User Data"),
  path.join("AppData", "Local", "BraveSoftware", "Brave-Browser", "User Data"),
  path.join("AppData", "Local", "Microsoft", "Edge", "User Data"),
  path.join("AppData", "Roaming", "Mozilla", "Firefox"),
];

const BROWSER_PROFILE_ROOTS = [
  path.join("Library", "Application Support", "Google", "Chrome"),
  path.join("Library", "Application Support", "Google", "Chrome Beta"),
  path.join("Library", "Application Support", "Chromium"),
  path.join("Library", "Application Support", "Arc"),
  path.join("Library", "Application Support", "BraveSoftware"),
  path.join("Library", "Application Support", "Microsoft Edge"),
  path.join("Library", "Application Support", "Firefox"),
  path.join("Library", "Safari"),
];

const SENSITIVE_BROWSER_FILENAMES = new Set([
  "cookies",
  "cookies-journal",
  "cookies.binarycookies",
  "login data",
  "login data for account",
  "web data",
  "local state",
  "key4.db",
  "logins.json",
  "cookies.sqlite",
]);

function isUnderPath(target, root) {
  if (process.platform === "win32") {
    const t = target.toLowerCase();
    const r = root.toLowerCase();
    return t === r || t.startsWith(r + path.sep);
  }
  return target === root || target.startsWith(root + path.sep);
}

/**
 * Check whether a resolved real path points into a high-sensitivity local credential/keychain/browser store.
 */
export function getSensitivePathReason(resolvedPath) {
  const realTarget = resolveRealPathOrAncestor(resolvedPath);
  const home = resolveRealPathOrAncestor(homeDir());

  for (const rel of SENSITIVE_DIR_RELATIVE) {
    const abs = path.join(home, rel);
    if (isUnderPath(realTarget, abs)) {
      return `Protected sensitive directory (~/${rel})`;
    }
  }
  for (const rel of SENSITIVE_FILE_RELATIVE) {
    const abs = path.join(home, rel);
    if (realTarget === abs) {
      return `Protected credential file (~/${rel})`;
    }
  }
  const baseLower = path.basename(realTarget).toLowerCase();
  if (SENSITIVE_BROWSER_FILENAMES.has(baseLower)) {
    for (const relRoot of [...BROWSER_PROFILE_ROOTS, ...WINDOWS_BROWSER_PROFILE_ROOTS]) {
      const absRoot = path.join(home, relRoot);
      if (isUnderPath(realTarget, absRoot)) {
        return `Protected browser credential/cookie store (~/${relRoot})`;
      }
    }
  }
  return null;
}

/**
 * Optionally enforce MAC_MCP_ALLOWED_DIRS (path-list separated absolute prefixes:
 * ":" on POSIX, ";" on Windows so drive letters survive),
 * and ALWAYS enforce sensitive-path denylist + dangling-symlink protection
 * (unless MAC_MCP_ALLOW_SENSITIVE_PATHS=1 is explicitly set).
 */
export function assertPathAllowed(resolvedPath) {
  // Detect dangling symlink pointing to a blocked or sensitive target
  let symlinkTarget = null;
  try {
    const lst = fs.lstatSync(resolvedPath);
    if (lst.isSymbolicLink()) {
      try {
        fs.statSync(resolvedPath);
      } catch {
        const rawLink = fs.readlinkSync(resolvedPath);
        symlinkTarget = path.resolve(path.dirname(resolvedPath), rawLink);
        throw new Error(`Access denied: "${resolvedPath}" is a dangling symlink (target: "${symlinkTarget}").`);
      }
    }
  } catch (err) {
    if (err?.message?.startsWith("Access denied:")) throw err;
    // path does not exist yet — normal for write_file
  }

  const allowSensitive = ["1", "true", "yes"].includes(
    (process.env.MAC_MCP_ALLOW_SENSITIVE_PATHS || "").trim().toLowerCase(),
  );
  if (!allowSensitive) {
    const sensitiveReason = getSensitivePathReason(resolvedPath);
    if (sensitiveReason) {
      throw new Error(`Access denied: "${resolvedPath}" blocked by sensitive path shield (${sensitiveReason}).`);
    }
  }

  const raw = process.env.MAC_MCP_ALLOWED_DIRS?.trim();
  if (!raw) return;

  const realTarget = resolveRealPathOrAncestor(resolvedPath);
  const allowedRoots = splitPathList(raw)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => resolveRealPathOrAncestor(resolvePath(entry)));

  const isAllowed = allowedRoots.some((root) => isUnderPath(realTarget, root));

  if (!isAllowed) {
    throw new Error(
      `Access denied: "${resolvedPath}" (real path: "${realTarget}") is outside MAC_MCP_ALLOWED_DIRS (${allowedRoots.join(", ")}).`,
    );
  }
}

/**
 * Truncate large strings safely so tool responses stay bounded.
 * Default cap is 12,000 chars (reduced from 100k to protect cloud client context).
 */
export function truncateText(text, maxChars = 12_000) {
  if (typeof text !== "string" || text.length <= maxChars) {
    return text;
  }
  const omitted = text.length - maxChars;
  return `${text.slice(0, maxChars)}\n\n...[truncated ${omitted} characters; narrow query or read in smaller chunks]`;
}

/**
 * Standard MCP text result helper with automatic secret redaction.
 */
export function textResult(text, isError = false) {
  const safeText = typeof text === "string" ? redactSecrets(text) : text;
  return {
    content: [{ type: "text", text: safeText }],
    ...(isError ? { isError: true } : {}),
  };
}

/**
 * Wrap a tool handler so every invocation is recorded to the JSONL audit log.
 */
const MUTATING_FILE_TOOLS = new Set(["write_file", "edit_file", "rollback_file", "apply_patch"]);

function measureToolResultChars(result) {
  if (!result || !Array.isArray(result.content)) return 0;
  let total = 0;
  for (const part of result.content) {
    if (typeof part?.text === "string") total += part.text.length;
    else if (typeof part?.data === "string") total += part.data.length;
  }
  return total;
}

function extractShellNonZeroSummary(raw) {
  const exitMatch = raw.match(/Exit code:\s*(-?\d+)/i);
  const exitCode = exitMatch ? Number(exitMatch[1]) : null;
  const stderrIdx = raw.indexOf("--- STDERR ---");
  const outIdx = raw.indexOf("--- OUTPUT ---");
  const body = stderrIdx >= 0
    ? raw.slice(stderrIdx + 14)
    : (outIdx >= 0 ? raw.slice(outIdx + 14) : raw);
  const tailLines = body
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("[distilled") && !l.startsWith("CWD:") && !l.startsWith("Exit code:"));
  const tail = tailLines.slice(-2).join(" | ");
  const prefix = Number.isFinite(exitCode) ? `exit=${exitCode}` : "shell_error";
  const combined = tail ? `${prefix}: ${tail}` : prefix;
  return redactSecrets(combined).replace(/\s+/g, " ").trim().slice(0, 260);
}

export function extractToolErrorSummary(result, toolName = "") {
  const raw = result?.content?.find((p) => typeof p?.text === "string" && p.text.trim())?.text || "";
  if (!raw) return "tool returned isError=true";
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      let picked =
        parsed?.error ||
        parsed?.message ||
        parsed?.stderr_tail ||
        parsed?.stderr ||
        "";
      if (!picked && Array.isArray(parsed?.results)) {
        const failedItem = parsed.results.find((s) => s && (s.ok === false || s.error));
        if (failedItem) {
          const detail = failedItem.error || failedItem.output || "step failed";
          picked = `${failedItem.tool || "step"}: ${detail}`;
        }
      }
      if (!picked && Array.isArray(parsed?.steps)) {
        const failedStep = parsed.steps.find((s) => s && (s.ok === false || s.error));
        if (failedStep) picked = failedStep.error || failedStep.output || "step failed";
      }
      if (typeof parsed?.exit_code === "number" && parsed.exit_code !== 0) {
        const prefix = `exit=${parsed.exit_code}`;
        picked = picked ? `${prefix}: ${picked}` : prefix;
      }
      if (picked) {
        const clean = redactSecrets(String(picked)).replace(/\s+/g, " ").trim();
        return clean.slice(0, 260);
      }
    } catch {}
  }
  if (toolName === "run_shell") {
    return extractShellNonZeroSummary(trimmed);
  }
  return redactSecrets(trimmed).replace(/\s+/g, " ").slice(0, 260);
}

export function classifyToolOutcome(toolName, result, err = null) {
  if (err) {
    const msg = String(err?.message || err || "");
    if (/timed?\s*out|timeout/i.test(msg)) return { outcome: "error", error_kind: "timeout" };
    if (/ENOENT|not found|does not exist|no such file|unknown tool/i.test(msg)) return { outcome: "error", error_kind: "not_found" };
    if (/EACCES|EPERM|permission denied|outside allowed|not allowed/i.test(msg)) return { outcome: "error", error_kind: "permission" };
    if (/invalid arguments|validation|zod/i.test(msg)) return { outcome: "error", error_kind: "validation" };
    return { outcome: "error", error_kind: "runtime" };
  }
  if (!result?.isError) {
    return { outcome: "ok", error_kind: null };
  }
  const raw = result?.content?.find((p) => typeof p?.text === "string" && p.text.trim())?.text || "";
  const trimmed = raw.trim();
  let parsed = null;
  if (trimmed.startsWith("{")) {
    try { parsed = JSON.parse(trimmed); } catch {}
  }
  if (parsed?.guardrail_blocked === true) return { outcome: "blocked", error_kind: "guardrail" };
  if (parsed?.control_paused === true) return { outcome: "blocked", error_kind: "paused" };
  if (parsed?.pin_approval_required === true) return { outcome: "pending_approval", error_kind: "pin_required" };
  if (parsed?.handoff_required === true || parsed?.user_confirmed_required === true) {
    return { outcome: "pending_approval", error_kind: "approval_required" };
  }
  if (/\buser_confirmed\b|requires.*approval|awaiting.*approval|waiting.*approval/i.test(trimmed)) {
    return { outcome: "pending_approval", error_kind: "approval_required" };
  }
  if (/guardrail|blocked by safety|control_paused|currently paused/i.test(trimmed)) {
    return { outcome: "blocked", error_kind: "guardrail" };
  }
  if (toolName === "run_shell") {
    if (/\(timed out\)|timed?\s*out/i.test(trimmed)) return { outcome: "error", error_kind: "timeout" };
    if ((typeof parsed?.exit_code === "number" && parsed.exit_code !== 0) || /^Exit code:\s*-?[1-9]\d*/m.test(trimmed)) {
      return { outcome: "error", error_kind: "shell_nonzero" };
    }
  }
  if (toolName === "wait_for_task" && parsed?.kind === "shell" && parsed?.status === "failed") {
    return { outcome: "error", error_kind: "shell_nonzero" };
  }
  if (toolName === "edit_file" && /old_text|not found in|no match|ambiguous|multiple matches|mismatch/i.test(trimmed)) {
    return { outcome: "error", error_kind: "edit_mismatch" };
  }
  if (/ENOENT|not found|does not exist|no such file|unknown tool/i.test(trimmed)) {
    return { outcome: "error", error_kind: "not_found" };
  }
  if (/EACCES|EPERM|permission denied|outside allowed|not allowed|forbidden/i.test(trimmed)) {
    return { outcome: "error", error_kind: "permission" };
  }
  if (/invalid arguments|validation|zod|provide at least one|required/i.test(trimmed)) {
    return { outcome: "error", error_kind: "validation" };
  }
  if (/timed?\s*out|timeout/i.test(trimmed)) {
    return { outcome: "error", error_kind: "timeout" };
  }
  if (toolName === "do_all_process" || toolName === "batch_invoke") {
    return { outcome: "error", error_kind: "step_failed" };
  }
  return { outcome: "error", error_kind: "runtime" };
}

function extractBatchMeta(toolName, result) {
  if (toolName !== "do_all_process" && toolName !== "batch_invoke" && toolName !== "wait_for_task") {
    return {};
  }
  const raw = result?.content?.find((p) => typeof p?.text === "string" && p.text.trim())?.text || "";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return {};
  try {
    const parsed = JSON.parse(trimmed);
    if (toolName === "wait_for_task") {
      const polls = Number(parsed?.polls);
      return Number.isFinite(polls) && polls > 0 ? { polls } : {};
    }
    const steps = Number(parsed?.executed_steps ?? parsed?.total_calls ?? parsed?.results?.length ?? 0);
    const stepTools = Array.isArray(parsed?.results)
      ? (() => {
          const counts = new Map();
          for (const r of parsed.results) {
            const t = String(r?.tool || "").trim();
            if (t) counts.set(t, (counts.get(t) || 0) + 1);
          }
          return [...counts.entries()].map(([t, n]) => (n > 1 ? `${t}x${n}` : t)).slice(0, 8);
        })()
      : [];
    return {
      ...(Number.isFinite(steps) && steps > 0 ? { batch_steps: steps } : {}),
      ...(stepTools.length ? { step_tools: stepTools } : {}),
    };
  } catch {
    return {};
  }
}

export function withAudit(toolName, handler) {
  return async (args, extra) => {
    if (extra?.__suppressAudit === true) {
      return await handler(args, extra);
    }
    const start = Date.now();
    const eventId = `${start}-${Math.random().toString(36).slice(2, 7)}`;
    const caller = currentCaller();
    const callerName = callerLabel(caller);
    emitToolEvent({ id: eventId, tool: toolName, args, status: "running", elapsed_ms: 0, caller: callerName, client_id: caller.clientId || null });
    try {
      const result = await handler(args, extra);
      const durationMs = Date.now() - start;
      const responseChars = measureToolResultChars(result);
      const { outcome, error_kind } = classifyToolOutcome(toolName, result, null);
      const ok = outcome === "ok";
      const errorSummary = ok ? undefined : extractToolErrorSummary(result, toolName);
      const batchMeta = extractBatchMeta(toolName, result);
      const argsFingerprint = computeArgsFingerprint(toolName, args);
      let argsRawChars = 0;
      try { argsRawChars = args ? JSON.stringify(args).length : 0; } catch {}
      const govClientKey = resolveGovernanceClientKey(caller.clientId || callerName);
      const govMeta = consumeCallGovernanceMeta(govClientKey) || {};
      const subSteps =
        batchMeta.batch_steps ||
        (toolName === "batch_read_files" && Array.isArray(args?.files) ? args.files.length : 1);
      appendAuditLog({
        tool: toolName,
        args,
        args_fingerprint: argsFingerprint,
        args_raw_chars: argsRawChars,
        sub_steps: subSteps,
        ok,
        outcome,
        ...(error_kind ? { error_kind, error_category: error_kind } : {}),
        durationMs,
        response_chars: responseChars,
        caller: callerName,
        caller_detail: caller.detail || null,
        client_id: caller.clientId || null,
        ...batchMeta,
        ...(govMeta.stub_reason ? { stub_reason: govMeta.stub_reason } : {}),
        ...(typeof govMeta.dedup_saved_chars === "number" && govMeta.dedup_saved_chars > 0 ? { dedup_saved_chars: govMeta.dedup_saved_chars } : {}),
        ...(typeof govMeta.budget_stage === "number" ? { budget_stage: govMeta.budget_stage } : {}),
        ...(govMeta.force_reread ? { force_reread: true } : {}),
        ...(typeof govMeta.fanout_pool_used === "number" && govMeta.fanout_pool_used > 0 ? { fanout_pool_used: govMeta.fanout_pool_used } : {}),
        ...(typeof govMeta.failure_summary_chars === "number" && govMeta.failure_summary_chars > 0 ? { failure_summary_chars: govMeta.failure_summary_chars } : {}),
        ...(govMeta.shadow_batch_hit ? { shadow_batch_hit: true } : {}),
        ...(govMeta.node_eval_script ? { node_eval_script: true } : {}),
        ...(errorSummary ? { error: errorSummary } : {}),
      });
      emitToolEvent({
        id: eventId,
        tool: toolName,
        args,
        caller: callerName,
        caller_detail: caller.detail || null,
        client_id: caller.clientId || null,
        status: outcome,
        outcome,
        error_kind,
        elapsed_ms: durationMs,
        response_chars: responseChars,
        ...batchMeta,
        error: ok ? null : (errorSummary || null),
      });
      if (ok && MUTATING_FILE_TOOLS.has(toolName)) {
        emitWorkspaceChange({ tool: toolName, path: args?.path || "" });
      }
      return result;
    } catch (err) {
      const durationMs = Date.now() - start;
      const { outcome, error_kind } = classifyToolOutcome(toolName, null, err);
      const errMsg = redactSecrets(String(err?.message || err || "unknown error")).slice(0, 260);
      appendAuditLog({
        tool: toolName,
        args,
        ok: false,
        outcome,
        error_kind,
        durationMs,
        caller: callerName,
        caller_detail: caller.detail || null,
        client_id: caller.clientId || null,
        error: errMsg,
      });
      emitToolEvent({
        id: eventId,
        tool: toolName,
        args,
        caller: callerName,
        caller_detail: caller.detail || null,
        client_id: caller.clientId || null,
        status: outcome,
        outcome,
        error_kind,
        elapsed_ms: durationMs,
        error: errMsg,
      });
      throw err;
    }
  };
}
