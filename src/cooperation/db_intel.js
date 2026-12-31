import { DatabaseSync } from "node:sqlite";
import { emitChange, getDb, nowIso } from "./db.js";
import { normalizeDbTags, parseDbJsonArray } from "./db_shared.js";

function parseJsonArray(raw) { return parseDbJsonArray(raw); }
function normalizeTags(tags) { return normalizeDbTags(tags); }

// ==================== INTEL / DAILY AI NEWS ====================

const VALID_INTEL_TABS = new Set(["hot", "official", "freebies", "github", "forum"]);
const VALID_INTEL_STATES = new Set(["unread", "read", "kept", "deleted"]);

function parseJsonObject(raw) {
  if (!raw) return {};
  if (typeof raw === "object" && !Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function formatIntelRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    tab_group: row.tab_group,
    sub_group: row.sub_group || "",
    origin_channel: row.origin_channel || "direct",
    source_label: row.source_label || "",
    source_kind: row.source_kind || "media",
    canonical_url: row.canonical_url,
    url: row.url,
    context_url: row.context_url || "",
    title: row.title,
    title_zh: row.title_zh || "",
    summary: row.summary || "",
    one_liner: row.one_liner || "",
    dev_score: Number(row.dev_score || 0),
    tags: parseJsonArray(row.tags_json),
    action_hint: row.action_hint || "",
    process_status: row.process_status || "pending",
    summarized_at: row.summarized_at || null,
    language: row.language || "",
    version: row.version || "",
    rank_num: Number(row.rank_num || 0),
    metrics: parseJsonObject(row.metrics_json),
    cross_source_count: Number(row.cross_source_count || 1),
    day_key: row.day_key,
    published_at: row.published_at,
    fetched_at: row.fetched_at,
    user_state: VALID_INTEL_STATES.has(row.user_state) ? row.user_state : "unread",
    read_at: row.read_at || null,
    kept_at: row.kept_at || null,
    deleted_at: row.deleted_at || null,
    expires_at: row.expires_at || null,
    quota_text: row.quota_text || "",
    gate_text: row.gate_text || "",
    quality_tier: row.quality_tier || "",
    risk_note: row.risk_note || "",
    deal_mode: row.deal_mode || "window",
    channel: row.channel || "ai_cloud",
    dead_count: Number(row.dead_count || 0),
    last_checked_at: row.last_checked_at || null,
  };
}

export function countIntelItems() {
  const db = getDb();
  const row = db.prepare("SELECT COUNT(*) AS cnt FROM intel_items WHERE user_state != 'deleted'").get();
  return Number(row?.cnt || 0);
}

export function getIntelItemById(id) {
  const db = getDb();
  const numId = Number(id);
  if (!Number.isFinite(numId) || numId <= 0) return null;
  const row = db.prepare("SELECT * FROM intel_items WHERE id = ?").get(numId);
  return formatIntelRow(row);
}

export function getIntelTabCounts() {
  const db = getDb();
  const now = nowIso();
  const rows = db
    .prepare(
      `SELECT tab_group, user_state, COUNT(*) AS cnt
       FROM intel_items
       WHERE user_state != 'deleted'
         AND (tab_group != 'freebies' OR (dead_count < 3 AND (expires_at IS NULL OR expires_at = '' OR expires_at > ?)))
       GROUP BY tab_group, user_state`,
    )
    .all(now);

  const counts = {
    hot: { unread: 0, total: 0 },
    official: { unread: 0, total: 0 },
    freebies: { unread: 0, total: 0 },
    github: { unread: 0, total: 0 },
    forum: { unread: 0, total: 0 },
    kept: { unread: 0, total: 0 },
  };

  for (const r of rows) {
    const cnt = Number(r.cnt || 0);
    const tab = VALID_INTEL_TABS.has(r.tab_group) ? r.tab_group : "hot";
    counts[tab].total += cnt;
    if (r.user_state === "unread") {
      counts[tab].unread += cnt;
    }
    if (r.user_state === "kept") {
      counts.kept.total += cnt;
    }
  }

  const totalUnread =
    counts.hot.unread + counts.official.unread + counts.freebies.unread + counts.github.unread + counts.forum.unread;

  return { tab_counts: counts, total_unread: totalUnread };
}

