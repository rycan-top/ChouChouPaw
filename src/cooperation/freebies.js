import {
  getSetting,
  listActiveFreebiesForLiveness,
  recordFreebieLiveness,
} from "./db.js";
import {
  normalizeCanonicalUrl,
  parsePublishedIso,
  toLocalDayKey,
} from "./intel_sanitizer.js";

const REQUEST_TIMEOUT_MS = 10_000;
const LIVENESS_TIMEOUT_MS = 6_000;
const DEFAULT_UA = "ChouChouPaw/1.6 (+https://github.com/local/mac-mcp-server)";
const RSS_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MAX_AGE_MS = 7 * 24 * 3600_000;

export const FREEBIE_URLS = {
  lowendtalkRss: "https://lowendtalk.com/categories/offers/feed.rss",
  v2exDealsJson: "https://www.v2ex.com/api/topics/show.json?node_name=deals",
  hnFreebiesJson:
    "https://hn.algolia.com/api/v1/search_by_date?query=free+tier+OR+free+API+OR+free+credits+OR+free+VPS&tags=story&hitsPerPage=20",
  linuxdoWelfareRss: "https://linux.do/tag/%E7%A6%8F%E5%88%A9%E7%BE%8A%E6%AF%9B.rss",
  nodeseekRss: "https://rss.nodeseek.com/",
  openrouterModelsJson: "https://openrouter.ai/api/v1/models",
  freeForDevCommitsJson: "https://api.github.com/repos/ripienaar/free-for-dev/commits?per_page=8",
  welfareIssuesSearchJson:
    "https://api.github.com/search/issues?q=in:title+%E6%94%B6%E5%BD%95+api+OR+in:title+%E5%85%AC%E7%9B%8A+api&sort=created&order=desc&per_page=10",
  cloudflareBlogRss: "https://blog.cloudflare.com/rss/",
  bingDiscoveryRss:
    "https://www.bing.com/search?q=%E5%85%8D%E8%B4%B9+API+%E9%A2%9D%E5%BA%A6+OR+%E5%85%8D%E8%B4%B9+VPS+%E9%99%90%E6%97%B6&format=rss",
  epicFreeGamesJson:
    "https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=zh-CN&country=CN&allowCountries=CN",
  gamerPowerJson: "https://www.gamerpower.com/api/giveaways?sort-by=date",
  appinnRss: "https://www.appinn.com/feed/",
  smzdmRss: "https://feed.smzdm.com/",
  ithomeRss: "https://www.ithome.com/rss/",
  dealnewsRss: "https://www.dealnews.com/?rss=1",
  toys9to5Rss: "https://9to5toys.com/feed/",
  slickdealsRss:
    "https://slickdeals.net/newsearch.php?mode=frontpage&searcharea=deals&searchin=first&rss=1",
  dealabsRss: "https://www.dealabs.com/rss/hot",
};

export const DEFAULT_FREEBIES_PROFILE = {
  city: "上海",
  identities: ["individual"], // "student" | "startup" | "oss" | "individual"
  owned_assets: [], // "free_vps" | "free_gpu" | "ai_ide" | "free_api"
  channels: ["ai_cloud", "software_game", "life_deals", "global_deals"],
};

export const EVERGREEN_FREEBIES_CATALOG = [
  {
    id: "eg-zhipu-flash",
    title: "智谱 BigModel GLM-4-Flash 永久免费 API",
    url: "https://open.bigmodel.cn/",
    summary: "国内直连，官方永久免费对话模型，适合日常轻量脚本与测试。",
    sub_group: "api_quota",
    channel: "ai_cloud",
    source_label: "智谱官方 · 常驻",
    quota_text: "永久免费调用（免额度消耗）",
    gate_text: "需实名 · 免绑卡",
    quality_tier: "official",
  },
  {
    id: "eg-google-ai-studio",
    title: "Google AI Studio Gemini 免费 API 层",
    url: "https://aistudio.google.com/",
    summary: "提供 Gemini Flash / Pro 每日免费请求额度，支持多模态与长上下文。",
    sub_group: "api_quota",
    channel: "ai_cloud",
    source_label: "Google 官方 · 常驻",
    quota_text: "每日刷新免费 RPM/RPD 额度",
    gate_text: "免绑卡 · 需海外网络",
    quality_tier: "official",
  },
  {
    id: "eg-cloudflare-workers-ai",
    title: "Cloudflare Workers AI + R2 对象存储免费层",
    url: "https://developers.cloudflare.com/workers-ai/",
    summary: "每天 10,000 Neurons 免费推理额度 + R2 10GB 免费存储且免出站流量费。",
    sub_group: "vps_cloud",
    channel: "ai_cloud",
    source_label: "Cloudflare 官方 · 常驻",
    quota_text: "每日 10k Neurons + 10GB R2",
    gate_text: "免绑卡（Workers）",
    quality_tier: "official",
  },
  {
    id: "eg-modelscope",
    title: "魔搭 ModelScope 免费 API 推理 + 免费算力",
    url: "https://modelscope.cn/",
    summary: "国内直连，每日免费开源大模型 API 调用次数及 Notebook 免费 GPU 算力。",
    sub_group: "api_quota",
    channel: "ai_cloud",
    source_label: "魔搭官方 · 常驻",
    quota_text: "每日免费 API 推理 + GPU 算力",
    gate_text: "需实名 · 免绑卡",
    quality_tier: "official",
  },
  {
    id: "eg-siliconflow",
    title: "硅基流动 SiliconFlow 开源模型免费池",
    url: "https://cloud.siliconflow.cn/",
    summary: "国内直连，多款轻量开源对话与生图模型长期免费，注册另赠体验额。",
    sub_group: "api_quota",
    channel: "ai_cloud",
    source_label: "硅基流动 · 常驻",
    quota_text: "免费模型池 + 注册赠额",
    gate_text: "需实名 · 免绑卡",
    quality_tier: "official",
  },
  {
    id: "eg-oracle-always-free",
    title: "Oracle Cloud Always Free 永久免费 ARM 云主机",
    url: "https://www.oracle.com/cloud/free/",
    summary: "最高 4 核 ARM + 24GB 内存 + 200GB 存储永久免费，适合个人长期托管。",
    sub_group: "vps_cloud",
    channel: "ai_cloud",
    source_label: "Oracle 官方 · 常驻",
    quota_text: "4核24G ARM 永久免费",
    gate_text: "需外币卡验证",
    quality_tier: "official",
  },
  {
    id: "eg-jimeng-wanx",
    title: "即梦 / 通义万相 每日免费生图与视频积分",
    url: "https://jimeng.jianying.com/",
    summary: "国内直连，每日登录自动刷新免费积分，适合轻量生图与短视频生成。",
    sub_group: "ai_tool",
    channel: "ai_cloud",
    source_label: "即梦 / 通义 · 常驻",
    quota_text: "每日刷新积分（约 15-20 张图/天）",
    gate_text: "免绑卡 · 国内直连",
    quality_tier: "official",
  },
  {
    id: "eg-github-copilot-free",
    title: "GitHub Copilot Free 编程助手免费档",
    url: "https://github.com/features/copilot",
    summary: "每月 2,000 次代码补全 + 50 次对话，VS Code / JetBrains 原生支持。",
    sub_group: "ai_tool",
    channel: "ai_cloud",
    source_label: "GitHub 官方 · 常驻",
    quota_text: "2,000 次补全 + 50 次对话/月",
    gate_text: "免绑卡",
    quality_tier: "official",
  },
];

