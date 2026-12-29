import {
  normalizeCanonicalUrl,
  parsePublishedIso,
  toLocalDayKey,
} from "./intel_sanitizer.js";

const REQUEST_TIMEOUT_MS = 10_000;
const DEFAULT_UA = "GeminiCooperation/1.6 (+https://github.com/local/mac-mcp-server)";
const MAX_AGE_MS = 7 * 24 * 3600_000;

export const FREEBIE_URLS = {
  lowendtalkRss: "https://lowendtalk.com/categories/offers/feed.rss",
  v2exDealsJson: "https://www.v2ex.com/api/topics/show.json?node_name=deals",
  hnFreebiesJson:
    "https://hn.algolia.com/api/v1/search_by_date?query=free+tier+OR+free+API+OR+free+credits+OR+free+VPS&tags=story&hitsPerPage=20",
  linuxdoWelfareRss: "https://linux.do/tag/%E7%A6%8F%E5%88%A9%E7%BE%8A%E6%AF%9B.rss",
  nodeseekRss: "https://rss.nodeseek.com/",
  openrouterModelsJson: "https://openrouter.ai/api/v1/models",
};

const EXCLUDE_RE =
  /(收\s*key|求购|出号|代充|拼车|合租|接码|刷单|发卡网|机场推荐|vpn\s*促销|梯子|翻墙|来写第一条|某站送上亿|有偿求|高价收)/i;

const FREEBIE_SIGNAL_RE =
  /(0\s*元|免费|free\b|免绑卡|no\s*credit\s*card|注册送|签到|积分|限时|限免|白嫖|羊毛|福利|送\s*\d+|赠\s*\d+|credits?|coupon|promo|giveaway|voucher|token|额度|试用|体验卡|特惠|史低|\$\s*0\b|¥\s*0\b)/i;

const CATEGORY_RULES = [
  {
    subGroup: "official_promo",
    re: /(腾讯云|阿里云|华为云|火山引擎|火山方舟|阿里云百炼|aws\s*activate|azure\s*for\s*students|oracle\s*cloud|google\s*cloud|cloudflare\s*workers|官方活动|校园计划|开发者活动|openrouter)/i,
  },
  {
    subGroup: "api_quota",
    re: /(api|token|额度|credits?|中转站|公益站|大模型|llm|gemini|claude|openai|deepseek|glm|智谱|硅基流动|魔搭|modelscope|groq|kimi|minimax|qwen)/i,
  },
  {
    subGroup: "vps_cloud",
    re: /(vps|云服务器|免费机|云电脑|gpu|算力|主机|服务器|hosting|kvm|nat\s*vps|服务器免费|域名|domain|registrar|对象存储|r2\b|s3\b)/i,
  },
  {
    subGroup: "ai_tool",
    re: /(ide|agent|智能体|cursor|windsurf|trae|copilot|jetbrains|生图|绘图|视频生成|tts|语音|即梦|可灵|万相|suno|编程工具|ai\s*工具)/i,
  },
];

const RISK_PROXY_RE = /(公益站|公益中转|中转站|new\s*api|one\s*api|aff|邀请码|返利)/i;
const VERIFIED_SIGNAL_RE = /(实测|亲测|已领|已到账|可用|verified|confirmed|worked)/i;
const OFFICIAL_SIGNAL_RE =
  /(官方|official|腾讯云|阿里云|华为云|google|oracle|azure|aws|cloudflare|openrouter|github|智谱|魔搭|硅基流动|火山方舟|阿里云百炼)/i;

function decodeHtml(input) {
  if (!input) return "";
  return String(input)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch {
        return "";
      }
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      try {
        return String.fromCodePoint(parseInt(dec, 10));
      } catch {
        return "";
      }
    })
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function stripTags(html) {
  if (!html) return "";
  return decodeHtml(
    String(html)
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  );
}

