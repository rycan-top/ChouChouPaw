// Cooperation Panel body markup (extracted from web_html.js, P1-2).
import { getCurrentAppVersion, getHotUpdateRuntimeInfo } from "./updater.js";

function renderChouChouPawBrandSvg(idSuffix = "main") {
  const clipId = `ccpLedgeClip-${idSuffix}`;
  return `<svg class="ccp-brand-cat" width="23" height="23" viewBox="0 0 64 64" fill="none" aria-hidden="true">
  <defs>
    <clipPath id="${clipId}">
      <rect x="0" y="0" width="64" height="48.5"/>
    </clipPath>
  </defs>
  <g clip-path="url(#${clipId})">
    <g class="ccp-cat-climb-rig">
      <g class="ccp-cat-body-wobble">
        <path class="ccp-cat-fill" d="M17 50 C17 41 21 36 25 33 L39 33 C43 36 47 41 47 50 Z" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/>
        <path class="ccp-cat-fill" d="M20.5 32 C19.5 24.5 20.2 17.5 22 15.8 C23.8 14.2 28 17.2 29.8 20.2 C31.2 19.7 32.8 19.7 34.2 20.2 C36 17.2 40.2 14.2 42 15.8 C43.8 17.5 44.5 24.5 43.5 32 C45.4 36.5 44.6 42.2 39.6 45 C36 47 28 47 24.4 45 C19.4 42.2 18.6 36.5 20.5 32 Z" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/>
        <path d="M29.8 20 C32 19.4 35 20 36.2 21.8 C36.6 24.6 36.8 27.2 38.4 28.8 C39.8 29.2 41.5 29 42.6 30 C40.2 31.2 37.2 31 35.4 29.4 C34.5 27.4 34.4 24.6 33.4 23.6 C32.6 25.4 32 26.2 30.8 25.2 C30.4 23.6 30.4 21.4 29.8 20 Z" fill="currentColor"/>
        <g class="ccp-cat-eyes">
          <ellipse cx="26.5" cy="34.4" rx="3.1" ry="2.9" fill="currentColor"/>
          <circle cx="25.5" cy="33.4" r="1.05" class="ccp-cat-eye-glint"/>
          <ellipse cx="37.5" cy="34.4" rx="3.1" ry="2.9" fill="currentColor"/>
          <circle cx="36.5" cy="33.4" r="1.05" class="ccp-cat-eye-glint"/>
          <path d="M39.8 33 C41.3 32.8 42.6 33.2 43.4 33.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        </g>
        <path d="M30.5 38.6 C30.5 37.8 33.5 37.8 33.5 38.6 C33.5 39.6 32.4 40.4 32 40.4 C31.6 40.4 30.5 39.6 30.5 38.6 Z" fill="currentColor"/>
        <path d="M32 40.3 V41.7 M29.8 42.2 C30.7 42.9 31.6 42.6 32 41.7 C32.4 42.6 33.3 42.9 34.2 42.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M23 39.4 C19.4 39 16.6 40 14.5 41.4 M23.2 41.2 C20 41.8 17.6 43.2 16 44.8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>
        <path d="M41 39.4 C44.6 39 47.4 40 49.5 41.4 M40.8 41.2 C44 41.8 46.4 43.2 48 44.8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>
      </g>
    </g>
  </g>
  <path class="ccp-cat-ledge" d="M6 48.5 H58" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/>
  <g class="ccp-cat-paw ccp-cat-paw-l">
    <path class="ccp-cat-fill" d="M16.4 47.2 C16.4 44.4 18.6 43 21.2 43 C23.8 43 25.8 44.6 25.8 47.4 C25.8 50.8 24.4 53.2 21.1 53.2 C17.8 53.2 16.4 50.8 16.4 47.2 Z" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="M19.5 52.1 V49.7 M22.7 52.1 V49.7" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/>
  </g>
  <g class="ccp-cat-paw ccp-cat-paw-r">
    <path class="ccp-cat-fill" d="M47.6 47.2 C47.6 44.4 45.4 43 42.8 43 C40.2 43 38.2 44.6 38.2 47.4 C38.2 50.8 39.6 53.2 42.9 53.2 C46.2 53.2 47.6 50.8 47.6 47.2 Z" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="M44.5 52.1 V49.7 M41.3 52.1 V49.7" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/>
  </g>
</svg>`;
}

