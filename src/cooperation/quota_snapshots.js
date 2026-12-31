/**
 * Periodic Quota Snapshot Sampler (SQLite-backed):
 * Records remaining quota percentage per provider + account so pre/post
 * governance quota burn can be audited against real remaining-percentage history.
 */

import { getDb } from "./db.js";

const DEFAULT_MIN_INTERVAL_MS = 5 * 60 * 1000;
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
let schemaReady = false;
let lastPruneAt = 0;

function ensureQuotaSnapshotsTable(db) {
  if (schemaReady) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS quota_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts_ms INTEGER NOT NULL,
      provider TEXT NOT NULL,
      account_id TEXT NOT NULL,
      account_label TEXT NOT NULL DEFAULT '',
      remaining_pct REAL,
      status TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT '',
      raw_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_quota_snapshots_ts ON quota_snapshots(ts_ms DESC);
    CREATE INDEX IF NOT EXISTS idx_quota_snapshots_prov ON quota_snapshots(provider, account_id, ts_ms DESC);
  `);
  schemaReady = true;
}

export function resetQuotaSnapshotsSchemaCache() {
  schemaReady = false;
  lastPruneAt = 0;
}

export function extractRemainingPct(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return null;
  if (typeof snapshot.remaining_pct === "number" && Number.isFinite(snapshot.remaining_pct)) {
    return Number(snapshot.remaining_pct.toFixed(2));
  }
  const windows = Array.isArray(snapshot.windows)
    ? snapshot.windows
    : (Array.isArray(snapshot.unifiedRecord?.windows) ? snapshot.unifiedRecord.windows : []);
  const pcts = [];
  for (const w of windows) {
    const val = w?.remainingPercent ?? w?.remainingPct ?? w?.remaining_percent ?? w?.remaining_pct;
    if (typeof val === "number" && Number.isFinite(val)) {
      pcts.push(Math.max(0, Math.min(100, val)));
    }
  }
  if (pcts.length > 0) {
    return Number(Math.min(...pcts).toFixed(2));
  }
  return null;
}

export function recordQuotaSnapshotSample({
  provider,
  accountId = "default",
  accountLabel = "",
  remainingPct = undefined,
  status = "",
  source = "",
  snapshot = null,
  nowMs = Date.now(),
  minIntervalMs = DEFAULT_MIN_INTERVAL_MS,
  force = false,
} = {}) {
  const prov = String(provider || "").trim().toLowerCase();
  if (!prov) return { recorded: false, reason: "missing_provider" };
  const acct = String(accountId || "default").trim();
  const pct = remainingPct !== undefined && remainingPct !== null
    ? Number(Number(remainingPct).toFixed(2))
    : extractRemainingPct(snapshot);

  const db = getDb();
  ensureQuotaSnapshotsTable(db);

  if (!force) {
    const last = db
      .prepare(
        `SELECT ts_ms, remaining_pct FROM quota_snapshots
         WHERE provider = ? AND account_id = ?
         ORDER BY ts_ms DESC LIMIT 1`,
      )
      .get(prov, acct);
    if (last) {
      const elapsed = nowMs - Number(last.ts_ms || 0);
      const prevPct = last.remaining_pct === null || last.remaining_pct === undefined ? null : Number(last.remaining_pct);
      const pctDelta = pct !== null && prevPct !== null ? Math.abs(pct - prevPct) : (pct === prevPct ? 0 : 100);
      if (elapsed < minIntervalMs && pctDelta < 1) {
        return { recorded: false, reason: "throttled" };
      }
    }
  }

  const compactRaw = snapshot && typeof snapshot === "object"
    ? JSON.stringify({
        plan: snapshot.plan || "",
        status: snapshot.status || status || "",
        stale: Boolean(snapshot.stale),
        windows: Array.isArray(snapshot.windows)
          ? snapshot.windows.slice(0, 6).map((w) => ({
              label: w?.label || w?.name || "",
              remainingPercent: w?.remainingPercent ?? w?.remainingPct ?? null,
              resetAt: w?.resetAt || w?.resetLabel || "",
            }))
          : [],
      })
    : "{}";

  const info = db
    .prepare(
      `INSERT INTO quota_snapshots (ts_ms, provider, account_id, account_label, remaining_pct, status, source, raw_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      Math.round(nowMs),
      prov,
      acct,
      String(accountLabel || "").slice(0, 80),
      pct,
      String(status || snapshot?.status || "").slice(0, 40),
      String(source || snapshot?.source || "").slice(0, 40),
      compactRaw,
    );

  if (nowMs - lastPruneAt > 60 * 60 * 1000) {
    lastPruneAt = nowMs;
    try {
      db.prepare("DELETE FROM quota_snapshots WHERE ts_ms < ?").run(Math.round(nowMs - RETENTION_MS));
    } catch {}
  }

  return { recorded: true, id: Number(info?.lastInsertRowid || 0), remaining_pct: pct };
}

export function listQuotaSnapshots({ provider = "", accountId = "", sinceMs = 0, limit = 100 } = {}) {
  const db = getDb();
  ensureQuotaSnapshotsTable(db);
  const clauses = [];
  const params = [];
  if (provider) {
    clauses.push("provider = ?");
    params.push(String(provider).trim().toLowerCase());
  }
  if (accountId) {
    clauses.push("account_id = ?");
    params.push(String(accountId).trim());
  }
  if (Number.isFinite(Number(sinceMs)) && Number(sinceMs) > 0) {
    clauses.push("ts_ms >= ?");
    params.push(Math.round(Number(sinceMs)));
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const lim = Math.max(1, Math.min(500, Number(limit) || 100));
  params.push(lim);
  const rows = db
    .prepare(`SELECT * FROM quota_snapshots ${where} ORDER BY ts_ms DESC LIMIT ?`)
    .all(...params);
  return rows.map((r) => ({
    id: Number(r.id),
    ts_ms: Number(r.ts_ms),
    timestamp: new Date(Number(r.ts_ms)).toISOString(),
    provider: r.provider,
    account_id: r.account_id,
    account_label: r.account_label || "",
    remaining_pct: r.remaining_pct === null || r.remaining_pct === undefined ? null : Number(r.remaining_pct),
    status: r.status || "",
    source: r.source || "",
    detail: (() => {
      try { return JSON.parse(r.raw_json || "{}"); } catch { return {}; }
    })(),
  }));
}