function truncate(text, maxLen = 200) {
  const s = String(text || "").trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen - 1).trim()}…`;
}

function parseRssItems(xml, limit = 24) {
  const out = [];
  const itemRegex = /<(?:item|entry)\b[^>]*>([\s\S]*?)<\/(?:item|entry)>/gi;
  let match;
  while ((match = itemRegex.exec(String(xml || ""))) !== null && out.length < limit) {
    const block = match[1];
    const pick = (tag) => {
      const m = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
      return m ? m[1] : "";
    };
    const title = stripTags(pick("title"));
    let link = stripTags(pick("link"));
    if (!link) {
      const hrefMatch = block.match(/<link\b[^>]*href=["']([^"']+)["']/i);
      if (hrefMatch) link = decodeHtml(hrefMatch[1]);
    }
    const summary = truncate(
      stripTags(pick("description") || pick("summary") || pick("content:encoded") || pick("content")),
      220,
    );
    const pubDate = stripTags(pick("pubDate") || pick("published") || pick("updated") || pick("dc:date"));
    if (title && link && /^https?:\/\//i.test(link)) {
      out.push({ title, url: link, summary, published_at: pubDate });
    }
  }
  return out;
}

/**
 * Extract a concise benefit/quota snippet from title + summary.
 */
export function extractQuotaText(title = "", summary = "") {
  const text = `${title} ${summary}`;
  const patterns = [
    /(\d+\s*[核cC]\s*\d+\s*[gG](?:\s*\d+\s*[天月年])?)/i,
    /((?:注册送|赠送|免费领|白嫖|送)\s*[¥$]?\s*\d+(?:\.\d+)?\s*(?:万|亿|k|K|M)?\s*(?:Token|tokens|积分|元|美元|刀|credits?|天|个月|年)?)/i,
    /(\$\s*\d+(?:\.\d+)?(?:\s*\/\s*(?:mo|month|yr|year))?\s*(?:credits?|free|off|vps)?)/i,
    /(¥\s*\d+(?:\.\d+)?(?:\s*\/\s*(?:月|年))?)/i,
    /(\d+(?:\.\d+)?\s*(?:万|亿|M|K)\s*Tokens?)/i,
    /(永久免费|免费层|free\s*tier|0\s*元领|限时免费|限免)/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) {
      return m[1].replace(/\s+/g, " ").trim().slice(0, 36);
    }
  }
  return "";
}

/**
 * Extract eligibility/threshold badges (e.g. 免绑卡 / 需实名 / 新号专属).
 */
export function extractGateText(title = "", summary = "") {
  const text = `${title} ${summary}`;
  const badges = [];
  if (/(免绑卡|无需绑卡|no\s*credit\s*card|no\s*cc\b)/i.test(text)) badges.push("免绑卡");
  else if (/(需绑卡|绑卡|credit\s*card\s*required)/i.test(text)) badges.push("需绑卡");
  if (/(需实名|实名认证)/i.test(text)) badges.push("需实名");
  if (/(新号专属|新用户|新客|new\s*users?\s*only)/i.test(text)) badges.push("新号专属");
  if (/(学生|student|edu\b|教育优惠)/i.test(text)) badges.push("限学生");
  if (/(限量|名额|limited)/i.test(text)) badges.push("限量");
  return badges.slice(0, 2).join(" · ");
}

/**
 * Extract explicit expiration ISO timestamp if mentioned in title/summary.
 */
export function extractExpiresAt(title = "", summary = "", nowMs = Date.now()) {
  const text = `${title} ${summary}`;

  // 1. Explicit YYYY-MM-DD or YYYY/MM/DD near deadline words
  const fullDate = text.match(/(?:截止|到期|结束|valid\s*until|expires?|ends?)\s*[:：]?\s*(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})/i);
  if (fullDate) {
    const d = new Date(Number(fullDate[1]), Number(fullDate[2]) - 1, Number(fullDate[3]), 23, 59, 59);
    if (Number.isFinite(d.getTime())) return d.toISOString();
  }

  // 2. MM月DD日截止 / 截止MM-DD
  const mdDate =
    text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?\s*(?:截止|到期|结束)/i) ||
    text.match(/(?:截止|到期|结束)\s*[:：]?\s*(\d{1,2})[-/.月](\d{1,2})/i);
  if (mdDate) {
    const now = new Date(nowMs);
    const month = Number(mdDate[1]);
    const day = Number(mdDate[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      let year = now.getFullYear();
      let candidate = new Date(year, month - 1, day, 23, 59, 59);
      // Handle year rollover (e.g., Dec 29 mentioning Jan 3)
      if (candidate.getTime() < nowMs - 180 * 86400_000) {
        candidate = new Date(year + 1, month - 1, day, 23, 59, 59);
      }
      if (Number.isFinite(candidate.getTime())) return candidate.toISOString();
    }
  }

  // 3. Relative window: "今晚" / "今日截止" / "48小时" / "72h"
  if (/(今晚|今日截止|今天截止|tonight|ends?\s*today)/i.test(text)) {
    const endOfDay = new Date(nowMs);
    endOfDay.setHours(23, 59, 59, 0);
    return endOfDay.toISOString();
  }
  const relHours = text.match(/(?:剩余|仅剩|限时|within|lasts?)\s*(\d{1,2})\s*(?:小时|h|hours?)/i);
  if (relHours) {
    const hrs = Number(relHours[1]);
    if (hrs >= 1 && hrs <= 168) {
      return new Date(nowMs + hrs * 3600_000).toISOString();
    }
  }

  return null;
}

/**
 * Evaluate and normalize a raw freebie candidate according to §3.4 & 12-28 rules.
 * Returns null when filtered out (expired, too old, noisy, or off-topic).
 */
export function evaluateFreebieCandidate(raw, { nowMs = Date.now(), forceOfficial = false } = {}) {
  const title = String(raw?.title || "").trim();
  const url = String(raw?.url || "").trim();
  const summary = String(raw?.summary || "").trim();
  if (!title || !url || !/^https?:\/\//i.test(url)) return null;

  const haystack = `${title} ${summary}`;
  if (EXCLUDE_RE.test(haystack)) return null;

  // Match category whitelist
  let subGroup = String(raw?.sub_group || "").trim();
  if (!subGroup) {
    for (const rule of CATEGORY_RULES) {
      if (rule.re.test(haystack)) {
        subGroup = rule.subGroup;
        break;
      }
    }
  }
  if (!subGroup) return null;

  // Require at least one freebie/promo signal unless explicitly official
  if (!forceOfficial && !FREEBIE_SIGNAL_RE.test(haystack)) {
    return null;
  }

  const publishedAt = parsePublishedIso(raw?.published_at, new Date(nowMs).toISOString());
  const pubMs = Date.parse(publishedAt);
  const expiresAt = raw?.expires_at || extractExpiresAt(title, summary, nowMs);
  const expMs = expiresAt ? Date.parse(expiresAt) : NaN;

  // Auto-drop already expired items
  if (Number.isFinite(expMs) && expMs <= nowMs) {
    return null;
  }

  // Enforce 7-day freshness window (unless still actively before explicit expires_at)
  if (Number.isFinite(pubMs) && nowMs - pubMs > MAX_AGE_MS && !(Number.isFinite(expMs) && expMs > nowMs)) {
    return null;
  }

  const isRiskProxy = RISK_PROXY_RE.test(haystack);
  let qualityTier = String(raw?.quality_tier || "").trim();
  if (!qualityTier) {
    if (forceOfficial || (!isRiskProxy && OFFICIAL_SIGNAL_RE.test(haystack) && raw?.source_kind === "official")) {
      qualityTier = "official";
    } else if (VERIFIED_SIGNAL_RE.test(haystack)) {
      qualityTier = "verified";
    } else {
      qualityTier = "unverified";
    }
  }

  const quotaText = String(raw?.quota_text || "").trim() || extractQuotaText(title, summary);
  const gateText = String(raw?.gate_text || "").trim() || extractGateText(title, summary);
  const riskNote =
    String(raw?.risk_note || "").trim() ||
    (isRiskProxy ? "公益中转/推广链接存在失效或盗 Key 风险，建议小号隔离使用" : "");

  const canonical = normalizeCanonicalUrl(url, `freebie-${title.slice(0, 48)}`);
  if (!canonical) return null;

  return {
    tab_group: "freebies",
    sub_group: subGroup,
    origin_channel: "direct",
    source_label: String(raw?.source_label || "羊毛精选").trim(),
    source_kind: qualityTier === "official" ? "official" : "forum",
    canonical_url: canonical,
    url,
    context_url: String(raw?.context_url || "").trim(),
    title,
    summary: truncate(summary, 200),
    day_key: toLocalDayKey(publishedAt),
    published_at: publishedAt,
    expires_at: expiresAt || null,
    quota_text: quotaText,
    gate_text: gateText,
    quality_tier: qualityTier,
    risk_note: riskNote,
    metrics: raw?.metrics && typeof raw.metrics === "object" ? raw.metrics : {},
  };
}

async function safeFetch(url, { fetchFn = fetch, headers = {}, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  const res = await fetchFn(url, {
    headers: {
      "User-Agent": DEFAULT_UA,
      Accept: "*/*",
      ...headers,
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res;
}

async function fetchLowEndTalk({ fetchFn, nowMs }) {
  const res = await safeFetch(FREEBIE_URLS.lowendtalkRss, { fetchFn });
  const xml = await res.text();
  const parsed = parseRssItems(xml, 20);
  const items = [];
  for (const it of parsed) {
    const evaluated = evaluateFreebieCandidate(
      {
        ...it,
        sub_group: "vps_cloud",
        source_label: "LowEndTalk",
      },
      { nowMs },
    );
    if (evaluated) items.push(evaluated);
  }
  return items;
}

async function fetchV2exDeals({ fetchFn, nowMs }) {
  const res = await safeFetch(FREEBIE_URLS.v2exDealsJson, {
    fetchFn,
    headers: { Accept: "application/json" },
  });
  const list = await res.json();
  const items = [];
  for (const t of Array.isArray(list) ? list.slice(0, 25) : []) {
    const publishedAt = t?.created ? new Date(Number(t.created) * 1000).toISOString() : undefined;
    const evaluated = evaluateFreebieCandidate(
      {
        title: t?.title,
        url: t?.url || (t?.id ? `https://www.v2ex.com/t/${t.id}` : ""),
        summary: stripTags(t?.content || "").slice(0, 220),
        published_at: publishedAt,
        source_label: "V2EX · 优惠",
        metrics: { comments: Number(t?.replies || 0) },
      },
      { nowMs },
    );
    if (evaluated) items.push(evaluated);
  }
  return items;
}

