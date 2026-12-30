const BRIDGE_BASE = "http://127.0.0.1:3848/api/cooperation/research/bridge";
const QUOTA_WEB_SYNC_URL = "http://127.0.0.1:3848/api/cooperation/quota/web-sync";
const EXT_VERSION = "1.1.15";
const STREAM_BACKOFF_MIN_MS = 2000;
const STREAM_BACKOFF_MAX_MS = 30000;
let busyJobId = null;
let streamActive = false;
let streamRetryTimer = null;
let streamFailCount = 0;
let nextStreamRetryAt = 0;
let pollFailCount = 0;
let nextPollRetryAt = 0;
let lastWebGenerating = false;

function computeBackoffDelayMs(failCount) {
  const step = Math.min(4, Math.max(0, Number(failCount || 1) - 1));
  const base = Math.min(STREAM_BACKOFF_MAX_MS, STREAM_BACKOFF_MIN_MS * (2 ** step));
  const jitter = Math.floor(base * (Math.random() * 0.2));
  return Math.min(STREAM_BACKOFF_MAX_MS, base + jitter);
}

let webQuotaSyncEnabled = true;

async function syncQuotaEnabledToTabs(enabled) {
  const next = Boolean(enabled);
  webQuotaSyncEnabled = next;
  try {
    const tabs = await chrome.tabs.query({ url: "https://gemini.google.com/*" });
    for (const tab of tabs) {
      if (tab.id) {
        chrome.tabs.sendMessage(tab.id, { type: "gwb_set_quota_enabled", enabled: next }).catch(() => {});
      }
    }
  } catch {}
}

async function pushWebQuotaUpdate(payload) {
  if (!webQuotaSyncEnabled) return;
  if (!payload || typeof payload !== "object") return;
  try {
    const res = await fetch(QUOTA_WEB_SYNC_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const data = await res.json().catch(() => null);
      if (data?.web_quota_enabled === false || data?.skipped === "channel_disabled") {
        syncQuotaEnabledToTabs(false);
      }
    }
  } catch {}
}

