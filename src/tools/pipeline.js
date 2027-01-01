import fs from "node:fs";
import { z } from "zod";
import { getEffectiveBudgetTier } from "../control.js";
import {
  MUTATING_TOOLS,
  checkBatchRepeat,
  checkWaitUnchangedStub,
  coalesceWaitTask,
  computeArgsFingerprint,
  getExplorationBudgetState,
  recordBatchExecution,
  resolveGovernanceClientKey,
  setCallGovernanceMeta,
} from "../exploration_governance.js";
import { textResult, resolveWorkspacePath } from "../utils.js";
import { spillOversizedOutput } from "../response_guard.js";
import { readWorkspaceStateSync } from "./workspace.js";

const MAX_PIPELINE_STEPS = 15;
const MAX_READ_CONCURRENCY = 4;
const DEFAULT_STEP_TIMEOUT_MS = 30_000;
const PATH_EXISTENCE_CHECK_TOOLS = new Set(["read_file", "edit_file", "rollback_file"]);
const DEFAULT_MAX_OUTPUT_CHARS = 2_500;
const PIPELINE_BUDGET_BY_TIER = {
  saver: { def: 6_000, hard: 6_000, perStep: 2_000, errorTotal: 2_200, errorPerStep: 600 },
  balanced: { def: 9_000, hard: 10_000, perStep: 3_000, errorTotal: 3_500, errorPerStep: 900 },
  full: { def: 14_000, hard: 18_000, perStep: 5_000, errorTotal: 6_000, errorPerStep: 1_500 },
};
const WAIT_COMPACT_THRESHOLD_CHARS = 3_000;
const SUMMARY_OUTPUT_CHARS = 320;
const SPILL_STEP_THRESHOLD_CHARS = 1_200;

function summarizeFailureOutput(rawOut, toolName, maxChars = 600) {
  const s = String(rawOut || "").trim();
  if (s.length <= maxChars) return s;
  const parsed = tryParseJson(s);
  if (parsed.ok && parsed.value && typeof parsed.value === "object" && !Array.isArray(parsed.value)) {
    const v = parsed.value;
    const picked = {};
    for (const k of ["ok", "error", "error_kind", "status", "exit_code", "task_id", "job_id", "message", "summary", "full_log_path", "full_output_path"]) {
      if (v[k] !== undefined && v[k] !== null && v[k] !== "") {
        picked[k] = typeof v[k] === "string" && v[k].length > 260 ? `${v[k].slice(0, 259)}…` : v[k];
      }
    }
    if (Object.keys(picked).length > 0) {
      const compact = JSON.stringify(picked);
      if (compact.length <= maxChars) return compact;
      return `${compact.slice(0, maxChars - 1)}…`;
    }
  }
  const lines = s.split("\n").map((l) => l.trim()).filter(Boolean);
  const header = lines.filter((l) => /^(Exit code:|Atomic preflight failed|Error\b|Tool error:|CWD:)/i.test(l)).slice(0, 2);
  const keyErrs = lines.filter((l) => /(?:Error|AssertionError|TypeError|SyntaxError|FAIL|failed|not found|mismatch|Edit #\d+|exit(?:=| code)|✗|✖|EACCES|ENOENT)/i.test(l) && !header.includes(l));
  const picked = [];
  for (const l of [...header, ...keyErrs.slice(-4)]) {
    if (!picked.includes(l)) picked.push(l);
  }
  if (picked.length < 2) {
    for (const l of lines.slice(-4)) {
      if (!picked.includes(l)) picked.push(l);
    }
  }
  const joined = picked.join("\n");
  if (joined.length <= maxChars) return joined;
  return `${joined.slice(0, maxChars - 1)}…`;
}

function extractConsumedStepRefs(steps) {
  const consumed = new Set();
  for (let i = 1; i < steps.length; i += 1) {
    let serialized = "";
    try {
      serialized = JSON.stringify(steps[i]?.args || {});
    } catch {
      continue;
    }
    STEP_REF_RE.lastIndex = 0;
    let m;
    while ((m = STEP_REF_RE.exec(serialized)) !== null) {
      consumed.add(String(m[1]));
    }
    STEP_REF_RE.lastIndex = 0;
  }
  return consumed;
}

function smartTruncateStepOutput(rawOut, toolName, cap) {
  let cut = cap;
  const lastNl = rawOut.lastIndexOf("\n", cap);
  if (lastNl > cap * 0.65) cut = lastNl;
  const kept = rawOut.slice(0, cut);
  let nextLineHint = "";
  if (toolName === "read_file" || toolName === "batch_read_files") {
    const m = kept.match(/(?:^|\n)(\d+):[^\n]*$/);
    if (m) nextLineHint = `; next_start_line=${Number(m[1]) + 1}`;
  }
  return { kept, omitted: rawOut.length - cut, nextLineHint };
}
const COMPACT_SUCCESS_TOOLS = new Set([
  "edit_file",
  "write_file",
  "apply_patch",
  "rollback_file",
  "diagnose_changes",
  "write_handoff",
  "run_shell",
  "run_background_shell",
  "stop_shell_job",
  "set_active_workspace",
  "open_terminal_session",
  "close_terminal_session",
  "send_terminal_command",
  "send_terminal_key",
  "queue_add",
  "queue_complete",
  "prompt_upsert",
  "prompt_delete",
  "folder_upsert",
  "folder_delete",
  "conv_organize",
  "conv_delete",
  "conv_export",
  "conv_open",
  "cooperation_sync",
  "set_clipboard",
  "send_notification",
  "open_app_or_path",
  "cancel_antigravity_task",
  "manage_antigravity_worktree",
  "start_desktop_task",
  "start_antigravity_task",
  "start_gemini_research",
]);

function summarizeStepConclusion(rawOut, maxChars = SUMMARY_OUTPUT_CHARS) {
  const s = String(rawOut || "").trim();
  if (s.length <= maxChars) return s;
  const parsed = tryParseJson(s);
  if (parsed.ok && parsed.value && typeof parsed.value === "object" && !Array.isArray(parsed.value)) {
    const v = parsed.value;
    const picked = {};
    for (const k of ["ok", "status", "task_id", "job_id", "exit_code", "count", "total", "added", "changed", "message", "summary", "error", "file_path", "export_path", "full_output_path"]) {
      if (v[k] !== undefined && v[k] !== null && v[k] !== "") picked[k] = v[k];
    }
    if (Object.keys(picked).length > 0) {
      const compact = JSON.stringify(picked);
      if (compact.length <= maxChars) return compact;
    }
  }
  const meaningful = s
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("[Write-Check]"))
    .slice(0, 4)
    .join(" | ");
  const candidate = meaningful || s;
  return candidate.length <= maxChars ? candidate : `${candidate.slice(0, maxChars - 1)}…`;
}

const FORBIDDEN_PATH_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const STEP_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const STEP_REF_RE = /\{\{\s*steps\.([A-Za-z0-9_-]+)(?:\.(text|json(?:\.[A-Za-z0-9_.-]+)?))?\s*\}\}/g;
const RAW_CONTENT_TOOLS = new Set([
  "read_file",
  "batch_read_files",
  "search_files",
  "find_symbol_refs",
  "file_outline",
  "project_tree",
  "get_repo_map",
  "read_handoff",
]);

function extractResultText(result) {
  if (!result || !Array.isArray(result.content)) return "";
  return result.content
    .map((item) => {
      if (item?.type === "text" && typeof item.text === "string") return item.text;
      if (item?.type === "image") return `[image:${item.mimeType || "binary"}]`;
      return JSON.stringify(item);
    })
    .join("\n");
}

function tryParseJson(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed || (!trimmed.startsWith("{") && !trimmed.startsWith("["))) return { ok: false, value: null };
  try {
    return { ok: true, value: JSON.parse(trimmed) };
  } catch {
    return { ok: false, value: null };
  }
}