/**
 * Batch upsert normalized intel items into SQLite.
 * CRITICAL: Items with user_state = 'deleted' are strictly skipped to prevent resurrection.
 * Existing read/kept states are strictly preserved across refreshes.
 */
export function upsertIntelItems(items = []) {
  if (!Array.isArray(items) || items.length === 0) {
    return { inserted: 0, updated: 0, skipped_deleted: 0 };
  }
  const db = getDb();
  const now = nowIso();

  const findStmt = db.prepare(
    `SELECT id, user_state, summary, context_url, metrics_json, rank_num,
            cross_source_count, source_label, origin_channel, tab_group, sub_group, language, version,
            expires_at, quota_text, gate_text, quality_tier, risk_note, deal_mode, channel
     FROM intel_items
     WHERE canonical_url = ?`,
  );

  const insertStmt = db.prepare(
    `INSERT INTO intel_items (
      tab_group, sub_group, origin_channel, source_label, source_kind,
      canonical_url, url, context_url, title, summary,
      language, version, rank_num, metrics_json, cross_source_count,
      day_key, published_at, fetched_at, user_state,
      expires_at, quota_text, gate_text, quality_tier, risk_note, deal_mode, channel
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unread', ?, ?, ?, ?, ?, ?, ?)`,
  );

  const updateStmt = db.prepare(
    `UPDATE intel_items
     SET summary = ?,
         context_url = ?,
         metrics_json = ?,
         rank_num = ?,
         cross_source_count = ?,
         language = ?,
         version = ?,
         fetched_at = ?,
         expires_at = ?,
         quota_text = ?,
         gate_text = ?,
         quality_tier = ?,
         risk_note = ?,
         deal_mode = ?,
         channel = ?
     WHERE id = ?`,
  );

  let inserted = 0;
  let updated = 0;
  let skippedDeleted = 0;

  db.exec("BEGIN");
  try {
    for (const raw of items) {
      const canonical = String(raw?.canonical_url || "").trim();
      const title = String(raw?.title || "").trim();
      const url = String(raw?.url || canonical).trim();
      if (!canonical || !title || !url) continue;

      const tabGroup = VALID_INTEL_TABS.has(raw.tab_group) ? raw.tab_group : "hot";
      const subGroup = String(raw.sub_group || "").trim();
      const originChannel = raw.origin_channel === "aihot" ? "aihot" : "direct";
      const sourceLabel = String(raw.source_label || "AI 资讯").trim();
      const sourceKind = String(raw.source_kind || "media").trim();
      const contextUrl = String(raw.context_url || "").trim();
      const summary = String(raw.summary || "").trim();
      const language = String(raw.language || "").trim();
      const version = String(raw.version || "").trim();
      const rankNum = Number.isFinite(Number(raw.rank_num)) ? Number(raw.rank_num) : 0;
      const metricsObj = parseJsonObject(raw.metrics);
      const dayKey = String(raw.day_key || now.slice(0, 10)).slice(0, 10);
      const publishedAt = String(raw.published_at || now);
      const expiresAt = raw.expires_at ? String(raw.expires_at).trim() : null;
      const quotaText = String(raw.quota_text || "").trim();
      const gateText = String(raw.gate_text || "").trim();
      const qualityTier = String(raw.quality_tier || "").trim();
      const riskNote = String(raw.risk_note || "").trim();
      const dealMode = String(raw.deal_mode || "window").trim();
      const channel = String(raw.channel || "ai_cloud").trim();

      const existing = findStmt.get(canonical);
      if (existing) {
        if (existing.user_state === "deleted") {
          skippedDeleted += 1;
          continue;
        }
        const mergedMetrics = {
          ...parseJsonObject(existing.metrics_json),
          ...metricsObj,
        };
        const nextSummary = summary.length > String(existing.summary || "").length ? summary : (existing.summary || summary);
        const nextContextUrl = contextUrl || existing.context_url || "";
        const nextRank = rankNum > 0 ? rankNum : Number(existing.rank_num || 0);
        const nextLang = language || existing.language || "";
        const nextVersion = version || existing.version || "";
        const nextExpiresAt = expiresAt || existing.expires_at || null;
        const nextQuotaText = quotaText || existing.quota_text || "";
        const nextGateText = gateText || existing.gate_text || "";
        const nextQualityTier = qualityTier || existing.quality_tier || "";
        const nextRiskNote = riskNote || existing.risk_note || "";
        const nextDealMode = dealMode || existing.deal_mode || "window";
        const nextChannel = channel || existing.channel || "ai_cloud";
        const sameSource = String(existing.source_label || "").toLowerCase() === sourceLabel.toLowerCase();
        const nextCross = sameSource
          ? Number(existing.cross_source_count || 1)
          : Math.min(20, Number(existing.cross_source_count || 1) + 1);

        updateStmt.run(
          nextSummary,
          nextContextUrl,
          JSON.stringify(mergedMetrics),
          nextRank,
          nextCross,
          nextLang,
          nextVersion,
          now,
          nextExpiresAt,
          nextQuotaText,
          nextGateText,
          nextQualityTier,
          nextRiskNote,
          nextDealMode,
          nextChannel,
          existing.id,
        );
        updated += 1;
      } else {
        insertStmt.run(
          tabGroup,
          subGroup,
          originChannel,
          sourceLabel,
          sourceKind,
          canonical,
          url,
          contextUrl,
          title,
          summary,
          language,
          version,
          rankNum,
          JSON.stringify(metricsObj),
          Math.max(1, Number(raw.cross_source_count || 1)),
          dayKey,
          publishedAt,
          now,
          expiresAt,
          quotaText,
          gateText,
          qualityTier,
          riskNote,
          dealMode,
          channel,
        );
        inserted += 1;
      }
    }
    db.exec("COMMIT");
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore
    }
    throw err;
  }

  if (inserted > 0) {
    emitChange("intel_items", "synced");
  }
  return { inserted, updated, skipped_deleted: skippedDeleted };
}