export const IDENTITY_PROGRAMS_CATALOG = [
  {
    id: "id-github-student",
    title: "GitHub Student Developer Pack（学生开发者大礼包）",
    url: "https://education.github.com/pack",
    summary: "含 GitHub Pro、Copilot Pro、DigitalOcean $200、域名与数十款开发工具免费授权。",
    sub_group: "official_promo",
    channel: "ai_cloud",
    source_label: "GitHub Education",
    quota_text: "Copilot Pro + $200+ 云额度（约 ¥1,500+）",
    gate_text: "限学生 · 需学信网/edu验证",
    quality_tier: "official",
    identities: ["student"],
    renewal_cycle: "每年续期验证",
  },
  {
    id: "id-azure-student",
    title: "Microsoft Azure for Students（$100 免绑卡云额度）",
    url: "https://azure.microsoft.com/free/students/",
    summary: "在校学生免信用卡直接领取 $100 Azure 额度，含免费 App Service 与数据库。",
    sub_group: "vps_cloud",
    channel: "ai_cloud",
    source_label: "Microsoft 官方",
    quota_text: "$100 额度（约 ¥720）· 12 个月",
    gate_text: "限学生 · 免绑卡",
    quality_tier: "official",
    identities: ["student"],
    renewal_cycle: "12 个月可续领",
  },
  {
    id: "id-jetbrains-edu-oss",
    title: "JetBrains 全家桶学生 / 开源维护者免费授权",
    url: "https://www.jetbrains.com/community/education/",
    summary: "IntelliJ IDEA / WebStorm / PyCharm 等全套 IDE 免费正版授权。",
    sub_group: "ai_tool",
    channel: "ai_cloud",
    source_label: "JetBrains 官方",
    quota_text: "全套 IDE 正版年费全免（约 ¥1,800/年）",
    gate_text: "限学生 / 活跃开源项目维护者",
    quality_tier: "official",
    identities: ["student", "oss"],
    renewal_cycle: "每年续签",
  },
  {
    id: "id-cn-campus-cloud",
    title: "腾讯云 / 阿里云高校学生计划（免费机 / 300 元无门槛券）",
    url: "https://university.aliyun.com/",
    summary: "完成高校认证可领轻量应用服务器或 300 元无门槛代金券，国内直连。",
    sub_group: "vps_cloud",
    channel: "ai_cloud",
    source_label: "阿里云 / 腾讯云官方",
    quota_text: "¥300 无门槛云券 / 学生机",
    gate_text: "限学生 · 需实名",
    quality_tier: "official",
    identities: ["student"],
    renewal_cycle: "毕业前每年一次",
  },
  {
    id: "id-aws-activate",
    title: "AWS Activate 创业扶持计划（$1,000 起）",
    url: "https://aws.amazon.com/activate/",
    summary: "初创团队 Founders 档 $1,000 额度，孵化器/投资机构渠道最高 $100,000。",
    sub_group: "vps_cloud",
    channel: "ai_cloud",
    source_label: "AWS 官方",
    quota_text: "$1,000 – $100k 云额度（约 ¥7,200+）",
    gate_text: "限创业公司 · 需官网与企业邮箱",
    quality_tier: "official",
    identities: ["startup"],
    renewal_cycle: "1-2 年有效",
  },
  {
    id: "id-gcp-startup",
    title: "Google for Startups Cloud（最高 $200k–$350k AI 创业额度）",
    url: "https://cloud.google.com/startup",
    summary: "AI 方向初创公司最高 $350,000 两年期 GCP 与 Vertex AI 算力额度。",
    sub_group: "api_quota",
    channel: "ai_cloud",
    source_label: "Google Cloud 官方",
    quota_text: "最高 $350k 额度（2 年）",
    gate_text: "限创业公司 · 需融资/孵化资格",
    quality_tier: "official",
    identities: ["startup"],
    renewal_cycle: "两年分阶段发放",
  },
  {
    id: "id-cloudflare-startup",
    title: "Cloudflare for Startups（$5,000–$250,000 额度）",
    url: "https://www.cloudflare.com/forstartups/",
    summary: "面向初创团队提供 Workers、R2、CDN、Zero Trust 免费额度扶持。",
    sub_group: "vps_cloud",
    channel: "ai_cloud",
    source_label: "Cloudflare 官方",
    quota_text: "$5,000 起额度（约 ¥3.6 万+）",
    gate_text: "限创业公司",
    quality_tier: "official",
    identities: ["startup"],
    renewal_cycle: "1 年有效",
  },
];

const EXCLUDE_RE =
  /(收\s*key|求购|出号|代充|拼车|合租|接码|刷单|发卡网|机场推荐|vpn\s*促销|梯子|翻墙|来写第一条|某站送上亿|有偿求|高价收|破解版|绿色版|盗版|crack\b|keygen)/i;

const FREEBIE_SIGNAL_RE =
  /(0\s*元|免费|free\b|免绑卡|no\s*credit\s*card|注册送|签到|积分|限时|限免|白嫖|羊毛|福利|送\s*\d+|赠\s*\d+|credits?|coupon|promo|giveaway|voucher|token|额度|试用|体验卡|特惠|史低|神券|国补|立减|满减|消费券|\$\s*0\b|¥\s*0\b)/i;

const DIGITAL_GLOBAL_RE =
  /(software|app\b|game|steam|epic|gog\b|itch\.io|cloud|vps|hosting|domain|vpn|ai\b|api|llm|ebook|course|udemy|subscription|saas|license|github|jetbrains|microsoft|google|adobe|music|spotify|youtube|netflix|digital|pc\b|mac\b|ios|android|ps5|xbox|switch)/i;