async function pushWebSessions(payload) {
  if (!payload || !Array.isArray(payload.conversations)) return;
  await fetch(`${BRIDGE_BASE}/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).catch(() => {});
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "gwb_quota_update" && msg.payload) {
    pushWebQuotaUpdate(msg.payload);
  } else if (msg?.type === "gwb_heartbeat") {
    if (typeof msg.generating === "boolean") lastWebGenerating = msg.generating;
    if (msg.web_sessions) pushWebSessions(msg.web_sessions);
    pollOnce();
  }
});

async function triggerSilentGeminiQuotaRefresh() {
  if (!webQuotaSyncEnabled) return;
  try {
    const tabs = await chrome.tabs.query({ url: "https://gemini.google.com/*" });
    const bestTab = await pickBestGeminiTab(tabs);
    if (bestTab?.id) {
      chrome.tabs.sendMessage(bestTab.id, { type: "gwb_refresh_gemini_quota" }).catch(() => {});
    }
  } catch {}
}

function preserveAccountPrefix(targetUrl, currentTabUrl) {
  const want = String(targetUrl || "").trim();
  if (!want || !want.startsWith("https://gemini.google.com/")) return want;
  if (/^https:\/\/gemini\.google\.com\/u\/\d+\//.test(want)) return want;
  const m = String(currentTabUrl || "").match(/^https:\/\/gemini\.google\.com(\/u\/\d+)\//);
  if (!m) return want;
  return want.replace(/^https:\/\/gemini\.google\.com\//, `https://gemini.google.com${m[1]}/`);
}

function extractConvIdFromUrl(u) {
  const m = String(u || "").match(/\/app\/([A-Za-z0-9_-]+)/);
  return m ? m[1] : "";
}

async function pickBestGeminiTab(tabs, targetUrl = "") {
  if (!Array.isArray(tabs) || tabs.length === 0) return null;
  if (tabs.length === 1) return tabs[0];
  const wantConvId = extractConvIdFromUrl(targetUrl);
  if (wantConvId) {
    const exact = tabs.find((t) => extractConvIdFromUrl(t.url) === wantConvId);
    if (exact) return exact;
  }
  let focusedWinId = null;
  try {
    const win = await chrome.windows.getLastFocused();
    if (win && win.id != null) focusedWinId = win.id;
  } catch {}
  if (focusedWinId != null) {
    const activeInFocused = tabs.find((t) => t.active && t.windowId === focusedWinId);
    if (activeInFocused) return activeInFocused;
  }
  const anyActive = tabs.find((t) => t.active);
  if (anyActive) return anyActive;
  return tabs[tabs.length - 1];
}

async function findOrOpenGeminiTab(targetUrl = "") {
  const tabs = await chrome.tabs.query({ url: "https://gemini.google.com/*" });
  const best = await pickBestGeminiTab(tabs, targetUrl);
  if (best) return best;
  return chrome.tabs.create({ url: targetUrl || "https://gemini.google.com/app", active: false });
}

async function waitForTabReady(tabId, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let injected = false;
  while (Date.now() < deadline) {
    try {
      const pong = await chrome.tabs.sendMessage(tabId, { type: "gwb_ping" });
      if (pong && pong.ok) return true;
    } catch {
      // Tab was already open before extension loaded/reloaded — inject content.js dynamically
      if (!injected && chrome.scripting?.executeScript) {
        injected = true;
        try {
          await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
        } catch {}
      }
    }
    await new Promise((r) => setTimeout(r, 450));
  }
  return false;
}

async function reportComplete(payload) {
  await fetch(`${BRIDGE_BASE}/complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).catch(() => {});
}

async function pollOnce({ force = false } = {}) {
  if (busyJobId) return;
  if (!force && Date.now() < nextPollRetryAt) return;
  try {
    const tabs = await chrome.tabs.query({ url: "https://gemini.google.com/*" });
    const bestTab = await pickBestGeminiTab(tabs);
    const tabUrl = bestTab?.url || "";
    const busyParam = tabUrl && lastWebGenerating ? "1" : "0";
    const url = `${BRIDGE_BASE}/poll?ext_ver=${encodeURIComponent(EXT_VERSION)}&tab_url=${encodeURIComponent(tabUrl)}&busy=${busyParam}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) {
      pollFailCount += 1;
      nextPollRetryAt = Date.now() + computeBackoffDelayMs(pollFailCount);
      return;
    }
    pollFailCount = 0;
    nextPollRetryAt = 0;
    const data = await res.json();
    if (typeof data?.web_quota_enabled === "boolean" && data.web_quota_enabled !== webQuotaSyncEnabled) {
      syncQuotaEnabledToTabs(data.web_quota_enabled);
    }
    if (data?.refresh_quota && webQuotaSyncEnabled) {
      triggerSilentGeminiQuotaRefresh();
    }
    if (!data?.ok || !data.job) return;

    const job = data.job;
    busyJobId = job.id;
    try {
      const rawTargetUrl = String(job.target_url || "").trim();
      const tab = await findOrOpenGeminiTab(rawTargetUrl);
      const targetUrl = preserveAccountPrefix(rawTargetUrl, tab?.url || "");
      if (targetUrl && targetUrl.startsWith("https://gemini.google.com/")) {
        const curUrl = String(tab.url || "").split("?")[0].replace(/\/+$/, "");
        const wantUrl = targetUrl.split("?")[0].replace(/\/+$/, "");
        if (curUrl !== wantUrl) {
          await chrome.tabs.update(tab.id, { url: targetUrl });
          await new Promise((r) => setTimeout(r, 1400));
        }
      }
      const ready = await waitForTabReady(tab.id, 18000);
      if (!ready) {
        await reportComplete({
          job_id: job.id,
          needs_attention: true,
          error: "Gemini Web 标签页未就绪，请检查是否已登录 gemini.google.com",
        });
        return;
      }

      const reply = await chrome.tabs.sendMessage(tab.id, {
        type: "gwb_run_job",
        job,
      });

      if (reply?.ok && reply.result_markdown) {
        await reportComplete({
          job_id: job.id,
          result_markdown: reply.result_markdown,
          ...(reply.conv_id ? { conv_id: reply.conv_id } : {}),
          ...(reply.tab_url ? { tab_url: reply.tab_url } : {}),
        });
      } else {
        await reportComplete({
          job_id: job.id,
          needs_attention: Boolean(reply?.needs_attention),
          error: reply?.error || "Gemini Web 未返回有效内容",
        });
      }
    } catch (err) {
      await reportComplete({
        job_id: job.id,
        error: String(err?.message || err),
      });
    } finally {
      busyJobId = null;
    }
  } catch {
    // Cooperation server not running or offline — back off exponentially
    pollFailCount += 1;
    nextPollRetryAt = Date.now() + computeBackoffDelayMs(pollFailCount);
  }
}

