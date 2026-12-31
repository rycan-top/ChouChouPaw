/**
 * Unified Exploration Governance Engine (P0 + P1 + P2 + SQLite Persistence + Shadow Auto-Downgrade):
 * - Design A: Per-client+workspace Read/Search/Bootstrap/Wait/Batch Ledger with
 *   interval union, mtime+size stat verification, partial-overlap delta reads,
 *   shell read-command interception, and write-batch duplicate confirmation.
 * - Design B: 4-Stage Exploration Budget (saver/balanced/full) with edit & test
 *   refills, sub-step accounting, and structured continuation footers.
 * - Design C: Parallel Fan-out Shared 60s Budget Pool + In-flight Coalescing.
 * - Design D: Structured Failure (<=800 chars) & Pending-Approval (<=300 chars)
 *   Summaries with on-demand local spill handles + 7-day log retention cleanup.
 * - Design E: Idempotent Build/Test/Install Command Result Cache keyed by
 *   git HEAD + dirty-file fingerprint.
 * - Persistence: Backed by SQLite (WAL + busy_timeout=5000) so :3847/:3848
 *   dual processes share state and restarts/hot-reloads preserve ledgers & meters.
 * - False-Positive Monitor: Tracks force_reread rate and post-stub extra calls;
 *   automatically downgrades to shadow mode (observe-only) when force_reread > 20%.
 */

import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { currentCaller } from "./caller_context.js";
import { getControlState, getEffectiveBudgetTier } from "./control.js";
import { getDistilledLogsDir } from "./harness.js";
import { homeDir, resolveGit } from "./platform.js";

const execFileAsync = promisify(execFile);

export const LEDGER_TTL_MS = 30 * 60 * 1000;
export const NON_GIT_CMD_CACHE_TTL_MS = 10 * 1000;
export const FANOUT_WINDOW_MS = 60 * 1000;
export const WRITE_BATCH_CONFIRM_TTL_MS = 5 * 60 * 1000;
export const LOG_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const SHADOW_DOWNGRADE_FORCE_RATE = 0.20;
export const SHADOW_DOWNGRADE_MIN_SAMPLES = 5;
const POST_STUB_WINDOW_MS = 60 * 1000;
const MAX_LEDGER_FILES_PER_CLIENT = 300;
const MAX_LEDGER_SEARCHES_PER_CLIENT = 200;
const MAX_LEDGER_BATCHES_PER_CLIENT = 150;
const MAX_CMD_CACHE_ENTRIES = 100;

export const EXPLORATION_TOOLS = new Set([
  "read_file",
  "batch_read_files",
  "search_files",
  "find_symbol_refs",
  "project_tree",
  "file_outline",
  "get_repo_map",
  "project_bootstrap",
  "read_handoff",
  "get_git_review_summary",
  "list_file_snapshots",
  "explore_context",
]);

export const PROGRESS_TOOLS = new Set([
  "edit_file",
  "write_file",
  "apply_patch",
  "rollback_file",
]);

export const MUTATING_TOOLS = new Set([
  "edit_file",
  "write_file",
  "apply_patch",
  "rollback_file",
  "run_shell",
  "run_background_shell",
  "stop_shell_job",
  "send_terminal_command",
  "send_terminal_key",
  "run_applescript",
  "set_clipboard",
  "set_active_workspace",
  "write_handoff",
  "start_desktop_task",
  "start_antigravity_task",
  "cancel_antigravity_task",
  "dispatch_local_agent",
  "queue_add",
  "queue_complete",
  "prompt_upsert",
  "prompt_delete",
  "folder_upsert",
  "folder_delete",
  "conv_organize",
  "conv_delete",
]);

const STAGE_THRESHOLDS_SAVER = [30_000, 60_000, 120_000];
const STAGE_CAPS_SAVER = [6_000, 4_000, 3_000, 2_500];
const FANOUT_POOLS_SAVER = [40_000, 24_000, 12_000, 6_000];
const EDIT_REFILL_CHARS = 15_000;
const TEST_REFILL_CHARS = 10_000;

// Ephemeral per-process runtime state (active promises & per-call audit handoff)
const inFlightRequests = new Map(); // inflightKey -> { promise, startedAt, waiters }
const inFlightWaits = new Map(); // waitKey -> Promise
const pendingAuditMetaByKey = new Map(); // `${clientKey}` -> last meta object
let lastLogCleanupAt = 0;
let lastDbPruneAt = 0;

// ===== SQLite Persistence Layer (shared across :3847 / :3848 & restarts) =====

let cachedGovDb = null;
let cachedGovDbPath = null;

function isGovTestRuntime() {
  if (process.env.NODE_TEST_CONTEXT) return true;
  const entry = String(process.argv?.[1] || "");
  if (/(?:^|[\\/])test[\\/].*\.test\.[cm]?js$/i.test(entry)) return true;
  if (/(?:^|[\\/])run-tests\.mjs$/i.test(entry)) return true;
  return false;
}

export function getGovernanceDbPath() {
  const explicit = process.env.MAC_MCP_GOVERNANCE_DB_PATH?.trim();
  if (explicit) return explicit;
  // Keep unit tests & isolated spawned test servers off the user's live DB unless explicitly opted in.
  if (isGovTestRuntime() || process.env.MAC_MCP_AUDIT_LOG?.trim()) {
    return ":memory:";
  }
  return path.join(homeDir(), ".chouchoupaw", "exploration-governance.db");
}

export function closeGovernanceDb() {
  if (cachedGovDb) {
    try {
      cachedGovDb.close();
    } catch {}
    cachedGovDb = null;
    cachedGovDbPath = null;
  }
}

function getGovDb() {
  const dbPath = getGovernanceDbPath();
  if (cachedGovDb && cachedGovDbPath === dbPath) {
    return cachedGovDb;
  }
  closeGovernanceDb();
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ":memory:") {
    try { db.exec("PRAGMA journal_mode = WAL;"); } catch {}
    try { db.exec("PRAGMA synchronous = NORMAL;"); } catch {}
  }
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS gov_file_ledger (
      client_key TEXT NOT NULL,
      full_path TEXT NOT NULL,
      mtime_ms REAL NOT NULL,
      size INTEGER NOT NULL,
      content_hash TEXT NOT NULL DEFAULT '',
      total_lines INTEGER NOT NULL DEFAULT 0,
      intervals_json TEXT NOT NULL DEFAULT '[]',
      exact_json TEXT NOT NULL DEFAULT '{}',
      updated_at_ms INTEGER NOT NULL,
      PRIMARY KEY (client_key, full_path)
    );
    CREATE INDEX IF NOT EXISTS idx_gov_file_updated ON gov_file_ledger(updated_at_ms);

    CREATE TABLE IF NOT EXISTS gov_search_ledger (
      client_key TEXT NOT NULL,
      cache_key TEXT NOT NULL,
      workspace TEXT NOT NULL,
      ws_version INTEGER NOT NULL DEFAULT 0,
      global_version INTEGER NOT NULL DEFAULT 0,
      ts_ms INTEGER NOT NULL,
      hits_count INTEGER NOT NULL DEFAULT 0,
      raw_chars INTEGER NOT NULL DEFAULT 0,
      sample_files_json TEXT NOT NULL DEFAULT '[]',
      PRIMARY KEY (client_key, cache_key)
    );
    CREATE INDEX IF NOT EXISTS idx_gov_search_ts ON gov_search_ledger(ts_ms);

    CREATE TABLE IF NOT EXISTS gov_bootstrap_ledger (
      client_key TEXT NOT NULL,
      workspace TEXT NOT NULL,
      context_version TEXT NOT NULL,
      branch TEXT NOT NULL DEFAULT '',
      dirty_count INTEGER NOT NULL DEFAULT 0,
      raw_chars INTEGER NOT NULL DEFAULT 0,
      ts_ms INTEGER NOT NULL,
      PRIMARY KEY (client_key, workspace)
    );

    CREATE TABLE IF NOT EXISTS gov_wait_ledger (
      client_key TEXT NOT NULL,
      task_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT '',
      ts_ms INTEGER NOT NULL,
      started_at_ms INTEGER NOT NULL,
      raw_chars INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (client_key, task_id)
    );

    CREATE TABLE IF NOT EXISTS gov_batch_ledger (
      client_key TEXT NOT NULL,
      batch_key TEXT NOT NULL,
      ts_ms INTEGER NOT NULL,
      has_write INTEGER NOT NULL DEFAULT 0,
      ws_version INTEGER NOT NULL DEFAULT 0,
      raw_chars INTEGER NOT NULL DEFAULT 0,
      ok INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (client_key, batch_key)
    );

    CREATE TABLE IF NOT EXISTS gov_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_key TEXT NOT NULL,
      kind TEXT NOT NULL,
      ts_ms INTEGER NOT NULL,
      chars INTEGER NOT NULL DEFAULT 0,
      sub_steps INTEGER NOT NULL DEFAULT 1,
      tool TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_gov_events_client_kind_ts ON gov_events(client_key, kind, ts_ms);
    CREATE INDEX IF NOT EXISTS idx_gov_events_ts ON gov_events(ts_ms);

    CREATE TABLE IF NOT EXISTS gov_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS gov_cmd_cache (
      cache_key TEXT PRIMARY KEY,
      fingerprint TEXT NOT NULL,
      ts_ms INTEGER NOT NULL,
      ok INTEGER NOT NULL DEFAULT 1,
      summary TEXT NOT NULL DEFAULT '',
      raw_len INTEGER NOT NULL DEFAULT 0,
      command TEXT NOT NULL DEFAULT '',
      cwd TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS gov_checkpoints (
      segment_id TEXT PRIMARY KEY,
      session_key TEXT NOT NULL DEFAULT '',
      workspace_dir TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_gov_checkpoints_updated ON gov_checkpoints(updated_at_ms);
  `);
  cachedGovDb = db;
  cachedGovDbPath = dbPath;
  return db;
}

function getGovMeta(key, fallback = null) {
  try {
    const row = getGovDb().prepare("SELECT value FROM gov_meta WHERE key = ?").get(String(key));
    return row ? row.value : fallback;
  } catch {
    return fallback;
  }
}

function setGovMeta(key, value, nowMs = Date.now()) {
  try {
    getGovDb()
      .prepare(
        `INSERT INTO gov_meta (key, value, updated_at_ms) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at_ms = excluded.updated_at_ms`,
      )
      .run(String(key), String(value), Math.round(nowMs));
  } catch {}
}

function deleteGovMeta(key) {
  try {
    getGovDb().prepare("DELETE FROM gov_meta WHERE key = ?").run(String(key));
  } catch {}
}

function insertGovEvent({ clientKey, kind, tsMs = Date.now(), chars = 0, subSteps = 1, tool = "" }) {
  try {
    getGovDb()
      .prepare(
        `INSERT INTO gov_events (client_key, kind, ts_ms, chars, sub_steps, tool)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        String(clientKey || "default"),
        String(kind),
        Math.round(tsMs),
        Math.max(0, Math.round(Number(chars) || 0)),
        Math.max(1, Math.round(Number(subSteps) || 1)),
        String(tool || ""),
      );
  } catch {}
}