export function renderCooperationBody() {
  return `<body class="no-mountain">
<div id="appShell" class="app-shell">
  <aside id="appSidebar" class="app-sidebar" aria-label="侧边栏导航">
    <div class="sidebar-head">
      <button id="btnSidebarToggle" class="sidebar-toggle-btn" type="button" title="折叠或展开侧边栏" aria-label="折叠或展开侧边栏" aria-expanded="true">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><line x1="9" y1="3" x2="9" y2="21"/></svg>
      </button>
      <span class="sidebar-brand" title="ChouChouPaw">${renderChouChouPawBrandSvg("side")}<span class="brand-wordmark">ChouChouPaw</span></span>
    </div>

    <nav id="sidebarNavScroll" class="sidebar-nav-scroll tabs" role="tablist" aria-label="功能分区">
      <div id="sidebarFlatList" class="sidebar-group-list sidebar-flat-list" data-group-list="main">
        <button class="tab-btn sidebar-nav-item active" data-tab="quota" role="tab" title="额度">
          <span class="sidebar-nav-ico" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg></span>
          <span class="sidebar-nav-label">额度</span>
          <span id="quotaAlertDot" class="sidebar-status-dot warn" style="display:none;" aria-hidden="true"></span>
          <span class="sidebar-drag-handle" aria-hidden="true">⋮⋮</span>
        </button>
        <button class="tab-btn sidebar-nav-item" data-tab="queue" role="tab" title="队列">
          <span class="sidebar-nav-ico" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg></span>
          <span class="sidebar-nav-label">队列</span>
          <span id="queuePendingBadge" class="tab-count-badge"></span>
          <span class="sidebar-drag-handle" aria-hidden="true">⋮⋮</span>
        </button>
        <button class="tab-btn sidebar-nav-item" data-tab="news" role="tab" title="热点">
          <span class="sidebar-nav-ico" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg></span>
          <span class="sidebar-nav-label">热点</span>
          <span id="newsResetDot" class="news-tab-dot" style="display:none;"></span>
          <span class="sidebar-drag-handle" aria-hidden="true">⋮⋮</span>
        </button>
        <button class="tab-btn sidebar-nav-item" data-tab="mcp" role="tab" style="display:none;" title="MCP">
          <span class="sidebar-nav-ico" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg></span>
          <span class="sidebar-nav-label">MCP</span>
          <span id="mcpPendingBadge" class="tab-count-badge"></span>
          <span class="sidebar-drag-handle" aria-hidden="true">⋮⋮</span>
        </button>
        <button class="tab-btn sidebar-nav-item" data-tab="changes" role="tab" title="变更">
          <span class="sidebar-nav-ico" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><line x1="6" y1="9" x2="6" y2="21"/></svg></span>
          <span class="sidebar-nav-label">变更</span>
          <span id="changesCountBadge" class="tab-count-badge"></span>
          <span class="sidebar-drag-handle" aria-hidden="true">⋮⋮</span>
        </button>
        <button class="tab-btn sidebar-nav-item" data-tab="conversations" role="tab" title="会话">
          <span class="sidebar-nav-ico" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg></span>
          <span class="sidebar-nav-label">会话</span>
          <span class="sidebar-drag-handle" aria-hidden="true">⋮⋮</span>
        </button>
        <button class="tab-btn sidebar-nav-item" data-tab="prompts" role="tab" title="提示词">
          <span class="sidebar-nav-ico" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg></span>
          <span class="sidebar-nav-label">提示词</span>
          <span class="sidebar-drag-handle" aria-hidden="true">⋮⋮</span>
        </button>
        <button class="tab-btn sidebar-nav-item" data-tab="preview" role="tab" title="预览">
          <span class="sidebar-nav-ico" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></span>
          <span class="sidebar-nav-label">预览</span>
          <span class="sidebar-drag-handle" aria-hidden="true">⋮⋮</span>
        </button>
        <button class="tab-btn sidebar-nav-item" data-tab="hosts" role="tab" title="服务器">
          <span class="sidebar-nav-ico" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="8" rx="2" ry="2"/><rect x="2" y="14" width="20" height="8" rx="2" ry="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/></svg></span>
          <span class="sidebar-nav-label">服务器</span>
          <span id="hostsStatusDot" class="hosts-tab-dot" style="display:none;"></span>
          <span class="sidebar-drag-handle" aria-hidden="true">⋮⋮</span>
        </button>
      </div>

      <div id="sidebarMoreGroup" class="sidebar-group sidebar-more-group" data-group="more" hidden>
        <button id="navMoreBtn" type="button" class="sidebar-group-head" data-group-toggle="more" aria-expanded="false" title="展开或收起更多页面">
          <span class="sidebar-group-title">更多</span>
          <span id="sidebarMoreBadge" class="sidebar-group-meta" data-group-meta="more"></span>
          <span class="sidebar-group-caret" aria-hidden="true">⌄</span>
        </button>
        <div id="navSecondaryTabs" class="sidebar-group-list" data-group-list="more" hidden></div>
      </div>
    </nav>

    <div class="sidebar-footer">
      <div id="sidebarUpdateRow" class="sidebar-update-row" hidden>
        <span id="sidebarUpdateVer" class="sidebar-update-ver">发现新版本</span>
        <button id="btnSidebarApplyUpdate" class="btn xs primary" type="button">更新</button>
      </div>

      <button id="btnOpenSync" class="sidebar-settings-btn" type="button" aria-label="设置" aria-haspopup="dialog" title="设置 (⌘,)">
        <span class="sidebar-nav-ico" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></span>
        <span class="sidebar-nav-label">设置</span>
        <span id="gearUpdateDot" class="update-blue-dot gear-dot" style="display:none;" aria-hidden="true"></span>
      </button>

      <div id="mcpInlineLayers" class="mcp-inline-layers sidebar-mcp-layers" aria-label="本地 MCP 与公网隧道状态">
        <span class="mcp-layer-item is-off"><span class="mcp-layer-dot"></span><span class="mcp-layer-k">本地</span></span>
        <span class="mcp-layer-item is-off"><span class="mcp-layer-dot"></span><span class="mcp-layer-k">远程</span></span>
        <span class="mcp-layer-item is-off"><span class="mcp-layer-dot"></span><span class="mcp-layer-k">扩展</span></span>
      </div>
    </div>

    <div id="sidebarResizer" class="sidebar-resizer" role="separator" aria-orientation="vertical" aria-label="调整侧边栏宽度" title="拖动调整宽度，双击恢复默认 200px"></div>
  </aside>

  <div class="app-main-col">
    <div class="app-sticky-chrome">
      <header class="app-topbar">
        <div class="header-left topbar-left-flex">
          <button id="btnTopbarSidebarExpand" class="sidebar-toggle-btn topbar-expand-btn" type="button" title="展开左侧边栏" aria-label="展开左侧边栏" hidden>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><line x1="9" y1="3" x2="9" y2="21"/></svg>
          </button>
          <span id="topbarBrand" class="topbar-brand" hidden>${renderChouChouPawBrandSvg("top")}<span class="brand-wordmark">ChouChouPaw</span></span>
          <div id="topbarBreadcrumb" class="topbar-breadcrumb" aria-live="polite">
            <span id="topbarPageLabel" class="topbar-page-label">额度</span>
          </div>
          <div id="topbarFlatTabs" class="topbar-flat-tabs" role="tablist" aria-label="顶栏导航" hidden></div>
          <div id="topbarMoreWrap" class="topbar-more-wrap" hidden>
            <button id="btnTopbarMore" class="topbar-more-btn" type="button" title="展开更多页面" aria-label="展开更多页面" aria-expanded="false">更多 ▸</button>
            <div id="topbarSecondaryTabs" class="topbar-secondary-tabs" hidden></div>
          </div>
        </div>
        <div class="header-right">
          <span id="btnSyncPill" class="sync-pill" style="display:none;" title="实时同步状态 · 点击查看网络与共享">
            <span id="sseDot" class="dot"></span>
            <span id="sseStatusText">重连中</span>
          </span>
          <div class="mobile-connect-wrap">
            <button id="btnMobileRemote" class="btn icon-btn topbar-icon-btn" type="button" title="手机连接（扫码打开遥控器）" aria-label="手机连接" aria-haspopup="dialog" aria-expanded="false">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2.5"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>
              <span id="mobileRemoteDot" class="mobile-corner-dot" style="display:none;" aria-hidden="true"></span>
            </button>
            <div id="mobileConnectPopover" class="mobile-connect-popover" role="dialog" aria-label="手机连接" hidden></div>
          </div>
          <button id="btnTopbarUpdate" class="btn icon-btn topbar-icon-btn topbar-update-btn" type="button" style="display:none;" title="发现新版本，点击更新" aria-label="发现新版本，点击更新">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          </button>
          <div class="theme-quick-wrap">
            <button id="btnQuickStyle" class="style-quick-btn" type="button" title="快速切换主题与外观" aria-label="快速切换主题与外观" aria-haspopup="menu" aria-expanded="false">
              <span class="style-quick-dot" aria-hidden="true"></span>
              <span id="quickStyleLabel">宋韵</span>
            </button>
            <div id="themeQuickMenu" class="theme-quick-menu" role="menu" hidden>
              <div class="theme-quick-section-label">外观模式</div>
              <div class="theme-quick-seg" role="group" aria-label="外观模式">
                <button type="button" class="theme-quick-opt" data-quick-theme="system">跟随系统</button>
                <button type="button" class="theme-quick-opt" data-quick-theme="light">浅色</button>
                <button type="button" class="theme-quick-opt" data-quick-theme="dark">深色</button>
              </div>
              <div class="theme-quick-section-label">美学风格</div>
              <div class="theme-quick-seg" role="group" aria-label="美学风格">
                <button type="button" class="theme-quick-opt" data-quick-style="song">宋韵</button>
                <button type="button" class="theme-quick-opt" data-quick-style="ink">水墨</button>
              </div>
            </div>
          </div>
          <button id="btnTopbarSettings" class="btn icon-btn topbar-icon-btn" type="button" title="设置 (⌘,)" aria-label="设置" hidden>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
          </button>
        </div>
      </header>

<div id="axWarningBanner" class="ax-warning-banner" style="display:none;" role="alert">
  <span>辅助功能权限未生效，无法自动同步 Gemini 会话或自动发送</span>
  <button id="btnOpenAxSettings" class="btn xs primary" type="button">去系统设置开启</button>
</div>
<div id="homeUpdateBanner" class="home-update-banner" style="display:none;" role="status">
  <div class="home-update-left">
    <span class="update-blue-dot" aria-hidden="true"></span>
    <span id="homeUpdateBannerText">发现新版本</span>
  </div>
  <div class="home-update-actions">
    <button id="btnHomeApplyUpdate" class="btn xs primary" type="button">立即更新</button>
    <button id="btnDismissHomeUpdate" class="btn xs ghost home-update-dismiss" type="button" title="本次暂不提醒" aria-label="关闭更新提醒">×</button>
  </div>
</div>
<div id="mcpSchemaBanner" class="home-update-banner" style="display:none;" role="status">
  <div class="home-update-left">
    <span class="update-blue-dot" aria-hidden="true"></span>
    <span id="mcpSchemaBannerText">MCP 工具定义已更新，请在 Gemini.app 重新同步</span>
  </div>
  <div class="home-update-actions">
    <button id="btnAckMcpSchema" class="btn xs primary" type="button">我已重连</button>
  </div>
</div>
<div id="pinApprovalBanner" class="pin-approval-banner" style="display:none;" role="alert"></div>
</div>

<main>
  <!-- TAB 0 (DEFAULT): QUOTA & GOOGLE ECOSYSTEM ENTITLEMENTS -->
  <section id="view-quota" class="view active">
    <div id="quotaDashboardRoot" class="quota-dashboard">
      <div class="empty">正在加载额度总览…</div>
    </div>
    <div id="providersRoot"></div>
  </section>

  <!-- TAB 0.5: AI HOT NEWS, OFFICIAL GOOGLE RELEASES & HOT METRICS -->
  <section id="view-news" class="view">
    <div id="newsHubRoot" class="news-hub">
      <div class="empty">点击「热点」加载 AIHOT 热点、谷歌官方更新与全球热点数据…</div>
    </div>
  </section>

  <!-- TAB HOSTS: REMOTE SSH SERVER MONITOR -->
  <section id="view-hosts" class="view">
    <div id="hostsDashboardRoot" class="hosts-dashboard">
      <div class="empty">正在加载远程服务器列表…</div>
    </div>
  </section>

  <!-- TAB 1: PROMPTS -->
  <section id="view-prompts" class="view">
    <div class="toolbar">
      <input id="promptSearch" class="grow" type="search" placeholder="搜索提示词标题、标签或内容（按 / 快速聚焦）…" />
      <button id="btnNewPrompt" class="btn primary">+ 新建提示词</button>
    </div>
    <div id="promptCategories" class="pills"></div>
    <div id="promptList" class="grid"></div>
  </section>

  <!-- TAB 2: CONVERSATIONS (VERTICAL FOLDER-GROUPED VIEW) -->
  <section id="view-conversations" class="view">
    <div class="toolbar">
      <input id="convSearch" class="grow" type="search" placeholder="搜索会话…" />
      <button id="btnSyncGeminiConvs" class="btn" type="button" title="从 Gemini.app 与本地存储同步最新会话">同步会话</button>
      <details class="more-menu" style="position:relative;">
        <summary class="btn" type="button" title="筛选与管理">⋯</summary>
        <div class="more-popover" style="top:calc(100% + 6px); bottom:auto; right:0; min-width:176px; padding:8px; display:flex; flex-direction:column; gap:6px;">
          <label style="display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;padding:2px 4px;">
            <input id="convFtsToggle" type="checkbox" style="margin:0;" /> 全文检索（搜会话内容）
          </label>
          <select id="convSort" aria-label="排序" style="font-size:12px;padding:4px 6px;">
            <option value="recent">按最近回答（时间倒序）</option>
            <option value="starred">按星标优先</option>
            <option value="title">按标题 A-Z</option>
          </select>
          <div class="more-sep"></div>
          <button id="btnNewConv" class="more-item" type="button">+ 新建会话</button>
          <button id="btnToggleAllConvFolds" class="more-item" type="button" title="一键折叠或展开全部会话分组">全部折叠</button>
          <button id="btnToggleConvSelect" class="more-item" type="button">多选批量操作</button>
          <button id="btnNewFolder" class="more-item" type="button">+ 新建目录</button>
          <button id="btnCopyArchiveGuide" class="more-item" type="button">复制归档指令</button>
        </div>
      </details>
    </div>
    <div id="convBatchBar" class="batch-bar">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <strong id="convBatchCount" style="font-size:12.5px;">已选 0 项</strong>
        <button id="btnConvSelectAll" class="btn xs" type="button">全选当前</button>
        <select id="convBatchMoveSelect" style="padding:4px 8px;font-size:12px;"></select>
        <button id="btnConvBatchMove" class="btn xs primary" type="button">移动</button>
        <button id="btnConvBatchTag" class="btn xs" type="button">批量加标签</button>
        <button id="btnConvBatchStar" class="btn xs" type="button">批量星标</button>
        <button id="btnConvBatchDelete" class="btn xs danger" type="button">批量删除</button>
      </div>
      <button id="btnConvExitSelect" class="btn xs" type="button">完成</button>
    </div>
    <div id="convTagPills" class="pills" style="display:none;"></div>
    <aside id="folderTree" style="display:none;"></aside>
    <div id="convList" class="conv-grouped-list"></div>
  </section>

  <!-- TAB 3: STREAMLINED GEMINI UNIFIED MULTI-IMAGE COMPOSER + SESSION-MAPPED QUEUE -->
  <section id="view-queue" class="view">
    <div id="sessionContinueHintBar" class="session-continue-hint" style="display:none;" role="status" aria-live="polite">
      <div class="session-continue-hint-text" id="sessionContinueHintText">这个会话已经比较长了，续接到新会话可以让额度消耗慢下来，进度会自动带过去。</div>
      <div class="session-continue-hint-actions">
        <button id="btnSessionContinueSwitch" class="btn xs primary" type="button">续接并切换</button>
        <button id="btnSessionContinueStay" class="btn xs" type="button">继续本会话</button>
        <button id="btnSessionContinueClose" class="btn xs ghost" type="button" aria-label="关闭提示">×</button>
      </div>
    </div>
    <div id="sessionAutoContinueNotice" class="session-continue-hint" style="display:none;" role="status" aria-live="polite">
      <div class="session-continue-hint-text" id="sessionAutoContinueNoticeText">已自动续接到新会话，进度已带过去。</div>
      <div class="session-continue-hint-actions">
        <button id="btnSessionRollbackOld" class="btn xs" type="button">回到旧会话</button>
        <button id="btnSessionAutoNoticeClose" class="btn xs ghost" type="button" aria-label="关闭通知">×</button>
      </div>
    </div>
    <div class="section-box queue-composer-card" style="margin-bottom:10px;">
      <div class="queue-target-bar">
        <div class="queue-target-left">
          <label for="queueTargetSelect" class="card-meta" style="flex-shrink:0;">目标会话</label>
          <input id="queueTargetSelect" class="queue-target-select" autocomplete="off" spellcheck="false" placeholder="选择或输入会话名搜索…" aria-label="选择或输入搜索目标 Gemini 会话" title="可下拉选择，也可直接输入文字模糊匹配会话，回车选中" />
          <div id="queueTargetMenu" class="queue-target-menu" role="listbox" aria-label="匹配的 Gemini 会话" hidden></div>
        </div>
        <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
          <button id="btnQueueNewChat" class="btn xs" type="button" aria-pressed="false" title="一键切换到新建独立会话（点击后自动填入目标会话）">+ 新会话</button>
        </div>
      </div>
      <div id="composerChipsBar" class="composer-chips-bar"></div>
      <div id="chipPreviewBox" class="chip-preview-box" style="display:none;" role="region" aria-label="已挂载上下文预览"></div>
      <div id="unifiedComposerBox" class="unified-input-box">
        <div id="composerCmdPopover" class="composer-cmd-popover" role="listbox" aria-label="快捷指令、& 续接历史会话与 @ 提及补全"></div>
        <div id="queueEditModeBar" class="queue-edit-mode-bar" style="display:none;" role="status" aria-live="polite">
          <span class="queue-edit-mode-label">
            <span class="queue-edit-mode-dot" aria-hidden="true"></span>
            <span id="queueEditModeText">正在编辑待发送消息</span>
          </span>
          <button id="btnCancelQueueEditMode" class="btn xs ghost" type="button" title="取消编辑并还原原草稿 (Esc)">取消 (Esc)</button>
        </div>
        <div class="unified-textarea-wrap">
          <textarea id="queueInput" rows="3" placeholder="输入消息，输入 / 调用快捷指令（/handoff 续接、/new 新会话、/clear 清空）或自定义模板，@ 提及扩展/MCP，⌘V 粘贴图片…（↵ 发送，⇧↵ 换行）"></textarea>
          <button id="btnExpandQueueInput" class="composer-expand-btn" type="button" aria-pressed="false" title="放大输入框" aria-label="放大输入框">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
          </button>
        </div>
        <div id="queueImagePreviewBar" class="unified-img-strip" style="display:none;"></div>
        <div id="queueHeavyTaskHint" class="queue-heavy-task-hint" style="display:none;" role="status" aria-live="polite">
          <span class="queue-heavy-task-hint-text">这个任务可能比较重，可以派给桌面版 agy，或拆成几个子任务分开发送。</span>
          <span class="queue-heavy-task-hint-actions">
            <button id="btnHeavyTaskDispatchAgy" class="btn xs" type="button">派 agy</button>
            <button id="btnHeavyTaskSendAsIs" class="btn xs ghost" type="button">就这样发</button>
          </span>
        </div>
        <div id="queueVoiceNotice" class="queue-voice-banner" style="display:none;" role="status" aria-live="polite"></div>
        <div id="queueScheduleBar" class="queue-schedule-bar">
          <div class="queue-schedule-mode-row">
            <span class="card-meta">发送时间</span>
            <div class="queue-schedule-seg" role="radiogroup" aria-label="发送时间模式">
              <button type="button" id="btnScheduleModeNow" class="queue-sched-btn active" data-sched-mode="now" role="radio" aria-checked="true">立即发送</button>
              <button type="button" id="btnScheduleModeLater" class="queue-sched-btn" data-sched-mode="scheduled" role="radio" aria-checked="false">定时发送</button>
            </div>
            <span id="queueScheduleLimitHint" class="card-meta queue-sched-limit-hint" style="display:none;"></span>
            <div id="queueSchedulePickerWrap" class="queue-schedule-dt-picker" style="display:none;">
              <div class="gc-dt-picker" data-dt-picker="queueSchedule">
                <input id="queueScheduleText" class="gc-dt-input" type="text" autocomplete="off" spellcheck="false" placeholder="YYYY-MM-DD HH:mm:ss" aria-label="输入或选择定时发送日期与时间（24小时制，精确到秒）" />
                <button type="button" id="queueScheduleToggleBtn" class="gc-dt-trigger" aria-haspopup="dialog" aria-expanded="false" aria-label="打开日历和时间选择器" title="选择日期与时间">
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="12" height="11" rx="2"/><path d="M5.5 1.75v2.5M10.5 1.75v2.5M2 6.5h12"/></svg>
                </button>
                <div id="queueSchedulePopover" class="gc-dt-popover" role="dialog" aria-label="选择日期与时间" hidden></div>
              </div>
              <input id="queueScheduleInput" type="hidden" />
            </div>
          </div>
        </div>
        <div class="unified-composer-footer">
          <div class="unified-composer-footer-left">
            <button id="btnAddQueueImages" class="btn xs" type="button" style="display:inline-flex;align-items:center;gap:4px;" title="选择或追加附件：图片直接发送；文本类文件（txt/md/json/csv/代码等，单文件 ≤512 KB）随消息附上；PDF/Office/压缩包暂不支持" aria-label="添加附件（图片 / 文件）">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>
              <span>附件</span>
            </button>
            <button id="btnQueueVoice" class="btn xs voice-mic-btn" type="button" aria-pressed="false" aria-label="语音输入" title="本地语音转文字（不上传录音）· 兜底快捷键：Mac 连按两下 Fn / Windows Win+H">
              <svg class="voice-mic-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>
              <span id="btnQueueVoiceLabel" class="voice-mic-lbl">语音</span>
            </button>
            <input id="queueImageFileInput" type="file" multiple style="display:none;" />
            <div id="queueVoiceInlineBar" class="queue-voice-inline-pill" style="display:none;" role="status" aria-live="polite"></div>
            <label class="btn xs" style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;user-select:none;" title="勾选后提示 Gemini 直接回答，不调用 MCP 工具（纯聊天省额度）">
              <input id="chkQueueSkipMcp" type="checkbox" style="margin:0;width:12px;height:12px;" />
              <span>不带 MCP</span>
            </label>
            <span id="queueImageCountHint" class="card-meta" style="display:none;"></span>
          </div>
          <div class="unified-composer-footer-right">
            <div id="queueChannelSwitch" class="queue-channel-seg" role="group" aria-label="发送通道">
              <button type="button" class="queue-ch-btn active" data-queue-channel="app" title="发送到桌面端 Gemini.app"><span id="qchDotApp" class="qch-dot" aria-hidden="true"></span>Gemini.app</button>
              <button type="button" class="queue-ch-btn" data-queue-channel="web" title="通过 Chrome 扩展直接发往 gemini.google.com（不唤起 Gemini.app）"><span id="qchDotWeb" class="qch-dot" aria-hidden="true"></span>网页版</button>
            </div>
            <button id="btnAddQueueSingle" class="btn ok sm" style="display:inline-flex; align-items:center; justify-content:center; gap:6px; padding:6px 14px;" type="button">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
              <span id="btnAddQueueLabel">发送到 Gemini · ↵</span>
            </button>
          </div>
        </div>
      </div>
    </div>
    <div id="researchJobsQueueSlot"></div>
    <div class="queue-subtabs-row">
      <div class="queue-subtabs" role="tablist" aria-label="队列分类">
        <button id="queueTabPending" class="queue-subtab active" type="button" role="tab" aria-selected="true">待发送<span id="queueTabPendingCount" class="queue-subtab-count"></span></button>
        <button id="queueTabDone" class="queue-subtab" type="button" role="tab" aria-selected="false">已完成<span id="queueTabDoneCount" class="queue-subtab-count"></span></button>
      </div>
      <button id="btnClearSentQueue" class="btn xs" type="button" style="display:none;flex-shrink:0;" title="清掉已完成列表里的记录">清理已完成</button>
    </div>
    <div id="queueList"></div>
  </section>

  <!-- TAB 3.5: CHANGES, INLINE DIFF & SNAPSHOTS -->
  <section id="view-changes" class="view">
    <div class="ws-bar ws-bar-inline" aria-label="工作区与外部同步状态">
      <div class="ws-bar-left">
        <div class="ws-switch-wrap">
          <button id="btnWsSwitch" class="ws-btn" type="button" title="点击切换本地活跃工作区">
            <span id="wsCurrentName">未绑定工作区 ▾</span>
          </button>
          <div id="wsPopover" class="ws-popover" role="dialog" aria-label="切换本地工作区"></div>
        </div>
        <span id="wsBranchLabel" class="ws-branch"></span>
        <button id="wsDirtyBadge" class="ws-dirty-pill clean" type="button" title="还没提交的改动文件数 · 点击查看">±0</button>
      </div>
    </div>
    <div id="changesHeaderBar" class="changes-header-bar">
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
        <span id="changesSummaryText" class="card-meta" style="font-size:12.5px;">改了 0 个文件</span>
      </div>
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
        <button id="btnReviewDiffGemini" class="btn xs primary" type="button" title="把这次改动发给 Gemini，让它帮你检查有没有问题">让 AI 检查改动</button>
        <button id="btnCommitChanges" class="btn xs ok" type="button" title="把改动提交成一个版本并自动推送到远程仓库">提交并推送</button>
        <details class="more-menu" style="position:relative;">
          <summary class="btn xs" title="回滚、存档点与交给其他 AI">回滚 / 存档 ▾</summary>
          <div class="more-popover" style="top:calc(100% + 6px); bottom:auto; right:0; min-width:250px; padding:10px; gap:8px;">
            <label class="card-meta" for="checkpointSelect">本轮修改前快照</label>
            <select id="checkpointSelect" style="font-size:12px;width:100%;" aria-label="选择本轮修改前快照"></select>
            <button id="btnRollbackTurn" class="more-item danger" type="button" title="把这一轮改过的文件恢复到修改前的样子">回滚本轮改动</button>
            <div class="more-sep"></div>
            <button id="btnCreateWsCheckpoint" class="more-item" type="button" title="把当前代码存成一个存档点，之后可随时恢复到现在">打存档点</button>
            <label class="card-meta" for="wsCheckpointSelect">已有存档点</label>
            <select id="wsCheckpointSelect" style="font-size:12px;width:100%;" aria-label="选择存档点"></select>
            <button id="btnRollbackWsCheckpoint" class="more-item danger" type="button" title="恢复到该存档点（恢复前会自动先存一个安全存档），并新开会话接着做">回滚到存档点并新开会话</button>
            <div class="more-sep"></div>
            <button id="btnOpenHandoff" class="more-item" type="button" title="把当前进度写成交接文件，交给 agy / Claude Code / Codex 接着做。场景：Gemini 干到一半想换工具继续">交给其他 AI 继续</button>
            <button id="btnRefreshChanges" class="more-item" type="button">刷新改动列表</button>
          </div>
        </details>
      </div>
    </div>
    <div id="changesFileList" class="changes-file-list"></div>
  </section>

  <!-- TAB 4: MERMAID / LATEX PREVIEW + CLIPBOARD + PDF / PNG / SVG EXPORT -->
  <section id="view-preview" class="view">
    <div class="toolbar">
      <button id="btnOpenPreviewFile" class="btn preview-file-btn" type="button" title="打开本地文件（Markdown / 文本 / 代码等）立即预览">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
        <span>打开文件</span>
      </button>
      <input id="previewFileInput" type="file" multiple style="display:none;" />
      <span id="previewEmptyHint" class="preview-empty-hint">或直接拖入文档预览</span>
      <select id="exportSelect" class="preview-file-select" style="display:none;" aria-label="切换当前预览文件">
        <option value="">切换文件…</option>
      </select>
      <span class="preview-toolbar-spacer" aria-hidden="true"></span>
      <button id="btnReadClipboard" class="btn ok" type="button" title="读取剪贴板内容并预览">读剪贴板</button>
      <details class="more-menu" style="position:relative;">
        <summary class="btn" type="button">导出 ▾</summary>
        <div class="more-popover" style="top:calc(100% + 6px); bottom:auto; right:0; min-width:168px;">
          <button id="btnExportPdf" class="more-item" type="button">导出 PDF</button>
          <button id="btnExportPng" class="more-item" type="button">导出长图</button>
          <button id="btnExportSvg" class="more-item" type="button">导出 SVG</button>
          <button id="btnExportBundle" class="more-item" type="button">导出归档包</button>
          <div class="more-sep"></div>
          <button id="btnCopyMd" class="more-item" type="button">复制 MD</button>
        </div>
      </details>
      <details class="more-menu" style="position:relative;">
        <summary class="btn" type="button">更多</summary>
        <div class="more-popover" style="top:calc(100% + 6px); bottom:auto; right:0; min-width:168px;">
          <button id="btnTogglePreviewOutline" class="more-item" type="button" title="展开或隐藏右侧大纲导航">大纲</button>
          <button id="btnSaveResearchNote" class="more-item" type="button" title="把调研结论（预览区或剪贴板）存成工作区的调研笔记，并复制给其他 AI 直读的指令">存调研笔记</button>
          <button id="btnAppendResearchNote" class="more-item" type="button">追加到调研笔记</button>
          <div class="more-sep"></div>
          <button id="btnCleanMd" class="more-item" type="button">清洗格式</button>
          <button id="btnCopyWordMath" class="more-item" type="button">复制 Word 公式</button>
          <button id="btnDeepResearch" class="more-item" type="button">提取研究摘要</button>
        </div>
      </details>
    </div>
    <div id="deepResearchPanel" class="research-panel" style="display:none;"></div>
    <div class="preview-layout">
      <div id="previewSplit" class="preview-split" data-pane-mode="split">
        <div class="preview-pane preview-pane-left">
          <textarea id="mdInput" placeholder="输入或粘贴包含 Mermaid 图表、LaTeX 公式（$...$ / $$...$$）的 Markdown，右侧将自动实时渲染…"># 示例预览

公式测试：$$E = mc^2, \\quad \\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}$$

\`\`\`mermaid
flowchart LR
  A[Gemini.app] -->|MCP Tools| B[(本地数据库)]
  B -->|实时同步| C[本地协作面板 / 菜单栏浮窗]
  C -->|googlegemini://| A
\`\`\`
</textarea>
        </div>
        <div id="previewSplitter" class="preview-splitter" role="separator" aria-orientation="vertical" title="拖动调整左右比例（双击恢复 50/50）">
          <button id="btnHidePreviewLeft" class="preview-split-arrow" type="button" title="隐藏左侧输入框" aria-label="隐藏左侧输入框">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>
          </button>
          <button id="btnHidePreviewRight" class="preview-split-arrow" type="button" title="隐藏右侧展示框" aria-label="隐藏右侧展示框">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
          </button>
        </div>
        <div class="preview-pane preview-pane-right">
          <div id="mdOutput" class="preview-box"></div>
        </div>
      </div>
      <aside id="previewOutline" class="preview-outline is-collapsed" aria-label="时间轴与大纲导航"></aside>
    </div>
  </section>

  <!-- TAB: MCP SERVICE, STATUS, TOOLS, TUNNEL, PIN GATE & REVERSE RESEARCH BRIDGE -->
  <section id="view-mcp" class="view">
    <!-- 顶部状态摘要卡：主结论一眼明确 + 次级通道行 -->
    <div class="mcp-hero-summary" id="mcpHeroSummary">
      <div class="mcp-hero-main">
        <div class="mcp-hero-lead">
          <span id="mcpHeroIndicator" class="mcp-hero-indicator is-off" aria-hidden="true"></span>
          <div class="mcp-hero-copy">
            <div id="mcpPlainStatus" class="mcp-hero-title">检测中…</div>
            <div id="mcpHeroSubtitle" class="mcp-hero-sub" hidden></div>
          </div>
        </div>
        <div class="mcp-status-strip-actions">
          <button id="btnRefreshMcpTab" class="btn xs mcp-icon-btn" type="button" aria-label="刷新状态" title="刷新本地 MCP 服务、公网隧道与工具目录状态">↻ 刷新</button>
          <button id="btnHudEstop" class="estop-btn" type="button" title="冻结所有写入与命令工具，并向运行中的 shell 发送 SIGINT">急停</button>
        </div>
      </div>
    </div>

    <!-- 1. 协同与扩展（分组容器） -->
    <section class="mcp-section-box" aria-labelledby="mcpSecTitleCollab">
      <div class="mcp-section-head">
        <div class="mcp-section-head-main">
          <h2 id="mcpSecTitleCollab" class="mcp-section-title">协同与扩展</h2>
        </div>
        <button type="button" class="mcp-collab-fold-btn" id="btnMcpCollabFold" aria-expanded="true" aria-label="折叠或展开协同与扩展" title="折叠或展开协同与扩展">
          <span class="mcp-collab-fold-caret" aria-hidden="true">▾</span>
        </button>
      </div>

      <div class="mcp-group mcp-collab-card" id="mcpCollabCard">
        <div class="mcp-collab-head" id="mcpCollabHead">
          <div class="mcp-seg-control" id="mcpCollabSegControl" role="tablist" aria-label="协同与扩展功能切换">
            <button type="button" class="mcp-seg-btn is-active" role="tab" aria-selected="true" data-collab-tab="agents" id="mcpCollabTabAgents">
              <span class="mcp-tab-ico is-blue mcp-ico-anim mcp-anim-screen" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect class="ico-p1" x="3" y="4" width="18" height="12" rx="2"/><line class="ico-p2" x1="2" y1="20" x2="22" y2="20"/></svg></span>
              <span>派单给本机 AI</span>
              <span id="localAgentsSummaryMeta" class="mcp-seg-badge">检测中</span>
            </button>
            <button type="button" class="mcp-seg-btn" role="tab" aria-selected="false" data-collab-tab="research" id="mcpCollabTabResearch">
              <span id="researchTabDot" class="mcp-seg-dot" aria-hidden="true"></span>
              <span class="mcp-tab-ico is-purple mcp-ico-anim mcp-anim-search" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle class="ico-p1" cx="11" cy="11" r="7"/><line class="ico-p2" x1="21" y1="21" x2="16.65" y2="16.65"/></svg></span>
              <span>交给 Gemini 查资料</span>
            </button>
            <button type="button" class="mcp-seg-btn" role="tab" aria-selected="false" data-collab-tab="hub" id="mcpCollabTabHub">
              <span class="mcp-tab-ico is-green mcp-ico-anim mcp-anim-plug" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path class="ico-p1" d="M12 2v6"/><path class="ico-p2" d="M8 8h8v3a4 4 0 0 1-8 0V8z"/><path class="ico-p3" d="M12 15v7"/></svg></span>
              <span>外部 MCP 代理</span>
              <span id="mcpHubSummaryMeta" class="mcp-seg-badge">未接入</span>
            </button>
          </div>
        </div>

        <div class="mcp-collab-body">
          <!-- Pane 1: 派单给本机 AI -->
          <div class="mcp-collab-pane is-active" role="tabpanel" data-collab-pane="agents" id="mcpCollabPaneAgents">
            <div class="agent-list-bar">
              <div class="agent-list-bar-left">
                <span class="agent-list-eyebrow">本机可执行 AI</span>
                <button id="btnLocalAgentsHelp" class="agent-help-btn" type="button" aria-expanded="false" aria-label="查看派单说明" title="查看派单原理说明">?</button>
                <span id="localAgentsScanStatus" class="agent-scan-status is-inline"></span>
              </div>
              <div class="mcp-subcard-actions">
                <button id="btnLocalAgentsProbe" class="btn xs" type="button" title="仅手动点击触发：对已开启的命令行 AI 跑一条无害的「只回复 OK」连通性测试">一键探活</button>
                <button id="btnLocalAgentsRefresh" class="btn xs primary" type="button" title="重新扫描本机已安装的 Top 18 CLI 与 Top 20 桌面端（与额度页共用同一套扫描）">↻ 重新检测</button>
              </div>
            </div>
            <div id="localAgentsHelpNote" class="agent-link-note" hidden>手机 / 平板 / 网页 / 桌面端 / CLI 等任意接入本 MCP 的 Agent 均可指挥派单（指挥端本身无需 CLI/CDP）；下方列表是这台电脑上负责干活的本机 AI（需具备 CLI 或桌面 CDP 可控通道），开关仅控制其能否被派活（查看额度请在「额度 → 管理模型」勾选）。</div>
            <div id="localAgentsRoot"><div class="card-meta">正在检测本机已安装的 AI 工具…</div></div>
          </div>

          <!-- Pane 2: 交给 Gemini 查资料 -->
          <div class="mcp-collab-pane" role="tabpanel" data-collab-pane="research" id="mcpCollabPaneResearch" hidden>
            <div class="agent-list-bar">
              <div class="agent-list-bar-left">
                <span class="agent-list-eyebrow">跨模型省额度查资料</span>
                <span id="researchScanStatus" class="card-meta"></span>
              </div>
              <div class="mcp-subcard-actions">
                <button id="btnRefreshResearchBridge" class="btn xs ghost" type="button" title="刷新调研状态">↻ 刷新</button>
              </div>
            </div>
            <div id="researchBridgeRoot"><div class="card-meta">读取调研状态…</div></div>
          </div>

          <!-- Pane 3: 外部 MCP 代理 -->
          <div class="mcp-collab-pane" role="tabpanel" data-collab-pane="hub" id="mcpCollabPaneHub" hidden>
            <div class="mcp-flat-card">
              <div class="mcp-flat-head">
                <strong class="mcp-subcard-title">已接入服务</strong>
                <div class="mcp-subcard-actions">
                  <button id="btnOpenMcpHubAddModal" class="btn xs primary" type="button">＋ 添加外部 MCP</button>
                  <button id="btnMcpHubScanImport" class="btn xs" type="button" title="扫描并导入 Antigravity、Claude Desktop、Cursor、Codex 本机已配置的 MCP">导入本机 IDE</button>
                  <button id="btnMcpHubRefresh" class="btn xs ghost" type="button" title="刷新配置（保存于 ~/.chouchoupaw/mcp-hub.json，热生效免重连）">↻</button>
                </div>
              </div>
              <div class="mcp-flat-hint">导入本机来源：Antigravity / Claude Desktop / Cursor / Codex 配置。添加后无需重连，在 Gemini 对话中直接提服务名或相关能力即可自动按需调用。</div>
              <div id="mcpHubServersList" class="mcp-flat-list">
                <div class="mcp-flat-empty">正在读取已配置的外部服务…</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 2. 执行过程（分组容器） -->
    <section class="mcp-section-box" aria-labelledby="mcpSecTitleExec">
      <div class="mcp-section-head">
        <div class="mcp-section-head-main">
          <h2 id="mcpSecTitleExec" class="mcp-section-title">执行过程</h2>
        </div>
      </div>

      <div class="mcp-group mcp-inset-group">
        <details class="settings-advanced-details mcp-fold mcp-run-card" id="mcpFoldTools">
          <summary class="settings-advanced-summary mcp-run-head" title="展开查看近 5 分钟的 MCP 工具执行轨迹与耗时">
            <div class="mcp-status-strip-main">
              <span class="mcp-row-ico is-blue mcp-ico-anim mcp-anim-pulse" aria-hidden="true">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline class="ico-pulse-line" points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
              </span>
              <div class="mcp-row-copy">
                <span class="mcp-row-title">实时调用记录</span>
              </div>
            </div>
            <span class="mcp-run-head-right">
              <span id="mcpToolsCountMeta" class="mcp-row-value">近 5 分钟 · 0 条</span>
              <button id="btnOpenAuditModal" class="btn xs" type="button" title="查看 AI 调用工具的完整记录、文件快照与诊断日志">审计台</button>
              <span class="mcp-row-chevron mcp-fold-chevron" aria-hidden="true">›</span>
            </span>
          </summary>
          <div class="settings-advanced-body mcp-fold-inner">
            <div class="mcp-fold-status-bar">
              <span class="mcp-readonly-status" aria-live="polite">
                <span id="hudStatusDot" class="hud-dot"></span>
                <span id="hudTickerText" class="hud-ticker-text">MCP 工具空闲</span>
              </span>
            </div>
            <div id="hudDrawerTools" class="mcp-tools-list"></div>
          </div>
        </details>
      </div>
    </section>

    <!-- 3. 服务与安全配置（单一分组列表：工具与能力 + MCP 名称 + 可折叠网络连接） -->
    <section class="mcp-section-box" aria-labelledby="mcpSecTitleConfig">
      <div class="mcp-section-head">
        <div class="mcp-section-head-main">
          <h2 id="mcpSecTitleConfig" class="mcp-section-title">服务与安全配置</h2>
        </div>
      </div>

      <div class="mcp-group mcp-inset-group">
        <!-- Row 1: 工具与能力 -->
        <button type="button" id="btnOpenToolCatalogDrawer" class="mcp-tool-entry-row mcp-list-row is-nav" aria-haspopup="dialog" aria-controls="toolCatalogDrawer" aria-expanded="false" title="浏览内置工具权限、参数与核心门面清单">
          <div class="mcp-row-lead">
            <span class="mcp-row-ico is-orange mcp-ico-anim mcp-anim-briefcase" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect class="ico-p1" x="3" y="7" width="18" height="13" rx="2"/><path class="ico-p2" d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line class="ico-p3" x1="3" y1="13" x2="21" y2="13"/></svg>
            </span>
            <div class="mcp-row-copy">
              <span class="mcp-row-title">工具与能力</span>
              <span id="toolCatalogEntryMeta" class="mcp-row-sub" hidden>工具加载中…</span>
            </div>
          </div>
          <span class="mcp-tool-entry-right">
            <span id="toolCatalogEntryCount" class="mcp-tool-entry-count"></span>
            <span class="mcp-tool-entry-chevron" aria-hidden="true">›</span>
          </span>
        </button>

        <!-- Row 2: 本机 MCP 名称 -->
        <div class="mcp-settings-row mcp-name-row" id="mcpRowIdentity" title="多台电脑都装了 cooperation 时，用这个名字区分是哪台；@提及和外部 AI 连接时显示这个名字。改完立即生效。">
          <div class="mcp-settings-row-main mcp-row-lead">
            <span class="mcp-row-ico is-purple mcp-ico-anim mcp-anim-tag" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path class="ico-p1" d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line class="ico-p2" x1="7" y1="7" x2="7.01" y2="7"/></svg>
            </span>
            <div class="mcp-row-copy">
              <span class="mcp-row-title">本机 MCP 名称</span>
              <span id="mcpServerNameHint" class="mcp-settings-row-sub" hidden>多台电脑都装了 cooperation 时，用这个名字区分是哪台；@提及和外部 AI 连接时显示这个名字。改完立即生效。</span>
            </div>
          </div>
          <div class="mcp-settings-row-right" id="mcpIdentityRoot">
            <span id="mcpServerNameSavedFeedback" class="mcp-inline-saved-tag" role="status" aria-live="polite" hidden>✓ 已生效</span>
            <button type="button" id="mcpServerNameDisplayBtn" class="mcp-inline-edit-btn mcp-name-field-btn" title="点击编辑本机 MCP 名称" aria-label="编辑本机 MCP 名称">
              <span id="mcpServerNameBadge" class="mcp-name-field-value">mac-mcp-server</span>
              <span class="mcp-inline-edit-affordance" aria-hidden="true">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
                <span>编辑</span>
              </span>
            </button>
            <div id="mcpServerNameEditWrap" class="mcp-inline-edit-wrap" hidden>
              <input id="mcpServerNameInput" type="text" maxlength="80" placeholder="例如：MacBook-Coding" aria-label="本机 MCP 名称" />
              <button id="btnSaveMcpServerName" class="btn xs primary" type="button">保存</button>
              <button id="btnResetMcpServerName" class="btn xs ghost" type="button" title="恢复默认名称">恢复默认</button>
              <button id="btnCancelMcpServerName" class="btn xs ghost" type="button">取消</button>
            </div>
          </div>
        </div>

        <!-- Row 3: 网络连接（默认折叠，点击展开 5 种通道配置） -->
        <details class="mcp-net-fold" id="mcpNetFold">
          <summary class="mcp-net-fold-summary" title="展开选择或切换远程访问通道（Tailscale / Cloudflare / ngrok / 自定义 / 关闭）">
            <div class="mcp-row-lead">
              <span class="mcp-row-ico is-green mcp-ico-anim mcp-anim-globe" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle class="ico-p1" cx="12" cy="12" r="9"/><line class="ico-p2" x1="3" y1="12" x2="21" y2="12"/><path class="ico-p3" d="M12 3a15 15 0 0 1 4 9 15 15 0 0 1-4 9 15 15 0 0 1-4-9 15 15 0 0 1 4-9z"/></svg>
              </span>
              <span class="mcp-row-title">网络连接</span>
            </div>
            <span class="mcp-tool-entry-right">
              <span id="mcpNetFoldSummaryMeta" class="mcp-row-value">展开配置</span>
              <span class="mcp-row-chevron mcp-fold-chevron" aria-hidden="true">›</span>
            </span>
          </summary>
          <div class="mcp-net-panel" id="mcpTunnelInlineCard">
            <div id="tunnelSelectorRoot"><div class="card-meta">正在检测隧道状态…</div></div>
          </div>
        </details>
      </div>
    </section>

    <!-- Lightweight Popover: Agent 登录 / 配置引导 -->
    <div id="agentLoginPopover" class="agent-login-popover" role="dialog" aria-modal="false" hidden></div>
  </section>

  <!-- CENTERED MAGPIE-STYLE SETTINGS MODAL -->
</main>
  </div>
</div>
<div id="sidebarContextMenu" class="sidebar-ctx-menu" role="menu" hidden></div>

<dialog id="settingsDialog" class="sheet-dialog settings-split-dialog magpie-settings-dialog" aria-label="设置">
  <div class="magpie-modal-shell">
    <aside class="magpie-modal-sidebar">
      <div class="magpie-modal-sidebar-head">设置</div>
      <nav id="sidebarSettingsDrawer" class="magpie-modal-nav" role="tablist" aria-label="设置分类">
        <button type="button" class="settings-nav-item active" data-settings-tab="general" role="tab" aria-selected="true">
          <span class="sidebar-nav-ico" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg></span>
          <span class="sidebar-nav-label">常规</span>
        </button>
        <button type="button" class="settings-nav-item" data-settings-tab="quota_notify" role="tab" aria-selected="false">
          <span class="sidebar-nav-ico" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg></span>
          <span class="sidebar-nav-label">额度与通知</span>
        </button>
        <button type="button" class="settings-nav-item" data-settings-tab="network" role="tab" aria-selected="false">
          <span class="sidebar-nav-ico" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg></span>
          <span class="sidebar-nav-label">网络与共享</span>
        </button>
        <button type="button" class="settings-nav-item" data-settings-tab="mcp_tools" role="tab" aria-selected="false">
          <span class="sidebar-nav-ico" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg></span>
          <span class="sidebar-nav-label">MCP 与工具</span>
        </button>
        <button type="button" class="settings-nav-item" data-settings-tab="privacy" role="tab" aria-selected="false">
          <span class="sidebar-nav-ico" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg></span>
          <span class="sidebar-nav-label">隐私与安全</span>
        </button>
        <button type="button" class="settings-nav-item" data-settings-tab="backup" role="tab" aria-selected="false">
          <span class="sidebar-nav-ico" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg></span>
          <span class="sidebar-nav-label">数据与备份</span>
        </button>
        <button type="button" class="settings-nav-item" data-settings-tab="shortcuts" role="tab" aria-selected="false">
          <span class="sidebar-nav-ico" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M6 8h.01M10 8h.01M14 8h.01M18 8h.01M8 12h.01M12 12h.01M16 12h.01M7 16h10"/></svg></span>
          <span class="sidebar-nav-label">快捷键</span>
        </button>
        <button type="button" class="settings-nav-item" data-settings-tab="about" role="tab" aria-selected="false">
          <span class="sidebar-nav-ico" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg></span>
          <span class="sidebar-nav-label">关于</span>
          <span id="settingsAboutUpdateDot" class="update-blue-dot" style="display:none;" title="有新版本可更新" aria-label="有新版本可更新"></span>
        </button>
      </nav>
    </aside>
    <section id="view-settings" class="settings-page-view magpie-modal-main" aria-label="设置">
      <div class="settings-page-wrap">
        <div class="settings-page-head">
          <div class="settings-page-title-row">
            <h2 id="settingsPageCategoryTitle" class="settings-page-title">常规</h2>
            <span id="settingsSavedHint" class="settings-saved-hint" aria-live="polite" hidden>已保存</span>
          </div>
          <div class="magpie-modal-head-right">
            <div class="settings-search-box">
              <svg class="settings-search-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              <input id="settingsSearchInput" type="search" autocomplete="off" spellcheck="false" placeholder="搜索设置项…" aria-label="搜索设置项" />
              <button id="btnClearSettingsSearch" type="button" class="settings-search-clear" aria-label="清空设置搜索" hidden>×</button>
            </div>
            <button id="btnCloseSettingsDialog" type="button" class="magpie-modal-close" aria-label="关闭设置" title="关闭 (Esc)">×</button>
          </div>
        </div>

      <div id="settingsSearchResults" class="settings-search-results" hidden></div>

      <div id="settingsPaneScroll" class="settings-pane-scroll">
        <!-- CATEGORY 1: 常规 -->
        <section class="settings-pane active" data-settings-pane="general" role="tabpanel">
          <div class="settings-group-title">外观与视图</div>
          <div class="settings-group">
            <div class="settings-row" id="settingsRowAppearance">
              <div class="settings-row-info">
                <div class="settings-row-label">外观 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc" id="themeModeDesc">在跟随系统、浅色与深色之间切换，与顶栏快捷入口实时同步。</div>
              </div>
              <div class="settings-row-actions">
                <div class="style-seg" role="group" aria-label="外观模式">
                  <button type="button" class="style-seg-btn" data-theme-mode="system">跟随系统</button>
                  <button type="button" class="style-seg-btn" data-theme-mode="light">浅色</button>
                  <button type="button" class="style-seg-btn" data-theme-mode="dark">深色</button>
                </div>
                <button id="btnToggleTheme" type="button" style="display:none;" aria-hidden="true"></button>
              </div>
            </div>
            <div class="settings-row" id="settingsRowStyle">
              <div class="settings-row-info">
                <div class="settings-row-label">美学风格 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">宋代美学与水墨风自由切换。</div>
              </div>
              <div class="settings-row-actions">
                <div class="style-seg" role="group" aria-label="美学风格选择">
                  <button id="btnStyleSong" class="style-seg-btn" type="button">宋代美学</button>
                  <button id="btnStyleInk" class="style-seg-btn" type="button">水墨风</button>
                </div>
              </div>
            </div>
            <div class="settings-row" id="settingsRowAccent">
              <div class="settings-row-info">
                <div class="settings-row-label">强调色 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">用于侧边栏选中态、按钮与高亮提示。</div>
              </div>
              <div class="settings-row-actions">
                <div class="accent-dots" role="group" aria-label="强调色">
                  <button type="button" class="accent-dot active" data-accent="default" title="默认" aria-label="默认强调色"></button>
                  <button type="button" class="accent-dot" data-accent="indigo" style="--dot-c:#4F46E5;" title="靛蓝" aria-label="靛蓝"></button>
                  <button type="button" class="accent-dot" data-accent="blue" style="--dot-c:#2563EB;" title="钴蓝" aria-label="钴蓝"></button>
                  <button type="button" class="accent-dot" data-accent="emerald" style="--dot-c:#059669;" title="青翠" aria-label="青翠"></button>
                  <button type="button" class="accent-dot" data-accent="violet" style="--dot-c:#7C3AED;" title="紫罗兰" aria-label="紫罗兰"></button>
                  <button type="button" class="accent-dot" data-accent="crimson" style="--dot-c:#DC2626;" title="朱砂" aria-label="朱砂"></button>
                </div>
              </div>
            </div>
            <div class="settings-row" id="settingsRowFontSize">
              <div class="settings-row-info">
                <div class="settings-row-label">文字大小 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">调整界面整体字号比例。</div>
              </div>
              <div class="settings-row-actions">
                <div class="style-seg" role="group" aria-label="文字大小">
                  <button type="button" class="style-seg-btn active" data-font-scale="100">100%</button>
                  <button type="button" class="style-seg-btn" data-font-scale="110">110%</button>
                  <button type="button" class="style-seg-btn" data-font-scale="115">115%</button>
                  <button type="button" class="style-seg-btn" data-font-scale="120">120%</button>
                  <button type="button" class="style-seg-btn" data-font-scale="125">125%</button>
                  <button type="button" class="style-seg-btn" data-font-scale="150">150%</button>
                </div>
              </div>
            </div>
            <div class="settings-row" id="settingsRowMountain">
              <div class="settings-row-info">
                <div class="settings-row-label">背景意境画卷 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc" id="ornamentDesc">深色模式下显示水墨 / 宋韵背景画卷。</div>
              </div>
              <div class="settings-row-actions">
                <button id="btnToggleMountain" class="btn xs" type="button">当前：已关闭</button>
              </div>
            </div>
            <div class="settings-row" id="settingsRowCompact">
              <div class="settings-row-info">
                <div class="settings-row-label">列表密度 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">卡片模式或紧凑单行模式。</div>
              </div>
              <div class="settings-row-actions">
                <button id="btnToggleCompact" class="btn xs" type="button">当前：卡片模式</button>
              </div>
            </div>
            <div class="settings-row" id="settingsRowReducedMotion">
              <div class="settings-row-info">
                <div class="settings-row-label">减弱动态效果 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">开启后，侧边栏展开/折叠与拖拽落位降为直接切换。</div>
              </div>
              <div class="settings-row-actions">
                <div class="style-seg" role="group" aria-label="减弱动态效果">
                  <button type="button" class="style-seg-btn active" data-reduced-motion="0">关闭</button>
                  <button type="button" class="style-seg-btn" data-reduced-motion="1">开启</button>
                </div>
              </div>
            </div>
            <div class="settings-row" id="settingsRowLanguage">
              <div class="settings-row-info">
                <div class="settings-row-label">语言 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">在简体中文与 English 之间实时切换界面文案。</div>
              </div>
              <div class="settings-row-actions">
                <div class="style-seg" role="group" aria-label="界面语言">
                  <button id="btnLangZh" class="style-seg-btn active" type="button">中文</button>
                  <button id="btnLangEn" class="style-seg-btn" type="button">English</button>
                </div>
              </div>
            </div>
          </div>

          <div id="settingsNativeDesktopSection" style="display:none;">
            <div class="settings-group-title">窗口与系统</div>
            <div class="settings-group">
              <div class="settings-row">
                <div class="settings-row-info">
                  <div class="settings-row-label">窗口始终置顶 <span class="settings-eff-tag">立即生效</span></div>
                  <div class="settings-row-desc">让协作浮窗保持在其他应用窗口上方，方便边写边发。</div>
                </div>
                <div class="settings-row-actions">
                  <label class="hig-switch" aria-label="窗口始终置顶">
                    <input id="chkNativePinOnTop" type="checkbox" />
                    <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
                  </label>
                </div>
              </div>
              <div class="settings-row">
                <div class="settings-row-info">
                  <div class="settings-row-label">在 Dock 中显示图标 <span class="settings-eff-tag">立即生效</span></div>
                  <div class="settings-row-desc">关闭时仅常驻顶部菜单栏，界面更简洁。</div>
                </div>
                <div class="settings-row-actions">
                  <label class="hig-switch" aria-label="在 Dock 中显示图标">
                    <input id="chkNativeShowDock" type="checkbox" />
                    <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
                  </label>
                </div>
              </div>
              <div class="settings-row">
                <div class="settings-row-info">
                  <div class="settings-row-label">开机自动启动 <span class="settings-eff-tag">下次登录生效</span></div>
                  <div class="settings-row-desc">登录 macOS 时自动在后台启动菜单栏服务。</div>
                </div>
                <div class="settings-row-actions">
                  <label class="hig-switch" aria-label="开机自动启动">
                    <input id="chkNativeLaunchAtLogin" type="checkbox" />
                    <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
                  </label>
                </div>
              </div>
              <div class="settings-row" id="settingsRowAxPermission">
                <div class="settings-row-info">
                  <div class="settings-row-label" style="display:inline-flex;align-items:center;gap:6px;">
                    <span>辅助功能权限</span>
                    <span id="settingsNativeAxBadge" class="tag-quiet">检测中…</span>
                  </div>
                  <div class="settings-row-desc">用于自动同步 Gemini 会话列表、读取官方额度与后台静默发送。</div>
                </div>
                <div class="settings-row-actions">
                  <button id="btnSettingsOpenAx" class="btn xs" type="button">权限设置</button>
                </div>
              </div>
              <div class="settings-row">
                <div class="settings-row-info">
                  <div class="settings-row-label">自动检查应用更新 <span class="settings-eff-tag">立即生效</span></div>
                  <div class="settings-row-desc">启动后每天自动检查新版本，有更新会提醒你一键升级。</div>
                </div>
                <div class="settings-row-actions">
                  <label class="hig-switch" aria-label="开启自动检查应用更新">
                    <input id="chkAutoCheckUpdates" type="checkbox" checked />
                    <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
                  </label>
                </div>
              </div>
            </div>
          </div>

          <div class="settings-group-title" style="display:flex;align-items:center;justify-content:space-between;padding-right:4px;">
            <span>显示哪些功能与侧边栏</span>
            <span id="mcpFeatureStateBadge" class="tag-quiet">已关闭</span>
          </div>
          <div class="settings-group" id="settingsRowShowFeatures">
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">任务队列 <span class="settings-eff-tag">核心页</span></div>
                <div class="settings-row-desc">在「队列」标签给 Gemini.app 排队派发多条任务；核心入口默认保留。</div>
              </div>
              <div class="settings-row-actions">
                <label class="hig-switch" aria-label="任务队列">
                  <input id="chkQueueEnabled" type="checkbox" checked />
                  <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
                </label>
              </div>
            </div>
            <div class="settings-row has-visible-sub" id="rowNewsEnabled">
              <div class="settings-row-info">
                <div class="settings-row-label">资讯热点 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">在「热点」标签看今日 AI 精华与大厂动态；不用可关，关后隐藏该标签、不再抓取。</div>
              </div>
              <div class="settings-row-actions">
                <label class="hig-switch" aria-label="资讯热点">
                  <input id="chkNewsEnabled" type="checkbox" checked />
                  <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
                </label>
              </div>
            </div>
            <div class="settings-row settings-sub-row" id="rowNewsExtraSources">
              <div class="settings-row-info">
                <div class="settings-row-label">GitHub 与开发者论坛</div>
                <div class="settings-row-desc">默认关闭以减少噪音；开启后在「热点」中显示 GitHub 仓库与开发者论坛标签。</div>
              </div>
              <div class="settings-row-actions">
                <label class="hig-switch" aria-label="GitHub 与开发者论坛">
                  <input id="chkNewsExtraSources" type="checkbox" />
                  <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
                </label>
              </div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">远程服务器 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">在「服务器」监控远程 SSH 服务器状态；不用可关，关后隐藏该标签。</div>
              </div>
              <div class="settings-row-actions">
                <label class="hig-switch" aria-label="远程服务器">
                  <input id="chkHostsEnabled" type="checkbox" checked />
                  <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
                </label>
              </div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">启用 MCP Server <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">让 AI 工具（Gemini、Muse 等）能操作这台电脑：读写文件、跑命令。开启后显示「MCP」标签页。</div>
              </div>
              <div class="settings-row-actions">
                <button id="btnOpenMcpGuide" class="btn xs" type="button" title="把这台电脑 接入 AI 工具的步骤，可一键复制提示词发给 AI 照着配">接入说明</button>
                <label class="hig-switch" aria-label="启用 MCP Server 扩展">
                  <input id="chkMcpFeatureEnabled" type="checkbox" />
                  <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
                </label>
              </div>
            </div>
            <div class="settings-row" id="settingsRowEmbeddedTs">
              <div class="settings-row-info">
                <div class="settings-row-label">内嵌公网直连（免装软件） <span class="settings-eff-tag">按需下载</span></div>
                <div class="settings-row-desc" id="settingsEmbeddedTsDesc">开启后按需下载约 21MB 组件，登录一次获得固定公网地址（手机版与远程 MCP 共用）；关闭立即断开。</div>
              </div>
              <div class="settings-row-actions">
                <span id="settingsEmbeddedTsBadge" class="tag-quiet" style="display:none;"></span>
                <button id="btnSettingsEmbeddedTsAction" class="btn xs primary" type="button" style="display:none;"></button>
                <label class="hig-switch" aria-label="内嵌公网直连（免装软件）">
                  <input id="chkSettingsEmbeddedTs" type="checkbox" />
                  <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
                </label>
              </div>
            </div>
            <div class="settings-row" id="settingsRowSidebarPages">
              <div class="settings-row-info">
                <div class="settings-row-label">侧边栏页面显隐 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">队列、额度、设置与状态行不可隐藏；其他页面可按需隐藏或一键恢复。</div>
              </div>
              <div class="settings-row-actions">
                <button id="btnSidebarShowAll" class="btn xs" type="button">全部显示</button>
                <button id="btnSidebarResetLayout" class="btn xs" type="button">恢复默认布局</button>
              </div>
            </div>
            <div class="settings-row settings-sub-row" id="settingsSidebarVisibilityRow">
              <div id="settingsSidebarPageToggles" class="sidebar-page-toggles"></div>
            </div>
            <div class="settings-row" id="settingsRowStatusLine">
              <div class="settings-row-info">
                <div class="settings-row-label">底部状态行 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">在侧边栏底部显示本机服务与组网状态；发生异常时会强制显示。</div>
              </div>
              <div class="settings-row-actions">
                <div class="style-seg" role="group" aria-label="底部状态行">
                  <button type="button" class="style-seg-btn" data-status-line-visible="0">隐藏</button>
                  <button type="button" class="style-seg-btn active" data-status-line-visible="1">显示</button>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- CATEGORY 2: 额度与通知 -->
        <section class="settings-pane" data-settings-pane="quota_notify" role="tabpanel">
          <div class="settings-group-title">额度与账号发现</div>
          <div class="settings-group">
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">自动发现本机已登录账号 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">只读本机各工具的登录文件，仅提取账号标识与查额度所需状态，绝不展示或上传密钥。</div>
              </div>
              <div class="settings-row-actions">
                <label class="hig-switch" aria-label="开启自动发现本机已登录账号">
                  <input id="chkSettingsAutoDiscoverAccounts" type="checkbox" checked />
                  <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
                </label>
              </div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">刷新间隔与按账号用量告警</div>
                <div class="settings-row-desc">刷新频率在「额度 → 管理模型」中维护；按账号的用量阈值在对应卡片的「编辑」中设置，不重复维护。</div>
              </div>
              <div class="settings-row-actions">
                <button type="button" class="btn xs" data-jump-tab="quota">去额度页</button>
              </div>
            </div>
          </div>

          <div class="settings-group-title" style="display:flex;align-items:center;justify-content:space-between;padding-right:4px;">
            <span>桌面通知</span>
            <span id="mcpNotifyStateBadge" class="tag-quiet">已开启 · 前台免打扰</span>
          </div>
          <div class="settings-group">
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">回复完成时弹出桌面通知（使用 App 图标） <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">Gemini 后台生成完毕时通过原生 App 图标推送系统横幅提醒。</div>
              </div>
              <div class="settings-row-actions">
                <label class="hig-switch" aria-label="回复完成时弹出桌面通知">
                  <input id="chkReplyNotifyEnabled" type="checkbox" checked />
                  <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
                </label>
              </div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">Gemini.app 已在前台时免打扰 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">当前正在查看 Gemini.app 窗口时静默跳过横幅提醒。</div>
              </div>
              <div class="settings-row-actions">
                <label class="hig-switch" id="wrapReplyNotifySkipFront" aria-label="Gemini.app 已在前台时免打扰">
                  <input id="chkReplyNotifySkipFront" type="checkbox" checked />
                  <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
                </label>
              </div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">通知通路检测</div>
                <div class="settings-row-desc">默认走原生 App 图标通知，可点击右侧按钮验证系统通知通路。</div>
              </div>
              <div class="settings-row-actions">
                <button id="btnTestReplyNotify" class="btn xs" type="button">测试通知</button>
              </div>
            </div>
          </div>
        </section>

        <!-- CATEGORY 3: 网络与共享 -->
        <section class="settings-pane" data-settings-pane="network" role="tabpanel">
          <div id="syncStatusLine" class="card-meta" style="display:none;padding:2px 4px 10px;">
            <span id="syncLiveAlert" style="display:none;"><span id="syncLiveDot" class="dot"></span> <span id="syncLiveStatusVal">连接中断，正在重连…</span></span>
            <span id="syncCloudLine" style="display:none;"><span id="syncCloudStatusVal"></span> · <span id="syncStatusText"></span></span>
          </div>
          <div class="settings-group-title">本机服务与组网</div>
          <div class="settings-group">
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">本机协作服务地址</div>
                <div class="settings-row-desc" id="settingsLocalOriginDesc">仅监听本机回环地址，保护本地数据安全。</div>
              </div>
              <div class="settings-row-actions">
                <button id="btnCopyLocalOrigin" class="btn xs" type="button">复制地址</button>
                <button type="button" class="btn xs" data-jump-tab="hosts">打开服务器页</button>
              </div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">远程隧道与手机连接</div>
                <div class="settings-row-desc">当前连接、断开与切换组网方式在「MCP → 网络连接」与「服务器」页操作，两处共用同一份配置。</div>
              </div>
              <div class="settings-row-actions">
                <button type="button" class="btn xs" data-jump-tab="mcp">去 MCP 网络连接</button>
              </div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">Gemini 网页版浏览器扩展</div>
                <div class="settings-row-desc">仅连接 gemini.google.com 与本机面板：支持队列直发网页版（文字/图片）与同步网页会话、后台全自动承接其他 AI 查资料、以及静默同步 Gemini 网页版 5h / 周额度。不安装也可使用本地 Gemini.app。</div>
              </div>
              <div class="settings-row-actions">
                <button id="btnSettingsWebExtGuide" class="btn xs" type="button" title="查看 Chrome 扩展安装步骤并一键打开扩展目录">安装引导</button>
              </div>
            </div>
          </div>
        </section>

        <!-- CATEGORY 4: MCP 与工具 -->
        <section class="settings-pane" data-settings-pane="mcp_tools" role="tabpanel">
          <div class="settings-group-title">写入安全与队列自动化</div>
          <div class="settings-group">
            <div class="settings-row" id="mcpRowPin">
              <div class="settings-row-info">
                <div class="settings-row-label">写入安全锁 <span class="settings-eff-tag">立即生效</span></div>
                <div id="mcpPinSummaryMeta" class="settings-row-desc">首次写文件或执行命令需本地 6 位 PIN 确认</div>
              </div>
              <div class="settings-row-actions" id="pinGateSettingsRoot">
                <span class="card-meta">读取中…</span>
              </div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">入队自动转发 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc" id="autoForwardDesc">其他智能体入队的任务，按下面的默认通道自动转发：网页版走 Web 扩展、Gemini.app 走桌面版新开会话；与「省额度查资料」共用同一个默认通道。关闭后退回纯队列领单。</div>
              </div>
              <div class="settings-row-actions">
                <label class="hig-switch" aria-label="入队自动转发">
                  <input id="chkAutoDeliverGeminiApp" type="checkbox" checked />
                  <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
                </label>
              </div>
            </div>
            <div class="settings-row" id="settingsForwardChannelRow">
              <div class="settings-row-info">
                <div class="settings-row-label">默认通道 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc" id="forwardChannelDesc">调研委派和队列任务都按这个通道转发；单次任务指定了通道时以指定为准。自动 = 装了 Gemini.app 走桌面版，否则走网页版。</div>
              </div>
              <div class="settings-row-actions">
                <div class="style-seg" role="group" aria-label="默认通道">
                  <button type="button" class="style-seg-btn" data-forward-target="auto">自动</button>
                  <button type="button" class="style-seg-btn" data-forward-target="gemini_web">网页版</button>
                  <button type="button" class="style-seg-btn" data-forward-target="gemini_app">Gemini.app</button>
                </div>
              </div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">队列单次定时发送 <span class="settings-eff-tag">立即生效</span></div>
                <div id="settingsScheduledDesc" class="settings-row-desc">允许给队列任务指定单次发送时间（不做重复执行）。关闭后，已有待定时任务将自动暂停。</div>
              </div>
              <div class="settings-row-actions">
                <label class="hig-switch" aria-label="队列单次定时发送">
                  <input id="chkScheduledSendEnabled" type="checkbox" />
                  <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
                </label>
              </div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">自动写交接进度 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">任务完成且有代码改动时，自动把进度追加进交接文件，下次新会话接着做。</div>
              </div>
              <div class="settings-row-actions">
                <label class="hig-switch" aria-label="自动写交接进度">
                  <input id="chkAutoWriteHandoff" type="checkbox" checked />
                  <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
                </label>
              </div>
            </div>
          </div>

          <div class="settings-group-title" style="display:flex;align-items:center;justify-content:space-between;padding-right:4px;">
            <span>省额度</span>
            <span id="quotaSaverStateBadge" class="tag-quiet">省额度 · 轻提醒</span>
          </div>
          <div class="settings-group">
            <div class="settings-row" id="settingsExplorationGuardRow">
              <div class="settings-row-info">
                <div class="settings-row-label">探索治理 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">重复读拦截、会话级探索预算（保底防微切片）与边沿提醒，关则恢复旧行为。</div>
              </div>
              <div class="settings-row-actions">
                <label class="hig-switch" aria-label="探索治理">
                  <input id="chkExplorationGuardEnabled" type="checkbox" checked />
                  <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
                </label>
              </div>
            </div>
            <div class="settings-row" id="settingsBudgetTierRow">
              <div class="settings-row-info">
                <div class="settings-row-label">省额度档位 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">单次回传与探索底线档位（省额度 2.5k–6k / 均衡 3k–10k / 完整），新会话自动隔离重置。</div>
              </div>
              <div class="settings-row-actions">
                <div class="style-seg" role="group" aria-label="省额度档位">
                  <button type="button" class="style-seg-btn active" data-budget-tier="saver">省额度</button>
                  <button type="button" class="style-seg-btn" data-budget-tier="balanced">均衡</button>
                  <button type="button" class="style-seg-btn" data-budget-tier="full">完整</button>
                </div>
              </div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">长会话续接 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">会话很长时续接到新会话，进度自动带过去。</div>
              </div>
              <div class="settings-row-actions">
                <div class="style-seg" role="group" aria-label="长会话续接">
                  <button type="button" class="style-seg-btn" data-handoff-mode="off">关闭</button>
                  <button type="button" class="style-seg-btn active" data-handoff-mode="remind">问答结束时轻提醒</button>
                  <button type="button" class="style-seg-btn" data-handoff-mode="auto">自动续接</button>
                </div>
              </div>
            </div>
            <div class="settings-row" id="settingsHandoffRemindLevelRow">
              <div class="settings-row-info">
                <div class="settings-row-label">提醒程度 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">仅轻提醒模式可见；标准为 25 万字台阶，更少打扰为 50 万字台阶。</div>
              </div>
              <div class="settings-row-actions">
                <div class="style-seg" role="group" aria-label="提醒程度">
                  <button type="button" class="style-seg-btn active" data-handoff-remind-level="standard">标准</button>
                  <button type="button" class="style-seg-btn" data-handoff-remind-level="quiet">更少打扰</button>
                </div>
              </div>
            </div>
            <div class="settings-row" id="settingsHeavyTaskHintRow">
              <div class="settings-row-info">
                <div class="settings-row-label">重任务提示 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">入队时提示可派 agy 或拆分，不阻断发送。</div>
              </div>
              <div class="settings-row-actions">
                <label class="hig-switch" aria-label="重任务提示">
                  <input id="chkHeavyTaskHintEnabled" type="checkbox" checked />
                  <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
                </label>
              </div>
            </div>
          </div>
        </section>

        <!-- CATEGORY 5: 隐私与安全 -->
        <section class="settings-pane" data-settings-pane="privacy" role="tabpanel">
          <div class="settings-group-title">本地隐私与凭据边界</div>
          <div class="settings-group">
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">凭据存放说明</div>
                <div class="settings-row-desc">所有凭据仅引用本机登录态或存放在本机钥匙串中，绝不上传至云端，界面也不展示任何密钥原文。</div>
              </div>
              <div class="settings-row-actions">
                <span class="tag-quiet">仅存本机</span>
              </div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">自动发现说明</div>
                <div class="settings-row-desc">仅读取本机已登录工具的只读状态用于额度查询；可在「额度与通知」中随时关闭。</div>
              </div>
              <div class="settings-row-actions">
                <button type="button" class="btn xs" data-settings-jump="quota_notify">前往调整</button>
              </div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">写入安全锁（6 位 PIN）</div>
                <div class="settings-row-desc">保护本地写文件与终端命令执行，防止未授权修改。</div>
              </div>
              <div class="settings-row-actions">
                <button type="button" class="btn xs" data-settings-jump="mcp_tools" data-settings-anchor="mcpRowPin">前往管理</button>
              </div>
            </div>
          </div>
        </section>

        <!-- CATEGORY 6: 数据与备份 -->
        <section class="settings-pane" data-settings-pane="backup" role="tabpanel">
          <div class="settings-group-title">跨设备快照与备份（GitHub / Gitee）</div>
          <div class="settings-group">
            <div class="settings-row" style="flex-direction:column; align-items:stretch; gap:8px;">
              <div class="settings-row-info">
                <div class="settings-row-label">Git 仓库地址（GitHub / Gitee）</div>
                <div class="settings-row-desc">填写私有或公开 GitHub / Gitee 仓库地址（HTTPS / SSH），通过本机 git 自动推送或拉取 cooperation-snapshot.json。</div>
              </div>
              <input id="syncPathInput" type="text" placeholder="https://github.com/owner/repo.git 或 https://gitee.com/owner/repo.git" />
              <div class="settings-row-actions">
                <button id="btnSyncPush" class="btn primary" type="button">推送到 Git 仓库 (Push)</button>
                <button id="btnSyncPull" class="btn" type="button">从 Git 仓库拉取 (Pull)</button>
              </div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">JSON 全量备份</div>
                <div class="settings-row-desc">导出或导入提示词、文件夹与会话元数据（兼容 Voyager 格式）。</div>
              </div>
              <div class="settings-row-actions">
                <button id="btnExportJson" class="btn xs" type="button">导出 JSON</button>
                <label class="btn xs" style="display:inline-flex; align-items:center; gap:5px;">
                  导入 JSON
                  <input id="importJsonFile" type="file" accept=".json,application/json" style="display:none;" />
                </label>
              </div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">界面与侧边栏布局配置 <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">导出或导入侧边栏顺序、宽度、折叠、隐藏页及外观偏好。</div>
              </div>
              <div class="settings-row-actions">
                <button id="btnExportLayoutConfig" class="btn xs" type="button">导出布局</button>
                <label class="btn xs" style="display:inline-flex; align-items:center; gap:5px;">
                  导入布局
                  <input id="importLayoutConfigFile" type="file" accept=".json,application/json" style="display:none;" />
                </label>
              </div>
            </div>
          </div>

          <div class="settings-group-title">本地目录、索引与历史导入</div>
          <div class="settings-group">
            <div class="settings-row" style="flex-direction:column; align-items:stretch; gap:8px;">
              <div class="settings-row-info">
                <div class="settings-row-label">Markdown 默认导出目录</div>
                <div class="settings-row-desc">留空默认 ~/Documents/GeminiExports，可直接指向 Obsidian Vault。</div>
              </div>
              <div style="display:flex; gap:6px;">
                <input id="exportDirInput" type="text" class="grow" placeholder="~/Documents/ObsidianVault/Gemini" />
                <button id="btnSaveExportDir" class="btn primary" type="button">保存</button>
              </div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">Google Takeout 官方历史导入</div>
                <div class="settings-row-desc">导入后就能全文搜索这些历史对话。</div>
              </div>
              <div class="settings-row-actions">
                <label class="btn xs" style="display:inline-flex; align-items:center; gap:5px;">
                  选择文件导入
                  <input id="importTakeoutFile" type="file" accept=".json,.html,.htm" style="display:none;" />
                </label>
              </div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">维护与本地数据</div>
                <div class="settings-row-desc">搜不到旧会话时可重建搜索索引，或在 Finder 中打开本地数据文件夹。</div>
              </div>
              <div class="settings-row-actions">
                <button id="btnRebuildFts" class="btn xs" type="button">重建搜索索引</button>
                <button id="btnOpenDataDir" class="btn xs" type="button">打开数据目录</button>
              </div>
            </div>
          </div>
        </section>

        <!-- CATEGORY 7: 快捷键 -->
        <section class="settings-pane" data-settings-pane="shortcuts" role="tabpanel">
          <div class="settings-group-title">全局快捷键</div>
          <div class="settings-group">
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">启用全局快捷键（⌘⇧G / R / E / S） <span class="settings-eff-tag">立即生效</span></div>
                <div class="settings-row-desc">默认关闭，避免与浏览器 ⌘⇧R 强刷、编辑器 ⌘⇧E/⌘⇧G、另存为 ⌘⇧S 等快捷键冲突导致窗口弹出。</div>
              </div>
              <div class="settings-row-actions">
                <label class="hig-switch" aria-label="启用全局快捷键">
                  <input id="chkNativeGlobalHotKeys" type="checkbox" />
                  <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
                </label>
              </div>
            </div>
          </div>

          <div class="settings-group-title">面板内快捷键</div>
          <div class="settings-group">
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">打开设置</div>
                <div class="settings-row-desc">直达上次查看的设置分类。</div>
              </div>
              <div class="settings-row-actions"><kbd class="shortcut-kbd">⌘ ,</kbd></div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">聚焦搜索框</div>
                <div class="settings-row-desc">在设置页、提示词页或会话页快速聚焦搜索。</div>
              </div>
              <div class="settings-row-actions"><kbd class="shortcut-kbd">/</kbd></div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">队列发送 / 换行</div>
                <div class="settings-row-desc">在队列输入框中快速加入队列或插入换行。</div>
              </div>
              <div class="settings-row-actions"><kbd class="shortcut-kbd">↵</kbd><kbd class="shortcut-kbd">⇧ ↵</kbd></div>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">侧边栏键盘导航</div>
                <div class="settings-row-desc">聚焦侧边栏后用方向键移动、回车打开、Esc 取消拖拽或关闭菜单。</div>
              </div>
              <div class="settings-row-actions"><kbd class="shortcut-kbd">↑ ↓</kbd><kbd class="shortcut-kbd">↵</kbd><kbd class="shortcut-kbd">Esc</kbd></div>
            </div>
          </div>
        </section>

        <!-- CATEGORY 8: 关于 -->
        <section class="settings-pane" data-settings-pane="about" role="tabpanel">
          <div class="settings-group-title" style="display:flex;align-items:center;justify-content:space-between;padding-right:4px;">
            <span>应用更新与引导</span>
            <span id="appVersionBadge" class="tag-quiet"${(() => {
              const rt = getHotUpdateRuntimeInfo();
              const shellVer = rt.shell_version || getCurrentAppVersion();
              const effVer = rt.effective_version || shellVer;
              const hasHotVer = Boolean(effVer && shellVer && effVer !== shellVer);
              const titleText = hasHotVer ? `当前版本 v${effVer}（壳 v${shellVer}）` : `当前版本 v${shellVer}`;
              return ` title="${titleText}">当前 v${effVer}`;
            })()}</span>
          </div>
          <div class="settings-group">
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label" style="display:inline-flex;align-items:center;gap:6px;">
                  <span>应用更新</span>
                  <span id="settingsUpdateDot" class="update-blue-dot" style="display:none;" title="有新版本可更新" aria-label="有新版本可更新"></span>
                  <span id="settingsUpdateStateTag" class="tag-quiet" style="display:none;font-size:11px;font-weight:500;">已是最新版本</span>
                </div>
                <div class="settings-row-desc">热更新默认自动静默完成；发现新版安装包时自动亮灯提醒，点击即可原地更新。</div>
              </div>
              <div class="settings-row-actions">
                <button id="btnCheckAppUpdates" class="btn xs" type="button">检查更新</button>
              </div>
            </div>
            <div id="appUpdateStatusBanner" class="update-status-banner" style="display:none;">
              <div class="update-status-head">
                <span id="appUpdateStatusText">尚未检查更新</span>
              </div>
              <p id="appUpdateStatusNotes" class="update-status-notes" style="display:none;"></p>
            </div>
            <div class="settings-row">
              <div class="settings-row-info">
                <div class="settings-row-label">首次启动引导弹窗预览</div>
                <div class="settings-row-desc">查看或重新核对「概览」「辅助功能」「额度通道」「通知与合规」「接入 AI 工具」五步。</div>
              </div>
              <div class="settings-row-actions">
                <button id="btnReopenOnboarding" class="btn xs" type="button">预览引导弹窗</button>
                <button id="btnFeedbackReport" class="btn xs" type="button">反馈/报告问题</button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
    </section>
  </div>
</dialog>

<!-- UNIFIED HANDOFF PICKER DIALOG (Stage 1) -->
<dialog id="handoffPickerDialog" class="handoff-picker-dialog" aria-labelledby="handoffPickerTitle">
  <div class="handoff-picker-head">
    <div>
      <h3 id="handoffPickerTitle" style="margin:0;font-size:15px;">续接历史会话</h3>
      <div id="handoffPickerSub" class="card-meta" style="margin-top:2px;">选择来源会话（支持 /handoff）</div>
    </div>
    <button type="button" class="btn xs ghost" id="btnCloseHandoffPicker" aria-label="关闭">关闭</button>
  </div>
  <div id="handoffPickerStepSelect">
    <div class="handoff-picker-search-row">
      <input id="handoffPickerSearch" type="search" placeholder="搜索历史会话标题、摘要或目录…" autocomplete="off" />
    </div>
    <div id="handoffPickerList" class="handoff-picker-list" role="listbox" aria-label="可选来源会话"></div>
  </div>
  <div id="handoffPickerStepChoice" style="display:none;">
    <div id="handoffChoiceBody" class="handoff-choice-body"></div>
  </div>
</dialog>

<!-- STAGE 2: SCHEDULED SEND WARNING DIALOG (EXACT COPY) -->
<dialog id="scheduleWarningDialog" class="gc-theme-confirm-dialog" aria-labelledby="scheduleWarningTitle">
  <div class="gc-confirm-card">
    <div class="gc-confirm-head">
      <h3 id="scheduleWarningTitle" class="gc-confirm-title">开启单次定时发送</h3>
    </div>
    <div id="scheduleWarningBody" class="gc-confirm-body">定时发送是自动操作你的 Gemini 账号。只支持单次定时，不支持每天/每周重复执行——重复自动执行容易被判定为机器人行为，有封号风险。请只在你自己的账号、低频使用。</div>
    <div class="gc-confirm-foot">
      <button type="button" id="btnScheduleWarnCancel" class="btn xs">取消</button>
      <button type="button" id="btnScheduleWarnConfirm" class="btn xs primary">我知道了，开启</button>
    </div>
  </div>
</dialog>

<!-- STAGE 2: SCHEDULE RESCHEDULE DIALOG -->
<dialog id="scheduleRescheduleDialog" class="gc-theme-confirm-dialog" aria-labelledby="scheduleRescheduleTitle">
  <div class="gc-confirm-card">
    <div class="gc-confirm-head">
      <h3 id="scheduleRescheduleTitle" class="gc-confirm-title">修改定时发送时间</h3>
    </div>
    <div class="gc-confirm-body" style="display:flex;flex-direction:column;gap:10px;">
      <input type="hidden" id="rescheduleItemId" />
      <input type="hidden" id="rescheduleDatetimeInput" />
      <div class="queue-schedule-dt-picker is-modal">
        <div class="queue-schedule-field">
          <label class="queue-schedule-field-lbl" for="rescheduleText">日期与时间（24小时制，可直接输入或点右侧选择）</label>
          <div class="gc-dt-picker is-modal" data-dt-picker="reschedule">
            <input id="rescheduleText" class="gc-dt-input" type="text" autocomplete="off" spellcheck="false" placeholder="YYYY-MM-DD HH:mm:ss" aria-label="输入或选择新的定时发送日期与时间" />
            <button type="button" id="rescheduleToggleBtn" class="gc-dt-trigger" aria-haspopup="dialog" aria-expanded="false" aria-label="打开日历和时间选择器" title="选择日期与时间">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="12" height="11" rx="2"/><path d="M5.5 1.75v2.5M10.5 1.75v2.5M2 6.5h12"/></svg>
            </button>
            <div id="reschedulePopover" class="gc-dt-popover" role="dialog" aria-label="选择新的日期与时间" hidden></div>
          </div>
        </div>
      </div>
    </div>
    <div class="gc-confirm-foot">
      <button type="button" id="btnRescheduleCancel" class="btn xs">取消</button>
      <button type="button" id="btnRescheduleSave" class="btn xs primary">保存</button>
    </div>
  </div>
</dialog>

<!-- PROMPT DIALOG -->
<dialog id="promptDialog">
  <form id="promptForm" method="dialog">
    <h3 id="promptDialogTitle" style="margin:0 0 12px;">新建提示词</h3>
    <input type="hidden" id="pfId" />
    <div class="field"><label>标题 *</label><input id="pfTitle" type="text" required /></div>
    <div class="field"><label>分类</label><input id="pfCategory" type="text" value="通用" /></div>
    <div class="field"><label>标签（逗号分隔）</label><input id="pfTags" type="text" placeholder="代码审查, 架构" /></div>
    <div class="field">
      <label>提示词内容 *</label>
      <textarea id="pfContent" rows="6" placeholder="支持 {{变量名}} 或 {{变量名:默认值}}" required></textarea>
    </div>
    <div style="display:flex; justify-content:flex-end; gap:8px;">
      <button type="button" class="btn" onclick="document.getElementById('promptDialog').close()">取消</button>
      <button type="submit" class="btn primary">保存</button>
    </div>
  </form>
</dialog>

<!-- PROMPT VARIABLE FILL DIALOG -->
<dialog id="varDialog">
  <form id="varForm" method="dialog">
    <h3 id="varDialogTitle" style="margin:0 0 10px;">填充模板变量</h3>
    <div id="varFields"></div>
    <details style="margin-bottom:10px;">
      <summary class="card-meta" style="cursor:pointer; user-select:none; margin-bottom:6px;">预览</summary>
      <textarea id="varPreview" rows="5" readonly style="opacity:0.92; width:100%;"></textarea>
    </details>
    <div style="display:flex; justify-content:flex-end; gap:8px; flex-wrap:wrap;">
      <button type="button" class="btn" onclick="document.getElementById('varDialog').close()">取消</button>
      <button type="button" id="btnVarFillClip" class="btn" title="读取 macOS 剪贴板填入第一个变量">粘贴首项</button>
      <button type="button" id="btnCopyRawTemplate" class="btn">复制原模板</button>
      <button type="button" id="btnVarPushQueue" class="btn ok">推入队列</button>
      <button type="submit" class="btn primary">复制</button>
    </div>
  </form>
</dialog>

<!-- FOLDER DIALOG -->
<dialog id="folderDialog">
  <form id="folderForm" method="dialog">
    <h3 id="folderDialogTitle" style="margin:0 0 12px;">新建文件夹</h3>
    <input type="hidden" id="ffId" />
    <div class="field"><label>文件夹名称 *</label><input id="ffName" type="text" required /></div>
    <div class="field">
      <label>上级文件夹</label>
      <select id="ffParent"></select>
    </div>
    <div class="field">
      <label>绑定工作区（可选）</label>
      <div style="display:flex;gap:6px;">
        <input id="ffWorkspacePath" type="text" list="wsRecentDatalist" placeholder="~/Projects/my-app" style="flex:1;" />
        <button id="btnPickFolderWorkspace" type="button" class="btn xs">选择…</button>
      </div>
      <datalist id="wsRecentDatalist"></datalist>
    </div>
    <details style="margin-bottom:10px;">
      <summary class="card-meta" style="cursor:pointer;user-select:none;margin-bottom:6px;">项目规则</summary>
      <textarea id="ffProjectRules" rows="4" style="width:100%;" placeholder="技术栈、代码规范、禁用项等…"></textarea>
    </details>
    <div class="field" style="margin-bottom:12px;">
      <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
        <input id="ffAutoHandoff" type="checkbox" checked /> 激活项目时自动注入项目规则与 HANDOFF.md 摘要
      </label>
    </div>
    <div style="display:flex; justify-content:flex-end; gap:8px;">
      <button type="button" class="btn" onclick="document.getElementById('folderDialog').close()">取消</button>
      <button type="submit" class="btn primary">保存</button>
    </div>
  </form>
</dialog>

<!-- CONVERSATION DIALOG -->
<dialog id="convDialog">
  <form id="convForm" method="dialog">
    <h3 id="convDialogTitle" style="margin:0 0 12px;">记录 / 编辑会话</h3>
    <input type="hidden" id="cfId" />
    <div class="field"><label>会话标题 *</label><input id="cfTitle" type="text" required /></div>
    <div class="field">
      <label>Gemini 会话链接或 ID</label>
      <input id="cfGeminiId" type="text" placeholder="粘贴完整链接或纯 ID..." />
    </div>
    <div class="field">
      <label>所属文件夹</label>
      <input id="cfFolder" type="text" list="folderDatalist" placeholder="选择已有文件夹或输入新名称" />
      <datalist id="folderDatalist"></datalist>
    </div>
    <div class="field"><label>标签（逗号分隔）</label><input id="cfTags" type="text" placeholder="工作, 方案设计" /></div>
    <div class="field"><label>备注 / 摘要</label><textarea id="cfSummary" rows="3"></textarea></div>
    <div style="display:flex; justify-content:space-between; align-items:center;">
      <label style="font-size:12px;"><input id="cfStarred" type="checkbox" /> 标星置顶</label>
      <div style="display:flex; gap:8px;">
        <button type="button" class="btn" onclick="document.getElementById('convDialog').close()">取消</button>
        <button type="submit" class="btn primary">保存</button>
      </div>
    </div>
  </form>
</dialog>

<!-- MULTI-ACCOUNT QUOTA MANAGER DIALOG -->
<dialog id="quotaAccountDialog" class="quota-mgr-dialog">
  <div class="quota-mgr-head">
    <div>
      <h3 id="quotaMgrTitle" class="quota-mgr-title">编辑账号</h3>
      <div class="card-meta" style="margin-top:2px;">支持添加、切换、删除账号档案；实际客户端登录切换请在原应用内操作</div>
    </div>
    <div class="quota-mgr-head-acts">
      <button type="button" class="btn xs ghost quota-mgr-done-btn" onclick="document.getElementById('quotaAccountDialog').close()">完成</button>
    </div>
  </div>
  <div id="quotaMgrList" class="quota-mgr-pills"></div>
  <form id="quotaAccountForm" method="dialog" class="quota-mgr-form-wrap">
    <div class="quota-mgr-sec">
      <div class="quota-mgr-sec-head">
        <span id="qafFormTitle" class="quota-mgr-sec-eyebrow">账号信息</span>
        <span id="qafModeMeta" class="card-meta"></span>
      </div>
      <div class="quota-mgr-group">
        <div class="field" style="margin-bottom:0;">
          <label for="qafEmail">Google 邮箱 *</label>
          <input id="qafEmail" type="email" autocapitalize="off" autocorrect="off" autocomplete="off" spellcheck="false" placeholder="如 alt@gmail.com" required />
        </div>
        <div class="quota-mgr-form-row2">
          <div class="field" style="margin-bottom:0;">
            <label for="qafLabel">备注别名（可选）</label>
            <input id="qafLabel" type="text" autocapitalize="off" autocorrect="off" autocomplete="off" spellcheck="false" placeholder="如 主号 / 副号" />
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>订阅方案</label>
            <input id="qafTier" type="hidden" value="auto" />
            <div id="qafTierSeg" class="style-seg quota-mgr-tier-seg" role="radiogroup" aria-label="订阅方案">
              <button type="button" class="style-seg-btn active" data-qaf-tier="auto" role="radio" aria-checked="true">自动</button>
              <button type="button" class="style-seg-btn" data-qaf-tier="pro" role="radio" aria-checked="false">Pro</button>
              <button type="button" class="style-seg-btn" data-qaf-tier="ultra" role="radio" aria-checked="false">Ultra</button>
              <button type="button" class="style-seg-btn" data-qaf-tier="free" role="radio" aria-checked="false">Free</button>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div id="quotaAccountAlertSection" class="quota-mgr-sec"></div>
    <div class="quota-mgr-form-foot" style="justify-content:space-between;align-items:center;gap:8px;">
      <button type="button" id="btnQuotaMgrDelete" class="btn sm danger" style="display:none;">删除账号</button>
      <div style="display:flex;align-items:center;gap:8px;margin-left:auto;">
        <button type="button" id="btnQuotaMgrSwitch" class="btn sm ghost" style="display:none;">切换为当前</button>
        <button type="submit" id="btnQuotaMgrSave" class="btn sm primary">保存更改</button>
      </div>
    </div>
  </form>
</dialog>

<!-- DEEPSEEK API KEY CONFIG DIALOG (DECOUPLED) -->
<dialog id="deepseekKeyDialog">
  <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:10px;">
    <h3 style="margin:0;">配置 DeepSeek 官方 API Key</h3>
    <button type="button" class="btn xs" onclick="document.getElementById('deepseekKeyDialog').close()">完成</button>
  </div>
  <form id="deepseekKeyForm" method="dialog">
    <div class="card-meta" style="margin-bottom:10px;">仅存本机，用于查官方余额</div>
    <div class="field">
      <label>DEEPSEEK_API_KEY</label>
      <input id="qcfDeepseekKey" type="password" autocomplete="off" placeholder="sk-..." />
    </div>
    <div class="field">
      <label>DEEPSEEK_BASE_URL</label>
      <input id="qcfDeepseekUrl" type="text" placeholder="https://api.deepseek.com" />
    </div>
    <div class="field" style="margin-bottom:12px;">
      <label style="font-size:12px; cursor:pointer;"><input id="qcfClearDeepseekKey" type="checkbox" /> 清除已保存的 DEEPSEEK_API_KEY</label>
    </div>
    <div style="display:flex; justify-content:flex-end; gap:8px;">
      <button type="button" class="btn" onclick="document.getElementById('deepseekKeyDialog').close()">取消</button>
      <button type="submit" class="btn primary">保存 Key</button>
    </div>
  </form>
</dialog>

<!-- AI STUDIO API KEY DIALOG (AUTOMATIC KEY PROBE & GCLOUD MONITORING ONLY) -->
<dialog id="aiStudioConfigDialog">
  <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:10px;">
    <h3 style="margin:0;">Google AI Studio 用量与 Key</h3>
    <div style="display:inline-flex; align-items:center; gap:6px;">
      <a class="btn xs" href="https://aistudio.google.com/billing" target="_blank" rel="noopener" style="text-decoration:none;">账单页 ↗</a>
      <a class="btn xs" href="https://aistudio.google.com/usage" target="_blank" rel="noopener" style="text-decoration:none;">去用量页 ↗</a>
    </div>
  </div>
  <form id="aiStudioConfigForm" method="dialog">
    <div id="aiStudioKeyStatusHint" class="card-meta" style="margin-bottom:10px;"></div>
    <div class="field">
      <label>API Key</label>
      <input id="qcfAiStudioKey" type="password" autocomplete="off" placeholder="留空复用本机钥匙串，或填 AQ... / AIza..." />
    </div>
    <div class="field">
      <label>GCP Project ID（可选）</label>
      <input id="qcfGcpProjectId" type="text" autocomplete="off" placeholder="如 my-gemini-project" />
    </div>
    <div class="field" style="margin-bottom:12px;">
      <label style="font-size:12px; cursor:pointer;"><input id="qcfClearAiStudioKey" type="checkbox" /> 清除已保存的 Key</label>
    </div>
    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
      <button id="btnDialogProbeAiStudio" type="button" class="btn">0-Token 探测</button>
      <span style="display:flex; gap:8px;">
        <button type="button" class="btn" onclick="document.getElementById('aiStudioConfigDialog').close()">取消</button>
        <button type="submit" class="btn primary">保存</button>
      </span>
    </div>
  </form>
</dialog>

<!-- FEEDBACK / PROBLEM REPORT DIALOG -->
<dialog id="feedbackDialog" aria-labelledby="feedbackDialogTitle">
  <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:10px;">
    <h3 id="feedbackDialogTitle" style="margin:0;">反馈 / 报告问题</h3>
    <button type="button" class="btn xs" onclick="document.getElementById('feedbackDialog').close()">关闭</button>
  </div>
  <div class="field">
    <label for="feedbackDescInput">问题描述</label>
    <textarea id="feedbackDescInput" rows="4" maxlength="4000" placeholder="例如：队列页输入 @ 后列表文字发糊，看不清会话名…" style="width:100%; resize:vertical; line-height:1.55;"></textarea>
  </div>
  <div class="field">
    <label for="feedbackPreviewInput">报告预览（已脱敏，可编辑）</label>
    <textarea id="feedbackPreviewInput" rows="12" spellcheck="false" style="width:100%; resize:vertical; line-height:1.5; font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:12px;"></textarea>
  </div>
  <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
    <span id="feedbackPreviewHint" class="card-meta">预览随描述自动更新</span>
    <span style="display:flex; gap:8px; flex-wrap:wrap;">
      <button id="btnFeedbackRegen" type="button" class="btn">重新生成</button>
      <button id="btnFeedbackCopy" type="button" class="btn">复制报告</button>
      <button id="btnFeedbackOpenGithub" type="button" class="btn primary">去 GitHub 提交 ↗</button>
    </span>
  </div>
</dialog>

<!-- PLAN.MD IMPORT DIALOG -->
<dialog id="planImportDialog">
  <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
    <h3 style="margin:0;">从 PLAN.md 导入队列任务</h3>
    <button type="button" class="btn xs" onclick="document.getElementById('planImportDialog').close()">关闭</button>
  </div>
  <div id="planImportPath" class="card-meta" style="margin-bottom:8px;font-family:ui-monospace,monospace;"></div>
  <div id="planImportList" style="max-height:280px;overflow:auto;border:1px solid var(--border);border-radius:10px;margin-bottom:12px;"></div>
  <div style="display:flex;justify-content:flex-end;gap:8px;">
    <button type="button" class="btn" onclick="document.getElementById('planImportDialog').close()">取消</button>
    <button type="button" id="btnConfirmPlanImport" class="btn primary">导入队列</button>
  </div>
</dialog>

<!-- HANDOFF DIALOG -->
<dialog id="handoffDialog">
  <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
    <h3 style="margin:0;">交接给其他 AI</h3>
    <button type="button" class="btn xs" onclick="document.getElementById('handoffDialog').close()">关闭</button>
  </div>
  <div class="field">
    <label>目标执行引擎</label>
    <select id="handoffEngineSelect">
      <option value="desktop">Antigravity Desktop（推荐 · 可视化接管）</option>
      <option value="cli">Antigravity CLI (agy)（兜底 · 无头执行）</option>
      <option value="copy">仅写 HANDOFF.md 并复制交接指令给 Claude Code / Codex</option>
    </select>
  </div>
  <div class="field">
    <label>补充指令（可选）</label>
    <input id="handoffPromptInput" type="text" placeholder="默认：先读 HANDOFF.md 并继续完成 Next Steps 后验证" />
  </div>
  <div class="field">
    <label>HANDOFF.md 预览</label>
    <textarea id="handoffMdInput" rows="8" style="font-family:ui-monospace,monospace;font-size:11.5px;"></textarea>
  </div>
  <div id="handoffStatusBox" class="card-meta" style="margin-bottom:10px;"></div>
  <div style="display:flex;justify-content:flex-end;gap:8px;">
    <button type="button" class="btn" onclick="document.getElementById('handoffDialog').close()">取消</button>
    <button type="button" id="btnExecuteHandoff" class="btn primary">写入并移交</button>
  </div>
</dialog>

<!-- MCP ENABLE REMINDER & AI PROMPTS DIALOG -->
<dialog id="mcpEnableGuideDialog">
  <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
    <h3 id="mcpGuideDialogTitle" style="margin:0;">开启 MCP 扩展能力 · 使用须知</h3>
    <button type="button" id="btnCloseMcpGuideTop" class="btn xs">关闭</button>
  </div>

  <div class="mcp-guide-notices">
    <div class="mcp-guide-notice">
      <div class="mcp-guide-notice-title">三步接入（和引导弹窗第 5 步一致）</div>
      <div>① 打开本页开关开启 MCP；② 到顶部「MCP」标签页的「网络连接」在下面选一种连接方式并点「应用」，状态条两个绿点即就绪；③ 直接在对应卡片点「让 AI 帮我装」复制专属提示词（已自动填入当前域名与状态），连接时在授权页填本机审批密码（<code>~/.gemini/mac-mcp-secrets.json</code> 里的 <code>approvalPassword</code>，不要发给任何人）。</div>
    </div>
    <div class="settings-row-desc">说明：Gemini 桌面端只有「任务」模式会调用这台电脑的文件/命令工具，普通「对话」模式不会触发；AI 第一次改文件或跑命令要输本机 PIN 确认，不对劲可在「MCP」标签页点「急停」。</div>
  </div>

  <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
    <button type="button" id="btnCancelMcpEnable" class="btn">取消</button>
    <button type="button" id="btnConfirmMcpEnable" class="btn primary">开启 MCP</button>
  </div>
</dialog>

<!-- FIRST-LAUNCH ONBOARDING WIZARD DIALOG (5 STEPS) -->
<dialog id="onboardingDialog" aria-labelledby="onbDialogTitle">
  <div class="onb-header">
    <div>
      <h3 id="onbDialogTitle" style="margin:0;">欢迎使用 ChouChouPaw</h3>
      <p class="onb-subtitle">5 步完成初始配置，了解权限、额度双通道、接入 AI 工具与安全规范</p>
    </div>
    <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
      <button type="button" id="btnOnbSkipTop" class="btn xs">稍后配置</button>
      <button type="button" id="btnOnbCloseTop" class="btn xs" aria-label="关闭弹窗" style="display:none;">✕</button>
    </div>
  </div>

  <div class="onb-stepper" role="tablist" aria-label="引导步骤">
    <button type="button" class="onb-step-pill active" data-onb-step="1" role="tab">
      <span class="onb-step-num"><span>1</span></span>
      <span>概览</span>
    </button>
    <button type="button" class="onb-step-pill" data-onb-step="2" role="tab">
      <span class="onb-step-num"><span>2</span></span>
      <span>辅助功能</span>
    </button>
    <button type="button" class="onb-step-pill" data-onb-step="3" role="tab">
      <span class="onb-step-num"><span>3</span></span>
      <span>额度通道</span>
    </button>
    <button type="button" class="onb-step-pill" data-onb-step="4" role="tab">
      <span class="onb-step-num"><span>4</span></span>
      <span>通知合规</span>
    </button>
    <button type="button" class="onb-step-pill" data-onb-step="5" role="tab">
      <span class="onb-step-num"><span>5</span></span>
      <span>接入 AI</span>
    </button>
  </div>

  <div class="onb-body" id="onbScrollBody">
  <!-- Step 1: Welcome & Quick Overview -->
  <div class="onb-panel active" data-onb-panel="1">
    <div class="onb-card">
      <div class="onb-card-row">
        <span class="onb-card-title">本地协作引擎已就绪</span>
        <span id="onbEngineBadge" class="onb-perm-badge ok"><span class="ink-dot ok"></span><span>v${getCurrentAppVersion()}</span></span>
      </div>
      <div class="onb-card-desc">所有提示词、会话归档与额度快照均保存在本机 <code>~/.chouchoupaw/</code>，默认采用纯净协作模式运行（零公网暴露）。如需 MCP 扩展，可随时在「设置」中开启。</div>
    </div>
    <div class="onb-card">
      <div class="onb-card-title">你将得到什么（预览）</div>
      <div class="onb-card-desc">「额度」页实时显示 Gemini 各模型剩余量并在低余量时主动推送提醒；「队列」页把提示词排队发送给 Gemini 并在后台按上下文静默衔接进度。先随便逛逛也行，权限用到时再开，不授权不影响浏览与本地数据。</div>
    </div>
    <div class="onb-card">
      <div class="onb-card-title">常用全局快捷键</div>
      <div class="onb-shortcuts-grid">
        <div class="onb-shortcut-item"><span>显示 / 隐藏浮窗</span><kbd>⌘⇧G</kbd></div>
        <div class="onb-shortcut-item"><span>引用选中追问</span><kbd>⌘⇧R</kbd></div>
        <div class="onb-shortcut-item"><span>报错一键送修</span><kbd>⌘⇧E</kbd></div>
        <div class="onb-shortcut-item"><span>区域截图提问</span><kbd>⌘⇧S</kbd></div>
      </div>
    </div>
  </div>

  <!-- Step 2: Accessibility Permission -->
  <div class="onb-panel" data-onb-panel="2">
    <div class="onb-card">
      <div class="onb-card-row">
        <span class="onb-card-title">辅助功能权限（推荐）</span>
        <span id="onbAxBadge" class="onb-perm-badge warn"><span class="ink-dot warn"></span><span>检测中…</span></span>
      </div>
      <div class="onb-card-desc">用于与 <strong>Gemini.app</strong> 联动自动切换会话、发送提示词队列、读取官方双周期额度以及全局选区引用。授权后切回本窗口将自动刷新状态。<br />不授权：仍可手动复制提示词到 Gemini 使用，但自动切换会话、队列发送与官方额度读取不可用，之后可在设置中随时开启。</div>
      <div class="onb-actions-row">
        <button type="button" id="btnOnbOpenAx" class="btn sm primary">去系统设置开启辅助功能</button>
        <button type="button" id="btnOnbRefreshAx" class="btn sm">重新检测</button>
      </div>
    </div>
    <div class="onb-card">
      <div class="onb-card-title">授权路径说明</div>
      <div class="onb-card-desc">打开「系统设置 → 隐私与安全性 → 辅助功能」，找到并打开 <strong>ChouChouPaw</strong> 开关即可；若使用外部浏览器打开，该步骤可跳过。</div>
    </div>
  </div>

  <!-- Step 3: Gemini App Quota Channel A/B Guide -->
  <div class="onb-panel" data-onb-panel="3">
    <div class="onb-card">
      <div class="onb-card-row">
        <span class="onb-card-title">Gemini App 额度 A/B 双通道（自动优先级：A → B）</span>
        <span class="onb-perm-badge ok"><span class="ink-dot ok"></span><span>自动切换</span></span>
      </div>
      <div class="onb-card-desc">系统优先采用 <strong>通道 A（Chrome 扩展）</strong>，通道 A 离线时自动回退至 <strong>通道 B（原生客户端最小化保活）</strong>，无需手动切换。</div>
    </div>
    <div class="onb-card">
      <div class="onb-card-row">
        <span class="onb-card-title">通道 A（推荐 · Chrome 扩展自动同步）</span>
        <span id="onbExtBadge" class="onb-perm-badge warn"><span class="ink-dot warn"></span><span>未检测到扩展连接</span></span>
        <button type="button" class="btn xs" data-copy-ext-path>复制扩展路径</button>
      </div>
      <div class="onb-card-desc">
        1. Chrome 打开 <code>chrome://extensions/</code> 并开启右上角「开发者模式」；<br />
        2. 点击「加载已解压的扩展程序」，选择：<br />
        <code>/Applications/ChouChouPaw.app/Contents/Resources/extensions/gemini-web-bridge</code>（源码运行则选项目内 <code>extensions/gemini-web-bridge</code>）；<br />
        3. 保持任意一个已登录 <code>gemini.google.com/app</code> 标签页即可自动同步。
      </div>
    </div>
    <div class="onb-card">
      <div class="onb-card-title">通道 B（原生客户端后台只读）注意点</div>
      <div class="onb-card-desc">
        • <strong>最小化保活</strong>：首次读取会自动打开 <code>Gemini.app</code> 的「设置 → 用量限额」并立即最小化到程序坞，之后每 2 分钟及回复完成后静默更新；<br />
        • <strong>使用注意</strong>：需保持 <code>Gemini.app</code> 运行且开启辅助功能权限，请保留最小化的用量窗口（若手动关闭，后台将按需静默重建）；<br />
        • <strong>零注入安全</strong>：纯 macOS 无障碍只读读取，不修改二进制/内存，也不抓包或盗用 Cookie。
      </div>
    </div>
    <div class="onb-card">
      <div class="onb-card-row">
        <div>
          <div class="onb-card-title">自动发现本机已登录账号</div>
          <div class="onb-card-desc">只读 Codex / Claude / OpenCode / Copilot / Kimi / Qwen / Cursor 等本机登录文件，仅提取账号标识、档位与查额度所需状态，绝不展示或上传密钥；之后可随时在「设置」中关闭。</div>
        </div>
        <label class="hig-switch" aria-label="开启自动发现本机已登录账号">
          <input id="chkOnbAutoDiscoverAccounts" type="checkbox" checked />
          <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
        </label>
      </div>
    </div>
  </div>

  <!-- Step 4: System Notifications, Update Preference & Compliance -->
  <div class="onb-panel" data-onb-panel="4">
    <div class="onb-card">
      <div class="onb-card-row">
        <span class="onb-card-title">系统通知权限</span>
        <span id="onbNotifBadge" class="onb-perm-badge warn"><span class="ink-dot warn"></span><span>检测中…</span></span>
      </div>
      <div class="onb-card-desc">用于推送 <strong>Gemini 回复完成提醒</strong>（前台免打扰）以及你在「额度」Tab 中自选模型的<strong>低余量告警</strong>（默认使用原生 App 图标横幅）。<br />不授权：提醒只显示在 App 内横幅，锁屏/其他 App 前台时看不到；开启额度低余量推送时再授权也不迟。</div>
      <div class="onb-actions-row">
        <button type="button" id="btnOnbReqNotif" class="btn sm primary">授权系统通知</button>
        <button type="button" id="btnOnbOpenNotifSettings" class="btn sm">打开通知设置</button>
        <button type="button" id="btnOnbRefreshNotif" class="btn sm">刷新状态</button>
      </div>
    </div>
    <div class="onb-card">
      <div class="onb-card-row">
        <div>
          <div class="onb-card-title">自动检查应用更新</div>
          <div class="onb-card-desc">启动后每天自动检查新版本，有更新会提醒你一键升级。</div>
        </div>
        <label class="hig-switch" aria-label="开启自动检查应用更新">
          <input id="chkOnbAutoUpdate" type="checkbox" checked />
          <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
        </label>
      </div>
    </div>
    <div class="onb-card">
      <div class="onb-card-title">合规与安全使用提示</div>
      <div class="onb-card-desc">
        本工具仅用于<strong>个人本地效率辅助</strong>（提示词队列、会话归档与额度观测）。请按正常人工节奏使用，<strong>切勿用于</strong>多账号批量刷量、无人值守高频并发抓取或将个人订阅账号二次转售/中转给第三方；所有本地数据仅保存在 <code>~/.chouchoupaw/</code>，绝不上传第三方服务器。
      </div>
    </div>
  </div>

  <!-- Step 5: Connect AI tools via MCP (optional) -->
  <div class="onb-panel" data-onb-panel="5">
    <div class="onb-card">
      <div class="onb-card-title">让 AI 工具操作这台电脑（可选，不用可跳过）</div>
      <div class="onb-card-desc">开启后，Gemini、Muse、agy 等 AI 工具能在这台电脑上读写文件、跑命令、改代码。只在本机用不需要这步；想让外面的 AI 工具或手机连进来，可以直接打开下面开关。</div>
    </div>
    <div class="onb-card">
      <div class="onb-card-row">
        <div>
          <div class="onb-card-title">启用 MCP Server</div>
          <div class="onb-card-desc">让 AI 工具（Gemini、Muse 等）能操作这台电脑：读写文件、跑命令。开启后显示「MCP」标签页。</div>
        </div>
        <label class="hig-switch" aria-label="启用 MCP Server 扩展">
          <input id="chkOnbMcpFeatureEnabled" type="checkbox" />
          <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
        </label>
      </div>
      <div class="onb-card-row" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border-subtle, rgba(128,128,128,0.16));">
        <div style="min-width:0;flex:1;">
          <div class="onb-card-title">内嵌公网直连（免装软件）</div>
          <div class="onb-card-desc" id="onbEmbeddedTsDesc">开启后按需下载约 21MB 组件，登录一次获得固定公网地址（手机版与远程 MCP 共用）；关闭立即断开。</div>
          <div class="onb-actions-row" id="onbEmbeddedTsActionWrap" style="display:none;margin-top:6px;">
            <button type="button" id="btnOnbEmbeddedTsAction" class="btn xs primary"></button>
          </div>
        </div>
        <label class="hig-switch" aria-label="内嵌公网直连（免装软件）">
          <input id="chkOnbEmbeddedTs" type="checkbox" />
          <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
        </label>
      </div>
    </div>
    <div class="onb-card">
      <div class="onb-card-title">三步接入</div>
      <div class="onb-card-desc">
        ① <strong>开启</strong>：直接在上方打开开关（之后也可随时在「设置 → 常规」切换）；<br />
        ② <strong>选连接方式</strong>：若未用上方内嵌直连，也可到「MCP → 网络连接」选择其他方式并点「应用」，状态条绿点即就绪；<br />
        ③ <strong>发提示词</strong>：在对应连接方式卡片点「让 AI 帮我装」复制专属提示词发给你的 AI 工具照着配。它来连接时会弹授权页，填本机审批密码即可（在 <code>~/.gemini/mac-mcp-secrets.json</code> 的 <code>approvalPassword</code>，固定不变，不要发给任何人）。
      </div>
    </div>
    <div class="onb-card">
      <div class="onb-card-title">安全提醒</div>
      <div class="onb-card-desc">AI 第一次改文件或跑命令时要输本机 PIN 确认；「MCP」标签页能实时看到是谁调用了什么，不对劲可点「急停」。不用时在设置里关掉开关即可断开。</div>
    </div>
  </div>
  </div>

  <div class="onb-footer">
    <button type="button" id="btnOnbPrev" class="btn" style="visibility:hidden;">上一步</button>
    <div style="display:flex;align-items:center;gap:8px;">
      <button type="button" id="btnOnbNext" class="btn primary">下一步</button>
      <button type="button" id="btnOnbFinish" class="btn ok" style="display:none;">完成并开始使用</button>
    </div>
  </div>
</dialog>

<!-- IN-APP MCP AUDIT & SECURITY CONTROL MODAL -->
<dialog id="auditDialog" class="sheet-dialog audit-sheet-dialog" aria-labelledby="auditDialogTitle">
  <div class="dialog-sticky-head">
    <div style="display:flex;align-items:center;gap:8px;min-width:0;">
      <h3 id="auditDialogTitle" style="margin:0;">MCP 审计台与安全控制</h3>
      <span id="auditModalCountPill" class="tag-quiet" style="font-variant-numeric:tabular-nums;">加载中…</span>
    </div>
    <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
      <button type="button" id="btnAuditModalRefresh" class="btn xs">刷新</button>
      <button type="button" class="btn xs primary" onclick="document.getElementById('auditDialog').close()">完成</button>
    </div>
  </div>
  <div class="dialog-scroll-body">
    <div id="auditModalCtrlBar" class="audit-modal-ctrl-bar">
      <div class="audit-modal-ctrl-info">
        <span id="auditModalCtrlBadge" class="tag-quiet">正常运行中</span>
        <span id="auditModalCtrlDesc" class="card-meta">读写与执行正常放行</span>
      </div>
      <button type="button" id="btnAuditModalTogglePause" class="btn xs danger">暂停写入</button>
    </div>
    <div class="audit-modal-controls">
      <div class="style-seg" role="tablist" aria-label="审计视图切换">
        <button type="button" class="style-seg-btn active" data-audit-tab="audit" role="tab">工具调用日志</button>
        <button type="button" class="style-seg-btn" data-audit-tab="snapshots" role="tab">文件自动快照</button>
        <button type="button" class="style-seg-btn" data-audit-tab="trace" role="tab">传输层诊断</button>
      </div>
      <input id="auditModalFilter" class="audit-modal-filter" type="search" placeholder="按工具名 / 路径 / RPC 方法过滤…" />
    </div>
    <div id="auditModalWindowBar" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin:6px 0 4px;">
      <div class="style-seg" role="group" aria-label="统计时间窗口">
        <button type="button" class="style-seg-btn" data-audit-win="5h">5h</button>
        <button type="button" class="style-seg-btn active" data-audit-win="24h">24h</button>
        <button type="button" class="style-seg-btn" data-audit-win="7d">7d</button>
        <button type="button" class="style-seg-btn" data-audit-win="all">全部</button>
      </div>
      <div class="style-seg" role="group" aria-label="状态分类筛选">
        <button type="button" class="style-seg-btn active" data-audit-outcome="">全部分类</button>
        <button type="button" class="style-seg-btn" data-audit-outcome="error">失败</button>
        <button type="button" class="style-seg-btn" data-audit-outcome="blocked">拦截</button>
        <button type="button" class="style-seg-btn" data-audit-outcome="pending_approval">待确认</button>
      </div>
    </div>
    <div id="auditModalTraceBar" class="audit-modal-trace-bar" style="display:none;">
      <div class="audit-modal-trace-info">
        <div class="audit-modal-trace-head">
          <strong>记录传输层诊断日志</strong>
          <span id="auditTraceStateBadge" class="tag-quiet">已关闭</span>
        </div>
        <div class="card-meta">记录底层 HTTP / JSON-RPC 明细，排查断连用（日常建议关）</div>
      </div>
      <label class="hig-switch" aria-label="记录传输层诊断日志">
        <input id="chkAuditTraceEnabled" type="checkbox" />
        <span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>
      </label>
    </div>
    <div id="auditModalPathLabel" class="card-meta audit-modal-path">加载中…</div>
    <div id="auditModalContent" class="audit-modal-table-wrap">
      <div class="empty">正在加载审计数据…</div>
    </div>
  </div>
</dialog>

<button id="btnFloatRefreshQuota" class="quota-float-refresh" type="button" title="立即强制刷新全部额度（Antigravity + Gemini App + 订阅池）" aria-label="立即刷新全部额度" aria-hidden="true" tabindex="-1">
  <svg class="refresh-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
  <span class="btn-label">立即刷新</span>
</button>

<!-- CENTERED UPDATE / HOT-UPDATE RESULT MODAL (TOP LAYER, ABOVE SETTINGS DRAWER) -->
<dialog id="updateResultDialog" class="update-result-dialog" aria-labelledby="updateResultTitle">
  <div class="update-result-head">
    <span id="updateResultBadge" class="news-badge ok">检查更新</span>
    <h3 id="updateResultTitle" class="update-result-title">更新结果</h3>
    <button type="button" id="btnCloseUpdateResultTop" class="btn xs" aria-label="关闭弹窗">✕</button>
  </div>
  <div class="update-result-body">
    <div id="updateResultMsg" class="update-result-msg">正在检查更新…</div>
    <div id="updateResultMeta" class="update-result-meta" style="display:none;"></div>
    <div id="updateResultNotes" class="update-result-notes" style="display:none;"></div>
  </div>
  <div class="update-result-foot">
    <button type="button" id="btnUpdateResultRetry" class="btn xs" style="display:none;">重试</button>
    <button type="button" id="btnUpdateResultAction" class="btn xs primary" style="display:none;">前往下载 ↗</button>
    <button type="button" id="btnCloseUpdateResult" class="btn xs primary">知道了</button>
  </div>
</dialog>

<!-- EXTERNAL MCP ADD MODAL (Streamable HTTP / SSE / stdio) -->
<dialog id="mcpHubAddDialog" class="update-result-dialog" style="width:min(480px,92vw);" aria-labelledby="mcpHubAddTitle">
  <form id="mcpHubAddForm" method="dialog">
    <div class="update-result-head">
      <h3 id="mcpHubAddTitle" class="update-result-title">添加外部 MCP 服务</h3>
      <button type="button" id="btnCloseMcpHubAdd" class="btn xs" aria-label="关闭弹窗">✕</button>
    </div>
    <div class="update-result-body" style="display:flex;flex-direction:column;gap:10px;">
      <div class="style-seg" role="group" aria-label="传输方式" style="align-self:flex-start;">
        <button type="button" class="style-seg-btn active" data-hub-transport="streamable_http">Streamable HTTP</button>
        <button type="button" class="style-seg-btn" data-hub-transport="sse">SSE</button>
        <button type="button" class="style-seg-btn" data-hub-transport="stdio">stdio</button>
      </div>
      <label class="host-field">
        <span class="host-field-label">服务名称（可选）</span>
        <input id="inpMcpHubName" type="text" placeholder="留空自动命名" />
      </label>
      <div id="mcpHubHttpFields" style="display:flex;flex-direction:column;gap:10px;">
        <label class="host-field">
          <span class="host-field-label">服务地址 URL</span>
          <input id="inpMcpHubUrl" type="text" placeholder="https://mcp.example.com/mcp" />
        </label>
        <label class="host-field">
          <span class="host-field-label">Authorization（可选）</span>
          <input id="inpMcpHubAuth" type="text" placeholder="Bearer xxx 或 \${API_TOKEN}" />
        </label>
      </div>
      <div id="mcpHubStdioFields" style="display:none;flex-direction:column;gap:10px;">
        <label class="host-field">
          <span class="host-field-label">命令</span>
          <input id="inpMcpHubCmd" type="text" placeholder="例如：npx 或 uvx" />
        </label>
        <label class="host-field">
          <span class="host-field-label">参数（空格分隔）</span>
          <input id="inpMcpHubArgs" type="text" placeholder="例如：-y @modelcontextprotocol/server-filesystem ~" />
        </label>
      </div>
      <div class="card-meta">写入 <code>~/.chouchoupaw/mcp-hub.json</code>，热生效</div>
    </div>
    <div class="update-result-foot">
      <div style="flex:1;"></div>
      <button type="button" id="btnCancelMcpHubAdd" class="btn xs">取消</button>
      <button type="submit" id="btnMcpHubSaveHttp" class="btn xs primary">添加</button>
    </div>
  </form>
</dialog>

<!-- WEB EXTENSION INSTALL GUIDE MODAL -->
<dialog id="webExtGuideDialog" class="update-result-dialog" style="width:min(480px,92vw);" aria-labelledby="webExtGuideTitle">
  <div class="update-result-head">
    <h3 id="webExtGuideTitle" class="update-result-title">安装 Gemini Web 浏览器扩展</h3>
    <button type="button" id="btnCloseWebExtGuide" class="btn xs" aria-label="关闭弹窗">✕</button>
  </div>
  <div class="update-result-body" style="display:flex;flex-direction:column;gap:10px;font-size:13px;line-height:1.6;">
    <div>安装后可将网页版 Gemini 直连到本机协作面板，反向调研速度更快（不装也会自动走 Gemini.app 队列）。</div>
    <ol style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:6px;">
      <li>在 Chrome / Edge / Arc 地址栏打开 <code>chrome://extensions</code></li>
      <li>打开右上角的「开发者模式」开关</li>
      <li>点击左上角「加载已解压的扩展程序」，选择本项目的 <code>extensions/gemini-web-bridge</code> 目录</li>
      <li>打开 <code>gemini.google.com</code> 刷新一次页面，回到这里状态会自动变为「在线」</li>
    </ol>
  </div>
  <div class="update-result-foot">
    <button type="button" id="btnOpenWebExtDir" class="btn xs">打开目录</button>
    <button type="button" id="btnCopyChromeExtUrl" class="btn xs">复制地址</button>
    <button type="button" id="btnCopyWebExtPrompt" class="btn xs" onclick="navigator.clipboard?.writeText('请帮我安装 Gemini Web 浏览器扩展：打开 chrome://extensions，开启右上角开发者模式，点击加载已解压的扩展程序，选择本项目目录下的 extensions/gemini-web-bridge 文件夹，然后打开 gemini.google.com 刷新验证在线状态。').then(()=>window.toast?.('✓ 已复制扩展安装提示词'))">复制提示词</button>
    <div style="flex:1;"></div>
    <button type="button" id="btnDoneWebExtGuide" class="btn xs primary">知道了</button>
  </div>
</dialog>

<!-- RESEARCH TRIGGER GUIDE MODAL (v2 compact layout; body rendered by hud/ops.js) -->
<dialog id="researchTriggerGuideDialog" class="update-result-dialog rj-guide-dialog" aria-labelledby="researchTriggerGuideTitle">
  <div class="rj-v2-head">
    <div class="rj-v2-head-text">
      <h3 id="researchTriggerGuideTitle" class="rj-v2-title">把调研交给 Gemini</h3>
      <p class="rj-v2-subtitle">其他 AI 一句话委派，结论自动回来，不占它的额度。</p>
    </div>
    <button type="button" id="btnCloseRjGuide" class="btn xs ghost rj-v2-close" aria-label="关闭弹窗">✕</button>
  </div>
  <div id="rjGuideBody" class="rj-v2-body"></div>
  <div class="rj-v2-foot">
    <div class="rj-v2-foot-channel">
      <span id="rjGuideFootStatus" class="rj-v2-foot-status"></span>
      <span class="rj-v2-foot-sep" aria-hidden="true">·</span>
      <button type="button" id="btnRjGuideChannel" class="rj-v2-channel-link">改通道</button>
    </div>
    <button type="button" id="btnRjGuideDone" class="btn sm primary rj-v2-done-btn">知道了</button>
  </div>
</dialog>

<!-- REMOTE SSH HOST ADD/EDIT MODAL -->
<dialog id="hostModalDialog" class="update-result-dialog host-modal-dialog" aria-labelledby="hostModalTitle">
  <form id="hostModalForm" method="dialog">
    <div class="update-result-head">
      <h3 id="hostModalTitle" class="update-result-title">添加远程服务器</h3>
      <button type="button" id="btnCloseHostModal" class="btn xs" aria-label="关闭弹窗">✕</button>
    </div>
    <div class="update-result-body host-modal-body">
      <label class="host-field">
        <span class="host-field-label">服务器名称（可选）</span>
        <input id="hostNameInput" type="text" maxlength="60" placeholder="例如：Altare US-LAX" />
      </label>
      <label class="host-field">
        <span class="host-field-label">SSH 命令（复用本机密钥）</span>
        <input id="hostSshCmdInput" type="text" required spellcheck="false" autocomplete="off" placeholder="ssh -i ~/.ssh/id_ed25519 root@us-lax01.altare.global -p 26560" />
      </label>
      <div id="hostParsedPreview" class="host-parsed-preview" style="display:none;"></div>
      <label class="host-keepalive-opt" title="每天 SSH 登录一次写入 keepalive.log">
        <input id="hostKeepaliveChk" type="checkbox" />
        <span>开启每日自动保活</span>
      </label>
      <div id="hostTestResult" class="host-test-result" style="display:none;"></div>
    </div>
    <div class="update-result-foot">
      <button type="button" id="btnTestHostConn" class="btn xs">测试连接</button>
      <div style="flex:1;"></div>
      <button type="button" id="btnCancelHostModal" class="btn xs">取消</button>
      <button type="submit" id="btnSaveHostModal" class="btn xs primary">保存</button>
    </div>
  </form>
</dialog>

<div id="updateRestartPill" class="update-capsule" role="status" aria-live="polite" aria-hidden="true" data-stage="downloading">
  <div class="uc-track">
    <div class="uc-step" data-uc-step="download">
      <span class="uc-dot" aria-hidden="true"></span>
      <span class="uc-step-label">下载</span>
    </div>
    <span class="uc-sep" aria-hidden="true"></span>
    <div class="uc-step" data-uc-step="install">
      <span class="uc-dot" aria-hidden="true"></span>
      <span class="uc-step-label">安装</span>
    </div>
    <span class="uc-sep" aria-hidden="true"></span>
    <div class="uc-step" data-uc-step="restart">
      <span class="uc-dot" aria-hidden="true"></span>
      <span class="uc-step-label">重启</span>
    </div>
  </div>
  <div class="uc-detail">
    <span id="updateRestartPillText" class="uc-detail-text">准备下载…</span>
    <span id="updateCapsuleMeta" class="uc-detail-meta" style="display:none;"></span>
    <button type="button" id="btnUpdateCapsuleRetry" class="uc-action-btn" style="display:none;">重试</button>
    <button type="button" id="btnUpdateCapsuleClose" class="uc-close-btn" style="display:none;" aria-label="关闭">✕</button>
  </div>
  <div class="uc-progress-bar" aria-hidden="true"><div id="updateCapsuleFill" class="uc-progress-fill"></div></div>
</div>
<!-- MCP TOOL CATALOG CENTERED MACOS MODAL -->
<div id="toolCatalogDrawerBackdrop" class="tool-drawer-backdrop" hidden></div>
<aside id="toolCatalogDrawer" class="tool-drawer tool-inspector tool-modal" role="dialog" aria-modal="true" aria-labelledby="toolCatalogDrawerTitle" aria-hidden="true" hidden>
  <div class="tool-inspector-toolbar">
    <div class="tool-inspector-titlebar">
      <button type="button" id="btnToolDetailBack" class="tool-inspector-back" aria-label="返回工具列表" hidden>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>
        <span>返回列表</span>
      </button>
      <div class="tool-inspector-title-group">
        <h3 id="toolCatalogDrawerTitle" class="tool-drawer-title">工具与能力</h3>
      </div>
      <button type="button" id="btnCloseToolCatalogDrawer" class="tool-drawer-close" aria-label="关闭弹窗" title="关闭 (Esc)">×</button>
    </div>

    <!-- 数字层级结构条（已隐藏，筛选计数合并至右侧分段控件） -->
    <div id="toolCatalogDrawerSummary" class="tool-inspector-stats" hidden></div>

    <!-- 顶栏工具：原生搜索框 + 权限分段控件 -->
    <div class="tool-inspector-filterbar" id="toolInspectorFilterbar">
      <div class="tool-drawer-search-wrap">
        <svg class="tool-search-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input id="mcpCatalogSearchInput" class="tool-drawer-search" type="search" autocomplete="off" spellcheck="false" placeholder="搜索工具名、功能或参数，如 dispatch…" aria-label="搜索工具名、说明或参数" />
        <button type="button" id="btnClearToolCatalogSearch" class="tool-drawer-search-clear" aria-label="清空搜索" hidden>×</button>
      </div>
      <div id="mcpCatalogModeSeg" class="tool-drawer-mode-seg" role="group" aria-label="按读写权限筛选"></div>
    </div>
  </div>

  <!-- 主体三栏：左场景侧栏 ｜ 中分组工具列表 ｜ 右实时详情（窄屏自动切换为详情页） -->
  <div class="tool-inspector-split tool-modal-columns" id="toolInspectorSplit">
    <nav id="mcpScenarioGroupsRoot" class="tool-inspector-sidebar" role="tablist" aria-orientation="vertical" aria-label="按场景分类筛选"></nav>
    <div class="tool-inspector-main" id="toolInspectorMainCol">
      <div id="mcpScenarioGroupDesc" class="tool-inspector-scope-banner" hidden></div>
      <div id="mcpToolCatalogRoot" class="tool-drawer-body">
        <div class="tool-drawer-empty">工具加载中…</div>
      </div>
    </div>
    <div id="mcpToolDetailView" class="tool-inspector-detail" aria-label="工具详情"></div>
  </div>

  <div class="tool-drawer-foot" hidden></div>
</aside>

<div id="toast"></div>
`;
}