export function upsertIntelDailyBrief(brief) {
  if (!brief || !brief.day_key || (!brief.headline && !brief.lead_paragraph)) return null;
  const db = getDb();
  const ts = nowIso();
  db.prepare(
    `INSERT INTO intel_daily_briefs (day_key, headline, lead_paragraph, sections_json, url, source, fetched_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(day_key) DO UPDATE SET
       headline = excluded.headline,
       lead_paragraph = excluded.lead_paragraph,
       sections_json = excluded.sections_json,
       url = excluded.url,
       source = excluded.source,
       fetched_at = excluded.fetched_at`,
  ).run(
    String(brief.day_key).slice(0, 10),
    String(brief.headline || "").trim(),
    String(brief.lead_paragraph || "").trim(),
    JSON.stringify(Array.isArray(brief.sections) ? brief.sections : []),
    String(brief.url || "https://aihot.news"),
    String(brief.source || "aihot"),
    ts,
  );
  return getLatestIntelDailyBrief();
}

export function getLatestIntelDailyBrief() {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM intel_daily_briefs ORDER BY day_key DESC LIMIT 1")
    .get();
  if (!row) return null;
  let sections = [];
  try {
    const parsed = JSON.parse(row.sections_json || "[]");
    if (Array.isArray(parsed)) sections = parsed;
  } catch {
    sections = [];
  }
  return {
    date: row.day_key,
    day_key: row.day_key,
    lead_title: row.headline,
    lead_paragraph: row.lead_paragraph || "",
    sections,
    url: row.url || "https://aihot.news",
    source: row.source || "aihot",
    fetched_at: row.fetched_at,
  };
}

/**
 * List intel items grouped by local day_key (DESC) and ordered by published_at DESC.
 */
