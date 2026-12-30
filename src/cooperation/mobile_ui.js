// Mobile Remote PWA UI (/m, /m/manifest.webmanifest, /m/sw.js, /m/icon.svg).
// Scope (locked 2026-12-30 & 2026-12-31):
//   - 3 bottom tabs ONLY: 队列 (Queue), 额度 (Quota, read-only), 热点 (News, read-only + read sync)
//   - Top status bar: online/offline dot + update time; when offline explicitly shows
//     "电脑不在线，以下是 HH:MM 的数据"
//   - Queue: write message (voice keyboard friendly) + multi-image compress/upload/retry,
//     always dispatches to desktop default target (read-only indicator), immediate / enqueue /
//     one-shot schedule (with risk confirmation modal), idempotent client_msg_id,
//     offline draft box (user confirms before sending), unified icons (⏸ ▶ ✕ ↑ ↓),
//     tap row to view result summary or plain-language failure reason
//   - Quota: grouped by provider, subscription vs API separated, unofficial badge,
//     low-quota color alert, pull-to-refresh holistic refresh, no per-item buttons, no secrets
//   - News: hot / official / freebies tabs with unread counts, tap to read summary & open link,
//     read state syncs back to computer
//   - First-time user polish: pairing guide, A2HS (Add to Home Screen) banner, clear empty/error states

export function renderMobileIconSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1D2B2A"/>
      <stop offset="100%" stop-color="#0F1716"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#bg)"/>
  <circle cx="256" cy="256" r="144" fill="none" stroke="#DCE7E2" stroke-width="14" stroke-opacity="0.22"/>
  <path d="M168 184h176M168 256h128M168 328h156" stroke="#F4F6F4" stroke-width="26" stroke-linecap="round"/>
  <circle cx="348" cy="256" r="22" fill="#D9534F"/>
</svg>`;
}

export function renderMobileManifest() {
  return JSON.stringify({
    name: "ChouChouPaw 遥控器",
    short_name: "ChouChouPaw",
    description: "电脑协作面板的手机遥控器：队列分发、额度查看、热点阅读",
    start_url: "/m",
    scope: "/m",
    display: "standalone",
    orientation: "portrait",
    background_color: "#F7F6F2",
    theme_color: "#F7F6F2",
    icons: [
      {
        src: "/m/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any maskable",
      },
    ],
  }, null, 2);
}

export function renderMobileSw() {
  return `const CACHE_NAME = "chouchoupaw-mobile-v1";