function resolveDotPath(obj, dotPath) {
  if (!dotPath) return { found: true, value: obj };
  const parts = String(dotPath).split(".").filter(Boolean);
  let cur = obj;
  for (const seg of parts) {
    if (FORBIDDEN_PATH_KEYS.has(seg)) return { found: false, value: undefined };
    if (cur === null || cur === undefined || typeof cur !== "object") return { found: false, value: undefined };
    if (!Object.prototype.hasOwnProperty.call(cur, seg)) return { found: false, value: undefined };
    cur = cur[seg];
  }
  return { found: true, value: cur };
}

function resolveStepExpr(refKey, fieldSpec, stepMap) {
  const record = stepMap.get(String(refKey));
  if (!record) return { found: false, value: undefined };
  if (!fieldSpec || fieldSpec === "text") {
    return { found: true, value: record.rawText };
  }
  if (fieldSpec === "json") {
    return record.hasJson ? { found: true, value: record.json } : { found: false, value: undefined };
  }
  if (fieldSpec.startsWith("json.")) {
    if (!record.hasJson) return { found: false, value: undefined };
    return resolveDotPath(record.json, fieldSpec.slice(5));
  }
  return { found: false, value: undefined };
}

/**
 * Recursively interpolate `{{steps.<idOrIdx>[.text|.json[.path]]}}` in args.
 * Exact full-string matches preserve native JS types (objects/arrays/numbers);
 * embedded matches stringify non-strings. Collects unresolved refs for fail-fast.
 */
export function interpolateStepArgs(value, stepMap, unresolved = []) {
  if (typeof value === "string") {
    const exactMatch = value.match(/^\{\{\s*steps\.([A-Za-z0-9_-]+)(?:\.(text|json(?:\.[A-Za-z0-9_.-]+)?))?\s*\}\}$/);
    if (exactMatch) {
      const resolved = resolveStepExpr(exactMatch[1], exactMatch[2], stepMap);
      if (!resolved.found) {
        unresolved.push(value);
        return value;
      }
      return resolved.value;
    }
    return value.replace(STEP_REF_RE, (full, refKey, fieldSpec) => {
      const resolved = resolveStepExpr(refKey, fieldSpec, stepMap);
      if (!resolved.found) {
        unresolved.push(full);
        return full;
      }
      return typeof resolved.value === "string" ? resolved.value : JSON.stringify(resolved.value);
    });
  }
  if (Array.isArray(value)) {
    return value.map((item) => interpolateStepArgs(item, stepMap, unresolved));
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_PATH_KEYS.has(k)) continue;
      out[k] = interpolateStepArgs(v, stepMap, unresolved);
    }
    return out;
  }
  return value;
}

/**
 * Max-min water-filling char budget allocator:
 * Short outputs take only what they need and donate surplus to longer outputs.
 */
export function allocateWaterFillBudgets(lengths, totalBudget, perItemCap = Infinity) {
  const n = lengths.length;
  if (n === 0) return [];
  const capped = lengths.map((len) => Math.max(0, Math.min(len, perItemCap)));
  const totalDemand = capped.reduce((a, b) => a + b, 0);
  if (totalDemand <= totalBudget) return capped;

  const order = capped.map((demand, idx) => ({ idx, demand })).sort((a, b) => a.demand - b.demand);
  const alloc = new Array(n).fill(0);
  let remaining = Math.max(0, totalBudget);
  for (let i = 0; i < n; i += 1) {
    const leftCount = n - i;
    const fairShare = Math.floor(remaining / leftCount);
    const give = Math.min(order[i].demand, fairShare);
    alloc[order[i].idx] = give;
    remaining -= give;
  }
  return alloc;
}

/**
 * Register the `do_all_process` declarative batch-execution Harness tool
 * (evolved from `run_pipeline`). Every step delegates to the already-wrapped
 * tool handler from server.js, enforcing guardrails, emergency pause, PIN
 * approval, write footers, and audit logging per step with zero bypass.
 */