export function listIntelFeed({
  tab = "hot",
  onlyUnread = false,
  subGroup = "",
  language = "",
  query = "",
  channel = "",
  dealMode = "",
  mixFreebiesInHot = false,
  limit = 260,
} = {}) {
  const db = getDb();
  const normTab = tab === "kept" ? "kept" : (VALID_INTEL_TABS.has(tab) ? tab : "hot");
  const maxRows = Math.max(10, Math.min(600, Number(limit || 260)));

  const clauses = [];
  const params = [];

  if (normTab === "kept") {
    clauses.push("user_state = 'kept'");
  } else if (normTab === "hot" && mixFreebiesInHot && (!subGroup || subGroup === "all")) {
    clauses.push(
      "(tab_group = 'hot' OR (tab_group = 'freebies' AND deal_mode = 'window' AND dead_count < 3 AND (expires_at IS NULL OR expires_at = '' OR expires_at > ?)))",
    );
    params.push(nowIso());
    if (onlyUnread) {
      clauses.push("user_state = 'unread'");
    } else {
      clauses.push("user_state != 'deleted'");
    }
  } else {
    clauses.push("tab_group = ?");
    params.push(normTab);
    if (normTab === "freebies") {
      clauses.push("dead_count < 3");
      clauses.push("(expires_at IS NULL OR expires_at = '' OR expires_at > ?)");
      params.push(nowIso());
      const normChannel = String(channel || "").trim();
      if (normChannel && normChannel !== "all") {
        clauses.push("channel = ?");
        params.push(normChannel);
      }
      const normMode = String(dealMode || "").trim();
      if (normMode && normMode !== "all") {
        clauses.push("deal_mode = ?");
        params.push(normMode);
      }
    }
    if (onlyUnread) {
      clauses.push("user_state = 'unread'");
    } else {
      clauses.push("user_state != 'deleted'");
    }
  }

  const CN_LEGACY_MATCHERS = {
    glm: ["%GLM%", "%智谱%", "%zai-org%"],
    minimax: ["%MiniMax%"],
    kimi: ["%Kimi%", "%moonshot%", "%月之暗面%"],
    seed: ["%Seed%", "%豆包%", "%ByteDance%"],
  };

  const sub = String(subGroup || "").trim();
  if (sub && sub !== "all") {
    const subParts = sub
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (subParts.length === 1) {
      const legacyPats = CN_LEGACY_MATCHERS[subParts[0]];
      if (legacyPats) {
        const orClauses = legacyPats.map(() => "(source_label LIKE ? OR url LIKE ? OR title LIKE ?)").join(" OR ");
        clauses.push(`(sub_group = ? OR (sub_group = 'cn_models' AND (${orClauses})))`);
        params.push(subParts[0]);
        for (const p of legacyPats) params.push(p, p, p);
      } else {
        clauses.push("sub_group = ?");
        params.push(subParts[0]);
      }
    } else if (subParts.length > 1) {
      clauses.push(`sub_group IN (${subParts.map(() => "?").join(", ")})`);
      params.push(...subParts);
    }
  }

  const lang = String(language || "").trim();
  if (lang && lang !== "all") {
    clauses.push("LOWER(language) = LOWER(?)");
    params.push(lang);
  }

  const q = String(query || "").trim();
  if (q) {
    const like = `%${q}%`;
    clauses.push(
      "(title LIKE ? OR title_zh LIKE ? OR summary LIKE ? OR one_liner LIKE ? OR source_label LIKE ? OR language LIKE ? OR version LIKE ?)",
    );
    params.push(like, like, like, like, like, like, like);
  }

  const orderBy = normTab === "freebies"
    ? `day_key DESC,
       CASE quality_tier WHEN 'official' THEN 0 WHEN 'verified' THEN 1 ELSE 2 END ASC,
       CASE WHEN expires_at IS NOT NULL AND expires_at != '' THEN 0 ELSE 1 END ASC,
       expires_at ASC,
       published_at DESC,
       id DESC`
    : "day_key DESC, published_at DESC, id DESC";

  const sql = `
    SELECT * FROM intel_items
    WHERE ${clauses.join(" AND ")}
    ORDER BY ${orderBy}
    LIMIT ?
  `;
  params.push(maxRows);

  const rows = db.prepare(sql).all(...params).map(formatIntelRow);

  const dayMap = new Map();
  for (const item of rows) {
    let bucket = dayMap.get(item.day_key);
    if (!bucket) {
      bucket = {
        day_key: item.day_key,
        total: 0,
        unread_count: 0,
        items: [],
      };
      dayMap.set(item.day_key, bucket);
    }
    bucket.items.push(item);
    bucket.total += 1;
    if (item.user_state === "unread") {
      bucket.unread_count += 1;
    }
  }

  const { tab_counts, total_unread } = getIntelTabCounts();

  return {
    tab: normTab,
    total_items: rows.length,
    total_unread,
    tab_counts,
    days: [...dayMap.values()],
  };
}