const SHELL_ASSETS = ["/m", "/m/manifest.webmanifest", "/m/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => {})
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
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET") return;
  if (url.pathname.startsWith("/m/api/")) return;
  if (url.pathname === "/m" || url.pathname === "/m/" || SHELL_ASSETS.includes(url.pathname)) {
    event.respondWith(
      fetch(req)
        .then((resp) => {
          if (resp && resp.ok) {
            const clone = resp.clone();
            caches.open(CACHE_NAME).then((c) => c.put("/m", clone)).catch(() => {});
          }
          return resp;
        })
        .catch(() => caches.match("/m"))
    );
  }
});
`;
}

export function renderMobileHtml() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-status-bar-style" content="default" />
<meta name="apple-mobile-web-app-title" content="ChouChouPaw" />
<meta name="theme-color" content="#F7F6F2" />
<title>ChouChouPaw 遥控器</title>
<link rel="manifest" href="/m/manifest.webmanifest" />
<link rel="icon" type="image/svg+xml" href="/m/icon.svg" />
<link rel="apple-touch-icon" href="/m/icon.svg" />
<style>
  :root {
    --bg: #F7F6F2;
    --surface: #FFFFFF;
    --surface-2: #F0EFEA;
    --border: rgba(24, 24, 24, 0.09);
    --border-strong: rgba(24, 24, 24, 0.16);
    --text: #1B1C1B;
    --muted: #6C6D6A;
    --subtle: #949692;
    --accent: #2D5A52;
    --accent-soft: rgba(45, 90, 82, 0.10);
    --ok: #2E7D5B;
    --warn: #C27803;
    --warn-bg: rgba(194, 120, 3, 0.10);
    --danger: #C83E3B;
    --danger-bg: rgba(200, 62, 59, 0.10);
    --radius: 14px;
    --radius-sm: 10px;
    --safe-top: env(safe-area-inset-top, 0px);
    --safe-bottom: env(safe-area-inset-bottom, 0px);
    --font: -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0D0E0D;
      --surface: #171817;
      --surface-2: #222422;
      --border: rgba(255, 255, 255, 0.09);
      --border-strong: rgba(255, 255, 255, 0.18);
      --text: #F2F2EE;
      --muted: #A1A39E;
      --subtle: #70736E;
      --accent: #6BB5A6;
      --accent-soft: rgba(107, 181, 166, 0.15);
      --ok: #5EC295;
      --warn: #F0B44C;
      --warn-bg: rgba(240, 180, 76, 0.14);
      --danger: #EC6F6A;
      --danger-bg: rgba(236, 111, 106, 0.15);
    }
  }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html, body {
    margin: 0; padding: 0; height: 100%;
    background: var(--bg); color: var(--text);
    font-family: var(--font); font-size: 15px; line-height: 1.5;
    overscroll-behavior-y: contain;
  }
  .app {
    display: flex; flex-direction: column; min-height: 100dvh;
    padding-top: var(--safe-top);
  }
  /* Top Status Bar */
  .status-bar {
    position: sticky; top: 0; z-index: 30;
    background: color-mix(in srgb, var(--bg) 90%, transparent);
    backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
    border-bottom: 1px solid var(--border);
    padding: 10px 16px;
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
  }
  .status-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .dot { width: 9px; height: 9px; border-radius: 50%; flex-shrink: 0; background: var(--subtle); }
  .dot.online { background: var(--ok); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 22%, transparent); }
  .dot.offline { background: var(--warn); }
  .dot.disabled { background: var(--danger); }
  .status-text { font-size: 13px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .status-time { font-size: 12px; color: var(--muted); flex-shrink: 0; }
  .offline-banner {
    background: var(--warn-bg); color: var(--warn);
    padding: 8px 16px; font-size: 13px; font-weight: 500;
    border-bottom: 1px solid color-mix(in srgb, var(--warn) 25%, transparent);
    display: none;
  }
  .offline-banner.danger { background: var(--danger-bg); color: var(--danger); border-color: color-mix(in srgb, var(--danger) 25%, transparent); }
  .offline-banner.show { display: block; }

  /* A2HS guide banner */
  .a2hs-banner {
    margin: 10px 14px 0; padding: 12px 14px;
    background: var(--surface); border: 1px solid var(--border);
    border-radius: var(--radius); display: none; gap: 10px; align-items: flex-start;
  }
  .a2hs-banner.show { display: flex; }
  .a2hs-body { flex: 1; font-size: 13px; color: var(--muted); }
  .a2hs-body strong { display: block; color: var(--text); font-size: 14px; margin-bottom: 2px; }
  .a2hs-close { background: none; border: none; color: var(--muted); font-size: 18px; padding: 2px 6px; cursor: pointer; }

  /* Main scrollable view */
  .main {
    flex: 1; overflow-y: auto; -webkit-overflow-scrolling: touch;
    padding: 12px 14px calc(86px + var(--safe-bottom));
  }
  .view { display: none; }
  .view.active { display: block; }

  /* Pull to refresh indicator */
  .ptr-hint {
    text-align: center; font-size: 12px; color: var(--muted);
    height: 0; overflow: hidden; transition: height 0.18s ease;
    display: flex; align-items: center; justify-content: center;
  }
  .ptr-hint.show { height: 34px; }

  /* Cards */
  .card {
    background: var(--surface); border: 1px solid var(--border);
    border-radius: var(--radius); padding: 14px; margin-bottom: 12px;
  }
  .card.low-alert {
    border-color: color-mix(in srgb, var(--danger) 48%, transparent);
    background: color-mix(in srgb, var(--danger-bg) 55%, var(--surface));
  }
  .card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
  .card-title { font-size: 15px; font-weight: 600; }
  .badge {
    display: inline-flex; align-items: center; padding: 2px 7px; border-radius: 999px;
    font-size: 11px; font-weight: 500; background: var(--surface-2); color: var(--muted);
  }
  .badge.accent { background: var(--accent-soft); color: var(--accent); }
  .badge.warn { background: var(--warn-bg); color: var(--warn); }
  .badge.danger { background: var(--danger-bg); color: var(--danger); }
  .badge.ok { background: color-mix(in srgb, var(--ok) 14%, transparent); color: var(--ok); }

  /* Composer */
  .target-pill {
    display: inline-flex; align-items: center; gap: 6px;
    font-size: 12px; color: var(--muted); background: var(--surface-2);
    padding: 5px 10px; border-radius: 999px; margin-bottom: 10px;
  }
  .composer-box {
    width: 100%; min-height: 92px; max-height: 220px; resize: none;
    border: 1px solid var(--border-strong); border-radius: var(--radius-sm);
    background: var(--bg); color: var(--text); font-family: inherit; font-size: 15px;
    padding: 10px 12px; outline: none;
  }
  .composer-box:focus { border-color: var(--accent); }
  .img-strip { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
  .img-thumb {
    position: relative; width: 64px; height: 64px; border-radius: 8px;
    overflow: hidden; border: 1px solid var(--border); background: var(--surface-2);
  }
  .img-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .img-del {
    position: absolute; top: 2px; right: 2px; width: 20px; height: 20px;
    border-radius: 50%; border: none; background: rgba(0,0,0,0.68); color: #fff;
    font-size: 12px; line-height: 20px; text-align: center; cursor: pointer; padding: 0;
  }
  .composer-toolbar {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    margin-top: 10px; flex-wrap: wrap;
  }
  .mode-seg {
    display: inline-flex; background: var(--surface-2); border-radius: 10px; padding: 2px;
  }
  .mode-btn {
    border: none; background: transparent; color: var(--muted); font-size: 12px;
    padding: 6px 10px; border-radius: 8px; cursor: pointer; font-weight: 500;
  }
  .mode-btn.active { background: var(--surface); color: var(--text); box-shadow: 0 1px 3px rgba(0,0,0,0.08); }
  .schedule-row {
    display: none; align-items: center; gap: 8px; margin-top: 10px;
    padding: 8px 10px; background: var(--surface-2); border-radius: var(--radius-sm);
    font-size: 13px;
  }
  .schedule-row.show { display: flex; }
  .schedule-row input {
    flex: 1; border: 1px solid var(--border-strong); border-radius: 8px;
    background: var(--surface); color: var(--text); padding: 6px 8px; font-size: 14px;
  }
  .btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    border: 1px solid var(--border-strong); background: var(--surface); color: var(--text);
    border-radius: 10px; padding: 9px 14px; font-size: 14px; font-weight: 500;
    cursor: pointer; min-height: 40px;
  }
  .btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
  .btn.sm { padding: 6px 10px; font-size: 13px; min-height: 34px; }
  .btn:disabled { opacity: 0.5; cursor: not-allowed; }
  .icon-btn {
    width: 34px; height: 34px; padding: 0; border-radius: 8px;
    border: 1px solid var(--border); background: var(--surface-2); color: var(--text);
    font-size: 14px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
  }
  .icon-btn.danger { color: var(--danger); }

  /* Drafts box */
  .draft-card {
    background: var(--warn-bg); border: 1px solid color-mix(in srgb, var(--warn) 35%, transparent);
    border-radius: var(--radius); padding: 12px 14px; margin-bottom: 12px; display: none;
  }
  .draft-card.show { display: block; }
  .draft-item {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 8px 0; border-top: 1px solid color-mix(in srgb, var(--warn) 22%, transparent);
  }
  .draft-item:first-of-type { border-top: none; }
  .draft-text { flex: 1; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  /* Queue List */
  .section-head {
    display: flex; align-items: center; justify-content: space-between;
    margin: 14px 2px 8px; font-size: 13px; font-weight: 600; color: var(--muted);
  }
  .q-row {
    background: var(--surface); border: 1px solid var(--border);
    border-radius: var(--radius); padding: 12px 14px; margin-bottom: 10px;
  }
  .q-row-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
  .q-content {
    flex: 1; font-size: 14px; color: var(--text); word-break: break-word;
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  }
  .q-meta {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    margin-top: 8px; flex-wrap: wrap;
  }
  .q-meta-left { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); flex-wrap: wrap; }
  .q-actions { display: flex; align-items: center; gap: 6px; }
  .q-result-preview {
    margin-top: 8px; padding: 8px 10px; border-radius: 8px;
    background: var(--surface-2); font-size: 12px; color: var(--muted);
  }
  .q-result-preview.fail { background: var(--danger-bg); color: var(--danger); }

  /* Quota Cards */
  .quota-group-title { font-size: 13px; font-weight: 600; color: var(--muted); margin: 14px 2px 8px; }
  .quota-bar-track { height: 7px; border-radius: 999px; background: var(--surface-2); overflow: hidden; margin: 8px 0; }
  .quota-bar-fill { height: 100%; border-radius: 999px; background: var(--accent); transition: width 0.3s ease; }
  .quota-bar-fill.low { background: var(--danger); }
  .quota-bar-fill.warn { background: var(--warn); }
  .quota-sub { display: flex; justify-content: space-between; font-size: 12px; color: var(--muted); gap: 8px; flex-wrap: wrap; }

  /* News Tabs & Cards */
  .subtabs { display: flex; gap: 8px; margin-bottom: 12px; overflow-x: auto; padding-bottom: 2px; }
  .subtab {
    flex-shrink: 0; border: 1px solid var(--border); background: var(--surface); color: var(--muted);
    padding: 7px 12px; border-radius: 999px; font-size: 13px; font-weight: 500; cursor: pointer;
    display: inline-flex; align-items: center; gap: 6px;
  }
  .subtab.active { background: var(--accent); border-color: var(--accent); color: #fff; }
  .subtab .cnt { font-size: 11px; opacity: 0.85; }
  .news-card {
    background: var(--surface); border: 1px solid var(--border);
    border-radius: var(--radius); padding: 13px 14px; margin-bottom: 10px; cursor: pointer;
  }
  .news-card.read { opacity: 0.68; }
  .news-title { font-size: 15px; font-weight: 600; margin-bottom: 5px; line-height: 1.4; }
  .news-summary { font-size: 13px; color: var(--muted); line-height: 1.5; }
  .news-foot { display: flex; align-items: center; justify-content: space-between; margin-top: 8px; font-size: 12px; color: var(--subtle); }

  /* Bottom Navigation (strictly 3 tabs) */
  .tabbar {
    position: fixed; left: 0; right: 0; bottom: 0; z-index: 40;
    background: color-mix(in srgb, var(--surface) 92%, transparent);
    backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px);
    border-top: 1px solid var(--border);
    display: grid; grid-template-columns: repeat(3, 1fr);
    padding-bottom: var(--safe-bottom);
  }
  .tab-item {
    border: none; background: transparent; color: var(--muted);
    padding: 8px 4px 10px; display: flex; flex-direction: column; align-items: center; gap: 3px;
    font-size: 11px; font-weight: 500; cursor: pointer; position: relative;
  }
  .tab-item.active { color: var(--accent); }
  .tab-item svg { width: 22px; height: 22px; }
  .tab-badge {
    position: absolute; top: 5px; right: calc(50% - 22px);
    min-width: 16px; height: 16px; padding: 0 4px; border-radius: 999px;
    background: var(--danger); color: #fff; font-size: 10px; line-height: 16px;
    text-align: center; display: none;
  }
  .tab-badge.show { display: inline-block; }

  /* Modals & Pairing screen */
  .modal-mask {
    position: fixed; inset: 0; z-index: 60; background: rgba(0, 0, 0, 0.48);
    display: none; align-items: flex-end; justify-content: center;
  }
  .modal-mask.show { display: flex; }
  .modal-sheet {
    width: 100%; max-width: 520px; max-height: 82dvh; overflow-y: auto;
    background: var(--surface); border-radius: 18px 18px 0 0;
    padding: 18px 18px calc(20px + var(--safe-bottom));
  }
  .modal-title { font-size: 16px; font-weight: 600; margin-bottom: 10px; }
  .empty-state {
    text-align: center; padding: 36px 18px; color: var(--muted); font-size: 14px;
  }
  .empty-state strong { display: block; color: var(--text); font-size: 15px; margin-bottom: 6px; }
  .toast {
    position: fixed; left: 50%; bottom: calc(76px + var(--safe-bottom)); transform: translateX(-50%);
    background: rgba(20, 20, 20, 0.9); color: #fff; padding: 9px 16px; border-radius: 999px;
    font-size: 13px; z-index: 80; opacity: 0; pointer-events: none; transition: opacity 0.2s;
    max-width: 88vw; text-align: center;
  }
  .toast.show { opacity: 1; }
  .pair-screen {
    padding: 40px 20px; text-align: center; max-width: 420px; margin: 0 auto;
  }
  .pair-screen h1 { font-size: 20px; margin: 12px 0 8px; }
  .pair-screen p { font-size: 14px; color: var(--muted); margin: 0 0 16px; }
</style>
</head>
<body>
<div class="app">
  <header class="status-bar">
    <div class="status-left">
      <span id="statusDot" class="dot"></span>
      <span id="statusText" class="status-text">正在连接电脑…</span>
    </div>
    <span id="statusTime" class="status-time"></span>
  </header>
  <div id="offlineBanner" class="offline-banner"></div>

  <div id="a2hsBanner" class="a2hs-banner">
    <div class="a2hs-body">
      <strong>添加到主屏幕，像 App 一样使用</strong>
      <span id="a2hsText">点击浏览器底部「共享」图标，选择「添加到主屏幕」即可一键直达。</span>
    </div>
    <button id="btnA2hsClose" class="a2hs-close" type="button" aria-label="关闭提示">×</button>
  </div>

  <main id="mainScroll" class="main">
    <div id="ptrHint" class="ptr-hint">下拉刷新数据</div>

    <!-- Unpaired / Pairing screen -->
    <section id="pairView" class="pair-screen" style="display:none;">
      <img src="/m/icon.svg" alt="ChouChouPaw" width="64" height="64" style="border-radius:16px;" />
      <h1 id="pairTitle">尚未配对电脑</h1>
      <p id="pairDesc">请在电脑上打开 ChouChouPaw 面板右上角的「手机连接」图标，开启远程连接后用手机扫描二维码，即可一步完成配对。</p>
      <button id="btnPairRetry" class="btn primary" type="button" style="display:none;">重试连接</button>
    </section>

    <!-- Tab 1: Queue -->
    <section id="viewQueue" class="view">
      <div class="card">
        <div id="targetPill" class="target-pill">将发往：桌面默认目标</div>
        <textarea id="msgInput" class="composer-box" placeholder="输入消息内容（可直接用手机语音输入法说话）…"></textarea>
        <div id="imgStrip" class="img-strip"></div>

        <div id="scheduleRow" class="schedule-row">
          <span>单次定时：</span>
          <input id="scheduleAtInput" type="datetime-local" />
        </div>

        <div class="composer-toolbar">
          <div style="display:flex;align-items:center;gap:6px;">
            <label class="btn sm" for="imgPicker" title="拍照或从相册选图">
              📷 图片
            </label>
            <input id="imgPicker" type="file" accept="image/*" multiple style="display:none;" />
            <div class="mode-seg" role="group" aria-label="发送方式">
              <button class="mode-btn active" data-mode="immediate" type="button">立即</button>
              <button class="mode-btn" data-mode="enqueue" type="button">排队</button>
              <button class="mode-btn" data-mode="schedule" type="button">定时</button>
            </div>
          </div>
          <button id="btnSend" class="btn primary" type="button">发送</button>
        </div>
      </div>

      <div id="draftCard" class="draft-card">
        <div style="font-size:13px;font-weight:600;margin-bottom:6px;">离线草稿（恢复连接后由您确认发送）</div>
        <div id="draftList"></div>
      </div>

      <div class="section-head">
        <span>任务队列</span>
        <button id="btnRefreshQueue" class="btn sm" type="button">刷新</button>
      </div>
      <div id="queueList"></div>
    </section>

    <!-- Tab 2: Quota (Read-only) -->
    <section id="viewQuota" class="view">
      <div class="section-head" style="margin-top:2px;">
        <span>各账号额度（只读）</span>
        <button id="btnRefreshQuota" class="btn sm" type="button">整体刷新</button>
      </div>
      <div id="quotaList"></div>
    </section>

    <!-- Tab 3: News (Read-only + read sync) -->
    <section id="viewNews" class="view">
      <div class="subtabs" id="newsSubtabs">
        <button class="subtab active" data-ntab="hot" type="button">热点 <span class="cnt" id="cntHot"></span></button>
        <button class="subtab" data-ntab="freebies" type="button">羊毛精选 <span class="cnt" id="cntFreebies"></span></button>
        <button class="subtab" data-ntab="official" type="button">官方动态 <span class="cnt" id="cntOfficial"></span></button>
      </div>
      <div id="newsList"></div>
    </section>
  </main>

  <nav id="tabbar" class="tabbar" role="tablist" aria-label="底部导航">
    <button class="tab-item active" data-tab="queue" role="tab" type="button">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
      <span>队列</span>
      <span id="badgeQueue" class="tab-badge"></span>
    </button>
    <button class="tab-item" data-tab="quota" role="tab" type="button">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>
      <span>额度</span>
    </button>
    <button class="tab-item" data-tab="news" role="tab" type="button">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>
      <span>热点</span>
      <span id="badgeNews" class="tab-badge"></span>
    </button>
  </nav>
</div>

<!-- Detail modal (Queue result / News summary) -->
<div id="detailModal" class="modal-mask" role="dialog" aria-modal="true">
  <div class="modal-sheet">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
      <div id="detailTitle" class="modal-title" style="margin:0;">详情</div>
      <button id="btnCloseDetail" class="btn sm" type="button">关闭</button>
    </div>
    <div id="detailBody"></div>
  </div>
</div>

<!-- Schedule risk confirmation modal -->
<div id="riskModal" class="modal-mask" role="dialog" aria-modal="true">
  <div class="modal-sheet">
    <div class="modal-title">单次定时发送风险提示</div>
    <p style="font-size:14px;color:var(--muted);line-height:1.6;">
      单次定时会在您设定的时间由电脑自动向目标发送消息（仅支持单次，不支持每天/每周重复）。频繁自动发送可能触发平台风控或封号风险，请合理控制频率并自行承担相关风险。
    </p>
    <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:16px;">
      <button id="btnRiskCancel" class="btn" type="button">取消</button>
      <button id="btnRiskConfirm" class="btn primary" type="button">我已知晓，继续定时</button>
    </div>
  </div>
</div>

<div id="toast" class="toast"></div>

<script>
(() => {
  const LS_TOKEN = "gc_mobile_token_v1";
  const LS_DEVICE = "gc_mobile_device_v1";
  const LS_SNAP_QUEUE = "gc_mobile_snap_queue_v1";
  const LS_SNAP_QUOTA = "gc_mobile_snap_quota_v1";
  const LS_SNAP_NEWS = "gc_mobile_snap_news_v1";
  const LS_DRAFTS = "gc_mobile_drafts_v1";
  const LS_A2HS_DISMISSED = "gc_mobile_a2hs_dismissed_v1";

  const state = {
    token: localStorage.getItem(LS_TOKEN) || "",
    device: safeParse(localStorage.getItem(LS_DEVICE), null),
    tab: "queue",
    newsTab: "hot",
    sendMode: "immediate",
    online: false,
    disabledByHost: false,
    revoked: false,
    lastSyncAt: "",
    defaultTarget: { label: "桌面默认目标" },
    scheduleMeta: { enabled: false, acknowledged: false },
    pendingImages: [],
    pendingClientMsgId: "",
    queueItems: [],
    quotaGroups: [],
    newsItems: [],
    newsCounts: {},
    sending: false,
  };

  function safeParse(raw, fb) {
    try { return raw ? JSON.parse(raw) : fb; } catch { return fb; }
  }
  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  }
  function fmtHHMM(iso) {
    if (!iso) return "--:--";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "--:--";
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  function fmtDateTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return (d.getMonth() + 1) + "/" + d.getDate() + " " + fmtHHMM(iso);
  }
  function makeMsgId() {
    return "m_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10);
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }

  function updateStatusBar() {
    const dot = document.getElementById("statusDot");
    const txt = document.getElementById("statusText");
    const tm = document.getElementById("statusTime");
    const banner = document.getElementById("offlineBanner");

    dot.className = "dot";
    banner.className = "offline-banner";
    banner.textContent = "";

    if (state.disabledByHost) {
      dot.classList.add("disabled");
      txt.textContent = "电脑已关闭移动连接";
      banner.textContent = "电脑已关闭移动连接，重新开启后无需再次扫码。";
      banner.classList.add("show", "danger");
      tm.textContent = state.lastSyncAt ? "上次 " + fmtHHMM(state.lastSyncAt) : "";
      return;
    }
    if (state.revoked) {
      dot.classList.add("disabled");
      txt.textContent = "该设备已停止授权";
      banner.textContent = "该设备已在电脑端停止授权，请重新扫码配对。";
      banner.classList.add("show", "danger");
      tm.textContent = "";
      return;
    }
    if (state.online) {
      dot.classList.add("online");
      txt.textContent = "电脑在线";
      tm.textContent = state.lastSyncAt ? "更新于 " + fmtHHMM(state.lastSyncAt) : "";
    } else {
      dot.classList.add("offline");
      txt.textContent = "电脑不在线";
      const hhmm = fmtHHMM(state.lastSyncAt);
      banner.textContent = state.lastSyncAt
        ? "电脑不在线，以下是 " + hhmm + " 的数据"
        : "电脑不在线，当前暂无本地缓存数据";
      banner.classList.add("show");
      tm.textContent = state.lastSyncAt ? hhmm + " 快照" : "";
    }
  }

  async function apiFetch(path, opts = {}) {
    const headers = Object.assign({}, opts.headers || {});
    if (state.token) headers["Authorization"] = "Bearer " + state.token;
    if (opts.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs || 18000);
    try {
      const resp = await fetch(path, Object.assign({}, opts, { headers, signal: ctrl.signal }));
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 403 && data.code === "MOBILE_DISABLED") {
        state.online = false;
        state.disabledByHost = true;
        updateStatusBar();
        throw Object.assign(new Error(data.error || "电脑已关闭移动连接"), { code: "MOBILE_DISABLED" });
      }
      if (resp.status === 401 && (data.code === "DEVICE_REVOKED" || data.code === "TOKEN_REVOKED")) {
        state.online = false;
        state.revoked = true;
        localStorage.removeItem(LS_TOKEN);
        state.token = "";
        updateStatusBar();
        showPairScreen("该设备已停止授权", "电脑端已停止此设备的访问权限。如需继续使用，请在电脑端重新扫码配对。", false);
        throw Object.assign(new Error(data.error || "授权已失效"), { code: data.code });
      }
      if (!resp.ok) {
        throw Object.assign(new Error(data.error || ("请求失败 (" + resp.status + ")")), { code: data.code, data });
      }
      state.online = true;
      state.disabledByHost = false;
      state.revoked = false;
      if (data.updated_at || data.server_time) state.lastSyncAt = data.updated_at || data.server_time;
      updateStatusBar();
      return data;
    } catch (err) {
      if (err && (err.code === "MOBILE_DISABLED" || err.code === "DEVICE_REVOKED" || err.code === "TOKEN_REVOKED")) {
        throw err;
      }
      if (!err || !err.data) {
        state.online = false;
        updateStatusBar();
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  function showPairScreen(title, desc, showRetry) {
    document.getElementById("pairView").style.display = "block";
    document.getElementById("tabbar").style.display = "none";
    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    document.getElementById("pairTitle").textContent = title;
    document.getElementById("pairDesc").textContent = desc;
    document.getElementById("btnPairRetry").style.display = showRetry ? "inline-flex" : "none";
  }

  function showMainTabs() {
    document.getElementById("pairView").style.display = "none";
    document.getElementById("tabbar").style.display = "grid";
    switchTab(state.tab);
    maybeShowA2hs();
  }

  function maybeShowA2hs() {
    const isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
    if (isStandalone || localStorage.getItem(LS_A2HS_DISMISSED) === "1") return;
    document.getElementById("a2hsBanner").classList.add("show");
  }

  // --- Image compression (client-side Canvas <= 1440px, JPEG 0.82) ---
  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("读取图片失败"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("图片格式不支持"));
        img.onload = () => {
          const maxSide = 1440;
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (w > maxSide || h > maxSide) {
            if (w >= h) { h = Math.round(h * (maxSide / w)); w = maxSide; }
            else { w = Math.round(w * (maxSide / h)); h = maxSide; }
          }
          const canvas = document.createElement("canvas");
          canvas.width = w; canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
          const base64 = dataUrl.split(",")[1] || "";
          resolve({
            name: (file.name || "photo.jpg").replace(/\\.[^.]+$/, "") + ".jpg",
            base64,
            preview: dataUrl,
          });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function renderPendingImages() {
    const strip = document.getElementById("imgStrip");
    if (!state.pendingImages.length) { strip.innerHTML = ""; return; }
    strip.innerHTML = state.pendingImages.map((im, idx) =>
      '<div class="img-thumb"><img src="' + im.preview + '" alt="" />' +
      '<button class="img-del" type="button" data-img-del="' + idx + '" aria-label="移除图片">×</button></div>'
    ).join("");
  }

  // --- Offline drafts ---
  function loadDrafts() { return safeParse(localStorage.getItem(LS_DRAFTS), []); }
  function saveDrafts(list) { localStorage.setItem(LS_DRAFTS, JSON.stringify(list.slice(0, 20))); renderDrafts(); }
  function renderDrafts() {
    const list = loadDrafts();
    const card = document.getElementById("draftCard");
    const box = document.getElementById("draftList");
    if (!list.length) { card.classList.remove("show"); box.innerHTML = ""; return; }
    card.classList.add("show");
    box.innerHTML = list.map((d, idx) =>
      '<div class="draft-item">' +
        '<div class="draft-text">' + esc(d.content || "(仅图片)") + (d.images && d.images.length ? " [" + d.images.length + "张图]" : "") + '</div>' +
        '<div style="display:flex;gap:6px;">' +
          '<button class="btn sm primary" type="button" data-draft-send="' + idx + '">发送</button>' +
          '<button class="btn sm" type="button" data-draft-del="' + idx + '">删</button>' +
        '</div>' +
      '</div>'
    ).join("");
  }

  // --- Queue rendering & actions ---
  function renderQueue() {
    document.getElementById("targetPill").textContent = "将发往：" + (state.defaultTarget?.label || "桌面默认目标");
    const list = state.queueItems || [];
    const pendingCount = list.filter((x) => x.status === "pending" || x.status === "running").length;
    const badge = document.getElementById("badgeQueue");
    if (pendingCount > 0) { badge.textContent = String(pendingCount); badge.classList.add("show"); }
    else { badge.classList.remove("show"); }

    const box = document.getElementById("queueList");
    if (!list.length) {
      box.innerHTML = '<div class="empty-state"><strong>队列为空</strong>在上方输入消息或拍张照，即可直接分发到电脑默认目标。</div>';
      return;
    }
    const statusMap = {
      pending: { label: "等待中", cls: "accent" },
      running: { label: "执行中", cls: "warn" },
      done: { label: "已完成", cls: "ok" },
      failed: { label: "失败", cls: "danger" },
      cancelled: { label: "已取消", cls: "" },
    };
    box.innerHTML = list.map((item) => {
      const st = statusMap[item.status] || { label: item.status, cls: "" };
      const isPending = item.status === "pending";
      const schedTag = item.scheduled_at && item.schedule_status === "scheduled"
        ? '<span class="badge warn">定时 ' + esc(fmtDateTime(item.scheduled_at)) + '</span>' : "";
      const imgTag = item.image_count > 0 ? '<span class="badge">🖼 ' + item.image_count + '</span>' : "";
      const pauseBtn = isPending
        ? (item.is_paused
            ? '<button class="icon-btn" type="button" data-qact="resume" data-qid="' + esc(item.id) + '" title="取消暂停">▶</button>'
            : '<button class="icon-btn" type="button" data-qact="pause" data-qid="' + esc(item.id) + '" title="暂停">⏸</button>')
        : "";
      const orderBtns = isPending
        ? '<button class="icon-btn" type="button" data-qact="move_up" data-qid="' + esc(item.id) + '" title="上移">↑</button>' +
          '<button class="icon-btn" type="button" data-qact="move_down" data-qid="' + esc(item.id) + '" title="下移">↓</button>'
        : "";
      const cancelBtn = (isPending || item.status === "running")
        ? '<button class="icon-btn danger" type="button" data-qact="cancel" data-qid="' + esc(item.id) + '" title="取消">✕</button>'
        : "";
      const resultHtml = item.failure_reason
        ? '<div class="q-result-preview fail">失败原因：' + esc(item.failure_reason) + '</div>'
        : (item.result_summary ? '<div class="q-result-preview">结果：' + esc(item.result_summary.slice(0, 120)) + '</div>' : "");

      return '<div class="q-row" data-qopen="' + esc(item.id) + '">' +
        '<div class="q-row-top">' +
          '<div class="q-content">' + esc(item.content || "(图片消息)") + '</div>' +
          '<span class="badge ' + st.cls + '">' + (item.is_paused ? "已暂停" : st.label) + '</span>' +
        '</div>' +
        resultHtml +
        '<div class="q-meta">' +
          '<div class="q-meta-left">' +
            schedTag + imgTag +
            '<span>' + esc(fmtDateTime(item.created_at)) + '</span>' +
            (item.updated_by ? '<span>· ' + esc(item.updated_by) + '</span>' : '') +
          '</div>' +
          '<div class="q-actions">' + pauseBtn + orderBtns + cancelBtn + '</div>' +
        '</div>' +
      '</div>';
    }).join("");
  }

  function openQueueDetail(id) {
    const item = (state.queueItems || []).find((x) => x.id === id);
    if (!item) return;
    document.getElementById("detailTitle").textContent = "队列消息详情";
    const imgsHtml = (item.images || []).map((im) =>
      '<img src="' + esc(im.url) + '?token=' + encodeURIComponent(state.token) + '" style="max-width:100%;border-radius:10px;margin-top:8px;display:block;" />'
    ).join("");
    document.getElementById("detailBody").innerHTML =
      '<div style="white-space:pre-wrap;font-size:14px;line-height:1.6;">' + esc(item.content || "(仅图片)") + '</div>' +
      imgsHtml +
      (item.result_summary ? '<div class="q-result-preview" style="margin-top:12px;"><strong>分发结果摘要</strong><div style="margin-top:4px;white-space:pre-wrap;">' + esc(item.result_summary) + '</div></div>' : '') +
      (item.failure_reason ? '<div class="q-result-preview fail" style="margin-top:12px;"><strong>失败原因</strong><div style="margin-top:4px;">' + esc(item.failure_reason) + '</div></div>' : '') +
      '<div style="margin-top:12px;font-size:12px;color:var(--muted);">来源：' + esc(item.updated_by || "桌面") + ' · 时间：' + esc(fmtDateTime(item.created_at)) + '</div>';
    document.getElementById("detailModal").classList.add("show");
  }

  // --- Quota rendering ---
  function renderQuota() {
    const groups = state.quotaGroups || [];
    const box = document.getElementById("quotaList");
    if (!groups.length) {
      box.innerHTML = '<div class="empty-state"><strong>暂无额度数据</strong>请在电脑端额度页启用或同步账号后下拉刷新。</div>';
      return;
    }
    box.innerHTML = groups.map((g) => {
      const cardsHtml = (g.cards || []).map((c) => {
        const pct = c.remaining_percent;
        const barW = pct !== null && pct !== undefined ? Math.max(0, Math.min(100, pct)) : 0;
        const fillCls = c.low ? "low" : (pct !== null && pct <= 40 ? "warn" : "");
        const resetTxt = c.reset_label || (c.reset_at ? "重置 " + fmtDateTime(c.reset_at) : "");
        return '<div class="card' + (c.low ? ' low-alert' : '') + '">' +
          '<div class="card-head">' +
            '<div><div class="card-title">' + esc(c.account_label) + '</div>' +
            '<div style="font-size:12px;color:var(--muted);">' + esc(c.plan || c.billing_label) + '</div></div>' +
            '<div style="display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end;">' +
              '<span class="badge">' + esc(c.billing_label) + '</span>' +
              (c.unofficial ? '<span class="badge warn">非官方</span>' : '') +
              (c.low ? '<span class="badge danger">额度低</span>' : '') +
            '</div>' +
          '</div>' +
          '<div style="font-size:17px;font-weight:700;">' + esc(c.remaining_text) + '</div>' +
          (pct !== null ? '<div class="quota-bar-track"><div class="quota-bar-fill ' + fillCls + '" style="width:' + barW + '%"></div></div>' : '') +
          '<div class="quota-sub">' +
            '<span>' + esc(resetTxt || "周期未知") + '</span>' +
            '<span>' + esc(c.trend?.label || "") + '</span>' +
          '</div>' +
        '</div>';
      }).join("");
      return '<div class="quota-group-title">' + esc(g.provider_name) + '</div>' + cardsHtml;
    }).join("");
  }

  // --- News rendering ---
  function renderNews() {
    const counts = state.newsCounts || {};
    document.getElementById("cntHot").textContent = counts.hot?.unread ? "(" + counts.hot.unread + ")" : "";
    document.getElementById("cntFreebies").textContent = counts.freebies?.unread ? "(" + counts.freebies.unread + ")" : "";
    document.getElementById("cntOfficial").textContent = counts.official?.unread ? "(" + counts.official.unread + ")" : "";
    const totalUnread = Number(counts.hot?.unread || 0) + Number(counts.freebies?.unread || 0) + Number(counts.official?.unread || 0);
    const badge = document.getElementById("badgeNews");
    if (totalUnread > 0) { badge.textContent = totalUnread > 99 ? "99+" : String(totalUnread); badge.classList.add("show"); }
    else { badge.classList.remove("show"); }

    const items = state.newsItems || [];
    const box = document.getElementById("newsList");
    if (!items.length) {
      box.innerHTML = '<div class="empty-state"><strong>暂无资讯条目</strong>下拉刷新可从电脑获取最新热点。</div>';
      return;
    }
    box.innerHTML = items.map((it) => {
      const isRead = it.user_state === "read" || it.user_state === "kept";
      const isFreebie = it.tab === "freebies" || it.is_freebie;
      return '<div class="news-card' + (isRead ? ' read' : '') + '" data-news-id="' + esc(it.id) + '">' +
        '<div style="display:flex;align-items:center;gap:6px;margin-bottom:5px;flex-wrap:wrap;">' +
          (isFreebie ? '<span class="badge warn">羊毛精选</span>' : '') +
          (it.source_name ? '<span class="badge">' + esc(it.source_name) + '</span>' : '') +
          (!isRead ? '<span class="badge accent">未读</span>' : '') +
        '</div>' +
        '<div class="news-title">' + esc(it.title_zh || it.title || "无标题") + '</div>' +
        '<div class="news-summary">' + esc((it.summary_zh || it.summary || "").slice(0, 140)) + '</div>' +
        '<div class="news-foot"><span>' + esc(fmtDateTime(it.published_at || it.fetched_at)) + '</span><span>点开看摘要 ›</span></div>' +
      '</div>';
    }).join("");
  }

  async function openNewsDetail(id) {
    const it = (state.newsItems || []).find((x) => String(x.id) === String(id));
    if (!it) return;
    document.getElementById("detailTitle").textContent = it.title_zh || it.title || "资讯摘要";
    const linkHtml = it.url
      ? '<a class="btn primary" style="width:100%;margin-top:14px;text-decoration:none;" href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer">在浏览器中打开原文</a>'
      : '';
    document.getElementById("detailBody").innerHTML =
      '<div style="font-size:12px;color:var(--muted);margin-bottom:10px;">' + esc(it.source_name || "") + ' · ' + esc(fmtDateTime(it.published_at || it.fetched_at)) + '</div>' +
      '<div style="font-size:14px;line-height:1.65;white-space:pre-wrap;">' + esc(it.summary_zh || it.summary || "暂无摘要，请直接打开原文阅读。") + '</div>' +
      linkHtml;
    document.getElementById("detailModal").classList.add("show");

    if (it.user_state !== "read" && it.user_state !== "kept" && state.online) {
      it.user_state = "read";
      renderNews();
      try {
        const res = await apiFetch("/m/api/news/" + encodeURIComponent(it.id) + "/read", { method: "POST", body: "{}" });
        if (res.tab_counts) state.newsCounts = res.tab_counts;
        renderNews();
      } catch {}
    }
  }

  // --- Data loaders with offline snapshot persistence ---
  async function loadQueue() {
    try {
      const data = await apiFetch("/m/api/queue");
      state.queueItems = data.items || [];
      state.defaultTarget = data.default_target || state.defaultTarget;
      state.scheduleMeta = data.schedule || state.scheduleMeta;
      localStorage.setItem(LS_SNAP_QUEUE, JSON.stringify({
        items: state.queueItems, default_target: state.defaultTarget,
        schedule: state.scheduleMeta, updated_at: data.updated_at,
      }));
      renderQueue();
    } catch {
      const snap = safeParse(localStorage.getItem(LS_SNAP_QUEUE), null);
      if (snap) {
        state.queueItems = snap.items || [];
        state.defaultTarget = snap.default_target || state.defaultTarget;
        if (!state.lastSyncAt && snap.updated_at) state.lastSyncAt = snap.updated_at;
        updateStatusBar();
        renderQueue();
      }
    }
  }

  async function loadQuota(refresh = false) {
    try {
      const data = await apiFetch("/m/api/quota" + (refresh ? "?refresh=1" : ""));
      state.quotaGroups = data.groups || [];
      localStorage.setItem(LS_SNAP_QUOTA, JSON.stringify({ groups: state.quotaGroups, updated_at: data.updated_at }));
      renderQuota();
      if (refresh) showToast("额度已刷新");
    } catch {
      const snap = safeParse(localStorage.getItem(LS_SNAP_QUOTA), null);
      if (snap) {
        state.quotaGroups = snap.groups || [];
        if (!state.lastSyncAt && snap.updated_at) state.lastSyncAt = snap.updated_at;
        updateStatusBar();
        renderQuota();
      }
    }
  }

  async function loadNews(force = false) {
    try {
      const data = await apiFetch("/m/api/news?tab=" + encodeURIComponent(state.newsTab) + (force ? "&force=1" : ""));
      state.newsItems = data.items || [];
      state.newsCounts = data.tab_counts || {};
      localStorage.setItem(LS_SNAP_NEWS + "_" + state.newsTab, JSON.stringify({
        items: state.newsItems, tab_counts: state.newsCounts, updated_at: data.updated_at,
      }));
      renderNews();
    } catch {
      const snap = safeParse(localStorage.getItem(LS_SNAP_NEWS + "_" + state.newsTab), null);
      if (snap) {
        state.newsItems = snap.items || [];
        state.newsCounts = snap.tab_counts || {};
        if (!state.lastSyncAt && snap.updated_at) state.lastSyncAt = snap.updated_at;
        updateStatusBar();
        renderNews();
      }
    }
  }

  function switchTab(tab) {
    state.tab = tab;
    document.querySelectorAll(".tab-item").forEach((el) => el.classList.toggle("active", el.dataset.tab === tab));
    document.getElementById("viewQueue").classList.toggle("active", tab === "queue");
    document.getElementById("viewQuota").classList.toggle("active", tab === "quota");
    document.getElementById("viewNews").classList.toggle("active", tab === "news");
    if (tab === "queue") loadQueue();
    if (tab === "quota") loadQuota(false);
    if (tab === "news") loadNews(false);
  }

  // --- Send message (with idempotency, multi-image, offline draft, risk modal) ---
  async function submitMessage({ content, images, mode, scheduled_at, client_msg_id, acknowledge_schedule_risk = false, fromDraftIdx = -1 }) {
    if (state.sending) return;
    if (!content && (!images || !images.length)) {
      showToast("请先输入消息或添加图片");
      return;
    }
    if (!state.online && !state.disabledByHost) {
      const drafts = loadDrafts();
      drafts.unshift({
        content,
        images: (images || []).map((im) => ({ name: im.name, base64: im.base64 })),
        mode,
        scheduled_at,
        client_msg_id: client_msg_id || makeMsgId(),
        created_at: new Date().toISOString(),
      });
      saveDrafts(drafts);
      document.getElementById("msgInput").value = "";
      state.pendingImages = [];
      state.pendingClientMsgId = "";
      renderPendingImages();
      showToast("电脑不在线，已存为手机草稿，恢复连接后由您确认发送");
      return;
    }
    state.sending = true;
    document.getElementById("btnSend").disabled = true;
    try {
      const res = await apiFetch("/m/api/queue", {
        method: "POST",
        timeoutMs: 30000,
        body: JSON.stringify({
          content,
          images: (images || []).map((im) => ({ name: im.name, base64: im.base64 })),
          mode,
          scheduled_at,
          client_msg_id: client_msg_id || makeMsgId(),
          acknowledge_schedule_risk,
        }),
      });
      if (fromDraftIdx >= 0) {
        const drafts = loadDrafts();
        drafts.splice(fromDraftIdx, 1);
        saveDrafts(drafts);
      } else {
        document.getElementById("msgInput").value = "";
        state.pendingImages = [];
        state.pendingClientMsgId = "";
        renderPendingImages();
      }
      showToast(res.duplicate ? "已防重：该消息已在队列中" : (mode === "schedule" ? "已加入单次定时队列" : "已发送到电脑队列"));
      await loadQueue();
    } catch (err) {
      if (err && (err.code === "SCHEDULE_ACK_REQUIRED" || err.code === "SCHEDULE_DISABLED")) {
        document.getElementById("riskModal").classList.add("show");
      } else {
        showToast((err && err.message) || "发送失败，内容已保留，可直接重试");
      }
    } finally {
      state.sending = false;
      document.getElementById("btnSend").disabled = false;
    }
  }

  // --- Event wiring ---
  document.querySelectorAll(".tab-item").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll(".mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.sendMode = btn.dataset.mode;
      document.querySelectorAll(".mode-btn").forEach((b) => b.classList.toggle("active", b === btn));
      const row = document.getElementById("scheduleRow");
      row.classList.toggle("show", state.sendMode === "schedule");
      if (state.sendMode === "schedule" && !document.getElementById("scheduleAtInput").value) {
        const dt = new Date(Date.now() + 15 * 60000);
        const pad = (n) => String(n).padStart(2, "0");
        document.getElementById("scheduleAtInput").value =
          dt.getFullYear() + "-" + pad(dt.getMonth() + 1) + "-" + pad(dt.getDate()) + "T" + pad(dt.getHours()) + ":" + pad(dt.getMinutes());
      }
    });
  });

  document.getElementById("imgPicker").addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    for (const f of files) {
      if (state.pendingImages.length >= 10) { showToast("最多附带 10 张图片"); break; }
      try {
        const compressed = await compressImageFile(f);
        state.pendingImages.push(compressed);
      } catch {
        showToast("有图片处理失败，已跳过");
      }
    }
    renderPendingImages();
  });

  document.getElementById("imgStrip").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-img-del]");
    if (!btn) return;
    state.pendingImages.splice(Number(btn.dataset.imgDel), 1);
    renderPendingImages();
  });

  document.getElementById("btnSend").addEventListener("click", () => {
    if (!state.pendingClientMsgId) state.pendingClientMsgId = makeMsgId();
    const content = document.getElementById("msgInput").value.trim();
    const schedVal = state.sendMode === "schedule" ? document.getElementById("scheduleAtInput").value : "";
    const scheduled_at = schedVal ? new Date(schedVal).toISOString() : "";
    submitMessage({
      content,
      images: state.pendingImages,
      mode: state.sendMode,
      scheduled_at,
      client_msg_id: state.pendingClientMsgId,
    });
  });

  document.getElementById("btnRiskCancel").addEventListener("click", () => {
    document.getElementById("riskModal").classList.remove("show");
  });
  document.getElementById("btnRiskConfirm").addEventListener("click", () => {
    document.getElementById("riskModal").classList.remove("show");
    if (!state.pendingClientMsgId) state.pendingClientMsgId = makeMsgId();
    const content = document.getElementById("msgInput").value.trim();
    const schedVal = document.getElementById("scheduleAtInput").value;
    submitMessage({
      content,
      images: state.pendingImages,
      mode: "schedule",
      scheduled_at: schedVal ? new Date(schedVal).toISOString() : "",
      client_msg_id: state.pendingClientMsgId,
      acknowledge_schedule_risk: true,
    });
  });

  document.getElementById("draftList").addEventListener("click", (e) => {
    const sendBtn = e.target.closest("[data-draft-send]");
    if (sendBtn) {
      const idx = Number(sendBtn.dataset.draftSend);
      const d = loadDrafts()[idx];
      if (d) submitMessage(Object.assign({}, d, { fromDraftIdx: idx }));
      return;
    }
    const delBtn = e.target.closest("[data-draft-del]");
    if (delBtn) {
      const drafts = loadDrafts();
      drafts.splice(Number(delBtn.dataset.draftDel), 1);
      saveDrafts(drafts);
    }
  });

  document.getElementById("queueList").addEventListener("click", async (e) => {
    const actBtn = e.target.closest("[data-qact]");
    if (actBtn) {
      e.stopPropagation();
      const action = actBtn.dataset.qact;
      const qid = actBtn.dataset.qid;
      try {
        await apiFetch("/m/api/queue/" + encodeURIComponent(qid) + "/action", {
          method: "POST",
          body: JSON.stringify({ action }),
        });
        await loadQueue();
      } catch (err) {
        showToast((err && err.message) || "操作失败");
      }
      return;
    }
    const row = e.target.closest("[data-qopen]");
    if (row) openQueueDetail(row.dataset.qopen);
  });

  document.getElementById("newsSubtabs").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-ntab]");
    if (!btn) return;
    state.newsTab = btn.dataset.ntab;
    document.querySelectorAll("#newsSubtabs .subtab").forEach((b) => b.classList.toggle("active", b === btn));
    loadNews(false);
  });

  document.getElementById("newsList").addEventListener("click", (e) => {
    const card = e.target.closest("[data-news-id]");
    if (card) openNewsDetail(card.dataset.newsId);
  });

  document.getElementById("btnRefreshQueue").addEventListener("click", () => loadQueue());
  document.getElementById("btnRefreshQuota").addEventListener("click", () => loadQuota(true));
  document.getElementById("btnCloseDetail").addEventListener("click", () => document.getElementById("detailModal").classList.remove("show"));
  document.getElementById("detailModal").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) e.currentTarget.classList.remove("show");
  });
  document.getElementById("btnA2hsClose").addEventListener("click", () => {
    localStorage.setItem(LS_A2HS_DISMISSED, "1");
    document.getElementById("a2hsBanner").classList.remove("show");
  });
  document.getElementById("btnPairRetry").addEventListener("click", () => boot());

  // Pull-to-refresh gesture on main container
  let ptrStartY = 0;
  const mainEl = document.getElementById("mainScroll");
  const ptrHint = document.getElementById("ptrHint");
  mainEl.addEventListener("touchstart", (e) => {
    if (mainEl.scrollTop <= 0) ptrStartY = e.touches[0].clientY;
  }, { passive: true });
  mainEl.addEventListener("touchmove", (e) => {
    if (ptrStartY > 0 && e.touches[0].clientY - ptrStartY > 65 && mainEl.scrollTop <= 0) {
      ptrHint.classList.add("show");
    }
  }, { passive: true });
  mainEl.addEventListener("touchend", () => {
    if (ptrHint.classList.contains("show")) {
      ptrHint.classList.remove("show");
      if (state.tab === "queue") loadQueue();
      else if (state.tab === "quota") loadQuota(true);
      else if (state.tab === "news") loadNews(true);
    }
    ptrStartY = 0;
  });

  // --- Pairing & Boot ---
  async function boot() {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/m/sw.js", { scope: "/m" }).catch(() => {});
    }
    renderDrafts();
    const params = new URLSearchParams(location.search);
    const pairCode = params.get("pair");
    if (pairCode) {
      showPairScreen("正在完成扫码配对…", "请稍候，正在建立与电脑的安全连接。", false);
      try {
        const resp = await fetch("/m/api/pair/exchange", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pair_token: pairCode }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok || !data.token) {
          showPairScreen("配对未成功", data.error || "二维码可能已过期或已使用，请在电脑端刷新二维码后重新扫描。", false);
          return;
        }
        state.token = data.token;
        state.device = data.device || null;
        localStorage.setItem(LS_TOKEN, state.token);
        if (state.device) localStorage.setItem(LS_DEVICE, JSON.stringify(state.device));
        // Clean one-time pair token from URL bar
        history.replaceState({}, "", "/m");
        showToast("配对成功");
      } catch {
        showPairScreen("无法连接电脑", "请确认电脑在线且远程通道已开启，然后重新扫码。", true);
        return;
      }
    }

    if (!state.token) {
      showPairScreen("尚未配对电脑", "请在电脑上打开 ChouChouPaw 面板右上角的「手机连接」图标，开启远程连接后用手机扫描二维码，即可一步完成配对。", false);
      return;
    }

    showMainTabs();
    // Auto-refresh every 60s when visible
    setInterval(() => {
      if (document.visibilityState !== "visible" || !state.token) return;
      if (state.tab === "queue") loadQueue();
      else if (state.tab === "quota") loadQuota(false);
      else if (state.tab === "news") loadNews(false);
    }, 60000);
  }

  boot();
})();
</script>
</body>
</html>`;
}