async function fetchHnFreebies({ fetchFn, nowMs }) {
  const res = await safeFetch(FREEBIE_URLS.hnFreebiesJson, {
    fetchFn,
    headers: { Accept: "application/json" },
  });
  const json = await res.json();
  const hits = Array.isArray(json?.hits) ? json.hits : [];
  const items = [];
  for (const h of hits) {
    const hnUrl = h?.objectID ? `https://news.ycombinator.com/item?id=${h.objectID}` : "";
    const evaluated = evaluateFreebieCandidate(
      {
        title: h?.title,
        url: h?.url || hnUrl,
        context_url: h?.url ? hnUrl : "",
        summary: h?.story_text ? stripTags(h.story_text).slice(0, 200) : "",
        published_at: h?.created_at,
        source_label: "Hacker News",
        metrics: {
          points: Number(h?.points || 0),
          comments: Number(h?.num_comments || 0),
        },
      },
      { nowMs },
    );
    if (evaluated) items.push(evaluated);
  }
  return items;
}

async function fetchLinuxDoWelfare({ fetchFn, nowMs }) {
  const res = await safeFetch(FREEBIE_URLS.linuxdoWelfareRss, { fetchFn });
  const xml = await res.text();
  const parsed = parseRssItems(xml, 24);
  const items = [];
  for (const it of parsed) {
    const evaluated = evaluateFreebieCandidate(
      {
        ...it,
        source_label: "linux.do · 福利羊毛",
      },
      { nowMs },
    );
    if (evaluated) items.push(evaluated);
  }
  return items;
}