export function pruneExpiredGovernanceRows(nowMs = Date.now(), { force = false } = {}) {
  if (!force && nowMs - lastDbPruneAt < 60_000) return 0;
  lastDbPruneAt = nowMs;
  const cutoff = Math.round(nowMs - LEDGER_TTL_MS);
  const fanoutCutoff = Math.round(nowMs - FANOUT_WINDOW_MS * 2);
  let removed = 0;
  try {
    const db = getGovDb();
    removed += Number(db.prepare("DELETE FROM gov_file_ledger WHERE updated_at_ms < ?").run(cutoff)?.changes || 0);
    removed += Number(db.prepare("DELETE FROM gov_search_ledger WHERE ts_ms < ?").run(cutoff)?.changes || 0);
    removed += Number(db.prepare("DELETE FROM gov_bootstrap_ledger WHERE ts_ms < ?").run(cutoff)?.changes || 0);
    removed += Number(db.prepare("DELETE FROM gov_wait_ledger WHERE ts_ms < ?").run(cutoff)?.changes || 0);
    removed += Number(db.prepare("DELETE FROM gov_batch_ledger WHERE ts_ms < ?").run(cutoff)?.changes || 0);
    removed += Number(db.prepare("DELETE FROM gov_cmd_cache WHERE ts_ms < ?").run(cutoff)?.changes || 0);
    removed += Number(db.prepare("DELETE FROM gov_events WHERE kind = 'fanout' AND ts_ms < ?").run(fanoutCutoff)?.changes || 0);
    removed += Number(db.prepare("DELETE FROM gov_events WHERE kind != 'fanout' AND ts_ms < ?").run(cutoff)?.changes || 0);
  } catch {}
  return removed;
}

function safeParseJson(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
}

export function computeArgsFingerprint(toolName, args, workspaceDir = "") {
  const normalized = {};
  if (args && typeof args === "object") {
    for (const [k, v] of Object.entries(args)) {
      if (k === "force_reread" || k === "confirm_repeat" || k === "force_rerun") continue;
      if (v !== undefined) normalized[k] = v;
    }
  }
  const wsPart = workspaceDir ? `|ws:${path.resolve(String(workspaceDir))}` : "";
  return crypto
    .createHash("sha256")
    .update(`${String(toolName || "")}:${stableStringify(normalized)}${wsPart}`, "utf8")
    .digest("hex")
    .slice(0, 16);
}

export function isSpillLogRead(toolName, toolArgs, activeWorkspace = "") {
  if (toolName !== "read_file") return false;
  const rawPath = String(toolArgs?.path || "").trim();
  if (!rawPath) return false;
  const logsDir = path.resolve(path.join(homeDir(), ".chouchoupaw", "logs"));
  let resolved;
  try {
    resolved = path.isAbsolute(rawPath)
      ? path.resolve(rawPath)
      : path.resolve(activeWorkspace || process.cwd(), rawPath);
  } catch {
    resolved = rawPath;
  }
  if (resolved === logsDir || resolved.startsWith(`${logsDir}${path.sep}`)) return true;
  return /[\\/]\.chouchoupaw[\\/]logs[\\/]/.test(resolved);
}

export function resolveGovernanceClientKey(explicitClientId = "") {
  if (explicitClientId) return String(explicitClientId);
  try {
    const c = currentCaller();
    if (c?.clientId && c.clientId !== "local" && c.clientId !== "local-test") {
      return `id:${c.clientId}`;
    }
    if (c?.clientName) return String(c.clientName);
  } catch {}
  return "default";
}

export function isExplorationGuardEnabled(tierOverride = null) {
  if (process.env.MAC_MCP_DISABLE_EXPLORATION_GUARD === "1") return false;
  if (process.env.MAC_MCP_DISABLE_READ_STUB === "1") return false;
  try {
    const ctrl = getControlState();
    if (ctrl.quotaSaverEnabled === false) return false;
    if (ctrl.explorationGuardEnabled === false) return false;
    const tier = tierOverride || getEffectiveBudgetTier();
    if (tier === "full") return false;
    return true;
  } catch {
    return true;
  }
}

export function getGovernanceConfig(tierOverride = null) {
  const enabled = isExplorationGuardEnabled(tierOverride);
  const tier = tierOverride || getEffectiveBudgetTier();
  const mult = tier === "balanced" ? 2 : 1;
  return {
    enabled,
    tier,
    thresholds: STAGE_THRESHOLDS_SAVER.map((t) => t * mult),
    stageCaps: tier === "balanced" ? [10_000, 6_000, 4_000, 3_000] : [...STAGE_CAPS_SAVER],
    fanoutPools: FANOUT_POOLS_SAVER.map((p) => p * mult),
    editRefill: EDIT_REFILL_CHARS * mult,
    testRefill: TEST_REFILL_CHARS * mult,
    ttlMs: LEDGER_TTL_MS,
  };
}

// ===== Item 5: False-Positive Monitor & Auto-Downgrade to Shadow Mode =====

export function setGovernanceShadowMode(mode = "auto", { reason = "" } = {}) {
  const norm = String(mode || "auto").trim().toLowerCase();
  if (norm === "on" || norm === "true" || norm === "shadow") {
    setGovMeta("shadow_mode_override", "on");
    setGovMeta("shadow_mode_reason", reason || "manual_shadow_override");
  } else if (norm === "off" || norm === "false") {
    setGovMeta("shadow_mode_override", "off");
    deleteGovMeta("auto_shadow_mode");
    deleteGovMeta("shadow_mode_reason");
  } else {
    deleteGovMeta("shadow_mode_override");
    deleteGovMeta("auto_shadow_mode");
    deleteGovMeta("shadow_mode_reason");
  }
}

export function getShadowModeStatus(nowMs = Date.now(), { minSamples, maxForceRate } = {}) {
  const envMin = Number(process.env.MAC_MCP_SHADOW_MIN_SAMPLES);
  const effMinSamples = Number.isFinite(minSamples)
    ? minSamples
    : (Number.isFinite(envMin) && envMin > 0 ? envMin : SHADOW_DOWNGRADE_MIN_SAMPLES);
  const effMaxRate = Number.isFinite(maxForceRate) ? maxForceRate : SHADOW_DOWNGRADE_FORCE_RATE;

  const cutoff = Math.round(nowMs - LEDGER_TTL_MS);
  let dedupHits = 0;
  let forceRereadCount = 0;
  let postStubCalls = 0;
  let shadowHits = 0;
  let shadowSavedChars = 0;

  try {
    const rows = getGovDb()
      .prepare(
        `SELECT kind, COUNT(*) AS cnt, COALESCE(SUM(chars), 0) AS sum_chars
         FROM gov_events
         WHERE ts_ms >= ? AND kind IN ('dedup_hit', 'force_reread', 'post_stub_call', 'shadow_hit')
         GROUP BY kind`,
      )
      .all(cutoff);
    for (const r of rows) {
      if (r.kind === "dedup_hit") dedupHits = Number(r.cnt || 0);
      else if (r.kind === "force_reread") forceRereadCount = Number(r.cnt || 0);
      else if (r.kind === "post_stub_call") postStubCalls = Number(r.cnt || 0);
      else if (r.kind === "shadow_hit") {
        shadowHits = Number(r.cnt || 0);
        shadowSavedChars = Number(r.sum_chars || 0);
      }
    }
  } catch {}

  const denom = dedupHits + forceRereadCount;
  const forceRereadRate = denom > 0 ? Number((forceRereadCount / denom).toFixed(4)) : 0;

  const override = getGovMeta("shadow_mode_override", null);
  if (override === "on") {
    return {
      active: true,
      reason: getGovMeta("shadow_mode_reason", "manual_shadow_override"),
      dedupHits,
      forceRereadCount,
      forceRereadRate,
      postStubCalls,
      shadowHits,
      shadowSavedChars,
      threshold: effMaxRate,
      minSamples: effMinSamples,
    };
  }
  if (override === "off") {
    return {
      active: false,
      reason: "",
      dedupHits,
      forceRereadCount,
      forceRereadRate,
      postStubCalls,
      shadowHits,
      shadowSavedChars,
      threshold: effMaxRate,
      minSamples: effMinSamples,
    };
  }

  let autoActive = getGovMeta("auto_shadow_mode", "") === "1";
  let reason = autoActive ? getGovMeta("shadow_mode_reason", "force_reread_rate_exceeded") : "";
  if (denom >= effMinSamples && forceRereadRate > effMaxRate) {
    if (!autoActive) {
      autoActive = true;
      reason = "force_reread_rate_exceeded";
      setGovMeta("auto_shadow_mode", "1", nowMs);
      setGovMeta("shadow_mode_reason", reason, nowMs);
    }
  } else if (autoActive && denom === 0) {
    // Window cleared naturally
    autoActive = false;
    reason = "";
    deleteGovMeta("auto_shadow_mode");
    deleteGovMeta("shadow_mode_reason");
  }

  return {
    active: autoActive,
    reason,
    dedupHits,
    forceRereadCount,
    forceRereadRate,
    postStubCalls,
    shadowHits,
    shadowSavedChars,
    threshold: effMaxRate,
    minSamples: effMinSamples,
  };
}

export function recordPostStubCallIfRecent({ clientKey = resolveGovernanceClientKey(), toolName = "", nowMs = Date.now() }) {
  try {
    const row = getGovDb()
      .prepare(
        `SELECT ts_ms FROM gov_events
         WHERE client_key = ? AND kind = 'dedup_hit' AND ts_ms >= ?
         ORDER BY ts_ms DESC LIMIT 1`,
      )
      .get(String(clientKey || "default"), Math.round(nowMs - POST_STUB_WINDOW_MS));
    if (row) {
      insertGovEvent({ clientKey, kind: "post_stub_call", tsMs: nowMs, chars: 0, subSteps: 1, tool: toolName });
      return true;
    }
  } catch {}
  return false;
}

// ===== Workspace Version Helpers (persisted in SQLite) =====