export function registerPipelineTools(server, { invokeTool, isToolEnabled, hasTool, validateToolArgs = null, freezeToolList = false }) {
  // ===== Unified Batch Execution Kernel helpers (shared by do_all_process & batch_invoke) =====
  const hasTemplateRef = (val) => {
    if (typeof val === "string") {
      STEP_REF_RE.lastIndex = 0;
      const hit = STEP_REF_RE.test(val);
      STEP_REF_RE.lastIndex = 0;
      return hit;
    }
    if (Array.isArray(val)) return val.some(hasTemplateRef);
    if (val && typeof val === "object") return Object.values(val).some(hasTemplateRef);
    return false;
  };

  const runWithConcurrencyLimit = async (items, limit, worker) => {
    const results = new Array(items.length);
    let nextIdx = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (nextIdx < items.length) {
        const cur = nextIdx;
        nextIdx += 1;
        results[cur] = await worker(items[cur], cur);
      }
    });
    await Promise.all(runners);
    return results;
  };

  const runWithStepTimeout = async (promiseFactory, timeoutMs) => {
    if (!timeoutMs || timeoutMs <= 0) return await promiseFactory();
    let timer = null;
    try {
      return await Promise.race([
        promiseFactory(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(`Step timed out after ${timeoutMs}ms`)), timeoutMs);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  const preflightBatchSteps = (items, { mode = "do_all", allowCrossGroup = true, parallel = false, forbiddenTools }) => {
    const errors = [];
    const seenIds = new Set();
    const declaredPriorIds = new Set();
    const activeWs = readWorkspaceStateSync()?.activeWorkspace || null;

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const stepNum = i + 1;
      const toolName = String(item?.tool || "").trim();
      const rawId = item?.id;
      const cleanId = rawId !== undefined && rawId !== "" ? String(rawId).trim() : "";

      if (mode === "do_all" && cleanId) {
        if (!STEP_ID_RE.test(cleanId) || /^\d+$/.test(cleanId) || FORBIDDEN_PATH_KEYS.has(cleanId) || seenIds.has(cleanId)) {
          errors.push(`Step #${stepNum}: invalid or duplicate id "${rawId}".`);
        }
        seenIds.add(cleanId);
      }

      if (forbiddenTools.has(toolName)) {
        errors.push(`Step #${stepNum} (${toolName}): Recursive call to "${toolName}" is not allowed.`);
        continue;
      }

      const allowed = allowCrossGroup
        ? (typeof hasTool === "function" ? hasTool(toolName) : isToolEnabled(toolName))
        : isToolEnabled(toolName);
      if (!allowed) {
        errors.push(`Step #${stepNum}: unknown or disabled tool "${toolName}".`);
        continue;
      }

      const argsObj = item?.args && typeof item.args === "object" ? item.args : {};
      // Check interpolation references in sequential do_all_process
      if (mode === "do_all") {
        let serialized = "";
        try { serialized = JSON.stringify(argsObj); } catch {}
        STEP_REF_RE.lastIndex = 0;
        let m;
        while ((m = STEP_REF_RE.exec(serialized)) !== null) {
          if (parallel) {
            errors.push(`Step #${stepNum} (${toolName}): parallel=true does not support {{steps...}} interpolation.`);
            break;
          }
          const refKey = String(m[1]);
          const isNumericIdx = /^\d+$/.test(refKey);
          const validRef = isNumericIdx ? (Number(refKey) >= 0 && Number(refKey) < i) : declaredPriorIds.has(refKey);
          if (!validRef) {
            errors.push(`Step #${stepNum} (${toolName}): unresolved interpolation reference "{{steps.${refKey}}}".`);
          }
        }
        STEP_REF_RE.lastIndex = 0;
      }

      // Schema validation (skip when args contain {{steps...}} templates that change type at runtime)
      if (typeof validateToolArgs === "function" && !hasTemplateRef(argsObj)) {
        const check = validateToolArgs(toolName, argsObj);
        if (check && check.ok === false) {
          errors.push(`Step #${stepNum} (${toolName}): ${check.error}`);
        }
      }

      // Path existence preflight for literal read/edit/rollback paths (only when real server validation is wired)
      if (typeof validateToolArgs === "function" && PATH_EXISTENCE_CHECK_TOOLS.has(toolName) && typeof argsObj.path === "string" && argsObj.path.trim() && !hasTemplateRef(argsObj.path)) {
        const earlierWritesSame = items.slice(0, i).some((prev) =>
          (prev.tool === "write_file" || prev.tool === "run_shell") &&
          (!prev.args?.path || prev.args.path === argsObj.path),
        );
        if (!earlierWritesSame) {
          try {
            const resolved = resolveWorkspacePath(argsObj.path, activeWs, { preferExisting: true });
            if (!fs.existsSync(resolved)) {
              errors.push(`Step #${stepNum} (${toolName}): file not found "${argsObj.path}".`);
            }
          } catch {}
        }
      }

      if (cleanId) declaredPriorIds.add(cleanId);
    }

    return errors;
  };

  const extractNormalizedResourceKeys = (item, activeWorkspace) => {
    const toolName = String(item?.tool || "").trim();
    if (toolName === "run_shell" || toolName === "run_background_shell") {
      return ["__shell_serial__"];
    }
    const args = item?.args && typeof item.args === "object" ? item.args : {};
    const rawPaths = [];
    if (typeof args.path === "string" && args.path.trim()) rawPaths.push(args.path.trim());
    if (Array.isArray(args.edits)) {
      for (const ed of args.edits) {
        if (typeof ed?.path === "string" && ed.path.trim()) rawPaths.push(ed.path.trim());
      }
    }
    if (Array.isArray(args.files)) {
      for (const f of args.files) {
        const p = typeof f === "string" ? f : f?.path;
        if (typeof p === "string" && p.trim()) rawPaths.push(p.trim());
      }
    }
    const keySet = new Set();
    for (const rp of rawPaths) {
      try {
        const resolved = resolveWorkspacePath(rp, activeWorkspace);
        keySet.add(`file:${resolved}`);
      } catch {
        keySet.add(`file:${rp}`);
      }
    }
    if (keySet.size > 0) return [...keySet];
    return MUTATING_TOOLS.has(toolName) ? [`mut:${toolName}`] : [];
  };

  /**
   * Partition parallel calls by read/write classification & normalized resource keys:
   * - Independent read-only calls run concurrently up to MAX_READ_CONCURRENCY (4)
   * - Calls touching any mutated file path (including multi-file edit_file and
   *   reads/writes on the same file) chain in original call order per normalized path
   * - run_shell / run_background_shell run serially
   */
  const executeClassifiedParallel = async (items, runOne) => {
    const results = new Array(items.length);
    const activeWorkspace = readWorkspaceStateSync()?.activeWorkspace || "";
    const meta = items.map((item, idx) => {
      const toolName = String(item?.tool || "").trim();
      const isMutating = MUTATING_TOOLS.has(toolName);
      const keys = extractNormalizedResourceKeys(item, activeWorkspace);
      return { item, idx, isMutating, keys };
    });

    const writtenResourceKeys = new Set();
    for (const m of meta) {
      if (m.isMutating) {
        for (const k of m.keys) writtenResourceKeys.add(k);
      }
    }

    const pureReadTasks = [];
    const resourceTails = new Map(); // normalizedResourceKey -> Promise<void>
    const chainedPromises = [];

    for (const m of meta) {
      const touchesWritten = m.keys.some((k) => writtenResourceKeys.has(k));
      if (!m.isMutating && !touchesWritten) {
        pureReadTasks.push({ item: m.item, idx: m.idx });
        continue;
      }
      const lockKeys = m.isMutating
        ? (m.keys.length > 0 ? m.keys : [`mut:${String(m.item?.tool || "")}`])
        : m.keys.filter((k) => writtenResourceKeys.has(k));
      const deps = lockKeys.map((k) => resourceTails.get(k)).filter(Boolean);
      const taskPromise = (deps.length > 0 ? Promise.all(deps) : Promise.resolve())
        .then(async () => {
          results[m.idx] = await runOne(m.item, m.idx);
        })
        .catch(() => {
          // runOne catches tool errors; keep dependency chain alive
        });
      for (const k of lockKeys) {
        resourceTails.set(k, taskPromise);
      }
      chainedPromises.push(taskPromise);
    }

    const readPromise = runWithConcurrencyLimit(pureReadTasks, MAX_READ_CONCURRENCY, async ({ item, idx }) => {
      results[idx] = await runOne(item, idx);
    });

    await Promise.all([readPromise, ...chainedPromises]);
    return results;
  };

  server.tool(
    "do_all_process",
    "Run 1-15 MCP tools in 1 round-trip (sequential w/ {{steps.<id>.text|json.a}} or parallel=true; cross-group allowed). Do: bundle edit->diagnose->verify; Don't: 3 separate calls.",
    {
      steps: z
        .array(
          z.object({
            id: z.string().optional(),
            tool: z.string().min(1),
            args: z.record(z.string(), z.any()).optional().default({}),
            return_output: z.enum(["always", "on_error", "summary"]).optional(),
            continue_on_error: z.boolean().optional().default(false),
          }),
        )
        .min(1)
        .max(MAX_PIPELINE_STEPS),
      parallel: z.boolean().optional().default(false),
      stop_on_error: z.boolean().optional().default(true),
      max_output_chars_per_step: z.number().int().min(200).max(20_000).optional().default(DEFAULT_MAX_OUTPUT_CHARS),
      max_total_chars: z.number().int().min(1000).max(20_000).optional(),
      allow_cross_group: z.boolean().optional().default(true),
      confirm_repeat: z.boolean().optional(),
      force_reread: z.boolean().optional(),
    },
    {
      // Inner steps still enforce per-tool pause/PIN/guardrails; outer hint
      // must declare readOnlyHint=false because pipelines can invoke write/shell tools.
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    async (
      {
        steps,
        parallel = false,
        stop_on_error = true,
        max_output_chars_per_step = DEFAULT_MAX_OUTPUT_CHARS,
        max_total_chars,
        allow_cross_group = true,
        confirm_repeat = false,
        force_reread = false,
      },
      extra,
    ) => {
      const startedAt = Date.now();
      const DO_ALL_FORBIDDEN = new Set(["do_all_process", "run_pipeline", "invoke_tool", "batch_invoke"]);

      // Design D (P1): Full preflight validation before executing any step
      const preflightErrors = preflightBatchSteps(steps, {
        mode: "do_all",
        allowCrossGroup: allow_cross_group,
        parallel,
        forbiddenTools: DO_ALL_FORBIDDEN,
      });
      if (preflightErrors.length > 0) {
        return textResult(
          JSON.stringify({
            ok: false,
            preflight_failed: true,
            executed_steps: 0,
            total_steps: steps.length,
            error: preflightErrors.slice(0, 5).join(" | "),
            errors: preflightErrors.slice(0, 8),
          }),
          true,
        );
      }

      // Design A: batch duplicate guard (write confirmation / read stub)
      const callerKey = resolveGovernanceClientKey();
      const hasWriteSteps = steps.some((s) => MUTATING_TOOLS.has(String(s.tool || "").trim()));
      const batchFp = computeArgsFingerprint("do_all_process", { steps, parallel, stop_on_error });
      const repeatCheck = checkBatchRepeat({
        clientKey: callerKey,
        toolName: "do_all_process",
        fingerprint: batchFp,
        hasWriteSteps,
        confirmRepeat: Boolean(confirm_repeat),
        forceReread: Boolean(force_reread),
        nowMs: startedAt,
      });
      if (repeatCheck.action === "confirm_required") {
        setCallGovernanceMeta(callerKey, { stub_reason: repeatCheck.reason });
        return textResult(repeatCheck.message, true);
      }
      if (repeatCheck.action === "stub") {
        setCallGovernanceMeta(callerKey, { stub_reason: repeatCheck.reason, dedup_saved_chars: repeatCheck.savedChars });
        return textResult(repeatCheck.stub);
      }

      const tierBudget = PIPELINE_BUDGET_BY_TIER[getEffectiveBudgetTier()] || PIPELINE_BUDGET_BY_TIER.saver;
      const bState = getExplorationBudgetState(callerKey, { nowMs: startedAt });
      const stageCap = bState.enabled && bState.stage > 0 && !hasWriteSteps ? bState.stageCap : Infinity;
      const preStepBudget = Math.max(400, Math.floor(Math.min(max_total_chars ?? tierBudget.def, tierBudget.hard, stageCap) / Math.max(1, steps.length)));

      const stepMap = new Map();
      const rawResults = [];
      let failedSteps = 0;
      let stoppedEarly = false;
      let pausedForHandoff = false;

      const consumedRefs = parallel ? new Set() : extractConsumedStepRefs(steps);
      const resolveReturnMode = (step, toolName, ok, idx, stepId) => {
        if (!ok) return "error_summary";
        if (step.return_output) return step.return_output;
        if (COMPACT_SUCCESS_TOOLS.has(toolName)) return "summary";
        // Sequential intermediate steps auto-summarize so multi-step pipelines don't echo raw intermediate blobs
        if (!parallel && idx < steps.length - 1) {
          if (consumedRefs.has(String(idx)) || (stepId && consumedRefs.has(stepId))) {
            return "summary";
          }
          if (!RAW_CONTENT_TOOLS.has(toolName)) {
            return "summary";
          }
        }
        return "always";
      };

      const executeOneStep = async (step, i) => {
        const stepNum = i + 1;
        const stepId = step.id ? String(step.id).trim() : undefined;
        const toolName = String(step.tool || "").trim();
        const stepStart = Date.now();

        const unresolved = [];
        const resolvedArgs = parallel
          ? (step.args && typeof step.args === "object" ? step.args : {})
          : interpolateStepArgs(
              step.args && typeof step.args === "object" ? step.args : {},
              stepMap,
              unresolved,
            );
        if (unresolved.length > 0) {
          return {
            step: stepNum,
            ...(stepId ? { id: stepId } : {}),
            tool: toolName,
            ok: false,
            duration_ms: Date.now() - stepStart,
            rawOut: `Unresolved step interpolation reference(s): ${unresolved.slice(0, 5).join(", ")}`,
            returnMode: "error_summary",
            handoffRequired: false,
          };
        }

        try {
          const innerExtra = extra && typeof extra === "object"
            ? { ...extra, __inPipeline: true, __suppressAudit: true, __suppressBudgetRecord: true, __stepBudgetChars: preStepBudget }
            : { __inPipeline: true, __suppressAudit: true, __suppressBudgetRecord: true, __stepBudgetChars: preStepBudget };
          const res = await runWithStepTimeout(() => invokeTool(toolName, resolvedArgs, innerExtra), DEFAULT_STEP_TIMEOUT_MS);
          const rawOut = extractResultText(res);
          const parsed = tryParseJson(rawOut);

          let ok = !res?.isError;
          let handoffRequired = false;
          if (parsed.ok && parsed.value && typeof parsed.value === "object" && !Array.isArray(parsed.value)) {
            if (parsed.value.handoff_required === true || parsed.value.handoffRequired === true) {
              handoffRequired = true;
            }
            if (!RAW_CONTENT_TOOLS.has(toolName)) {
              if (parsed.value.ok === false || parsed.value.allPassed === false) {
                ok = false;
              }
            }
          }

          if (!parallel) {
            const record = { rawText: rawOut, hasJson: parsed.ok, json: parsed.value };
            stepMap.set(String(i), record);
            if (stepId) stepMap.set(stepId, record);
          }

          return {
            step: stepNum,
            ...(stepId ? { id: stepId } : {}),
            tool: toolName,
            ok,
            duration_ms: Date.now() - stepStart,
            rawOut,
            returnMode: resolveReturnMode(step, toolName, ok, i, stepId),
            handoffRequired,
          };
        } catch (err) {
          const msg = err?.message || String(err);
          if (!parallel) {
            const record = { rawText: msg, hasJson: false, json: null };
            stepMap.set(String(i), record);
            if (stepId) stepMap.set(stepId, record);
          }
          return {
            step: stepNum,
            ...(stepId ? { id: stepId } : {}),
            tool: toolName,
            ok: false,
            duration_ms: Date.now() - stepStart,
            rawOut: msg,
            returnMode: "error_summary",
            handoffRequired: false,
          };
        }
      };

      if (parallel) {
        const parallelResults = await executeClassifiedParallel(steps, executeOneStep);
        for (const r of parallelResults) {
          if (!r.ok) failedSteps += 1;
          if (r.handoffRequired) pausedForHandoff = true;
          rawResults.push(r);
        }
      } else {
        for (let i = 0; i < steps.length; i += 1) {
          if (extra?.signal?.aborted) {
            stoppedEarly = true;
            break;
          }
          const r = await executeOneStep(steps[i], i);
          if (!r.ok) failedSteps += 1;
          rawResults.push(r);
          if (r.handoffRequired) {
            pausedForHandoff = true;
            stoppedEarly = i < steps.length - 1;
            break;
          }
          if (!r.ok && stop_on_error && !steps[i].continue_on_error) {
            stoppedEarly = i < steps.length - 1;
            break;
          }
        }
      }

      const baseMaxTotal = Math.min(max_total_chars ?? tierBudget.def, tierBudget.hard, stageCap);
      const effectiveMaxTotal = failedSteps > 0 ? Math.min(baseMaxTotal, tierBudget.errorTotal) : baseMaxTotal;
      const effectivePerStep = Math.min(max_output_chars_per_step ?? tierBudget.perStep, tierBudget.perStep);
      // Account for JSON envelope keys, metadata, and JSON escaping overhead inside total budget
      const envelopeReserve = 240 + rawResults.length * 170;
      const contentBudget = Math.max(400, Math.floor((effectiveMaxTotal - envelopeReserve) * 0.85));

      // When the pipeline failed, compact preceding succeeded steps to concise summaries
      // so failed turns never dump large prior read blobs into cloud history.
      const effectiveModes = rawResults.map((r) => {
        if (!r.ok) return "error_summary";
        if (failedSteps > 0 && r.returnMode === "always") return "summary";
        return r.returnMode;
      });

      // Max-min water-filling char budget across steps that emit output
      const fullStepIndices = [];
      const fullStepLengths = [];
      for (let i = 0; i < rawResults.length; i += 1) {
        const r = rawResults[i];
        const mode = effectiveModes[i];
        if (mode === "on_error") continue;
        const desiredLen =
          mode === "error_summary"
            ? Math.min(r.rawOut.length, tierBudget.errorPerStep)
            : mode === "summary"
              ? Math.min(r.rawOut.length, failedSteps > 0 ? 180 : SUMMARY_OUTPUT_CHARS)
              : r.rawOut.length;
        fullStepIndices.push(i);
        fullStepLengths.push(desiredLen);
      }
      const allocated = allocateWaterFillBudgets(fullStepLengths, contentBudget, effectivePerStep);
      const budgetByIdx = new Map();
      for (let k = 0; k < fullStepIndices.length; k += 1) {
        budgetByIdx.set(fullStepIndices[k], allocated[k]);
      }

      const results = rawResults.map((r, idx) => {
        const mode = effectiveModes[idx];
        let output;
        let truncated = false;
        let omittedChars = 0;
        let fullOutputPath = null;
        if (mode === "on_error") {
          output = `(ok; omitted ${r.rawOut.length} chars)`;
        } else if (mode === "error_summary") {
          const errCap = Math.min(tierBudget.errorPerStep, Math.max(200, budgetByIdx.get(idx) ?? tierBudget.errorPerStep));
          if (r.rawOut.length > errCap) {
            truncated = true;
            const summary = summarizeFailureOutput(r.rawOut, r.tool, errCap);
            omittedChars = Math.max(0, r.rawOut.length - summary.length);
            fullOutputPath = spillOversizedOutput(`step_err_${r.tool}`, r.rawOut);
            const pathHint = fullOutputPath ? `; full_output_path=${fullOutputPath}` : "";
            output = `${summary}\n... [error summarized; omitted ${omittedChars} chars${pathHint}]`;
          } else {
            output = r.rawOut;
          }
        } else if (mode === "summary" && r.rawOut.length > (failedSteps > 0 ? 180 : SUMMARY_OUTPUT_CHARS)) {
          const sumCap = failedSteps > 0 ? 180 : SUMMARY_OUTPUT_CHARS;
          truncated = true;
          const summary = summarizeStepConclusion(r.rawOut, sumCap);
          omittedChars = Math.max(0, r.rawOut.length - summary.length);
          if (r.rawOut.length > SPILL_STEP_THRESHOLD_CHARS) {
            fullOutputPath = spillOversizedOutput(`step_${r.tool}`, r.rawOut);
          }
          const pathHint = fullOutputPath ? `; full_output_path=${fullOutputPath}` : "";
          output = `${summary}\n... [summarized; omitted ${omittedChars} chars${pathHint}]`;
        } else {
          const cap = Math.max(120, budgetByIdx.get(idx) ?? effectivePerStep);
          if (r.rawOut.length > cap) {
            truncated = true;
            const smart = smartTruncateStepOutput(r.rawOut, r.tool, cap);
            omittedChars = smart.omitted;
            if (r.rawOut.length > SPILL_STEP_THRESHOLD_CHARS) {
              fullOutputPath = spillOversizedOutput(`step_${r.tool}`, r.rawOut);
            }
            const pathHint = fullOutputPath ? `; inspect ${fullOutputPath} via read_file` : `; pass tighter start_line/end_line`;
            output = `${smart.kept}\n... [truncated ${omittedChars} chars${smart.nextLineHint}${pathHint}]`;
          } else {
            output = r.rawOut;
          }
        }
        return {
          step: r.step,
          ...(r.id ? { id: r.id } : {}),
          tool: r.tool,
          ok: r.ok,
          duration_ms: r.duration_ms,
          output,
          truncated,
          ...(omittedChars > 0 ? { omitted_chars: omittedChars } : {}),
          ...(fullOutputPath ? { full_output_path: fullOutputPath } : {}),
          ...(r.handoffRequired ? { handoff_required: true } : {}),
        };
      });

      const payload = {
        ok: failedSteps === 0,
        parallel,
        total_steps: steps.length,
        executed_steps: results.length,
        failed_steps: failedSteps,
        stopped_early: stoppedEarly,
        ...(pausedForHandoff ? { paused_for_handoff: true, handoff_required: true } : {}),
        duration_ms: Date.now() - startedAt,
        results,
      };
      const serializedPayload = JSON.stringify(payload);
      recordBatchExecution({
        clientKey: callerKey,
        toolName: "do_all_process",
        fingerprint: batchFp,
        hasWriteSteps,
        rawChars: serializedPayload.length,
        ok: failedSteps === 0,
        nowMs: Date.now(),
      });
      return textResult(serializedPayload, failedSteps > 0);
    },
  );

  // ===== batch_invoke: unified batch kernel with read/write classification, preflight, and partial success =====
  const MAX_BATCH_CALLS = 20;
  const BATCH_FORBIDDEN_TOOLS = new Set(["batch_invoke", "do_all_process", "run_pipeline"]);

  server.tool(
    "batch_invoke",
    "Run 1-20 independent MCP calls in 1 round-trip (reads parallel<=4, writes serialized). Do: batch reads/searches; Don't: loop read_file.",
    {
      calls: z
        .array(
          z.object({
            id: z.string().min(1).max(64).optional(),
            tool: z.string().min(1),
            args: z.record(z.any()).optional().default({}),
          }),
        )
        .min(1)
        .max(MAX_BATCH_CALLS),
      parallel: z.boolean().optional().default(true),
      stop_on_error: z.boolean().optional().default(false),
      max_total_chars: z.number().int().min(500).max(18_000).optional(),
      confirm_repeat: z.boolean().optional(),
      force_reread: z.boolean().optional(),
    },
    {
      // Accurate metadata: batch_invoke can invoke mutating tools; server.js delegates
      // pause/PIN enforcement to each inner tool's wrapped handler so pure-read batches stay unblocked.
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    async ({ calls, parallel = true, stop_on_error = false, max_total_chars, confirm_repeat = false, force_reread = false }, extra) => {
      const startedAt = Date.now();

      // Preflight validation (tool existence, recursion, schema, path existence)
      const preflightErrors = preflightBatchSteps(calls, {
        mode: "batch",
        allowCrossGroup: true,
        parallel,
        forbiddenTools: BATCH_FORBIDDEN_TOOLS,
      });
      if (preflightErrors.length > 0) {
        return textResult(
          JSON.stringify({
            ok: false,
            preflight_failed: true,
            total: calls.length,
            executed: 0,
            failed: calls.length,
            error: preflightErrors.slice(0, 5).join(" | "),
            results: [{ index: 0, tool: calls[0]?.tool || "", ok: false, output: preflightErrors[0] }],
          }),
          true,
        );
      }

      // Design A: batch duplicate guard (write confirmation / read stub)
      const callerKey = resolveGovernanceClientKey();
      const hasWriteSteps = calls.some((c) => MUTATING_TOOLS.has(String(c.tool || "").trim()));
      const batchFp = computeArgsFingerprint("batch_invoke", { calls, parallel, stop_on_error });
      const repeatCheck = checkBatchRepeat({
        clientKey: callerKey,
        toolName: "batch_invoke",
        fingerprint: batchFp,
        hasWriteSteps,
        confirmRepeat: Boolean(confirm_repeat),
        forceReread: Boolean(force_reread),
        nowMs: startedAt,
      });
      if (repeatCheck.action === "confirm_required") {
        setCallGovernanceMeta(callerKey, { stub_reason: repeatCheck.reason });
        return textResult(repeatCheck.message, true);
      }
      if (repeatCheck.action === "stub") {
        setCallGovernanceMeta(callerKey, { stub_reason: repeatCheck.reason, dedup_saved_chars: repeatCheck.savedChars });
        return textResult(repeatCheck.stub);
      }

      const tierBudget = PIPELINE_BUDGET_BY_TIER[getEffectiveBudgetTier()] || PIPELINE_BUDGET_BY_TIER.saver;
      const bState = getExplorationBudgetState(callerKey, { nowMs: startedAt });
      const stageCap = bState.enabled && bState.stage > 0 && !hasWriteSteps ? bState.stageCap : Infinity;
      const baseBatchBudget = Math.min(max_total_chars ?? tierBudget.def, tierBudget.hard, stageCap);
      const preStepBudget = Math.max(400, Math.floor(baseBatchBudget / Math.max(1, calls.length)));

      const innerBatchExtra = extra && typeof extra === "object"
        ? { ...extra, __inPipeline: true, __suppressAudit: true, __suppressBudgetRecord: true, __stepBudgetChars: preStepBudget }
        : { __inPipeline: true, __suppressAudit: true, __suppressBudgetRecord: true, __stepBudgetChars: preStepBudget };
      const runOne = async (call, index) => {
        const t0 = Date.now();
        const toolName = String(call.tool || "").trim();
        try {
          const res = await runWithStepTimeout(() => invokeTool(toolName, call.args || {}, innerBatchExtra), DEFAULT_STEP_TIMEOUT_MS);
          const rawOut = extractResultText(res);
          const isErr = Boolean(res?.isError);
          return {
            index,
            ...(call.id ? { id: call.id } : {}),
            tool: toolName,
            ok: !isErr,
            duration_ms: Date.now() - t0,
            rawOut,
            parsed: tryParseJson(rawOut),
          };
        } catch (err) {
          return {
            index,
            ...(call.id ? { id: call.id } : {}),
            tool: toolName,
            ok: false,
            duration_ms: Date.now() - t0,
            rawOut: `Tool error: ${err?.message || String(err)}`,
            parsed: { ok: false, value: null },
          };
        }
      };

      const rawItems = [];
      let stoppedEarly = false;
      if (parallel) {
        const settled = await executeClassifiedParallel(calls, runOne);
        rawItems.push(...settled);
      } else {
        for (let i = 0; i < calls.length; i += 1) {
          const item = await runOne(calls[i], i);
          rawItems.push(item);
          if (!item.ok && stop_on_error) {
            stoppedEarly = true;
            break;
          }
        }
      }

      const failedCount = rawItems.filter((r) => !r.ok).length;
      const effectiveBatchBudget =
        failedCount === rawItems.length
          ? Math.min(baseBatchBudget, tierBudget.errorTotal)
          : failedCount > 0
            ? Math.min(baseBatchBudget, Math.round(tierBudget.hard * 0.75))
            : baseBatchBudget;
      const envelopeReserve = 200 + rawItems.length * 120;
      const contentBudget = Math.max(400, Math.floor((effectiveBatchBudget - envelopeReserve) * 0.85));
      const budgets = allocateWaterFillBudgets(
        rawItems.map((r) => (!r.ok ? Math.min(r.rawOut.length, tierBudget.errorPerStep) : r.rawOut.length)),
        contentBudget,
        tierBudget.perStep,
      );
      let failed = 0;
      const results = rawItems.map((r, i) => {
        if (!r.ok) failed += 1;
        const cap = !r.ok
          ? Math.min(tierBudget.errorPerStep, Math.max(180, budgets[i] ?? tierBudget.errorPerStep))
          : Math.max(120, budgets[i] ?? tierBudget.perStep);
        const truncated = r.rawOut.length > cap;
        let fullOutputPath = null;
        let output = r.rawOut;
        if (truncated) {
          if (!r.ok) {
            const summary = summarizeFailureOutput(r.rawOut, r.tool, cap);
            fullOutputPath = spillOversizedOutput(`batch_err_${r.tool}`, r.rawOut);
            const pathHint = fullOutputPath ? `; full_output_path=${fullOutputPath}` : "";
            output = `${summary}\n... [error summarized; omitted ${Math.max(0, r.rawOut.length - summary.length)} chars${pathHint}]`;
          } else {
            const smart = smartTruncateStepOutput(r.rawOut, r.tool, cap);
            if (r.rawOut.length > SPILL_STEP_THRESHOLD_CHARS) {
              fullOutputPath = spillOversizedOutput(`batch_${r.tool}`, r.rawOut);
            }
            const pathHint = fullOutputPath ? `; full_output_path=${fullOutputPath}` : "";
            output = `${smart.kept}\n... [truncated ${smart.omitted} chars${smart.nextLineHint}${pathHint}]`;
          }
        }
        return {
          ...(r.id ? { id: r.id } : { index: r.index }),
          tool: r.tool,
          ok: r.ok,
          ...(truncated ? { truncated: true } : {}),
          ...(fullOutputPath ? { full_output_path: fullOutputPath } : {}),
          ...(!truncated && r.parsed.ok ? { json: r.parsed.value } : { output }),
        };
      });

      const succeeded = results.length - failed;
      const allFailed = failed > 0 && succeeded === 0;
      const partialFailure = failed > 0 && succeeded > 0;
      const outPayload = JSON.stringify({
        ok: !allFailed,
        ...(partialFailure ? { partial_failure: true } : {}),
        mode: parallel ? "parallel" : "sequential",
        total: calls.length,
        executed: results.length,
        succeeded,
        failed,
        ...(stoppedEarly ? { stopped_early: true } : {}),
        duration_ms: Date.now() - startedAt,
        results,
      });
      recordBatchExecution({
        clientKey: callerKey,
        toolName: "batch_invoke",
        fingerprint: batchFp,
        hasWriteSteps,
        rawChars: outPayload.length,
        ok: failed === 0,
        nowMs: Date.now(),
      });
      return textResult(outPayload, allFailed);
    },
  );

  // ===== wait_for_task: unified waiter replacing manual polling loops =====
  const WAIT_TERMINAL_STATES = new Set([
    "completed",
    "done",
    "succeeded",
    "success",
    "failed",
    "error",
    "cancelled",
    "canceled",
    "exited",
    "stopped",
    "timeout",
    "timed_out",
    "not_found",
  ]);

  function resolveWaitTool(kind, taskId) {
    if (kind === "shell") return { kind: "shell", tool: "read_shell_job", args: { job_id: taskId } };
    if (kind === "local_agent") return { kind: "local_agent", tool: "get_local_agent_task", args: { task_id: taskId } };
    if (kind === "desktop") return { kind: "desktop", tool: "get_desktop_task_status", args: { task_id: taskId } };
    if (kind === "antigravity") return { kind: "antigravity", tool: "get_antigravity_task_status", args: { task_id: taskId } };
    if (kind === "research") return { kind: "research", tool: "get_research_job", args: { id: taskId } };
    // Auto-detect from common ID prefixes
    const id = String(taskId || "");
    if (/^job[-_]/i.test(id) || /^sh[-_]/i.test(id)) return { kind: "shell", tool: "read_shell_job", args: { job_id: id } };
    if (/^desk(?:top)?[-_]/i.test(id)) return { kind: "desktop", tool: "get_desktop_task_status", args: { task_id: id } };
    if (/^agy[-_]/i.test(id)) return { kind: "antigravity", tool: "get_antigravity_task_status", args: { task_id: id } };
    if (/^res[-_]/i.test(id) || /^research[-_]/i.test(id)) return { kind: "research", tool: "get_research_job", args: { id } };
    return { kind: "local_agent", tool: "get_local_agent_task", args: { task_id: id } };
  }

  function extractTaskState(parsedObj) {
    if (!parsedObj || typeof parsedObj !== "object") return { status: "unknown", terminal: false };
    const status = String(
      parsedObj.status ?? parsedObj.state ?? parsedObj.job?.status ?? parsedObj.task?.status ?? "",
    ).trim().toLowerCase();
    const runningExplicit = parsedObj.running === false || parsedObj.done === true || parsedObj.finished === true;
    const terminal = Boolean(runningExplicit || (status && WAIT_TERMINAL_STATES.has(status)) || parsedObj.ok === false && /not found/i.test(String(parsedObj.error || "")));
    return { status: status || (runningExplicit ? "completed" : "running"), terminal };
  }

  server.tool(
    "wait_for_task",
    "Wait server-side for shell/desktop/agy/research task in 1 call. Do: wait_for_task(id); Don't: poll get_*_status in a loop.",
    {
      task_id: z.string().min(1),
      kind: z.enum(["auto", "shell", "local_agent", "desktop", "antigravity", "research"]).optional().default("auto"),
      timeout_seconds: z.number().min(0.1).max(60).optional().default(15),
      poll_interval_ms: z.number().int().min(50).max(5000).optional().default(1000),
    },
    {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async ({ task_id, kind = "auto", timeout_seconds = 15, poll_interval_ms = 1000 }, extra) => {
      const callerKey = resolveGovernanceClientKey();
      const spec = resolveWaitTool(kind, task_id);
      if (typeof hasTool === "function" && !hasTool(spec.tool)) {
        return textResult(
          JSON.stringify({ ok: false, error: `Status tool '${spec.tool}' is not registered`, kind: spec.kind, task_id }),
          true,
        );
      }

      const waitKey = `${callerKey}|${spec.kind}|${task_id}`;
      return coalesceWaitTask(waitKey, async () => {
        const startedAt = Date.now();
        const effectiveTimeoutSec = Math.min(timeout_seconds, 60);
        const deadline = startedAt + Math.round(effectiveTimeoutSec * 1000);

        let polls = 0;
        let lastText = "";
        let lastJson = null;
        let lastStatus = "running";
        let reachedTerminal = false;
        const pollExtra = extra && typeof extra === "object"
          ? { ...extra, __inPipeline: true, __suppressAudit: true, __suppressBudgetRecord: true }
          : { __inPipeline: true, __suppressAudit: true, __suppressBudgetRecord: true };

        while (true) {
          if (extra?.signal?.aborted) break;
          polls += 1;
          const res = await invokeTool(spec.tool, spec.args, pollExtra);
          lastText = extractResultText(res);
          const parsed = tryParseJson(lastText);
          lastJson = parsed.ok ? parsed.value : null;
          const stateInfo = extractTaskState(lastJson);
          lastStatus = stateInfo.status;
          if (stateInfo.terminal || res?.isError) {
            reachedTerminal = true;
            break;
          }
          const remainingMs = deadline - Date.now();
          if (remainingMs <= 0) break;
          await new Promise((r) => setTimeout(r, Math.min(poll_interval_ms, remainingMs)));
        }

        const timedOut = !reachedTerminal;
        const isFailure = ["failed", "error", "cancelled", "canceled", "not_found", "timeout", "timed_out"].includes(lastStatus);

        // Design A & D: if task status is unchanged across repeated wait_for_task polls, return <=200 char minimal status
        const unchangedStub = checkWaitUnchangedStub({
          clientKey: callerKey,
          taskId: task_id,
          status: lastStatus,
          timedOut,
          rawChars: lastText.length,
          nowMs: Date.now(),
        });
        if (unchangedStub) {
          setCallGovernanceMeta(callerKey, {
            stub_reason: unchangedStub.reason,
            dedup_saved_chars: unchangedStub.savedChars,
          });
          return textResult(unchangedStub.stub, false);
        }

        let compactPayload = {};
        if (lastJson) {
          const serialized = JSON.stringify(lastJson);
          const mustSummarizeFailure = isFailure && serialized.length > 900;
          if (!mustSummarizeFailure && serialized.length <= WAIT_COMPACT_THRESHOLD_CHARS) {
            compactPayload = { json: lastJson };
          } else {
            const fullOutputPath = lastJson.full_log_path || lastJson.full_output_path || lastJson.log_path || spillOversizedOutput(`wait_${spec.kind}`, serialized);
            const rawBody = String(lastJson.response || lastJson.output_tail || lastJson.output || lastJson.result_markdown || lastJson.result || lastJson.error || "");
            const tailLimit = isFailure ? 600 : 1_400;
            compactPayload = {
              truncated: true,
              ...(fullOutputPath ? { full_output_path: fullOutputPath } : {}),
              summary: {
                ...(lastJson.exit_code !== undefined ? { exit_code: lastJson.exit_code } : {}),
                ...(lastJson.error ? { error: String(lastJson.error).slice(0, 300) } : {}),
                ...(rawBody ? { tail: rawBody.length > tailLimit ? rawBody.slice(-tailLimit) : rawBody } : { head: serialized.slice(0, 600) }),
              },
              hint: fullOutputPath ? `Full task result saved to ${fullOutputPath}; inspect via read_file(start_line/end_line/filter).` : "Result summarized; call the underlying status tool with tighter range if needed.",
            };
          }
        } else if (isFailure && lastText.length > 800) {
          const fullOutputPath = spillOversizedOutput(`wait_${spec.kind}`, lastText);
          const summary = summarizeFailureOutput(lastText, spec.tool, 600);
          compactPayload = {
            truncated: true,
            ...(fullOutputPath ? { full_output_path: fullOutputPath } : {}),
            output: `${summary}\n... [error summarized${fullOutputPath ? `; full_output_path=${fullOutputPath}` : ""}]`,
          };
        } else if (lastText.length > DEFAULT_MAX_OUTPUT_CHARS) {
          const fullOutputPath = spillOversizedOutput(`wait_${spec.kind}`, lastText);
          compactPayload = {
            truncated: true,
            ...(fullOutputPath ? { full_output_path: fullOutputPath } : {}),
            output: `${lastText.slice(0, DEFAULT_MAX_OUTPUT_CHARS)}\n... [truncated ${lastText.length - DEFAULT_MAX_OUTPUT_CHARS} chars${fullOutputPath ? `; full_output_path=${fullOutputPath}` : ""}]`,
          };
        } else {
          compactPayload = { output: lastText };
        }
        return textResult(
          JSON.stringify({
            ok: !isFailure,
            timed_out: timedOut,
            kind: spec.kind,
            status_tool: spec.tool,
            task_id,
            status: lastStatus,
            polls,
            elapsed_ms: Date.now() - startedAt,
            ...(timedOut ? { next_hint: `Task still running after ${effectiveTimeoutSec}s; call wait_for_task(task_id="${task_id}", kind="${spec.kind}") again to continue waiting.` } : {}),
            ...compactPayload,
          }),
          isFailure,
        );
      });
    },
  );
}