async function fetchNodeSeekRss({ fetchFn, nowMs }) {
  const res = await safeFetch(FREEBIE_URLS.nodeseekRss, { fetchFn });
  const xml = await res.text();
  const parsed = parseRssItems(xml, 25);
  const items = [];
  for (const it of parsed) {
    const evaluated = evaluateFreebieCandidate(
      {
        ...it,
        source_label: "NodeSeek",
      },
      { nowMs },
    );
    if (evaluated) items.push(evaluated);
  }
  return items;
}

async function fetchOpenRouterFreeModels({ fetchFn, nowMs }) {
  const res = await safeFetch(FREEBIE_URLS.openrouterModelsJson, {
    fetchFn,
    headers: { Accept: "application/json" },
  });
  const json = await res.json();
  const data = Array.isArray(json?.data) ? json.data : [];
  const freeModels = data
    .filter((m) => String(m?.id || "").endsWith(":free"))
    .sort((a, b) => Number(b?.created || 0) - Number(a?.created || 0))
    .slice(0, 6);

  const items = [];
  for (const m of freeModels) {
    const createdMs = Number(m?.created || 0) * 1000;
    const publishedAt = createdMs > 0 ? new Date(createdMs).toISOString() : new Date(nowMs).toISOString();
    // Only include models created/updated in the last 30 days to avoid stale evergreen clutter
    if (createdMs > 0 && nowMs - createdMs > 30 * 86400_000) continue;
    const ctxK = m?.context_length ? `${Math.round(Number(m.context_length) / 1000)}K 上下文` : "";
    const evaluated = evaluateFreebieCandidate(
      {
        title: `OpenRouter 免费模型：${m.name || m.id}`,
        url: `https://openrouter.ai/${m.id}`,
        summary: truncate(m?.description || `OpenRouter 官方免费档模型 (${m.id})`, 180),
        published_at: publishedAt,
        sub_group: "api_quota",
        source_label: "OpenRouter 官方",
        source_kind: "official",
        quota_text: ctxK ? `免费 API · ${ctxK}` : "免费 API 额度",
        gate_text: "免绑卡",
        quality_tier: "official",
      },
      { nowMs, forceOfficial: true },
    );
    if (evaluated) items.push(evaluated);
  }
  return items;
}

