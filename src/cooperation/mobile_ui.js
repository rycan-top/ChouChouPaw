// Mobile Remote PWA UI (/m, /m/manifest.webmanifest, /m/sw.js, /m/icon.svg, /m/icon-*.png).
// Unified principle: Mobile = Desktop single source of truth (same data, copy, state machine, theme),
// narrow-screen layout only.
//   - 3 bottom tabs ONLY: 队列 (Queue), 额度 (Quota, read-only), 热点 (News, read-only + read sync)
//   - 5-state mutually exclusive connection machine: unpaired / connecting / online / offline / revoked
//   - Document-level event delegation for all buttons + visible error banner + client error reporting

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getCurrentAppVersion } from "./updater.js";

const __mobileUiDir = path.dirname(fileURLToPath(import.meta.url));
const ICON_SVG_PATH = path.join(__mobileUiDir, "hud", "assets", "chouchoupaw-icon.svg");
let _cachedIconSvg = "";

export function renderMobileIconSvg() {
  if (!_cachedIconSvg) {
    try {
      _cachedIconSvg = fs.readFileSync(ICON_SVG_PATH, "utf8");
    } catch {
      _cachedIconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect x="6" y="6" width="116" height="116" rx="28" fill="#ffffff" stroke="#111111" stroke-width="3"/></svg>`;
    }
  }
  return _cachedIconSvg;
}

export function renderMobileManifest() {
  const ver = encodeURIComponent(getCurrentAppVersion());
  return JSON.stringify(
    {
      name: "ChouChouPaw 手机版",
      short_name: "ChouChouPaw",
      description: "随时给电脑派活、查看 AI 额度与行业热点",
      start_url: "/m",
      scope: "/m",
      display: "standalone",
      orientation: "portrait",
      background_color: "#f5f5f7",
      theme_color: "#1c1c1e",
      icons: [
        { src: `/m/icon-192.png?v=${ver}`, sizes: "192x192", type: "image/png", purpose: "any" },
        { src: `/m/icon-512.png?v=${ver}`, sizes: "512x512", type: "image/png", purpose: "any" },
        { src: `/m/icon-maskable-192.png?v=${ver}`, sizes: "192x192", type: "image/png", purpose: "maskable" },
        { src: `/m/icon-maskable-512.png?v=${ver}`, sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    },
    null,
    2,
  );
}

export function renderMobileSw() {
  const ver = getCurrentAppVersion().replace(/[^a-zA-Z0-9._-]/g, "");
  return `// ChouChouPaw Mobile PWA Service Worker (versioned shell cache; API calls never cached by SW)
const CACHE_NAME = "chouchoupaw-mobile-v${ver}";
const SHELL_URLS = [
  "/m",
  "/m/manifest.webmanifest",
  "/m/icon-180.png",
  "/m/icon-192.png",
  "/m/icon-512.png",
  "/m/icon.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((c) => c.addAll(SHELL_URLS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.pathname.startsWith("/m/api/")) return;
  if (event.request.method !== "GET") return;
  // Network-first for HTML/manifest/icons so updates appear immediately; fallback to cache offline
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res && res.ok && url.pathname.startsWith("/m")) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
`;
}

export function renderMobileHtml() {
  const ver = getCurrentAppVersion();
  const verEnc = encodeURIComponent(ver);
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-status-bar-style" content="default" />
<meta name="apple-mobile-web-app-title" content="ChouChouPaw" />
<meta name="theme-color" content="#f5f5f7" media="(prefers-color-scheme: light)" />
<meta name="theme-color" content="#141416" media="(prefers-color-scheme: dark)" />
<link rel="manifest" href="/m/manifest.webmanifest?v=${verEnc}" />
<link rel="apple-touch-icon" sizes="180x180" href="/m/icon-180.png?v=${verEnc}" />
<link rel="icon" type="image/png" sizes="192x192" href="/m/icon-192.png?v=${verEnc}" />
<title>ChouChouPaw</title>
<style>
:root {
  --bg: #f5f5f7;
  --surface: #ffffff;
  --surface-2: #f0f0f3;
  --border: rgba(0, 0, 0, 0.08);
  --text: #1d1d1f;
  --text-2: #6e6e73;
  --text-3: #8e8e93;
  --accent: #007aff;
  --accent-soft: rgba(0, 122, 255, 0.12);
  --ok: #34c759;
  --warn: #ff9500;
  --danger: #ff3b30;
  --danger-soft: rgba(255, 59, 48, 0.12);
  --radius: 14px;
  --radius-sm: 10px;
  --safe-b: env(safe-area-inset-bottom, 0px);
  --safe-t: env(safe-area-inset-top, 0px);
}
[data-theme="dark"] {
  --bg: #141416;
  --surface: #1e1e22;
  --surface-2: #2a2a30;
  --border: rgba(255, 255, 255, 0.1);
  --text: #f5f5f7;
  --text-2: #a1a1a6;
  --text-3: #7c7c82;
  --accent: #8b5cf6;
  --accent-soft: rgba(139, 92, 246, 0.18);
  --ok: #30d158;
  --warn: #ff9f0a;
  --danger: #ff453a;
  --danger-soft: rgba(255, 69, 58, 0.16);
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --bg: #141416;
    --surface: #1e1e22;
    --surface-2: #2a2a30;
    --border: rgba(255, 255, 255, 0.1);
    --text: #f5f5f7;
    --text-2: #a1a1a6;
    --text-3: #7c7c82;
    --accent: #8b5cf6;
    --accent-soft: rgba(139, 92, 246, 0.18);
    --ok: #30d158;
    --warn: #ff9f0a;
    --danger: #ff453a;
    --danger-soft: rgba(255, 69, 58, 0.16);
  }
}
* { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
html, body {
  margin: 0; padding: 0;
  background: var(--bg); color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif;
  font-size: 15px; line-height: 1.48;
  min-height: 100%;
  overscroll-behavior-y: contain;
}
button, input, textarea { font: inherit; color: inherit; }
button { cursor: pointer; touch-action: manipulation; }

.err-banner {
  display: none;
  background: var(--danger); color: #fff;
  padding: 10px 14px; font-size: 13px; line-height: 1.45;
  align-items: center; justify-content: space-between; gap: 10px;
}
.err-banner.show { display: flex; }
.err-banner button {
  background: rgba(255,255,255,0.2); border: 0; color: #fff;
  border-radius: 8px; padding: 4px 10px; font-size: 12px; flex-shrink: 0;
}

.topbar {
  position: sticky; top: 0; z-index: 30;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  padding: calc(10px + var(--safe-t)) 14px 10px;
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
}
.brand-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.brand-ico { width: 26px; height: 26px; border-radius: 7px; flex-shrink: 0; }
.status-wrap { display: flex; flex-direction: column; min-width: 0; }
.status-line { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; background: var(--text-3); }
.dot.online { background: var(--ok); }
.dot.offline { background: var(--warn); }
.dot.revoked, .dot.unpaired { background: var(--danger); }
.dot.connecting { background: var(--accent); animation: pulse 1.2s infinite; }
@keyframes pulse { 0%,100%{opacity:1} 50%{opacity:.35} }
.ver-pill { font-size: 11px; color: var(--text-3); flex-shrink: 0; }

.offline-banner {
  display: none;
  margin: 10px 12px 0; padding: 10px 12px;
  background: rgba(255, 149, 0, 0.14);
  border: 1px solid rgba(255, 149, 0, 0.35);
  border-radius: var(--radius-sm);
  font-size: 13px; color: var(--text);
}
.offline-banner.show { display: block; }

.main { padding: 12px 12px calc(76px + var(--safe-b)); max-width: 640px; margin: 0 auto; }

/* Pair / Connecting / Revoked state screens */
.state-card {
  margin: 28px auto 0; max-width: 420px;
  background: var(--surface); border: 1px solid var(--border);
  border-radius: 18px; padding: 26px 20px; text-align: center;
}
.state-ico { width: 64px; height: 64px; border-radius: 16px; margin: 0 auto 12px; display: block; }
.state-title { font-size: 18px; font-weight: 700; margin: 0 0 8px; }
.state-desc { font-size: 14px; color: var(--text-2); margin: 0 0 18px; line-height: 1.55; }
.pair-form { display: flex; flex-direction: column; gap: 10px; }
.pair-input {
  width: 100%; height: 48px; text-align: center;
  font-size: 24px; font-weight: 700; letter-spacing: 6px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  background: var(--surface-2); border: 1px solid var(--border);
  border-radius: 12px; padding: 0 14px; outline: none;
}
.pair-input:focus { border-color: var(--accent); }
.pair-err { font-size: 13px; color: var(--danger); min-height: 18px; }
.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  border: 1px solid var(--border); background: var(--surface-2); color: var(--text);
  border-radius: 10px; padding: 9px 14px; font-size: 14px; font-weight: 600;
}
.btn.primary { background: var(--accent); border-color: transparent; color: #fff; }
.btn.danger { background: var(--danger-soft); border-color: transparent; color: var(--danger); }
.btn.sm { padding: 6px 10px; font-size: 13px; border-radius: 8px; }
.btn.xs { padding: 4px 8px; font-size: 12px; border-radius: 7px; }
.btn:disabled { opacity: 0.5; pointer-events: none; }
.btn:active { transform: scale(0.97); }

/* Tabs */
.panel { display: none; }
.panel.active { display: block; }
.tabbar {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 40;
  background: var(--surface); border-top: 1px solid var(--border);
  padding: 6px 8px calc(6px + var(--safe-b));
  display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px;
}
.tab-item {
  position: relative; border: 0; background: transparent; color: var(--text-2);
  padding: 6px 4px; border-radius: 10px;
  display: flex; flex-direction: column; align-items: center; gap: 2px;
  font-size: 11px; font-weight: 600;
}
.tab-item.active { color: var(--accent); background: var(--accent-soft); }
.tab-ico { font-size: 18px; line-height: 1.1; }
.badge {
  position: absolute; top: 2px; right: calc(50% - 22px);
  min-width: 17px; height: 17px; padding: 0 5px;
  border-radius: 99px; background: var(--danger); color: #fff;
  font-size: 10px; font-weight: 700; display: none; align-items: center; justify-content: center;
}
.badge.show { display: inline-flex; }

/* Cards & Queue */
.card {
  background: var(--surface); border: 1px solid var(--border);
  border-radius: var(--radius); padding: 13px; margin-bottom: 10px;
}
.row-between { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.muted { color: var(--text-2); font-size: 12px; }
.composer-ta {
  width: 100%; min-height: 76px; max-height: 200px; resize: vertical;
  background: var(--surface-2); border: 1px solid var(--border);
  border-radius: 12px; padding: 10px 12px; outline: none;
}
.composer-ta:focus { border-color: var(--accent); }
.img-preview-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.img-chip { position: relative; width: 56px; height: 56px; border-radius: 8px; overflow: hidden; border: 1px solid var(--border); }
.img-chip img { width: 100%; height: 100%; object-fit: cover; }
.img-chip button {
  position: absolute; top: 2px; right: 2px; width: 18px; height: 18px;
  border: 0; border-radius: 50%; background: rgba(0,0,0,0.65); color: #fff; font-size: 11px; padding: 0;
}
.seg-row { display: flex; gap: 6px; margin-top: 10px; }
.seg-btn {
  flex: 1; border: 1px solid var(--border); background: var(--surface-2); color: var(--text-2);
  border-radius: 9px; padding: 7px 6px; font-size: 13px; font-weight: 600;
}
.seg-btn.active { background: var(--accent-soft); border-color: var(--accent); color: var(--accent); }
.sched-box { display: none; margin-top: 10px; padding: 10px; background: var(--surface-2); border-radius: 10px; }
.sched-box.show { display: block; }
.preset-row { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
.preset-chip {
  border: 1px solid var(--border); background: var(--surface); color: var(--text);
  border-radius: 99px; padding: 5px 10px; font-size: 12px; font-weight: 600;
}
.preset-chip.active { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }
.dt-input {
  width: 100%; padding: 8px 10px; border-radius: 8px;
  border: 1px solid var(--border); background: var(--surface); color: var(--text);
}
.composer-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 10px; }
.file-label {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 8px 12px; border-radius: 10px;
  background: var(--surface-2); border: 1px solid var(--border); font-size: 13px; font-weight: 600;
}
.file-label input { display: none; }

.sec-head { display: flex; align-items: center; justify-content: space-between; margin: 14px 2px 8px; }
.sec-title { font-size: 13px; font-weight: 700; color: var(--text-2); }
.q-item { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 12px; margin-bottom: 8px; }
.q-content { white-space: pre-wrap; word-break: break-word; font-size: 14px; margin: 6px 0; }
.pill {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 8px; border-radius: 99px; font-size: 11px; font-weight: 600;
  background: var(--surface-2); color: var(--text-2);
}
.pill.ok { background: rgba(52,199,89,0.16); color: var(--ok); }
.pill.warn { background: rgba(255,149,0,0.16); color: var(--warn); }
.pill.danger { background: var(--danger-soft); color: var(--danger); }
.pill.accent { background: var(--accent-soft); color: var(--accent); }
.q-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.sys-toggle {
  width: 100%; text-align: left; border: 1px dashed var(--border); background: transparent;
  color: var(--text-2); border-radius: 10px; padding: 9px 12px; font-size: 13px; font-weight: 600;
  margin-top: 10px; display: flex; align-items: center; justify-content: space-between;
}

/* Quota */
.q-group-title { font-size: 13px; font-weight: 700; color: var(--text-2); margin: 12px 2px 6px; }
.quota-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 13px; margin-bottom: 8px; }
.quota-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.quota-acct { font-size: 14px; font-weight: 700; word-break: break-all; }
.quota-plan { font-size: 12px; color: var(--text-2); margin-top: 2px; }
.pool-row { margin-top: 8px; }
.pool-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 13px; margin-bottom: 4px; }
.pool-name { font-weight: 600; }
.pool-val { font-weight: 700; font-variant-numeric: tabular-nums; }
.bar-track { height: 7px; border-radius: 99px; background: var(--surface-2); overflow: hidden; }
.bar-fill { height: 100%; border-radius: 99px; background: var(--accent); transition: width .25s ease; }
.bar-fill.low { background: var(--danger); }
.bar-fill.ok { background: var(--ok); }
.pool-reset { font-size: 11px; color: var(--text-3); margin-top: 3px; }
.bal-big { font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; margin: 4px 0; }

/* News */
.news-subtabs {
  display: flex; gap: 6px; overflow-x: auto; padding-bottom: 6px; margin-bottom: 8px;
  -webkit-overflow-scrolling: touch; scrollbar-width: none;
}
.news-subtabs::-webkit-scrollbar { display: none; }
.news-tab {
  flex-shrink: 0; border: 1px solid var(--border); background: var(--surface); color: var(--text-2);
  border-radius: 99px; padding: 6px 12px; font-size: 13px; font-weight: 600;
}
.news-tab.active { background: var(--accent); border-color: transparent; color: #fff; }
.news-card {
  display: block; text-decoration: none; color: inherit;
  background: var(--surface); border: 1px solid var(--border);
  border-radius: var(--radius); padding: 12px; margin-bottom: 8px;
}
.news-card.read { opacity: 0.65; }
.news-title { font-size: 14px; font-weight: 700; margin: 0 0 4px; }
.news-sum { font-size: 13px; color: var(--text-2); margin: 0 0 6px; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.news-meta { display: flex; align-items: center; justify-content: space-between; font-size: 11px; color: var(--text-3); }

/* Toast & Modal */
.toast {
  position: fixed; left: 50%; bottom: calc(74px + var(--safe-b)); transform: translateX(-50%);
  background: rgba(28,28,30,0.92); color: #fff; padding: 9px 16px; border-radius: 99px;
  font-size: 13px; font-weight: 600; z-index: 60; opacity: 0; pointer-events: none; transition: opacity .2s;
  max-width: 88vw; text-align: center;
}
.toast.show { opacity: 1; }
.modal-mask {
  position: fixed; inset: 0; background: rgba(0,0,0,0.45); z-index: 70;
  display: none; align-items: center; justify-content: center; padding: 16px;
}
.modal-mask.show { display: flex; }
.modal-box {
  width: 100%; max-width: 360px; background: var(--surface);
  border: 1px solid var(--border); border-radius: 16px; padding: 18px;
}
.empty-box { text-align: center; padding: 28px 14px; color: var(--text-2); font-size: 13px; }
</style>
</head>
<body>
<div id="errBanner" class="err-banner" role="alert">
  <span id="errBannerText">页面脚本出错，部分按钮可能无效。下拉刷新重试；仍不行请在电脑上更新 ChouChouPaw。</span>
  <button type="button" data-act="reload-page">刷新</button>
</div>

<header class="topbar">
  <div class="brand-row">
    <img class="brand-ico" src="/m/icon-180.png?v=${verEnc}" alt="ChouChouPaw" />
    <div class="status-wrap">
      <div class="status-line">
        <span id="statusDot" class="dot connecting"></span>
        <span id="statusText">正在连接电脑…</span>
      </div>
    </div>
  </div>
  <span id="verPill" class="ver-pill">v${ver}</span>
</header>

<div id="offlineBanner" class="offline-banner"></div>

<main class="main">
  <!-- Single state screen (shown when connState is unpaired / connecting / revoked) -->
  <section id="stateScreen" style="display:none;"></section>

  <!-- Main 3-tab app (shown when connState is online / offline) -->
  <div id="mainApp" style="display:none;">
    <!-- TAB 1: QUEUE -->
    <section id="panel-queue" class="panel active">
      <div class="card">
        <div class="row-between" style="margin-bottom:8px;">
          <span style="font-weight:700;font-size:14px;">给电脑发一条消息</span>
          <span id="defaultTargetLabel" class="muted">默认目标读取中…</span>
        </div>
        <textarea id="msgInput" class="composer-ta" placeholder="输入内容（支持系统语音听写）…"></textarea>
        <div id="imgPreviewRow" class="img-preview-row"></div>
        <div class="seg-row">
          <button type="button" class="seg-btn active" data-act="set-mode" data-mode="enqueue">加入队列</button>
          <button type="button" class="seg-btn" data-act="set-mode" data-mode="dispatch">立即发送</button>
          <button type="button" class="seg-btn" data-act="set-mode" data-mode="schedule">定时发送</button>
        </div>
        <div id="schedBox" class="sched-box">
          <div id="schedPresets" class="preset-row"></div>
          <input id="schedTimeInput" class="dt-input" type="datetime-local" />
        </div>
        <div class="composer-foot">
          <label class="file-label">
            <span>🖼️ 图片</span>
            <input id="imgFileInput" type="file" accept="image/*" multiple />
          </label>
          <button id="sendBtn" type="button" class="btn primary" data-act="send-msg">发送</button>
        </div>
      </div>

      <div id="draftBox" style="display:none;"></div>

      <div class="sec-head">
        <span class="sec-title">电脑队列</span>
        <button type="button" class="btn xs" data-act="refresh-queue">刷新</button>
      </div>
      <div id="queueList"></div>
      <div id="sysQueueWrap"></div>
    </section>

    <!-- TAB 2: QUOTA -->
    <section id="panel-quota" class="panel">
      <div class="sec-head" style="margin-top:2px;">
        <span class="sec-title">AI 额度（只读 · 与电脑同步）</span>
        <button type="button" class="btn xs" data-act="refresh-quota">刷新</button>
      </div>
      <div id="quotaList"></div>
    </section>

    <!-- TAB 3: NEWS -->
    <section id="panel-news" class="panel">
      <div class="row-between" style="margin-bottom:8px;">
        <span class="sec-title">行业热点</span>
        <button type="button" class="btn xs" data-act="refresh-news">刷新</button>
      </div>
      <div id="newsSubtabs" class="news-subtabs">
        <button type="button" class="news-tab active" data-act="news-tab" data-ntab="hot">热点</button>
        <button type="button" class="news-tab" data-act="news-tab" data-ntab="freebies">羊毛精选</button>
        <button type="button" class="news-tab" data-act="news-tab" data-ntab="official">官方动态</button>
        <button type="button" class="news-tab" data-act="news-tab" data-ntab="github">GitHub</button>
        <button type="button" class="news-tab" data-act="news-tab" data-ntab="forum">论坛</button>
      </div>
      <div id="newsList"></div>
    </section>
  </div>
</main>

<nav id="tabbar" class="tabbar" style="display:none;">
  <button type="button" class="tab-item active" data-act="switch-tab" data-tab="queue">
    <span class="tab-ico">📋</span>
    <span>队列</span>
    <span id="queueBadge" class="badge"></span>
  </button>
  <button type="button" class="tab-item" data-act="switch-tab" data-tab="quota">
    <span class="tab-ico">📊</span>
    <span>额度</span>
  </button>
  <button type="button" class="tab-item" data-act="switch-tab" data-tab="news">
    <span class="tab-ico">🔥</span>
    <span>热点</span>
    <span id="newsBadge" class="badge"></span>
  </button>
</nav>

<div id="schedModal" class="modal-mask">
  <div class="modal-box">
    <div style="font-size:16px;font-weight:700;margin-bottom:8px;">确认单次定时发送</div>
    <div id="schedModalDesc" class="muted" style="font-size:13px;line-height:1.5;margin-bottom:14px;"></div>
    <div class="row-between" style="justify-content:flex-end;">
      <button type="button" class="btn sm" data-act="cancel-sched-modal">取消</button>
      <button type="button" class="btn sm primary" data-act="confirm-sched-modal">确认定时</button>
    </div>
  </div>
</div>

<div id="toast" class="toast"></div>

<script>
(() => {
  const APP_VER = ${JSON.stringify(ver)};
  const LS_TOKEN = "ccp_mobile_bearer_v1";
  const LS_CACHE_Q = "ccp_mobile_cache_queue_v2";
  const LS_CACHE_QUOTA = "ccp_mobile_cache_quota_v2";
  const LS_CACHE_NEWS = "ccp_mobile_cache_news_v2";
  const LS_DRAFTS = "ccp_mobile_drafts_v1";
  const LS_LAST_OK = "ccp_mobile_last_ok_v1";

  // Global error guard: visible banner + best-effort report to desktop log
  function reportClientError(message, stack) {
    try {
      const b = document.getElementById("errBanner");
      if (b) b.classList.add("show");
      fetch("/m/api/client-error", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version: APP_VER,
          message: String(message || "Script error").slice(0, 300),
          stack: String(stack || "").slice(0, 400),
        }),
      }).catch(() => {});
    } catch {}
  }
  window.addEventListener("error", (ev) => {
    reportClientError(ev?.message || "Runtime error", ev?.error?.stack || "");
  });
  window.addEventListener("unhandledrejection", (ev) => {
    const r = ev?.reason;
    reportClientError(r?.message || String(r || "Unhandled rejection"), r?.stack || "");
  });

  const safeParse = (raw, fb) => { try { return raw ? JSON.parse(raw) : fb; } catch { return fb; } };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pad2 = (n) => String(n).padStart(2, "0");
  const fmtHHMM = (iso) => {
    if (!iso) return "--:--";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "--:--";
    return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  };
  const fmtDateTime = (iso) => {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return (d.getMonth() + 1) + "/" + d.getDate() + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  };
  const makeMsgId = () => "mob_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = String(msg || "");
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
  }

  // Single 5-state connection machine: unpaired | connecting | online | offline | revoked
  const st = {
    token: localStorage.getItem(LS_TOKEN) || "",
    conn: "connecting",
    lastOkAt: localStorage.getItem(LS_LAST_OK) || "",
    tab: "queue",
    mode: "enqueue",
    images: [],
    pendingSendPayload: null,
    queueData: safeParse(localStorage.getItem(LS_CACHE_Q), null),
    quotaData: safeParse(localStorage.getItem(LS_CACHE_QUOTA), null),
    newsTab: "hot",
    newsData: safeParse(localStorage.getItem(LS_CACHE_NEWS), {}),
    drafts: safeParse(localStorage.getItem(LS_DRAFTS), []),
    sysExpanded: false,
    schedulePresets: [
      { id: "in_15m", label: "15 分钟后", offset_minutes: 15 },
      { id: "in_1h", label: "1 小时后", offset_minutes: 60 },
      { id: "tonight_22", label: "今晚 22:00", hour: 22, minute: 0 },
      { id: "tomorrow_09", label: "明早 09:00", hour: 9, minute: 0, next_day: true },
    ],
    pairErr: "",
    pairBusy: false,
    sendBusy: false,
  };

  function applyTheme(theme) {
    if (theme === "dark" || theme === "light") {
      document.documentElement.setAttribute("data-theme", theme);
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
  }

  function setConnState(nextConn, pairErr = "") {
    st.conn = nextConn;
    if (pairErr !== undefined) st.pairErr = pairErr;
    renderConnectionState();
  }

  function renderConnectionState() {
    const dot = document.getElementById("statusDot");
    const txt = document.getElementById("statusText");
    const offBanner = document.getElementById("offlineBanner");
    const stateScreen = document.getElementById("stateScreen");
    const mainApp = document.getElementById("mainApp");
    const tabbar = document.getElementById("tabbar");
    if (!dot || !txt || !stateScreen || !mainApp || !tabbar) return;

    dot.className = "dot " + st.conn;
    offBanner.classList.remove("show");

    if (st.conn === "connecting") {
      txt.textContent = "正在连接电脑…";
      mainApp.style.display = "none";
      tabbar.style.display = "none";
      stateScreen.style.display = "block";
      stateScreen.innerHTML =
        '<div class="state-card">' +
        '<img class="state-ico" src="/m/icon-180.png?v=' + encodeURIComponent(APP_VER) + '" alt="ChouChouPaw" />' +
        '<div class="state-title">正在连接电脑…</div>' +
        '<div class="state-desc">请稍候，正在确认与电脑的连接状态。</div>' +
        '</div>';
      return;
    }

    if (st.conn === "unpaired" || st.conn === "revoked") {
      const isRevoked = st.conn === "revoked";
      txt.textContent = isRevoked ? "已停止授权" : "尚未配对电脑";
      mainApp.style.display = "none";
      tabbar.style.display = "none";
      stateScreen.style.display = "block";
      const title = isRevoked ? "已停止授权" : "尚未配对电脑";
      const desc = isRevoked
        ? "这台手机的授权已被电脑停止。如需继续使用，请在电脑上重新配对。"
        : "尚未配对电脑。在电脑上打开 ChouChouPaw 的手机连接，扫码或输入 6 位配对码。";
      stateScreen.innerHTML =
        '<div class="state-card">' +
        '<img class="state-ico" src="/m/icon-180.png?v=' + encodeURIComponent(APP_VER) + '" alt="ChouChouPaw" />' +
        '<div class="state-title">' + esc(title) + '</div>' +
        '<div class="state-desc">' + esc(desc) + '</div>' +
        '<div class="pair-form">' +
        '<input id="pairCodeInput" class="pair-input" type="tel" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="one-time-code" placeholder="6位配对码" />' +
        '<div id="pairErrText" class="pair-err">' + esc(st.pairErr) + '</div>' +
        '<button type="button" class="btn primary" data-act="submit-pair-code" ' + (st.pairBusy ? "disabled" : "") + '>' + (st.pairBusy ? "正在配对…" : "输入配对码连接") + '</button>' +
        '</div>' +
        '</div>';
      return;
    }

    // online or offline -> show main 3-tab app
    stateScreen.style.display = "none";
    mainApp.style.display = "block";
    tabbar.style.display = "grid";

    if (st.conn === "online") {
      txt.textContent = "电脑在线 · 更新于 " + fmtHHMM(st.lastOkAt || new Date().toISOString());
    } else {
      const hhmm = fmtHHMM(st.lastOkAt);
      txt.textContent = "电脑离线 · 上次 " + hhmm;
      offBanner.textContent = "电脑离线，显示的是 " + hhmm + " 的上次数据。电脑开机后会自动恢复，不用重新配对。";
      offBanner.classList.add("show");
    }
  }

  async function apiFetch(urlPath, opts = {}) {
    const headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
    if (st.token) headers["Authorization"] = "Bearer " + st.token;
    const res = await fetch(urlPath, Object.assign({}, opts, { headers }));
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && (data.code === "TOKEN_REVOKED" || data.code === "DEVICE_REVOKED" || data.code === "UNAUTHORIZED")) {
      st.token = "";
      localStorage.removeItem(LS_TOKEN);
      setConnState(data.code === "UNAUTHORIZED" ? "unpaired" : "revoked", "");
      throw Object.assign(new Error(data.error || "授权已失效"), { authError: true });
    }
    if (res.status === 403 && data.code === "MOBILE_DISABLED") {
      setConnState("offline");
      throw new Error(data.error || "电脑已关闭移动连接");
    }
    if (!res.ok) {
      throw new Error(data.error || ("请求失败 (" + res.status + ")"));
    }
    st.lastOkAt = new Date().toISOString();
    localStorage.setItem(LS_LAST_OK, st.lastOkAt);
    if (st.conn !== "online") setConnState("online");
    else renderConnectionState();
    return data;
  }

  async function exchangePair({ pairToken = "", pairCode = "" }) {
    st.pairBusy = true;
    st.pairErr = "";
    renderConnectionState();
    try {
      const res = await fetch("/m/api/pair/exchange", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pair_token: pairToken, pair_code: pairCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok || !data.token) {
        st.pairBusy = false;
        setConnState("unpaired", data.error || "配对失败，请重试");
        return false;
      }
      st.token = data.token;
      localStorage.setItem(LS_TOKEN, st.token);
      st.pairBusy = false;
      st.pairErr = "";
      // Remove ?pair= from URL cleanly
      if (window.location.search.includes("pair=")) {
        window.history.replaceState({}, "", "/m");
      }
      showToast("配对成功");
      await loadAllInitial();
      return true;
    } catch (err) {
      st.pairBusy = false;
      setConnState("unpaired", err?.message || "无法连接电脑，请检查网络后重试");
      return false;
    }
  }

  function renderSchedulePresets() {
    const el = document.getElementById("schedPresets");
    if (!el) return;
    el.innerHTML = st.schedulePresets.map((p) =>
      '<button type="button" class="preset-chip" data-act="pick-preset" data-pid="' + esc(p.id) + '">' + esc(p.label) + '</button>'
    ).join("");
  }

  function applySchedulePreset(pid) {
    const p = st.schedulePresets.find((x) => x.id === pid);
    if (!p) return;
    const d = new Date();
    if (Number.isFinite(Number(p.offset_minutes))) {
      d.setMinutes(d.getMinutes() + Number(p.offset_minutes));
    } else if (Number.isFinite(Number(p.hour))) {
      if (p.next_day) d.setDate(d.getDate() + 1);
      d.setHours(Number(p.hour), Number(p.minute || 0), 0, 0);
      if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    }
    const localVal = d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + "T" + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
    const inp = document.getElementById("schedTimeInput");
    if (inp) inp.value = localVal;
    document.querySelectorAll(".preset-chip").forEach((b) => b.classList.toggle("active", b.dataset.pid === pid));
    showToast("已选定时：" + p.label);
  }

  function renderDrafts() {
    const box = document.getElementById("draftBox");
    if (!box) return;
    if (!st.drafts.length) {
      box.style.display = "none";
      box.innerHTML = "";
      return;
    }
    box.style.display = "block";
    box.innerHTML = '<div class="sec-head"><span class="sec-title">离线草稿箱 (' + st.drafts.length + ')</span></div>' +
      st.drafts.map((d, idx) =>
        '<div class="q-item">' +
        '<div class="row-between"><span class="pill warn">待发送草稿</span><span class="muted">' + esc(fmtDateTime(d.created_at)) + '</span></div>' +
        '<div class="q-content">' + esc(d.content || "(仅图片)") + '</div>' +
        '<div class="q-actions">' +
        '<button type="button" class="btn xs primary" data-act="resend-draft" data-idx="' + idx + '">发送</button>' +
        '<button type="button" class="btn xs danger" data-act="del-draft" data-idx="' + idx + '">删除</button>' +
        '</div></div>'
      ).join("");
  }

  function renderQueue() {
    const listEl = document.getElementById("queueList");
    const sysWrap = document.getElementById("sysQueueWrap");
    const badge = document.getElementById("queueBadge");
    const targetEl = document.getElementById("defaultTargetLabel");
    if (!listEl || !sysWrap) return;

    const data = st.queueData;
    if (data?.default_target?.label && targetEl) {
      targetEl.textContent = "发往：" + data.default_target.label;
    }
    const items = Array.isArray(data?.items) ? data.items : [];
    const sysItems = Array.isArray(data?.system_items) ? data.system_items : [];
    const pendingCount = Number.isFinite(Number(data?.user_pending_count))
      ? Number(data.user_pending_count)
      : items.filter((it) => it.status === "pending" || it.status === "running").length;

    if (badge) {
      badge.textContent = pendingCount > 99 ? "99+" : String(pendingCount);
      badge.classList.toggle("show", pendingCount > 0);
    }

    if (!items.length) {
      listEl.innerHTML = '<div class="empty-box">队列是空的。在上方写一条，发送后会出现在电脑的队列里。</div>';
    } else {
      listEl.innerHTML = items.map((it, idx) => renderQueueCard(it, idx, items.length, false)).join("");
    }

    if (!sysItems.length) {
      sysWrap.innerHTML = "";
    } else {
      const archivedTip = Number(data?.archived_system_count || 0) > 0
        ? " · 已归档 " + data.archived_system_count + " 条"
        : "";
      sysWrap.innerHTML =
        '<button type="button" class="sys-toggle" data-act="toggle-sys-queue">' +
        '<span>系统自动任务（不占队列 · ' + sysItems.length + '）' + esc(archivedTip) + '</span>' +
        '<span>' + (st.sysExpanded ? "▴" : "▾") + '</span>' +
        '</button>' +
        (st.sysExpanded ? '<div style="margin-top:8px;">' + sysItems.map((it, idx) => renderQueueCard(it, idx, sysItems.length, true)).join("") + '</div>' : '');
    }
  }

  function renderQueueCard(it, idx, total, isSys) {
    const statusMap = {
      pending: { text: "等待中", cls: "accent" },
      running: { text: "执行中", cls: "ok" },
      done: { text: "已完成", cls: "ok" },
      failed: { text: "失败", cls: "danger" },
      cancelled: { text: "已取消", cls: "" },
    };
    const meta = statusMap[it.status] || { text: it.status || "等待中", cls: "" };
    const pillText = it.pause_text ? it.pause_text : meta.text;
    const pillCls = it.pause_text ? "warn" : meta.cls;
    const timeStr = it.scheduled_at
      ? "定时 " + fmtDateTime(it.scheduled_at)
      : fmtDateTime(it.created_at || it.updated_at);
    const canAct = !isSys && (it.status === "pending" || it.status === "failed");

    let actions = "";
    if (canAct) {
      const pauseAct = it.is_paused ? "q-resume" : "q-pause";
      const pauseLbl = it.is_paused ? "▶ 继续" : "⏸ 暂停";
      actions = '<div class="q-actions">' +
        '<button type="button" class="btn xs" data-act="' + pauseAct + '" data-id="' + esc(it.id) + '">' + pauseLbl + '</button>' +
        (idx > 0 ? '<button type="button" class="btn xs" data-act="q-up" data-id="' + esc(it.id) + '">↑</button>' : '') +
        (idx < total - 1 ? '<button type="button" class="btn xs" data-act="q-down" data-id="' + esc(it.id) + '">↓</button>' : '') +
        '<button type="button" class="btn xs danger" data-act="q-cancel" data-id="' + esc(it.id) + '">✕ 取消</button>' +
        '</div>';
    }

    return '<div class="q-item">' +
      '<div class="row-between">' +
      '<span class="pill ' + pillCls + '">' + esc(pillText) + '</span>' +
      '<span class="muted">' + esc(timeStr) + '</span>' +
      '</div>' +
      '<div class="q-content">' + esc(it.content || "(无文字内容)") + '</div>' +
      (it.image_count > 0 ? '<div class="muted">📎 附带 ' + it.image_count + ' 张图片</div>' : '') +
      (it.failure_reason ? '<div class="muted" style="color:var(--danger);margin-top:4px;">' + esc(it.failure_reason) + '</div>' : '') +
      actions +
      '</div>';
  }

  function renderQuota() {
    const el = document.getElementById("quotaList");
    if (!el) return;
    const groups = Array.isArray(st.quotaData?.groups) ? st.quotaData.groups : [];
    if (!groups.length) {
      const hhmm = fmtHHMM(st.quotaData?.updated_at || st.lastOkAt);
      el.innerHTML = '<div class="empty-box">暂无数据 · 上次同步 ' + esc(hhmm) + '，在电脑额度页刷新后这里会自动更新。</div>';
      return;
    }
    el.innerHTML = groups.map((g) => {
      const cardsHtml = (g.cards || []).map((c) => {
        const showPlan = c.plan && c.plan !== c.billing_label;
        let bodyHtml = "";
        if (c.is_balance) {
          bodyHtml = '<div class="bal-big">' + esc(c.remaining_text) + '</div>';
        } else if (Array.isArray(c.windows) && c.windows.length > 0) {
          bodyHtml = c.windows.map((w) => {
            const pct = w.remaining_percent !== null && w.remaining_percent !== undefined ? Number(w.remaining_percent) : null;
            const fillCls = pct !== null ? (pct <= 20 ? "low" : (pct >= 60 ? "ok" : "")) : "";
            const valText = w.remaining_text || (pct !== null ? ("剩余 " + pct + "%") : "暂无数据");
            return '<div class="pool-row">' +
              '<div class="pool-head"><span class="pool-name">' + esc(w.label) + '</span><span class="pool-val">' + esc(valText) + '</span></div>' +
              (pct !== null ? '<div class="bar-track"><div class="bar-fill ' + fillCls + '" style="width:' + Math.max(0, Math.min(100, pct)) + '%"></div></div>' : '') +
              (w.reset_label ? '<div class="pool-reset">' + esc(w.reset_label) + '</div>' : '') +
              '</div>';
          }).join("");
        } else if (c.remaining_percent !== null && c.remaining_percent !== undefined) {
          const pct = Number(c.remaining_percent);
          const fillCls = pct <= 20 ? "low" : (pct >= 60 ? "ok" : "");
          bodyHtml = '<div class="pool-row">' +
            '<div class="pool-head"><span class="pool-name">额度</span><span class="pool-val">' + esc(c.remaining_text) + '</span></div>' +
            '<div class="bar-track"><div class="bar-fill ' + fillCls + '" style="width:' + Math.max(0, Math.min(100, pct)) + '%"></div></div>' +
            (c.reset_label ? '<div class="pool-reset">' + esc(c.reset_label) + '</div>' : '') +
            '</div>';
        } else {
          const hhmm = fmtHHMM(c.synced_at || st.quotaData?.updated_at);
          bodyHtml = '<div class="muted" style="margin-top:6px;">暂无数据 · 上次同步 ' + esc(hhmm) + '，在电脑额度页刷新后这里会自动更新。</div>';
        }

        return '<div class="quota-card">' +
          '<div class="quota-top">' +
          '<div>' +
          '<div class="quota-acct">' + esc(c.provider_name) + ' · ' + esc(c.account_label) + '</div>' +
          (showPlan ? '<div class="quota-plan">' + esc(c.plan) + '</div>' : '') +
          '</div>' +
          '<span class="pill">' + esc(c.billing_label || "套餐订阅") + '</span>' +
          '</div>' +
          bodyHtml +
          '<div class="muted" style="margin-top:8px;">更新于 ' + esc(fmtHHMM(c.synced_at || st.quotaData?.updated_at)) + '</div>' +
          '</div>';
      }).join("");
      return '<div class="q-group-title">' + esc(g.provider_name) + '</div>' + cardsHtml;
    }).join("");
  }

  function renderNews() {
    const el = document.getElementById("newsList");
    const badge = document.getElementById("newsBadge");
    if (!el) return;
    const cur = st.newsData[st.newsTab] || {};
    const totalUnread = Number(cur.total_unread || 0);
    if (badge) {
      badge.textContent = totalUnread > 99 ? "99+" : String(totalUnread);
      badge.classList.toggle("show", totalUnread > 0);
    }
    const counts = cur.tab_counts || {};
    const labels = { hot: "热点", freebies: "羊毛精选", official: "官方动态", github: "GitHub", forum: "论坛" };
    document.querySelectorAll(".news-tab").forEach((b) => {
      const k = b.dataset.ntab;
      const u = Number(counts[k]?.unread || counts[k] || 0);
      b.classList.toggle("active", k === st.newsTab);
      b.textContent = u > 0 ? (labels[k] + " (" + u + ")") : labels[k];
    });
    const items = Array.isArray(cur.items) ? cur.items : [];
    if (!items.length) {
      el.innerHTML = '<div class="empty-box">这一类暂时没有新条目。</div>';
      return;
    }
    el.innerHTML = items.map((it) =>
      '<a class="news-card ' + (it.user_state === "read" ? "read" : "") + '" href="' + esc(it.url || "#") + '" target="_blank" rel="noopener noreferrer" data-act="open-news" data-nid="' + esc(it.id) + '">' +
      '<div class="news-title">' + esc(it.title_zh || it.title) + '</div>' +
      (it.summary_zh ? '<div class="news-sum">' + esc(it.summary_zh) + '</div>' : '') +
      '<div class="news-meta"><span>' + esc(it.source_name || "") + '</span><span>' + esc(fmtDateTime(it.published_at || it.fetched_at)) + '</span></div>' +
      '</a>'
    ).join("");
  }

  function renderImages() {
    const row = document.getElementById("imgPreviewRow");
    if (!row) return;
    row.innerHTML = st.images.map((im, idx) =>
      '<div class="img-chip"><img src="' + esc(im.preview) + '" alt="" /><button type="button" data-act="rm-img" data-idx="' + idx + '">×</button></div>'
    ).join("");
  }

  async function compressImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("读取图片失败"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("解析图片失败"));
        img.onload = () => {
          const maxDim = 1600;
          let w = img.width, h = img.height;
          if (w > maxDim || h > maxDim) {
            const ratio = Math.min(maxDim / w, maxDim / h);
            w = Math.round(w * ratio);
            h = Math.round(h * ratio);
          }
          const canvas = document.createElement("canvas");
          canvas.width = w; canvas.height = h;
          canvas.getContext("2d").drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
          resolve({ name: file.name || "photo.jpg", base64: dataUrl, preview: dataUrl });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function fetchStatus() {
    const data = await apiFetch("/m/api/status");
    if (data.theme) applyTheme(data.theme);
    if (Array.isArray(data.schedule_presets) && data.schedule_presets.length) {
      st.schedulePresets = data.schedule_presets;
      renderSchedulePresets();
    }
    if (data.app_version) {
      const vp = document.getElementById("verPill");
      if (vp) vp.textContent = "v" + data.app_version;
    }
    return data;
  }

  async function fetchQueue(silent = false) {
    try {
      const data = await apiFetch("/m/api/queue");
      st.queueData = data;
      localStorage.setItem(LS_CACHE_Q, JSON.stringify(data));
      if (Array.isArray(data.schedule_presets) && data.schedule_presets.length) {
        st.schedulePresets = data.schedule_presets;
        renderSchedulePresets();
      }
      renderQueue();
      if (!silent) showToast("队列已刷新");
    } catch (err) {
      if (!err?.authError) {
        setConnState("offline");
        if (!silent) showToast(err?.message || "刷新失败");
      }
    }
  }

  async function fetchQuota(refresh = false, silent = false) {
    try {
      const data = await apiFetch("/m/api/quota" + (refresh ? "?refresh=1" : ""));
      st.quotaData = data;
      localStorage.setItem(LS_CACHE_QUOTA, JSON.stringify(data));
      renderQuota();
      if (!silent) showToast("额度已刷新");
    } catch (err) {
      if (!err?.authError) {
        setConnState("offline");
        if (!silent) showToast(err?.message || "刷新失败");
      }
    }
  }

  async function fetchNews(tab = st.newsTab, force = false, silent = false) {
    try {
      const data = await apiFetch("/m/api/news?tab=" + encodeURIComponent(tab) + (force ? "&force=1" : ""));
      st.newsData[tab] = data;
      localStorage.setItem(LS_CACHE_NEWS, JSON.stringify(st.newsData));
      renderNews();
      if (!silent) showToast("热点已刷新");
    } catch (err) {
      if (!err?.authError) {
        setConnState("offline");
        if (!silent) showToast(err?.message || "刷新失败");
      }
    }
  }

  async function doSendPayload(payload) {
    if (st.sendBusy) return;
    st.sendBusy = true;
    const btn = document.getElementById("sendBtn");
    if (btn) { btn.disabled = true; btn.textContent = "发送中…"; }
    try {
      await apiFetch("/m/api/queue", { method: "POST", body: JSON.stringify(payload) });
      const ta = document.getElementById("msgInput");
      if (ta) ta.value = "";
      st.images = [];
      renderImages();
      showToast(payload.mode === "schedule" ? "已加入定时任务" : "已发送到电脑队列");
      await fetchQueue(true);
    } catch (err) {
      if (!err?.authError) {
        st.drafts.unshift(Object.assign({}, payload, { created_at: new Date().toISOString() }));
        st.drafts = st.drafts.slice(0, 10);
        localStorage.setItem(LS_DRAFTS, JSON.stringify(st.drafts));
        renderDrafts();
        showToast("电脑暂未连上，已存到离线草稿箱");
      }
    } finally {
      st.sendBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = "发送"; }
    }
  }

  function handleSendClick() {
    const ta = document.getElementById("msgInput");
    const content = (ta?.value || "").trim();
    if (!content && !st.images.length) {
      showToast("请先输入内容或选择图片");
      return;
    }
    const payload = {
      content,
      mode: st.mode,
      client_msg_id: makeMsgId(),
      images: st.images.map((im) => ({ name: im.name, base64: im.base64 })),
    };
    if (st.mode === "schedule") {
      const inp = document.getElementById("schedTimeInput");
      const val = inp?.value || "";
      if (!val) {
        showToast("请先选择定时时间或预设");
        return;
      }
      const d = new Date(val);
      if (Number.isNaN(d.getTime()) || d.getTime() <= Date.now()) {
        showToast("定时时间必须晚于当前时间");
        return;
      }
      payload.scheduled_at = d.toISOString();
      st.pendingSendPayload = payload;
      const desc = document.getElementById("schedModalDesc");
      if (desc) {
        desc.textContent = "将在 " + fmtDateTime(payload.scheduled_at) + " 触发单次定时发送（电脑需保持在线；超时 2 小时自动过期）。";
      }
      document.getElementById("schedModal")?.classList.add("show");
      return;
    }
    doSendPayload(payload);
  }

  async function runQueueItemAction(id, action) {
    showToast("处理中…");
    try {
      await apiFetch("/m/api/queue/" + encodeURIComponent(id) + "/action", {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      await fetchQueue(true);
      const map = { pause: "已暂停", resume: "已恢复", cancel: "已取消", move_up: "已上移", move_down: "已下移" };
      showToast(map[action] || "操作成功");
    } catch (err) {
      if (!err?.authError) showToast(err?.message || "操作失败");
    }
  }

  function switchTab(nextTab) {
    st.tab = nextTab;
    document.querySelectorAll(".tab-item").forEach((b) => b.classList.toggle("active", b.dataset.tab === nextTab));
    document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("active", p.id === "panel-" + nextTab));
    if (nextTab === "queue") fetchQueue(true);
    else if (nextTab === "quota") fetchQuota(false, true);
    else if (nextTab === "news") fetchNews(st.newsTab, false, true);
  }

  // Document-level event delegation for ALL buttons (immune to re-render detachment)
  document.addEventListener("click", (ev) => {
    const target = ev.target?.closest?.("[data-act]");
    if (!target) return;
    const act = target.dataset.act;
    try {
      if (act === "reload-page") {
        window.location.reload();
      } else if (act === "submit-pair-code") {
        const inp = document.getElementById("pairCodeInput");
        const code = String(inp?.value || "").replace(/\D+/g, "");
        if (code.length !== 6) {
          const errEl = document.getElementById("pairErrText");
          if (errEl) errEl.textContent = "请输入电脑上显示的 6 位数字配对码";
          return;
        }
        exchangePair({ pairCode: code });
      } else if (act === "switch-tab") {
        switchTab(target.dataset.tab || "queue");
      } else if (act === "set-mode") {
        st.mode = target.dataset.mode || "enqueue";
        document.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.mode === st.mode));
        document.getElementById("schedBox")?.classList.toggle("show", st.mode === "schedule");
      } else if (act === "pick-preset") {
        applySchedulePreset(target.dataset.pid);
      } else if (act === "send-msg") {
        handleSendClick();
      } else if (act === "cancel-sched-modal") {
        st.pendingSendPayload = null;
        document.getElementById("schedModal")?.classList.remove("show");
      } else if (act === "confirm-sched-modal") {
        document.getElementById("schedModal")?.classList.remove("show");
        if (st.pendingSendPayload) {
          const p = st.pendingSendPayload;
          st.pendingSendPayload = null;
          doSendPayload(p);
        }
      } else if (act === "rm-img") {
        const idx = Number(target.dataset.idx);
        st.images.splice(idx, 1);
        renderImages();
      } else if (act === "resend-draft") {
        const idx = Number(target.dataset.idx);
        const item = st.drafts.splice(idx, 1)[0];
        localStorage.setItem(LS_DRAFTS, JSON.stringify(st.drafts));
        renderDrafts();
        if (item) doSendPayload(item);
      } else if (act === "del-draft") {
        const idx = Number(target.dataset.idx);
        st.drafts.splice(idx, 1);
        localStorage.setItem(LS_DRAFTS, JSON.stringify(st.drafts));
        renderDrafts();
        showToast("已删除草稿");
      } else if (act === "refresh-queue") {
        showToast("正在刷新队列…");
        fetchQueue(false);
      } else if (act === "toggle-sys-queue") {
        st.sysExpanded = !st.sysExpanded;
        renderQueue();
      } else if (act === "q-pause") {
        runQueueItemAction(target.dataset.id, "pause");
      } else if (act === "q-resume") {
        runQueueItemAction(target.dataset.id, "resume");
      } else if (act === "q-cancel") {
        runQueueItemAction(target.dataset.id, "cancel");
      } else if (act === "q-up") {
        runQueueItemAction(target.dataset.id, "move_up");
      } else if (act === "q-down") {
        runQueueItemAction(target.dataset.id, "move_down");
      } else if (act === "refresh-quota") {
        showToast("正在刷新额度…");
        fetchQuota(true, false);
      } else if (act === "refresh-news") {
        showToast("正在刷新热点…");
        fetchNews(st.newsTab, true, false);
      } else if (act === "news-tab") {
        const nextNtab = target.dataset.ntab || "hot";
        st.newsTab = nextNtab;
        renderNews();
        fetchNews(nextNtab, false, true);
      } else if (act === "open-news") {
        const nid = target.dataset.nid;
        if (nid) {
          target.classList.add("read");
          apiFetch("/m/api/news/" + encodeURIComponent(nid) + "/read", { method: "POST", body: "{}" })
            .then((res) => {
              if (st.newsData[st.newsTab]) {
                st.newsData[st.newsTab].total_unread = res.total_unread;
                st.newsData[st.newsTab].tab_counts = res.tab_counts;
                const found = (st.newsData[st.newsTab].items || []).find((x) => String(x.id) === String(nid));
                if (found) found.user_state = "read";
                renderNews();
              }
            })
            .catch(() => {});
        }
      }
    } catch (err) {
      reportClientError(err?.message || "Click handler error", err?.stack || "");
    }
  });

  // File input change delegation
  document.addEventListener("change", async (ev) => {
    if (ev.target?.id !== "imgFileInput") return;
    const files = Array.from(ev.target.files || []).slice(0, 10 - st.images.length);
    for (const f of files) {
      try {
        const compressed = await compressImage(f);
        st.images.push(compressed);
      } catch (err) {
        showToast(err?.message || "图片处理失败");
      }
    }
    ev.target.value = "";
    renderImages();
  });

  async function loadAllInitial() {
    renderSchedulePresets();
    renderDrafts();
    renderQueue();
    renderQuota();
    renderNews();
    try {
      await fetchStatus();
      await Promise.allSettled([
        fetchQueue(true),
        fetchQuota(false, true),
        fetchNews(st.newsTab, false, true),
      ]);
    } catch (err) {
      if (!err?.authError) {
        setConnState("offline");
      }
    }
  }

  // Segmented boot so one failure never kills click delegation
  try {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/m/sw.js", { scope: "/m" }).catch(() => {});
    }
  } catch {}

  (async function boot() {
    try {
      const qs = new URLSearchParams(window.location.search);
      const urlPair = qs.get("pair") || "";
      if (urlPair) {
        setConnState("connecting");
        await exchangePair({ pairToken: urlPair });
        return;
      }
      if (!st.token) {
        setConnState("unpaired");
        return;
      }
      setConnState("connecting");
      await loadAllInitial();
      // Periodic 30s background sync when online/offline
      setInterval(() => {
        if (st.token && (st.conn === "online" || st.conn === "offline")) {
          if (st.tab === "queue") fetchQueue(true);
          else if (st.tab === "quota") fetchQuota(false, true);
          else if (st.tab === "news") fetchNews(st.newsTab, false, true);
        }
      }, 30000);
    } catch (err) {
      reportClientError(err?.message || "Boot failed", err?.stack || "");
    }
  })();
})();
</script>
</body>
</html>`;
}