async function reinjectOpenGeminiTabs() {
  if (!chrome.scripting?.executeScript) return;
  try {
    const tabs = await chrome.tabs.query({ url: "https://gemini.google.com/*" });
    for (const tab of tabs) {
      if (tab.id) {
        chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["quota_main_world.js"], world: "MAIN" }).catch(() => {});
        chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] }).catch(() => {});
      }
    }
  } catch {}
}

async function connectBridgeStream({ force = false } = {}) {
  if (streamActive) return;
  if (!force && Date.now() < nextStreamRetryAt) return;
  streamActive = true;
  if (streamRetryTimer) {
    clearTimeout(streamRetryTimer);
    streamRetryTimer = null;
  }
  let connected = false;
  try {
    const tabs = await chrome.tabs.query({ url: "https://gemini.google.com/*" });
    const bestTab = await pickBestGeminiTab(tabs);
    const tabUrl = bestTab?.url || "";
    const url = `${BRIDGE_BASE}/stream?ext_ver=${encodeURIComponent(EXT_VERSION)}&tab_url=${encodeURIComponent(tabUrl)}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok || !res.body) throw new Error("stream_failed");
    connected = true;
    streamFailCount = 0;
    nextStreamRetryAt = 0;
    pollFailCount = 0;
    nextPollRetryAt = 0;
    // Immediately check if any queued job is waiting
    pollOnce({ force: true });
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      if (buf.includes("event: job")) {
        buf = "";
        pollOnce({ force: true });
      } else if (buf.length > 4096) {
        buf = buf.slice(-512);
      }
    }
  } catch {
    // Server offline or restarting — retry with exponential backoff
  } finally {
    streamActive = false;
    streamFailCount = connected ? 1 : streamFailCount + 1;
    const delayMs = connected ? STREAM_BACKOFF_MIN_MS : computeBackoffDelayMs(streamFailCount);
    nextStreamRetryAt = Date.now() + delayMs;
    streamRetryTimer = setTimeout(() => connectBridgeStream(), delayMs);
  }
}

chrome.tabs.onRemoved.addListener(() => {
  pollOnce();
});
chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" && String(tab?.url || "").startsWith("https://gemini.google.com/")) {
    pollOnce();
  }
});

chrome.runtime.onInstalled.addListener(() => {
  reinjectOpenGeminiTabs();
  connectBridgeStream({ force: true });
  pollOnce({ force: true });
});
chrome.runtime.onStartup.addListener(() => {
  reinjectOpenGeminiTabs();
  connectBridgeStream({ force: true });
  pollOnce({ force: true });
});

// Keep lightweight SSE stream reconnect (respecting exponential backoff when server is offline) + 3-min single-tab silent quota sync
setInterval(() => {
  if (!streamActive) {
    connectBridgeStream();
    pollOnce();
  }
}, 4000);
chrome.alarms.create("gwb_poll_keepalive", { periodInMinutes: 1 });
chrome.alarms.create("gwb_quota_refresh", { periodInMinutes: 3 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "gwb_poll_keepalive") {
    connectBridgeStream({ force: true });
    pollOnce({ force: true });
  }
  if (alarm.name === "gwb_quota_refresh") triggerSilentGeminiQuotaRefresh();
});
reinjectOpenGeminiTabs();
connectBridgeStream({ force: true });
pollOnce({ force: true });
setTimeout(triggerSilentGeminiQuotaRefresh, 4000);