export function getWorkspaceVersion(workspaceDir = "") {
  const key = workspaceDir ? path.resolve(String(workspaceDir)) : "__global__";
  const raw = getGovMeta(`ws_ver:${key}`, "0");
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

export function bumpWorkspaceVersion(workspaceDir = "") {
  const key = workspaceDir ? path.resolve(String(workspaceDir)) : "__global__";
  const next = getWorkspaceVersion(workspaceDir) + 1;
  setGovMeta(`ws_ver:${key}`, String(next));
  if (key !== "__global__") {
    const nextGlobal = getWorkspaceVersion("") + 1;
    setGovMeta("ws_ver:__global__", String(nextGlobal));
  }
  return next;
}

export function invalidateFileInAllLedgers(fullPath) {
  if (!fullPath) return;
  const resolved = path.resolve(fullPath);
  try {
    getGovDb().prepare("DELETE FROM gov_file_ledger WHERE full_path = ?").run(resolved);
  } catch {}
  bumpWorkspaceVersion(path.dirname(resolved));
}

export function clearClientLedger(clientKey = "") {
  try {
    const db = getGovDb();
    if (!clientKey) {
      db.exec(`
        DELETE FROM gov_file_ledger;
        DELETE FROM gov_search_ledger;
        DELETE FROM gov_bootstrap_ledger;
        DELETE FROM gov_wait_ledger;
        DELETE FROM gov_batch_ledger;
        DELETE FROM gov_events;
        DELETE FROM gov_cmd_cache;
      `);
      deleteGovMeta("auto_shadow_mode");
      deleteGovMeta("shadow_mode_reason");
      return;
    }
    const keys = [String(clientKey)];
    if (!String(clientKey).startsWith("id:")) keys.push(`id:${clientKey}`);
    for (const k of keys) {
      db.prepare("DELETE FROM gov_file_ledger WHERE client_key = ?").run(k);
      db.prepare("DELETE FROM gov_search_ledger WHERE client_key = ?").run(k);
      db.prepare("DELETE FROM gov_bootstrap_ledger WHERE client_key = ?").run(k);
      db.prepare("DELETE FROM gov_wait_ledger WHERE client_key = ?").run(k);
      db.prepare("DELETE FROM gov_batch_ledger WHERE client_key = ?").run(k);
      db.prepare("DELETE FROM gov_events WHERE client_key = ?").run(k);
    }
  } catch {}
}

export function resetAllExplorationGovernanceState() {
  clearClientLedger("");
  try {
    getGovDb().exec("DELETE FROM gov_meta;");
  } catch {}
  inFlightRequests.clear();
  inFlightWaits.clear();
  pendingAuditMetaByKey.clear();
  lastDbPruneAt = 0;
}

// ===== Interval union helpers =====

export function mergeIntervals(intervals, nowMs, ttlMs = LEDGER_TTL_MS) {
  const valid = (intervals || [])
    .filter((iv) => iv && iv.start <= iv.end && nowMs - iv.ts <= ttlMs)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  if (!valid.length) return [];
  const merged = [{ ...valid[0] }];
  for (let i = 1; i < valid.length; i += 1) {
    const cur = valid[i];
    const last = merged[merged.length - 1];
    if (cur.start <= last.end + 1) {
      last.end = Math.max(last.end, cur.end);
      last.ts = Math.max(last.ts, cur.ts);
      last.chars = Math.max(last.chars || 0, cur.chars || 0);
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

export function computeUncoveredRanges(start, end, mergedIntervals) {
  if (start > end) return [];
  let cursor = start;
  const uncovered = [];
  for (const iv of mergedIntervals) {
    if (iv.end < cursor) continue;
    if (iv.start > end) break;
    if (iv.start > cursor) {
      uncovered.push({ start: cursor, end: Math.min(end, iv.start - 1) });
    }
    cursor = Math.max(cursor, iv.end + 1);
    if (cursor > end) break;
  }
  if (cursor <= end) {
    uncovered.push({ start: cursor, end });
  }
  return uncovered;
}

function formatHm(tsMs) {
  try {
    const d = new Date(tsMs);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${hh}:${mm}`;
  } catch {
    return "recent";
  }
}

function shortDisplayPath(fullPath) {
  try {
    const parts = String(fullPath || "").split(path.sep).filter(Boolean);
    if (parts.length <= 3) return fullPath;
    return parts.slice(-3).join("/");
  } catch {
    return String(fullPath || "");
  }
}

// ===== Design A: File Read Ledger (SQLite-backed) =====

export function lookupFileReadLedger({
  clientKey = resolveGovernanceClientKey(),
  fullPath,
  start,
  end,
  tailLines,
  filter,
  contextLines = 2,
  stat,
  contentHash = "",
  totalLines = 0,
  forceReread = false,
  nowMs = Date.now(),
  tierOverride = null,
}) {
  pruneExpiredGovernanceRows(nowMs);
  const cfg = getGovernanceConfig(tierOverride);
  if (forceReread) {
    insertGovEvent({ clientKey, kind: "force_reread", tsMs: nowMs, chars: 0, subSteps: 1, tool: "read_file" });
    getShadowModeStatus(nowMs); // trigger auto-downgrade check immediately
    return { hit: "miss", forceReread: true };
  }
  if (!cfg.enabled) return { hit: "miss" };

  const db = getGovDb();
  const resolved = path.resolve(fullPath);
  const row = db
    .prepare("SELECT * FROM gov_file_ledger WHERE client_key = ? AND full_path = ?")
    .get(String(clientKey), resolved);
  if (!row) return { hit: "miss" };

  if (Number(row.mtime_ms) !== Number(stat.mtimeMs) || Number(row.size) !== Number(stat.size)) {
    db.prepare("DELETE FROM gov_file_ledger WHERE client_key = ? AND full_path = ?").run(String(clientKey), resolved);
    return { hit: "miss", invalidated: true };
  }
  if (contentHash && row.content_hash && row.content_hash !== contentHash) {
    db.prepare("DELETE FROM gov_file_ledger WHERE client_key = ? AND full_path = ?").run(String(clientKey), resolved);
    return { hit: "miss", invalidated: true };
  }

  const shadow = getShadowModeStatus(nowMs);
  const exactObj = safeParseJson(row.exact_json, {});
  const exactKey = `${start}|${end}|${tailLines || ""}|${filter || ""}|${contextLines ?? 2}`;
  const exactHit = exactObj[exactKey];
  if (exactHit && nowMs - Number(exactHit.ts) <= cfg.ttlMs && Number(exactHit.chars) >= 200) {
    const prevTs = Number(exactHit.ts);
    const stub = `[已读过] [Unchanged since last read] ${shortDisplayPath(resolved)} 第 ${start}–${end} 行（共 ${totalLines} 行），${formatHm(prevTs)} 给过，文件未变。\n需要原文重读请带 force_reread: true。`;
    const saved = Math.max(0, Number(exactHit.chars) - stub.length);
    if (shadow.active) {
      insertGovEvent({ clientKey, kind: "shadow_hit", tsMs: nowMs, chars: saved, subSteps: 1, tool: "read_file" });
      return { hit: "miss", shadowHit: true, savedChars: saved, reason: "shadow_read_exact_unchanged" };
    }
    exactObj[exactKey] = { chars: Number(exactHit.chars), ts: nowMs };
    db.prepare("UPDATE gov_file_ledger SET exact_json = ?, updated_at_ms = ? WHERE client_key = ? AND full_path = ?")
      .run(JSON.stringify(exactObj), Math.round(nowMs), String(clientKey), resolved);
    insertGovEvent({ clientKey, kind: "dedup_hit", tsMs: nowMs, chars: saved, subSteps: 1, tool: "read_file" });
    return { hit: "stub", stub, savedChars: saved, reason: "read_exact_unchanged" };
  }

  if (filter) return { hit: "miss" };

  let intervals = mergeIntervals(safeParseJson(row.intervals_json, []), nowMs, cfg.ttlMs);
  if (!intervals.length) return { hit: "miss" };

  const uncovered = computeUncoveredRanges(start, end, intervals);
  const requestedLines = Math.max(1, end - start + 1);
  if (uncovered.length === 0) {
    if (requestedLines < 14) return { hit: "miss" };
    const covering = intervals.find((iv) => iv.start <= start && iv.end >= end) || intervals[0];
    const prevTs = covering?.ts || nowMs;
    const estChars = Math.max(
      300,
      Math.round(
        (covering?.chars || requestedLines * 45) *
          Math.min(1, requestedLines / Math.max(1, (covering?.end || end) - (covering?.start || start) + 1)),
      ),
    );
    const stub = `[已读过] [Unchanged since last read] ${shortDisplayPath(resolved)} 第 ${start}–${end} 行（共 ${totalLines} 行），${formatHm(prevTs)} 给过，文件未变。\n需要原文重读请带 force_reread: true。`;
    const saved = Math.max(0, estChars - stub.length);
    if (shadow.active) {
      insertGovEvent({ clientKey, kind: "shadow_hit", tsMs: nowMs, chars: saved, subSteps: 1, tool: "read_file" });
      return { hit: "miss", shadowHit: true, savedChars: saved, reason: "shadow_read_range_covered" };
    }
    if (covering) covering.ts = nowMs;
    db.prepare("UPDATE gov_file_ledger SET intervals_json = ?, updated_at_ms = ? WHERE client_key = ? AND full_path = ?")
      .run(JSON.stringify(intervals), Math.round(nowMs), String(clientKey), resolved);
    insertGovEvent({ clientKey, kind: "dedup_hit", tsMs: nowMs, chars: saved, subSteps: 1, tool: "read_file" });
    return { hit: "stub", stub, savedChars: saved, reason: "read_range_covered" };
  }

  // Partial overlap: only trim if we save a meaningful number of lines (>= 5 lines)
  const uncoveredLines = uncovered.reduce((acc, r) => acc + (r.end - r.start + 1), 0);
  const skippedLines = requestedLines - uncoveredLines;
  if (skippedLines >= 5) {
    const coveredParts = [];
    let cur = start;
    for (const u of uncovered) {
      if (u.start > cur) coveredParts.push(`${cur}-${u.start - 1}`);
      cur = u.end + 1;
    }
    if (cur <= end) coveredParts.push(`${cur}-${end}`);
    const estSaved = Math.max(0, skippedLines * 45);
    if (shadow.active) {
      insertGovEvent({ clientKey, kind: "shadow_hit", tsMs: nowMs, chars: estSaved, subSteps: 1, tool: "read_file" });
      return { hit: "miss", shadowHit: true, savedChars: estSaved, reason: "shadow_read_partial_overlap" };
    }
    insertGovEvent({ clientKey, kind: "dedup_hit", tsMs: nowMs, chars: estSaved, subSteps: 1, tool: "read_file" });
    return {
      hit: "partial",
      uncovered,
      coveredSummary: coveredParts.join(", "),
      skippedLines,
      savedChars: estSaved,
      reason: "read_partial_overlap",
    };
  }

  return { hit: "miss" };
}

export function recordFileReadLedger({
  clientKey = resolveGovernanceClientKey(),
  fullPath,
  start,
  end,
  tailLines,
  filter,
  contextLines = 2,
  stat,
  contentHash = "",
  totalLines = 0,
  outputChars = 0,
  untruncatedRange = false,
  nowMs = Date.now(),
}) {
  if (!fullPath || !stat || outputChars < 100) return;
  const db = getGovDb();
  const resolved = path.resolve(fullPath);
  const cKey = String(clientKey);
  const existing = db
    .prepare("SELECT * FROM gov_file_ledger WHERE client_key = ? AND full_path = ?")
    .get(cKey, resolved);

  let intervals = [];
  let exactObj = {};
  if (
    existing &&
    Number(existing.mtime_ms) === Number(stat.mtimeMs) &&
    Number(existing.size) === Number(stat.size) &&
    !(contentHash && existing.content_hash && existing.content_hash !== contentHash)
  ) {
    intervals = safeParseJson(existing.intervals_json, []);
    exactObj = safeParseJson(existing.exact_json, {});
  }

  const exactKey = `${start}|${end}|${tailLines || ""}|${filter || ""}|${contextLines ?? 2}`;
  exactObj[exactKey] = { chars: outputChars, ts: nowMs };
  const exactKeys = Object.keys(exactObj);
  if (exactKeys.length > 24) {
    exactKeys.sort((a, b) => Number(exactObj[a]?.ts || 0) - Number(exactObj[b]?.ts || 0));
    for (const k of exactKeys.slice(0, exactKeys.length - 24)) delete exactObj[k];
  }
  if (untruncatedRange && !filter && start <= end) {
    intervals.push({ start, end, ts: nowMs, chars: outputChars });
    intervals = mergeIntervals(intervals, nowMs, LEDGER_TTL_MS);
  }

  db.prepare(
    `INSERT INTO gov_file_ledger
       (client_key, full_path, mtime_ms, size, content_hash, total_lines, intervals_json, exact_json, updated_at_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(client_key, full_path) DO UPDATE SET
       mtime_ms = excluded.mtime_ms,
       size = excluded.size,
       content_hash = excluded.content_hash,
       total_lines = excluded.total_lines,
       intervals_json = excluded.intervals_json,
       exact_json = excluded.exact_json,
       updated_at_ms = excluded.updated_at_ms`,
  ).run(
    cKey,
    resolved,
    Number(stat.mtimeMs),
    Number(stat.size),
    contentHash || "",
    Number(totalLines) || 0,
    JSON.stringify(intervals),
    JSON.stringify(exactObj),
    Math.round(nowMs),
  );

  // Enforce per-client cap
  try {
    const cntRow = db.prepare("SELECT COUNT(*) AS cnt FROM gov_file_ledger WHERE client_key = ?").get(cKey);
    if (Number(cntRow?.cnt || 0) > MAX_LEDGER_FILES_PER_CLIENT) {
      db.prepare(
        `DELETE FROM gov_file_ledger
         WHERE client_key = ? AND full_path IN (
           SELECT full_path FROM gov_file_ledger WHERE client_key = ? ORDER BY updated_at_ms ASC LIMIT ?
         )`,
      ).run(cKey, cKey, Number(cntRow.cnt) - MAX_LEDGER_FILES_PER_CLIENT);
    }
  } catch {}
}

function subtractIntervalFromList(intervals, cutStart, cutEnd) {
  if (!Array.isArray(intervals) || cutStart > cutEnd) return intervals || [];
  const next = [];
  for (const iv of intervals) {
    const s = Number(iv.start);
    const e = Number(iv.end);
    if (e < cutStart || s > cutEnd) {
      next.push(iv);
      continue;
    }
    if (s < cutStart) {
      next.push({ ...iv, start: s, end: cutStart - 1 });
    }
    if (e > cutEnd) {
      next.push({ ...iv, start: cutEnd + 1, end: e });
    }
  }
  return next;
}

/**
 * Reconcile file read ledger after outer guard / fanout truncation so lines
 * that were stripped before reaching the model are NOT marked as already read.
 */
export function reconcileFileReadLedgerAfterTruncation({
  clientKey = resolveGovernanceClientKey(),
  fullPath,
  recordedRanges = [],
  exactKey = "",
  finalText = "",
  wasDegraded = false,
  nowMs = Date.now(),
}) {
  if (!fullPath) return { adjusted: false };
  const db = getGovDb();
  const cKey = String(clientKey);
  const resolved = path.resolve(fullPath);
  const existing = db
    .prepare("SELECT * FROM gov_file_ledger WHERE client_key = ? AND full_path = ?")
    .get(cKey, resolved);
  if (!existing) return { adjusted: false };

  let intervals = safeParseJson(existing.intervals_json, []);
  const exactObj = safeParseJson(existing.exact_json, {});
  if (exactKey && Object.prototype.hasOwnProperty.call(exactObj, exactKey)) {
    delete exactObj[exactKey];
  }

  let maxVisibleLine = 0;
  if (!wasDegraded && typeof finalText === "string" && finalText.length > 0) {
    const re = /(?:^|\n)(\d+):/g;
    let m;
    while ((m = re.exec(finalText)) !== null) {
      const ln = Number(m[1]);
      if (Number.isFinite(ln) && ln > maxVisibleLine) maxVisibleLine = ln;
    }
  }

  let trimmed = false;
  for (const r of Array.isArray(recordedRanges) ? recordedRanges : []) {
    const rStart = Number(r?.start);
    const rEnd = Number(r?.end);
    if (!Number.isFinite(rStart) || !Number.isFinite(rEnd) || rStart > rEnd) continue;
    const cutStart = maxVisibleLine >= rStart ? maxVisibleLine + 1 : rStart;
    if (cutStart <= rEnd) {
      intervals = subtractIntervalFromList(intervals, cutStart, rEnd);
      trimmed = true;
    }
  }

  db.prepare(
    `UPDATE gov_file_ledger
     SET intervals_json = ?, exact_json = ?, updated_at_ms = ?
     WHERE client_key = ? AND full_path = ?`,
  ).run(JSON.stringify(intervals), JSON.stringify(exactObj), Math.round(nowMs), cKey, resolved);

  return { adjusted: trimmed || Boolean(exactKey), maxVisibleLine, remainingIntervals: intervals };
}

// ===== Design A: Search Ledger (SQLite-backed) =====

export function lookupSearchLedger({
  clientKey = resolveGovernanceClientKey(),
  workspaceDir = "",
  args,
  forceReread = false,
  nowMs = Date.now(),
  tierOverride = null,
}) {
  pruneExpiredGovernanceRows(nowMs);
  const cfg = getGovernanceConfig(tierOverride);
  if (forceReread) {
    insertGovEvent({ clientKey, kind: "force_reread", tsMs: nowMs, chars: 0, subSteps: 1, tool: "search_files" });
    getShadowModeStatus(nowMs);
    return { hit: "miss", forceReread: true };
  }
  if (!cfg.enabled) return { hit: "miss" };

  const fp = computeArgsFingerprint("search_files", args);
  const wsKey = workspaceDir ? path.resolve(workspaceDir) : "__global__";
  const cacheKey = `${wsKey}|${fp}`;
  const db = getGovDb();
  const cKey = String(clientKey);
  const rec = db
    .prepare("SELECT * FROM gov_search_ledger WHERE client_key = ? AND cache_key = ?")
    .get(cKey, cacheKey);
  if (!rec) return { hit: "miss", fingerprint: fp };
  if (nowMs - Number(rec.ts_ms) > cfg.ttlMs) {
    db.prepare("DELETE FROM gov_search_ledger WHERE client_key = ? AND cache_key = ?").run(cKey, cacheKey);
    return { hit: "miss", fingerprint: fp };
  }
  const curWsVer = getWorkspaceVersion(wsKey);
  const globalVer = getWorkspaceVersion("");
  if (Number(rec.ws_version) !== curWsVer || Number(rec.global_version) !== globalVer) {
    db.prepare("DELETE FROM gov_search_ledger WHERE client_key = ? AND cache_key = ?").run(cKey, cacheKey);
    return { hit: "miss", fingerprint: fp };
  }
  const sampleFiles = safeParseJson(rec.sample_files_json, []);
  for (const sample of sampleFiles) {
    try {
      const st = fs.statSync(sample.path);
      if (st.mtimeMs !== sample.mtimeMs || st.size !== sample.size) {
        db.prepare("DELETE FROM gov_search_ledger WHERE client_key = ? AND cache_key = ?").run(cKey, cacheKey);
        return { hit: "miss", fingerprint: fp };
      }
    } catch {
      db.prepare("DELETE FROM gov_search_ledger WHERE client_key = ? AND cache_key = ?").run(cKey, cacheKey);
      return { hit: "miss", fingerprint: fp };
    }
  }
  const prevTs = Number(rec.ts_ms);
  const stub = `[已搜过 / Unchanged search] 相同搜索参数于 ${formatHm(prevTs)} 返回 ${rec.hits_count} 条命中，工作区未变（结果未变）。\n需要重新返回原文请带 force_reread: true。`;
  const saved = Math.max(0, Number(rec.raw_chars || 0) - stub.length);
  const shadow = getShadowModeStatus(nowMs);
  if (shadow.active) {
    insertGovEvent({ clientKey, kind: "shadow_hit", tsMs: nowMs, chars: saved, subSteps: 1, tool: "search_files" });
    return { hit: "miss", shadowHit: true, savedChars: saved, reason: "shadow_search_unchanged", fingerprint: fp };
  }
  db.prepare("UPDATE gov_search_ledger SET ts_ms = ? WHERE client_key = ? AND cache_key = ?")
    .run(Math.round(nowMs), cKey, cacheKey);
  insertGovEvent({ clientKey, kind: "dedup_hit", tsMs: nowMs, chars: saved, subSteps: 1, tool: "search_files" });
  return { hit: "stub", stub, savedChars: saved, reason: "search_unchanged", fingerprint: fp };
}

export function recordSearchLedger({
  clientKey = resolveGovernanceClientKey(),
  workspaceDir = "",
  args,
  hitsCount = 0,
  rawChars = 0,
  sampleFilePaths = [],
  nowMs = Date.now(),
}) {
  const fp = computeArgsFingerprint("search_files", args);
  const wsKey = workspaceDir ? path.resolve(workspaceDir) : "__global__";
  const cacheKey = `${wsKey}|${fp}`;
  const cKey = String(clientKey);
  const sampleFiles = [];
  for (const p of (sampleFilePaths || []).slice(0, 5)) {
    try {
      const st = fs.statSync(p);
      sampleFiles.push({ path: p, mtimeMs: st.mtimeMs, size: st.size });
    } catch {}
  }
  const db = getGovDb();
  db.prepare(
    `INSERT INTO gov_search_ledger
       (client_key, cache_key, workspace, ws_version, global_version, ts_ms, hits_count, raw_chars, sample_files_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(client_key, cache_key) DO UPDATE SET
       ws_version = excluded.ws_version,
       global_version = excluded.global_version,
       ts_ms = excluded.ts_ms,
       hits_count = excluded.hits_count,
       raw_chars = excluded.raw_chars,
       sample_files_json = excluded.sample_files_json`,
  ).run(
    cKey,
    cacheKey,
    wsKey,
    getWorkspaceVersion(wsKey),
    getWorkspaceVersion(""),
    Math.round(nowMs),
    Number(hitsCount) || 0,
    Number(rawChars) || 0,
    JSON.stringify(sampleFiles),
  );
  try {
    const cntRow = db.prepare("SELECT COUNT(*) AS cnt FROM gov_search_ledger WHERE client_key = ?").get(cKey);
    if (Number(cntRow?.cnt || 0) > MAX_LEDGER_SEARCHES_PER_CLIENT) {
      db.prepare(
        `DELETE FROM gov_search_ledger
         WHERE client_key = ? AND cache_key IN (
           SELECT cache_key FROM gov_search_ledger WHERE client_key = ? ORDER BY ts_ms ASC LIMIT ?
         )`,
      ).run(cKey, cKey, Number(cntRow.cnt) - MAX_LEDGER_SEARCHES_PER_CLIENT);
    }
  } catch {}
}

// ===== Design A: Project Bootstrap Ledger (SQLite-backed) =====

export function lookupBootstrapLedger({
  clientKey = resolveGovernanceClientKey(),
  workspaceDir,
  contextVersion,
  forceReread = false,
  nowMs = Date.now(),
  tierOverride = null,
}) {
  const cfg = getGovernanceConfig(tierOverride);
  if (forceReread) {
    insertGovEvent({ clientKey, kind: "force_reread", tsMs: nowMs, chars: 0, subSteps: 1, tool: "project_bootstrap" });
    getShadowModeStatus(nowMs);
    return { hit: "miss", forceReread: true };
  }
  if (!cfg.enabled) return { hit: "miss" };

  const wsKey = path.resolve(workspaceDir);
  const cKey = String(clientKey);
  const db = getGovDb();
  const rec = db
    .prepare("SELECT * FROM gov_bootstrap_ledger WHERE client_key = ? AND workspace = ?")
    .get(cKey, wsKey);
  if (!rec || rec.context_version !== contextVersion || nowMs - Number(rec.ts_ms) > cfg.ttlMs) {
    return { hit: "miss" };
  }
  const prevTs = Number(rec.ts_ms);
  const stubObj = {
    ok: true,
    unchanged: true,
    workspace: wsKey,
    branch: rec.branch,
    context_version: contextVersion,
    message: `[已引导 / Unchanged bootstrap] 工作区 ${path.basename(wsKey)} (${rec.branch}) 于 ${formatHm(prevTs)} 已返回，HEAD/状态/HANDOFF 未变。需重读请带 force_reread: true。`,
  };
  const stub = JSON.stringify(stubObj);
  const saved = Math.max(0, Number(rec.raw_chars || 0) - stub.length);
  const shadow = getShadowModeStatus(nowMs);
  if (shadow.active) {
    insertGovEvent({ clientKey, kind: "shadow_hit", tsMs: nowMs, chars: saved, subSteps: 1, tool: "project_bootstrap" });
    return { hit: "miss", shadowHit: true, savedChars: saved, reason: "shadow_bootstrap_unchanged" };
  }
  db.prepare("UPDATE gov_bootstrap_ledger SET ts_ms = ? WHERE client_key = ? AND workspace = ?")
    .run(Math.round(nowMs), cKey, wsKey);
  insertGovEvent({ clientKey, kind: "dedup_hit", tsMs: nowMs, chars: saved, subSteps: 1, tool: "project_bootstrap" });
  return { hit: "stub", stub, savedChars: saved, reason: "bootstrap_unchanged" };
}

export function recordBootstrapLedger({
  clientKey = resolveGovernanceClientKey(),
  workspaceDir,
  contextVersion,
  branch = "",
  dirtyCount = 0,
  rawChars = 0,
  nowMs = Date.now(),
}) {
  const wsKey = path.resolve(workspaceDir);
  getGovDb()
    .prepare(
      `INSERT INTO gov_bootstrap_ledger
         (client_key, workspace, context_version, branch, dirty_count, raw_chars, ts_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(client_key, workspace) DO UPDATE SET
         context_version = excluded.context_version,
         branch = excluded.branch,
         dirty_count = excluded.dirty_count,
         raw_chars = excluded.raw_chars,
         ts_ms = excluded.ts_ms`,
    )
    .run(
      String(clientKey),
      wsKey,
      String(contextVersion || ""),
      String(branch || ""),
      Number(dirtyCount) || 0,
      Number(rawChars) || 0,
      Math.round(nowMs),
    );
}

// ===== Design A & D: Wait-for-task Unchanged Status & Coalescing =====

export function checkWaitUnchangedStub({
  clientKey = resolveGovernanceClientKey(),
  taskId,
  status,
  timedOut,
  rawChars = 0,
  nowMs = Date.now(),
  tierOverride = null,
}) {
  const cfg = getGovernanceConfig(tierOverride);
  const cKey = String(clientKey);
  const key = String(taskId || "");
  const db = getGovDb();
  if (!timedOut) {
    db.prepare("DELETE FROM gov_wait_ledger WHERE client_key = ? AND task_id = ?").run(cKey, key);
    return null;
  }
  const prev = db
    .prepare("SELECT * FROM gov_wait_ledger WHERE client_key = ? AND task_id = ?")
    .get(cKey, key);
  if (!prev) {
    db.prepare(
      `INSERT INTO gov_wait_ledger (client_key, task_id, status, ts_ms, started_at_ms, raw_chars)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(cKey, key, String(status || ""), Math.round(nowMs), Math.round(nowMs), Number(rawChars) || 0);
    return null;
  }
  const unchanged = cfg.enabled && prev.status === String(status || "") && nowMs - Number(prev.ts_ms) <= cfg.ttlMs;
  const waitedSec = Math.max(1, Math.round((nowMs - Number(prev.started_at_ms)) / 1000));
  db.prepare("UPDATE gov_wait_ledger SET ts_ms = ?, status = ? WHERE client_key = ? AND task_id = ?")
    .run(Math.round(nowMs), String(status || ""), cKey, key);
  if (!unchanged) return null;
  const minimal = JSON.stringify({
    ok: true,
    timed_out: true,
    unchanged: true,
    task_id: key,
    status,
    waited_s: waitedSec,
    next_wait_s: Math.min(60, Math.max(15, waitedSec)),
  });
  const saved = Math.max(0, Math.max(rawChars, Number(prev.raw_chars || 0)) - minimal.length);
  insertGovEvent({ clientKey, kind: "dedup_hit", tsMs: nowMs, chars: saved, subSteps: 1, tool: "wait_for_task" });
  return { stub: minimal, savedChars: saved, reason: "wait_status_unchanged" };
}

export async function coalesceWaitTask(waitKey, fn) {
  const existing = inFlightWaits.get(waitKey);
  if (existing) return existing;
  const p = Promise.resolve().then(fn).finally(() => {
    inFlightWaits.delete(waitKey);
  });
  inFlightWaits.set(waitKey, p);
  return p;
}

// ===== Design A: Batch Duplicate Detection (Read Stub / Write Confirm) =====

export function checkBatchRepeat({
  clientKey = resolveGovernanceClientKey(),
  toolName,
  fingerprint,
  hasWriteSteps = false,
  confirmRepeat = false,
  forceReread = false,
  shadowReadOnly = false,
  nowMs = Date.now(),
  tierOverride = null,
}) {
  const cfg = getGovernanceConfig(tierOverride);
  if (!cfg.enabled) return { action: "run" };

  const cKey = String(clientKey);
  const key = `${toolName}|${fingerprint}`;
  const prev = getGovDb()
    .prepare("SELECT * FROM gov_batch_ledger WHERE client_key = ? AND batch_key = ?")
    .get(cKey, key);
  if (!prev) return { action: "run" };

  if (hasWriteSteps) {
    if (confirmRepeat) return { action: "run", confirmedRepeat: true };
    if (nowMs - Number(prev.ts_ms) <= WRITE_BATCH_CONFIRM_TTL_MS) {
      return {
        action: "confirm_required",
        reason: "write_batch_duplicate",
        message: JSON.stringify({
          ok: false,
          confirm_repeat_required: true,
          tool: toolName,
          fingerprint,
          previous_at: new Date(Number(prev.ts_ms)).toISOString(),
          message: `含写步骤的 ${toolName} 刚在 ${formatHm(Number(prev.ts_ms))} 执行过相同参数；为防重复编辑已拦截。确认重跑请带 confirm_repeat: true。`,
        }),
      };
    }
    return { action: "run" };
  }

  // Pure read-only batch
  if (forceReread) {
    insertGovEvent({ clientKey, kind: "force_reread", tsMs: nowMs, chars: 0, subSteps: 1, tool: toolName });
    getShadowModeStatus(nowMs);
    return { action: "run", forceReread: true };
  }
  const curWsVer = getWorkspaceVersion("");
  if (nowMs - Number(prev.ts_ms) <= cfg.ttlMs && Number(prev.ws_version) === curWsVer) {
    const stub = JSON.stringify({
      ok: true,
      unchanged: true,
      tool: toolName,
      fingerprint,
      message: `[已执行过 / Unchanged read batch] 相同只读批量调用于 ${formatHm(Number(prev.ts_ms))} 已返回，工作区未变。需要重读请带 force_reread: true。`,
    });
    const saved = Math.max(0, Number(prev.raw_chars || 0) - stub.length);
    const shadow = getShadowModeStatus(nowMs);
    if (shadowReadOnly || shadow.active) {
      insertGovEvent({ clientKey, kind: "shadow_hit", tsMs: nowMs, chars: saved, subSteps: 1, tool: toolName });
      return { action: "shadow_hit", savedChars: saved, reason: "batch_read_shadow_dup" };
    }
    insertGovEvent({ clientKey, kind: "dedup_hit", tsMs: nowMs, chars: saved, subSteps: 1, tool: toolName });
    return { action: "stub", stub, savedChars: saved, reason: "batch_read_unchanged" };
  }
  return { action: "run" };
}

export function recordBatchExecution({
  clientKey = resolveGovernanceClientKey(),
  toolName,
  fingerprint,
  hasWriteSteps = false,
  rawChars = 0,
  ok = true,
  nowMs = Date.now(),
}) {
  const cKey = String(clientKey);
  const key = `${toolName}|${fingerprint}`;
  const db = getGovDb();
  db.prepare(
    `INSERT INTO gov_batch_ledger (client_key, batch_key, ts_ms, has_write, ws_version, raw_chars, ok)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(client_key, batch_key) DO UPDATE SET
       ts_ms = excluded.ts_ms,
       has_write = excluded.has_write,
       ws_version = excluded.ws_version,
       raw_chars = excluded.raw_chars,
       ok = excluded.ok`,
  ).run(
    cKey,
    key,
    Math.round(nowMs),
    hasWriteSteps ? 1 : 0,
    getWorkspaceVersion(""),
    Number(rawChars) || 0,
    ok ? 1 : 0,
  );
  try {
    const cntRow = db.prepare("SELECT COUNT(*) AS cnt FROM gov_batch_ledger WHERE client_key = ?").get(cKey);
    if (Number(cntRow?.cnt || 0) > MAX_LEDGER_BATCHES_PER_CLIENT) {
      db.prepare(
        `DELETE FROM gov_batch_ledger
         WHERE client_key = ? AND batch_key IN (
           SELECT batch_key FROM gov_batch_ledger WHERE client_key = ? ORDER BY ts_ms ASC LIMIT ?
         )`,
      ).run(cKey, cKey, Number(cntRow.cnt) - MAX_LEDGER_BATCHES_PER_CLIENT);
    }
  } catch {}
}

// ===== Hidden Issue #1: Shell Read-Command Detection =====

export function parseShellReadCommand(command, cwd) {
  const cmd = String(command || "").trim();
  if (!cmd || /[;&|`\n\r>]|\$\(/.test(cmd)) return null;

  const sedMatch = cmd.match(/^sed\s+-n\s+['"]?(\d+),(\d+)p['"]?\s+([^\s'"]+|'[^']+'|"[^"]+")$/);
  if (sedMatch) {
    const rawPath = sedMatch[3].replace(/^['"]|['"]$/g, "");
    return {
      kind: "file_range",
      path: path.isAbsolute(rawPath) ? rawPath : path.resolve(cwd || process.cwd(), rawPath),
      start: Math.max(1, Number(sedMatch[1])),
      end: Math.max(1, Number(sedMatch[2])),
    };
  }
  const headMatch = cmd.match(/^head\s+(?:-n\s*|-)?(\d+)\s+([^\s'"]+|'[^']+'|"[^"]+")$/);
  if (headMatch) {
    const rawPath = headMatch[2].replace(/^['"]|['"]$/g, "");
    return {
      kind: "file_range",
      path: path.isAbsolute(rawPath) ? rawPath : path.resolve(cwd || process.cwd(), rawPath),
      start: 1,
      end: Math.max(1, Number(headMatch[1])),
    };
  }
  const catMatch = cmd.match(/^cat\s+(?:-n\s+)?([^\s'"]+|'[^']+'|"[^"]+")$/);
  if (catMatch) {
    const rawPath = catMatch[1].replace(/^['"]|['"]$/g, "");
    return {
      kind: "file_whole",
      path: path.isAbsolute(rawPath) ? rawPath : path.resolve(cwd || process.cwd(), rawPath),
      start: 1,
      end: null,
    };
  }
  const nlMatch = cmd.match(/^nl\s+(?:-[a-zA-Z]+\s+)*([^\s'"]+|'[^']+'|"[^"]+")$/);
  if (nlMatch) {
    const rawPath = nlMatch[1].replace(/^['"]|['"]$/g, "");
    return {
      kind: "file_whole",
      path: path.isAbsolute(rawPath) ? rawPath : path.resolve(cwd || process.cwd(), rawPath),
      start: 1,
      end: null,
    };
  }
  if (/^(?:grep|rg)\s+/.test(cmd)) {
    return { kind: "shell_search", command: cmd };
  }
  return null;
}

export function isNodeEvalCommand(command) {
  return /^\s*node\s+(?:-[a-zA-Z]*e|--eval)\b/.test(String(command || ""));
}

export function isTestShellCommand(command) {
  const c = String(command || "").trim();
  return /\b(?:npm\s+(?:run\s+)?test(?::\w+)?|npm\s+run\s+typecheck|tsc\s+--noEmit|node\s+--test|node\s+test\/|pytest|cargo\s+test|go\s+test|vitest|jest)\b/i.test(c);
}

// ===== Design B: 4-Stage Exploration Budget & Refill (SQLite-backed) =====

export function recordExplorationUsage({
  clientKey = resolveGovernanceClientKey(),
  toolName,
  chars = 0,
  subSteps = 1,
  nowMs = Date.now(),
}) {
  if (chars <= 0) return;
  pruneExpiredGovernanceRows(nowMs);
  insertGovEvent({
    clientKey,
    kind: "explore",
    tsMs: nowMs,
    chars,
    subSteps: Math.max(1, Number(subSteps) || 1),
    tool: toolName || "",
  });
}

export function recordProgressRefill({
  clientKey = resolveGovernanceClientKey(),
  kind = "edit", // "edit" | "test_pass"
  nowMs = Date.now(),
  tierOverride = null,
}) {
  const cfg = getGovernanceConfig(tierOverride);
  const amount = kind === "test_pass" ? cfg.testRefill : cfg.editRefill;
  const dbKind = kind === "test_pass" ? "refill_test" : "refill_edit";
  insertGovEvent({ clientKey, kind: dbKind, tsMs: nowMs, chars: amount, subSteps: 1, tool: kind });
}

export function getExplorationBudgetState(clientKey = resolveGovernanceClientKey(), { nowMs = Date.now(), tierOverride = null } = {}) {
  pruneExpiredGovernanceRows(nowMs);
  const cfg = getGovernanceConfig(tierOverride);
  const cKey = String(clientKey || "default");
  const cutoff = Math.round(nowMs - cfg.ttlMs);
  const fanoutCutoff = Math.round(nowMs - FANOUT_WINDOW_MS);

  let rawExploreChars = 0;
  let totalSubSteps = 0;
  let refillChars = 0;
  let editCount = 0;
  let testPassCount = 0;
  let dedupHits = 0;
  let dedupSavedChars = 0;
  let forceRereadCount = 0;
  let postStubCalls = 0;
  let shadowBatchHits = 0;
  let shadowBatchSavedChars = 0;
  let nodeScriptCount = 0;
  let fanoutUsed = 0;

  try {
    const db = getGovDb();
    const rows = db
      .prepare(
        `SELECT kind, COUNT(*) AS cnt, COALESCE(SUM(chars), 0) AS sum_chars, COALESCE(SUM(sub_steps), 0) AS sum_steps
         FROM gov_events
         WHERE client_key = ? AND ts_ms >= ? AND kind != 'fanout'
         GROUP BY kind`,
      )
      .all(cKey, cutoff);
    for (const r of rows) {
      const cnt = Number(r.cnt || 0);
      const sumChars = Number(r.sum_chars || 0);
      const sumSteps = Number(r.sum_steps || 0);
      if (r.kind === "explore") {
        rawExploreChars = sumChars;
        totalSubSteps = sumSteps;
      } else if (r.kind === "refill_edit") {
        refillChars += sumChars;
        editCount = cnt;
      } else if (r.kind === "refill_test") {
        refillChars += sumChars;
        testPassCount = cnt;
      } else if (r.kind === "dedup_hit") {
        dedupHits = cnt;
        dedupSavedChars = sumChars;
      } else if (r.kind === "force_reread") {
        forceRereadCount = cnt;
      } else if (r.kind === "post_stub_call") {
        postStubCalls = cnt;
      } else if (r.kind === "shadow_hit") {
        shadowBatchHits = cnt;
        shadowBatchSavedChars = sumChars;
      } else if (r.kind === "node_script") {
        nodeScriptCount = cnt;
      }
    }
    const fanRow = db
      .prepare(
        `SELECT COALESCE(SUM(chars), 0) AS sum_chars
         FROM gov_events
         WHERE client_key = ? AND kind = 'fanout' AND ts_ms >= ?`,
      )
      .get(cKey, fanoutCutoff);
    fanoutUsed = Number(fanRow?.sum_chars || 0);
  } catch {}

  const netExploreChars = Math.max(0, rawExploreChars - refillChars);
  let stage = 0;
  if (cfg.enabled) {
    if (netExploreChars >= cfg.thresholds[2]) stage = 3;
    else if (netExploreChars >= cfg.thresholds[1]) stage = 2;
    else if (netExploreChars >= cfg.thresholds[0]) stage = 1;
  }

  const fanoutPoolLimit = cfg.fanoutPools[stage] || cfg.fanoutPools[0];

  return {
    enabled: cfg.enabled,
    tier: cfg.tier,
    stage,
    stageCap: cfg.enabled ? cfg.stageCaps[stage] : Infinity,
    rawExploreChars,
    refillChars,
    netExploreChars,
    subSteps: totalSubSteps,
    fanoutUsed,
    fanoutPoolLimit,
    fanoutExhausted: cfg.enabled && fanoutUsed >= fanoutPoolLimit,
    editCount,
    testPassCount,
    dedupHits,
    dedupSavedChars,
    forceRereadCount,
    postStubCalls,
    shadowBatchHits,
    shadowBatchSavedChars,
    nodeScriptCount,
  };
}

export function getAggregatedExplorationStats(nowMs = Date.now()) {
  pruneExpiredGovernanceRows(nowMs);
  const cutoff = Math.round(nowMs - LEDGER_TTL_MS);
  let exploreChars = 0;
  let editCount = 0;
  let dedupHits = 0;
  let dedupSavedChars = 0;
  let maxStage = 0;
  let totalSubSteps = 0;
  let fanoutPoolUsed = 0;
  let forceRereadCount = 0;
  let postStubCalls = 0;
  let shadowHits = 0;
  let shadowSavedChars = 0;

  try {
    const clientRows = getGovDb()
      .prepare("SELECT DISTINCT client_key FROM gov_events WHERE ts_ms >= ?")
      .all(cutoff);
    for (const r of clientRows) {
      const st = getExplorationBudgetState(r.client_key, { nowMs });
      exploreChars += st.netExploreChars;
      editCount += st.editCount;
      dedupHits += st.dedupHits;
      dedupSavedChars += st.dedupSavedChars;
      maxStage = Math.max(maxStage, st.stage);
      totalSubSteps += st.subSteps;
      fanoutPoolUsed = Math.max(fanoutPoolUsed, st.fanoutUsed);
      forceRereadCount += st.forceRereadCount;
      postStubCalls += st.postStubCalls;
      shadowHits += st.shadowBatchHits;
      shadowSavedChars += st.shadowBatchSavedChars;
    }
  } catch {}

  const shadow = getShadowModeStatus(nowMs);

  return {
    exploration_guard_enabled: isExplorationGuardEnabled(),
    exploration_chars: exploreChars,
    edit_count: editCount,
    dedup_hits: dedupHits,
    dedup_saved_chars: dedupSavedChars,
    budget_stage: maxStage,
    sub_steps: totalSubSteps,
    fanout_pool_used: fanoutPoolUsed,
    force_reread_count: forceRereadCount,
    force_reread_rate: shadow.forceRereadRate,
    post_stub_calls: postStubCalls,
    shadow_hits: shadowHits,
    shadow_saved_chars: shadowSavedChars,
    shadow_mode_active: shadow.active,
    shadow_mode_reason: shadow.reason,
    basis: "tool_outputs_only",
    persistence: getGovernanceDbPath() === ":memory:" ? "sqlite-memory" : "sqlite",
  };
}

export function buildStageHint(budgetState) {
  if (!budgetState?.enabled || budgetState.stage <= 0) return "";
  const k = Math.round(budgetState.netExploreChars / 1000);
  if (budgetState.stage === 1) {
    return `\n[探索预算 L1] 已探索 ${k}k 字，建议先用 file_outline / find_symbol_refs 精确定位，或开始编辑/交接。`;
  }
  if (budgetState.stage === 2) {
    return `\n[探索预算 L2] 已探索 ${k}k 字，返回已强收紧（仅摘要/片段）；建议立即编辑落笔或交接新会话。`;
  }
  return `\n[探索预算 L3] 已探索 ${k}k 字，已进入极简纸条档；建议交接新会话或派单给 Antigravity 执行。`;
}

// ===== Design C: Parallel Fan-out Budget & In-Flight Coalescing =====

export function recordFanoutUsage({
  clientKey = resolveGovernanceClientKey(),
  toolName,
  chars = 0,
  nowMs = Date.now(),
}) {
  if (chars <= 0) return;
  insertGovEvent({ clientKey, kind: "fanout", tsMs: nowMs, chars, subSteps: 1, tool: toolName || "" });
}

export function checkFanoutBudget(clientKey = resolveGovernanceClientKey(), { nowMs = Date.now(), tierOverride = null } = {}) {
  const st = getExplorationBudgetState(clientKey, { nowMs, tierOverride });
  const remaining = Math.max(0, st.fanoutPoolLimit - st.fanoutUsed);
  return {
    enabled: st.enabled,
    exhausted: st.fanoutExhausted,
    used: st.fanoutUsed,
    limit: st.fanoutPoolLimit,
    remaining,
    stage: st.stage,
  };
}

export function degradeForFanoutExhausted(rawText, toolName, { maxChars = 600, spillFn = null } = {}) {
  const text = String(rawText || "");
  const notice = `\n[扇出降级] 扇出预算已用完，本路只给摘要，需要原文请单独再问（或带 force_reread: true）。`;
  if (text.length <= maxChars) return `${text}${notice}`;
  const spillPath = typeof spillFn === "function" ? spillFn(`fanout_${toolName}`, text) : null;
  const pathNote = spillPath ? `\n全文句柄: ${spillPath}` : "";
  const bodyCap = Math.max(180, maxChars - notice.length - pathNote.length - 20);
  const head = text.slice(0, bodyCap);
  return `${head}\n...[已降级省去 ${text.length - bodyCap} 字]${pathNote}${notice}`;
}

function safeCloneResult(val) {
  if (!val || typeof val !== "object") return val;
  try {
    return structuredClone(val);
  } catch {
    return Array.isArray(val) ? [...val] : { ...val };
  }
}

export async function coalesceInFlightRequest({
  clientKey = resolveGovernanceClientKey(),
  toolName,
  fingerprint,
  enabled = true,
  executeFn,
}) {
  if (!enabled) {
    return { coalesced: false, result: await executeFn() };
  }
  const key = `${clientKey}|${toolName}|${fingerprint}`;
  const existing = inFlightRequests.get(key);
  if (existing) {
    existing.waiters += 1;
    await existing.promise.catch(() => null);
    return {
      coalesced: true,
      stubText: `[在途合并 / Coalesced in-flight] ${toolName} 相同请求正在执行中，已合并到同一次执行，结果见首路返回（无需重复回传全文）。如需强制重读请带 force_reread: true。`,
    };
  }
  const entry = { startedAt: Date.now(), waiters: 0, promise: null };
  const promise = Promise.resolve().then(executeFn).finally(() => {
    inFlightRequests.delete(key);
  });
  entry.promise = promise;
  inFlightRequests.set(key, entry);
  const result = await promise;
  return { coalesced: false, result: safeCloneResult(result), mergedWaiters: entry.waiters };
}

// ===== Design D: Structured Failure & Pending-Approval Summaries + Log Retention =====

export function summarizeFailureResult(toolName, rawText, { maxChars = 800, spillFn = null, errorCategory = "runtime" } = {}) {
  const s = String(rawText || "").trim();
  if (s.length <= maxChars) return { text: s, summarized: false, spillPath: null };

  const spillPath = typeof spillFn === "function" ? spillFn(`err_${toolName}`, s) : null;
  let parsed = null;
  if (s.startsWith("{")) {
    try { parsed = JSON.parse(s); } catch {}
  }

  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const picked = {
      ok: false,
      tool: toolName,
      error_category: parsed.error_kind || parsed.error_category || errorCategory,
      ...(parsed.failed_steps !== undefined ? { failed_steps: parsed.failed_steps } : {}),
      ...(parsed.failed !== undefined ? { failed: parsed.failed } : {}),
      ...(parsed.exit_code !== undefined ? { exit_code: parsed.exit_code } : {}),
      ...(parsed.error ? { error: String(parsed.error).slice(0, 240) } : {}),
      ...(parsed.message ? { message: String(parsed.message).slice(0, 240) } : {}),
      ...(spillPath ? { full_output_path: spillPath } : {}),
      hint: spillPath ? `Inspect full error via read_file(path="${spillPath}")` : "Narrow inputs and retry.",
    };
    const json = JSON.stringify(picked);
    if (json.length <= maxChars) return { text: json, summarized: true, spillPath };
    return { text: `${json.slice(0, maxChars - 1)}…`, summarized: true, spillPath };
  }

  const lines = s.split("\n").map((l) => l.trim()).filter(Boolean);
  const errLines = lines.filter((l) => /(?:Error|AssertionError|TypeError|SyntaxError|FAIL|failed|not found|mismatch|Exit code|ENOENT|EACCES|✗|✖)/i.test(l));
  const pickedLines = errLines.length ? errLines.slice(0, 6) : lines.slice(-5);
  const footer = `\n[失败摘要(${errorCategory}) 已省 ${s.length} 字${spillPath ? `; 全文句柄: ${spillPath}` : ""}]`;
  const bodyMax = Math.max(120, maxChars - footer.length - 4);
  let body = pickedLines.join("\n");
  if (body.length > bodyMax) body = `${body.slice(0, bodyMax - 1)}…`;
  return { text: `${body}${footer}`, summarized: true, spillPath };
}

export function summarizePendingApprovalResult(toolName, rawText, { maxChars = 300 } = {}) {
  const s = String(rawText || "").trim();
  if (s.length <= maxChars) return s;
  try {
    const parsed = JSON.parse(s);
    const compact = JSON.stringify({
      ok: false,
      tool: toolName,
      ...(parsed.pin_approval_required ? { pin_approval_required: true } : {}),
      ...(parsed.handoff_required ? { handoff_required: true } : {}),
      ...(parsed.control_paused ? { control_paused: true } : {}),
      ...(parsed.guardrail_blocked ? { guardrail_blocked: true } : {}),
      ...(parsed.reason ? { reason: String(parsed.reason).slice(0, 80) } : {}),
      message: String(parsed.message || "Approval or unblock required.").slice(0, 120),
    });
    if (compact.length <= maxChars) return compact;
    return `${compact.slice(0, maxChars - 1)}…`;
  } catch {
    return `${s.slice(0, maxChars - 1)}…`;
  }
}

export function maybeCleanupOldDistilledLogs(nowMs = Date.now()) {
  if (nowMs - lastLogCleanupAt < 60 * 60 * 1000) return 0; // at most once per hour
  lastLogCleanupAt = nowMs;
  let removed = 0;
  try {
    const dir = getDistilledLogsDir();
    if (!dir || !fs.existsSync(dir)) return 0;
    const cutoff = nowMs - LOG_RETENTION_MS;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isFile()) continue;
      const full = path.join(dir, ent.name);
      try {
        const st = fs.statSync(full);
        if (st.mtimeMs < cutoff) {
          fs.unlinkSync(full);
          removed += 1;
        }
      } catch {}
    }
  } catch {}
  return removed;
}

// ===== Design E: Idempotent Build/Test/Install Command Cache (SQLite-backed) =====

const CACHEABLE_COMMAND_PATTERNS = [
  { re: /^npm\s+run\s+(?:typecheck|test(?::[a-z0-9_-]+)?|lint|check|build(?::[a-z0-9_-]+)?)\b/i, sideEffect: false },
  { re: /^npm\s+test\b/i, sideEffect: false },
  { re: /^npx\s+tsc\s+--noEmit\b/i, sideEffect: false },
  { re: /^tsc\s+--noEmit\b/i, sideEffect: false },
  { re: /^node\s+(?:--test|scripts\/run-tests\.mjs|test\/[^\s]+\.test\.js)\b/i, sideEffect: false },
  { re: /^(?:pytest|cargo\s+test|go\s+test|vitest\s+run|jest)\b/i, sideEffect: false },
  { re: /^npm\s+run\s+install:app\b/i, sideEffect: true },
];

export function classifyCacheableCommand(command) {
  const trimmed = String(command || "").trim();
  if (!trimmed || /[;&|`\n\r>]|\$\(/.test(trimmed)) return null;
  for (const rule of CACHEABLE_COMMAND_PATTERNS) {
    if (rule.re.test(trimmed)) {
      return { cacheable: true, sideEffect: rule.sideEffect, normalized: trimmed.replace(/\s+/g, " ") };
    }
  }
  return null;
}

export async function computeWorkspaceCodeFingerprint(cwd) {
  const resolved = path.resolve(cwd || process.cwd());
  const gitBin = resolveGit();
  try {
    const [headRes, statusRes] = await Promise.all([
      execFileAsync(gitBin, ["-C", resolved, "rev-parse", "HEAD"], { timeout: 3000 }).catch(() => ({ stdout: "" })),
      execFileAsync(gitBin, ["-C", resolved, "status", "--porcelain"], { timeout: 3000 }).catch(() => ({ stdout: "" })),
    ]);
    const head = String(headRes.stdout || "").trim();
    const statusLines = String(statusRes.stdout || "").trim().split("\n").filter(Boolean);
    const dirtyStats = [];
    for (const line of statusLines.slice(0, 80)) {
      const rel = line.slice(3).trim().replace(/^"|"$/g, "");
      if (!rel) continue;
      const full = path.join(resolved, rel);
      try {
        const st = await fsp.stat(full);
        dirtyStats.push(`${rel}:${st.mtimeMs}:${st.size}`);
      } catch {
        dirtyStats.push(`${rel}:deleted`);
      }
    }
    if (head || statusLines.length) {
      const h = crypto
        .createHash("sha256")
        .update(`${head}|${dirtyStats.join("|")}`, "utf8")
        .digest("hex")
        .slice(0, 16);
      return `git:${h}`;
    }
  } catch {}
  try {
    const entries = await fsp.readdir(resolved, { withFileTypes: true });
    const parts = [];
    for (const ent of entries.slice(0, 60)) {
      if (ent.name === "node_modules" || ent.name === ".git") continue;
      const st = await fsp.stat(path.join(resolved, ent.name)).catch(() => null);
      if (st) parts.push(`${ent.name}:${st.mtimeMs}:${st.size}`);
    }
    const h = crypto.createHash("sha256").update(parts.join("|"), "utf8").digest("hex").slice(0, 16);
    return `fs:${h}`;
  } catch {
    return null;
  }
}

export async function lookupCommandCache({ command, cwd, forceRerun = false, nowMs = Date.now(), tierOverride = null }) {
  if (forceRerun) return { hit: false, forceRerun: true };
  if (!isExplorationGuardEnabled(tierOverride)) return { hit: false };
  const cls = classifyCacheableCommand(command);
  if (!cls) return { hit: false };
  const resolvedCwd = path.resolve(cwd || process.cwd());
  const fp = await computeWorkspaceCodeFingerprint(resolvedCwd);
  if (!fp) return { hit: false };
  const cacheKey = `${resolvedCwd}|${cls.normalized}`;
  const rec = getGovDb().prepare("SELECT * FROM gov_cmd_cache WHERE cache_key = ?").get(cacheKey);
  const ttlMs = fp.startsWith("fs:") ? NON_GIT_CMD_CACHE_TTL_MS : LEDGER_TTL_MS;
  if (!rec || rec.fingerprint !== fp || nowMs - Number(rec.ts_ms) > ttlMs) {
    return { hit: false, cacheKey, fingerprint: fp, sideEffect: cls.sideEffect };
  }
  const recOk = Boolean(rec.ok);
  if (cls.sideEffect && !recOk) {
    return { hit: false, cacheKey, fingerprint: fp, sideEffect: cls.sideEffect };
  }
  const label = cls.sideEffect
    ? `[已安装且代码未变 / Cached install] ${cls.normalized} 于 ${formatHm(Number(rec.ts_ms))} 已成功，代码指纹 ${fp} 未变。如需重跑请带 force_rerun: true。`
    : `[缓存结论 / Cached command] ${cls.normalized} 于 ${formatHm(Number(rec.ts_ms))} ${recOk ? "通过" : "失败"}，代码指纹 ${fp} 未变。\n${rec.summary}\n如需强制重跑请带 force_rerun: true。`;
  return {
    hit: true,
    ok: recOk,
    text: label,
    savedChars: Math.max(0, Number(rec.raw_len || 0) - label.length),
    reason: cls.sideEffect ? "command_install_cached" : "command_result_cached",
  };
}

export async function recordCommandCache({ command, cwd, ok, outputText, nowMs = Date.now() }) {
  const cls = classifyCacheableCommand(command);
  if (!cls) return;
  if (cls.sideEffect && !ok) return;
  const resolvedCwd = path.resolve(cwd || process.cwd());
  const fp = await computeWorkspaceCodeFingerprint(resolvedCwd);
  if (!fp) return;
  const cacheKey = `${resolvedCwd}|${cls.normalized}`;
  const lines = String(outputText || "").split("\n").map((l) => l.trim()).filter(Boolean);
  const summaryLines = lines.filter((l) => /(?:pass|fail|error|exit code|ok|✓|✗|core:|mac:)/i.test(l)).slice(-4);
  const summary = (summaryLines.length ? summaryLines : lines.slice(-3)).join(" | ").slice(0, 320);
  const db = getGovDb();
  db.prepare(
    `INSERT INTO gov_cmd_cache (cache_key, fingerprint, ts_ms, ok, summary, raw_len, command, cwd)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET
       fingerprint = excluded.fingerprint,
       ts_ms = excluded.ts_ms,
       ok = excluded.ok,
       summary = excluded.summary,
       raw_len = excluded.raw_len`,
  ).run(cacheKey, fp, Math.round(nowMs), ok ? 1 : 0, summary, String(outputText || "").length, cls.normalized, resolvedCwd);
  try {
    const cntRow = db.prepare("SELECT COUNT(*) AS cnt FROM gov_cmd_cache").get();
    if (Number(cntRow?.cnt || 0) > MAX_CMD_CACHE_ENTRIES) {
      db.prepare(
        `DELETE FROM gov_cmd_cache WHERE cache_key IN (
           SELECT cache_key FROM gov_cmd_cache ORDER BY ts_ms ASC LIMIT ?
         )`,
      ).run(Number(cntRow.cnt) - MAX_CMD_CACHE_ENTRIES);
    }
  } catch {}
}

/**
 * Invalidate cached command results whose cwd overlaps with a mutated file/directory path.
 */
export function invalidateCommandCacheForPath(targetPathOrCwd = "") {
  try {
    const db = getGovDb();
    if (!targetPathOrCwd || targetPathOrCwd === "*") {
      const info = db.prepare("DELETE FROM gov_cmd_cache").run();
      return Number(info?.changes || 0);
    }
    const resolved = path.resolve(String(targetPathOrCwd));
    const rows = db.prepare("SELECT cache_key, cwd FROM gov_cmd_cache").all();
    let deleted = 0;
    const delStmt = db.prepare("DELETE FROM gov_cmd_cache WHERE cache_key = ?");
    for (const row of rows) {
      const cwd = path.resolve(String(row.cwd || ""));
      if (
        resolved === cwd ||
        resolved.startsWith(`${cwd}${path.sep}`) ||
        cwd.startsWith(`${resolved}${path.sep}`)
      ) {
        delStmt.run(row.cache_key);
        deleted += 1;
      }
    }
    return deleted;
  } catch {
    return 0;
  }
}

// ===== Segment State, Checkpoint Persistence & Ledger Pre-warm =====

function makeSegmentId(nowMs = Date.now()) {
  return `seg_${Math.round(nowMs).toString(36)}_${crypto.randomBytes(2).toString("hex")}`;
}

export function getSegmentState(nowMs = Date.now()) {
  const raw = getGovMeta("segment_state_v1", null);
  const parsed = safeParseJson(raw, null);
  const ctrl = getControlState();
  const stepChars = Number(ctrl?.segmentCharThreshold || 250_000);
  if (parsed && typeof parsed === "object" && parsed.segment_id) {
    const segChars = Math.max(0, Number(parsed.segment_chars || 0));
    const nextRemindAt = Math.max(stepChars, Number(parsed.next_remind_at_chars || stepChars));
    return {
      segment_id: String(parsed.segment_id),
      segment_chars: segChars,
      segment_calls: Math.max(0, Number(parsed.segment_calls || 0)),
      segment_started_at: Number(parsed.segment_started_at || nowMs),
      step_chars: stepChars,
      next_remind_at_chars: nextRemindAt,
      remind_count: Math.max(0, Number(parsed.remind_count || 0)),
      reminder_active: Boolean(parsed.reminder_active),
      last_reminded_at: Number(parsed.last_reminded_at || 0),
      last_handoff_at: Number(parsed.last_handoff_at || 0),
      prev_segment_id: String(parsed.prev_segment_id || ""),
      prev_segment_chars: Math.max(0, Number(parsed.prev_segment_chars || 0)),
      first_turn_after_handoff_chars: Math.max(0, Number(parsed.first_turn_after_handoff_chars || 0)),
      first_turn_after_handoff_calls: Math.max(0, Number(parsed.first_turn_after_handoff_calls || 0)),
      first_turn_sealed: Boolean(parsed.first_turn_sealed),
      previous_session: parsed.previous_session || null,
      history: Array.isArray(parsed.history) ? parsed.history.slice(-20) : [],
    };
  }
  const init = {
    segment_id: makeSegmentId(nowMs),
    segment_chars: 0,
    segment_calls: 0,
    segment_started_at: Math.round(nowMs),
    step_chars: stepChars,
    next_remind_at_chars: stepChars,
    remind_count: 0,
    reminder_active: false,
    last_reminded_at: 0,
    last_handoff_at: 0,
    prev_segment_id: "",
    prev_segment_chars: 0,
    first_turn_after_handoff_chars: 0,
    first_turn_after_handoff_calls: 0,
    first_turn_sealed: false,
    previous_session: null,
    history: [],
  };
  setGovMeta("segment_state_v1", JSON.stringify(init), nowMs);
  return init;
}

export function saveSegmentState(nextState, nowMs = Date.now()) {
  setGovMeta("segment_state_v1", JSON.stringify(nextState), nowMs);
  return nextState;
}

export function recordSegmentChars(chars, { nowMs = Date.now() } = {}) {
  const n = Math.max(0, Math.round(Number(chars) || 0));
  if (n <= 0) return getSegmentState(nowMs);
  const st = getSegmentState(nowMs);
  st.segment_chars += n;
  st.segment_calls += 1;
  // Track first-turn return chars right after a handoff (until boundary seals it)
  if (st.last_handoff_at > 0 && !st.first_turn_sealed) {
    st.first_turn_after_handoff_chars += n;
    st.first_turn_after_handoff_calls += 1;
  }
  return saveSegmentState(st, nowMs);
}

export function resetSegmentState(nowMs = Date.now(), { preserveHistory = true } = {}) {
  const prev = getSegmentState(nowMs);
  const ctrl = getControlState();
  const stepChars = Number(ctrl?.segmentCharThreshold || 250_000);
  const next = {
    segment_id: makeSegmentId(nowMs),
    segment_chars: 0,
    segment_calls: 0,
    segment_started_at: Math.round(nowMs),
    step_chars: stepChars,
    next_remind_at_chars: stepChars,
    remind_count: 0,
    reminder_active: false,
    last_reminded_at: 0,
    last_handoff_at: 0,
    prev_segment_id: prev.segment_id,
    prev_segment_chars: prev.segment_chars,
    first_turn_after_handoff_chars: 0,
    first_turn_after_handoff_calls: 0,
    first_turn_sealed: false,
    previous_session: null,
    history: preserveHistory ? (prev.history || []).slice(-20) : [],
  };
  return saveSegmentState(next, nowMs);
}

export function snoozeSegmentReminder(nowMs = Date.now()) {
  const st = getSegmentState(nowMs);
  const stepChars = st.step_chars;
  // Silence until cumulative chars grow by another full step (+250k standard / +500k quiet)
  st.next_remind_at_chars = Math.max(st.segment_chars + stepChars, st.next_remind_at_chars + stepChars);
  st.reminder_active = false;
  return saveSegmentState(st, nowMs);
}

export function sealFirstTurnAfterHandoff(nowMs = Date.now()) {
  const st = getSegmentState(nowMs);
  if (st.last_handoff_at > 0 && !st.first_turn_sealed && st.first_turn_after_handoff_calls > 0) {
    st.first_turn_sealed = true;
    if (Array.isArray(st.history) && st.history.length > 0) {
      const last = st.history[st.history.length - 1];
      if (last && last.segment_id === st.segment_id && last.first_turn_return_chars == null) {
        last.first_turn_return_chars = st.first_turn_after_handoff_chars;
        last.first_turn_calls = st.first_turn_after_handoff_calls;
      }
    }
    saveSegmentState(st, nowMs);
  }
  return st;
}

export function startNewSegmentAfterHandoff({
  nowMs = Date.now(),
  reason = "boundary_handoff",
  previousSession = null,
  checkpointChars = 0,
  prewarmFilesCount = 0,
} = {}) {
  const prev = getSegmentState(nowMs);
  const ctrl = getControlState();
  const stepChars = Number(ctrl?.segmentCharThreshold || 250_000);
  const newSegmentId = makeSegmentId(nowMs);
  const historyEntry = {
    segment_id: newSegmentId,
    prev_segment_id: prev.segment_id,
    prev_segment_chars: prev.segment_chars,
    prev_segment_calls: prev.segment_calls,
    reason: String(reason || "boundary_handoff"),
    checkpoint_chars: Math.max(0, Number(checkpointChars || 0)),
    prewarm_files_count: Math.max(0, Number(prewarmFilesCount || 0)),
    first_turn_return_chars: null,
    first_turn_calls: 0,
    at: new Date(nowMs).toISOString(),
  };
  const next = {
    segment_id: newSegmentId,
    segment_chars: 0,
    segment_calls: 0,
    segment_started_at: Math.round(nowMs),
    step_chars: stepChars,
    next_remind_at_chars: stepChars,
    remind_count: 0,
    reminder_active: false,
    last_reminded_at: 0,
    last_handoff_at: Math.round(nowMs),
    prev_segment_id: prev.segment_id,
    prev_segment_chars: prev.segment_chars,
    first_turn_after_handoff_chars: 0,
    first_turn_after_handoff_calls: 0,
    first_turn_sealed: false,
    previous_session: previousSession || null,
    history: [...(prev.history || []).slice(-19), historyEntry],
  };
  saveSegmentState(next, nowMs);
  return { prev, next, historyEntry };
}

export function getReadLedgerSummary({ clientId = "", limit = 25, nowMs = Date.now() } = {}) {
  const cutoff = Math.round(nowMs - LEDGER_TTL_MS);
  try {
    const db = getGovDb();
    const rows = clientId
      ? db.prepare(
          `SELECT client_key, full_path, mtime_ms, size, content_hash, total_lines, intervals_json, exact_json, updated_at_ms
           FROM gov_file_ledger
           WHERE client_key = ? AND updated_at_ms >= ?
           ORDER BY updated_at_ms DESC LIMIT ?`,
        ).all(resolveGovernanceClientKey(clientId), cutoff, Math.max(1, Math.min(100, limit)))
      : db.prepare(
          `SELECT client_key, full_path, mtime_ms, size, content_hash, total_lines, intervals_json, exact_json, updated_at_ms
           FROM gov_file_ledger
           WHERE updated_at_ms >= ?
           ORDER BY updated_at_ms DESC LIMIT ?`,
        ).all(cutoff, Math.max(1, Math.min(100, limit)));
    return rows.map((r) => ({
      client_key: r.client_key,
      full_path: r.full_path,
      mtime_ms: Number(r.mtime_ms || 0),
      size: Number(r.size || 0),
      content_hash: String(r.content_hash || ""),
      total_lines: Number(r.total_lines || 0),
      intervals: safeParseJson(r.intervals_json, []),
      exact_json: String(r.exact_json || "{}"),
      updated_at_ms: Number(r.updated_at_ms || 0),
    }));
  } catch {
    return [];
  }
}

export function prewarmReadLedgerFromCheckpoint(files = [], { clientId = "", nowMs = Date.now() } = {}) {
  if (!Array.isArray(files) || files.length === 0) return 0;
  const db = getGovDb();
  let warmed = 0;
  const targetClientKey = clientId ? resolveGovernanceClientKey(clientId) : "";
  for (const f of files.slice(0, 60)) {
    if (!f || !f.full_path) continue;
    const fullPath = String(f.full_path);
    try {
      const st = fs.statSync(fullPath);
      if (!st.isFile()) continue;
      // Only pre-warm if file has not changed on disk since it was read
      if (Number(f.size) !== st.size || Math.abs(Number(f.mtime_ms) - st.mtimeMs) > 2) continue;
      const cKey = targetClientKey || String(f.client_key || "default");
      const intervals = Array.isArray(f.intervals) ? f.intervals : [];
      db.prepare(
        `INSERT INTO gov_file_ledger
           (client_key, full_path, mtime_ms, size, content_hash, total_lines, intervals_json, exact_json, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(client_key, full_path) DO UPDATE SET
           mtime_ms = excluded.mtime_ms,
           size = excluded.size,
           content_hash = excluded.content_hash,
           total_lines = excluded.total_lines,
           intervals_json = excluded.intervals_json,
           exact_json = excluded.exact_json,
           updated_at_ms = excluded.updated_at_ms`,
      ).run(
        cKey,
        fullPath,
        st.mtimeMs,
        st.size,
        String(f.content_hash || ""),
        Number(f.total_lines || 0),
        JSON.stringify(intervals),
        String(f.exact_json || "{}"),
        Math.round(nowMs),
      );
      warmed += 1;
    } catch {
      // skip missing/inaccessible files
    }
  }
  return warmed;
}

export function saveCheckpointSnapshot(snapshot, nowMs = Date.now()) {
  if (!snapshot || !snapshot.segment_id) {
    throw new Error("checkpoint snapshot requires segment_id");
  }
  const db = getGovDb();
  const ts = Math.round(nowMs);
  db.prepare(
    `INSERT INTO gov_checkpoints (segment_id, session_key, workspace_dir, payload_json, created_at_ms, updated_at_ms)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(segment_id) DO UPDATE SET
       session_key = excluded.session_key,
       workspace_dir = excluded.workspace_dir,
       payload_json = excluded.payload_json,
       updated_at_ms = excluded.updated_at_ms`,
  ).run(
    String(snapshot.segment_id),
    String(snapshot.session_key || ""),
    String(snapshot.workspace_dir || ""),
    JSON.stringify(snapshot),
    ts,
    ts,
  );
  return snapshot;
}

export function getLatestCheckpointSnapshot(segmentId = "") {
  try {
    const db = getGovDb();
    const row = segmentId
      ? db.prepare("SELECT payload_json FROM gov_checkpoints WHERE segment_id = ?").get(String(segmentId))
      : db.prepare("SELECT payload_json FROM gov_checkpoints ORDER BY updated_at_ms DESC LIMIT 1").get();
    return row ? safeParseJson(row.payload_json, null) : null;
  } catch {
    return null;
  }
}

// ===== Per-call Audit Metadata Helper =====

export function setCallGovernanceMeta(clientKey, meta) {
  pendingAuditMetaByKey.set(String(clientKey || "default"), meta);
}

export function consumeCallGovernanceMeta(clientKey) {
  const k = String(clientKey || "default");
  const m = pendingAuditMetaByKey.get(k) || null;
  pendingAuditMetaByKey.delete(k);
  return m;
}