const FREEBIE_SOURCES = [
  { key: "freebie_lowendtalk", label: "LowEndTalk 促销", fn: fetchLowEndTalk },
  { key: "freebie_v2ex", label: "V2EX 优惠", fn: fetchV2exDeals },
  { key: "freebie_hn", label: "HN 免费资源", fn: fetchHnFreebies },
  { key: "freebie_linuxdo", label: "linux.do 福利羊毛", fn: fetchLinuxDoWelfare },
  { key: "freebie_nodeseek", label: "NodeSeek 社区", fn: fetchNodeSeekRss },
  { key: "freebie_openrouter", label: "OpenRouter :free", fn: fetchOpenRouterFreeModels },
];

/**
 * Fetch and filter all configured freebie sources with per-source fault isolation.
 */
export async function fetchFreebiesSection({ fetchFn = fetch, nowMs = Date.now() } = {}) {
  const status = {};
  const deduped = new Map();

  const tierRank = { official: 0, verified: 1, unverified: 2 };

  await Promise.all(
    FREEBIE_SOURCES.map(async (src) => {
      try {
        const items = await src.fn({ fetchFn, nowMs });
        status[src.key] = { ok: true, label: src.label, count: items.length };
        for (const item of items) {
          const prev = deduped.get(item.canonical_url);
          if (!prev) {
            deduped.set(item.canonical_url, item);
          } else {
            // Merge cross-source count and keep higher-tier / richer metadata
            prev.cross_source_count = Math.min(10, Number(prev.cross_source_count || 1) + 1);
            if ((tierRank[item.quality_tier] ?? 2) < (tierRank[prev.quality_tier] ?? 2)) {
              prev.quality_tier = item.quality_tier;
            }
            if (!prev.quota_text && item.quota_text) prev.quota_text = item.quota_text;
            if (!prev.gate_text && item.gate_text) prev.gate_text = item.gate_text;
            if (!prev.expires_at && item.expires_at) prev.expires_at = item.expires_at;
          }
        }
      } catch (err) {
        status[src.key] = {
          ok: false,
          label: src.label,
          error: err?.message || String(err),
        };
      }
    }),
  );

  const items = [...deduped.values()].sort((a, b) => {
    const tDiff = (tierRank[a.quality_tier] ?? 2) - (tierRank[b.quality_tier] ?? 2);
    if (tDiff !== 0) return tDiff;
    const aHasExp = a.expires_at ? 0 : 1;
    const bHasExp = b.expires_at ? 0 : 1;
    if (aHasExp !== bHasExp) return aHasExp - bHasExp;
    if (a.expires_at && b.expires_at) {
      const eDiff = Date.parse(a.expires_at) - Date.parse(b.expires_at);
      if (Number.isFinite(eDiff) && eDiff !== 0) return eDiff;
    }
    return Date.parse(b.published_at || 0) - Date.parse(a.published_at || 0);
  });

  return {
    data: { items },
    status,
  };
}