const LIFE_DEAL_SIGNAL_RE =
  /(史低|历史低价|神券|国补|消费券|立减|满减|银行|云闪付|支付宝|外卖|美团|饿了么|京东|天猫|盒马|话费|宽带|会员|咖啡|奶茶|打车|出行|包邮|到手|折合|补贴|优惠|打折|特价|羊毛|拼车|权益|返现)/i;

const ITHOME_LIFE_DEAL_RE =
  /(到手|史低|历史低价|神券|国补|消费券|立减|满减|补贴|特价|直降|折合|包邮|优惠券|话费|宽带|开抢|首销|首发价|活动价|秒杀)/i;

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
  /(官方|official|腾讯云|阿里云|华为云|google|oracle|azure|aws|cloudflare|openrouter|github|智谱|魔搭|硅基流动|火山方舟|阿里云百炼|epic\s*games)/i;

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

function parseJsonSetting(key, fallback) {
  try {
    const raw = getSetting(key, "");
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export function getFreebiesConfig() {
  const disabledRaw = parseJsonSetting("freebies_disabled_sources", []);
  const disabledSources = Array.isArray(disabledRaw)
    ? disabledRaw.map((x) => String(x || "").trim()).filter(Boolean)
    : [];

  const kwRaw = parseJsonSetting("freebies_custom_keywords", { include: [], exclude: [] });
  const customKeywords = {
    include: Array.isArray(kwRaw?.include) ? kwRaw.include.map((x) => String(x || "").trim()).filter(Boolean) : [],
    exclude: Array.isArray(kwRaw?.exclude) ? kwRaw.exclude.map((x) => String(x || "").trim()).filter(Boolean) : [],
  };

  const profRaw = parseJsonSetting("freebies_profile", DEFAULT_FREEBIES_PROFILE);
  const profile = {
    city: String(profRaw?.city || DEFAULT_FREEBIES_PROFILE.city).trim() || "上海",
    identities: Array.isArray(profRaw?.identities) && profRaw.identities.length
      ? profRaw.identities.map((x) => String(x || "").trim()).filter(Boolean)
      : [...DEFAULT_FREEBIES_PROFILE.identities],
    owned_assets: Array.isArray(profRaw?.owned_assets)
      ? profRaw.owned_assets.map((x) => String(x || "").trim()).filter(Boolean)
      : [],
    channels: Array.isArray(profRaw?.channels) && profRaw.channels.length
      ? profRaw.channels.map((x) => String(x || "").trim()).filter(Boolean)
      : [...DEFAULT_FREEBIES_PROFILE.channels],
  };

  const rsshubBase = String(getSetting("freebies_rsshub_base", "") || "")
    .trim()
    .replace(/\/+$/, "");
  const mixIntoHot = getSetting("freebies_mix_into_hot", "0") === "1";

  return {
    disabled_sources: disabledSources,
    custom_keywords: customKeywords,
    rsshub_base: rsshubBase,
    mix_into_hot: mixIntoHot,
    profile,
  };
}

function getGithubAuthHeaders() {
  const token = String(process.env.GITHUB_TOKEN || process.env.MAC_MCP_GITHUB_TOKEN || "").trim();
  const base = { Accept: "application/vnd.github+json" };
  if (token) base.Authorization = `Bearer ${token}`;
  return base;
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
 * Translate raw Token / credits / USD / points into user-perceivable usage estimates (§2.5).
 */
export function formatReadableQuota(quotaRaw = "") {
  const raw = String(quotaRaw || "").trim();
  if (!raw) return "";
  if (raw.includes("（约") || raw.includes("(约")) return raw;

  // Token translation (assume ~650 tokens per typical turn)
  const tokMatch = raw.match(/(\d+(?:\.\d+)?)\s*(万|M|K|k)\s*Tokens?/i);
  if (tokMatch) {
    const num = Number(tokMatch[1]);
    const unit = tokMatch[2].toLowerCase();
    const totalTokens = unit === "万" ? num * 10_000 : unit === "m" ? num * 1_000_000 : num * 1_000;
    const chats = Math.max(10, Math.round(totalTokens / 650));
    return `${raw}（约 ${chats >= 1000 ? `${(chats / 1000).toFixed(1)}k` : chats} 次对话）`;
  }

  // USD credits translation (approx 7.2 CNY/USD)
  const usdMatch = raw.match(/\$\s*(\d+(?:\.\d+)?)\s*(?:credits?|额度)?/i);
  if (usdMatch && !/\/\s*(?:mo|month|yr|year)/i.test(raw)) {
    const usd = Number(usdMatch[1]);
    if (usd >= 5 && usd <= 50000) {
      const cny = Math.round(usd * 7.2);
      return `${raw}（约 ¥${cny}）`;
    }
  }

  // Points translation
  const ptsMatch = raw.match(/(\d+)\s*积分/);
  if (ptsMatch) {
    const pts = Number(ptsMatch[1]);
    if (pts >= 50) {
      const gens = Math.max(5, Math.round(pts / 10));
      return `${raw}（约 ${gens} 次生成）`;
    }
  }

  return raw;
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
    /(立减\s*\d+\s*元|满\s*\d+\s*减\s*\d+|到手\s*[¥￥]?\s*\d+(?:\.\d+)?\s*元?)/i,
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
  const fullDate = text.match(
    /(?:截止|到期|结束|valid\s*until|expires?|ends?)\s*[:：]?\s*(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})/i,
  );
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
 * Build price-history verification metadata for shopping/game/global deals (§2.3).
 */
export function buildPriceHistoryMeta(title = "", url = "", channel = "ai_cloud") {
  const hay = `${title} ${url}`;
  const isHistoricalLow = /(史低|历史低价|历史最低|all[- ]?time\s*low|lowest\s*ever)/i.test(hay);
  const fakeDiscountWarn = /(先涨后降|虚标原价|凑单满减)/i.test(hay);
  let priceHistoryUrl = "";
  const cleanQuery = encodeURIComponent(String(title || "").replace(/【[^】]*】|\[[^\]]*\]/g, "").trim().slice(0, 48));

  if (channel === "life_deals") {
    priceHistoryUrl = `https://tool.manmanbuy.com/historyLowest.aspx?url=${encodeURIComponent(url)}`;
  } else if (channel === "software_game") {
    priceHistoryUrl = `https://isthereanydeal.com/search/?q=${cleanQuery}`;
  } else if (channel === "global_deals") {
    priceHistoryUrl = /amazon\./i.test(url)
      ? `https://keepa.com/#!search/1-${cleanQuery}`
      : `https://camelcamelcamel.com/search?sq=${cleanQuery}`;
  }

  return {
    price_history_url: priceHistoryUrl,
    is_historical_low: isHistoricalLow,
    fake_discount_warn: fakeDiscountWarn,
  };
}

/**
 * Compute personalized relevance score adjustment based on user's asset & identity profile (§2.3/§3.4).
 */
export function scoreFreebieForProfile(item, profile = DEFAULT_FREEBIES_PROFILE) {
  let score = 0;
  const hay = `${item.title || ""} ${item.summary || ""} ${item.gate_text || ""}`.toLowerCase();
  const owned = new Set(Array.isArray(profile?.owned_assets) ? profile.owned_assets : []);
  const identities = new Set(Array.isArray(profile?.identities) ? profile.identities : []);
  const city = String(profile?.city || "").trim().toLowerCase();

  if (item.quality_tier === "official") score += 30;
  else if (item.quality_tier === "verified") score += 18;

  // Urgent 48-72h window boost
  if (item.expires_at) {
    const remHr = (Date.parse(item.expires_at) - Date.now()) / 3600_000;
    if (remHr > 0 && remHr <= 72) score += 20;
  }

  if (item.metrics?.is_historical_low) score += 12;
  if (item.metrics?.fake_discount_warn) score -= 20;
  if (city && hay.includes(city)) score += 15;

  // Downrank duplicate categories the user already owns
  if (owned.has("free_vps") && item.sub_group === "vps_cloud") score -= 12;
  if (owned.has("free_api") && item.sub_group === "api_quota") score -= 10;
  if (owned.has("ai_ide") && item.sub_group === "ai_tool") score -= 10;

  // Boost identity-matched programs
  if (identities.has("student") && /(学生|student|edu|校园)/i.test(hay)) score += 15;
  if (identities.has("startup") && /(创业|startup|activate|孵化)/i.test(hay)) score += 15;
  if (identities.has("oss") && /(开源|open\s*source|maintainer)/i.test(hay)) score += 12;

  return score;
}

/**
 * Evaluate and normalize a raw freebie candidate according to §3.4, §2.5 & 12-28 rules.
 * Returns null when filtered out (expired, too old, noisy, or off-topic).
 */
export function evaluateFreebieCandidate(
  raw,
  {
    nowMs = Date.now(),
    forceOfficial = false,
    channel = "ai_cloud",
    dealMode = "window",
    customKeywords = null,
    profile = null,
  } = {},
) {
  const title = String(raw?.title || "").trim();
  const url = String(raw?.url || "").trim();
  const summary = String(raw?.summary || "").trim();
  if (!title || !url || !/^https?:\/\//i.test(url)) return null;

  const haystack = `${title} ${summary}`;
  if (EXCLUDE_RE.test(haystack)) return null;

  // Apply user-configured custom exclude keywords
  const customExcludes = Array.isArray(customKeywords?.exclude) ? customKeywords.exclude : [];
  for (const kw of customExcludes) {
    if (kw && haystack.toLowerCase().includes(kw.toLowerCase())) return null;
  }
  const customIncludes = Array.isArray(customKeywords?.include) ? customKeywords.include : [];
  const hitCustomInclude = customIncludes.some((kw) => kw && haystack.toLowerCase().includes(kw.toLowerCase()));

  const resolvedChannel = String(raw?.channel || channel || "ai_cloud").trim();
  let subGroup = String(raw?.sub_group || "").trim();

  if (resolvedChannel === "ai_cloud") {
    if (!subGroup) {
      for (const rule of CATEGORY_RULES) {
        if (rule.re.test(haystack)) {
          subGroup = rule.subGroup;
          break;
        }
      }
    }
    if (!subGroup && hitCustomInclude) subGroup = "official_promo";
    if (!subGroup) return null;
    if (!forceOfficial && !hitCustomInclude && !FREEBIE_SIGNAL_RE.test(haystack)) {
      return null;
    }
  } else if (resolvedChannel === "software_game") {
    subGroup = subGroup || (/(game|steam|epic|gog|游戏|喜加一|itch)/i.test(haystack) ? "game_free" : "software_free");
    if (!forceOfficial && !hitCustomInclude && !FREEBIE_SIGNAL_RE.test(haystack)) {
      return null;
    }
  } else if (resolvedChannel === "life_deals") {
    subGroup = subGroup || (/(银行|云闪付|支付宝|信用卡|话费|宽带)/i.test(haystack) ? "life_pay" : "life_daily");
    if (!forceOfficial && !hitCustomInclude && !LIFE_DEAL_SIGNAL_RE.test(haystack)) {
      return null;
    }
  } else if (resolvedChannel === "global_deals") {
    // Strictly keep digital / cross-region products only (§2.3)
    if (!forceOfficial && !DIGITAL_GLOBAL_RE.test(haystack)) {
      return null;
    }
    subGroup = subGroup || "global_digital";
  }

  const publishedAt = parsePublishedIso(raw?.published_at, new Date(nowMs).toISOString());
  const pubMs = Date.parse(publishedAt);
  const expiresAt = raw?.expires_at || extractExpiresAt(title, summary, nowMs);
  const expMs = expiresAt ? Date.parse(expiresAt) : NaN;

  // Auto-drop already expired items
  if (Number.isFinite(expMs) && expMs <= nowMs) {
    return null;
  }

  // Enforce 7-day freshness window for window deals (unless still actively before explicit expires_at)
  if (
    dealMode === "window" &&
    Number.isFinite(pubMs) &&
    nowMs - pubMs > MAX_AGE_MS &&
    !(Number.isFinite(expMs) && expMs > nowMs)
  ) {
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

  const rawQuota = String(raw?.quota_text || "").trim() || extractQuotaText(title, summary);
  const quotaText = formatReadableQuota(rawQuota);
  const gateText = String(raw?.gate_text || "").trim() || extractGateText(title, summary);
  const riskNote =
    String(raw?.risk_note || "").trim() ||
    (isRiskProxy ? "公益中转/推广链接存在失效或盗 Key 风险，建议小号隔离使用" : "");

  const canonical = normalizeCanonicalUrl(url, `freebie-${title.slice(0, 48)}`);
  if (!canonical) return null;

  const priceMeta =
    resolvedChannel !== "ai_cloud" ? buildPriceHistoryMeta(title, url, resolvedChannel) : {};
  const mergedMetrics = {
    ...(raw?.metrics && typeof raw.metrics === "object" ? raw.metrics : {}),
    ...priceMeta,
  };

  const item = {
    tab_group: "freebies",
    sub_group: subGroup,
    channel: resolvedChannel,
    deal_mode: String(raw?.deal_mode || dealMode || "window").trim(),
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
    metrics: mergedMetrics,
  };

  if (profile) {
    item.metrics.personal_score = scoreFreebieForProfile(item, profile);
  }
  return item;
}

export function buildManualFreebieItem(input = {}, nowMs = Date.now()) {
  const title = String(input.title || "").trim();
  const url = String(input.url || "").trim();
  if (!title || !url || !/^https?:\/\//i.test(url)) {
    return { ok: false, error: "请填写有效的标题和 http(s) 链接" };
  }
  const nowIsoStr = new Date(nowMs).toISOString();
  const canonical = normalizeCanonicalUrl(url, `manual-freebie-${nowMs}`);
  const expiresAt = input.expires_at ? parsePublishedIso(input.expires_at, "") : null;
  const item = {
    tab_group: "freebies",
    sub_group: String(input.sub_group || "api_quota").trim() || "api_quota",
    channel: String(input.channel || "ai_cloud").trim() || "ai_cloud",
    deal_mode: String(input.deal_mode || "window").trim() || "window",
    origin_channel: "direct",
    source_label: String(input.source_label || "人工精选").trim(),
    source_kind: input.quality_tier === "official" ? "official" : "forum",
    canonical_url: canonical,
    url,
    context_url: "",
    title,
    summary: truncate(String(input.summary || "").trim(), 220),
    day_key: toLocalDayKey(nowIsoStr),
    published_at: nowIsoStr,
    expires_at: expiresAt || null,
    quota_text: formatReadableQuota(String(input.quota_text || "").trim() || extractQuotaText(title, input.summary || "")),
    gate_text: String(input.gate_text || "").trim() || extractGateText(title, input.summary || ""),
    quality_tier: ["official", "verified", "unverified"].includes(input.quality_tier)
      ? input.quality_tier
      : "verified",
    risk_note: String(input.risk_note || "").trim(),
    metrics: { manual: true },
  };
  return { ok: true, item };
}

async function safeFetch(url, { fetchFn = fetch, headers = {}, timeoutMs = REQUEST_TIMEOUT_MS, method = "GET" } = {}) {
  const res = await fetchFn(url, {
    method,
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

async function fetchLowEndTalk({ fetchFn, nowMs, cfg }) {
  const res = await safeFetch(FREEBIE_URLS.lowendtalkRss, { fetchFn });
  const xml = await res.text();
  return parseRssItems(xml, 20)
    .map((it) =>
      evaluateFreebieCandidate(
        { ...it, sub_group: "vps_cloud", source_label: "LowEndTalk" },
        { nowMs, channel: "ai_cloud", customKeywords: cfg.custom_keywords, profile: cfg.profile },
      ),
    )
    .filter(Boolean);
}

async function fetchV2exDeals({ fetchFn, nowMs, cfg }) {
  const res = await safeFetch(FREEBIE_URLS.v2exDealsJson, {
    fetchFn,
    headers: { Accept: "application/json" },
  });
  const list = await res.json();
  return (Array.isArray(list) ? list.slice(0, 25) : [])
    .map((t) =>
      evaluateFreebieCandidate(
        {
          title: t?.title,
          url: t?.url || (t?.id ? `https://www.v2ex.com/t/${t.id}` : ""),
          summary: stripTags(t?.content || "").slice(0, 220),
          published_at: t?.created ? new Date(Number(t.created) * 1000).toISOString() : undefined,
          source_label: "V2EX · 优惠",
          metrics: { comments: Number(t?.replies || 0) },
        },
        { nowMs, channel: "ai_cloud", customKeywords: cfg.custom_keywords, profile: cfg.profile },
      ),
    )
    .filter(Boolean);
}

async function fetchHnFreebies({ fetchFn, nowMs, cfg }) {
  const res = await safeFetch(FREEBIE_URLS.hnFreebiesJson, {
    fetchFn,
    headers: { Accept: "application/json" },
  });
  const json = await res.json();
  return (Array.isArray(json?.hits) ? json.hits : [])
    .map((h) => {
      const hnUrl = h?.objectID ? `https://news.ycombinator.com/item?id=${h.objectID}` : "";
      return evaluateFreebieCandidate(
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
        { nowMs, channel: "ai_cloud", customKeywords: cfg.custom_keywords, profile: cfg.profile },
      );
    })
    .filter(Boolean);
}

async function fetchLinuxDoWelfare({ fetchFn, nowMs, cfg }) {
  const targetUrl = cfg.rsshub_base
    ? `${cfg.rsshub_base}/linuxdo/tag/${encodeURIComponent("福利羊毛")}`
    : FREEBIE_URLS.linuxdoWelfareRss;
  const res = await safeFetch(targetUrl, { fetchFn });
  const xml = await res.text();
  return parseRssItems(xml, 24)
    .map((it) =>
      evaluateFreebieCandidate(
        { ...it, source_label: cfg.rsshub_base ? "linux.do (RSSHub)" : "linux.do · 福利羊毛" },
        { nowMs, channel: "ai_cloud", customKeywords: cfg.custom_keywords, profile: cfg.profile },
      ),
    )
    .filter(Boolean);
}

async function fetchNodeSeekRss({ fetchFn, nowMs, cfg }) {
  const res = await safeFetch(FREEBIE_URLS.nodeseekRss, { fetchFn });
  const xml = await res.text();
  return parseRssItems(xml, 25)
    .map((it) =>
      evaluateFreebieCandidate(
        { ...it, source_label: "NodeSeek" },
        { nowMs, channel: "ai_cloud", customKeywords: cfg.custom_keywords, profile: cfg.profile },
      ),
    )
    .filter(Boolean);
}

async function fetchOpenRouterFreeModels({ fetchFn, nowMs, cfg }) {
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
    const isRecent = createdMs > 0 && nowMs - createdMs <= 30 * 86400_000;
    const publishedAt = isRecent ? new Date(createdMs).toISOString() : new Date(nowMs).toISOString();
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
        deal_mode: isRecent ? "window" : "evergreen",
      },
      { nowMs, forceOfficial: true, channel: "ai_cloud", dealMode: isRecent ? "window" : "evergreen", customKeywords: cfg.custom_keywords, profile: cfg.profile },
    );
    if (evaluated) items.push(evaluated);
  }
  return items;
}

async function fetchFreeForDevDiff({ fetchFn, nowMs, cfg }) {
  const res = await safeFetch(FREEBIE_URLS.freeForDevCommitsJson, {
    fetchFn,
    headers: getGithubAuthHeaders(),
  });
  const commits = await res.json();
  const items = [];
  for (const c of Array.isArray(commits) ? commits : []) {
    const msg = String(c?.commit?.message || "").split("\n")[0].trim();
    if (!msg || /^(merge|revert|fix typo|lint|bump|chore)/i.test(msg)) continue;
    const pubAt = c?.commit?.author?.date || c?.commit?.committer?.date;
    const evaluated = evaluateFreebieCandidate(
      {
        title: `free-for-dev 新增/变更：${msg}`,
        url: c?.html_url || "https://github.com/ripienaar/free-for-dev",
        summary: "源自 free-for-dev (MIT) 目录最新变更，请点原文核对最新免费层条款。",
        published_at: pubAt,
        sub_group: "official_promo",
        source_label: "free-for-dev (MIT)",
        source_kind: "official",
        quota_text: "开发者免费层更新",
        quality_tier: "official",
      },
      { nowMs, forceOfficial: true, channel: "ai_cloud", customKeywords: cfg.custom_keywords, profile: cfg.profile },
    );
    if (evaluated) items.push(evaluated);
  }
  return items;
}

async function fetchWelfareIssues({ fetchFn, nowMs, cfg }) {
  const res = await safeFetch(FREEBIE_URLS.welfareIssuesSearchJson, {
    fetchFn,
    headers: getGithubAuthHeaders(),
  });
  const json = await res.json();
  return (Array.isArray(json?.items) ? json.items : [])
    .map((iss) =>
      evaluateFreebieCandidate(
        {
          title: iss?.title,
          url: iss?.html_url,
          summary: truncate(stripTags(iss?.body || ""), 180),
          published_at: iss?.created_at,
          sub_group: "api_quota",
          source_label: "GitHub 收录仓",
          quality_tier: "unverified",
          risk_note: "收录仓投稿多含推广/aff，额度数字须回官网核对，建议小号隔离 Key",
        },
        { nowMs, channel: "ai_cloud", customKeywords: cfg.custom_keywords, profile: cfg.profile },
      ),
    )
    .filter(Boolean);
}

async function fetchCloudOfficialRss({ fetchFn, nowMs, cfg }) {
  const res = await safeFetch(FREEBIE_URLS.cloudflareBlogRss, { fetchFn });
  const xml = await res.text();
  return parseRssItems(xml, 18)
    .map((it) =>
      evaluateFreebieCandidate(
        {
          ...it,
          source_label: "Cloudflare 官方",
          source_kind: "official",
          quality_tier: "official",
        },
        { nowMs, channel: "ai_cloud", customKeywords: cfg.custom_keywords, profile: cfg.profile },
      ),
    )
    .filter(Boolean);
}

async function fetchBingDiscovery({ fetchFn, nowMs, cfg }) {
  const res = await safeFetch(FREEBIE_URLS.bingDiscoveryRss, { fetchFn });
  const xml = await res.text();
  return parseRssItems(xml, 12)
    .map((it) =>
      evaluateFreebieCandidate(
        {
          ...it,
          source_label: "搜索发现（隔离区）",
          quality_tier: "unverified",
        },
        { nowMs, channel: "ai_cloud", customKeywords: cfg.custom_keywords, profile: cfg.profile },
      ),
    )
    .filter(Boolean);
}

async function fetchEpicFreeGames({ fetchFn, nowMs, cfg }) {
  const res = await safeFetch(FREEBIE_URLS.epicFreeGamesJson, {
    fetchFn,
    headers: { Accept: "application/json" },
  });
  const json = await res.json();
  const elements = json?.data?.Catalog?.searchStore?.elements;
  const items = [];
  for (const el of Array.isArray(elements) ? elements : []) {
    const promos = el?.promotions?.promotionalOffers?.[0]?.promotionalOffers || [];
    const activeFree = promos.find(
      (p) =>
        Number(p?.discountSetting?.discountPercentage) === 0 &&
        Date.parse(p?.startDate || 0) <= nowMs &&
        Date.parse(p?.endDate || 0) > nowMs,
    );
    if (!activeFree) continue;
    const slug = el?.catalogNs?.mappings?.[0]?.pageSlug || el?.productSlug || el?.urlSlug || "";
    const url = slug ? `https://store.epicgames.com/zh-CN/p/${slug}` : "https://store.epicgames.com/zh-CN/free-games";
    const origPrice = String(el?.price?.totalPrice?.fmtPrice?.originalPrice || "").trim();
    const hasOrigPrice = origPrice && !/^[¥$€£]?\s*0(?:\.0+)?$/.test(origPrice);
    const evaluated = evaluateFreebieCandidate(
      {
        title: `Epic 喜加一：${el.title}`,
        url,
        summary: truncate(el.description || "Epic Games 官方限时免费领取，入库永久保留。", 180),
        published_at: activeFree.startDate || new Date(nowMs).toISOString(),
        expires_at: activeFree.endDate,
        sub_group: "game_free",
        source_label: "Epic Games 官方",
        source_kind: "official",
        quota_text: hasOrigPrice ? `原价 ${origPrice} → 免费入库` : "限时免费永久入库",
        gate_text: "免绑卡",
        quality_tier: "official",
      },
      { nowMs, forceOfficial: true, channel: "software_game", customKeywords: cfg.custom_keywords, profile: cfg.profile },
    );
    if (evaluated) items.push(evaluated);
  }
  return items;
}

async function fetchGamerPower({ fetchFn, nowMs, cfg }) {
  const res = await safeFetch(FREEBIE_URLS.gamerPowerJson, {
    fetchFn,
    headers: { Accept: "application/json" },
  });
  const list = await res.json();
  const items = [];
  for (const g of Array.isArray(list) ? list.slice(0, 15) : []) {
    if (String(g?.status || "").toLowerCase() !== "active") continue;
    const endIso = g?.end_date && g.end_date !== "N/A" ? parsePublishedIso(g.end_date, "") : null;
    const evaluated = evaluateFreebieCandidate(
      {
        title: g?.title,
        url: g?.open_giveaway_url || g?.gamerpower_url,
        summary: truncate(g?.description || "", 180),
        published_at: g?.published_date,
        expires_at: endIso || undefined,
        sub_group: /game|dlc/i.test(String(g?.type || "")) ? "game_free" : "software_free",
        source_label: `GamerPower · ${g?.platforms || "PC"}`,
        quota_text: g?.worth && g.worth !== "N/A" ? `原价 ${g.worth} → 免费` : "限时免费",
        quality_tier: "verified",
      },
      { nowMs, forceOfficial: true, channel: "software_game", customKeywords: cfg.custom_keywords, profile: cfg.profile },
    );
    if (evaluated) items.push(evaluated);
  }
  return items;
}

async function fetchAppinnSoftware({ fetchFn, nowMs, cfg }) {
  const res = await safeFetch(FREEBIE_URLS.appinnRss, { fetchFn });
  const xml = await res.text();
  return parseRssItems(xml, 18)
    .map((it) =>
      evaluateFreebieCandidate(
        { ...it, sub_group: "software_free", source_label: "小众软件" },
        { nowMs, channel: "software_game", customKeywords: cfg.custom_keywords, profile: cfg.profile },
      ),
    )
    .filter(Boolean);
}

async function fetchV2exLifeDeals({ fetchFn, nowMs, cfg }) {
  const res = await safeFetch(FREEBIE_URLS.v2exDealsJson, {
    fetchFn,
    headers: { Accept: "application/json" },
  });
  const list = await res.json();
  return (Array.isArray(list) ? list.slice(0, 30) : [])
    .map((t) =>
      evaluateFreebieCandidate(
        {
          title: t?.title,
          url: t?.url || (t?.id ? `https://www.v2ex.com/t/${t.id}` : ""),
          summary: stripTags(t?.content || "").slice(0, 220),
          published_at: t?.created ? new Date(Number(t.created) * 1000).toISOString() : undefined,
          source_label: "V2EX · 生活羊毛",
          metrics: { comments: Number(t?.replies || 0) },
        },
        { nowMs, channel: "life_deals", customKeywords: cfg.custom_keywords, profile: cfg.profile },
      ),
    )
    .filter(Boolean);
}

async function fetchSmzdmLife({ fetchFn, nowMs, cfg }) {
  const rssHeaders = {
    "User-Agent": RSS_UA,
    Accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
  };
  if (cfg.rsshub_base) {
    try {
      const res = await safeFetch(`${cfg.rsshub_base}/smzdm/ranking/pinlei/11/h24`, {
        fetchFn,
        headers: rssHeaders,
      });
      const xml = await res.text();
      const items = parseRssItems(xml, 24)
        .map((it) =>
          evaluateFreebieCandidate(
            { ...it, source_label: "什么值得买 (RSSHub)" },
            { nowMs, channel: "life_deals", customKeywords: cfg.custom_keywords, profile: cfg.profile },
          ),
        )
        .filter(Boolean);
      if (items.length > 0) return items;
    } catch {
      // Fallback to IT之家好价 RSS below when RSSHub is unreachable.
    }
  }
  const res = await safeFetch(FREEBIE_URLS.ithomeRss, {
    fetchFn,
    headers: rssHeaders,
  });
  const xml = await res.text();
  return parseRssItems(xml, 50)
    .filter((it) => ITHOME_LIFE_DEAL_RE.test(`${it.title || ""} ${it.summary || ""}`))
    .map((it) =>
      evaluateFreebieCandidate(
        { ...it, source_label: "IT之家 · 好价" },
        { nowMs, channel: "life_deals", customKeywords: cfg.custom_keywords, profile: cfg.profile },
      ),
    )
    .filter(Boolean);
}

async function fetchDealNewsDigital({ fetchFn, nowMs, cfg }) {
  const res = await safeFetch(FREEBIE_URLS.dealnewsRss, {
    fetchFn,
    headers: { "User-Agent": RSS_UA, Accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8" },
  });
  const xml = await res.text();
  return parseRssItems(xml, 35)
    .map((it) =>
      evaluateFreebieCandidate(
        { ...it, sub_group: "global_digital", source_label: "DealNews (数字)" },
        { nowMs, channel: "global_deals", customKeywords: cfg.custom_keywords, profile: cfg.profile },
      ),
    )
    .filter(Boolean);
}

async function fetch9to5ToysDigital({ fetchFn, nowMs, cfg }) {
  const res = await safeFetch(FREEBIE_URLS.toys9to5Rss, {
    fetchFn,
    headers: { "User-Agent": RSS_UA, Accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8" },
  });
  const xml = await res.text();
  return parseRssItems(xml, 35)
    .map((it) =>
      evaluateFreebieCandidate(
        { ...it, sub_group: "global_digital", source_label: "9to5Toys (数字)" },
        { nowMs, channel: "global_deals", customKeywords: cfg.custom_keywords, profile: cfg.profile },
      ),
    )
    .filter(Boolean);
}

async function fetchHostLocViaRssHub({ fetchFn, nowMs, cfg }) {
  if (!cfg.rsshub_base) return [];
  const res = await safeFetch(`${cfg.rsshub_base}/hostloc/hot`, { fetchFn });
  const xml = await res.text();
  return parseRssItems(xml, 20)
    .map((it) =>
      evaluateFreebieCandidate(
        { ...it, source_label: "HostLoc (RSSHub)" },
        { nowMs, channel: "ai_cloud", customKeywords: cfg.custom_keywords, profile: cfg.profile },
      ),
    )
    .filter(Boolean);
}

export const FREEBIE_SOURCES = [
  { key: "freebie_openrouter", label: "OpenRouter :free", channel: "ai_cloud", fn: fetchOpenRouterFreeModels },
  { key: "freebie_lowendtalk", label: "LowEndTalk 促销", channel: "ai_cloud", fn: fetchLowEndTalk },
  { key: "freebie_v2ex", label: "V2EX 优惠", channel: "ai_cloud", fn: fetchV2exDeals },
  { key: "freebie_hn", label: "HN 免费资源", channel: "ai_cloud", fn: fetchHnFreebies },
  { key: "freebie_linuxdo", label: "linux.do 福利羊毛", channel: "ai_cloud", fn: fetchLinuxDoWelfare },
  { key: "freebie_nodeseek", label: "NodeSeek 社区", channel: "ai_cloud", fn: fetchNodeSeekRss },
  { key: "freebie_free_for_dev", label: "free-for-dev 目录", channel: "ai_cloud", fn: fetchFreeForDevDiff },
  { key: "freebie_welfare_issues", label: "GitHub 收录仓", channel: "ai_cloud", fn: fetchWelfareIssues },
  { key: "freebie_cloud_official", label: "Cloudflare 官方", channel: "ai_cloud", fn: fetchCloudOfficialRss },
  { key: "freebie_bing_discovery", label: "Bing 搜索发现", channel: "ai_cloud", fn: fetchBingDiscovery },
  { key: "freebie_hostloc_rsshub", label: "HostLoc (RSSHub)", channel: "ai_cloud", requiresRssHub: true, fn: fetchHostLocViaRssHub },
  { key: "freebie_epic_games", label: "Epic 喜加一", channel: "software_game", fn: fetchEpicFreeGames },
  { key: "freebie_gamerpower", label: "GamerPower 限免", channel: "software_game", fn: fetchGamerPower },
  { key: "freebie_appinn", label: "小众软件限免", channel: "software_game", fn: fetchAppinnSoftware },
  { key: "freebie_v2ex_life", label: "V2EX 生活羊毛", channel: "life_deals", fn: fetchV2exLifeDeals },
  { key: "freebie_smzdm", label: "IT之家好价 / 什么值得买", channel: "life_deals", fn: fetchSmzdmLife },
  { key: "freebie_dealnews", label: "DealNews 数字", channel: "global_deals", fn: fetchDealNewsDigital },
  { key: "freebie_9to5toys", label: "9to5Toys 数字", channel: "global_deals", fn: fetch9to5ToysDigital },
];

/**
 * Check liveness of active freebies via respectful HEAD (fallback GET on 405).
 * Items failing 3 consecutive checks auto-hide via dead_count >= 3 (§3.6).
 */
export async function checkFreebiesLiveness({ limit = 15, fetchFn = fetch } = {}) {
  const candidates = listActiveFreebiesForLiveness({ limit });
  let checked = 0;
  let alive = 0;
  let failed = 0;
  let autoHidden = 0;

  const CONCURRENCY = 4;
  for (let i = 0; i < candidates.length; i += CONCURRENCY) {
    const slice = candidates.slice(i, i + CONCURRENCY);
    await Promise.all(
      slice.map(async (item) => {
        checked += 1;
        let ok = false;
        try {
          const res = await fetchFn(item.url, {
            method: "HEAD",
            redirect: "follow",
            headers: { "User-Agent": DEFAULT_UA },
            signal: AbortSignal.timeout(LIVENESS_TIMEOUT_MS),
          });
          if (res.ok || res.status === 403 || res.status === 429) {
            // 403/429 usually means WAF/rate-limit, not dead page
            ok = true;
          } else if (res.status === 405) {
            const getRes = await fetchFn(item.url, {
              method: "GET",
              redirect: "follow",
              headers: { "User-Agent": DEFAULT_UA },
              signal: AbortSignal.timeout(LIVENESS_TIMEOUT_MS),
            });
            ok = getRes.ok || getRes.status === 403 || getRes.status === 429;
          }
        } catch {
          ok = false;
        }
        const updated = recordFreebieLiveness(item.id, { ok });
        if (ok) {
          alive += 1;
        } else {
          failed += 1;
          if (Number(updated?.dead_count || 0) >= 3) {
            autoHidden += 1;
          }
        }
      }),
    );
  }

  return { ok: true, checked, alive, failed, auto_hidden: autoHidden };
}

/**
 * Fetch and filter all configured freebie sources with per-source fault isolation,
 * channel isolation, evergreen/identity catalog injection, and personalized ranking.
 */
export async function fetchFreebiesSection({ fetchFn = fetch, nowMs = Date.now(), config = null } = {}) {
  const cfg = config || getFreebiesConfig();
  const disabledSet = new Set(cfg.disabled_sources || []);
  const enabledChannels = new Set(cfg.profile?.channels || DEFAULT_FREEBIES_PROFILE.channels);

  const status = {};
  const deduped = new Map();
  const tierRank = { official: 0, verified: 1, unverified: 2 };

  const activeSources = FREEBIE_SOURCES.filter((src) => {
    if (disabledSet.has(src.key)) return false;
    if (src.requiresRssHub && !cfg.rsshub_base) return false;
    if (!enabledChannels.has(src.channel)) return false;
    return true;
  });

  await Promise.all(
    activeSources.map(async (src) => {
      try {
        const items = await src.fn({ fetchFn, nowMs, cfg });
        status[src.key] = { ok: true, label: src.label, count: items.length, channel: src.channel };
        for (const item of items) {
          const prev = deduped.get(item.canonical_url);
          if (!prev) {
            deduped.set(item.canonical_url, item);
          } else {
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
          channel: src.channel,
          error: err?.message || String(err),
        };
      }
    }),
  );

  // Inject structured evergreen & identity catalogs into their dedicated deal_mode buckets
  const todayIso = new Date(nowMs).toISOString();
  const todayKey = toLocalDayKey(todayIso);
  for (const eg of EVERGREEN_FREEBIES_CATALOG) {
    const canonical = normalizeCanonicalUrl(eg.url, eg.id);
    if (!deduped.has(canonical)) {
      deduped.set(canonical, {
        tab_group: "freebies",
        sub_group: eg.sub_group,
        channel: eg.channel,
        deal_mode: "evergreen",
        origin_channel: "direct",
        source_label: eg.source_label,
        source_kind: "official",
        canonical_url: canonical,
        url: eg.url,
        context_url: "",
        title: eg.title,
        summary: eg.summary,
        day_key: todayKey,
        published_at: todayIso,
        expires_at: null,
        quota_text: eg.quota_text,
        gate_text: eg.gate_text,
        quality_tier: "official",
        risk_note: "",
        metrics: { catalog_id: eg.id },
      });
    }
  }

  for (const prog of IDENTITY_PROGRAMS_CATALOG) {
    const canonical = normalizeCanonicalUrl(prog.url, prog.id);
    if (!deduped.has(canonical)) {
      const userIds = new Set(cfg.profile?.identities || []);
      const matched = prog.identities.some((id) => userIds.has(id));
      deduped.set(canonical, {
        tab_group: "freebies",
        sub_group: prog.sub_group,
        channel: prog.channel,
        deal_mode: "identity",
        origin_channel: "direct",
        source_label: prog.source_label,
        source_kind: "official",
        canonical_url: canonical,
        url: prog.url,
        context_url: "",
        title: prog.title,
        summary: prog.summary,
        day_key: todayKey,
        published_at: todayIso,
        expires_at: null,
        quota_text: prog.quota_text,
        gate_text: prog.gate_text,
        quality_tier: "official",
        risk_note: "",
        metrics: {
          catalog_id: prog.id,
          identities: prog.identities,
          renewal_cycle: prog.renewal_cycle,
          identity_matched: matched,
        },
      });
    }
  }

  const items = [...deduped.values()].sort((a, b) => {
    const scoreDiff = Number(b.metrics?.personal_score || 0) - Number(a.metrics?.personal_score || 0);
    if (scoreDiff !== 0) return scoreDiff;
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
