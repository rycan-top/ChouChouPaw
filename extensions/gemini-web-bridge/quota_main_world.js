/**
 * MAIN-world silent quota reader on https://gemini.google.com/*
 * Replays Gemini's own `/usage` batchexecute RPC (rpcid jSf9Qc) using the logged-in page's
 * native WIZ_global_data tokens so Cooperation gets exact 5h & Weekly percentages in the background
 * without opening /usage or stealing focus.
 */
(function () {
  if (window.__macMcpQuotaMainInstalled) return;
  window.__macMcpQuotaMainInstalled = true;

  var SRC = "macmcp-quota-main";
  var CMD = "macmcp-quota-cmd";
  var origFetch = typeof window.fetch === "function" ? window.fetch : null;
  var DEFAULT_RPCID = "jSf9Qc";
  var CONVS_RPCID = "MaZiqc";

  function post(type, payload) {
    try {
      window.postMessage({ source: SRC, type: type, payload: payload }, location.origin);
    } catch {}
  }

  function decodeBatchExecute(text) {
    var out = [];
    var lines = String(text || "").split("\n");
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i].trim();
      if (!line || line[0] !== "[") continue;
      try {
        var outer = JSON.parse(line);
        if (!Array.isArray(outer)) continue;
        for (var j = 0; j < outer.length; j += 1) {
          var row = outer[j];
          if (!Array.isArray(row) || row[0] !== "wrb.fr" || typeof row[1] !== "string") continue;
          var inner = null;
          if (typeof row[2] === "string") {
            try { inner = JSON.parse(row[2]); } catch {}
          }
          out.push({ rpcid: row[1], payload: inner });
        }
      } catch {}
    }
    return out;
  }

  function parseConversationsFromRpc(text) {
    var frames = decodeBatchExecute(text);
    var seen = Object.create(null);
    var list = [];
    var prefixMatch = location.pathname.match(/^\/u\/\d+(?=\/|$)/);
    var accountPrefix = prefixMatch ? prefixMatch[0] : "";

    function walk(node, depth) {
      if (!Array.isArray(node) || depth > 8) return;
      if (typeof node[0] === "string" && /^c_[A-Za-z0-9_-]{6,}$/.test(node[0]) && typeof node[1] === "string") {
        var id = node[0].slice(2);
        var title = node[1].replace(/\s+/g, " ").trim();
        if (id && title && !seen[id]) {
          seen[id] = true;
          list.push({
            id: id,
            title: title.slice(0, 100),
            url: location.origin + accountPrefix + "/app/" + id,
          });
        }
        return;
      }
      for (var i = 0; i < node.length; i += 1) {
        if (Array.isArray(node[i])) walk(node[i], depth + 1);
      }
    }

    for (var i = 0; i < frames.length; i += 1) {
      if (frames[i].payload) walk(frames[i].payload, 0);
    }
    return list;
  }

  var lastUsageRpcAt = 0;
  var lastConvsRpcAt = 0;
  var quotaSyncEnabled = true;
  var rpcBackoffUntil = 0;
  var rpcBackoffCount = 0;
  var USAGE_DEDUP_MS = 60000;
  var CONVS_DEDUP_MS = 20000;
  var BACKOFF_BASE_MS = 2 * 60 * 1000;
  var BACKOFF_MAX_MS = 30 * 60 * 1000;
  var LS_LAST_USAGE_AT = "gwb_last_usage_rpc_at_v1";
  var LS_LAST_CONVS_AT = "gwb_last_convs_rpc_at_v1";
  var LS_BACKOFF_UNTIL = "gwb_rpc_backoff_until_v1";
  var LS_BACKOFF_COUNT = "gwb_rpc_backoff_count_v1";

  function readLsNum(key) {
    try {
      var v = Number(window.localStorage.getItem(key) || "0");
      return Number.isFinite(v) && v > 0 ? v : 0;
    } catch {
      return 0;
    }
  }

  function writeLsNum(key, val) {
    try {
      window.localStorage.setItem(key, String(Math.max(0, Math.floor(Number(val) || 0))));
    } catch {}
  }

  function getEffectiveBackoffUntil() {
    var shared = readLsNum(LS_BACKOFF_UNTIL);
    if (shared > rpcBackoffUntil) rpcBackoffUntil = shared;
    return rpcBackoffUntil;
  }

  function recordRpcRateLimit(res) {
    var now = Date.now();
    var prevCount = Math.max(rpcBackoffCount, readLsNum(LS_BACKOFF_COUNT));
    var nextCount = Math.min(8, prevCount + 1);
    var retrySec = 0;
    try {
      var ra = res && res.headers && typeof res.headers.get === "function" ? res.headers.get("retry-after") : "";
      if (ra && /^\d+$/.test(String(ra).trim())) retrySec = Number(String(ra).trim());
    } catch {}
    var expMs = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * Math.pow(2, nextCount - 1));
    var delayMs = retrySec > 0 ? Math.min(BACKOFF_MAX_MS, Math.max(BACKOFF_BASE_MS, retrySec * 1000)) : expMs;
    rpcBackoffCount = nextCount;
    rpcBackoffUntil = now + delayMs;
    writeLsNum(LS_BACKOFF_COUNT, rpcBackoffCount);
    writeLsNum(LS_BACKOFF_UNTIL, rpcBackoffUntil);
    post("rpc-rate-limited", { status: res ? res.status : 429, retryAfterMs: delayMs });
  }

  function clearRpcBackoff() {
    if (rpcBackoffCount > 0 || rpcBackoffUntil > 0 || readLsNum(LS_BACKOFF_UNTIL) > 0) {
      rpcBackoffCount = 0;
      rpcBackoffUntil = 0;
      writeLsNum(LS_BACKOFF_COUNT, 0);
      writeLsNum(LS_BACKOFF_UNTIL, 0);
    }
  }

  function replayConversationsRpc(force) {
    try {
      var now = Date.now();
      if (now < getEffectiveBackoffUntil()) return;
      var sharedConvsAt = Math.max(lastConvsRpcAt, readLsNum(LS_LAST_CONVS_AT));
      if (!force && sharedConvsAt > 0 && (now - sharedConvsAt) < CONVS_DEDUP_MS) return;
      var wiz = window.WIZ_global_data || {};
      var at = wiz.SNlM0e;
      var bl = wiz.cfb2h;
      var fsid = wiz.FdrFJe;
      if (!at || !origFetch) return;
      lastConvsRpcAt = now;
      writeLsNum(LS_LAST_CONVS_AT, now);
      var match = location.pathname.match(/^\/u\/\d+(?=\/|$)/);
      var accountPrefix = match ? match[0] : "";
      var sourcePath = accountPrefix + "/app";
      var freq = JSON.stringify([[[CONVS_RPCID, "[20,null,[0,null,1]]", null, "generic"]]]);
      var reqBody = "f.req=" + encodeURIComponent(freq) + "&at=" + encodeURIComponent(at) + "&";
      var reqid = 100000 + (Math.floor(performance.now()) % 800000);
      var url =
        location.origin +
        accountPrefix +
        "/_/BardChatUi/data/batchexecute?rpcids=" +
        encodeURIComponent(CONVS_RPCID) +
        "&source-path=" +
        encodeURIComponent(sourcePath) +
        "&bl=" +
        encodeURIComponent(bl || "") +
        "&f.sid=" +
        encodeURIComponent(fsid || "") +
        "&hl=en&_reqid=" +
        reqid +
        "&rt=c";

      origFetch
        .call(window, url, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
          body: reqBody,
          credentials: "include",
        })
        .then(function (r) {
          if (r && (r.status === 429 || r.status === 503 || r.status === 403)) {
            recordRpcRateLimit(r);
            return "";
          }
          if (!r || !r.ok) return "";
          clearRpcBackoff();
          return r.text();
        })
        .then(function (txt) {
          if (!txt) return;
          var convs = parseConversationsFromRpc(txt);
          if (convs.length) {
            post("conversations-snapshot", { conversations: convs });
          }
        })
        .catch(function () {});
    } catch {}
  }

  function readMetricTuple(m) {
    if (!Array.isArray(m) || m.length < 4) return null;
    var fraction = m[1];
    var period = m[2];
    var resetWrap = m[3];
    if (typeof fraction !== "number" || fraction < 0 || fraction > 1.5) return null;
    if (typeof period !== "number") return null;
    if (!Array.isArray(resetWrap) || !Array.isArray(resetWrap[0])) return null;
    var epoch = resetWrap[0][0];
    if (typeof epoch !== "number" || epoch < 1600000000) return null;
    return {
      period: period,
      metric: { percent: Math.round(fraction * 100), resetEpoch: epoch },
    };
  }

  function detectWebEmail() {
    try {
      var wiz = window.WIZ_global_data || {};
      var cand = typeof wiz.oPEP7c === "string" ? wiz.oPEP7c.trim().toLowerCase() : "";
      if (cand && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cand)) return cand;
    } catch {}
    try {
      var els = document.querySelectorAll('a[aria-label*="@"], button[aria-label*="@"]');
      for (var i = 0; i < els.length; i += 1) {
        var lbl = String(els[i].getAttribute("aria-label") || "");
        var m = lbl.match(/([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/);
        if (m) return m[1].toLowerCase();
      }
    } catch {}
    return "";
  }

  function detectWebTier(rpcText) {
    // 1) Inspect jSf9Qc /usage RPC decoded strings for explicit plan names (excluding upgrade prompts)
    if (rpcText) {
      try {
        var frames = decodeBatchExecute(rpcText);
        var foundTier = "";
        var scanStrings = function (node, depth) {
          if (foundTier || depth > 8 || node == null) return;
          if (typeof node === "string") {
            var s = node.replace(/\s+/g, " ").trim();
            if (!s || s.length > 80 || /upgrade|升级|try |试用|explore|探索/i.test(s)) return;
            if (/^google\s+ai\s+ultra$/i.test(s)) foundTier = "Google AI Ultra";
            else if (/^google\s+ai\s+pro$/i.test(s) || /^gemini\s+advanced$/i.test(s)) foundTier = "Google AI Pro";
            else if (/^google\s+ai\s+free$/i.test(s)) foundTier = "Google AI Free";
            return;
          }
          if (Array.isArray(node)) {
            for (var i = 0; i < node.length; i += 1) scanStrings(node[i], depth + 1);
          }
        };
        for (var i = 0; i < frames.length; i += 1) {
          if (frames[i].payload) scanStrings(frames[i].payload, 0);
        }
        if (foundTier) return foundTier;
      } catch {}
    }

    // 2) Inspect Gemini Web top bar / banner badges (current plan pills vs upgrade CTAs)
    try {
      var upgradeRe = /upgrade|升级|try\b|试用|get\b|获取|explore|探索|subscribe|订阅/i;
      var badgeNodes = document.querySelectorAll(
        'header [class*="badge"], header [class*="pill"], header .gds-label-m, header .gds-label-l, ' +
        'top-bar-actions *, [role="banner"] *, [data-test-id*="badge"], [data-test-id*="tier"], [data-test-id*="plan"], .pill-badge'
      );
      for (var j = 0; j < badgeNodes.length; j += 1) {
        var el = badgeNodes[j];
        if (!el || el.children.length > 2) continue;
        if (el.closest && el.closest('[data-test-id*="upsell"], bard-sidenav, conversations-list')) continue;
        var txt = String(el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
        var aria = String(el.getAttribute && el.getAttribute("aria-label") || "").trim();
        if (!txt || txt.length > 40) continue;
        if (upgradeRe.test(txt) || upgradeRe.test(aria)) continue;
        if (/^(?:google\s*ai\s*)?ultra$/i.test(txt)) return "Google AI Ultra";
        if (/^(?:google\s*ai\s*)?pro$/i.test(txt) || /^gemini\s+advanced$/i.test(txt)) return "Google AI Pro";
      }

      // 3) Infer from upsell / upgrade button (inverted: "Upgrade to Pro" => Free, "Upgrade to Ultra" => Pro)
      var upsells = document.querySelectorAll(
        '[data-test-id="g1-dynamic-upsell-button"], [data-test-id*="upsell"], a[href*="one.google.com/explore-plan"], a[href*="one.google.com/ai"], header button, top-bar-actions button'
      );
      for (var k = 0; k < upsells.length; k += 1) {
        var u = upsells[k];
        var ut = String(u.innerText || u.textContent || "").replace(/\s+/g, " ").trim();
        var ua = String(u.getAttribute && u.getAttribute("aria-label") || "").trim();
        var combined = (ut + " " + ua).trim();
        if (!combined || combined.length > 90) continue;
        if (!upgradeRe.test(combined)) continue;
        if (/ultra/i.test(combined)) return "Google AI Pro";
        if (/pro|plus|advanced|google\s*ai/i.test(combined) || /^(?:upgrade|升级)$/i.test(ut)) return "Google AI Free";
      }
    } catch {}
    return "";
  }

  function parseUsageFromRpc(text) {
    var frames = decodeBatchExecute(text);
    for (var i = 0; i < frames.length; i += 1) {
      var payload = frames[i].payload;
      if (!Array.isArray(payload)) continue;
      for (var j = 0; j < payload.length; j += 1) {
        var arr = payload[j];
        if (!Array.isArray(arr)) continue;
        var daily = null;
        var weekly = null;
        for (var k = 0; k < arr.length; k += 1) {
          var parsed = readMetricTuple(arr[k]);
          if (!parsed) continue;
          if (parsed.period === 1) daily = parsed.metric;
          if (parsed.period === 2) weekly = parsed.metric;
        }
        if (daily || weekly) return { daily: daily, weekly: weekly };
      }
    }
    return null;
  }

  function replayUsageRpc(force) {
    try {
      if (!quotaSyncEnabled) return;
      var now = Date.now();
      if (now < getEffectiveBackoffUntil()) return;
      var sharedUsageAt = Math.max(lastUsageRpcAt, readLsNum(LS_LAST_USAGE_AT));
      if (!force && sharedUsageAt > 0 && (now - sharedUsageAt) < USAGE_DEDUP_MS) return;
      var wiz = window.WIZ_global_data || {};
      var at = wiz.SNlM0e;
      var bl = wiz.cfb2h;
      var fsid = wiz.FdrFJe;
      if (!at || !origFetch) return;
      lastUsageRpcAt = now;
      writeLsNum(LS_LAST_USAGE_AT, now);
      var match = location.pathname.match(/^\/u\/\d+(?=\/|$)/);
      var accountPrefix = match ? match[0] : "";
      var sourcePath = accountPrefix + "/usage";
      var freq = JSON.stringify([[[DEFAULT_RPCID, "[]", null, "generic"]]]);
      var reqBody = "f.req=" + encodeURIComponent(freq) + "&at=" + encodeURIComponent(at) + "&";
      var reqid = 100000 + (Math.floor(performance.now()) % 800000);
      var url =
        location.origin +
        accountPrefix +
        "/_/BardChatUi/data/batchexecute?rpcids=" +
        encodeURIComponent(DEFAULT_RPCID) +
        "&source-path=" +
        encodeURIComponent(sourcePath) +
        "&bl=" +
        encodeURIComponent(bl || "") +
        "&f.sid=" +
        encodeURIComponent(fsid || "") +
        "&hl=en&_reqid=" +
        reqid +
        "&rt=c";

      origFetch
        .call(window, url, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
          body: reqBody,
          credentials: "include",
        })
        .then(function (r) {
          if (r && (r.status === 429 || r.status === 503 || r.status === 403)) {
            recordRpcRateLimit(r);
            return "";
          }
          if (!r || !r.ok) return "";
          clearRpcBackoff();
          return r.text();
        })
        .then(function (txt) {
          if (!txt) return;
          var usage = parseUsageFromRpc(txt);
          var tier = detectWebTier(txt);
          var email = detectWebEmail();
          if (usage || tier) {
            post("usage-snapshot", {
              daily: usage ? usage.daily : null,
              weekly: usage ? usage.weekly : null,
              tier: tier || "",
              email: email || "",
            });
          }
        })
        .catch(function () {});
    } catch {}
  }

  window.addEventListener("message", function (ev) {
    if (ev.source !== window) return;
    if (ev.data && ev.data.source === CMD && ev.data.type === "refresh-usage") {
      replayUsageRpc(Boolean(ev.data.force));
    } else if (ev.data && ev.data.source === CMD && ev.data.type === "refresh-conversations") {
      replayConversationsRpc(Boolean(ev.data.force));
    } else if (ev.data && ev.data.source === CMD && ev.data.type === "set-quota-enabled") {
      quotaSyncEnabled = Boolean(ev.data.enabled);
    }
  });

  // Auto-run once after page bootstrap (non-forced + cross-tab dedup + jitter to avoid multi-tab storms);
  // background.js drives periodic 3-min single-tab usage sync,
  // and conversations refresh on navigation/completion/visibility-wake (with gentle 2-min visible fallback).
  var bootJitterMs = Math.floor(Math.random() * 1500);
  setTimeout(function () { replayConversationsRpc(false); }, 2500 + bootJitterMs);
  setTimeout(function () { replayUsageRpc(false); }, 3500 + bootJitterMs);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && (Date.now() - lastUsageRpcAt) >= 60000) {
      replayUsageRpc(false);
    }
  });
  setInterval(function () {
    if (!document.hidden) replayConversationsRpc(false);
  }, 120000);
})();