export function updateIntelItemState(id, nextState) {
  const db = getDb();
  const numId = Number(id);
  const state = String(nextState || "").trim().toLowerCase();
  if (!Number.isFinite(numId) || numId <= 0 || !VALID_INTEL_STATES.has(state)) {
    return { ok: false, error: "Invalid intel item id or state" };
  }
  const existing = db.prepare("SELECT * FROM intel_items WHERE id = ?").get(numId);
  if (!existing) {
    return { ok: false, error: "Intel item not found" };
  }
  const ts = nowIso();
  const readAt = state === "read" || state === "kept" ? (existing.read_at || ts) : (state === "unread" ? null : existing.read_at);
  const keptAt = state === "kept" ? ts : (state === "deleted" ? existing.kept_at : null);
  const deletedAt = state === "deleted" ? ts : null;

  db.prepare(
    `UPDATE intel_items
     SET user_state = ?, read_at = ?, kept_at = ?, deleted_at = ?
     WHERE id = ?`,
  ).run(state, readAt, keptAt, deletedAt, numId);

  const item = getIntelItemById(numId);
  const { tab_counts, total_unread } = getIntelTabCounts();
  emitChange("intel_items", `state_${state}`, String(numId));
  return { ok: true, item, tab_counts, total_unread };
}

export function markIntelDayRead(dayKey, tabGroup = "") {
  const db = getDb();
  const dk = String(dayKey || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dk)) {
    return { ok: false, error: "Invalid day_key format (expected YYYY-MM-DD)" };
  }
  const ts = nowIso();
  let info;
  if (tabGroup && VALID_INTEL_TABS.has(tabGroup)) {
    info = db
      .prepare(
        `UPDATE intel_items
         SET user_state = 'read', read_at = COALESCE(read_at, ?)
         WHERE day_key = ? AND tab_group = ? AND user_state = 'unread'`,
      )
      .run(ts, dk, tabGroup);
  } else {
    info = db
      .prepare(
        `UPDATE intel_items
         SET user_state = 'read', read_at = COALESCE(read_at, ?)
         WHERE day_key = ? AND user_state = 'unread'`,
      )
      .run(ts, dk);
  }
  const { tab_counts, total_unread } = getIntelTabCounts();
  emitChange("intel_items", "mark_day_read", dk);
  return {
    ok: true,
    day_key: dk,
    updated_count: Number(info?.changes || 0),
    tab_counts,
    total_unread,
  };
}

const INTEL_VACUUM_SETTING_KEY = "intel_last_vacuum_at";
const INTEL_VACUUM_INTERVAL_MS = 30 * 86400_000;
const INTEL_VACUUM_ROW_THRESHOLD = 1000;

