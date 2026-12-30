import {
  getIntelTabCounts,
  getSetting,
  markIntelDayRead,
  updateFreebieVerification,
  updateIntelItemState,
  upsertIntelItems,
} from "../db.js";
import {
  buildManualFreebieItem,
  checkFreebiesLiveness,
} from "../freebies.js";
import {
  getSummarizerStatus,
  summarizePendingIntel,
} from "../intel_summarizer.js";
import {
  buildAskPromptForIntelItem,
  getCooperationNews,
  getCooperationResetAlerts,
  getIntelFeedView,
} from "../news.js";
import { readJsonBody, sendJson } from "./helpers.js";

/**
 * Cooperation AI Hot News, Official Releases, GitHub, Developer Forums, Kept Archives & Free Auto-Translation routes.
 */
export async function handleNewsRoutes(req, res, pathname, url, ctx = {}) {
  // P2-1 分层: news disabled in settings -> no background fetching at all.
  // Reads return an explicit disabled payload; mutations are refused.
  if (pathname.startsWith("/api/cooperation/news") && getSetting("news_enabled", "1") === "0") {
    if (req.method === "GET") {
      sendJson(res, 200, {
        ok: true,
        disabled: true,
        platforms: [],
        recent_events: [],
        items: [],
        days: [],
        tab_counts: {},
        total_unread: 0,
      });
    } else {
      sendJson(res, 403, { ok: false, disabled: true, error: "资讯热点已在设置中关闭" });
    }
    return true;
  }
  if (pathname === "/api/cooperation/news" && req.method === "GET") {
    const section = String(url?.searchParams?.get("section") || "all").trim();
    const force =
      url?.searchParams?.get("force") === "1" ||
      url?.searchParams?.get("force") === "true";
    const result = await getCooperationNews({ section, force });
    sendJson(res, 200, result);
    return true;
  }

  if (pathname === "/api/cooperation/news/resets" && req.method === "GET") {
    const force =
      url?.searchParams?.get("force") === "1" ||
      url?.searchParams?.get("force") === "true";
    const result = await getCooperationResetAlerts({ force });
    sendJson(res, 200, result);
    return true;
  }

  if (pathname === "/api/cooperation/news/feed" && req.method === "GET") {
    const tab = String(url?.searchParams?.get("tab") || "hot").trim().toLowerCase();
    const onlyUnread =
      url?.searchParams?.get("onlyUnread") === "1" ||
      url?.searchParams?.get("onlyUnread") === "true";
    const subGroup = String(url?.searchParams?.get("subGroup") || "").trim();
    const language = String(url?.searchParams?.get("language") || "").trim();
    const query = String(url?.searchParams?.get("q") || "").trim();
    const channel = String(url?.searchParams?.get("channel") || "").trim();
    const dealMode = String(url?.searchParams?.get("dealMode") || "").trim();
    const force =
      url?.searchParams?.get("force") === "1" ||
      url?.searchParams?.get("force") === "true";

    const extraSourcesEnabled = getSetting("news_extra_sources_enabled", "0") === "1";
    const mixFreebiesInHot = getSetting("freebies_mix_into_hot", "0") === "1";
    const result = await getIntelFeedView({
      tab,
      onlyUnread,
      subGroup,
      language,
      query,
      channel,
      dealMode,
      mixFreebiesInHot,
      force,
      includeExtraSources: extraSourcesEnabled || tab === "github" || tab === "forum",
      onSummarized: (sumRes) => {
        ctx.broadcastSse?.("news_updated", {
          action: "summarized",
          summarized: sumRes?.summarized || 0,
        });
      },
    });
    sendJson(res, 200, { ...result, extra_sources_enabled: extraSourcesEnabled });
    return true;
  }

  if (pathname === "/api/cooperation/news/summarizer/status" && req.method === "GET") {
    const status = await getSummarizerStatus();
    sendJson(res, 200, { ok: true, status });
    return true;
  }

  if (pathname === "/api/cooperation/news/summarize" && req.method === "POST") {
    if (ctx.verifyMutationAuth && !ctx.verifyMutationAuth(req, res)) return true;
    const body = await readJsonBody(req).catch(() => ({}));
    const outcome = await summarizePendingIntel({
      tab: String(body?.tab || "").trim().toLowerCase(),
      maxItems: Number(body?.limit || 48),
      includeFallback: Boolean(body?.includeFallback),
      onProgress: (prog) => {
        if (prog?.batch_size > 0) {
          ctx.broadcastSse?.("news_updated", {
            action: "summarized",
            summarized: prog.summarized || prog.batch_size,
            partial: true,
          });
        }
      },
    });
    if (outcome.summarized > 0) {
      ctx.broadcastSse?.("news_updated", {
        action: "summarized",
        summarized: outcome.summarized,
      });
    }
    sendJson(res, outcome.ok ? 200 : 502, outcome);
    return true;
  }

  const visibleUnreadCount = (tabCounts, fallbackTotal) => {
    if (getSetting("news_extra_sources_enabled", "0") === "1") return fallbackTotal;
    if (tabCounts && typeof tabCounts === "object") {
      return (
        Number(tabCounts.hot?.unread || 0) +
        Number(tabCounts.official?.unread || 0) +
        Number(tabCounts.freebies?.unread || 0)
      );
    }
    return fallbackTotal;
  };

  const stateMatch = pathname.match(/^\/api\/cooperation\/news\/items\/(\d+)\/state$/);
  if (stateMatch && req.method === "POST") {
    if (ctx.verifyMutationAuth && !ctx.verifyMutationAuth(req, res)) return true;
    const body = await readJsonBody(req).catch(() => ({}));
    const outcome = updateIntelItemState(Number(stateMatch[1]), body?.state);
    if (!outcome.ok) {
      sendJson(res, 400, outcome);
      return true;
    }
    const effectiveTotalUnread = visibleUnreadCount(outcome.tab_counts, outcome.total_unread);
    ctx.broadcastSse?.("news_updated", {
      action: "state",
      id: Number(stateMatch[1]),
      state: outcome.item?.user_state,
      tab_counts: outcome.tab_counts,
      total_unread: effectiveTotalUnread,
    });
    sendJson(res, 200, { ...outcome, total_unread: effectiveTotalUnread });
    return true;
  }

  const askMatch = pathname.match(/^\/api\/cooperation\/news\/items\/(\d+)\/ask$/);
  if (askMatch && req.method === "POST") {
    if (ctx.verifyMutationAuth && !ctx.verifyMutationAuth(req, res)) return true;
    const outcome = await buildAskPromptForIntelItem(Number(askMatch[1]));
    if (!outcome.ok) {
      sendJson(res, 404, outcome);
      return true;
    }
    const effectiveTotalUnread = outcome.tab_counts
      ? visibleUnreadCount(outcome.tab_counts, outcome.total_unread)
      : outcome.total_unread;
    if (outcome.tab_counts) {
      ctx.broadcastSse?.("news_updated", {
        action: "ask",
        id: Number(askMatch[1]),
        tab_counts: outcome.tab_counts,
        total_unread: effectiveTotalUnread,
      });
    }
    sendJson(res, 200, { ...outcome, total_unread: effectiveTotalUnread });
    return true;
  }

  const dayReadMatch = pathname.match(/^\/api\/cooperation\/news\/days\/(\d{4}-\d{2}-\d{2})\/mark-read$/);
  if (dayReadMatch && req.method === "POST") {
    if (ctx.verifyMutationAuth && !ctx.verifyMutationAuth(req, res)) return true;
    const body = await readJsonBody(req).catch(() => ({}));
    const outcome = markIntelDayRead(dayReadMatch[1], String(body?.tab || "").trim());
    if (!outcome.ok) {
      sendJson(res, 400, outcome);
      return true;
    }
    const effectiveTotalUnread = visibleUnreadCount(outcome.tab_counts, outcome.total_unread);
    ctx.broadcastSse?.("news_updated", {
      action: "mark_day_read",
      day_key: dayReadMatch[1],
      tab_counts: outcome.tab_counts,
      total_unread: effectiveTotalUnread,
    });
    sendJson(res, 200, { ...outcome, total_unread: effectiveTotalUnread });
    return true;
  }

  if (pathname === "/api/cooperation/news/freebies/manual" && req.method === "POST") {
    if (ctx.verifyMutationAuth && !ctx.verifyMutationAuth(req, res)) return true;
    const body = await readJsonBody(req).catch(() => ({}));
    const built = buildManualFreebieItem(body);
    if (!built.ok) {
      sendJson(res, 400, built);
      return true;
    }
    const syncRes = upsertIntelItems([built.item]);
    const counts = getIntelTabCounts();
    const effectiveTotalUnread = visibleUnreadCount(counts.tab_counts, counts.total_unread);
    ctx.broadcastSse?.("news_updated", {
      action: "freebie_manual",
      tab_counts: counts.tab_counts,
      total_unread: effectiveTotalUnread,
    });
    sendJson(res, 200, {
      ok: true,
      sync: syncRes,
      tab_counts: counts.tab_counts,
      total_unread: effectiveTotalUnread,
    });
    return true;
  }

  if (pathname === "/api/cooperation/news/freebies/check-liveness" && req.method === "POST") {
    if (ctx.verifyMutationAuth && !ctx.verifyMutationAuth(req, res)) return true;
    const body = await readJsonBody(req).catch(() => ({}));
    const outcome = await checkFreebiesLiveness({
      limit: Number(body?.limit || 15),
    });
    if (outcome.auto_hidden > 0) {
      const counts = getIntelTabCounts();
      ctx.broadcastSse?.("news_updated", {
        action: "freebie_liveness",
        tab_counts: counts.tab_counts,
        total_unread: visibleUnreadCount(counts.tab_counts, counts.total_unread),
      });
    }
    sendJson(res, 200, outcome);
    return true;
  }

  const verifyMatch = pathname.match(/^\/api\/cooperation\/news\/items\/(\d+)\/verify$/);
  if (verifyMatch && req.method === "POST") {
    if (ctx.verifyMutationAuth && !ctx.verifyMutationAuth(req, res)) return true;
    const body = await readJsonBody(req).catch(() => ({}));
    const outcome = updateFreebieVerification(Number(verifyMatch[1]), {
      qualityTier: String(body?.quality_tier || "").trim(),
      markDead: Boolean(body?.mark_dead),
    });
    if (!outcome.ok) {
      sendJson(res, 400, outcome);
      return true;
    }
    const effectiveTotalUnread = visibleUnreadCount(outcome.tab_counts, outcome.total_unread);
    ctx.broadcastSse?.("news_updated", {
      action: "verify",
      id: Number(verifyMatch[1]),
      tab_counts: outcome.tab_counts,
      total_unread: effectiveTotalUnread,
    });
    sendJson(res, 200, { ...outcome, total_unread: effectiveTotalUnread });
    return true;
  }

  return false;
}
