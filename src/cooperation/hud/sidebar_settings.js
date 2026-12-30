// ChouChouPaw Flat Sidebar / Topbar Toggle + Magpie-style Settings Modal Controller
(() => {
  const LAYOUT_KEY = "gcSidebarLayoutV3";
  const PREV_LAYOUT_KEY = "gcSidebarLayoutV2";
  const THEME_MODE_KEY = "chouchoupaw_theme_mode_v1";
  const ACCENT_KEY = "chouchoupaw_accent_v1";
  const FONT_SCALE_KEY = "chouchoupaw_font_scale_v1";
  const REDUCED_MOTION_KEY = "chouchoupaw_reduced_motion_v1";
  const LAST_SETTINGS_CAT_KEY = "gcLastSettingsCategoryV1";

  const DEFAULT_WIDTH = 200;
  const ICON_RAIL_WIDTH = 60;
  const MIN_WIDTH = 104;
  const MAX_WIDTH = 340;
  const SNAP_ICON_RAIL_WIDTH = 88;

  const CORE_NON_HIDEABLE = new Set(["queue", "quota"]);
  const DEFAULT_PRIMARY_TABS = ["quota", "queue", "news", "mcp", "changes"];
  const DEFAULT_MORE_TABS = ["conversations", "prompts", "preview", "hosts"];
  const ALL_DEFAULT_TABS = [...DEFAULT_PRIMARY_TABS, ...DEFAULT_MORE_TABS];
  const TAB_META = {
    quota: { label: "额度", badgeId: "", dotId: "quotaAlertDot" },
    queue: { label: "队列", badgeId: "queuePendingBadge" },
    news: { label: "热点", dotId: "newsResetDot" },
    mcp: { label: "MCP", badgeId: "mcpPendingBadge" },
    changes: { label: "变更", badgeId: "changesCountBadge" },
    conversations: { label: "会话" },
    prompts: { label: "提示词" },
    preview: { label: "预览" },
    hosts: { label: "服务器", dotId: "hostsStatusDot" },
  };
  const SETTINGS_CAT_LABELS = {
    general: "常规",
    quota_notify: "额度与通知",
    network: "网络与共享",
    mcp_tools: "MCP 与工具",
    privacy: "隐私与安全",
    backup: "数据与备份",
    shortcuts: "快捷键",
    about: "关于",
  };

  const H = () => window.__COOPERATION_HOOKS__ || {};
  const toast = (msg) => {
    if (typeof H().toast === "function") H().toast(msg);
    else {
      const el = document.getElementById("toast");
      if (el) {
        el.textContent = String(msg || "");
        el.classList.add("show");
        setTimeout(() => el.classList.remove("show"), 2600);
      }
    }
  };

  const shell = document.getElementById("appShell");
  const sidebar = document.getElementById("appSidebar");
  const navScroll = document.getElementById("sidebarNavScroll");
  const flatList = document.getElementById("sidebarFlatList");
  const topbarFlatTabs = document.getElementById("topbarFlatTabs");
  if (!shell || !sidebar || !navScroll || !flatList) return;

  function defaultLayout() {
    return {
      version: 3,
      width: DEFAULT_WIDTH,
      navMode: "sidebar", // "sidebar" | "topbar"
      order: [...DEFAULT_PRIMARY_TABS],
      more: [...DEFAULT_MORE_TABS],
      moreCollapsed: true,
      hiddenTabs: [],
      showStatusLine: true,
    };
  }

  function loadLayout() {
    const base = defaultLayout();
    try {
      const raw = JSON.parse(localStorage.getItem(LAYOUT_KEY) || "null");
      if (!raw || typeof raw !== "object") {
        // Carry over navMode / width / statusLine from V2 if present
        const prev = JSON.parse(localStorage.getItem(PREV_LAYOUT_KEY) || "null");
        if (prev && typeof prev === "object") {
          const pw = Number(prev.width);
          if (Number.isFinite(pw) && pw >= MIN_WIDTH && pw <= MAX_WIDTH) base.width = Math.round(pw);
          if (prev.navMode === "topbar" || prev.navMode === "sidebar") base.navMode = prev.navMode;
          if (typeof prev.showStatusLine === "boolean") base.showStatusLine = prev.showStatusLine;
        }
        return base;
      }
      const w = Number(raw.width);
      if (Number.isFinite(w) && ((w >= MIN_WIDTH && w <= MAX_WIDTH) || w === ICON_RAIL_WIDTH)) base.width = Math.round(w);
      if (raw.navMode === "topbar" || raw.navMode === "sidebar") base.navMode = raw.navMode;
      base.moreCollapsed = raw.moreCollapsed !== false;
      base.showStatusLine = raw.showStatusLine !== false;
      const validSet = new Set(ALL_DEFAULT_TABS);
      if (Array.isArray(raw.hiddenTabs)) {
        base.hiddenTabs = raw.hiddenTabs.filter((t) => validSet.has(t) && !CORE_NON_HIDEABLE.has(t));
      }
      const seen = new Set();
      const nextOrder = [];
      const nextMore = [];
      if (Array.isArray(raw.order)) {
        for (const t of raw.order) {
          if (validSet.has(t) && !seen.has(t)) { nextOrder.push(t); seen.add(t); }
        }
      }
      if (Array.isArray(raw.more)) {
        for (const t of raw.more) {
          if (validSet.has(t) && !seen.has(t)) { nextMore.push(t); seen.add(t); }
        }
      }
      const defaultMoreSet = new Set(DEFAULT_MORE_TABS);
      for (const t of ALL_DEFAULT_TABS) {
        if (!seen.has(t)) {
          if (defaultMoreSet.has(t)) nextMore.push(t);
          else nextOrder.push(t);
          seen.add(t);
        }
      }
      base.order = nextOrder;
      base.more = nextMore;
    } catch {}
    return base;
  }

  let layout = loadLayout();
  let autoOverflowTabs = new Set();
  let lastMainTab = document.querySelector(".tab-btn.active")?.dataset?.tab || "quota";
  let settingsOpen = false;
  let activeSettingsCategory = (() => {
    try {
      const saved = localStorage.getItem(LAST_SETTINGS_CAT_KEY);
      if (saved && SETTINGS_CAT_LABELS[saved]) return saved;
    } catch {}
    return "general";
  })();
  let savedHintTimer = null;

  function saveLayout() {
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
    } catch {}
  }

  function showSavedHint() {
    const el = document.getElementById("settingsSavedHint");
    if (!el) return;
    el.hidden = false;
    clearTimeout(savedHintTimer);
    savedHintTimer = setTimeout(() => { el.hidden = true; }, 1800);
  }

  // ===== 1. SIDEBAR <-> TOPBAR MODE TOGGLE & WIDTH RESIZING =====
  function getAllTabButtonsMap() {
    const map = new Map();
    document.querySelectorAll(".sidebar-nav-item[data-tab]").forEach((btn) => {
      map.set(btn.dataset.tab, btn);
    });
    return map;
  }

  function isTabHiddenByUser(tabId) {
    return !CORE_NON_HIDEABLE.has(tabId) && layout.hiddenTabs.includes(tabId);
  }

  function applyNavModeAndWidth() {
    const isTopbar = layout.navMode === "topbar";
    const isIconRail = !isTopbar && layout.width <= SNAP_ICON_RAIL_WIDTH;
    const effectiveW = isIconRail ? ICON_RAIL_WIDTH : Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, layout.width));
    document.documentElement.style.setProperty("--sidebar-w", effectiveW + "px");
    shell.classList.toggle("is-topbar-mode", isTopbar);
    sidebar.classList.toggle("is-collapsed", isIconRail);

    const expandBtn = document.getElementById("btnTopbarSidebarExpand");
    const topBrand = document.getElementById("topbarBrand");
    const breadcrumb = document.getElementById("topbarBreadcrumb");
    const topSettingsBtn = document.getElementById("btnTopbarSettings");
    const collapseBtn = document.getElementById("btnSidebarToggle");

    if (expandBtn) expandBtn.hidden = !isTopbar;
    if (topBrand) topBrand.hidden = !isTopbar;
    if (breadcrumb) breadcrumb.hidden = isTopbar;
    if (topbarFlatTabs) topbarFlatTabs.hidden = !isTopbar;
    if (topSettingsBtn) topSettingsBtn.hidden = !isTopbar;
    if (collapseBtn) {
      collapseBtn.setAttribute("aria-expanded", String(!isTopbar));
      collapseBtn.title = "收起到顶栏";
    }
    renderNavTabs();
  }

  document.getElementById("btnSidebarToggle")?.addEventListener("click", () => {
    layout.navMode = "topbar";
    saveLayout();
    applyNavModeAndWidth();
  });
  document.getElementById("btnTopbarSidebarExpand")?.addEventListener("click", () => {
    layout.navMode = "sidebar";
    closeTopbarMoreMenu();
    saveLayout();
    applyNavModeAndWidth();
  });
  document.getElementById("btnTopbarSettings")?.addEventListener("click", () => {
    window.__openCooperationSettings?.();
  });

  // Right-edge free drag resize (60px icon rail or 104-340px continuous, dblclick -> 200px)
  (function initSidebarResizer() {
    const resizer = document.getElementById("sidebarResizer");
    if (!resizer) return;
    let dragging = false;
    let startX = 0;
    let startW = DEFAULT_WIDTH;
    let latestW = DEFAULT_WIDTH;

    resizer.addEventListener("dblclick", () => {
      layout.navMode = "sidebar";
      layout.width = DEFAULT_WIDTH;
      saveLayout();
      applyNavModeAndWidth();
      toast("已恢复侧边栏默认宽度 (200px)");
    });

    resizer.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      dragging = true;
      startX = e.clientX;
      startW = sidebar.getBoundingClientRect().width || layout.width;
      latestW = startW;
      sidebar.classList.add("is-resizing");
      document.body.classList.add("is-sidebar-resizing");
    });

    window.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      const maxAllowed = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(window.innerWidth * 0.48)));
      const rawW = startW + (e.clientX - startX);
      latestW = rawW;
      if (rawW < SNAP_ICON_RAIL_WIDTH) {
        sidebar.classList.add("is-collapsed");
        document.documentElement.style.setProperty("--sidebar-w", ICON_RAIL_WIDTH + "px");
      } else {
        sidebar.classList.remove("is-collapsed");
        const clamped = Math.max(MIN_WIDTH, Math.min(maxAllowed, Math.round(rawW)));
        document.documentElement.style.setProperty("--sidebar-w", clamped + "px");
      }
    });

    window.addEventListener("mouseup", () => {
      if (!dragging) return;
      dragging = false;
      sidebar.classList.remove("is-resizing");
      document.body.classList.remove("is-sidebar-resizing");
      const maxAllowed = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(window.innerWidth * 0.48)));
      layout.navMode = "sidebar";
      if (latestW < SNAP_ICON_RAIL_WIDTH) {
        layout.width = ICON_RAIL_WIDTH;
      } else {
        layout.width = Math.max(MIN_WIDTH, Math.min(maxAllowed, Math.round(latestW)));
      }
      saveLayout();
      applyNavModeAndWidth();
    });
  })();

  // ===== 2. RENDER FLAT TABS (IN SIDEBAR OR TOPBAR) + INLINE MORE / "|" =====
  const topbarMoreWrap = document.getElementById("topbarMoreWrap");
  const topbarMoreBtn = document.getElementById("btnTopbarMore");
  const topbarSecondaryTabs = document.getElementById("topbarSecondaryTabs");
  let topbarMoreExpanded = false;

  function syncTopbarMoreBtnUI(activeInMore) {
    if (!topbarMoreBtn || !topbarSecondaryTabs) return;
    topbarSecondaryTabs.hidden = !topbarMoreExpanded;
    topbarMoreBtn.setAttribute("aria-expanded", String(topbarMoreExpanded));
    topbarMoreBtn.classList.toggle("expanded", topbarMoreExpanded);
    topbarMoreBtn.classList.toggle("active", Boolean(activeInMore) && !topbarMoreExpanded);
    topbarMoreBtn.textContent = topbarMoreExpanded ? "|" : "更多 ▸";
    topbarMoreBtn.title = topbarMoreExpanded ? "收起更多页面" : "展开更多页面";
    topbarMoreBtn.setAttribute("aria-label", topbarMoreExpanded ? "收起更多页面" : "展开更多页面");
  }

  function closeTopbarMoreMenu() {
    topbarMoreExpanded = false;
    syncTopbarMoreBtnUI(false);
  }

  topbarMoreBtn?.addEventListener("click", () => {
    topbarMoreExpanded = !topbarMoreExpanded;
    renderNavTabs();
  });

  // Allow dropping a dragged tab onto "|" / "更多 ▸" to move it into More
  topbarMoreBtn?.addEventListener("dragover", (e) => {
    if (!document.querySelector(".sidebar-nav-item.is-dragging")) return;
    e.preventDefault();
  });
  topbarMoreBtn?.addEventListener("drop", (e) => {
    const dragging = document.querySelector(".sidebar-nav-item.is-dragging");
    const tabId = dragging?.dataset?.tab;
    if (!tabId) return;
    e.preventDefault();
    autoOverflowTabs.delete(tabId);
    layout.order = layout.order.filter((t) => t !== tabId);
    layout.more = layout.more.filter((t) => t !== tabId);
    layout.more.unshift(tabId);
    topbarMoreExpanded = true;
    saveLayout();
    renderNavTabs();
  });

  function renderNavTabs() {
    const byTab = getAllTabButtonsMap();
    const isTopbar = layout.navMode === "topbar";
    const moreList = document.getElementById("navSecondaryTabs");
    const moreGroup = document.getElementById("sidebarMoreGroup");
    const moreSet = new Set([...layout.more, ...(isTopbar ? [] : autoOverflowTabs)]);

    const mainContainer = isTopbar && topbarFlatTabs ? topbarFlatTabs : flatList;
    for (const tabId of layout.order) {
      const btn = byTab.get(tabId);
      if (!btn || moreSet.has(tabId)) continue;
      mainContainer.appendChild(btn);
      btn.dataset.currentGroup = "main";
      btn.hidden = isTabHiddenByUser(tabId);
    }

    const orderedMore = [];
    for (const t of layout.more) {
      if (!orderedMore.includes(t)) orderedMore.push(t);
    }
    if (!isTopbar) {
      for (const t of autoOverflowTabs) {
        if (!orderedMore.includes(t)) orderedMore.push(t);
      }
    }

    let visibleMoreCount = 0;
    let activeInMore = false;
    const moreContainer = isTopbar && topbarSecondaryTabs ? topbarSecondaryTabs : moreList;
    if (moreContainer) {
      for (const tabId of orderedMore) {
        const btn = byTab.get(tabId);
        if (!btn) continue;
        moreContainer.appendChild(btn);
        btn.dataset.currentGroup = "more";
        const hidden = isTabHiddenByUser(tabId);
        btn.hidden = hidden;
        if (!hidden && btn.style.display !== "none") visibleMoreCount += 1;
        if (btn.classList.contains("active")) activeInMore = true;
      }
    }

    if (isTopbar) {
      if (moreGroup) moreGroup.hidden = true;
      if (topbarMoreWrap) topbarMoreWrap.hidden = visibleMoreCount === 0;
      syncTopbarMoreBtnUI(activeInMore);
    } else {
      if (topbarMoreWrap) topbarMoreWrap.hidden = true;
      if (moreGroup && moreList) {
        moreGroup.hidden = visibleMoreCount === 0;
        if (activeInMore && layout.moreCollapsed) layout.moreCollapsed = false;
        moreGroup.classList.toggle("is-group-collapsed", Boolean(layout.moreCollapsed));
        moreList.hidden = Boolean(layout.moreCollapsed);
        document.getElementById("navMoreBtn")?.setAttribute("aria-expanded", String(!layout.moreCollapsed));
      }
    }

    updateCollapsedMoreBadge();
    renderSettingsPageVisibilityChips();
  }

  function getTabNumericBadge(tabId) {
    const meta = TAB_META[tabId];
    if (!meta) return { count: 0, hasDot: false };
    let count = 0;
    let hasDot = false;
    if (meta.badgeId) {
      const el = document.getElementById(meta.badgeId);
      const n = parseInt(el?.textContent || "0", 10);
      if (Number.isFinite(n) && n > 0) count += n;
    }
    if (meta.dotId) {
      const el = document.getElementById(meta.dotId);
      if (el && el.style.display !== "none") hasDot = true;
    }
    return { count, hasDot };
  }

  function updateCollapsedMoreBadge() {
    const metaEl = document.getElementById("sidebarMoreBadge");
    const moreGroup = document.getElementById("sidebarMoreGroup");
    if (!metaEl || !moreGroup) return;
    if (!moreGroup.classList.contains("is-group-collapsed")) {
      metaEl.textContent = "";
      return;
    }
    let total = 0;
    let hasDot = false;
    let hasActive = false;
    moreGroup.querySelectorAll(".sidebar-nav-item[data-tab]").forEach((btn) => {
      if (btn.hidden || btn.style.display === "none") return;
      if (btn.classList.contains("active")) hasActive = true;
      const b = getTabNumericBadge(btn.dataset.tab);
      total += b.count;
      if (b.hasDot) hasDot = true;
    });
    if (total > 0) metaEl.textContent = String(total);
    else if (hasActive || hasDot) metaEl.textContent = "●";
    else metaEl.textContent = "";
  }

  document.getElementById("navMoreBtn")?.addEventListener("click", () => {
    layout.moreCollapsed = !layout.moreCollapsed;
    saveLayout();
    renderNavTabs();
  });

  // Auto-overflow into "更多" when sidebar height is too short (sidebar mode only)
  let overflowTimer = null;
  function scheduleAutoOverflowCheck() {
    clearTimeout(overflowTimer);
    overflowTimer = setTimeout(checkAutoOverflow, 120);
  }
  function checkAutoOverflow() {
    if (layout.navMode === "topbar") return;
    if (autoOverflowTabs.size > 0) {
      autoOverflowTabs.clear();
      renderNavTabs();
    }
    let attempts = 0;
    while (navScroll.scrollHeight > navScroll.clientHeight + 8 && attempts < 6) {
      attempts += 1;
      let pick = "";
      for (let i = layout.order.length - 1; i >= 0; i -= 1) {
        const t = layout.order[i];
        if (CORE_NON_HIDEABLE.has(t) || layout.more.includes(t) || autoOverflowTabs.has(t) || isTabHiddenByUser(t)) continue;
        const btn = flatList.querySelector('.sidebar-nav-item[data-tab="' + t + '"]');
        if (!btn || btn.style.display === "none" || btn.classList.contains("active")) continue;
        pick = t;
        break;
      }
      if (!pick) break;
      autoOverflowTabs.add(pick);
      renderNavTabs();
    }
  }
  if (typeof ResizeObserver === "function") {
    const ro = new ResizeObserver(() => scheduleAutoOverflowCheck());
    ro.observe(navScroll);
  }

  // ===== 3. FREE FLAT DRAG-TO-REORDER (WORKS IN SIDEBAR & TOPBAR, ESC CANCEL) =====
  (function initFlatDrag() {
    let dragTabId = "";
    let snapshotBeforeDrag = null;
    let dropTargetTab = "";
    let dropPosition = "after";
    let dropTargetGroup = "";

    function clearIndicators() {
      document.querySelectorAll(".drag-over-before, .drag-over-after").forEach((el) => {
        el.classList.remove("drag-over-before", "drag-over-after");
      });
      document.querySelectorAll(".drag-over-empty").forEach((el) => {
        el.classList.remove("drag-over-empty");
      });
    }

    function removeTabFromLists(tabId) {
      layout.order = layout.order.filter((t) => t !== tabId);
      layout.more = layout.more.filter((t) => t !== tabId);
    }

    document.querySelectorAll(".sidebar-nav-item[data-tab]").forEach((btn) => {
      btn.draggable = true;
      btn.addEventListener("dragstart", (e) => {
        dragTabId = btn.dataset.tab || "";
        snapshotBeforeDrag = JSON.stringify({ order: layout.order, more: layout.more });
        btn.classList.add("is-dragging");
        if (layout.navMode === "sidebar") {
          const moreGroup = document.getElementById("sidebarMoreGroup");
          const moreList = document.getElementById("navSecondaryTabs");
          if (moreGroup) { moreGroup.hidden = false; moreGroup.classList.remove("is-group-collapsed"); }
          if (moreList) moreList.hidden = false;
        }
        e.dataTransfer.effectAllowed = "move";
        try { e.dataTransfer.setData("text/plain", dragTabId); } catch {}
      });

      btn.addEventListener("dragover", (e) => {
        if (!dragTabId || btn.dataset.tab === dragTabId) return;
        e.preventDefault();
        clearIndicators();
        const rect = btn.getBoundingClientRect();
        const isHoriz = layout.navMode === "topbar";
        const before = isHoriz
          ? e.clientX < rect.left + rect.width / 2
          : e.clientY < rect.top + rect.height / 2;
        btn.classList.add(before ? "drag-over-before" : "drag-over-after");
        dropTargetTab = btn.dataset.tab || "";
        dropPosition = before ? "before" : "after";
        dropTargetGroup = btn.dataset.currentGroup || "main";
        if (layout.navMode === "sidebar") {
          const navRect = navScroll.getBoundingClientRect();
          if (e.clientY < navRect.top + 36) navScroll.scrollTop -= 8;
          else if (e.clientY > navRect.bottom - 36) navScroll.scrollTop += 8;
        }
      });

      btn.addEventListener("drop", (e) => {
        if (!dragTabId || !dropTargetGroup) return;
        e.preventDefault();
        autoOverflowTabs.delete(dragTabId);
        removeTabFromLists(dragTabId);
        const arr = dropTargetGroup === "more" ? layout.more : layout.order;
        const idx = arr.indexOf(dropTargetTab);
        if (idx >= 0) arr.splice(dropPosition === "before" ? idx : idx + 1, 0, dragTabId);
        else arr.push(dragTabId);
        saveLayout();
        renderNavTabs();
      });

      btn.addEventListener("dragend", () => {
        btn.classList.remove("is-dragging");
        clearIndicators();
        dragTabId = "";
        dropTargetTab = "";
        dropTargetGroup = "";
        snapshotBeforeDrag = null;
        renderNavTabs();
      });
    });

    sidebar.querySelectorAll(".sidebar-group-list[data-group-list]").forEach((listEl) => {
      listEl.addEventListener("dragover", (e) => {
        if (!dragTabId) return;
        e.preventDefault();
        if (!e.target.closest(".sidebar-nav-item")) {
          clearIndicators();
          listEl.classList.add("drag-over-empty");
          dropTargetGroup = listEl.dataset.groupList || "main";
          dropTargetTab = "";
        }
      });
      listEl.addEventListener("drop", (e) => {
        if (!dragTabId || e.target.closest(".sidebar-nav-item")) return;
        e.preventDefault();
        const g = listEl.dataset.groupList || "main";
        autoOverflowTabs.delete(dragTabId);
        removeTabFromLists(dragTabId);
        (g === "more" ? layout.more : layout.order).push(dragTabId);
        saveLayout();
        renderNavTabs();
      });
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && dragTabId && snapshotBeforeDrag) {
        try {
          const prev = JSON.parse(snapshotBeforeDrag);
          layout.order = prev.order;
          layout.more = prev.more;
        } catch {}
        dragTabId = "";
        snapshotBeforeDrag = null;
        clearIndicators();
        renderNavTabs();
        toast("已取消拖拽排序");
      }
    });
  })();

  // ===== 4. RIGHT-CLICK CONTEXT MENU & HIDE / RESTORE =====
  const ctxMenu = document.getElementById("sidebarContextMenu");
  function closeCtxMenu() {
    if (ctxMenu) ctxMenu.hidden = true;
  }
  document.addEventListener("click", (e) => {
    if (ctxMenu && !ctxMenu.hidden && !ctxMenu.contains(e.target)) closeCtxMenu();
  });

  function moveTab(tabId, delta) {
    const arr = layout.more.includes(tabId) ? layout.more : layout.order;
    const idx = arr.indexOf(tabId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= arr.length) return;
    arr.splice(idx, 1);
    arr.splice(nextIdx, 0, tabId);
    saveLayout();
    renderNavTabs();
  }

  function moveTabToMore(tabId) {
    autoOverflowTabs.delete(tabId);
    layout.order = layout.order.filter((t) => t !== tabId);
    if (!layout.more.includes(tabId)) layout.more.push(tabId);
    layout.moreCollapsed = false;
    saveLayout();
    renderNavTabs();
    toast("已将「" + (TAB_META[tabId]?.label || tabId) + "」移到更多");
  }

  function moveTabFromMore(tabId) {
    autoOverflowTabs.delete(tabId);
    layout.more = layout.more.filter((t) => t !== tabId);
    if (!layout.order.includes(tabId)) layout.order.push(tabId);
    saveLayout();
    renderNavTabs();
    toast("已将「" + (TAB_META[tabId]?.label || tabId) + "」移出更多");
  }

  function hideTab(tabId) {
    if (CORE_NON_HIDEABLE.has(tabId)) return;
    if (!layout.hiddenTabs.includes(tabId)) layout.hiddenTabs.push(tabId);
    saveLayout();
    if (document.getElementById("view-" + tabId)?.classList.contains("active")) {
      document.querySelector('.tab-btn[data-tab="queue"]')?.click();
    }
    renderNavTabs();
    toast("已隐藏「" + (TAB_META[tabId]?.label || tabId) + "」，在 设置 › 常规 › 显示哪些功能 里重新开启");
  }

  function showTab(tabId) {
    layout.hiddenTabs = layout.hiddenTabs.filter((t) => t !== tabId);
    saveLayout();
    renderNavTabs();
    showSavedHint();
  }

  function showAllTabs() {
    layout.hiddenTabs = [];
    saveLayout();
    renderNavTabs();
    showSavedHint();
    toast("已显示全部页面");
  }

  function resetDefaultLayout() {
    layout = defaultLayout();
    autoOverflowTabs.clear();
    saveLayout();
    applyNavModeAndWidth();
    syncStatusLineVisibilityUI();
    showSavedHint();
    toast("已恢复默认导航布局");
  }

  function openContextMenuForTab(tabId, x, y) {
    if (!ctxMenu || !TAB_META[tabId]) return;
    const inMore = layout.more.includes(tabId);
    const arr = inMore ? layout.more : layout.order;
    const idx = arr.indexOf(tabId);
    const canHide = !CORE_NON_HIDEABLE.has(tabId);
    ctxMenu.innerHTML = [
      '<button type="button" class="sidebar-ctx-item" data-ctx-act="up"' + (idx <= 0 ? " disabled" : "") + ">上移</button>",
      '<button type="button" class="sidebar-ctx-item" data-ctx-act="down"' + (idx < 0 || idx >= arr.length - 1 ? " disabled" : "") + ">下移</button>",
      '<div class="sidebar-ctx-sep"></div>',
      inMore
        ? '<button type="button" class="sidebar-ctx-item" data-ctx-act="from-more">从更多移出</button>'
        : '<button type="button" class="sidebar-ctx-item" data-ctx-act="to-more">移到更多</button>',
      '<div class="sidebar-ctx-sep"></div>',
      '<button type="button" class="sidebar-ctx-item danger" data-ctx-act="hide"' + (canHide ? "" : ' disabled title="核心页不可隐藏"') + ">隐藏此页</button>",
    ].join("");
    ctxMenu.hidden = false;
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    ctxMenu.style.left = Math.max(8, Math.min(x, vw - 170)) + "px";
    ctxMenu.style.top = Math.max(8, Math.min(y, vh - 180)) + "px";
    ctxMenu.querySelectorAll("[data-ctx-act]").forEach((item) => {
      item.addEventListener("click", () => {
        const act = item.dataset.ctxAct;
        closeCtxMenu();
        if (act === "up") moveTab(tabId, -1);
        else if (act === "down") moveTab(tabId, 1);
        else if (act === "to-more") moveTabToMore(tabId);
        else if (act === "from-more") moveTabFromMore(tabId);
        else if (act === "hide") hideTab(tabId);
      });
    });
  }

  document.querySelectorAll(".sidebar-nav-item[data-tab]").forEach((btn) => {
    btn.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      openContextMenuForTab(btn.dataset.tab, e.clientX, e.clientY);
    });
  });

  navScroll.addEventListener("keydown", (e) => {
    const items = Array.from(sidebar.querySelectorAll(".sidebar-nav-item[data-tab]")).filter(
      (b) => !b.hidden && b.style.display !== "none" && b.offsetParent !== null
    );
    const idx = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown" && items.length) {
      e.preventDefault();
      items[(idx + 1) % items.length].focus();
    } else if (e.key === "ArrowUp" && items.length) {
      e.preventDefault();
      items[(idx - 1 + items.length) % items.length].focus();
    } else if ((e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) && idx >= 0) {
      e.preventDefault();
      const rect = items[idx].getBoundingClientRect();
      openContextMenuForTab(items[idx].dataset.tab, rect.right, rect.top + 8);
    }
  });

  function renderSettingsPageVisibilityChips() {
    const root = document.getElementById("settingsSidebarPageToggles");
    if (!root) return;
    root.innerHTML = ALL_DEFAULT_TABS.map((tabId) => {
      const meta = TAB_META[tabId];
      const core = CORE_NON_HIDEABLE.has(tabId);
      const hidden = isTabHiddenByUser(tabId);
      return '<button type="button" class="sidebar-page-toggle-chip' + (hidden ? " is-hidden-page" : "") + '" data-toggle-page-vis="' + tabId + '"' +
        (core ? ' disabled title="核心页面不可隐藏"' : ' title="' + (hidden ? "点击恢复显示" : "点击隐藏此页") + '"') + '>' +
        '<span>' + (hidden ? "○ " : "● ") + meta.label + "</span>" +
        (core ? '<span style="font-size:10px;opacity:0.65;">必留</span>' : "") +
        "</button>";
    }).join("");
    root.querySelectorAll("[data-toggle-page-vis]").forEach((chip) => {
      chip.addEventListener("click", () => {
        const t = chip.dataset.togglePageVis;
        if (!t || CORE_NON_HIDEABLE.has(t)) return;
        if (isTabHiddenByUser(t)) showTab(t);
        else hideTab(t);
      });
    });
  }

  document.getElementById("btnSidebarShowAll")?.addEventListener("click", showAllTabs);
  document.getElementById("btnSidebarResetLayout")?.addEventListener("click", resetDefaultLayout);

  // ===== 5. TOPBAR TITLE & CENTERED MAGPIE SETTINGS MODAL =====
  function syncBreadcrumbForMainTab(tabId) {
    const pEl = document.getElementById("topbarPageLabel");
    if (pEl) pEl.textContent = TAB_META[tabId]?.label || tabId;
  }

  function openSettingsPage(category) {
    const dlg = document.getElementById("settingsDialog");
    const btn = document.getElementById("btnOpenSync");
    const view = document.getElementById("view-settings");
    if (!dlg || !view) return;
    settingsOpen = true;
    const cat = (category && SETTINGS_CAT_LABELS[category]) ? category : activeSettingsCategory;
    activeSettingsCategory = cat;
    try { localStorage.setItem(LAST_SETTINGS_CAT_KEY, cat); } catch {}

    if (btn) btn.classList.add("active");
    document.querySelectorAll("#sidebarSettingsDrawer .settings-nav-item[data-settings-tab]").forEach((b) => {
      const on = b.dataset.settingsTab === cat;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    view.querySelectorAll(".settings-pane[data-settings-pane]").forEach((pane) => {
      pane.classList.toggle("active", pane.dataset.settingsPane === cat);
    });
    const titleEl = document.getElementById("settingsPageCategoryTitle");
    if (titleEl) titleEl.textContent = SETTINGS_CAT_LABELS[cat] || "常规";
    const originDesc = document.getElementById("settingsLocalOriginDesc");
    if (originDesc) originDesc.textContent = "本机地址：" + window.location.origin + "（仅监听回环地址，保护本地数据安全）";
    if (!dlg.open) {
      try { dlg.showModal(); } catch { dlg.setAttribute("open", ""); }
    }
  }

  function closeSettingsPage() {
    const dlg = document.getElementById("settingsDialog");
    const btn = document.getElementById("btnOpenSync");
    settingsOpen = false;
    if (btn) btn.classList.remove("active");
    if (dlg && dlg.open) {
      try { dlg.close(); } catch { dlg.removeAttribute("open"); }
    }
  }

  function toggleSettingsPage() {
    const dlg = document.getElementById("settingsDialog");
    if (dlg?.open) {
      closeSettingsPage();
      return false;
    }
    openSettingsPage(activeSettingsCategory);
    return true;
  }

  document.getElementById("btnCloseSettingsDialog")?.addEventListener("click", closeSettingsPage);
  document.getElementById("settingsDialog")?.addEventListener("close", () => {
    settingsOpen = false;
    document.getElementById("btnOpenSync")?.classList.remove("active");
  });

  window.__gcOpenSettingsPage = openSettingsPage;
  window.__gcCloseSettingsPage = closeSettingsPage;
  window.__gcToggleSettingsPage = toggleSettingsPage;
  window.__gcOnMainTabActivated = (tabId) => {
    lastMainTab = tabId;
    if (settingsOpen) closeSettingsPage();
    syncBreadcrumbForMainTab(tabId);
    updateCollapsedMoreBadge();
    if (layout.navMode === "topbar") {
      syncTopbarMoreBtnUI(layout.more.includes(tabId));
    }
  };
  window.__gcOnSettingsCategoryChanged = (cat) => {
    if (SETTINGS_CAT_LABELS[cat]) {
      activeSettingsCategory = cat;
      try { localStorage.setItem(LAST_SETTINGS_CAT_KEY, cat); } catch {}
      const titleEl = document.getElementById("settingsPageCategoryTitle");
      if (titleEl) titleEl.textContent = SETTINGS_CAT_LABELS[cat];
    }
  };

  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key === ",") {
      e.preventDefault();
      openSettingsPage(activeSettingsCategory);
    } else if (e.key === "Escape") {
      closeCtxMenu();
      closeThemeQuickMenu();
      closeTopbarMoreMenu();
    }
  });

  document.getElementById("btnTopbarSearch")?.addEventListener("click", () => {
    if (settingsOpen) {
      document.getElementById("settingsSearchInput")?.focus();
      return;
    }
    if (document.getElementById("view-prompts")?.classList.contains("active")) {
      document.getElementById("promptSearch")?.focus();
      return;
    }
    if (document.getElementById("view-conversations")?.classList.contains("active")) {
      document.getElementById("convSearch")?.focus();
      return;
    }
    openSettingsPage(activeSettingsCategory);
    setTimeout(() => document.getElementById("settingsSearchInput")?.focus(), 40);
  });

  document.getElementById("btnTopbarUpdate")?.addEventListener("click", () => {
    window.__gcSelectSettingsTab?.("about");
  });
  document.getElementById("btnSidebarApplyUpdate")?.addEventListener("click", () => {
    const homeApply = document.getElementById("btnHomeApplyUpdate");
    if (homeApply && document.getElementById("homeUpdateBanner")?.style.display !== "none") {
      homeApply.click();
    } else {
      window.__gcSelectSettingsTab?.("about");
    }
  });

  document.querySelectorAll("[data-jump-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      window.__openCooperationTab?.(btn.dataset.jumpTab);
    });
  });
  document.querySelectorAll("[data-settings-jump]").forEach((btn) => {
    btn.addEventListener("click", () => {
      window.__gcSelectSettingsTab?.(btn.dataset.settingsJump, { anchorId: btn.dataset.settingsAnchor || "" });
    });
  });
  document.getElementById("btnCopyLocalOrigin")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      toast("已复制本机地址：" + window.location.origin);
    } catch {
      toast("本机地址：" + window.location.origin);
    }
  });

  document.getElementById("view-settings")?.addEventListener("change", (e) => {
    if (e.target && e.target.id !== "settingsSearchInput") showSavedHint();
  });

  // ===== 6. SETTINGS SEARCH =====
  (function initSettingsSearch() {
    const input = document.getElementById("settingsSearchInput");
    const clearBtn = document.getElementById("btnClearSettingsSearch");
    const resultsEl = document.getElementById("settingsSearchResults");
    const paneScroll = document.getElementById("settingsPaneScroll");
    if (!input || !resultsEl || !paneScroll) return;

    function runSearch() {
      const q = String(input.value || "").trim().toLowerCase();
      if (clearBtn) clearBtn.hidden = !q;
      if (!q) {
        resultsEl.hidden = true;
        resultsEl.innerHTML = "";
        paneScroll.style.display = "";
        return;
      }
      const hits = [];
      paneScroll.querySelectorAll(".settings-pane[data-settings-pane]").forEach((pane) => {
        const cat = pane.dataset.settingsPane;
        const catLabel = SETTINGS_CAT_LABELS[cat] || cat;
        pane.querySelectorAll(".settings-row").forEach((row, idx) => {
          const label = row.querySelector(".settings-row-label")?.textContent?.trim() || "";
          const desc = row.querySelector(".settings-row-desc")?.textContent?.trim() || "";
          if (!label) return;
          if ((label + " " + desc + " " + catLabel).toLowerCase().includes(q)) {
            if (!row.id) row.id = "settingsRowAuto_" + cat + "_" + idx;
            hits.push({ cat, catLabel, label, desc, rowId: row.id });
          }
        });
      });
      paneScroll.style.display = "none";
      resultsEl.hidden = false;
      if (!hits.length) {
        resultsEl.innerHTML = '<div class="empty" style="padding:20px;">未找到匹配的设置项</div>';
        return;
      }
      resultsEl.innerHTML = hits.map((h) => (
        '<button type="button" class="settings-search-hit" data-hit-cat="' + h.cat + '" data-hit-row="' + h.rowId + '">' +
        '<div><div style="font-size:13px;font-weight:500;">' + h.label.replace(/</g, "&lt;") + '</div>' +
        (h.desc ? '<div style="font-size:11.5px;color:var(--muted);margin-top:2px;">' + h.desc.replace(/</g, "&lt;") + '</div>' : '') +
        '</div><span class="settings-search-hit-cat">' + h.catLabel + "</span></button>"
      )).join("");
      resultsEl.querySelectorAll(".settings-search-hit").forEach((hitBtn) => {
        hitBtn.addEventListener("click", () => {
          input.value = "";
          runSearch();
          window.__gcSelectSettingsTab?.(hitBtn.dataset.hitCat, { anchorId: hitBtn.dataset.hitRow });
        });
      });
    }

    input.addEventListener("input", runSearch);
    clearBtn?.addEventListener("click", () => {
      input.value = "";
      runSearch();
      input.focus();
    });
  })();

  // ===== 7. UNIFIED APPEARANCE (SINGLE SOURCE OF TRUTH: TOPBAR <-> SETTINGS) =====
  let themeMode = (() => {
    try {
      const saved = localStorage.getItem(THEME_MODE_KEY);
      if (saved === "system" || saved === "light" || saved === "dark") return saved;
    } catch {}
    return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  })();

  function resolveEffectiveTheme(mode) {
    if (mode === "system") {
      return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    return mode === "dark" ? "dark" : "light";
  }

  function syncThemeEverywhere() {
    const eff = resolveEffectiveTheme(themeMode);
    const style = document.documentElement.getAttribute("data-style") === "ink" ? "ink" : "song";
    document.documentElement.setAttribute("data-theme-mode", themeMode);
    if (typeof window.__gcApplyTheme === "function") {
      window.__gcApplyTheme(eff, themeMode !== "system");
    } else {
      document.documentElement.setAttribute("data-theme", eff);
    }
    document.querySelectorAll("[data-theme-mode]").forEach((b) => {
      b.classList.toggle("active", b.dataset.themeMode === themeMode);
    });
    document.querySelectorAll("[data-quick-theme]").forEach((b) => {
      b.classList.toggle("active", b.dataset.quickTheme === themeMode);
    });
    document.querySelectorAll("[data-quick-style]").forEach((b) => {
      b.classList.toggle("active", b.dataset.quickStyle === style);
    });
    const qLbl = document.getElementById("quickStyleLabel");
    if (qLbl) {
      const styleName = style === "ink" ? "水墨" : "宋韵";
      const modeName = themeMode === "system" ? "自动" : (eff === "dark" ? "深色" : "浅色");
      qLbl.textContent = styleName + " · " + modeName;
    }
  }

  function setThemeMode(mode) {
    themeMode = (mode === "system" || mode === "dark" || mode === "light") ? mode : "light";
    try { localStorage.setItem(THEME_MODE_KEY, themeMode); } catch {}
    syncThemeEverywhere();
    showSavedHint();
  }

  window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", () => {
    if (themeMode === "system") syncThemeEverywhere();
  });

  document.querySelectorAll("[data-theme-mode]").forEach((btn) => {
    btn.addEventListener("click", () => setThemeMode(btn.dataset.themeMode));
  });
  document.querySelectorAll("[data-quick-theme]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setThemeMode(btn.dataset.quickTheme);
      closeThemeQuickMenu();
    });
  });
  document.querySelectorAll("[data-quick-style]").forEach((btn) => {
    btn.addEventListener("click", () => {
      window.__gcApplyStyle?.(btn.dataset.quickStyle, true);
      syncThemeEverywhere();
      showSavedHint();
      closeThemeQuickMenu();
    });
  });
  document.getElementById("btnStyleSong")?.addEventListener("click", () => setTimeout(() => { syncThemeEverywhere(); showSavedHint(); }, 0));
  document.getElementById("btnStyleInk")?.addEventListener("click", () => setTimeout(() => { syncThemeEverywhere(); showSavedHint(); }, 0));

  const themeQuickBtn = document.getElementById("btnQuickStyle");
  const themeQuickMenu = document.getElementById("themeQuickMenu");
  function closeThemeQuickMenu() {
    if (themeQuickMenu) themeQuickMenu.hidden = true;
    themeQuickBtn?.setAttribute("aria-expanded", "false");
  }
  themeQuickBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!themeQuickMenu) return;
    const open = themeQuickMenu.hidden;
    themeQuickMenu.hidden = !open;
    themeQuickBtn.setAttribute("aria-expanded", String(open));
  });
  document.addEventListener("click", (e) => {
    if (themeQuickMenu && !themeQuickMenu.hidden && !themeQuickMenu.contains(e.target) && !themeQuickBtn?.contains(e.target)) {
      closeThemeQuickMenu();
    }
  });

  function applyAccent(acc, persist = true) {
    const val = acc || "default";
    if (val === "default") document.documentElement.removeAttribute("data-accent");
    else document.documentElement.setAttribute("data-accent", val);
    if (persist) {
      try { localStorage.setItem(ACCENT_KEY, val); } catch {}
    }
    document.querySelectorAll(".accent-dot[data-accent]").forEach((d) => {
      d.classList.toggle("active", d.dataset.accent === val);
    });
  }
  applyAccent((() => { try { return localStorage.getItem(ACCENT_KEY) || "default"; } catch { return "default"; } })(), false);
  document.querySelectorAll(".accent-dot[data-accent]").forEach((dot) => {
    dot.addEventListener("click", () => {
      applyAccent(dot.dataset.accent, true);
      showSavedHint();
    });
  });

  function applyFontScale(scaleStr, persist = true) {
    const num = Number(scaleStr);
    const clamped = Number.isFinite(num) && num >= 100 && num <= 150 ? num : 100;
    document.documentElement.style.setProperty("--ui-font-scale", String(clamped / 100));
    if (persist) {
      try { localStorage.setItem(FONT_SCALE_KEY, String(clamped)); } catch {}
    }
    document.querySelectorAll("[data-font-scale]").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.fontScale) === clamped);
    });
  }
  applyFontScale((() => { try { return localStorage.getItem(FONT_SCALE_KEY) || "100"; } catch { return "100"; } })(), false);
  document.querySelectorAll("[data-font-scale]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyFontScale(btn.dataset.fontScale, true);
      showSavedHint();
    });
  });

  function applyReducedMotion(on, persist = true) {
    const enabled = Boolean(on);
    document.body.classList.toggle("reduced-motion", enabled);
    if (persist) {
      try { localStorage.setItem(REDUCED_MOTION_KEY, enabled ? "1" : "0"); } catch {}
    }
    document.querySelectorAll("[data-reduced-motion]").forEach((b) => {
      b.classList.toggle("active", (b.dataset.reducedMotion === "1") === enabled);
    });
  }
  applyReducedMotion((() => { try { return localStorage.getItem(REDUCED_MOTION_KEY) === "1"; } catch { return false; } })(), false);
  document.querySelectorAll("[data-reduced-motion]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyReducedMotion(btn.dataset.reducedMotion === "1", true);
      showSavedHint();
    });
  });

  document.getElementById("btnExportLayoutConfig")?.addEventListener("click", () => {
    const payload = {
      version: 2,
      exported_at: new Date().toISOString(),
      sidebar_layout: layout,
      theme_mode: themeMode,
      style: document.documentElement.getAttribute("data-style") || "song",
      accent: document.documentElement.getAttribute("data-accent") || "default",
      font_scale: (() => { try { return localStorage.getItem(FONT_SCALE_KEY) || "100"; } catch { return "100"; } })(),
      reduced_motion: document.body.classList.contains("reduced-motion"),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "chouchoupaw-layout-config.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("已导出侧边栏与外观布局配置");
  });

  document.getElementById("importLayoutConfigFile")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data?.sidebar_layout) {
        localStorage.setItem(LAYOUT_KEY, JSON.stringify(data.sidebar_layout));
        layout = loadLayout();
        applyNavModeAndWidth();
      }
      if (data?.style) window.__gcApplyStyle?.(data.style, true);
      if (data?.theme_mode) setThemeMode(data.theme_mode);
      if (data?.accent) applyAccent(data.accent, true);
      if (data?.font_scale) applyFontScale(data.font_scale, true);
      if (typeof data?.reduced_motion === "boolean") applyReducedMotion(data.reduced_motion, true);
      syncStatusLineVisibilityUI();
      toast("已导入侧边栏与外观布局配置");
    } catch (err) {
      toast("导入布局配置失败：" + (err?.message || err));
    } finally {
      e.target.value = "";
    }
  });

  // ===== 8. BOTTOM STATUS LINE (ERROR > MESH CONNECTED > LOCAL HEALTHY) =====
  let sseAlive = true;
  let tunnelSummary = { state: "local", provider: "", url: "", error: "" };
  const startedAtMs = Date.now();

  function formatUptime() {
    const mins = Math.max(1, Math.floor((Date.now() - startedAtMs) / 60000));
    if (mins < 60) return mins + " 分钟";
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return h + " 小时 " + m + " 分";
  }

  function renderBottomStatusLine() {
    const line = document.getElementById("sidebarStatusLine");
    const dot = document.getElementById("sidebarStatusDot");
    const txt = document.getElementById("sidebarStatusText");
    if (!line || !dot || !txt) return;

    let severity = "ok";
    let label = "本机服务运行中";
    if (!sseAlive) {
      severity = "error";
      label = "本机同步已断开";
    } else if (tunnelSummary.state === "error") {
      severity = "error";
      label = tunnelSummary.error || "组网已断开";
    } else if (tunnelSummary.state === "connected") {
      severity = "ok";
      label = (tunnelSummary.provider || "组网") + " 已连";
    }

    dot.className = "sidebar-status-dot " + (severity === "error" ? "error" : "ok");
    txt.textContent = label;
    line.classList.toggle("is-error", severity === "error");
    line.hidden = !layout.showStatusLine && severity !== "error";

    line.title = [
      "状态：" + label,
      "本机地址：" + window.location.origin,
      tunnelSummary.url ? ("组网地址：" + tunnelSummary.url) : "组网：仅本机",
      "本次运行：" + formatUptime(),
      "点击打开服务器页 · 右键复制本机地址",
    ].join("\n");
  }

  function syncStatusLineVisibilityUI() {
    document.querySelectorAll("[data-status-line-visible]").forEach((b) => {
      b.classList.toggle("active", (b.dataset.statusLineVisible === "1") === Boolean(layout.showStatusLine));
    });
    renderBottomStatusLine();
  }

  document.querySelectorAll("[data-status-line-visible]").forEach((btn) => {
    btn.addEventListener("click", () => {
      layout.showStatusLine = btn.dataset.statusLineVisible === "1";
      saveLayout();
      syncStatusLineVisibilityUI();
      showSavedHint();
    });
  });

  document.getElementById("sidebarStatusLine")?.addEventListener("click", () => {
    window.__openCooperationTab?.("hosts");
  });
  document.getElementById("sidebarStatusLine")?.addEventListener("contextmenu", async (e) => {
    e.preventDefault();
    try {
      await navigator.clipboard.writeText(window.location.origin);
      toast("已复制本机地址：" + window.location.origin);
    } catch {
      toast("本机地址：" + window.location.origin);
    }
  });

  window.__gcOnSseStatusChanged = (connected) => {
    sseAlive = Boolean(connected);
    renderBottomStatusLine();
  };
  window.__gcOnTunnelStatusChanged = (info) => {
    if (info && typeof info === "object") {
      tunnelSummary = {
        state: info.state || "local",
        provider: info.provider || "",
        url: info.url || "",
        error: info.error || "",
      };
      renderBottomStatusLine();
    }
  };

  setInterval(() => {
    updateCollapsedMoreBadge();
    renderBottomStatusLine();
  }, 5000);

  // ===== 8.5 MAGPIE-STYLE SEGMENTED TOGGLES INSIDE #view-settings =====
  (function initMagpieSettingsControls() {
    const settingsView = document.getElementById("view-settings");
    if (!settingsView) return;

    function isEn() {
      return document.documentElement.getAttribute("data-lang") === "en";
    }

    function upgradeSwitches(root) {
      root.querySelectorAll(".hig-switch").forEach((lbl) => {
        const track = lbl.querySelector(".hig-switch-track");
        const input = lbl.querySelector('input[type="checkbox"]');
        if (!track || !input || track.dataset.magpieUpgraded === "1") return;
        track.dataset.magpieUpgraded = "1";
        const offSpan = document.createElement("span");
        offSpan.className = "magpie-opt magpie-opt-off";
        offSpan.textContent = isEn() ? "Off" : "关闭";
        const onSpan = document.createElement("span");
        onSpan.className = "magpie-opt magpie-opt-on";
        onSpan.textContent = isEn() ? "On" : "开启";
        track.appendChild(offSpan);
        track.appendChild(onSpan);

        offSpan.addEventListener("click", (e) => {
          if (!input.checked) e.preventDefault();
        });
        onSpan.addEventListener("click", (e) => {
          if (input.checked) e.preventDefault();
        });
      });
    }

    function upgradeLegacyToggleBtn(btnId, offZh, onZh, offEn, onEn, isOnFn) {
      const origBtn = document.getElementById(btnId);
      if (!origBtn || origBtn.dataset.magpieSeg === "1") return;
      origBtn.dataset.magpieSeg = "1";
      origBtn.style.display = "none";
      const seg = document.createElement("div");
      seg.className = "style-seg";
      seg.setAttribute("role", "group");
      const bOff = document.createElement("button");
      bOff.type = "button";
      bOff.className = "style-seg-btn";
      const bOn = document.createElement("button");
      bOn.type = "button";
      bOn.className = "style-seg-btn";
      seg.appendChild(bOff);
      seg.appendChild(bOn);
      origBtn.parentNode.insertBefore(seg, origBtn);

      function sync() {
        const on = Boolean(isOnFn());
        bOff.textContent = isEn() ? offEn : offZh;
        bOn.textContent = isEn() ? onEn : onZh;
        bOff.classList.toggle("active", !on);
        bOn.classList.toggle("active", on);
      }
      bOff.addEventListener("click", () => {
        if (isOnFn()) { origBtn.click(); sync(); showSavedHint(); }
      });
      bOn.addEventListener("click", () => {
        if (!isOnFn()) { origBtn.click(); sync(); showSavedHint(); }
      });
      sync();
      return sync;
    }

    upgradeSwitches(settingsView);
    const syncMountainSeg = upgradeLegacyToggleBtn(
      "btnToggleMountain", "关闭", "开启", "Off", "On",
      () => !document.body.classList.contains("no-mountain")
    );
    const syncCompactSeg = upgradeLegacyToggleBtn(
      "btnToggleCompact", "卡片", "紧凑", "Cards", "Compact",
      () => document.body.classList.contains("compact-mode")
    );

    const mo = new MutationObserver(() => upgradeSwitches(settingsView));
    mo.observe(settingsView, { childList: true, subtree: true });

    const langMo = new MutationObserver(() => {
      const en = isEn();
      settingsView.querySelectorAll(".magpie-opt-off").forEach((el) => { el.textContent = en ? "Off" : "关闭"; });
      settingsView.querySelectorAll(".magpie-opt-on").forEach((el) => { el.textContent = en ? "On" : "开启"; });
      syncMountainSeg?.();
      syncCompactSeg?.();
    });
    langMo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-lang"] });
  })();

  // Initial boot
  applyNavModeAndWidth();
  syncBreadcrumbForMainTab(lastMainTab);
  syncThemeEverywhere();
  syncStatusLineVisibilityUI();
  setTimeout(scheduleAutoOverflowCheck, 200);
})();