export function pruneOldIntelItems({
  unreadDays = 30,
  readDays = 90,
  deletedDays = 180,
  vacuumRowThreshold = INTEL_VACUUM_ROW_THRESHOLD,
} = {}) {
  const db = getDb();
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const unreadCutoff = new Date(nowMs - Math.max(7, Number(unreadDays || 30)) * 86400_000).toISOString();
  const readCutoff = new Date(nowMs - Math.max(7, Number(readDays || 90)) * 86400_000).toISOString();
  const deletedCutoff = new Date(nowMs - Math.max(30, Number(deletedDays || 180)) * 86400_000).toISOString();
  // Kept items are NEVER pruned.
  // Unread freebies whose expires_at is still in the future are NEVER pruned.
  const r0 = db
    .prepare(
      `DELETE FROM intel_items
       WHERE user_state = 'unread'
         AND fetched_at < ?
         AND NOT (
           tab_group = 'freebies'
           AND expires_at IS NOT NULL
           AND expires_at != ''
           AND expires_at > ?
         )`,
    )
    .run(unreadCutoff, now);
  const r1 = db
    .prepare("DELETE FROM intel_items WHERE user_state = 'read' AND fetched_at < ?")
    .run(readCutoff);
  const r2 = db
    .prepare("DELETE FROM intel_items WHERE user_state = 'deleted' AND COALESCE(deleted_at, fetched_at) < ?")
    .run(deletedCutoff);

  const prunedUnread = Number(r0?.changes || 0);
  const prunedRead = Number(r1?.changes || 0);
  const prunedDeleted = Number(r2?.changes || 0);
  const totalPruned = prunedUnread + prunedRead + prunedDeleted;

  let vacuumed = false;
  if (totalPruned > 0) {
    try {
      const row = db
        .prepare("SELECT value FROM settings WHERE key = ?")
        .get(INTEL_VACUUM_SETTING_KEY);
      const lastVacuumMs = row?.value ? Date.parse(row.value) : 0;
      const threshold = Math.max(1, Number(vacuumRowThreshold || INTEL_VACUUM_ROW_THRESHOLD));
      const dueByVolume = totalPruned > threshold;
      const dueBySchedule =
        !Number.isFinite(lastVacuumMs) ||
        lastVacuumMs <= 0 ||
        nowMs - lastVacuumMs >= INTEL_VACUUM_INTERVAL_MS;
      if (dueByVolume || dueBySchedule) {
        db.exec("VACUUM");
        db.prepare(
          `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        ).run(INTEL_VACUUM_SETTING_KEY, now, now);
        vacuumed = true;
      }
    } catch {
      // Ignore VACUUM errors (e.g. SQLITE_BUSY or active transaction) so fetching is never affected.
    }
  }

  return {
    pruned_unread: prunedUnread,
    pruned_read: prunedRead,
    pruned_deleted: prunedDeleted,
    vacuumed,
  };
}

const VALID_PROCESS_STATUSES = new Set(["pending", "ready", "fallback", "skipped"]);

export function listIntelItemsNeedingSummary({
  tabs = ["official", "freebies", "github", "forum"],
  limit = 50,
  includeFallback = false,
} = {}) {
  const db = getDb();
  const validTabs = (Array.isArray(tabs) ? tabs : ["official", "freebies", "github", "forum"]).filter((t) =>
    VALID_INTEL_TABS.has(t),
  );
  if (!validTabs.length) return [];
  const statuses = includeFallback ? ["pending", "fallback"] : ["pending"];
  const maxRows = Math.max(1, Math.min(200, Number(limit || 50)));
  const sql = `
    SELECT * FROM intel_items
    WHERE user_state != 'deleted'
      AND tab_group IN (${validTabs.map(() => "?").join(", ")})
      AND (title_zh IS NULL OR title_zh = '')
      AND (one_liner IS NULL OR one_liner = '')
      AND process_status IN (${statuses.map(() => "?").join(", ")})
    ORDER BY day_key DESC, published_at DESC, id DESC
    LIMIT ?
  `;
  return db
    .prepare(sql)
    .all(...validTabs, ...statuses, maxRows)
    .map(formatIntelRow);
}

export function applyIntelSummaries(summaries = []) {
  if (!Array.isArray(summaries) || summaries.length === 0) return 0;
  const db = getDb();
  const ts = nowIso();
  const stmt = db.prepare(
    `UPDATE intel_items
     SET title_zh = ?,
         one_liner = ?,
         dev_score = ?,
         tags_json = ?,
         action_hint = ?,
         process_status = 'ready',
         summarized_at = ?
     WHERE id = ?`,
  );

  let updated = 0;
  db.exec("BEGIN");
  try {
    for (const s of summaries) {
      const id = Number(s?.id);
      const titleZh = String(s?.title_zh || "").trim();
      const oneLiner = String(s?.one_liner || "").trim();
      if (!Number.isFinite(id) || id <= 0 || (!titleZh && !oneLiner)) continue;
      const score = Number.isFinite(Number(s?.dev_score))
        ? Math.max(0, Math.min(10, Math.round(Number(s.dev_score))))
        : 0;
      const tagsJson = JSON.stringify(normalizeTags(s?.tags || []).slice(0, 4));
      const actionHint = String(s?.action_hint || "").trim();
      const info = stmt.run(titleZh, oneLiner, score, tagsJson, actionHint, ts, id);
      updated += Number(info?.changes || 0);
    }
    db.exec("COMMIT");
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore
    }
    throw err;
  }

  if (updated > 0) {
    emitChange("intel_items", "summarized");
  }
  return updated;
}

export function markIntelItemsProcessStatus(ids = [], status = "fallback") {
  if (!Array.isArray(ids) || ids.length === 0) return 0;
  const normStatus = VALID_PROCESS_STATUSES.has(status) ? status : "fallback";
  const cleanIds = ids.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0);
  if (!cleanIds.length) return 0;
  const db = getDb();
  const sql = `UPDATE intel_items SET process_status = ? WHERE id IN (${cleanIds.map(() => "?").join(", ")})`;
  const info = db.prepare(sql).run(normStatus, ...cleanIds);
  return Number(info?.changes || 0);
}

export function getIntelSummaryStats(todayDayKey = "") {
  const db = getDb();
  const dayPrefix = String(todayDayKey || nowIso().slice(0, 10)).slice(0, 10);
  const rows = db
    .prepare(
      `SELECT process_status, COUNT(*) AS cnt
       FROM intel_items
       WHERE user_state != 'deleted'
         AND tab_group IN ('official', 'freebies', 'github', 'forum')
       GROUP BY process_status`,
    )
    .all();

  let pendingEnglish = 0;
  let readyCount = 0;
  let fallbackCount = 0;
  for (const r of rows) {
    const cnt = Number(r.cnt || 0);
    if (r.process_status === "pending") pendingEnglish += cnt;
    else if (r.process_status === "ready") readyCount += cnt;
    else if (r.process_status === "fallback") fallbackCount += cnt;
  }

  let startUtcIso;
  const parsedDay = String(todayDayKey || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (parsedDay) {
    startUtcIso = new Date(
      Number(parsedDay[1]),
      Number(parsedDay[2]) - 1,
      Number(parsedDay[3]),
    ).toISOString();
  } else {
    startUtcIso = new Date(Date.now() - 24 * 3600_000).toISOString();
  }

  const todayRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM intel_items
       WHERE summarized_at IS NOT NULL AND summarized_at >= ?`,
    )
    .get(startUtcIso);

  return {
    pending_english: pendingEnglish,
    ready_count: readyCount,
    fallback_count: fallbackCount,
    today_summarized: Number(todayRow?.cnt || 0),
  };
}

export function listActiveFreebiesForLiveness({ limit = 20 } = {}) {
  const db = getDb();
  const maxRows = Math.max(1, Math.min(60, Number(limit || 20)));
  const now = nowIso();
  return db
    .prepare(
      `SELECT * FROM intel_items
       WHERE tab_group = 'freebies'
         AND user_state != 'deleted'
         AND dead_count < 3
         AND (expires_at IS NULL OR expires_at = '' OR expires_at > ?)
       ORDER BY CASE WHEN last_checked_at IS NULL OR last_checked_at = '' THEN 0 ELSE 1 END ASC,
                last_checked_at ASC,
                id DESC
       LIMIT ?`,
    )
    .all(now, maxRows)
    .map(formatIntelRow);
}

export function recordFreebieLiveness(id, { ok = true } = {}) {
  const db = getDb();
  const numId = Number(id);
  if (!Number.isFinite(numId) || numId <= 0) return null;
  const ts = nowIso();
  if (ok) {
    db.prepare("UPDATE intel_items SET dead_count = 0, last_checked_at = ? WHERE id = ?").run(ts, numId);
  } else {
    db.prepare("UPDATE intel_items SET dead_count = dead_count + 1, last_checked_at = ? WHERE id = ?").run(ts, numId);
  }
  return getIntelItemById(numId);
}

export function updateFreebieVerification(id, { qualityTier = "", markDead = false } = {}) {
  const db = getDb();
  const numId = Number(id);
  if (!Number.isFinite(numId) || numId <= 0) {
    return { ok: false, error: "Invalid intel item id" };
  }
  const existing = db.prepare("SELECT * FROM intel_items WHERE id = ?").get(numId);
  if (!existing) {
    return { ok: false, error: "Intel item not found" };
  }
  const ts = nowIso();
  if (markDead) {
    db.prepare("UPDATE intel_items SET dead_count = 3, last_checked_at = ? WHERE id = ?").run(ts, numId);
  } else if (["official", "verified", "unverified"].includes(qualityTier)) {
    db.prepare("UPDATE intel_items SET quality_tier = ?, last_checked_at = ? WHERE id = ?").run(qualityTier, ts, numId);
  } else {
    return { ok: false, error: "Invalid qualityTier" };
  }
  const item = getIntelItemById(numId);
  const { tab_counts, total_unread } = getIntelTabCounts();
  emitChange("intel_items", markDead ? "freebie_dead" : `freebie_${qualityTier}`, String(numId));
  return { ok: true, item, tab_counts, total_unread };
}

