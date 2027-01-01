/* ChouChouPaw Ops Module: Tunnel One-Click Selector, Local PIN Gate, & Dual-Target Reverse Research Bridge */
(function () {
  const hooks = window.__COOPERATION_HOOKS__;
  if (!hooks) return;

  const { api, toast, esc, copyText } = hooks;

  let tunnelState = null;
  let tunnelOptionsView = null;
  let tunnelSwitching = false;
  let sseConnectedState = true;
  let mcpProbing = false;
  let mcpStartingLocal = false;
  let pinState = null;
  let researchState = null;
  let toolCatalogState = null;
  let catalogSearchQuery = "";
  let catalogModeFilter = "all"; // all | ro | rw
  let auditModalTab = "audit";
  let auditModalData = {
    audit: { path: "", entries: [] },
    snapshots: { dir: "", snapshots: [] },
    trace: { enabled: false, path: "", entries: [] },
    control: { paused: false, reason: "", updatedAt: null },
  };

  // ===== 1. FLOATING LOCAL PIN APPROVAL BANNER =====
  function renderPinBanner() {
    const el = document.getElementById("pinApprovalBanner");
    if (!el) return;
    const pending = Array.isArray(pinState?.pending) ? pinState.pending : [];
    if (!pending.length) {
      el.style.display = "none";
      el.innerHTML = "";
      return;
    }

    const req = pending[0];
    el.style.display = "block";
    el.innerHTML =
      '<div class="pin-banner-inner">' +
        '<div class="pin-banner-head">' +
          '<span class="pin-banner-badge">🔐 本地 PIN 授权</span>' +
          '<strong>' + esc(req.tool) + '</strong>' +
          '<span class="card-meta">待确认 · 共 ' + pending.length + ' 条</span>' +
        '</div>' +
        (req.args_summary ? '<div class="pin-banner-args">' + esc(req.args_summary) + '</div>' : '') +
        '<div class="pin-banner-row">' +
          '<span class="card-meta">本次验证码：</span>' +
          '<code class="pin-code-display" title="核对验证码并输入放行">' + esc(req.pin) + '</code>' +
          '<input id="pinApproveInput" class="pin-input" type="text" inputmode="numeric" maxlength="6" placeholder="输入 6 位 PIN" autocomplete="off" />' +
          '<button id="btnPinAllowWindow" class="btn xs ok" type="button">放行 ' + esc(pinState?.ttl_minutes || 30) + ' 分钟</button>' +
          '<button id="btnPinAllowOnce" class="btn xs primary" type="button">仅放行本次</button>' +
          '<button id="btnPinDeny" class="btn xs danger" type="button">拒绝</button>' +
        '</div>' +
      '</div>';

    const submitDecision = async (action) => {
      const entered = (document.getElementById("pinApproveInput")?.value || "").trim();
      if (action !== "deny" && !entered) {
        toast("请输入上方显示的 6 位 PIN 码以确认授权");
        document.getElementById("pinApproveInput")?.focus();
        return;
      }
      try {
        const res = await api("/api/cooperation/pin/decision", {
          method: "POST",
          body: JSON.stringify({ id: req.id, pin: entered, action }),
        });
        if (res?.status) {
          pinState = res.status;
          renderPinBanner();
          renderPinSettings();
        }
        toast(action === "deny" ? "已拒绝本次操作" : (action === "allow_window" ? "PIN 已验证，已开启临时放行窗口" : "PIN 已验证，已放行本次操作"));
      } catch (err) {
        toast(err?.message || "PIN 校验失败");
      }
    };

    const btnWin = document.getElementById("btnPinAllowWindow");
    const btnOnce = document.getElementById("btnPinAllowOnce");
    const btnDeny = document.getElementById("btnPinDeny");
    const inp = document.getElementById("pinApproveInput");
    if (btnWin) btnWin.onclick = () => submitDecision("allow_window");
    if (btnOnce) btnOnce.onclick = () => submitDecision("allow_once");
    if (btnDeny) btnDeny.onclick = () => submitDecision("deny");
    if (inp) {
      inp.onkeydown = (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          submitDecision("allow_window");
        }
      };
    }
  }

  // ===== 2. TUNNEL SELECTOR (UNIFIED SELECT -> APPLY -> VERIFY/ROLLBACK + OAUTH REVOKE) =====
  let tunnelConfigFocus = "";
  let tunnelPendingOption = "";
  let tunnelTsMode = ""; // "" (auto) | "serve" | "funnel"
  let tunnelCfMode = ""; // "" (auto) | "named" | "quick"
  let tunnelMoreOpen = false;
  let tunnelSwitchSeq = 0;
  let tunnelStartingFallbackTimer = null;
  let autoTunnelApplyAttempted = false;
  let lastToastedSelfHealAt = "";
  let oauthClientsOpen = false;
  let oauthClientsLoading = false;
  let oauthClientsList = null;

  function formatVerifiedHm(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return hh + ":" + mm;
  }

  async function loadOAuthClientsList() {
    oauthClientsLoading = true;
    renderTunnelSelector();
    try {
      const res = await api("/api/cooperation/tunnel/oauth-clients");
      oauthClientsList = Array.isArray(res?.clients) ? res.clients : [];
    } catch {
      oauthClientsList = [];
    } finally {
      oauthClientsLoading = false;
      renderTunnelSelector();
    }
  }

  async function submitTunnelSwitch(payload, successMsg, { silent = false } = {}) {
    const seq = ++tunnelSwitchSeq;
    const prevState = tunnelState ? { ...tunnelState } : null;
    if (tunnelStartingFallbackTimer) {
      clearTimeout(tunnelStartingFallbackTimer);
      tunnelStartingFallbackTimer = null;
    }
    tunnelSwitching = true;
    if (!silent) toast("应用中，正在切换并验证连接…");
    renderTunnelSelector();
    try {
      const res = await api("/api/cooperation/tunnel/switch", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (seq !== tunnelSwitchSeq) return false;
      const prevLocal = tunnelState?.local_mcp || null;
      tunnelState = res?.local_mcp ? res : { ...res, ...(prevLocal ? { local_mcp: prevLocal } : {}) };
      if (res?.options_view?.options) tunnelOptionsView = res.options_view;
      tunnelConfigFocus = res.active_provider || "";
      tunnelPendingOption = "";
      tunnelTsMode = "";
      tunnelCfMode = "";
      tunnelUrlEditing = false;
      tunnelAddrDirtyForApply = false;
      tunnelSwitching = false;
      renderTunnelSelector();
      renderMcpStatusPill();
      if (res.starting) {
        if (!silent && successMsg) toast(successMsg + "（后台握手连接中…）");
        tunnelStartingFallbackTimer = setTimeout(() => {
          tunnelStartingFallbackTimer = null;
          if (seq === tunnelSwitchSeq && tunnelState?.starting) {
            refreshTunnelStatus({ probe: true, force: true });
          }
        }, 4500);
      } else {
        const layerState = res?.tunnel_layer?.state;
        if (layerState === "connected" || res.active_provider === "off") {
          if (!silent) toast("✓ " + (successMsg || "连接方式已生效"));
        } else if (layerState === "disconnected") {
          if (!silent) toast("连接未连通：" + (res?.tunnel_layer?.probe_error || res?.last_error || "请检查隧道进程与网络"));
        } else if (!silent && successMsg) {
          toast(successMsg);
        }
      }
      return true;
    } catch (err) {
      if (seq !== tunnelSwitchSeq) return false;
      if (prevState) tunnelState = prevState;
      tunnelSwitching = false;
      if (!silent) toast(err?.message || "切换失败，已保持原连接");
      renderTunnelSelector();
      renderMcpStatusPill();
      refreshTunnelStatus({ probe: true });
      return false;
    }
  }

  let tunnelUrlEditing = false;
  let tunnelAddrDirtyForApply = false;
  let tunnelLocalSavedAddrs = {};
  let embeddedTsState = null;
  let embeddedTsBusy = false;
  function notifyEmbeddedTsSync() {
    try { window.__gcSyncEmbeddedTsUi?.(embeddedTsState, embeddedTsBusy); } catch {}
  }
  window.__gcOnEmbeddedTsStateUpdated = (comp, busy) => {
    if (comp && typeof comp === "object") embeddedTsState = comp;
    if (typeof busy === "boolean") embeddedTsBusy = busy;
    const activeEl = document.activeElement;
    const isTypingTunnel = tunnelUrlEditing && activeEl && activeEl.id === "tunnelFullUrlInput";
    if (!isTypingTunnel) {
      renderTunnelSelector();
    }
  };
  function getLocalSavedNetAddr(targetKey) {
    if (!targetKey) return "";
    if (tunnelLocalSavedAddrs[targetKey]) return tunnelLocalSavedAddrs[targetKey];
    try { return localStorage.getItem("gc-net-addr-" + targetKey) || ""; } catch { return ""; }
  }
  function setLocalSavedNetAddr(targetKey, val) {
    if (!targetKey) return;
    tunnelLocalSavedAddrs[targetKey] = val;
    try {
      if (val) localStorage.setItem("gc-net-addr-" + targetKey, val);
      else localStorage.removeItem("gc-net-addr-" + targetKey);
    } catch {}
  }

  function normalizeUserTunnelAddress(raw, mode) {
    const s = String(raw || "").trim();
    if (!s) return { fullUrl: "", ngrokDomain: "", customBase: "" };
    let withProto = /^https?:\/\//i.test(s) ? s : ("https://" + s.replace(/^\/+/, ""));
    withProto = withProto.replace(/\/+$/, "");
    const base = withProto.replace(/\/mcp$/i, "");
    const hostOnly = base.replace(/^https?:\/\//i, "").split("/")[0].trim();
    return {
      fullUrl: base + "/mcp",
      ngrokDomain: mode === "ngrok" ? hostOnly : "",
      customBase: base,
    };
  }

  function renderTunnelSelector() {
    const root = document.getElementById("tunnelSelectorRoot");
    if (!root) return;
    if (!tunnelState) {
      root.innerHTML = '<div class="card-meta">正在检测这台电脑的连接状态…</div>';
      return;
    }

    const active = tunnelState.active_provider || "off";
    const activeOptionId = tunnelOptionsView?.active_option_id || active;
    const activeOptionTitle = tunnelOptionsView?.active_option_title || (active === "off" ? "已关闭" : active);
    try {
      const layer = tunnelState?.tunnel_layer || {};
      const errMsg = layer.probe_error || tunnelState?.last_error || "";
      if (active && active !== "off") {
        const providerName = active === "tailscale" ? "Tailscale" : active === "cloudflare" ? "Cloudflare" : active === "ngrok" ? "ngrok" : "远程组网";
        if (layer.state === "error" || (errMsg && !tunnelState?.starting && !layer.reachable)) {
          window.__gcOnTunnelStatusChanged?.({ state: "error", provider: providerName, url: tunnelState?.public_url || "", error: providerName + " 已断开" });
        } else if (tunnelState?.public_url || layer.reachable || layer.state === "ok" || layer.state === "connected") {
          window.__gcOnTunnelStatusChanged?.({ state: "connected", provider: providerName, url: tunnelState?.public_url || "" });
        } else {
          window.__gcOnTunnelStatusChanged?.({ state: "local", provider: providerName, url: "" });
        }
      } else {
        window.__gcOnTunnelStatusChanged?.({ state: "local", provider: "", url: "" });
      }
    } catch {}
    const opts = Array.isArray(tunnelOptionsView?.options) ? tunnelOptionsView.options : [];
    const optById = Object.fromEntries(opts.map((o) => [o.id, o]));
    const tsServeOpt = optById.tailscale_serve || null;
    const tsFunnelOpt = optById.tailscale_funnel || null;
    const cfNamedOpt = optById.cloudflare_named || null;
    const cfQuickOpt = optById.cloudflare_quick || null;
    const ngrokOpt = optById.ngrok || null;

    const tabForOptId = (oid) => {
      if (oid === "tailscale_serve" || oid === "tailscale_funnel" || oid === "tailscale") return "tailscale";
      if (oid === "cloudflare_named" || oid === "cloudflare_quick" || oid === "cloudflare") return "cloudflare";
      if (oid === "ngrok") return "ngrok";
      if (oid === "custom") return "custom";
      return "off";
    };

    const activeTab = tabForOptId(activeOptionId);
    const selectedId = tunnelPendingOption || activeOptionId;
    const selectedTab = tabForOptId(selectedId);
    const activeTsMode = tunnelTsMode
      || (selectedId === "tailscale_funnel" || tsFunnelOpt?.active ? "funnel" : "serve");
    const activeCfMode = tunnelCfMode
      || (selectedId === "cloudflare_quick" || cfQuickOpt?.active ? "quick" : "named");

    const effectiveTargetId = selectedTab === "tailscale"
      ? (activeTsMode === "funnel" ? "tailscale_funnel" : "tailscale_serve")
      : (selectedTab === "cloudflare"
          ? (activeCfMode === "quick" ? "cloudflare_quick" : "cloudflare_named")
          : selectedTab);
    const isPendingChange = effectiveTargetId !== activeOptionId;
    const selectedOpt = optById[effectiveTargetId] || null;
    const selectedTitle = selectedOpt
      ? selectedOpt.title
      : (effectiveTargetId === "custom" ? "自定义地址" : (effectiveTargetId === "off" ? "关闭远程连接" : effectiveTargetId));

    // 1. Top 1-line current connection bar + expandable OAuth clients
    const verifiedHm = formatVerifiedHm(tunnelOptionsView?.last_verified_at || tunnelState.last_verified_at || tunnelState.tunnel_layer?.checked_at);
    const curConnected = active !== "off" && tunnelState.tunnel_layer?.state === "connected";
    const curDisconnected = active !== "off" && tunnelState.tunnel_layer?.state === "disconnected";
    const curDotCls = curConnected ? "ok" : (curDisconnected ? "danger" : "");
    const curStateWord = active === "off" ? "未开启" : (curConnected ? "已连通" : (curDisconnected ? "未连通" : "连接中"));
    const oauthInfo = tunnelState.oauth_persistence || null;
    const clientCount = oauthInfo?.exists ? (oauthInfo.client_count || 0) : 0;

    let oauthListHtml = "";
    if (oauthClientsOpen) {
      if (oauthClientsLoading && !oauthClientsList) {
        oauthListHtml = '<div class="card-meta" style="margin-top:6px;">正在读取已授权客户端…</div>';
      } else if (!oauthClientsList || !oauthClientsList.length) {
        oauthListHtml = '<div class="card-meta" style="margin-top:6px;">当前暂无已授权客户端。</div>';
      } else {
        oauthListHtml = '<div style="margin-top:6px;border:1px solid var(--border);border-radius:8px;padding:6px 8px;display:flex;flex-direction:column;gap:6px;">' +
          oauthClientsList.map((c) => {
            const shortId = String(c.client_id || "").slice(0, 14);
            const activeStr = c.last_active_at ? ("最近活跃 " + formatVerifiedHm(c.last_active_at)) : "";
            return (
              '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;">' +
                '<div style="min-width:0;flex:1;">' +
                  '<div style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(c.client_name || "MCP Client") + ' <code style="font-size:10.5px;opacity:.7;">' + esc(shortId) + '</code></div>' +
                  '<div class="card-meta" style="font-size:11px;">' + esc([activeStr, "令牌 " + (c.active_refresh_tokens || 0)].filter(Boolean).join(" · ")) + '</div>' +
                '</div>' +
                '<button type="button" class="btn xs danger" data-oauth-revoke="' + esc(c.client_id) + '">停止授权</button>' +
              '</div>'
            );
          }).join("") +
        '</div>';
      }
    }

    const oauthDrawerHtml = oauthClientsOpen
      ? '<div class="ops-net-oauth-backdrop" id="opsNetOauthBackdrop"></div>'
        + '<div class="ops-net-oauth-drawer" role="dialog" aria-label="已授权的远程客户端">'
        + '<div class="ops-net-oauth-head">'
          + '<div>'
            + '<strong>已授权的远程客户端（' + clientCount + '）</strong>'
            + '<div class="card-meta" style="margin-top:2px;">已通过 OAuth 获准调用本机 MCP 的外部客户端，可随时停止授权。</div>'
          + '</div>'
          + '<button id="btnCloseOAuthDrawer" class="btn xs ghost" type="button">关闭</button>'
        + '</div>'
        + (oauthListHtml || '<div class="card-meta">当前暂无已授权客户端。</div>')
        + '</div>'
      : '';
    const topSummaryHtml =
      '<div class="ops-net-top-summary">' +
        '<div class="ops-net-head-left">' +
          '<div class="ops-net-title-line">' +
            '<strong class="ops-net-title">网络连接</strong>' +
            '<span class="ops-net-live-summary" aria-live="polite">' +
              '<span class="ink-dot ' + curDotCls + '"></span>' +
              '<span>当前生效：' + esc(active === "off" ? "仅本机（未开启远程）" : activeOptionTitle) + '</span>' +
              '<span class="ops-net-state-word is-' + (curDotCls || 'off') + '">' + esc(curStateWord) + '</span>' +
            '</span>' +
            (verifiedHm ? '<span class="card-meta ops-net-verified">上次验证 ' + esc(verifiedHm) + '</span>' : '') +
          '</div>' +
          '<div class="ops-net-subtitle">选择让云端 AI 或其他设备访问本机 MCP 的通道；切换上方标签仅预览配置，点击「应用更改」才会切换</div>' +
        '</div>' +
        '<button id="btnToggleOAuthClients" class="ops-net-oauth-btn" type="button" title="查看并管理已获得本机 MCP 访问授权的远程客户端（可随时撤销授权）">' +
          '<span>已授权客户端</span>' +
          '<span class="ops-net-oauth-count">' + clientCount + '</span>' +
          '<span class="mcp-tool-entry-chevron" aria-hidden="true">›</span>' +
        '</button>' +
      '</div>' + oauthDrawerHtml;

    // 2. Five compact tabs with status dots (click only switches panel below; never mutates active connection)
    const tabDotCls = (tabKey) => {
      if (tabKey === "tailscale") {
        if (tsServeOpt?.active || tsFunnelOpt?.active) return curConnected ? "ok" : "warn";
        return (tsServeOpt?.installed || tsFunnelOpt?.installed) ? "ok" : "";
      }
      if (tabKey === "cloudflare") {
        if (cfNamedOpt?.active || cfQuickOpt?.active) return curConnected ? "ok" : "warn";
        return (cfNamedOpt?.installed || cfQuickOpt?.installed) ? "ok" : "";
      }
      if (tabKey === "ngrok") {
        if (ngrokOpt?.quota_exhausted) return "danger";
        if (ngrokOpt?.active) return curConnected ? "ok" : "warn";
        return ngrokOpt?.installed ? "ok" : "";
      }
      if (tabKey === "custom") return activeTab === "custom" ? (curConnected ? "ok" : "warn") : "";
      return activeTab === "off" ? "ok" : "";
    };
    const fiveTabs = [
      { key: "tailscale", label: "Tailscale" },
      { key: "cloudflare", label: "Cloudflare" },
      { key: "ngrok", label: "ngrok" },
      { key: "custom", label: "自定义地址" },
      { key: "off", label: "关闭连接" },
    ];
    const tabsBarHtml =
      '<div class="ops-net-section-label">连接方式</div>' +
      '<div class="style-seg ops-net-tabs" role="tablist" aria-label="这台电脑的远程连接方式">' +
        fiveTabs.map((t) =>
          '<button type="button" class="style-seg-btn' + (selectedTab === t.key ? ' active' : '') + '" role="tab" aria-selected="' + (selectedTab === t.key ? 'true' : 'false') + '" data-net-tab="' + esc(t.key) + '">' +
            '<span class="ink-dot ' + tabDotCls(t.key) + '"></span>' +
            '<span>' + esc(t.label) + '</span>' +
          '</button>'
        ).join("") +
      '</div>';

    // 3. Compact single-panel body for the selected tab ONLY (layered: status -> address -> links & apply action)
    let subModeSegHtml = "";
    if (selectedTab === "tailscale" && tsServeOpt && tsFunnelOpt) {
      subModeSegHtml =
        '<div class="ops-net-subseg" role="group" aria-label="Tailscale 模式">' +
          '<button type="button" class="ops-net-subseg-btn' + (activeTsMode === "funnel" ? ' active' : '') + '" data-net-ts-mode="funnel">公网直连（推荐）' + (tsFunnelOpt.active ? ' · 当前' : '') + '</button>' +
          '<button type="button" class="ops-net-subseg-btn' + (activeTsMode === "serve" ? ' active' : '') + '" data-net-ts-mode="serve">私有组网' + (tsServeOpt.active ? ' · 当前' : '') + '</button>' +
        '</div>';
    } else if (selectedTab === "cloudflare" && cfNamedOpt && cfQuickOpt) {
      subModeSegHtml =
        '<div class="ops-net-subseg" role="group" aria-label="Cloudflare 模式">' +
          '<button type="button" class="ops-net-subseg-btn' + (activeCfMode === "named" ? ' active' : '') + '" data-net-cf-mode="named">自有域名' + (cfNamedOpt.active ? ' · 当前' : '') + '</button>' +
          '<button type="button" class="ops-net-subseg-btn' + (activeCfMode === "quick" ? ' active' : '') + '" data-net-cf-mode="quick">临时地址' + (cfQuickOpt.active ? ' · 当前' : '') + '</button>' +
        '</div>';
    }

    const currentInputDefault = (() => {
      const localOverride = getLocalSavedNetAddr(effectiveTargetId) || getLocalSavedNetAddr(selectedTab);
      if (effectiveTargetId === "ngrok") {
        if (localOverride) return localOverride;
        return tunnelState.ngrok_domain ? ("https://" + tunnelState.ngrok_domain.replace(/^https?:\/\//i, "").replace(/\/mcp$/i, "") + "/mcp") : (selectedOpt?.address || "");
      }
      if (effectiveTargetId === "cloudflare_named") {
        return localOverride || selectedOpt?.address || tunnelState.custom_public_url || "";
      }
      if (effectiveTargetId === "custom") {
        return localOverride || (tunnelState.custom_public_url ? (tunnelState.custom_public_url.replace(/\/+$/, "").replace(/\/mcp$/i, "") + "/mcp") : "");
      }
      return localOverride || selectedOpt?.address || "";
    })();
    const inputPlaceholder = effectiveTargetId === "ngrok"
      ? "填写 ngrok 地址（如 https://xxx.ngrok-free.dev/mcp）"
      : "填写这台电脑的远程地址（如 https://mcp.yourdomain.com/mcp）";

    const panelStatusDot = selectedOpt?.status?.state === "connected" ? "ok" : (selectedOpt?.status?.state === "disconnected" || selectedOpt?.quota_exhausted ? "danger" : "");
    const panelStatusLabel = selectedTab === "off"
      ? "关闭后仅在这台电脑本机可用"
      : (selectedOpt?.quota_exhausted
          ? (selectedOpt.ready_badge || "本月额度已用完")
          : (selectedOpt?.status?.label || (effectiveTargetId === activeOptionId ? curStateWord : "未开启")));

    const modeDesc = selectedTab === "tailscale"
      ? (activeTsMode === "funnel"
          ? "公网直连（Funnel）：给云端 AI（Gemini / Muse 等）连进来用，MCP 场景优先选这个。"
          : "私有组网：只在自己设备间连（同账号设备访问），云端 AI 连不进来。")
      : selectedTab === "cloudflare"
        ? (activeCfMode === "named"
            ? "自有隧道：有自己域名时用，地址固定、适合长期使用，需要填你的域名地址。"
            : "临时地址：没域名时用，地址由工具自动生成、你不用输入，生成后会显示在这里可复制。")
        : selectedTab === "custom"
          ? "自定义地址：已有其他隧道或反向代理时，把现成的连接地址填进来即可。"
          : "";
    const aiInstallPrompt = [
      "请帮我在这台电脑上安装并配置 ChouChouPaw 的「" + selectedTitle + "」远程连接：",
      "- 当前状态：" + (selectedOpt?.ready_badge || panelStatusLabel),
      ...(currentInputDefault ? ["- 已有地址：" + currentInputDefault] : []),
      "请完成所需工具的安装与配置，给出连接地址，并验证 /health 与 /mcp 可连通；需要我授权时告诉我步骤。",
    ].join("\n");
    const aiConfigurePrompt = [
      "请帮我检查并配置这台电脑 ChouChouPaw 的「" + selectedTitle + "」远程连接（工具已安装，不用重装）：",
      "- 当前状态：" + (active === "off" ? "未开启远程连接" : (activeOptionTitle + "（" + curStateWord + "）")),
      ...(tunnelState.mcp_url ? ["- 当前地址：" + tunnelState.mcp_url] : []),
      ...(currentInputDefault ? ["- 该方式地址：" + currentInputDefault] : []),
      "请确认连接是否连通，给出我要填到 AI 工具里的连接地址，并指导我完成授权步骤。",
    ].join("\n");
    const selectedProviderInfo = tunnelState.providers?.[selectedTab] || null;
    const isSelectedToolInstalled =
      selectedTab === "custom"
        ? true
        : (selectedProviderInfo && typeof selectedProviderInfo.installed === "boolean"
            ? selectedProviderInfo.installed
            : selectedOpt?.ready_badge !== "未安装");
    const providerExtLinks = {
      tailscale: [
        { label: "设备控制台", url: "https://login.tailscale.com/admin/machines" },
        { label: "官网下载", url: "https://tailscale.com/download" },
      ],
      cloudflare: [
        { label: "Zero Trust 控制台", url: "https://one.dash.cloudflare.com/" },
        { label: "隧道文档", url: "https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/" },
      ],
      ngrok: [
        { label: "用量与后台", url: "https://dashboard.ngrok.com/usage" },
        { label: "域名管理", url: "https://dashboard.ngrok.com/domains" },
      ],
    };
    const extLinksHtml = (providerExtLinks[selectedTab] || [])
      .map((lk) => '<a class="btn xs ghost ops-net-ext-link" href="' + esc(lk.url) + '" target="_blank" rel="noopener noreferrer">' + esc(lk.label) + ' ↗</a>')
      .join("");
    const ngrokUsageHtml = (() => {
      if (selectedTab !== "ngrok") return "";
      const u = selectedOpt?.usage;
      if (!u || (!u.requests && !u.outbound_bytes && !u.quota_exhausted)) return "";
      const fmtReq = (n) => (n >= 1000 ? (Math.round(n / 100) / 10) + "k" : String(n));
      const fmtMb = (b) => {
        const mb = (Number(b) || 0) / (1024 * 1024);
        return mb >= 1024 ? (Math.round((mb / 1024) * 100) / 100) + "GB" : (mb >= 10 ? Math.round(mb) + "MB" : (Math.round(mb * 10) / 10) + "MB");
      };
      const cls = u.quota_exhausted || u.level === "exhausted" || u.level === "critical"
        ? " is-err"
        : (u.level === "warn" ? " is-warn" : "");
      const text = u.quota_exhausted
        ? "本月额度已用完（下月 1 日恢复）"
        : ("本机估算 " + fmtReq(u.requests || 0) + "/20k 次 · " + fmtMb(u.outbound_bytes || 0) + "/1GB");
      return '<span class="ops-ngrok-usage-pill' + cls + '" title="基于本机 ngrok 4040 接口累计估算，精确总量请点右侧「用量与后台」">' + esc(text) + '</span>';
    })();
    const aiPromptBtnsHtml = selectedTab === "off" ? ''
      : '<span class="ops-net-ai-btns">'
        + (!isSelectedToolInstalled ? '<button type="button" class="btn xs ghost" id="btnNetAiInstallPrompt">让 AI 帮我装</button>' : '')
        + '<button type="button" class="btn xs ghost" id="btnNetAiConfigurePrompt">让 AI 帮我配</button></span>';

    const copyIconSvg = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
    const copiedCheckSvg = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
    const emptyAddrText = effectiveTargetId === "cloudflare_quick"
      ? "应用后自动生成（双击或点编辑自定义）"
      : "尚未填写连接地址，双击或点编辑填写";
    const canEditAddr = selectedTab !== "off";
    const hasPendingNetChange = Boolean(isPendingChange || window.__gcNetAddrDirty || tunnelAddrDirtyForApply);
    const applyDisabled = Boolean(tunnelSwitching || selectedOpt?.quota_exhausted || !hasPendingNetChange);
    const applyBtnClass = !hasPendingNetChange
      ? "btn xs ghost ops-net-apply-idle"
      : (effectiveTargetId === "off" ? "btn xs danger" : "btn xs primary");
    const applyBtnText = tunnelSwitching
      ? "应用中…"
      : (selectedOpt?.quota_exhausted
          ? "本月额度已用完"
          : (!hasPendingNetChange
              ? "当前已生效"
              : (effectiveTargetId === "off" ? "应用（断开连接）" : "应用更改")));
    const applyActionsHtml =
      '<span class="ops-net-apply-actions">' +
        (isPendingChange ? '<button id="btnCancelTunnelChoice" class="btn xs ghost" type="button"' + (tunnelSwitching ? ' disabled' : '') + '>取消更改</button>' : '') +
        '<button id="btnApplyTunnelChoice" class="' + applyBtnClass + '" type="button" title="' + esc(hasPendingNetChange ? ('已选择「' + selectedTitle + '」，点击应用生效') : '当前方式正在运行，无需重复应用') + '"' + (applyDisabled ? ' disabled' : '') + '>' +
          esc(applyBtnText) +
        '</button>' +
      '</span>';

    const addrTitleHint = currentInputDefault
      ? (currentInputDefault + "（双击编辑地址）")
      : "双击或点击「编辑」填写地址";

    const panelAddrBlock = selectedTab === "off"
      ? '<div class="ops-net-addr-block"><span class="ops-net-field-label">说明</span><span class="card-meta">关闭远程连接后，云端 AI 将无法访问这台电脑；仅本机本地服务可用。</span></div>'
      : (tunnelUrlEditing
          ? '<div class="ops-net-addr-block is-editing">'
              + '<span class="ops-net-field-label">对外地址</span>'
              + '<span class="ops-net-addr-edit-wrap">'
                + '<input id="tunnelFullUrlInput" type="url" value="' + esc(currentInputDefault) + '" placeholder="' + esc(inputPlaceholder) + '" class="ops-net-addr-edit-input"' + (tunnelSwitching ? ' disabled' : '') + ' />'
                + '<button type="button" class="btn xs primary" id="btnNetSaveAddr">保存地址</button>'
                + '<button type="button" class="btn xs ghost" id="btnNetCancelAddr">取消</button>'
              + '</span>'
              + aiPromptBtnsHtml
            + '</div>'
          : '<div class="ops-net-addr-block">'
              + '<span class="ops-net-field-label">对外地址</span>'
              + '<span class="ops-net-addr-inline">'
                + '<code class="ops-net-addr-code ops-net-addr-inline-code' + (currentInputDefault ? '' : ' is-placeholder') + '" data-net-addr-text="1" title="' + esc(addrTitleHint) + '">' + esc(currentInputDefault || emptyAddrText) + '</code>'
                + (currentInputDefault
                    ? '<button type="button" class="btn xs ghost ops-net-copy-btn is-icon-only" data-net-copy-addr="' + esc(currentInputDefault) + '" aria-label="复制地址" title="复制地址">' + copyIconSvg + '</button>'
                    : '')
                + (canEditAddr
                    ? '<button type="button" class="btn xs ghost ops-net-edit-btn" data-net-edit-addr="1" title="编辑连接地址">编辑</button>'
                    : '')
                + (currentInputDefault && effectiveTargetId === "cloudflare_quick" ? '<span class="card-meta" style="font-size:11px;">自动生成</span>' : '')
                + aiPromptBtnsHtml
              + '</span>'
            + '</div>');

    const selfHealInfo = tunnelState?.self_heal && typeof tunnelState.self_heal === "object" && selectedTab === activeTab
      ? tunnelState.self_heal
      : null;
    const selfHealNoticeHtml = (() => {
      if (!selfHealInfo || !selfHealInfo.message) return "";
      const hm = formatVerifiedHm(selfHealInfo.at);
      const isOk = selfHealInfo.status === "recovered";
      const isWarn = selfHealInfo.status === "foreign_port";
      const borderColor = isOk ? "var(--ok, #1f7a53)" : (isWarn ? "var(--warn, #b45309)" : "var(--danger, #b91c1c)");
      const textColor = isOk ? "var(--ok, #1f7a53)" : (isWarn ? "var(--warn, #b45309)" : "var(--danger, #b91c1c)");
      const prefix = isOk ? "✓ " : (isWarn ? "⚠ " : "✕ ");
      return '<div class="ops-net-self-heal-note" style="margin-top:4px;padding:5px 9px;border-radius:7px;border:1px solid ' + borderColor + ';color:' + textColor + ';font-size:11.5px;line-height:1.4;">'
        + esc(prefix + selfHealInfo.message + (hm ? "（" + hm + "）" : ""))
        + '</div>';
    })();

    const embeddedTsCardHtml = (() => {
      if (selectedTab !== "tailscale") return "";
      const st = embeddedTsState || {
        enabled: false,
        installed: false,
        state: "off_not_installed",
        status_label: "开启后下载约 21MB 组件，登录一次获得固定公网地址",
        account: "",
        tailnet: "",
        mcp_url: "",
        auth_url: "",
        enable_url: "",
        error_code: null,
        error_message: "",
        download: null,
        admin_machines_url: "https://login.tailscale.com/admin/machines",
      };
      const curState = String(st.state || (st.installed ? "off_installed" : "off_not_installed"));
      const isDownloading = curState === "downloading";
      const isVerifying = curState === "verifying";
      const isWaitingLogin = curState === "waiting_login";
      const isWaitingFunnel = curState === "waiting_funnel_enable";
      const isProbing = curState === "probing";
      const isReady = curState === "ready";
      const isRecovering = curState === "recovering" || curState === "degraded";
      const isError = curState === "error";
      const dotCls = isReady ? "ok" : (isError ? "danger" : ((isDownloading || isVerifying || isWaitingLogin || isWaitingFunnel || isProbing || isRecovering) ? "warn" : ""));
      const pct = Number(st.download?.percent || 0);
      const accountSummary = [
        st.account ? ("当前账号 " + st.account) : "",
        st.tailnet ? ("网络 " + st.tailnet) : "",
      ].filter(Boolean).join(" · ");
      const coexistNote = isSelectedToolInstalled
        ? '<div class="card-meta ops-net-embedded-coexist">本机已装 Tailscale 软件：内嵌助手是独立设备，与本机软件并存无冲突。</div>'
        : "";
      let bodyHtml = '<div class="ops-net-embedded-desc">' + esc(st.status_label || "开启后下载约 21MB 组件，登录一次获得固定公网地址") + '</div>';
      if (isDownloading) {
        bodyHtml =
          '<div class="ops-net-embedded-desc">正在下载组件 ' + pct + '%（支持断点续传）</div>' +
          '<div class="ops-net-progress-track"><div class="ops-net-progress-fill" style="width:' + Math.max(2, Math.min(100, pct)) + '%"></div></div>' +
          '<div class="ops-net-embedded-actions">' +
            '<button type="button" class="btn xs ghost" id="btnEmbeddedTsCancel">取消下载</button>' +
          '</div>';
      } else if (isVerifying || isProbing || isRecovering) {
        bodyHtml = '<div class="ops-net-embedded-desc">' + esc(st.status_label || "正在处理…") + '</div>';
      } else if (isWaitingLogin) {
        bodyHtml =
          '<div class="ops-net-embedded-desc">已打开浏览器，请登录并批准这台电脑</div>' +
          '<div class="ops-net-embedded-actions">' +
            '<button type="button" class="btn xs primary" id="btnEmbeddedTsOpenLogin">重新打开登录页</button>' +
          '</div>';
      } else if (isWaitingFunnel) {
        bodyHtml =
          '<div class="ops-net-embedded-desc">还差一步：点下方按钮在 Tailscale 网页开启公网访问（Funnel），开启后将自动继续</div>' +
          '<div class="ops-net-embedded-actions">' +
            '<button type="button" class="btn xs primary" id="btnEmbeddedTsOpenFunnel">开启公网访问</button>' +
          '</div>';
      } else if (isReady) {
        bodyHtml =
          '<div class="ops-net-embedded-ready">' +
            '<div class="ops-net-embedded-addr-row">' +
              '<code class="ops-net-addr-code">' + esc(st.mcp_url || st.public_url || "") + '</code>' +
              (st.mcp_url ? '<button type="button" class="btn xs ghost ops-net-copy-btn is-icon-only" data-net-copy-addr="' + esc(st.mcp_url) + '" aria-label="复制内嵌公网地址" title="复制内嵌公网地址">' + copyIconSvg + '</button>' : '') +
            '</div>' +
            (accountSummary ? '<div class="card-meta" style="margin-top:4px;">' + esc(accountSummary) + '</div>' : '') +
          '</div>';
      } else if (isError) {
        bodyHtml =
          '<div class="ops-net-embedded-err">' + esc(st.error_message || st.status_label || "连接出错") + '</div>' +
          '<div class="ops-net-embedded-actions">' +
            '<button type="button" class="btn xs primary" id="btnEmbeddedTsRetry">重试</button>' +
            (st.auth_url ? '<button type="button" class="btn xs ghost" id="btnEmbeddedTsOpenLogin">重新打开登录页</button>' : '') +
            '<button type="button" class="btn xs ghost" id="btnEmbeddedTsLogs">查看诊断日志</button>' +
          '</div>';
      }
      const manageActionsHtml = st.installed
        ? '<div class="ops-net-embedded-manage">' +
            '<button type="button" class="btn xs ghost" id="btnEmbeddedTsSwitchAccount"' + (embeddedTsBusy ? ' disabled' : '') + '>换账号</button>' +
            '<button type="button" class="btn xs danger" id="btnEmbeddedTsRemove"' + (embeddedTsBusy ? ' disabled' : '') + '>退出登录并删除组件</button>' +
            (st.version ? '<span class="card-meta" style="margin-left:auto;">v' + esc(st.version) + '</span>' : '') +
          '</div>'
        : "";
      const badgeHtml = isSelectedToolInstalled
        ? ""
        : '<span class="ops-net-embedded-badge">推荐</span>';
      const cardHtml =
        '<div class="ops-net-embedded-card' + (isReady ? ' is-ready' : (isError ? ' is-err' : '')) + '" id="embeddedTailscaleCard">' +
          '<div class="ops-net-embedded-head">' +
            '<div class="ops-net-embedded-title">' +
              '<span class="ink-dot ' + dotCls + '"></span>' +
              '<strong>内嵌公网直连（免装软件）</strong>' +
              badgeHtml +
            '</div>' +
            '<label class="ops-net-switch" title="开启后按需下载约 21MB 内嵌组件并获得固定公网地址；关闭立即断开">' +
              '<input type="checkbox" id="chkEmbeddedTsToggle"' + (st.enabled ? ' checked' : '') + (embeddedTsBusy ? ' disabled' : '') + ' />' +
              '<span class="ops-net-switch-track"></span>' +
            '</label>' +
          '</div>' +
          bodyHtml +
          coexistNote +
          manageActionsHtml +
        '</div>';
      const shouldFold = isSelectedToolInstalled && !st.enabled && !isReady && !isDownloading && !isVerifying && !isWaitingLogin && !isWaitingFunnel && !isProbing;
      if (shouldFold) {
        return (
          '<details class="ops-net-embedded-fold" style="margin-top:10px;">' +
            '<summary class="card-meta" style="cursor:pointer;user-select:none;padding:4px 2px;">高级选项：内嵌公网直连（免装软件，本机已装 Tailscale 时通常无需开启）</summary>' +
            '<div style="margin-top:8px;">' + cardHtml + '</div>' +
          '</details>'
        );
      }
      return cardHtml;
    })();

    const showEmbeddedAbove = selectedTab === "tailscale" && !isSelectedToolInstalled;
    const panelHtml =
      '<div class="ops-net-card ops-net-detail-panel">' +
        (showEmbeddedAbove ? embeddedTsCardHtml : "") +
        '<div class="ops-net-status-row">' +
          '<span class="ops-net-status-main">' +
            '<span class="ink-dot ' + panelStatusDot + '"></span>' +
            '<strong class="ops-net-panel-name"' + (modeDesc ? ' title="' + esc(modeDesc) + '"' : '') + '>' + esc(selectedTitle) + '</strong>' +
            '<span class="ops-net-panel-state">' + esc(panelStatusLabel) + '</span>' +
            subModeSegHtml +
            ngrokUsageHtml +
            (extLinksHtml ? '<span class="ops-net-ext-links">' + extLinksHtml + '</span>' : '') +
          '</span>' +
          applyActionsHtml +
        '</div>' +
        selfHealNoticeHtml +
        panelAddrBlock +
        (!showEmbeddedAbove ? embeddedTsCardHtml : "") +
      '</div>';


    root.innerHTML = topSummaryHtml + tabsBarHtml + panelHtml;

    const askConfirm = (msg, opts) => (typeof window.__gcConfirm === "function" ? window.__gcConfirm(msg, opts) : Promise.resolve(window.confirm(msg)));

    // Tab switch: ONLY changes selected panel view, NEVER changes active connection!
    document.getElementById("btnCloseOAuthDrawer")?.addEventListener("click", () => { oauthClientsOpen = false; renderTunnelSelector(); });
    document.getElementById("opsNetOauthBackdrop")?.addEventListener("click", () => { oauthClientsOpen = false; renderTunnelSelector(); });
    root.querySelectorAll("[data-net-tab]").forEach((btn) => {
      btn.onclick = async () => {
        if (tunnelSwitching) return;
        if (window.__gcNetAddrDirty) {
          const ok = await askConfirm("地址已修改但未保存，切换后将丢失。确认切换吗？", { title: "放弃未保存的地址", confirmText: "确认切换" });
          if (!ok) return;
        }
        window.__gcNetAddrDirty = false;
        const tabKey = btn.dataset.netTab;
        if (!tabKey) return;
        if (tabKey === "tailscale") {
          tunnelPendingOption = activeTsMode === "funnel" ? "tailscale_funnel" : "tailscale_serve";
        } else if (tabKey === "cloudflare") {
          tunnelPendingOption = activeCfMode === "quick" ? "cloudflare_quick" : "cloudflare_named";
        } else {
          tunnelPendingOption = tabKey;
        }
        tunnelUrlEditing = false;
        renderTunnelSelector();
      };
    });

    // In-tab Tailscale / Cloudflare mode toggle: ONLY switches selected state, never auto-connects
    root.querySelectorAll("[data-net-ts-mode]").forEach((btn) => {
      btn.onclick = () => {
        if (tunnelSwitching) return;
        const mode = btn.dataset.netTsMode;
        if (!mode || mode === activeTsMode) return;
        tunnelTsMode = mode;
        tunnelPendingOption = mode === "funnel" ? "tailscale_funnel" : "tailscale_serve";
        tunnelUrlEditing = false;
        window.__gcNetAddrDirty = false;
        renderTunnelSelector();
      };
    });
    root.querySelectorAll("[data-net-cf-mode]").forEach((btn) => {
      btn.onclick = () => {
        if (tunnelSwitching) return;
        const mode = btn.dataset.netCfMode;
        if (!mode || mode === activeCfMode) return;
        tunnelCfMode = mode;
        tunnelPendingOption = mode === "quick" ? "cloudflare_quick" : "cloudflare_named";
        tunnelUrlEditing = false;
        window.__gcNetAddrDirty = false;
        renderTunnelSelector();
      };
    });

    const openAddrEdit = () => {
      if (tunnelSwitching || selectedTab === "off") return;
      tunnelUrlEditing = true;
      renderTunnelSelector();
      const inp = document.getElementById("tunnelFullUrlInput");
      if (inp) {
        inp.focus();
        try { inp.select(); } catch {}
      }
    };
    root.querySelectorAll("[data-net-edit-addr]").forEach((btn) => {
      btn.onclick = openAddrEdit;
    });
    const netAddrInput = document.getElementById("tunnelFullUrlInput");
    const netSaveBtn = document.getElementById("btnNetSaveAddr");
    const netCancelBtn = document.getElementById("btnNetCancelAddr");
    const saveInlineNetAddr = async () => {
      if (!netAddrInput) return;
      const rawVal = netAddrInput.value.trim();
      const parsed = rawVal ? normalizeUserTunnelAddress(rawVal, effectiveTargetId === "ngrok" ? "ngrok" : "custom") : { fullUrl: "", ngrokDomain: "", customBase: "" };
      const finalAddr = rawVal ? parsed.fullUrl : "";
      if (netSaveBtn) netSaveBtn.disabled = true;
      try {
        await api("/api/cooperation/tunnel/save-address", {
          method: "POST",
          body: JSON.stringify({ target: effectiveTargetId, tab: selectedTab, address: finalAddr }),
        });
      } catch {}
      setLocalSavedNetAddr(effectiveTargetId, finalAddr);
      if (selectedTab === "custom" || effectiveTargetId === "cloudflare_named") {
        if (tunnelState) tunnelState.custom_public_url = parsed.customBase || "";
      } else if (effectiveTargetId === "ngrok") {
        if (tunnelState) tunnelState.ngrok_domain = parsed.ngrokDomain || "";
      }
      if (selectedOpt && finalAddr) selectedOpt.address = finalAddr;
      window.__gcNetAddrDirty = false;
      tunnelUrlEditing = false;
      tunnelAddrDirtyForApply = true;
      toast(finalAddr ? "✓ 地址已保存，点击「应用更改」生效" : "✓ 已清空保存的地址");
      renderTunnelSelector();
    };
    if (netAddrInput) {
      const savedVal = netAddrInput.value;
      netAddrInput.addEventListener("input", () => {
        window.__gcNetAddrDirty = netAddrInput.value.trim() !== savedVal.trim();
      });
      netAddrInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); saveInlineNetAddr(); }
        else if (e.key === "Escape") {
          e.preventDefault();
          window.__gcNetAddrDirty = false;
          tunnelUrlEditing = false;
          renderTunnelSelector();
        }
      });
    }
    if (netSaveBtn) netSaveBtn.onclick = saveInlineNetAddr;
    if (netCancelBtn) {
      netCancelBtn.onclick = () => {
        window.__gcNetAddrDirty = false;
        tunnelUrlEditing = false;
        renderTunnelSelector();
      };
    }
    root.querySelectorAll("[data-net-copy-addr]").forEach((btn) => {
      btn.onclick = () => {
        const addr = btn.dataset.netCopyAddr || "";
        if (!addr) return;
        copyText(addr);
        toast("✓ 已复制远程地址");
        btn.classList.add("is-copied");
        btn.setAttribute("title", "已复制");
        btn.setAttribute("aria-label", "已复制地址");
        btn.innerHTML = copiedCheckSvg;
        if (btn.__copyTimer) clearTimeout(btn.__copyTimer);
        btn.__copyTimer = setTimeout(() => {
          if (!btn.isConnected) return;
          btn.classList.remove("is-copied");
          btn.setAttribute("title", "复制地址");
          btn.setAttribute("aria-label", "复制地址");
          btn.innerHTML = copyIconSvg;
        }, 1500);
      };
    });
    root.querySelector("[data-net-addr-text]")?.addEventListener("dblclick", openAddrEdit);
    // Embedded Tailscale switch-download interactions
    const embeddedToggle = document.getElementById("chkEmbeddedTsToggle");
    if (embeddedToggle) {
      embeddedToggle.addEventListener("change", async () => {
        const wantOn = Boolean(embeddedToggle.checked);
        embeddedTsBusy = true;
        notifyEmbeddedTsSync();
        renderTunnelSelector();
        try {
          const res = await api("/api/cooperation/components/tailscale-helper/toggle", {
            method: "POST",
            body: JSON.stringify({ enabled: wantOn }),
          });
          if (res?.component) embeddedTsState = res.component;
          if (!wantOn) toast("✓ 内嵌公网直连已关闭（组件与登录已保留）");
        } catch (err) {
          toast("操作失败：" + (err?.message || "请重试"));
        } finally {
          embeddedTsBusy = false;
          notifyEmbeddedTsSync();
          renderTunnelSelector();
        }
      });
    }
    document.getElementById("btnEmbeddedTsCancel")?.addEventListener("click", async () => {
      try {
        const res = await api("/api/cooperation/components/tailscale-helper/cancel", { method: "POST" });
        if (res?.component) embeddedTsState = res.component;
        toast("已取消下载");
        notifyEmbeddedTsSync();
        renderTunnelSelector();
      } catch (err) {
        toast(err?.message || "取消失败");
      }
    });
    document.getElementById("btnEmbeddedTsRetry")?.addEventListener("click", async () => {
      try {
        const res = await api("/api/cooperation/components/tailscale-helper/retry", { method: "POST" });
        if (res?.component) embeddedTsState = res.component;
        notifyEmbeddedTsSync();
        renderTunnelSelector();
      } catch (err) {
        toast(err?.message || "重试失败");
      }
    });
    document.getElementById("btnEmbeddedTsOpenLogin")?.addEventListener("click", async () => {
      try {
        await api("/api/cooperation/components/tailscale-helper/open-login", {
          method: "POST",
          body: JSON.stringify({ kind: "login" }),
        });
      } catch (err) {
        toast(err?.message || "无法打开登录页");
      }
    });
    document.getElementById("btnEmbeddedTsOpenFunnel")?.addEventListener("click", async () => {
      try {
        await api("/api/cooperation/components/tailscale-helper/open-login", {
          method: "POST",
          body: JSON.stringify({ kind: "funnel" }),
        });
      } catch (err) {
        toast(err?.message || "无法打开 Funnel 开启页");
      }
    });
    document.getElementById("btnEmbeddedTsSwitchAccount")?.addEventListener("click", async () => {
      const ok = await askConfirm(
        "换账号会退出当前内嵌登录并重新打开登录页，组件本身保留不需重新下载。旧设备可在 Tailscale 设备后台手动移除。确认换账号吗？",
        { title: "切换 Tailscale 账号", confirmText: "确认换账号" },
      );
      if (!ok) return;
      embeddedTsBusy = true;
      notifyEmbeddedTsSync();
      renderTunnelSelector();
      try {
        const res = await api("/api/cooperation/components/tailscale-helper/switch-account", { method: "POST" });
        if (res?.component) embeddedTsState = res.component;
        toast("✓ 已清除旧登录，请按提示登录新账号");
      } catch (err) {
        toast(err?.message || "换账号失败");
      } finally {
        embeddedTsBusy = false;
        notifyEmbeddedTsSync();
        renderTunnelSelector();
      }
    });
    document.getElementById("btnEmbeddedTsRemove")?.addEventListener("click", async () => {
      const ok = await askConfirm(
        "确定要退出登录并删除内嵌组件吗？删除后当前固定公网地址将立即失效，下次开启需要重新下载约 21MB 组件并重新登录。",
        { title: "退出登录并删除组件", confirmText: "确认删除", danger: true },
      );
      if (!ok) return;
      embeddedTsBusy = true;
      notifyEmbeddedTsSync();
      renderTunnelSelector();
      try {
        const res = await api("/api/cooperation/components/tailscale-helper/remove", {
          method: "POST",
          body: JSON.stringify({ confirm: true }),
        });
        if (res?.component) embeddedTsState = res.component;
        toast("✓ 已退出登录并清空内嵌组件");
      } catch (err) {
        toast(err?.message || "删除失败");
      } finally {
        embeddedTsBusy = false;
        notifyEmbeddedTsSync();
        renderTunnelSelector();
      }
    });
    document.getElementById("btnEmbeddedTsLogs")?.addEventListener("click", async () => {
      try {
        const res = await api("/api/cooperation/components/tailscale-helper/logs?limit=40");
        const text = (Array.isArray(res?.lines) && res.lines.length) ? res.lines.join("\n") : "暂无诊断日志";
        copyText(text);
        toast("✓ 已复制最近诊断日志（不含令牌或请求内容）");
      } catch (err) {
        toast(err?.message || "读取日志失败");
      }
    });
    document.getElementById("btnNetAiInstallPrompt")?.addEventListener("click", () => {
      copyText(aiInstallPrompt);
      toast("✓ 已复制「让 AI 帮我装」提示词（含这台电脑的真实状态与地址）");
    });
    document.getElementById("btnNetAiConfigurePrompt")?.addEventListener("click", () => {
      copyText(aiConfigurePrompt);
      toast("✓ 已复制「让 AI 帮我配」提示词（含当前状态与地址）");
    });

    const cancelBtn = document.getElementById("btnCancelTunnelChoice");
    if (cancelBtn) {
      cancelBtn.onclick = () => {
        tunnelPendingOption = "";
        tunnelTsMode = "";
        tunnelCfMode = "";
        tunnelUrlEditing = false;
        tunnelAddrDirtyForApply = false;
        renderTunnelSelector();
      };
    }

    const applyBtn = document.getElementById("btnApplyTunnelChoice");
    const fullInput = document.getElementById("tunnelFullUrlInput");
    const doApplyChoice = async () => {
      if (tunnelSwitching) return;
      const targetId = effectiveTargetId;
      const payload = {
        provider: targetId,
        wait_for_ready: true,
        verify_before_switch: true,
        rollback_on_fail: true,
      };
      if (targetId === "custom" || targetId === "cloudflare_named" || (targetId === "ngrok" && fullInput)) {
        const rawVal = (fullInput?.value || currentInputDefault || "").trim();
        if (!rawVal) {
          toast("请先填写这台电脑的完整远程地址");
          fullInput?.focus();
          return;
        }
        const parsed = normalizeUserTunnelAddress(rawVal, targetId === "ngrok" ? "ngrok" : "custom");
        if (targetId === "ngrok") {
          if (!parsed.ngrokDomain) { toast("ngrok 地址格式无效"); fullInput?.focus(); return; }
          payload.ngrok_domain = parsed.ngrokDomain;
        } else {
          if (!parsed.customBase) { toast("自定义地址格式无效，请填写 https:// 域名"); fullInput?.focus(); return; }
          payload.custom_public_url = parsed.customBase;
        }
      }
      const confirmMsg = targetId === "off"
        ? "确认断开当前远程连接？断开后云端 AI 将无法访问这台电脑。"
        : ("切换到「" + selectedTitle + "」后地址会改变，已授权的客户端需要重新授权。确认应用吗？");
      const okApply = await askConfirm(confirmMsg, {
        title: targetId === "off" ? "断开远程连接" : "切换远程连接",
        confirmText: targetId === "off" ? "确认断开" : "确认应用",
        danger: targetId === "off",
      });
      if (!okApply) return;
      await submitTunnelSwitch(
        payload,
        targetId === "off" ? "已断开远程连接" : ("已切换并验证连通：" + selectedTitle + "（请记得在客户端重新授权）"),
      );
    };
    if (applyBtn) applyBtn.onclick = doApplyChoice;

    const toggleOAuthBtn = document.getElementById("btnToggleOAuthClients");
    if (toggleOAuthBtn) {
      toggleOAuthBtn.onclick = () => {
        oauthClientsOpen = !oauthClientsOpen;
        if (oauthClientsOpen) loadOAuthClientsList();
        else renderTunnelSelector();
      };
    }
    root.querySelectorAll("[data-oauth-revoke]").forEach((btn) => {
      btn.onclick = async () => {
        const cid = btn.dataset.oauthRevoke;
        if (!cid) return;
        const okRevoke = await askConfirm(
          "确认停止授权该客户端的访问授权？停止授权后其令牌立即失效。",
          { title: "停止客户端授权", confirmText: "确认停止", danger: true },
        );
        if (!okRevoke) return;
        try {
          const res = await api("/api/cooperation/tunnel/oauth-clients/revoke", {
            method: "POST",
            body: JSON.stringify({ client_id: cid }),
          });
          if (res?.clients) oauthClientsList = res.clients;
          if (res?.status && tunnelState) tunnelState.oauth_persistence = res.status;
          toast("✓ 已停止授权该客户端授权");
          renderTunnelSelector();
        } catch (err) {
          toast("停止授权失败：" + (err?.message || err));
        }
      };
    });
  }

  // ===== 2B. DUAL-LAYER MCP STATUS PILL (LOCAL :3847 + PUBLIC TUNNEL) =====
  function computeMcpStatusModel() {
    if (!sseConnectedState) {
      return {
        pillClass: "is-offline",
        pillText: "面板连接中断",
        metaText: ":3848 重连中",
        title: "本机协作面板 (:3848) SSE 连接中断，正在重连",
        panelOk: false,
        local: { ok: false, stateClass: "is-off", label: "未知", port: 3847, detail: "等待面板重连" },
        tunnel: { state: "off", stateClass: "is-off", label: "未知", providerLabel: "公网隧道", detail: "" },
        hint: "本机协作面板正在重连，恢复后将自动刷新本地服务与公网隧道状态。",
      };
    }
    if (!tunnelState) {
      return {
        pillClass: "is-checking",
        pillText: "检测中…",
        metaText: "本地 MCP 服务 · 公网隧道",
        title: "正在探测本地 MCP 服务与公网隧道状态",
        panelOk: true,
        local: { ok: null, stateClass: "is-off", label: "检测中", port: 3847, detail: "本地 MCP 服务" },
        tunnel: { state: "checking", stateClass: "is-off", label: "检测中", providerLabel: "公网隧道", detail: "" },
        hint: "正在检查本机 MCP 与公网隧道连通性…",
      };
    }

    const localRaw = tunnelState.local_mcp || null;
    const localPort = localRaw?.port || 3847;
    const localHealthy = localRaw ? Boolean(localRaw.healthy) : null;
    const localLatency = typeof localRaw?.latency_ms === "number" ? ` · ${localRaw.latency_ms}ms` : "";
    const localInfo = localHealthy === true
      ? { ok: true, stateClass: "is-ok", label: `运行中${localLatency}`, port: localPort, detail: `127.0.0.1:${localPort}` }
      : (localHealthy === false
          ? { ok: false, stateClass: "is-err", label: localRaw?.error || "未启动", port: localPort, detail: `127.0.0.1:${localPort}` }
          : { ok: null, stateClass: "is-off", label: "待检测", port: localPort, detail: `127.0.0.1:${localPort}` });

    const layer = tunnelState.tunnel_layer || {
      provider: tunnelState.active_provider || "off",
      label: tunnelState.active_provider || "未开启",
      state: tunnelState.starting ? "connecting" : (tunnelState.active_provider && tunnelState.active_provider !== "off" ? "connected" : "off"),
      public_url: tunnelState.public_url || "",
      mcp_url: tunnelState.mcp_url || "",
      probe_latency_ms: null,
      probe_error: tunnelState.last_error || null,
    };
    const tunnelLatency = typeof layer.probe_latency_ms === "number" ? ` · ${layer.probe_latency_ms}ms` : "";
    let tunnelInfo;
    if (layer.state === "connected") {
      tunnelInfo = { state: "connected", stateClass: "is-ok", label: `已连通${tunnelLatency}`, providerLabel: layer.label, detail: layer.mcp_url || layer.public_url };
    } else if (layer.state === "connecting") {
      tunnelInfo = { state: "connecting", stateClass: "is-warn", label: "连接中…", providerLabel: layer.label, detail: layer.mcp_url || "等待分配公网地址" };
    } else if (layer.error_code === "ngrok_quota_exhausted") {
      tunnelInfo = { state: "disconnected", stateClass: "is-err", label: "额度已用完", providerLabel: layer.label, detail: layer.mcp_url || layer.public_url };
    } else if (layer.state === "disconnected") {
      tunnelInfo = { state: "disconnected", stateClass: "is-err", label: layer.probe_error || "未连通", providerLabel: layer.label, detail: layer.mcp_url || layer.public_url };
    } else if (layer.state === "unknown") {
      tunnelInfo = { state: "unknown", stateClass: "is-warn", label: "待探测", providerLabel: layer.label, detail: layer.mcp_url || layer.public_url };
    } else {
      tunnelInfo = { state: "off", stateClass: "is-off", label: "未开启", providerLabel: "公网隧道", detail: "纯本地模式" };
    }

    let pillClass = "is-local-only";
    let pillText = "仅本地在线";
    let metaText = "本地 MCP 服务 · 无隧道";
    let hint = "本地 MCP 服务运行中；如需让云端 Gemini 调用本机工具，请开启并连通公网隧道。";
    if (localHealthy === false) {
      pillClass = "is-error";
      pillText = "本地 MCP 异常";
      metaText = "本地 MCP 服务未监听";
      hint = layer.state === "connected" || layer.state === "connecting"
        ? "公网隧道已配置，但本地 :3847 未响应（外部访问会报 502），请先启动本地 MCP 服务。"
        : "本地 MCP 服务 (:3847) 未运行，点击下方按钮可一键拉起。";
    } else if (layer.state === "connected" && localHealthy !== false) {
      pillClass = "is-ready";
      pillText = "MCP 就绪";
      metaText = `本地 MCP 服务 · ${layer.label}`;
      hint = `本地 :${localPort} 与公网隧道（${layer.label}）均已打通，Gemini 可正常调用工具。`;
    } else if (layer.state === "connecting") {
      pillClass = "is-local-only";
      pillText = "仅本地 · 连接中";
      metaText = `本地 MCP 服务 · ${layer.label} 连接中`;
      hint = `本地 :${localPort} 已就绪，正在等待 ${layer.label} 建立公网转发…`;
    } else if (layer.error_code === "ngrok_quota_exhausted") {
      pillClass = "is-local-only";
      pillText = "ngrok 额度已用完";
      metaText = `本地 MCP 服务 · ${layer.label} 额度已用完`;
      hint = "ngrok 本月额度已用完，下月 1 日恢复，请切换 Cloudflare 或 Tailscale。";
    } else if (layer.state === "disconnected") {
      pillClass = "is-local-only";
      pillText = "仅本地 · 隧道未通";
      metaText = `本地 MCP 服务 · ${layer.label} 未连通`;
      hint = layer.provider === "custom"
        ? "自定义域名探测未通过，请确认外部反代 / ngrok / frp 进程已指向 127.0.0.1:3847。"
        : `公网隧道（${layer.label}）当前不可达，请展开下方「公网隧道选择器」检查或重启。`;
    } else if (layer.state === "unknown") {
      metaText = `本地 MCP 服务 · ${layer.label}`;
    }

    return {
      pillClass,
      pillText,
      metaText,
      title: `${pillText} · 本地 :${localPort} (${localInfo.label}) / 隧道 (${tunnelInfo.label})`,
      panelOk: true,
      local: localInfo,
      tunnel: tunnelInfo,
      mcpUrl: layer.mcp_url || tunnelState.mcp_url || "",
      localLogTail: localRaw?.log_tail || "",
      hint,
    };
  }

  function renderMcpStatusPill() {
    const layersEl = document.getElementById("mcpInlineLayers");
    if (!layersEl) return;
    const m = computeMcpStatusModel();
    const plainEl = document.getElementById("mcpPlainStatus");
    const subEl = document.getElementById("mcpHeroSubtitle");
    const indEl = document.getElementById("mcpHeroIndicator");
    const heroCard = document.getElementById("mcpHeroSummary");
    const connected = m.panelOk && m.local.ok === true;
    const fullyReady = connected && m.tunnel.state === "connected";
    const heroStateCls = !m.panelOk || m.local.ok === false
      ? "is-err"
      : (fullyReady ? "is-ok" : (connected ? "is-warn" : "is-off"));

    if (indEl) indEl.className = "mcp-hero-indicator " + heroStateCls;
    if (heroCard) {
      heroCard.classList.remove("is-ok", "is-warn", "is-err", "is-off");
      heroCard.classList.add(heroStateCls);
    }
    if (plainEl) {
      plainEl.textContent = !m.panelOk
        ? "未连接 · 面板重连中"
        : fullyReady
          ? "已连接 · AI 可操作本机"
          : connected
            ? (m.tunnel.state === "off" ? "本机已就绪 · 未开启远程通道" : "本机已就绪 · 远程通道待连通")
            : m.local.ok === false
              ? "未连接 · 本地 MCP 服务未启动"
              : "正在检测本机 MCP 服务…";
    }
    if (subEl) {
      subEl.textContent = m.hint || "";
    }
    const tunnelSummaryEl = document.getElementById("mcpTunnelSummaryMeta");
    if (tunnelSummaryEl) {
      const isExhausted = tunnelState?.tunnel_layer?.error_code === "ngrok_quota_exhausted";
      tunnelSummaryEl.textContent = m.tunnel.state === "off"
        ? "未开启"
        : (isExhausted
            ? (m.tunnel.providerLabel + " · 额度已用完")
            : (m.tunnel.state === "connected"
                ? (m.tunnel.providerLabel + " · 已连通")
                : (m.tunnel.providerLabel + " · " + (m.tunnel.state === "connecting" ? "连接中" : (m.tunnel.state === "unknown" || m.tunnel.state === "checking" ? "检测中" : "未连通")))));
      tunnelSummaryEl.style.color = "";
    }

    const icoLocal = '<svg class="mcp-layer-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><line x1="7" y1="7.5" x2="7.01" y2="7.5"/><line x1="7" y1="16.5" x2="7.01" y2="16.5"/></svg>';
    const icoProc = '<svg class="mcp-layer-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>';
    const icoTunnel = '<svg class="mcp-layer-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="3" y1="12" x2="21" y2="12"/><path d="M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>';
    const icoExt = '<svg class="mcp-layer-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><line x1="3" y1="9" x2="21" y2="9"/><circle cx="7" cy="6.5" r="0.8" fill="currentColor" stroke="none"/><circle cx="10" cy="6.5" r="0.8" fill="currentColor" stroke="none"/></svg>';

    if (!m.panelOk) {
      layersEl.innerHTML =
        '<span class="mcp-layer-item is-err" title="本机协作面板 (:3848) 连接中断，正在重连">' +
          '<span class="mcp-layer-dot"></span>' + icoLocal + '<span class="mcp-layer-k">面板</span><span class="mcp-layer-v">重连中</span>' +
        '</span>';
      return;
    }

    const localChip = m.local.ok === false
      ? '<button id="btnInlineStartLocalMcp" type="button" class="mcp-layer-item is-action is-err" title="本地 MCP 服务 (' + esc(m.local.detail) + ') 未监听，点击一键启动并查看接入说明"' + (mcpStartingLocal ? " disabled" : "") + '>' +
          '<span class="mcp-layer-dot"></span>' + icoLocal + '<span class="mcp-layer-k">本地</span><span class="mcp-layer-v">' + (mcpStartingLocal ? "启动中" : "未启动") + '</span>' +
        '</button>'
      : '<button id="btnInlineLocalMcpGuide" type="button" class="mcp-layer-item is-action ' + m.local.stateClass + '" title="本地 MCP 服务 ' + esc(m.local.detail) + ' · ' + esc(m.local.label) + '（点击查看接入说明）">' +
          '<span class="mcp-layer-dot"></span>' + icoLocal + '<span class="mcp-layer-k">本地</span>' +
        '</button>';

    const tunnelLayerState = m.tunnel.state;
    const healthLayers = tunnelState?.health_layers || null;
    const procLayer = healthLayers?.tunnel_process || null;
    const pubLayer = healthLayers?.public_endpoint || null;

    const procDown = Boolean(procLayer && procLayer.state !== "off" && procLayer.ok === false);
    const procSummary = (procLayer && procLayer.state !== "off")
      ? ("隧道进程：" + (procLayer.ok === true ? "在线" : (procLayer.ok === false ? "未运行" : (procLayer.state === "external" ? "外部托管" : "启动中"))) + (procLayer.detail ? " · " + procLayer.detail : ""))
      : "";

    const tunnelStateCls = procDown ? "is-err" : m.tunnel.stateClass;
    const tunnelAlert = pubLayer?.state === "quota_exhausted"
      ? '<span class="mcp-layer-v">额度满</span>'
      : (procDown
          ? '<span class="mcp-layer-v">未运行</span>'
          : (tunnelLayerState === "connecting" ? '<span class="mcp-layer-v">连接中</span>' : ""));
    const tunnelBaseTitle = pubLayer?.state === "quota_exhausted"
      ? "ngrok 本月额度已用完，下月 1 日恢复 · 点击切换其他连接方式"
      : (tunnelLayerState === "connected" && m.mcpUrl
          ? ("远程通道（" + m.tunnel.providerLabel + " · 已连通）\n" + m.mcpUrl + "\n点击复制地址")
          : ("远程通道：" + (pubLayer?.detail || m.tunnel.label) + " · 点击配置或重连"));
    const tunnelTitle = procSummary ? (tunnelBaseTitle + "\n" + procSummary) : tunnelBaseTitle;
    const tunnelChip =
      '<button id="btnInlineTunnelChip" type="button" class="mcp-layer-item is-action ' + tunnelStateCls + '" title="' + esc(tunnelTitle) + '"' + (tunnelLayerState === "connecting" ? " disabled" : "") + '>' +
        '<span class="mcp-layer-dot"></span>' + icoTunnel + '<span class="mcp-layer-k">远程</span>' + tunnelAlert +
      '</button>';

    const wbTop = researchState?.web_bridge || {};
    const webExtOnline = Boolean(wbTop.online);
    const webHasTab = Boolean(wbTop.online && wbTop.tab_url);
    const webExtCls = webHasTab ? "is-ok" : (webExtOnline ? "is-warn" : "is-off");
    const webExtTitle = webHasTab
      ? "Gemini 网页版浏览器扩展已连接 gemini.google.com（点击查看说明）"
      : (webExtOnline ? "浏览器扩展已连接，但尚未打开 gemini.google.com 标签页（点击查看说明）" : "Gemini 网页版浏览器扩展未连接（点击查看安装引导）");
    const webExtChip =
      '<button id="btnInlineWebExtChip" type="button" class="mcp-layer-item is-action ' + webExtCls + '" title="' + esc(webExtTitle) + '">' +
        '<span class="mcp-layer-dot"></span>' + icoExt + '<span class="mcp-layer-k">扩展</span>' +
      '</button>';

    layersEl.innerHTML = localChip + tunnelChip + webExtChip;

    if (typeof window.__updateQueueChannelDots === "function") {
      window.__updateQueueChannelDots({ webOnline: webExtOnline, webHasTab });
    }

    document.getElementById("btnInlineWebExtChip")?.addEventListener("click", () => {
      const dlg = document.getElementById("webExtGuideDialog");
      try { dlg?.showModal(); } catch { dlg?.setAttribute("open", "open"); }
    });

    document.getElementById("btnInlineLocalMcpGuide")?.addEventListener("click", () => {
      if (typeof window.__gcOpenMcpGuideModal === "function") {
        window.__gcOpenMcpGuideModal({ confirmMode: false });
      }
    });

    document.getElementById("btnInlineStartLocalMcp")?.addEventListener("click", async () => {
      if (mcpStartingLocal) return;
      if (typeof window.__gcOpenMcpGuideModal === "function") {
        window.__gcOpenMcpGuideModal({ confirmMode: false });
      }
      mcpStartingLocal = true;
      renderMcpStatusPill();
      try {
        tunnelState = await api("/api/cooperation/tunnel/start-local", { method: "POST", body: "{}" });
        renderTunnelSelector();
        renderMcpStatusPill();
        toast(tunnelState?.local_mcp?.healthy ? "✓ 本地 MCP (:3847) 已启动" : "已尝试启动本地 MCP，请检查 mcp.log");
      } catch (err) {
        toast("启动本地 MCP 失败：" + (err?.message || err));
      } finally {
        mcpStartingLocal = false;
        renderMcpStatusPill();
      }
    });

    document.getElementById("btnInlineTunnelChip")?.addEventListener("click", async () => {
      if (m.tunnel.state === "connecting") return;
      const st = tunnelState || {};
      const activeProv = String(st.active_provider || "").toLowerCase();
      const ngrokDom = String(st.ngrok_domain || "").trim();
      const customUrl = String(st.custom_public_url || "").trim();
      const hasAddress = Boolean(ngrokDom || customUrl || st.mcp_url);

      // 1. Already filled & connected: expand networking panel & confirm address
      if (hasAddress && m.tunnel.state === "connected") {
        window.__openCooperationTab?.("mcp");
        requestAnimationFrame(() => {
          const netFold = document.getElementById("mcpNetFold");
          if (netFold) netFold.open = true;
          const netCard = document.getElementById("mcpTunnelInlineCard");
          netCard?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        });
        toast("✓ 公网通道已连通：" + (m.mcpUrl || st.mcp_url || activeProv));
        return;
      }

      const openTunnelConfigFold = (focusEdit = false) => {
        window.__openCooperationTab?.("mcp");
        const netFold = document.getElementById("mcpNetFold");
        if (netFold) netFold.open = true;
        if (typeof openMcpTunnelDrawer === "function") openMcpTunnelDrawer();
        if (focusEdit) {
          tunnelUrlEditing = true;
          if (!tunnelConfigFocus || tunnelConfigFocus === "off") {
            const ngrokQuotaDead = Boolean(st.ngrok_usage?.quota_exhausted || st.tunnel_layer?.error_code === "ngrok_quota_exhausted");
            tunnelConfigFocus = st.providers?.tailscale?.installed
              ? "tailscale"
              : (st.custom_public_url
                  ? "custom"
                  : (st.providers?.cloudflare?.installed
                      ? "cloudflare"
                      : (!ngrokQuotaDead && st.providers?.ngrok?.installed !== false ? "ngrok" : "custom")));
          }
          renderTunnelSelector();
          setTimeout(() => document.getElementById("tunnelFullUrlInput")?.focus(), 40);
        }
      };

      // 2. Not filled yet: pop open config & focus single address input
      if (!hasAddress && activeProv !== "tailscale" && activeProv !== "cloudflare") {
        openTunnelConfigFold(true);
        toast("请先选择或填写公网隧道方式并点击应用");
        return;
      }

      // 2b. Monthly ngrok quota exhausted: open config fold to switch instead of restarting ngrok
      if (st.tunnel_layer?.error_code === "ngrok_quota_exhausted" || st.connectivity?.status === "quota_exhausted") {
        openTunnelConfigFold(false);
        toast("ngrok 本月额度已用完，请切换其他连接方式");
        return;
      }

      // 3. Filled but disconnected/failed: strictly reconnect the CURRENT active provider first;
      //    never let a leftover ngrok_domain hijack Tailscale / Cloudflare / Custom back to ngrok.
      toast("公网隧道未连通，正在自动重连…");
      if (activeProv === "tailscale") {
        await submitTunnelSwitch(
          { provider: "tailscale", tailscale_mode: st.tailscale_mode || "funnel", force_restart: true },
          "✓ 已重连 Tailscale 隧道",
        );
      } else if (activeProv === "cloudflare") {
        await submitTunnelSwitch(
          { provider: "cloudflare", force_restart: true },
          "✓ 已重连 Cloudflare 隧道",
        );
      } else if (activeProv === "custom" && customUrl) {
        await submitTunnelSwitch(
          { provider: "custom", custom_public_url: customUrl, force_restart: true },
          "✓ 已重连自定义公网地址",
        );
        await refreshTunnelStatus({ probe: true, force: true });
      } else if (activeProv === "ngrok" && st.providers?.ngrok?.installed !== false) {
        await submitTunnelSwitch(
          { provider: "ngrok", ngrok_domain: ngrokDom, force_restart: true },
          "✓ 已重连 ngrok 公网隧道",
        );
      } else if (customUrl) {
        await submitTunnelSwitch(
          { provider: "custom", custom_public_url: customUrl, force_restart: true },
          "✓ 已重连自定义公网地址",
        );
        await refreshTunnelStatus({ probe: true, force: true });
      } else {
        openTunnelConfigFold(true);
        return;
      }
      const after = computeMcpStatusModel();
      if (after.tunnel.state !== "connected" && after.tunnel.state !== "connecting") {
        openTunnelConfigFold(true);
      }
    });
  }

  async function refreshTunnelStatus({ probe = true, force = false } = {}) {
    mcpProbing = true;
    try {
      const qs = probe ? (force ? "?probe=1&force=1" : "?probe=1") : "";
      const [stRes, optRes, compRes] = await Promise.all([
        api("/api/cooperation/tunnel/status" + qs),
        api("/api/cooperation/tunnel/options").catch(() => null),
        api("/api/cooperation/components/tailscale-helper/status").catch(() => null),
      ]);
      tunnelState = stRes;
      if (optRes?.options) tunnelOptionsView = optRes;
      if (compRes?.component) {
        embeddedTsState = compRes.component;
        notifyEmbeddedTsSync();
      }
      renderTunnelSelector();
      renderMcpStatusPill();
      // Auto-apply safety net after startup/reinstall: strictly honor the saved active_provider
      // (Tailscale or non-exhausted ngrok); never blindly force-start ngrok when active_provider is unset.
      if (
        !autoTunnelApplyAttempted &&
        tunnelState &&
        !tunnelState.starting &&
        !tunnelState.user_disabled &&
        tunnelState.local_mcp?.healthy === true &&
        tunnelState.tunnel_layer?.state === "disconnected" &&
        tunnelState.tunnel_layer?.error_code !== "ngrok_quota_exhausted" &&
        tunnelState.connectivity?.status !== "quota_exhausted"
      ) {
        const curProv = String(tunnelState.active_provider || "").toLowerCase();
        if (curProv === "tailscale" && tunnelState.providers?.tailscale?.installed) {
          autoTunnelApplyAttempted = true;
          submitTunnelSwitch(
            { provider: "tailscale", tailscale_mode: tunnelState.tailscale_mode || "funnel", force_restart: true },
            "已自动恢复 Tailscale 公网隧道",
            { silent: true },
          );
        } else if (curProv === "ngrok") {
          const savedNgrok = String(tunnelState.ngrok_domain || "").trim();
          if (savedNgrok && tunnelState.providers?.ngrok?.installed !== false && !tunnelState.ngrok_usage?.quota_exhausted) {
            autoTunnelApplyAttempted = true;
            submitTunnelSwitch(
              { provider: "ngrok", ngrok_domain: savedNgrok, force_restart: true },
              "已自动恢复 ngrok 公网隧道",
              { silent: true },
            );
          }
        }
      }
    } catch (err) {
      // Never leave the status chips stuck on 检测中: surface a definite
      // failure state and retry until the panel API answers again.
      if (!tunnelState) {
        tunnelState = {
          active_provider: "off",
          local_mcp: { healthy: false, error: "状态检测失败，重试中", port: 3847 },
          tunnel_layer: { provider: "off", label: "公网隧道", state: "unknown", public_url: "", mcp_url: "" },
          last_error: String(err?.message || err || ""),
        };
      }
      renderMcpStatusPill();
      setTimeout(() => refreshTunnelStatus({ probe }), 5000);
    }
    mcpProbing = false;
  }

  // ===== 3. LOCAL PIN GATE SETTINGS (INLINE IN MCP SETTINGS LIST) =====
  function renderPinSettings() {
    const root = document.getElementById("pinGateSettingsRoot");
    if (!root) return;
    if (!pinState) {
      root.innerHTML = '<span class="card-meta">读取中…</span>';
      return;
    }

    const enabled = Boolean(pinState.enabled);
    const unlocked = Boolean(pinState.unlocked && pinState.unlocked_until);
    const unlockTime = unlocked
      ? new Date(pinState.unlocked_until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      : "";
    const ttl = Number(pinState.ttl_minutes || 30);
    const pinSummaryEl = document.getElementById("mcpPinSummaryMeta");
    if (pinSummaryEl) {
      pinSummaryEl.textContent = !enabled
        ? "未开启 · 首次写文件或执行命令可启用 6 位 PIN 确认"
        : (unlocked
            ? ("临时放行至 " + unlockTime + " · 只读工具始终免审")
            : ("已启用 · 下一次写文件 / Shell / 派发任务需 6 位 PIN 确认"));
      pinSummaryEl.style.color = enabled ? "var(--ok, #1f7a53)" : "";
    }

    const ttlPillsHtml = enabled
      ? '<div class="mcp-pin-ttl-pills" role="group" aria-label="PIN 临时放行时长">' +
          [15, 30, 60].map((m) => (
            '<button type="button" class="mcp-pin-ttl-pill' + (ttl === m ? ' is-active' : '') + '" data-pin-ttl="' + m + '" title="输入 PIN 后放行 ' + m + ' 分钟">' + m + 'm</button>'
          )).join("") +
        '</div>'
      : "";

    root.innerHTML =
      '<div class="mcp-pin-inline-ctrl">' +
        ttlPillsHtml +
        (enabled && unlocked ? '<button id="btnPinLockNow" class="btn xs" type="button">立即重锁</button>' : '') +
        '<label class="agent-switch" title="' + (enabled ? '关闭本地 PIN 写入安全锁' : '开启本地 6 位 PIN 写入安全锁') + '">' +
          '<input id="pinGateEnabledChk" type="checkbox"' + (enabled ? " checked" : "") + ' />' +
          '<span class="agent-switch-track"></span>' +
        '</label>' +
      '</div>';

    const chk = document.getElementById("pinGateEnabledChk");
    const lockBtn = document.getElementById("btnPinLockNow");

    const saveCfg = async (extra = {}) => {
      const nextEnabled = extra.enabled !== undefined ? Boolean(extra.enabled) : Boolean(chk?.checked);
      const nextTtl = extra.ttl_minutes !== undefined ? Number(extra.ttl_minutes) : ttl;
      try {
        const res = await api("/api/cooperation/pin/config", {
          method: "POST",
          body: JSON.stringify({
            enabled: nextEnabled,
            ttl_minutes: nextTtl,
            ...(extra.lock_now ? { lock_now: true } : {}),
          }),
        });
        if (res?.status) {
          pinState = res.status;
          renderPinSettings();
          renderPinBanner();
        }
        toast(
          extra.lock_now
            ? "已重新锁定 PIN 授权窗"
            : (extra.ttl_minutes !== undefined
                ? ("PIN 放行时长已设为 " + nextTtl + " 分钟")
                : (nextEnabled ? "已开启本地 PIN 写入安全锁" : "已关闭本地 PIN 写入安全锁")),
        );
      } catch (err) {
        toast("保存 PIN 配置失败：" + (err?.message || ""));
      }
    };

    if (chk) chk.onchange = () => saveCfg({ enabled: Boolean(chk.checked) });
    if (lockBtn) lockBtn.onclick = () => saveCfg({ lock_now: true });
    root.querySelectorAll("[data-pin-ttl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mins = Number(btn.dataset.pinTtl || 30);
        if (mins !== ttl) saveCfg({ ttl_minutes: mins });
      });
    });
  }

  async function refreshPinStatus() {
    try {
      pinState = await api("/api/cooperation/pin/status");
      renderPinBanner();
      renderPinSettings();
    } catch {}
  }

  // ===== 4. DUAL-TARGET REVERSE RESEARCH BRIDGE (GEMINI WEB + GEMINI.APP) =====
  function statusBadge(st) {
    const map = {
      queued_for_web: ["Web 排队中", "accent"],
      queued_for_app: ["App 队列待发", "warn"],
      running: ["执行中", "accent"],
      completed: ["已完成", "ok"],
      needs_attention: ["需人工处理", "warn"],
      failed: ["失败", "bad"],
      cancelled: ["已取消", ""],
    };
    const [lbl, cls] = map[st] || [st || "未知", ""];
    return '<span class="news-badge ' + cls + '">' + esc(lbl) + '</span>';
  }

  function bindResearchActions(container) {
    container.querySelectorAll("[data-rj-complete]").forEach((btn) => {
      btn.onclick = async () => {
        const jobId = btn.dataset.rjComplete;
        const pasted = window.prompt("粘贴 Gemini.app / Gemini Web 返回的调研结果（将自动写入 RESEARCH_NOTE.md 并标记任务完成）：");
        if (!pasted || !pasted.trim()) return;
        try {
          await api("/api/cooperation/research/jobs/" + encodeURIComponent(jobId) + "/complete", {
            method: "POST",
            body: JSON.stringify({ result_markdown: pasted.trim(), source: "cooperation_ui" }),
          });
          toast("已回传结果并标记完成");
          await refreshResearchJobs();
        } catch (err) {
          toast("回传失败：" + (err?.message || ""));
        }
      };
    });

    container.querySelectorAll("[data-rj-cancel]").forEach((btn) => {
      btn.onclick = async () => {
        const jobId = btn.dataset.rjCancel;
        try {
          await api("/api/cooperation/research/jobs/" + encodeURIComponent(jobId) + "/cancel", {
            method: "POST",
            body: JSON.stringify({}),
          });
          toast("已取消调研任务");
          await refreshResearchJobs();
        } catch (err) {
          toast("取消失败：" + (err?.message || ""));
        }
      };
    });

    container.querySelectorAll("[data-rj-view]").forEach((btn) => {
      btn.onclick = async () => {
        const jobId = btn.dataset.rjView;
        try {
          const res = await api("/api/cooperation/research/jobs/" + encodeURIComponent(jobId));
          const md = res?.job?.result_markdown || res?.job?.result_summary || "(无结果内容)";
          const mdInput = document.getElementById("mdInput");
          if (mdInput) {
            mdInput.value = md;
            document.getElementById("syncDialog")?.close?.();
            document.querySelector('.tab-btn[data-tab="preview"]')?.click();
            toast("已载入调研结论到预览页");
          } else {
            copyText(md, "已复制调研结论");
          }
        } catch (err) {
          toast("读取结果失败：" + (err?.message || ""));
        }
      };
    });
  }

  function renderResearchQueueBanner() {
    const slot = document.getElementById("researchJobsQueueSlot");
    if (!slot) return;
    const jobs = Array.isArray(researchState?.jobs) ? researchState.jobs : [];
    const active = jobs.filter((j) => j.mode !== "chat" && ["queued_for_app", "queued_for_web", "running", "needs_attention"].includes(j.status));
    if (!active.length) {
      slot.innerHTML = "";
      return;
    }

    slot.innerHTML =
      '<div class="ops-research-strip">' +
        '<div class="ops-research-strip-head">' +
          '<strong>调研任务（宿主 0 Token 等待中 · ' + active.length + ' 条）</strong>' +
          '<span class="card-meta">' + (researchState?.web_bridge?.online ? '<span class="ink-dot ok"></span>Web 扩展在线' : '<span class="ink-dot accent"></span>Gemini.app 队列模式') + '</span>' +
        '</div>' +
        active.slice(0, 3).map((j) => (
          '<div class="ops-rj-row">' +
            '<div style="min-width:0;flex:1;">' +
              '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
                statusBadge(j.status) +
                '<span class="tag-quiet">' + esc(j.target === "gemini_web" ? "Gemini Web" : "Gemini.app") + '</span>' +
                '<span class="ops-rj-title">' + esc(j.title) + '</span>' +
              '</div>' +
            '</div>' +
            '<div style="display:flex;gap:5px;flex-shrink:0;">' +
              '<button class="btn xs primary" type="button" data-rj-complete="' + esc(j.id) + '">回传结果</button>' +
              '<button class="btn xs" type="button" data-rj-cancel="' + esc(j.id) + '">取消</button>' +
            '</div>' +
          '</div>'
        )).join("") +
      '</div>';

    bindResearchActions(slot);
  }

  // ===== Research trigger guide (stepped accordion in a centered modal) =====
  // The bar stays minimal (channel chip + one button); MCP hookup, prompt and
  // channel switching all live inside the dialog, one step expanded at a time.
  let researchGuideStep = 0;
  const researchGuideDone = new Set();

  function researchGuideAssets() {
    const wb = researchState?.web_bridge || {};
    const appInstalled = researchState?.gemini_app_installed !== false;
    const defTarget = researchState?.default_target === "gemini_web" || researchState?.default_target === "gemini_app"
      ? researchState.default_target
      : "auto";
    const effTarget = defTarget === "gemini_web"
      ? "gemini_web"
      : defTarget === "gemini_app"
        ? "gemini_app"
        : (appInstalled ? "gemini_app" : "gemini_web");
    const localMcpUrl = "http://127.0.0.1:3847/mcp";
    return {
      wb,
      appInstalled,
      defTarget,
      effTarget,
      localMcpUrl,
      mcpJsonSnippet: JSON.stringify({ mcpServers: { chouchoupaw: { url: localMcpUrl } } }, null, 2),
      samplePrompt: "调用 start_gemini_research，把当前核心代码打包交给 Gemini 帮我调研架构与改动方案，拿到结论后再由你实现。",
      channelShortText: defTarget === "gemini_web"
        ? "网页版"
        : defTarget === "gemini_app"
          ? "Gemini.app"
          : (appInstalled ? "自动 · Gemini.app" : "自动 · 网页版"),
      channelIsOnline: effTarget === "gemini_app" ? appInstalled : Boolean(wb.online),
      step3Desc: defTarget === "gemini_web"
        ? "当前通道：网页版 — 由 Web 扩展在 gemini.google.com 后台自动跑完并直接返回结论。"
        : defTarget === "gemini_app"
          ? "当前通道：Gemini.app — 任务入队列交给桌面版执行，写入 RESEARCH_NOTE.md 后自动回收结论。"
          : (appInstalled
              ? "当前通道：自动（已装 Gemini.app，默认走桌面版）— 交给本地 Gemini.app 执行，写入 RESEARCH_NOTE.md 后自动回收结论。"
              : "当前通道：自动（未装 Gemini.app，默认走网页版）— 由 Web 扩展在 gemini.google.com 后台自动跑完并直接返回结论。"),
    };
  }

  function researchChannelChipHtml(a) {
    return '<span class="rj-status-chip' + (a.channelIsOnline ? ' is-ok' : '') + '">' +
      '<span class="ink-dot' + (a.channelIsOnline ? ' ok' : '') + '"></span>' +
      esc(a.channelShortText) +
    '</span>';
  }

  function openForwardChannelSettings() {
    const dlg = document.getElementById("syncDialog");
    if (dlg && !dlg.open) { try { dlg.showModal(); } catch { dlg.setAttribute("open", "open"); } }
    if (typeof window.__gcSelectSettingsTab === "function") {
      window.__gcSelectSettingsTab("features", { anchorId: "settingsForwardChannelRow" });
    } else {
      setTimeout(() => {
        const row = document.getElementById("settingsForwardChannelRow")
          || document.querySelector('[data-forward-target]')?.closest(".settings-row");
        row?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 80);
    }
  }

  function openResearchTriggerGuide() {
    const dlg = document.getElementById("researchTriggerGuideDialog");
    if (!dlg || !researchState) return;
    researchGuideStep = 0;
    researchGuideDone.clear();
    if (!dlg.open) { try { dlg.showModal(); } catch { dlg.setAttribute("open", "open"); } }
    renderResearchTriggerGuide();
  }

  function closeResearchTriggerGuide() {
    const dlg = document.getElementById("researchTriggerGuideDialog");
    if (dlg?.open) dlg.close();
  }

  async function copyFromResearchGuide(kind) {
    const a = researchGuideAssets();
    try {
      if (kind === "url") await copyText(a.localMcpUrl, "✓ 已复制本机 MCP 地址：" + a.localMcpUrl);
      else if (kind === "json") await copyText(a.mcpJsonSnippet, "✓ 已复制 MCP 配置，粘进客户端 MCP 配置文件即可");
      else if (kind === "prompt") await copyText(a.samplePrompt, "✓ 已复制委派话术，可直接发给其他 AI");
      else return;
    } catch (err) {
      toast("复制失败：" + (err?.message || err));
      return;
    }
    const step = kind === "prompt" ? 1 : 0;
    researchGuideDone.add(step);
    renderResearchSettings();
    renderResearchTriggerGuide();
  }

  const RJ_SETUP_OPEN_KEY = "gc_rj_setup_open";
  let researchSetupOpen = (() => {
    try {
      const saved = localStorage.getItem(RJ_SETUP_OPEN_KEY);
      return saved === null ? true : saved === "1";
    } catch {
      return true;
    }
  })();

  function buildResearchGuideContentHtml(a, { includeChannelBtn = false, compactInline = false } = {}) {
    const needsWebExt = a.effTarget === "gemini_web" && !a.wb.online;
    if (compactInline) {
      const channelBtnHtml = includeChannelBtn
        ? '<button type="button" class="btn xs ghost" data-rj-inline-channel="1">改通道</button>'
        : '';
      const webExtBtnHtml = needsWebExt
        ? '<button type="button" class="btn xs ghost" data-rj-guide-webext>安装 Web 扩展</button>'
        : '';
      return (
        '<div class="rj-compact-card">' +
          '<div class="rj-compact-top">' +
            '<div class="rj-compact-status">' +
              researchChannelChipHtml(a) +
              '<span class="rj-compact-meta">不占原 AI 额度 · 自动写入 RESEARCH_NOTE.md</span>' +
            '</div>' +
            '<div class="rj-compact-acts">' +
              channelBtnHtml +
              webExtBtnHtml +
            '</div>' +
          '</div>' +
          '<div class="rj-compact-grid">' +
            '<div class="rj-compact-step is-setup">' +
              '<div class="rj-compact-step-head">' +
                '<span class="rj-compact-step-label">' +
                  '<span class="rj-compact-step-num is-accent" aria-hidden="true">1</span>' +
                  '<strong class="rj-compact-step-title">首次接入</strong>' +
                  '<span class="rj-compact-step-pill">只需一次</span>' +
                '</span>' +
                '<div class="rj-compact-setup-acts">' +
                  '<button type="button" class="btn xs" data-rj-guide-copy="url">复制地址</button>' +
                  '<button type="button" class="btn xs" data-rj-guide-copy="json">复制配置</button>' +
                '</div>' +
              '</div>' +
              '<div class="rj-compact-setup">' +
                '<code class="rj-col-code" title="' + esc(a.localMcpUrl) + '">' + esc(a.localMcpUrl) + '</code>' +
                '<div class="rj-col-desc">粘贴到 Claude Code / Cursor / Antigravity 等工具的 MCP 配置文件即可。</div>' +
              '</div>' +
            '</div>' +
            '<div class="rj-compact-step is-usage">' +
              '<div class="rj-compact-step-head">' +
                '<span class="rj-compact-step-label">' +
                  '<span class="rj-compact-step-num" aria-hidden="true">2</span>' +
                  '<strong class="rj-compact-step-title">委派使用</strong>' +
                  '<span class="rj-compact-step-sub">发给其他 AI 即可触发</span>' +
                '</span>' +
                '<button type="button" class="btn xs primary" data-rj-guide-copy="prompt">复制委派话术</button>' +
              '</div>' +
              '<button type="button" class="rj-compact-prompt" data-rj-guide-copy="prompt" title="点击复制委派话术">' +
                '<span class="rj-compact-prompt-text">' + esc(a.samplePrompt) + '</span>' +
              '</button>' +
            '</div>' +
          '</div>' +
        '</div>'
      );
    }
    const channelBtnHtml = includeChannelBtn
      ? '<button type="button" class="btn xs rj-inline-channel-btn" data-rj-inline-channel="1">改通道 · ' + esc(a.channelShortText) + '</button>'
      : '';
    return '<div class="rj-col-grid">' +
      '<section class="rj-col-card">' +
        '<div class="rj-col-head">' +
          '<span class="rj-v2-step-num is-solid" aria-hidden="true">1</span>' +
          '<strong class="rj-all-step-title">接入</strong>' +
          '<span class="rj-all-step-sub">只需一次</span>' +
        '</div>' +
        '<code class="rj-col-code" title="' + esc(a.localMcpUrl) + '">' + esc(a.localMcpUrl) + '</code>' +
        '<div class="rj-col-desc">粘进 Claude Code / Cursor / Antigravity 等工具的 MCP 配置文件即可。</div>' +
        '<div class="rj-col-foot">' +
          '<button type="button" class="btn xs" data-rj-guide-copy="url">复制地址</button>' +
          '<button type="button" class="btn xs" data-rj-guide-copy="json">复制配置</button>' +
        '</div>' +
      '</section>' +
      '<section class="rj-col-card">' +
        '<div class="rj-col-head">' +
          '<span class="rj-v2-step-num is-solid" aria-hidden="true">2</span>' +
          '<strong class="rj-all-step-title">一句话委派</strong>' +
          '<span class="rj-all-step-sub">不占原 AI 额度</span>' +
        '</div>' +
        '<div class="rj-col-quote">' + esc(a.samplePrompt) + '</div>' +
        '<div class="rj-col-foot">' +
          '<button type="button" class="btn xs primary" data-rj-guide-copy="prompt">复制话术</button>' +
        '</div>' +
      '</section>' +
      '<section class="rj-col-card">' +
        '<div class="rj-col-head">' +
          '<span class="rj-v2-step-num is-solid" aria-hidden="true">3</span>' +
          '<strong class="rj-all-step-title">结论回来</strong>' +
        '</div>' +
        '<div class="rj-col-desc">' + esc(a.step3Desc) + '</div>' +
        '<div class="rj-col-foot">' +
          channelBtnHtml +
          (needsWebExt
            ? '<button type="button" class="btn xs" data-rj-guide-webext>安装 Web 扩展</button>'
            : '') +
        '</div>' +
      '</section>' +
    '</div>';
  }

  function renderResearchTriggerGuide() {
    const dlg = document.getElementById("researchTriggerGuideDialog");
    const body = document.getElementById("rjGuideBody");
    if (!dlg?.open || !body || !researchState) return;
    const a = researchGuideAssets();
    body.innerHTML = buildResearchGuideContentHtml(a, { includeChannelBtn: false });
    const foot = document.getElementById("rjGuideFootStatus");
    if (foot) {
      foot.className = 'rj-v2-foot-status' + (a.channelIsOnline ? ' is-ok' : '');
      foot.innerHTML = '<span class="ink-dot' + (a.channelIsOnline ? ' ok' : '') + '"></span>' + esc(a.channelShortText);
    }
  }

  function renderResearchSettings() {
    const root = document.getElementById("researchBridgeRoot");
    if (!root) return;
    if (!researchState) {
      root.innerHTML = '<div class="card-meta">正在读取调研状态…</div>';
      return;
    }

    const a = researchGuideAssets();
    root.innerHTML = buildResearchGuideContentHtml(a, { includeChannelBtn: true, compactInline: true });
    const tabDot = document.getElementById("researchTabDot");
    if (tabDot) {
      const ready = Boolean(a?.ready || a?.channelReady || researchState?.channel_ready || researchState?.app_installed || researchState?.web_connected);
      tabDot.classList.toggle("is-ok", ready);
    }

    if (!root.dataset.rjInlineBound) {
      root.dataset.rjInlineBound = "1";
      root.addEventListener("click", (ev) => {
        const target = ev.target instanceof Element ? ev.target : null;
        if (target?.closest("[data-rj-toggle-setup]")) {
          researchSetupOpen = !researchSetupOpen;
          try { localStorage.setItem(RJ_SETUP_OPEN_KEY, researchSetupOpen ? "1" : "0"); } catch {}
          renderResearchSettings();
          return;
        }
        const head = target?.closest("[data-rj-guide-step-head]");
        if (head) {
          researchGuideStep = Number(head.dataset.rjGuideStepHead) || 0;
          renderResearchSettings();
          return;
        }
        const copyBtn = target?.closest("[data-rj-guide-copy]");
        if (copyBtn) {
          copyFromResearchGuide(copyBtn.dataset.rjGuideCopy);
          return;
        }
        if (target?.closest("[data-rj-inline-channel]")) {
          openForwardChannelSettings();
          return;
        }
        if (target?.closest("[data-rj-guide-webext]")) {
          const dlg = document.getElementById("webExtGuideDialog");
          try { dlg?.showModal(); } catch { dlg?.setAttribute("open", "open"); }
        }
      });
    }

    renderResearchTriggerGuide();

    const refBtn = document.getElementById("btnRefreshResearchBridge");
    if (refBtn) refBtn.onclick = () => refreshResearchJobs(true);
    const settingsWebExtBtn = document.getElementById("btnSettingsWebExtGuide");
    if (settingsWebExtBtn && !settingsWebExtBtn.dataset.bound) {
      settingsWebExtBtn.dataset.bound = "1";
      settingsWebExtBtn.addEventListener("click", () => {
        const dlg = document.getElementById("webExtGuideDialog");
        try { dlg?.showModal(); } catch { dlg?.setAttribute("open", "open"); }
      });
    }
    bindResearchActions(root);
  }

  function updateMcpTabBadge() {
    const badge = document.getElementById("mcpPendingBadge");
    const pinCount = Array.isArray(pinState?.pending) ? pinState.pending.length : 0;
    const jobCount = Array.isArray(researchState?.jobs)
      ? researchState.jobs.filter((j) => j.mode !== "chat" && (j.status === "queued" || j.status === "running")).length
      : 0;
    if (jobCount > 0 && typeof selectMcpCollabTab === "function") {
      selectMcpCollabTab("research", { persist: false });
    }
    if (!badge) return;
    const total = pinCount + jobCount;
    badge.textContent = total > 0 ? String(total) : "";
    badge.classList.toggle("visible", total > 0);
  }

  async function refreshResearchJobs(interactive = false) {
    const btn = document.getElementById("btnRefreshResearchBridge");
    const statusEl = document.getElementById("researchScanStatus");
    if (interactive && btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="mcp-spin-icon" aria-hidden="true"></span>刷新中…';
    }
    try {
      researchState = await api("/api/cooperation/research/jobs?limit=15");
      renderResearchQueueBanner();
      renderResearchSettings();
      renderMcpStatusPill();
      updateMcpTabBadge();
      if (interactive) {
        const nowStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
        if (statusEl) statusEl.innerHTML = '<span class="ink-dot ok" style="margin-right:4px;"></span>已刷新 ' + esc(nowStr);
        toast("✓ 调研状态已刷新");
      }
    } catch (err) {
      if (interactive) {
        if (statusEl) statusEl.innerHTML = '<span class="ink-dot danger" style="margin-right:4px;"></span>刷新失败';
        toast("刷新调研状态失败：" + (err?.message || err));
      }
    } finally {
      const latestBtn = document.getElementById("btnRefreshResearchBridge");
      if (latestBtn) {
        latestBtn.disabled = false;
        latestBtn.textContent = "刷新";
      }
    }
  }

  // Boundary-only lossless continuation & automatic segmentation controller
  let quotaSaverControlState = {
    quotaSaverEnabled: true,
    explorationGuardEnabled: true,
    budgetTier: "saver",
    effectiveBudgetTier: "saver",
    handoffMode: "remind",
    handoffRemindLevel: "standard",
    segmentCharThreshold: 250_000,
    heavyTaskHintEnabled: true,
  };
  let latestSessionBudgetStats = null;
  let boundaryHintState = {
    visible: false,
    noProgressSignal: false,
    segmentId: "",
  };
  let autoContinueNoticeState = {
    visible: false,
    previousSession: null,
  };
  let boundaryHandoffInFlight = false;

  function renderSessionContinueHint() {
    const bar = document.getElementById("sessionContinueHintBar");
    const textEl = document.getElementById("sessionContinueHintText");
    if (bar && textEl) {
      const mode = quotaSaverControlState.handoffMode || "remind";
      const show = Boolean(
        boundaryHintState.visible &&
        mode === "remind" &&
        window.__MCP_ENABLED__ !== false,
      );
      bar.style.display = show ? "flex" : "none";
      if (show) {
        textEl.textContent = boundaryHintState.noProgressSignal
          ? "这个会话探索内容比较多、也已经比较长了，续接到新会话可以让额度消耗慢下来，进度会自动带过去。"
          : "这个会话已经比较长了，续接到新会话可以让额度消耗慢下来，进度会自动带过去。";
      }
    }
    const notice = document.getElementById("sessionAutoContinueNotice");
    const noticeText = document.getElementById("sessionAutoContinueNoticeText");
    const btnRollback = document.getElementById("btnSessionRollbackOld");
    if (notice && noticeText) {
      const showNotice = Boolean(autoContinueNoticeState.visible && window.__MCP_ENABLED__ !== false);
      notice.style.display = showNotice ? "flex" : "none";
      if (showNotice) {
        const prevTitle = autoContinueNoticeState.previousSession?.title || "旧会话";
        noticeText.textContent = "已为你续接到新会话，进度已带过去。";
        if (btnRollback) {
          btnRollback.style.display = autoContinueNoticeState.previousSession ? "inline-flex" : "none";
          btnRollback.title = "回到「" + prevTitle + "」";
        }
      }
    }
  }

  function renderMcpSegmentStatsLine() {
    const lineEl = document.getElementById("mcpSegmentStatsLine");
    if (!lineEl) return;
    const st = latestSessionBudgetStats || {};
    const segChars = Number(st.segment_chars ?? st.total_chars ?? 0);
    const saved = Number(st.dedup_saved_chars || 0);
    const forceRatePct = Math.round(Number(st.force_reread_rate || 0) * 100);
    const shadowActive = Boolean(st.shadow_mode_active);
    const fmtChars = (n) => (n >= 10000 ? (n / 10000).toFixed(1) + " 万" : (n >= 1000 ? (n / 1000).toFixed(1) + "k" : String(n)));
    const shadowTag = shadowActive ? " · 影子模式" : "";
    lineEl.textContent =
      "本片段累计回传 " + fmtChars(segChars) + " 字 · 已节省 " + fmtChars(saved) + " 字 · 强读比例 " + forceRatePct + "%" + shadowTag;
  }

  async function refreshSessionBudgetStats() {
    try {
      const res = await api("/api/cooperation/session-budget");
      if (res && res.ok) {
        latestSessionBudgetStats = res;
        if (res.reminder_active && quotaSaverControlState.handoffMode === "remind") {
          boundaryHintState.visible = true;
          boundaryHintState.noProgressSignal = Boolean(res.no_progress_signal);
          boundaryHintState.segmentId = String(res.segment_id || "");
        }
        renderSessionContinueHint();
        renderMcpSegmentStatsLine();
      }
    } catch {}
  }

  let ctxWeightRefreshTimer = null;
  function scheduleSessionBudgetRefresh(delayMs = 1500) {
    if (ctxWeightRefreshTimer) clearTimeout(ctxWeightRefreshTimer);
    ctxWeightRefreshTimer = setTimeout(() => {
      ctxWeightRefreshTimer = null;
      refreshSessionBudgetStats();
    }, delayMs);
  }

  async function performSegmentHandoff({ target = null, reason = "manual_switch" } = {}) {
    if (boundaryHandoffInFlight) return { ok: false, in_flight: true };
    boundaryHandoffInFlight = true;
    try {
      const res = await api("/api/cooperation/session-segment/handoff", {
        method: "POST",
        body: JSON.stringify({
          session_key: target?.session_key || "",
          conv_id: target?.conv_id || "",
          gemini_conv_id: target?.gemini_conv_id || "",
          title: target?.session_title || target?.title || "",
          reason,
        }),
      });
      if (!res || !res.ok || !res.capsule) {
        toast("检查点保存失败，已保留当前会话");
        return { ok: false };
      }
      boundaryHintState.visible = false;
      autoContinueNoticeState = {
        visible: true,
        previousSession: res.previous_session || null,
      };
      // Attach lossless checkpoint capsule to queue composer & switch target to New Chat
      if (typeof window.__COOPERATION_HUD__?.setHandoffCapsule === "function") {
        window.__COOPERATION_HUD__.setHandoffCapsule(res.capsule, { autoExpand: false });
      }
      if (typeof window.__gcSwitchQueueTargetToNewChat === "function") {
        window.__gcSwitchQueueTargetToNewChat();
      }
      latestSessionBudgetStats = {
        ...(latestSessionBudgetStats || {}),
        segment_id: res.segment_id,
        segment_chars: 0,
        segment_calls: 0,
        pending_handoff: false,
        reminder_active: false,
        previous_session: res.previous_session || null,
      };
      renderSessionContinueHint();
      renderMcpSegmentStatsLine();
      return { ok: true, res };
    } catch {
      toast("检查点保存失败，已保留当前会话");
      return { ok: false };
    } finally {
      boundaryHandoffInFlight = false;
    }
  }

  async function evaluateSessionBoundary({ trigger = "reply_idle", target = null } = {}) {
    if (window.__MCP_ENABLED__ === false) return { ok: false };
    const mode = quotaSaverControlState.handoffMode || "remind";
    if (mode === "off") return { ok: true, action: "none" };
    try {
      const res = await api("/api/cooperation/session-budget/evaluate-boundary", {
        method: "POST",
        body: JSON.stringify({
          trigger,
          session_key: target?.session_key || "",
          conv_id: target?.conv_id || "",
          gemini_conv_id: target?.gemini_conv_id || "",
          title: target?.session_title || target?.title || "",
        }),
      });
      if (!res || !res.ok) return { ok: false };
      if (res.should_remind && mode === "remind") {
        boundaryHintState = {
          visible: true,
          noProgressSignal: Boolean(res.no_progress_signal),
          segmentId: String(res.segment_id || ""),
        };
        renderSessionContinueHint();
      } else if (res.should_auto_handoff && mode === "auto") {
        await performSegmentHandoff({ target, reason: "auto_boundary_" + trigger });
      }
      return res;
    } catch {
      return { ok: false };
    }
  }

  async function handleSnoozeCurrentSegment() {
    boundaryHintState.visible = false;
    renderSessionContinueHint();
    try {
      await api("/api/cooperation/session-budget/snooze", { method: "POST", body: "{}" });
    } catch {}
  }

  document.getElementById("btnSessionContinueSwitch")?.addEventListener("click", async () => {
    const target = typeof window.__gcResolveCurrentQueueTarget === "function"
      ? window.__gcResolveCurrentQueueTarget()
      : null;
    await performSegmentHandoff({ target, reason: "user_click_switch" });
  });
  document.getElementById("btnSessionContinueStay")?.addEventListener("click", () => {
    handleSnoozeCurrentSegment();
  });
  document.getElementById("btnSessionContinueClose")?.addEventListener("click", () => {
    // Closing (×) behaves identically to "继续本会话"
    handleSnoozeCurrentSegment();
  });
  document.getElementById("btnSessionAutoNoticeClose")?.addEventListener("click", () => {
    autoContinueNoticeState.visible = false;
    renderSessionContinueHint();
  });
  document.getElementById("btnSessionRollbackOld")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/cooperation/session-segment/rollback", { method: "POST", body: "{}" });
      const prev = res?.previous_session || autoContinueNoticeState.previousSession;
      if (prev && typeof window.__gcSelectQueueTargetSession === "function") {
        window.__gcSelectQueueTargetSession(prev);
      }
      autoContinueNoticeState.visible = false;
      renderSessionContinueHint();
      toast("已切回旧会话");
    } catch {
      toast("未能切回旧会话，可在目标会话中手动选择");
    }
  });

  window.__onLongSessionTurnUpdate = () => {};
  window.__onSessionBudgetEvent = (payload) => {
    if (payload && typeof payload === "object") {
      latestSessionBudgetStats = { ...(latestSessionBudgetStats || {}), ...payload };
      renderMcpSegmentStatsLine();
    }
  };

  function applyQuotaSaverUi(control) {
    if (!control) return;
    const saverOn = control.quotaSaverEnabled !== undefined ? Boolean(control.quotaSaverEnabled) : true;
    const expGuardOn = control.explorationGuardEnabled !== undefined ? Boolean(control.explorationGuardEnabled) : true;
    const tier = String(control.budgetTier || "saver");
    const hMode = String(control.handoffMode || "remind");
    const hLevel = String(control.handoffRemindLevel || "standard");
    const heavyHintOn = control.heavyTaskHintEnabled !== undefined ? Boolean(control.heavyTaskHintEnabled) : true;
    const segThresh = Number(control.segmentCharThreshold || (hLevel === "quiet" ? 500_000 : 250_000));
    quotaSaverControlState = {
      quotaSaverEnabled: saverOn,
      explorationGuardEnabled: expGuardOn,
      budgetTier: tier,
      effectiveBudgetTier: saverOn ? tier : "full",
      handoffMode: hMode,
      handoffRemindLevel: hLevel,
      segmentCharThreshold: segThresh,
      heavyTaskHintEnabled: heavyHintOn,
    };
    const chkExpGuard = document.getElementById("chkExplorationGuardEnabled");
    if (chkExpGuard) chkExpGuard.checked = expGuardOn;
    const chkHeavyHint = document.getElementById("chkHeavyTaskHintEnabled");
    if (chkHeavyHint) chkHeavyHint.checked = heavyHintOn;
    document.querySelectorAll("[data-budget-tier]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.budgetTier === (saverOn ? tier : "full"));
    });
    document.querySelectorAll("[data-handoff-mode]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.handoffMode === hMode);
    });
    document.querySelectorAll("[data-handoff-remind-level]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.handoffRemindLevel === hLevel);
    });
    const remindLevelRow = document.getElementById("settingsHandoffRemindLevelRow");
    if (remindLevelRow) {
      remindLevelRow.style.display = hMode === "remind" ? "" : "none";
    }
    const badge = document.getElementById("quotaSaverStateBadge");
    if (badge) {
      const tierLbl = !saverOn ? "完整" : (tier === "saver" ? "省额度" : (tier === "balanced" ? "均衡" : "完整"));
      const modeLbl = hMode === "auto" ? "自动续接" : (hMode === "remind" ? "轻提醒" : "已关闭");
      badge.textContent = tierLbl + " · " + modeLbl;
    }
    if (hMode !== "remind") {
      boundaryHintState.visible = false;
    }
    renderSessionContinueHint();
    window.__gcOnHeavyTaskHintSettingChanged?.(heavyHintOn);
  }

  async function saveQuotaSaverConfig(partial) {
    try {
      const res = await api("/api/cooperation/control/quota-saver", {
        method: "POST",
        body: JSON.stringify(partial),
      });
      applyMcpIdentityUi(res?.control);
      toast("✓ 已保存省额度配置");
    } catch (err) {
      toast("保存省额度配置失败：" + (err?.message || err));
    }
  }

  document.getElementById("chkExplorationGuardEnabled")?.addEventListener("change", (e) => {
    saveQuotaSaverConfig({ exploration_guard_enabled: Boolean(e.currentTarget.checked) });
  });
  document.querySelectorAll("[data-budget-tier]").forEach((btn) => {
    btn.addEventListener("click", () => {
      saveQuotaSaverConfig({ budget_tier: btn.dataset.budgetTier, quota_saver_enabled: true });
    });
  });
  document.querySelectorAll("[data-handoff-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      boundaryHintState.visible = false;
      saveQuotaSaverConfig({ handoff_mode: btn.dataset.handoffMode });
    });
  });
  document.querySelectorAll("[data-handoff-remind-level]").forEach((btn) => {
    btn.addEventListener("click", () => {
      saveQuotaSaverConfig({ handoff_remind_level: btn.dataset.handoffRemindLevel });
    });
  });
  document.getElementById("chkHeavyTaskHintEnabled")?.addEventListener("change", (e) => {
    saveQuotaSaverConfig({ heavy_task_hint_enabled: Boolean(e.currentTarget.checked) });
  });

  function applyMcpIdentityUi(control) {
    if (!control) return;
    const effName = String(control.effectiveServerName || control.serverName || "mac-mcp-server").trim() || "mac-mcp-server";
    window.__mcpEffectiveServerName = effName;
    const badge = document.getElementById("mcpServerNameBadge");
    if (badge) badge.textContent = effName;
    const nameInput = document.getElementById("mcpServerNameInput");
    if (nameInput && document.activeElement !== nameInput) {
      nameInput.value = String(control.serverName || effName);
    }
    const notifyOn = control.replyNotifyEnabled !== undefined ? Boolean(control.replyNotifyEnabled) : true;
    const skipFront = control.replyNotifySkipFrontmost !== undefined ? Boolean(control.replyNotifySkipFrontmost) : true;

    const notifyBadge = document.getElementById("mcpNotifyStateBadge");
    if (notifyBadge) notifyBadge.textContent = notifyOn ? (skipFront ? "已开启 · 前台免打扰" : "已开启") : "已关闭";
    const chkOn = document.getElementById("chkReplyNotifyEnabled");
    if (chkOn) chkOn.checked = notifyOn;
    const chkSkip = document.getElementById("chkReplyNotifySkipFront");
    if (chkSkip) {
      chkSkip.checked = skipFront;
      chkSkip.disabled = !notifyOn;
    }
    const wrapSkip = document.getElementById("wrapReplyNotifySkipFront");
    if (wrapSkip) wrapSkip.classList.toggle("is-disabled", !notifyOn);
    applyQuotaSaverUi(control);

    try {
      window.webkit?.messageHandlers?.setReplyNotifyConfig?.postMessage({
        enabled: notifyOn,
        skipFrontmost: skipFront,
        longSessionRemindEnabled: false,
        longSessionTurnThreshold: 20,
      });
    } catch {}
  }

  let mcpNameSavedTimer = null;
  function flashMcpNameSavedFeedback(text) {
    const el = document.getElementById("mcpServerNameSavedFeedback");
    if (!el) return;
    el.textContent = text || "✓ 已生效";
    el.hidden = false;
    clearTimeout(mcpNameSavedTimer);
    mcpNameSavedTimer = setTimeout(() => {
      el.hidden = true;
    }, 3400);
  }

  async function saveMcpServerName(rawName) {
    const saveBtn = document.getElementById("btnSaveMcpServerName");
    if (saveBtn) saveBtn.disabled = true;
    try {
      const clean = String(rawName || "").trim();
      const res = await api("/api/cooperation/control/server-name", {
        method: "POST",
        body: JSON.stringify({ server_name: clean }),
      });
      applyMcpIdentityUi(res?.control);
      const eff = res?.control?.effectiveServerName || "mac-mcp-server";
      flashMcpNameSavedFeedback(clean ? "✓ 已保存并生效" : "✓ 已恢复默认");
      toast(clean ? ("✓ MCP 名称已保存：" + eff) : ("✓ 已恢复默认 MCP 名称：" + eff));
      return true;
    } catch (err) {
      toast("保存 MCP 名称失败：" + (err?.message || err));
      return false;
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  }

  function setMcpNameEditing(editing) {
    const dispBtn = document.getElementById("mcpServerNameDisplayBtn");
    const editWrap = document.getElementById("mcpServerNameEditWrap");
    const input = document.getElementById("mcpServerNameInput");
    const row = document.getElementById("mcpRowIdentity");
    if (!dispBtn || !editWrap) return;
    const isEd = Boolean(editing);
    dispBtn.hidden = isEd;
    dispBtn.style.display = isEd ? "none" : "";
    editWrap.hidden = !isEd;
    editWrap.style.display = isEd ? "" : "none";
    if (row) row.classList.toggle("is-editing", isEd);
    if (isEd && input) {
      input.value = String(window.__mcpEffectiveServerName || input.value || "");
      setTimeout(() => {
        input.focus();
        input.select();
      }, 0);
    }
  }

  document.getElementById("mcpServerNameDisplayBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    setMcpNameEditing(true);
  });
  document.getElementById("mcpRowIdentity")?.addEventListener("click", (e) => {
    const editWrap = document.getElementById("mcpServerNameEditWrap");
    if (!editWrap || !editWrap.hidden) return;
    if (e.target?.closest?.("button, input")) return;
    setMcpNameEditing(true);
  });
  document.getElementById("btnSaveMcpServerName")?.addEventListener("click", async () => {
    const input = document.getElementById("mcpServerNameInput");
    const ok = await saveMcpServerName(input ? input.value : "");
    if (ok) setMcpNameEditing(false);
  });
  document.getElementById("btnResetMcpServerName")?.addEventListener("click", async () => {
    const input = document.getElementById("mcpServerNameInput");
    if (input) input.value = "";
    const ok = await saveMcpServerName("");
    if (ok) setMcpNameEditing(false);
  });
  document.getElementById("btnCancelMcpServerName")?.addEventListener("click", () => {
    setMcpNameEditing(false);
  });
  document.getElementById("mcpServerNameInput")?.addEventListener("keydown", async (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const ok = await saveMcpServerName(e.currentTarget.value);
      if (ok) setMcpNameEditing(false);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setMcpNameEditing(false);
    }
  });
  document.getElementById("mcpServerNameEditWrap")?.addEventListener("focusout", (e) => {
    const wrap = e.currentTarget;
    setTimeout(() => {
      if (wrap && !wrap.hidden && !wrap.contains(document.activeElement)) {
        setMcpNameEditing(false);
      }
    }, 150);
  });

  async function saveReplyNotifyConfig(partial) {
    try {
      const res = await api("/api/cooperation/control/reply-notify", {
        method: "POST",
        body: JSON.stringify(partial),
      });
      applyMcpIdentityUi(res?.control);
      toast("✓ 已保存通知与提醒设置");
    } catch (err) {
      toast("保存通知设置失败：" + (err?.message || err));
    }
  }

  document.getElementById("chkReplyNotifyEnabled")?.addEventListener("change", (e) => {
    saveReplyNotifyConfig({ enabled: Boolean(e.currentTarget.checked) });
  });
  document.getElementById("chkReplyNotifySkipFront")?.addEventListener("change", (e) => {
    saveReplyNotifyConfig({ skip_frontmost: Boolean(e.currentTarget.checked) });
  });
  document.getElementById("btnTestReplyNotify")?.addEventListener("click", () => {
    if (window.webkit?.messageHandlers?.testReplyNotify) {
      window.webkit.messageHandlers.testReplyNotify.postMessage({});
      toast("已发送 App 图标测试通知");
    } else {
      toast("请在原生菜单栏 App 浮窗中测试桌面通知");
    }
  });

  async function refreshMcpIdentity() {
    try {
      const res = await api("/api/cooperation/control/status");
      applyMcpIdentityUi(res?.control);
    } catch {}
  }

  async function refreshMcpSchemaStatus() {
    try {
      const banner = document.getElementById("mcpSchemaBanner");
      const textEl = document.getElementById("mcpSchemaBannerText");
      if (!banner || !textEl) return;
      if (window.__MCP_ENABLED__ === false) {
        banner.style.display = "none";
        return;
      }
      const res = await api("/api/cooperation/schema-status");
      if (res?.needs_resync && window.__MCP_ENABLED__ !== false) {
        const parts = [];
        if (Array.isArray(res.added_tools) && res.added_tools.length) {
          parts.push("新增 " + res.added_tools.slice(0, 3).join("、"));
        }
        if (Array.isArray(res.removed_tools) && res.removed_tools.length) {
          parts.push("移除 " + res.removed_tools.slice(0, 3).join("、"));
        }
        if (Array.isArray(res.modified_tools) && res.modified_tools.length) {
          parts.push("参数变更 " + res.modified_tools.slice(0, 3).join("、"));
        }
        const detail = parts.length
          ? "（" + parts.join("，") + "）"
          : (Array.isArray(res.changed_tools) && res.changed_tools.length
              ? "（" + res.changed_tools.slice(0, 4).join("、") + (res.changed_tools.length > 4 ? " 等" : "") + "）"
              : "");
        textEl.textContent = "MCP 工具结构已更新" + detail + "。请在 Gemini 里重新同步连接器后使用新工具；不重连也不影响现有工具。";
        banner.style.display = "flex";
      } else {
        banner.style.display = "none";
      }
    } catch {}
  }

  document.getElementById("btnAckMcpSchema")?.addEventListener("click", async () => {
    try {
      await api("/api/cooperation/schema-status/ack", { method: "POST", body: "{}" });
      const banner = document.getElementById("mcpSchemaBanner");
      if (banner) banner.style.display = "none";
      toast("✓ 已确认 MCP 工具定义同步状态");
    } catch (err) {
      toast("确认失败：" + (err?.message || err));
    }
  });
  refreshMcpSchemaStatus();

  // ===== 4.5 EXTERNAL MCP HUB CONFIG (Streamable HTTP / SSE / stdio MODAL) =====
  let mcpHubSelectedTransport = "streamable_http";

  function renderExternalMcpHubView(data) {
    const listEl = document.getElementById("mcpHubServersList");
    const metaEl = document.getElementById("mcpHubSummaryMeta");
    const refreshBtn = document.getElementById("btnMcpHubRefresh");
    const scanBtn = document.getElementById("btnMcpHubScanImport");
    if (!listEl) return;
    if (refreshBtn && data?.config_path) {
      refreshBtn.title = "刷新配置（保存于 " + data.config_path + "，热生效免重连）";
    }
    const servers = Array.isArray(data?.servers) ? data.servers : [];
    const discovered = Array.isArray(data?.discovered) ? data.discovered : [];
    const ignoredCount = Number(data?.ignored_count || 0);
    if (scanBtn) {
      scanBtn.textContent = discovered.length > 0 ? ("一键导入本机 (" + discovered.length + ")") : "导入本机 IDE";
      scanBtn.style.display = discovered.length > 0 ? "" : "none";
    }
    if (metaEl) {
      metaEl.textContent = servers.length
        ? (discovered.length > 0 ? ("已接 " + servers.length + " · 可导 " + discovered.length) : ("已接 " + servers.length))
        : (discovered.length > 0 ? ("可导 " + discovered.length) : "未接入");
      metaEl.title = servers.length
        ? ("已接入 " + servers.length + " 个外部 MCP 服务" + (discovered.length > 0 ? (" · 发现本机 IDE 可导入 " + discovered.length + " 个") : ""))
        : (discovered.length > 0 ? ("尚未接入 · 发现本机 IDE 可导入 " + discovered.length + " 个服务") : "尚未接入外部 MCP 服务");
    }
    const configuredHtml = servers.length
      ? servers.map((s) => (
          '<div class="mcp-flat-row">' +
            '<span class="ink-dot' + (s.connected ? ' ok' : '') + '"></span>' +
            '<strong class="mcp-flat-name">' + esc(s.name) + '</strong>' +
            '<span class="tag-quiet">' + esc(s.transport || "auto") + '</span>' +
            (s.has_auth_headers ? '<span class="tag-quiet">含鉴权</span>' : '') +
            '<span class="mcp-flat-url" title="' + esc(s.url || s.command || "") + '">' + esc(s.url || s.command || "") + '</span>' +
            '<button type="button" class="btn xs ghost mcp-flat-del" data-hub-delete="' + esc(s.name) + '" title="从 mcp-hub.json 移除">移除</button>' +
          '</div>'
        )).join("")
      : '<div class="mcp-flat-empty">暂无外部服务，在下方粘贴链接或 JSON 即可添加（热生效、免重连）。</div>';

    const discoveredHtml = discovered.length
      ? '<div class="mcp-hub-disc-box">' +
          '<div class="mcp-hub-disc-head">发现本机 IDE 未导入的 MCP（' + discovered.length + '）</div>' +
          discovered.map((d) => (
            '<div class="mcp-flat-row is-discovered">' +
              '<strong class="mcp-flat-name">' + esc(d.name) + '</strong>' +
              (d.source ? '<span class="tag-quiet">' + esc(d.source) + '</span>' : '') +
              '<span class="mcp-flat-url" title="' + esc(d.url || d.command || "") + '">' + esc(d.url || d.command || "") + '</span>' +
              '<button type="button" class="btn xs primary" data-hub-import-one="' + esc(d.name) + '">导入</button>' +
              '<button type="button" class="btn xs ghost" data-hub-ignore-one="' + esc(d.name) + '">忽略</button>' +
            '</div>'
          )).join("") +
        '</div>'
      : "";

    const ignoredFootHtml = ignoredCount > 0
      ? '<div class="mcp-hub-ignored-foot"><button type="button" class="prov-link-btn" id="btnMcpHubResetIgnored">恢复已忽略的本机 MCP (' + ignoredCount + ')</button></div>'
      : "";

    listEl.innerHTML = configuredHtml + discoveredHtml + ignoredFootHtml;
    listEl.querySelectorAll("button[data-hub-delete]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const name = String(btn.dataset.hubDelete || "");
        if (!name) return;
        try {
          const res = await api("/api/cooperation/mcp-hub/" + encodeURIComponent(name), { method: "DELETE" });
          renderExternalMcpHubView(res);
          toast("✓ 已移除外部 MCP「" + name + "」");
        } catch (err) {
          toast("移除失败：" + (err?.message || err));
        }
      });
    });
    listEl.querySelectorAll("button[data-hub-import-one]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const name = String(btn.dataset.hubImportOne || "");
        if (!name) return;
        try {
          const res = await api("/api/cooperation/mcp-hub/scan-import", {
            method: "POST",
            body: JSON.stringify({ name }),
          });
          renderExternalMcpHubView(res);
          toast("✓ 已导入外部 MCP「" + name + "」");
        } catch (err) {
          toast("导入失败：" + (err?.message || err));
        }
      });
    });
    listEl.querySelectorAll("button[data-hub-ignore-one]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const name = String(btn.dataset.hubIgnoreOne || "");
        if (!name) return;
        try {
          const res = await api("/api/cooperation/mcp-hub/ignore", {
            method: "POST",
            body: JSON.stringify({ name }),
          });
          renderExternalMcpHubView(res);
          toast("已忽略「" + name + "」");
        } catch (err) {
          toast("忽略失败：" + (err?.message || err));
        }
      });
    });
    listEl.querySelector("#btnMcpHubResetIgnored")?.addEventListener("click", async () => {
      try {
        const res = await api("/api/cooperation/mcp-hub/ignore", {
          method: "POST",
          body: JSON.stringify({ reset: true }),
        });
        renderExternalMcpHubView(res);
        toast("✓ 已恢复被忽略的本机 MCP");
      } catch (err) {
        toast("恢复失败：" + (err?.message || err));
      }
    });
  }

  async function refreshExternalMcpHub() {
    try {
      const res = await api("/api/cooperation/mcp-hub");
      renderExternalMcpHubView(res);
    } catch {}
  }

  // ===== 协同与扩展 · macOS 分段控制器 + 整体折叠 =====
  const MCP_COLLAB_TAB_KEY = "gc_mcp_collab_tab_v1";
  const MCP_COLLAB_FOLD_KEY = "gc_mcp_collab_collapsed_v1";
  let mcpCollabActiveTab = "agents";
  function setMcpCollabCollapsed(collapsed, { persist = true } = {}) {
    const card = document.getElementById("mcpCollabCard");
    const foldBtn = document.getElementById("btnMcpCollabFold");
    const isCollapsed = Boolean(collapsed);
    if (card) card.classList.toggle("is-collapsed", isCollapsed);
    if (foldBtn) foldBtn.setAttribute("aria-expanded", isCollapsed ? "false" : "true");
    if (persist) {
      try { localStorage.setItem(MCP_COLLAB_FOLD_KEY, isCollapsed ? "1" : "0"); } catch {}
    }
  }
  function selectMcpCollabTab(tab, opts = {}) {
    const allowed = new Set(["agents", "research", "hub"]);
    const next = allowed.has(tab) ? tab : "agents";
    mcpCollabActiveTab = next;
    const ctrl = document.getElementById("mcpCollabSegControl");
    if (ctrl) {
      ctrl.querySelectorAll("[data-collab-tab]").forEach((btn) => {
        const active = btn.dataset.collabTab === next;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-selected", active ? "true" : "false");
      });
    }
    document.querySelectorAll("[data-collab-pane]").forEach((pane) => {
      const active = pane.dataset.collabPane === next;
      pane.classList.toggle("is-active", active);
      pane.hidden = !active;
    });
    if (opts.persist !== false) {
      try { localStorage.setItem(MCP_COLLAB_TAB_KEY, next); } catch {}
    }
    if (opts.refresh !== false) {
      if (next === "agents" && !localAgentsLastData) refreshLocalAgents(false, false);
      if (next === "research") refreshResearchJobs(false);
      if (next === "hub") refreshExternalMcpHub();
    }
  }
  (function initMcpCollabSegmentedControl() {
    const ctrl = document.getElementById("mcpCollabSegControl");
    const head = document.getElementById("mcpCollabHead");
    const foldBtn = document.getElementById("btnMcpCollabFold");
    const card = document.getElementById("mcpCollabCard");
    if (!ctrl) return;
    ctrl.querySelectorAll("[data-collab-tab]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (card?.classList.contains("is-collapsed")) {
          setMcpCollabCollapsed(false, { persist: true });
        }
        selectMcpCollabTab(btn.dataset.collabTab || "agents", { persist: true, refresh: true });
      });
    });
    const toggleCollapse = () => {
      const curCollapsed = Boolean(card?.classList.contains("is-collapsed"));
      setMcpCollabCollapsed(!curCollapsed, { persist: true });
    };
    foldBtn?.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleCollapse();
    });
    head?.addEventListener("click", (e) => {
      if (e.target?.closest?.("#mcpCollabSegControl, button")) return;
      toggleCollapse();
    });
    let saved = "agents";
    let savedCollapsed = false;
    try {
      const v = localStorage.getItem(MCP_COLLAB_TAB_KEY);
      if (v === "agents" || v === "research" || v === "hub") saved = v;
      savedCollapsed = localStorage.getItem(MCP_COLLAB_FOLD_KEY) === "1";
    } catch {}
    selectMcpCollabTab(saved, { persist: false, refresh: false });
    setMcpCollabCollapsed(savedCollapsed, { persist: false });
  })();

  // ===== 轻量登录 / 配置引导 Popover =====
  const AGENT_LOGIN_CMD_MAP = {
    opencode: "opencode auth login",
    claude: "claude login",
    codex: "codex login",
    grok: "grok login",
    "cursor-agent": "cursor-agent login",
    "command-code": "command-code login",
    "trae-cli": "traecli login",
    kimi: "kimi login",
    amp: "amp login",
    droid: "droid login",
    qoder: "qoder login",
    agy: "agy login",
  };
  let agentLoginPopoverAnchor = null;
  function closeAgentLoginPopover() {
    const pop = document.getElementById("agentLoginPopover");
    if (pop) pop.hidden = true;
    agentLoginPopoverAnchor = null;
  }
  function positionAgentLoginPopover(pop, anchorEl) {
    if (!pop || !anchorEl) return;
    const rect = anchorEl.getBoundingClientRect();
    const popW = Math.min(340, window.innerWidth - 24);
    pop.style.width = popW + "px";
    let left = rect.right - popW;
    if (left < 12) left = Math.min(rect.left, window.innerWidth - popW - 12);
    if (left < 12) left = 12;
    let top = rect.bottom + 8;
    const estH = pop.offsetHeight || 190;
    if (top + estH > window.innerHeight - 12) {
      top = Math.max(12, rect.top - estH - 8);
    }
    pop.style.left = Math.round(left) + "px";
    pop.style.top = Math.round(top) + "px";
  }
  function openAgentLoginPopover(agent, anchorEl) {
    const pop = document.getElementById("agentLoginPopover");
    if (!pop || !agent) return;
    if (!pop.hidden && agentLoginPopoverAnchor === anchorEl) {
      closeAgentLoginPopover();
      return;
    }
    agentLoginPopoverAnchor = anchorEl;
    const id = String(agent.id || "").toLowerCase();
    const isGeminiCli = id === "gemini";
    const isDesktop = agent.channel === "cdp";
    const loginCmd = isGeminiCli
      ? 'export GEMINI_API_KEY="your-api-key"'
      : (AGENT_LOGIN_CMD_MAP[id] || (id ? (id + " login") : ""));
    const title = isGeminiCli
      ? "Gemini CLI 账号说明"
      : ((agent.auth_status?.status === "expired" ? "重新登录 " : "登录 ") + (agent.label || agent.id));
    const desc = isGeminiCli
      ? "Gemini CLI 已停用个人 Google 账号直接登录，仅支持配置 GEMINI_API_KEY 或企业 / Vertex AI 账号；个人使用建议改用 Antigravity CLI。"
      : (isDesktop
          ? ("请先打开 " + (agent.label || "桌面应用") + " 完成账号登录，登录完成后点击下方「重新检测」即可开启派单。")
          : "在终端完成登录授权后，回到这里点击「重新检测」即可启用派单开关。");

    pop.innerHTML =
      '<div class="agent-login-pop-head">' +
        '<strong>' + esc(title) + '</strong>' +
        '<button type="button" class="agent-login-pop-x" data-pop-close="1" aria-label="关闭">✕</button>' +
      '</div>' +
      '<div class="agent-login-pop-desc">' + esc(desc) + '</div>' +
      (!isDesktop && loginCmd
        ? '<div class="agent-login-pop-cmd"><code>' + esc(loginCmd) + '</code></div>'
        : '') +
      '<div class="agent-login-pop-actions">' +
        (!isGeminiCli
          ? '<button type="button" class="btn xs primary" data-pop-open-login="1">' + (isDesktop ? "打开应用" : "在终端打开") + '</button>'
          : '') +
        (!isDesktop && loginCmd
          ? '<button type="button" class="btn xs" data-pop-copy-cmd="1">复制命令</button>'
          : '') +
        '<button type="button" class="btn xs ghost" data-pop-recheck="1" style="margin-left:auto;">重新检测</button>' +
      '</div>';

    pop.hidden = false;
    positionAgentLoginPopover(pop, anchorEl);

    pop.querySelector("[data-pop-close]")?.addEventListener("click", closeAgentLoginPopover);
    pop.querySelector("[data-pop-copy-cmd]")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(loginCmd);
        toast("✓ 已复制命令：" + loginCmd);
      } catch {
        toast("复制失败，请手动选中命令复制");
      }
    });
    pop.querySelector("[data-pop-open-login]")?.addEventListener("click", async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      try {
        const res = await api("/api/cooperation/agents/open-login", {
          method: "POST",
          body: JSON.stringify({ id: agent.id, channel: agent.channel, bundle: agent.bundle || "" }),
        });
        if (res?.ok) {
          toast(res.mode === "app" ? ("✓ 已打开 " + (agent.label || "应用")) : ("✓ 已在终端执行：" + (res.command || loginCmd)));
        } else {
          toast(res?.error || "无法自动打开，请复制命令后手动执行");
        }
      } catch (err) {
        toast("唤起失败：" + (err?.message || err));
      } finally {
        btn.disabled = false;
      }
    });
    pop.querySelector("[data-pop-recheck]")?.addEventListener("click", () => {
      closeAgentLoginPopover();
      refreshLocalAgents(true, true);
    });
  }
  document.addEventListener("click", (e) => {
    const pop = document.getElementById("agentLoginPopover");
    if (!pop || pop.hidden) return;
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    if (pop.contains(t)) return;
    if (t.closest("[data-agent-login-guide]")) return;
    closeAgentLoginPopover();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAgentLoginPopover();
  });
  // ===== 多智能体协同 · 本机派单面板（Magpie 极简风格：隐藏原始路径 + 扫描动效 + 状态反馈 + 手动一键探活）=====
  let localAgentsExpanded = false;
  let localAgentsCustomOpen = false;
  let localAgentsCustomAdvOpen = false;
  let localAgentsScanning = false;
  let localAgentsProbing = false;
  let localAgentsLastData = null;
  let localAgentsProbeResults = {};
  function agentBrandIconHtml(a) {
    const id = String(a?.id || "").toLowerCase();
    let file = "";
    if (id.includes("antigravity") || id === "agy") file = "antigravity-color.svg";
    else if (id === "gemini" || id.includes("gemini-cli")) file = "geminicli-color.svg";
    else if (id.includes("gemini")) file = "gemini-color.svg";
    else if (id.includes("claude")) file = "claude-color.svg";
    else if (id.includes("chatgpt")) file = "openai.svg";
    else if (id.includes("codex") || id.includes("openai")) file = "codex-color.svg";
    else if (id.includes("opencode")) file = "opencode.svg";
    else if (id.includes("command-code") || id.includes("commandcode")) file = "command-code.svg";
    else if (id.includes("copilot")) file = "copilot.svg";
    else if (id.includes("grok") || id.includes("xai")) file = "xai.svg";
    else if (id.includes("cursor")) file = "cursor.svg";
    else if (id.includes("deepseek") || id === "dsh") file = "deepseek-color.svg";
    else if (id.includes("muse")) file = "muse.png";
    else if (id.includes("cline")) file = "cline.svg";
    else if (id.includes("windsurf")) file = "windsurf.svg";
    else if (id.includes("trae")) file = "trae.svg";
    else if (id.includes("kiro")) file = "kiro-color.svg";
    else if (id.includes("workbuddy")) file = "workbuddy-color.svg";
    else if (id.includes("zcode")) file = "zcode.svg";
    else if (id.includes("qoder")) file = "qoder-color.svg";
    else if (id.includes("bailian") || id.includes("qwen")) file = "bailian-color.svg";
    else if (id.includes("doubao")) file = "doubao-color.svg";
    else if (id.includes("amp")) file = "amp-color.svg";
    else if (id.includes("factory") || id.includes("droid")) file = "factory-droid.svg";
    else if (id.includes("vercel")) file = "vercel.svg";
    else if (id.includes("aihubmix")) file = "aihubmix-color.svg";
    else if (id.includes("302")) file = "ai302-color.svg";
    else if (id.includes("modelscope")) file = "modelscope-color.svg";
    else if (id.includes("kimi")) file = "kimi.svg";
    if (file) {
      return '<span class="prov-brand-svg"><img src="/cooperation/hud/assets/icons/' + esc(file) + '" alt="" loading="lazy" /></span>';
    }
    const raw = String(a?.label || a?.id || "•").trim();
    const ch = (raw.replace(/^[^A-Za-z0-9\u4e00-\u9fff]+/, "").slice(0, 1) || raw.slice(0, 1) || "•").toUpperCase();
    let h = 0;
    const seed = String(a?.id || a?.label || "");
    for (let i = 0; i < seed.length; i++) h = ((h * 31) + seed.charCodeAt(i)) >>> 0;
    return '<span class="prov-brand-svg is-fallback" data-tone="' + (h % 6) + '" aria-hidden="true">' + esc(ch) + '</span>';
  }
  function resolveAgentSharedQuotaGroup(a) {
    const id = String(a?.id || "").toLowerCase();
    if (id === "agy" || id === "antigravity-desktop") return "builtin_antigravity";
    if (id === "gemini-app" || id === "gemini-desktop") return "builtin_gemini_app";
    if (id === "codex" || id === "codex-desktop" || id === "chatgpt-desktop") return "shared:openai";
    if (id === "claude" || id === "claude-desktop") return "shared:anthropic";
    if (id === "opencode" || id === "opencode-desktop") return "shared:opencode";
    if (id === "kimi" || id === "kimi-desktop") return "shared:kimi";
    const pid = String(a?.provider_id || a?.providerId || "").toLowerCase();
    return pid ? ("prov:" + pid) : "";
  }
  function formatAgentQuotaPct(val) {
    const n = Math.max(0, Math.min(100, Number(val) || 0));
    const rounded1 = Math.round(n * 10) / 10;
    return (Number.isInteger(rounded1) ? String(rounded1) : rounded1.toFixed(1)) + "%";
  }
  function buildFallbackQuotaFromAgent(a) {
    const rawWins = Array.isArray(a?.quota?.windows) ? a.quota.windows : [];
    const displayWins = rawWins.filter((w) => {
      if (!w) return false;
      const k = String(w.kind || "").toLowerCase();
      const lbl = String(w.label || "");
      if (k === "window_5h" || k === "5h" || /5\s*(h|小时)|5h\s*滚动/i.test(lbl)) return false;
      return true;
    });
    const balanceWin = displayWins.find((w) => w.kind === "balance" && w.remaining != null);
    if (balanceWin) {
      const sym = balanceWin.unit === "cny" ? "¥" : (balanceWin.unit === "usd" ? "$" : "");
      const suf = sym ? "" : (" " + String(balanceWin.unit || "").toUpperCase());
      const num = Number(balanceWin.remaining);
      return {
        text: "余额 " + sym + balanceWin.remaining + suf,
        tone: Number.isFinite(num) && num <= 5 ? "warn" : "ok",
        detail: "账户余额 " + sym + balanceWin.remaining + suf,
      };
    }
    const creditsWin = displayWins.find((w) => w.kind === "credits_pool" && w.remaining != null);
    if (creditsWin) {
      const rem = Number(creditsWin.remaining);
      const tot = Number(creditsWin.total);
      if (Number.isFinite(tot) && tot > 0) {
        const pct = Math.max(0, Math.min(100, (rem / tot) * 100));
        return {
          text: "积分 剩 " + formatAgentQuotaPct(pct),
          tone: pct <= 10 ? "danger" : (pct <= 30 ? "warn" : "ok"),
          detail: (creditsWin.label || "积分") + " 剩余 " + rem + " / " + tot,
        };
      }
      return {
        text: "积分剩 " + rem.toLocaleString(),
        tone: rem <= 0 ? "danger" : "ok",
        detail: (creditsWin.label || "积分") + " 剩余 " + rem.toLocaleString(),
      };
    }
    const pctItems = [];
    for (const w of displayWins) {
      if (w.usedPercent == null || !Number.isFinite(Number(w.usedPercent))) continue;
      const rem = Math.max(0, Math.min(100, 100 - Number(w.usedPercent)));
      const rawLbl = String(w.label || "");
      let poolLabel = "";
      if (/agy.*claude|claude.*oss/i.test(rawLbl)) poolLabel = "Claude 7d";
      else if (/antigravity/i.test(rawLbl)) poolLabel = "Gemini 7d";
      else {
        poolLabel = rawLbl
          .replace(/滚动额度/g, "")
          .replace(/1周/g, "7d")
          .replace(/每周/g, "周")
          .replace(/\s*·\s*/g, " ")
          .trim();
      }
      pctItems.push({ label: poolLabel, rem });
    }
    if (pctItems.length) {
      pctItems.sort((x, y) => x.rem - y.rem);
      const tight = pctItems[0];
      const detail = pctItems.map((x) => (x.label || "周限额") + " 剩 " + formatAgentQuotaPct(x.rem)).join(" · ");
      if (!tight.label && pctItems.length > 1) {
        return { text: "额度见额度页", tone: "neutral", detail };
      }
      const lbl = tight.label || "周限额";
      return {
        text: lbl + " 剩 " + formatAgentQuotaPct(tight.rem),
        tone: tight.rem <= 10 ? "danger" : (tight.rem <= 30 ? "warn" : "ok"),
        detail: pctItems.length > 1 ? (detail + "（多池取最紧缺）") : detail,
      };
    }
    return null;
  }

  function localAgentRow(a, quotaCtx = null) {
    const channelLabel = { cli: "命令行", cdp: "桌面直达", queue: "合作队列", none: "仅检测" }[a.channel] || a.channel;
    const dispatchable = a.dispatchable !== undefined ? Boolean(a.dispatchable) : (a.channel === "cli" || a.channel === "cdp");
    const isOn = dispatchable && Boolean(a.enabled);
    const subParts = [channelLabel];
    if (a.model) subParts.push((a.model_provider ? a.model_provider + "/" : "") + a.model);
    if (a.quota?.plan) subParts.push(a.quota.plan);

    const liveSum = window.__GC_PROVIDERS_STATE__?.getQuotaSummaryForProvider?.(a.provider_id || a.providerId || "", a.id) || null;
    const quotaSum = liveSum || buildFallbackQuotaFromAgent(a);
    const sharedGroupKey = quotaSum?.sharedGroup || resolveAgentSharedQuotaGroup(a);
    const peerPrimary = sharedGroupKey && quotaCtx?.primaryByGroup?.get(sharedGroupKey) || null;
    const isSharedDuplicate = Boolean(peerPrimary && peerPrimary.id !== a.id);

    if ((a.channel === "none" || a.channel === "queue") && a.channel_note) subParts.push(a.channel_note);
    const tooltipPath = [a.binary || a.bundle || "", a.source === "nvm_fallback" ? "非当前 nvm 环境（已自动注入 PATH）" : "", quotaSum?.detail || ""].filter(Boolean).join(" · ");
    const probe = localAgentsProbeResults[a.id] || null;
    const probeSec = probe && typeof probe.elapsed_ms === "number" ? (" " + (probe.elapsed_ms / 1000).toFixed(1) + "s") : "";
    let probeErrHtml = "";
    if (probe && !probe.ok) {
      const reasonText = String(probe.reason || probe.error || probe.output || "未知错误").trim();
      const rawDetail = String(probe.error || probe.output || "").trim();
      probeErrHtml = '<div class="agent-probe-err" title="' + esc(rawDetail || reasonText) + '">' +
        '<strong>失败原因：</strong>' + esc(reasonText) +
      '</div>';
    }
    const statusHtml = !dispatchable
      ? (a.channel === "queue"
          ? '<button type="button" class="btn xs ghost" data-agent-open-queue="1" style="padding:1px 7px;font-size:11.5px;">走队列 ↗</button>'
          : '<span class="agent-status-txt">不支持</span>')
      : (probe
          ? (probe.ok
              ? '<span class="agent-status-txt is-ok" title="' + esc("探活响应：" + (probe.output || "OK")) + '"><span class="ink-dot ok"></span>OK' + esc(probeSec) + '</span>'
              : '<span class="agent-status-txt is-bad" title="' + esc("探活失败：" + (probe.reason || probe.error || probe.output || "未知错误")) + '"><span class="ink-dot danger"></span>失败' + esc(probeSec) + '</span>')
          : (!isOn
              ? '<span class="agent-status-txt"><span class="ink-dot"></span>已关闭</span>'
              : '<span class="agent-status-txt"><span class="ink-dot ok"></span>可派活</span>'));
    const authSt = a.auth_status || null;
    const isAuthUnknown = Boolean(authSt && authSt.status === "unknown");
    const needsLogin = Boolean(
      authSt &&
      (authSt.status === "missing" ||
        authSt.status === "not_logged_in" ||
        authSt.status === "unauthenticated" ||
        authSt.status === "expired" ||
        /未登录|已过期|未授权/i.test(String(authSt.badge || ""))),
    );
    const busyLocked = Boolean(localAgentsScanning || localAgentsProbing);
    const probeOneBtn = (dispatchable && a.channel === "cli" && (isAuthUnknown || authSt?.canProbe))
      ? '<button type="button" class="btn xs ghost" data-agent-probe-one="' + esc(a.id) + '" title="运行一次只回复 OK 的轻量探活，验证是否已登录并连通" style="padding:1px 6px;font-size:11px;"' + (busyLocked ? ' disabled' : '') + '>探活</button>'
      : '';
    const rightCtrl = !dispatchable
      ? '<div class="agent-row-right">' + statusHtml + '</div>'
      : (needsLogin && !isOn
          ? '<div class="agent-row-right">' +
              (a.source === "custom" ? '<button type="button" class="btn xs ghost" data-agent-remove="' + esc(a.id) + '" title="移除自定义 CLI" style="padding:1px 5px;"' + (busyLocked ? ' disabled' : '') + '>×</button>' : '') +
              '<button type="button" class="btn xs agent-login-cta" data-agent-login-guide="' + esc(a.id) + '"' + (busyLocked ? ' disabled' : '') + '>' +
                (authSt?.status === "expired" ? "重新登录" : "去登录") +
              '</button>' +
            '</div>'
          : '<div class="agent-row-right">' +
              probeOneBtn +
              statusHtml +
              (a.source === "custom" ? '<button type="button" class="btn xs ghost" data-agent-remove="' + esc(a.id) + '" title="移除自定义 CLI" style="padding:1px 5px;"' + (busyLocked ? ' disabled' : '') + '>×</button>' : '') +
              '<label class="agent-switch' + (busyLocked ? ' is-locked' : '') + '" title="' + (busyLocked ? '检测 / 探活进行中，暂不可切换开关' : '开启后允许向该 AI 派单') + '">' +
                '<input type="checkbox" data-agent-toggle="' + esc(a.id) + '"' + (a.enabled ? " checked" : "") + (busyLocked ? " disabled" : "") + ' />' +
                '<span class="agent-switch-track"></span>' +
              '</label>' +
            '</div>');
    const authBadgeHtml = (authSt && authSt.badge && a.id !== "gemini")
      ? (() => {
          const cls = authSt.status === "ok"
            ? "is-ok"
            : (authSt.status === "expired" ? "is-danger" : (authSt.status === "proxy" || authSt.status === "changed" || authSt.status === "unknown" ? "is-warn" : ""));
          if (needsLogin) {
            return '<button type="button" class="agent-meta-pill is-clickable ' + cls + '" data-agent-login-guide="' + esc(a.id) + '" title="' + esc((authSt.note || authSt.badge) + "（点击查看登录指引）") + '">' + esc(authSt.badge) + '</button>';
          }
          if (isAuthUnknown && dispatchable && a.channel === "cli") {
            return '<button type="button" class="agent-meta-pill is-clickable ' + cls + '" data-agent-probe-one="' + esc(a.id) + '" title="' + esc((authSt.note || authSt.badge) + "（点击探活验证）") + '">' + esc(authSt.badge) + '</button>';
          }
          return '<span class="agent-meta-pill ' + cls + '" title="' + esc(authSt.note || authSt.badge) + '">' + esc(authSt.badge) + '</span>';
        })()
      : "";
    let quotaPillHtml = "";
    if (isSharedDuplicate) {
      const peerShort = peerPrimary.channel === "cdp" ? "桌面版" : (peerPrimary.channel === "cli" ? "CLI" : peerPrimary.label);
      const sharedText = "与" + peerShort + "共享额度";
      const sharedTitle = "与 " + peerPrimary.label + " 共用同一账号额度" + (quotaSum?.detail ? ("：" + quotaSum.detail) : "");
      quotaPillHtml = '<span class="agent-meta-pill is-quota-shared" title="' + esc(sharedTitle) + '">' + esc(sharedText) + '</span>';
    } else if (quotaSum) {
      const quotaPillTitle = quotaSum.detail || "与额度页同一数据源";
      const toneCls = quotaSum.tone === "neutral" ? "is-quota-shared" : ("is-quota-" + esc(quotaSum.tone || "ok"));
      quotaPillHtml = '<span class="agent-meta-pill ' + toneCls + '" title="' + esc(quotaPillTitle) + '">' + esc(quotaSum.text) + '</span>';
    }
    return (
      '<div class="agent-list-row' + (!dispatchable ? ' is-dim' : '') + (probeErrHtml ? ' has-probe-err' : '') + '"' + (tooltipPath ? (' title="' + esc(tooltipPath) + '"') : '') + '>' +
        '<div class="agent-row-top">' +
          agentBrandIconHtml(a) +
          '<div class="agent-row-main">' +
            '<div class="agent-row-title">' +
              '<span>' + esc(a.label) + '</span>' +
              (a.id === "gemini" ? '<button type="button" class="agent-meta-pill is-warn is-clickable" data-agent-login-guide="gemini" title="点击查看 Gemini CLI 账号与 API Key 说明">个人号不可用</button>' : '') +
              authBadgeHtml +
              quotaPillHtml +
              (a.source === "custom" ? '<span class="tag-quiet">自定义</span>' : '') +
            '</div>' +
            '<div class="agent-row-sub">' + esc(subParts.join(" · ")) + '</div>' +
          '</div>' +
          rightCtrl +
        '</div>' +
        probeErrHtml +
      '</div>'
    );
  }
  function syncLocalAgentsBusyLock() {
    const busy = Boolean(localAgentsScanning || localAgentsProbing);
    const root = document.getElementById("localAgentsRoot");
    if (!root) return;
    root.classList.toggle("is-busy", busy);
    root.querySelectorAll("input[data-agent-toggle]").forEach((el) => {
      el.disabled = busy;
      const lbl = el.closest(".agent-switch");
      if (lbl) {
        lbl.classList.toggle("is-locked", busy);
        lbl.title = busy ? "检测 / 探活进行中，暂不可切换开关" : "开启后允许向该 AI 派单";
      }
    });
    root.querySelectorAll("button[data-agent-remove]").forEach((el) => {
      el.disabled = busy;
    });
  }
  function renderLocalAgentsView(data) {
    const root = document.getElementById("localAgentsRoot");
    const metaEl = document.getElementById("localAgentsSummaryMeta");
    if (!root || !data) return;
    localAgentsLastData = data;
    const agents = Array.isArray(data.agents) ? data.agents : [];
    const quotaOnlyClis = Array.isArray(data.quota_only_clis) ? data.quota_only_clis : [];
    const groups = data.display?.groups || null;
    const isDisp = (a) => (a.dispatchable !== undefined ? Boolean(a.dispatchable) : (a.channel === "cli" || a.channel === "cdp"));
    const dispList = groups ? (groups.dispatchable || []) : agents.filter((a) => isDisp(a));
    const unregisteredList = groups ? (groups.unregistered || []) : agents.filter((a) => a.channel === "unregistered" || a.registration_status === "unregistered");
    const installCliList = groups ? (groups.install_cli || []) : agents.filter((a) => !isDisp(a) && a.channel !== "unregistered");
    const modelApiList = []; // 派单清单只看智能体/CLI
    const installedCount = agents.length;
    const enabledDispList = dispList.filter((a) => Boolean(a.enabled));
    const disabledDispList = dispList.filter((a) => !a.enabled);
    const enabledCount = enabledDispList.length;
    const foldedCount = disabledDispList.length + installCliList.length + modelApiList.length;
    if (metaEl) {
      metaEl.textContent = "已启 " + enabledCount + "/" + dispList.length;
      metaEl.title = "已开启可派单 " + enabledCount + " 个，共 " + dispList.length + " 个支持派单的本机 AI" +
        (unregisteredList.length ? (" · 已发现未登记 " + unregisteredList.length + " 个") : "") +
        (quotaOnlyClis.length ? (" · 已识别额度工具 " + quotaOnlyClis.length + " 个") : "") +
        " · 另有 " + installCliList.length + " 项待补齐";
    }

    const helpBtn = document.getElementById("btnLocalAgentsHelp");
    const helpNote = document.getElementById("localAgentsHelpNote");
    if (helpBtn && helpNote && !helpBtn.dataset.bound) {
      helpBtn.dataset.bound = "1";
      helpBtn.addEventListener("click", () => {
        const nextOpen = helpNote.hidden;
        helpNote.hidden = !nextOpen;
        helpBtn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
        helpBtn.classList.toggle("is-active", nextOpen);
      });
    }

    const renderUnsupportedCard = (a, fallbackNote) => {
      const rawNote = String(a.next_step || fallbackNote || "").trim();
      const showSub = Boolean(rawNote && !/建议安装\s*CLI/.test(rawNote));
      const promptBtn = a.install_prompt
        ? '<button type="button" class="btn xs ghost" data-agent-copy-install="' + esc(a.id) + '" title="复制官方安装、登录与验证提示词">复制安装提示词</button>'
        : '<span class="agent-status-txt">仅看额度</span>';
      return '<div class="agent-list-row is-dim">' +
        '<div class="agent-row-top">' +
          agentBrandIconHtml(a) +
          '<div class="agent-row-main">' +
            '<div class="agent-row-title">' +
              '<span>' + esc(a.label || a.id) + '</span>' +
            '</div>' +
            (showSub ? '<div class="agent-row-sub">' + esc(rawNote) + '</div>' : '') +
          '</div>' +
          '<div class="agent-row-right">' +
            promptBtn +
          '</div>' +
        '</div>' +
      '</div>';
    };

    const showFolded = localAgentsExpanded || enabledCount === 0;
    let html = "";
    // Group 1: 已就绪（已开启始终显示；已关闭随折叠区展开）
    // Shared-quota deduplication: when Desktop + CLI share one account quota (e.g. Antigravity Desktop & CLI),
    // show the pool-named quota on the desktop card (or first visible card) and mark its sibling as "与桌面版共享额度".
    html += '<div class="agent-group-sec">';
    const visibleDisp = showFolded ? dispList : enabledDispList;
    const primaryByGroup = new Map();
    for (const item of visibleDisp) {
      const grp = resolveAgentSharedQuotaGroup(item);
      if (!grp) continue;
      const existing = primaryByGroup.get(grp);
      if (!existing || (existing.channel !== "cdp" && item.channel === "cdp")) {
        primaryByGroup.set(grp, item);
      }
    }
    const quotaCtx = { primaryByGroup };
    if (visibleDisp.length) {
      html += '<div class="agent-cards-grid">' + visibleDisp.map((item) => localAgentRow(item, quotaCtx)).join("") + '</div>';
    } else {
      html += '<div class="agent-list-card"><div class="mcp-flat-empty">暂未检测到已登录的命令行 AI，装好 CLI 并登录后自动出现在这里。</div></div>';
    }
    html += '</div>';

    // Always surface newly scanned unregistered AI CLIs ("已发现·未登记") — never hide them
    if (unregisteredList.length) {
      const renderUnregisteredCard = (a) => {
        const authSt = a.auth_status || null;
        const authCls = authSt?.status === "ok" ? "is-ok" : (authSt?.status === "expired" ? "is-danger" : "is-warn");
        const authPill = authSt?.badge
          ? '<span class="agent-meta-pill ' + authCls + '" title="' + esc(authSt.note || authSt.badge) + '">' + esc(authSt.badge) + '</span>'
          : '';
        const sub = ["命令行", a.config_trace ? ("配置 " + a.config_trace) : "", "登记后可派单"].filter(Boolean).join(" · ");
        return '<div class="agent-list-row" title="' + esc(a.binary || "") + '">' +
          '<div class="agent-row-top">' +
            agentBrandIconHtml(a) +
            '<div class="agent-row-main">' +
              '<div class="agent-row-title">' +
                '<span>' + esc(a.label || a.id) + '</span>' +
                '<span class="agent-meta-pill is-warn" title="通过扫描本机目录发现，尚未登记派单参数">已发现·未登记</span>' +
                authPill +
              '</div>' +
              '<div class="agent-row-sub">' + esc(sub) + '</div>' +
            '</div>' +
            '<div class="agent-row-right">' +
              '<button type="button" class="btn xs" data-agent-register="' + esc(a.id) + '" title="登记该 CLI 为可派单工具（默认使用 -p 传参）">登记可派单</button>' +
            '</div>' +
          '</div>' +
        '</div>';
      };
      html += '<div class="agent-group-sec" style="margin-top:8px;">' +
        '<div class="agent-group-head"><strong>已发现 · 未登记 · ' + unregisteredList.length + ' 项</strong><span class="card-meta">扫描发现的清单外 AI CLI，登记后可派单</span></div>' +
        '<div class="agent-cards-grid">' + unregisteredList.map(renderUnregisteredCard).join("") + '</div>' +
      '</div>';
    }

    // Surface recognized non-coding quota CLIs (e.g. Alibaba Bailian `bl`) so user sees they were recognized on the quota side
    if (quotaOnlyClis.length) {
      const renderQuotaCliCard = (q) => {
        const authSt = q.auth_status || null;
        const authCls = authSt?.status === "ok" ? "is-ok" : (authSt?.status === "expired" ? "is-danger" : (authSt?.status === "unknown" ? "is-warn" : ""));
        const authPill = authSt?.badge
          ? '<span class="agent-meta-pill ' + authCls + '" title="' + esc(authSt.note || authSt.badge) + '">' + esc(authSt.badge) + '</span>'
          : '';
        return '<div class="agent-list-row is-dim" title="' + esc(q.binary || "") + '">' +
          '<div class="agent-row-top">' +
            agentBrandIconHtml({ id: q.provider_id || q.id, label: q.label }) +
            '<div class="agent-row-main">' +
              '<div class="agent-row-title">' +
                '<span>' + esc(q.label || q.id) + '</span>' +
                '<span class="agent-meta-pill is-quota-shared">额度工具</span>' +
                authPill +
              '</div>' +
              '<div class="agent-row-sub">' + esc(q.note || "非编程 CLI，归额度页识别，不进派单名单") + '</div>' +
            '</div>' +
            '<div class="agent-row-right">' +
              '<button type="button" class="btn xs ghost" data-agent-open-quota="1" style="padding:1px 7px;font-size:11.5px;">去额度页 ↗</button>' +
            '</div>' +
          '</div>' +
        '</div>';
      };
      html += '<div class="agent-group-sec" style="margin-top:8px;">' +
        '<div class="agent-group-head"><strong>已识别非编程 CLI · ' + quotaOnlyClis.length + ' 项</strong><span class="card-meta">归额度侧识别，不进派单名单</span></div>' +
        '<div class="agent-cards-grid">' + quotaOnlyClis.map(renderQuotaCliCard).join("") + '</div>' +
      '</div>';
    }

    if (showFolded) {
      // Group 2: 待补齐（紧凑卡片：分组头统一说明需装 CLI）
      if (installCliList.length) {
        html += '<div class="agent-group-sec" style="margin-top:8px;">' +
          '<div class="agent-group-head"><strong>待补齐 · ' + installCliList.length + ' 项</strong><span class="card-meta">安装 CLI 后可派单</span></div>' +
          '<div class="agent-cards-grid">' +
          installCliList.map((a) => renderUnsupportedCard(a, a.id === "workbuddy" ? "只能看额度，暂不支持派单" : "")).join("") +
          '</div>' +
        '</div>';
      }
    }

    html += '<div class="agent-list-foot agent-list-bar-foot">' +
      (foldedCount > 0 && enabledCount > 0
        ? '<button type="button" class="btn xs ghost" id="btnLocalAgentsFold">' +
            (localAgentsExpanded
              ? ('收起已关闭 / 待补齐（' + foldedCount + ' 项）▴')
              : ('展开已关闭 / 待补齐（' + foldedCount + ' 项）▾')) +
          '</button>'
        : '<span></span>') +
      '<button type="button" class="prov-link-btn" id="btnLocalAgentsRequestTool" title="未收录的 AI 工具？前往设置反馈或提交适配工单">未收录？反馈 ↗</button>' +
    '</div>';
    root.innerHTML = html;
    root.querySelector("#btnLocalAgentsFold")?.addEventListener("click", () => {
      localAgentsExpanded = !localAgentsExpanded;
      renderLocalAgentsView(data);
    });
    root.querySelectorAll("[data-agent-login-guide]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const aid = btn.dataset.agentLoginGuide;
        const item = agents.find((x) => x.id === aid) || { id: aid, label: aid, channel: "cli" };
        openAgentLoginPopover(item, btn);
      });
    });
    root.querySelectorAll("[data-agent-copy-install]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const aid = btn.dataset.agentCopyInstall;
        const item = installCliList.find((x) => x.id === aid);
        if (!item?.install_prompt) return;
        try {
          await navigator.clipboard.writeText(item.install_prompt);
          toast("✓ 已复制 " + (item.label || aid) + " CLI 安装提示词（含安装/登录/验证命令）");
        } catch {
          toast("复制失败，请手动查看安装指引");
        }
      });
    });
    root.querySelector("#btnLocalAgentsRequestTool")?.addEventListener("click", () => {
      if (typeof window.openToolRequestTicket === "function") {
        window.openToolRequestTicket("MCP · 多智能体协同");
      } else {
        toast("请点击右上角「反馈/报告问题」提交新工具适配工单");
      }
    });
    root.querySelectorAll("[data-agent-open-queue]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qTab = document.querySelector('.tab-btn[data-tab="queue"]');
        const isQueueVisible = qTab && qTab.style.display !== "none" && !qTab.hidden && getComputedStyle(qTab).display !== "none";
        if (isQueueVisible) {
          qTab.click();
          return;
        }
        const dlg = document.getElementById("syncDialog");
        if (dlg && !dlg.open) {
          try { dlg.showModal(); } catch { dlg.setAttribute("open", "open"); }
        }
        if (typeof window.__gcSelectSettingsTab === "function") {
          window.__gcSelectSettingsTab("features");
        }
        const chk = document.getElementById("chkQueueEnabled") || document.querySelector('[data-settings-pane="features"] input[type="checkbox"]');
        if (chk) chk.scrollIntoView({ behavior: "smooth", block: "center" });
        toast("队列功能未开启，请在「功能与自动化」中打开");
      });
    });
    root.querySelectorAll("[data-agent-probe-one]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const aid = btn.dataset.agentProbeOne;
        if (aid) probeLocalAgents([aid]);
      });
    });
    root.querySelectorAll("[data-agent-register]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const aid = btn.dataset.agentRegister;
        const item = unregisteredList.find((x) => x.id === aid);
        if (!item || !item.binary) return;
        btn.disabled = true;
        btn.textContent = "登记中…";
        try {
          const res = await api("/api/cooperation/agents/custom", {
            method: "POST",
            body: JSON.stringify({
              id: item.id,
              label: item.label || item.id,
              binary: item.binary,
              args_template: ["-p", "{prompt}"],
            }),
          });
          renderLocalAgentsView(res);
          toast("✓ 已登记「" + (item.label || item.id) + "」，现已可派单（可点探活验证连通性）");
        } catch (err) {
          btn.disabled = false;
          btn.textContent = "登记可派单";
          toast("登记失败：" + (err?.message || err));
        }
      });
    });
    root.querySelectorAll("[data-agent-open-quota]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qTab = document.querySelector('.tab-btn[data-tab="quota"], .tab-btn[data-tab="providers"], .tab-btn[data-tab="home"]');
        if (qTab) qTab.click();
      });
    });
    root.querySelectorAll("button[data-agent-remove]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.agentRemove;
        try {
          const res = await api("/api/cooperation/agents/custom?id=" + encodeURIComponent(id), { method: "DELETE" });
          renderLocalAgentsView(res);
          toast("已移除自定义 CLI：" + id);
        } catch (err) {
          toast("移除失败：" + (err?.message || err));
        }
      });
    });
    root.querySelectorAll("input[data-agent-toggle]").forEach((input) => {
      input.addEventListener("change", async () => {
        if (localAgentsScanning || localAgentsProbing) {
          input.checked = !input.checked;
          return;
        }
        const agentId = input.dataset.agentToggle;
        const nextEnabled = input.checked;
        if (!nextEnabled) delete localAgentsProbeResults[agentId];
        // Optimistic 0ms update so closing immediately shows 已关闭 & hides the row
        const localItem = agents.find((a) => a.id === agentId);
        if (localItem) localItem.enabled = nextEnabled;
        renderLocalAgentsView(data);
        try {
          const res = await api("/api/cooperation/agents/toggle", {
            method: "POST",
            body: JSON.stringify({ id: agentId, enabled: nextEnabled }),
          });
          renderLocalAgentsView(res);
          toast(nextEnabled ? "✓ 已开启，可被派活" : "已关闭并折叠，不再派活给它");
        } catch (err) {
          if (localItem) localItem.enabled = !nextEnabled;
          renderLocalAgentsView(data);
          toast("开关切换失败：" + (err?.message || err));
        }
      });
    });
  }
  async function refreshLocalAgents(force, interactive = false) {
    if (localAgentsScanning || localAgentsProbing) return;
    localAgentsScanning = true;
    const btn = document.getElementById("btnLocalAgentsRefresh");
    const probeBtn = document.getElementById("btnLocalAgentsProbe");
    const root = document.getElementById("localAgentsRoot");
    const statusEl = document.getElementById("localAgentsScanStatus");
    const startedAt = Date.now();
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="mcp-spin-icon" aria-hidden="true"></span>检测中…';
    }
    if (probeBtn) probeBtn.disabled = true;
    if (root) root.classList.add("is-scanning");
    syncLocalAgentsBusyLock();
    if (statusEl) statusEl.innerHTML = '<span class="mcp-spin-icon" aria-hidden="true"></span>正在扫描本机 AI…';
    try {
      const res = await api("/api/cooperation/agents" + (force ? "?refresh=1" : ""));
      // Keep brief visual feedback (~260ms min) on manual clicks so user clearly sees scan start -> finish
      if (interactive) {
        const elapsed = Date.now() - startedAt;
        if (elapsed < 260) await new Promise((r) => setTimeout(r, 260 - elapsed));
      }
      renderLocalAgentsView(res);
      try { localStorage.setItem("gc_local_agents_cache_v1", JSON.stringify(res)); } catch {}
      const agents = Array.isArray(res?.agents) ? res.agents : [];
      const enabledCount = agents.filter((a) => (a.dispatchable ?? (a.channel === "cli" || a.channel === "cdp")) && a.enabled).length;
      const nowStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      if (statusEl) {
        statusEl.innerHTML = '<span class="ink-dot ok"></span>已装 ' + agents.length + ' · ' + esc(nowStr);
      }
      if (interactive) {
        toast("✓ 检测完成：本机已装 " + agents.length + " 个 AI（可派活 " + enabledCount + " 个）");
      }
    } catch (err) {
      if (root) root.innerHTML = '<div class="card-meta">检测失败：' + esc(err?.message || err) + '</div>';
      if (statusEl) statusEl.innerHTML = '<span class="ink-dot danger" style="margin-right:4px;"></span>检测失败';
      if (interactive) toast("检测失败：" + (err?.message || err));
    } finally {
      localAgentsScanning = false;
      if (root) root.classList.remove("is-scanning");
      if (btn) {
        btn.disabled = false;
        btn.textContent = "↻ 重新检测";
      }
      if (probeBtn) probeBtn.disabled = false;
      syncLocalAgentsBusyLock();
    }
  }
  async function probeLocalAgents(targetIds = null) {
    if (localAgentsProbing || localAgentsScanning) return;
    localAgentsProbing = true;
    const isSingle = Array.isArray(targetIds) && targetIds.length === 1;
    const btn = document.getElementById("btnLocalAgentsProbe");
    const refreshBtn = document.getElementById("btnLocalAgentsRefresh");
    const statusEl = document.getElementById("localAgentsScanStatus");
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="mcp-spin-icon" aria-hidden="true"></span>探活中…';
    }
    if (refreshBtn) refreshBtn.disabled = true;
    syncLocalAgentsBusyLock();
    if (statusEl) statusEl.innerHTML = '<span class="mcp-spin-icon" aria-hidden="true"></span>' + (isSingle ? ('正在探活 ' + esc(targetIds[0]) + '…') : '正在向已开启的 CLI 发送「只回复 OK」探活…');
    try {
      const payload = Array.isArray(targetIds) && targetIds.length ? { ids: targetIds } : {};
      const res = await api("/api/cooperation/agents/probe", { method: "POST", body: JSON.stringify(payload) });
      const results = Array.isArray(res?.results) ? res.results : [];
      const nextMap = isSingle ? { ...localAgentsProbeResults } : {};
      for (const r of results) {
        if (r && r.id) nextMap[r.id] = r;
      }
      localAgentsProbeResults = nextMap;
      if (localAgentsLastData) {
        // Auto-expand folded section when probe covered folded CLI agents so user sees all badges
        const folded = localAgentsLastData.display?.folded || [];
        if (folded.some((id) => Boolean(nextMap[id]))) localAgentsExpanded = true;
        renderLocalAgentsView(localAgentsLastData);
      }
      const nowStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      if (!results.length) {
        if (statusEl) statusEl.innerHTML = '<span class="ink-dot" style="margin-right:4px;"></span>无可探活的已开启 CLI';
        toast("当前没有已开启的命令行 AI，请先打开至少一个开关");
      } else {
        const passed = Number(res.passed || 0);
        const total = results.length;
        if (statusEl) {
          statusEl.innerHTML = '<span class="ink-dot ' + (passed === total ? 'ok' : 'warn') + '" style="margin-right:4px;"></span>探活完成 · ' + passed + '/' + total + ' 连通（' + esc(nowStr) + '）';
        }
        toast(passed === total
          ? ("✓ 全部 " + total + " 个已开启 CLI 探活通过")
          : ("探活完成：" + passed + "/" + total + " 连通，失败项可悬停查看原因"));
      }
    } catch (err) {
      if (statusEl) statusEl.innerHTML = '<span class="ink-dot danger" style="margin-right:4px;"></span>探活失败';
      toast("探活失败：" + (err?.message || err));
    } finally {
      localAgentsProbing = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = "一键探活";
      }
      if (refreshBtn) refreshBtn.disabled = false;
      syncLocalAgentsBusyLock();
    }
  }
  // Instant 0ms first-paint from localStorage cache, then background live refresh
  (function initLocalAgentsImmediate() {
    try {
      const raw = localStorage.getItem("gc_local_agents_cache_v1");
      if (raw) {
        const cached = JSON.parse(raw);
        if (cached && Array.isArray(cached.agents)) {
          renderLocalAgentsView(cached);
        }
      }
    } catch {}
    refreshLocalAgents(false, false);
    refreshResearchJobs(false);
    refreshExternalMcpHub();
    document.querySelector('.tab-btn[data-tab="mcp"]')?.addEventListener("click", () => {
      if (!localAgentsLastData) refreshLocalAgents(false, false);
      else renderLocalAgentsView(localAgentsLastData);
      refreshResearchJobs(false);
      refreshExternalMcpHub();
    });
    setInterval(() => {
      if (!document.hidden && document.getElementById("view-mcp")?.classList.contains("active")) {
        refreshResearchJobs(false);
      }
    }, 8000);
  })();

  document.getElementById("btnLocalAgentsRefresh")?.addEventListener("click", () => refreshLocalAgents(true, true));
  document.getElementById("btnLocalAgentsProbe")?.addEventListener("click", () => probeLocalAgents());

  document.getElementById("btnMcpHubRefresh")?.addEventListener("click", refreshExternalMcpHub);
  document.getElementById("btnMcpHubScanImport")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/cooperation/mcp-hub/scan-import", { method: "POST", body: "{}" });
      renderExternalMcpHubView(res);
      const count = Array.isArray(res?.imported) ? res.imported.length : 0;
      toast(count > 0 ? ("✓ 已自动导入 " + count + " 个本机 IDE/Codex MCP：" + res.imported.join("、")) : "本机发现的 MCP 均已在配置中或未发现新配置");
    } catch (err) {
      toast("扫描导入失败：" + (err?.message || err));
    }
  });
  function syncMcpHubModalFields() {
    const isStdio = mcpHubSelectedTransport === "stdio";
    const httpBox = document.getElementById("mcpHubHttpFields");
    const stdioBox = document.getElementById("mcpHubStdioFields");
    if (httpBox) httpBox.style.display = isStdio ? "none" : "flex";
    if (stdioBox) stdioBox.style.display = isStdio ? "flex" : "none";
    document.querySelectorAll("#mcpHubAddDialog button[data-hub-transport]").forEach((b) => {
      b.classList.toggle("active", b.dataset.hubTransport === mcpHubSelectedTransport);
    });
  }
  document.getElementById("btnOpenMcpHubAddModal")?.addEventListener("click", () => {
    mcpHubSelectedTransport = "streamable_http";
    syncMcpHubModalFields();
    const dlg = document.getElementById("mcpHubAddDialog");
    try { dlg?.showModal(); } catch { dlg?.setAttribute("open", "open"); }
    document.getElementById("inpMcpHubUrl")?.focus();
  });
  document.getElementById("btnCloseMcpHubAdd")?.addEventListener("click", () => document.getElementById("mcpHubAddDialog")?.close());
  document.getElementById("btnCancelMcpHubAdd")?.addEventListener("click", () => document.getElementById("mcpHubAddDialog")?.close());
  document.getElementById("btnCloseWebExtGuide")?.addEventListener("click", () => document.getElementById("webExtGuideDialog")?.close());
  document.getElementById("btnDoneWebExtGuide")?.addEventListener("click", () => document.getElementById("webExtGuideDialog")?.close());
  document.getElementById("btnCloseRjGuide")?.addEventListener("click", closeResearchTriggerGuide);
  document.getElementById("btnRjGuideDone")?.addEventListener("click", closeResearchTriggerGuide);
  document.getElementById("btnRjGuideChannel")?.addEventListener("click", () => {
    closeResearchTriggerGuide();
    openForwardChannelSettings();
  });
  const rjGuideDialog = document.getElementById("researchTriggerGuideDialog");
  // The guide body is re-rendered on every step change, so its buttons are handled by delegation.
  rjGuideDialog?.addEventListener("click", (ev) => {
    const target = ev.target instanceof Element ? ev.target : null;
    const head = target?.closest("[data-rj-guide-step-head]");
    if (head) {
      researchGuideStep = Number(head.dataset.rjGuideStepHead) || 0;
      renderResearchTriggerGuide();
      return;
    }
    const copyBtn = target?.closest("[data-rj-guide-copy]");
    if (copyBtn) { copyFromResearchGuide(copyBtn.dataset.rjGuideCopy); return; }
    if (target?.closest("[data-rj-guide-webext]")) {
      const dlg = document.getElementById("webExtGuideDialog");
      try { dlg?.showModal(); } catch { dlg?.setAttribute("open", "open"); }
      return;
    }
    // A click on the dimmed backdrop has the dialog element itself as target.
    if (target === rjGuideDialog) closeResearchTriggerGuide();
  });
  document.getElementById("btnOpenWebExtDir")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/cooperation/open-web-extension-dir", { method: "POST", body: "{}" });
      if (res?.path) await copyText(res.path).catch(() => {});
      toast("✓ 已在 Finder 中打开插件目录并复制路径");
    } catch (err) {
      toast("打开插件目录失败：" + (err?.message || err));
    }
  });
  document.getElementById("btnCopyChromeExtUrl")?.addEventListener("click", async () => {
    await copyText("chrome://extensions");
    toast("✓ 已复制 chrome://extensions");
  });
  document.querySelectorAll("#mcpHubAddDialog button[data-hub-transport]").forEach((btn) => {
    btn.addEventListener("click", () => {
      mcpHubSelectedTransport = String(btn.dataset.hubTransport || "streamable_http");
      syncMcpHubModalFields();
    });
  });
  async function submitMcpHubQuickAdd(ev) {
    if (ev) ev.preventDefault();
    const nameEl = document.getElementById("inpMcpHubName");
    const urlEl = document.getElementById("inpMcpHubUrl");
    const authEl = document.getElementById("inpMcpHubAuth");
    const cmdEl = document.getElementById("inpMcpHubCmd");
    const argsEl = document.getElementById("inpMcpHubArgs");
    const isStdio = mcpHubSelectedTransport === "stdio";
    let payload;
    if (isStdio) {
      const command = String(cmdEl?.value || "").trim();
      if (!command) return toast("请填写 stdio 启动命令（如 npx 或 uvx）");
      payload = {
        name: String(nameEl?.value || "").trim(),
        command,
        args: String(argsEl?.value || "").trim(),
        transport: "stdio",
      };
    } else {
      const urlVal = String(urlEl?.value || "").trim();
      if (!urlVal) return toast("请填写服务地址 URL");
      payload = {
        name: String(nameEl?.value || "").trim(),
        url: urlVal,
        transport: mcpHubSelectedTransport,
        auth_header: String(authEl?.value || "").trim(),
      };
    }
    try {
      const res = await api("/api/cooperation/mcp-hub/import", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      renderExternalMcpHubView(res);
      if (nameEl) nameEl.value = "";
      if (urlEl) urlEl.value = "";
      if (authEl) authEl.value = "";
      if (cmdEl) cmdEl.value = "";
      if (argsEl) argsEl.value = "";
      document.getElementById("mcpHubAddDialog")?.close();
      toast("✓ 已添加外部 MCP：" + (res?.added || []).join("、"));
    } catch (err) {
      toast("添加失败：" + (err?.message || err));
    }
  }
  document.getElementById("mcpHubAddForm")?.addEventListener("submit", submitMcpHubQuickAdd);
  document.getElementById("btnMcpHubSaveJson")?.addEventListener("click", async () => {
    const txtEl = document.getElementById("txtMcpHubRawJson");
    const raw = String(txtEl?.value || "").trim();
    if (!raw) return toast("请先粘贴 JSON 配置或 MCP 链接");
    try {
      const res = await api("/api/cooperation/mcp-hub/import", {
        method: "POST",
        body: JSON.stringify({ raw_json: raw }),
      });
      renderExternalMcpHubView(res);
      if (txtEl) txtEl.value = "";
      setMcpHubSubPanel("");
      toast("✓ 已导入外部 MCP：" + (res?.added || []).join("、"));
    } catch (err) {
      toast("导入失败：" + (err?.message || err));
    }
  });

  // ===== 5. MCP TOOL CATALOG (MACOS INSPECTOR PANEL) =====
  const TOOL_CATALOG_STORAGE_PROFILE_KEY = "gc_tool_catalog_profile_v1";
  const TOOL_CATALOG_STORAGE_CAT_KEY = "gc_tool_catalog_cat_v1";
  const TOOL_CATALOG_REFRESH_TTL_MS = 60 * 1000;

  let toolCatalogLoading = false;
  let toolCatalogError = false;
  let toolCatalogFetchedAt = 0;
  let toolCatalogDrawerOpen = false;
  let toolCatalogCloseTimer = null;
  let catalogSelectedToolName = "";
  let catalogCompactDetailOpen = false;

  function isToolModalCompact() {
    return window.innerWidth <= 860;
  }

  function loadStoredCatalogPref(key, fallback) {
    try {
      const val = window.localStorage?.getItem(key);
      return val !== null && val !== undefined ? val : fallback;
    } catch {
      return fallback;
    }
  }

  function saveStoredCatalogPref(key, value) {
    try {
      window.localStorage?.setItem(key, String(value ?? ""));
    } catch {}
  }

  let catalogScenarioFilter = loadStoredCatalogPref(TOOL_CATALOG_STORAGE_PROFILE_KEY, "all") || "all";
  let catalogExpandedCategoryId = loadStoredCatalogPref(TOOL_CATALOG_STORAGE_CAT_KEY, "");

  function renderToolCatalogEntry() {
    const entryBtn = document.getElementById("btnOpenToolCatalogDrawer");
    const metaEl = document.getElementById("toolCatalogEntryMeta");
    const countEl = document.getElementById("toolCatalogEntryCount");
    if (!metaEl || !countEl) return;

    if (entryBtn) entryBtn.classList.toggle("is-error", Boolean(toolCatalogError && !toolCatalogState));

    if (toolCatalogError && !toolCatalogState) {
      metaEl.textContent = "读取失败，点击重试";
      countEl.textContent = "";
      return;
    }
    if (!toolCatalogState) {
      metaEl.textContent = "正在读取内置工具目录…";
      countEl.textContent = "";
      return;
    }

    const total = Number(toolCatalogState.total || 0);
    const totalRo = Number(toolCatalogState.read_only_count || 0);
    const totalRw = Number(toolCatalogState.write_count || 0);
    const categories = Array.isArray(toolCatalogState.categories) ? toolCatalogState.categories : [];
    const frozenCoreCount = Number(toolCatalogState.frozen_core_count || 0);
    metaEl.textContent = categories.length + " 个分类 · 只读 " + totalRo + " / 写执行 " + totalRw + " · 远程默认暴露 " + frozenCoreCount + " 核心门面";
    countEl.textContent = total + " 个工具";
  }

  function matchesCatalogSearch(cat, tool, q, profileKeywordsByGroup) {
    if (!q) return true;
    if (
      String(cat.label || "").toLowerCase().includes(q) ||
      String(cat.desc || "").toLowerCase().includes(q)
    ) {
      return true;
    }
    if (Array.isArray(cat.search_keywords)) {
      for (const kw of cat.search_keywords) {
        if (String(kw || "").toLowerCase().includes(q)) return true;
      }
    }
    if (
      String(tool.name || "").toLowerCase().includes(q) ||
      String(tool.description || "").toLowerCase().includes(q)
    ) {
      return true;
    }
    if (Array.isArray(tool.params)) {
      for (const p of tool.params) {
        if (
          String(p?.name || "").toLowerCase().includes(q) ||
          String(p?.description || "").toLowerCase().includes(q)
        ) {
          return true;
        }
      }
    }
    const groups = Array.isArray(tool.groups) ? tool.groups : [];
    for (const g of groups) {
      const kws = profileKeywordsByGroup.get(g);
      if (kws && kws.some((kw) => kw.includes(q))) return true;
    }
    return false;
  }

  function findToolWithCategory(toolName) {
    if (!toolName || !toolCatalogState) return null;
    const categories = Array.isArray(toolCatalogState.categories) ? toolCatalogState.categories : [];
    for (const cat of categories) {
      for (const t of (cat.tools || [])) {
        if (t.name === toolName) return { tool: t, category: cat };
      }
    }
    return null;
  }

  function syncToolInspectorViewMode() {
    const drawerEl = document.getElementById("toolCatalogDrawer");
    const backBtn = document.getElementById("btnToolDetailBack");
    const titleEl = document.getElementById("toolCatalogDrawerTitle");
    const subEl = document.getElementById("toolInspectorSubtitle");
    const compactDetail = Boolean(isToolModalCompact() && catalogCompactDetailOpen && catalogSelectedToolName);
    if (drawerEl) drawerEl.classList.toggle("is-compact-detail", compactDetail);
    if (backBtn) backBtn.hidden = !compactDetail;
    if (titleEl) titleEl.textContent = compactDetail ? "工具详情" : "工具与能力";
    if (subEl) subEl.hidden = compactDetail;
  }

  function syncSelectedToolRowHighlight() {
    const root = document.getElementById("mcpToolCatalogRoot");
    if (!root) return;
    root.querySelectorAll("[data-inspect-tool]").forEach((btn) => {
      const active = btn.dataset.inspectTool === catalogSelectedToolName;
      btn.classList.toggle("is-selected", active);
      btn.setAttribute("aria-current", active ? "true" : "false");
    });
  }

  function getToolCapIconSvg(catId, size) {
    const s = size || 14;
    const base = '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">';
    switch (catId) {
      case "file_read":
        return base + '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
      case "file_write":
        return base + '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
      case "shell":
        return base + '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>';
      case "terminal":
        return base + '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M6 10l3 2-3 2"/><line x1="11" y1="14" x2="16" y2="14"/></svg>';
      case "macos":
        return base + '<path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3z"/></svg>';
      case "workspace":
        return base + '<line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>';
      case "antigravity":
        return base + '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>';
      case "research_web":
        return base + '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>';
      case "cooperation":
        return base + '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
      case "diagnostics":
        return base + '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>';
      default:
        return base + '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>';
    }
  }

  function renderToolDetailView() {
    const detailEl = document.getElementById("mcpToolDetailView");
    syncToolInspectorViewMode();
    syncSelectedToolRowHighlight();
    if (!detailEl) return;
    const found = findToolWithCategory(catalogSelectedToolName);
    if (!found) {
      detailEl.innerHTML = '<div class="tool-detail-empty">点击左侧列表中的任意工具，在此查看完整说明与参数定义</div>';
      return;
    }
    const { tool, category } = found;
    const profiles = Array.isArray(toolCatalogState?.profiles) ? toolCatalogState.profiles : [];
    const profileLabelMap = new Map(profiles.map((p) => [p.value, p.label]));
    const groupLabels = (Array.isArray(tool.groups) ? tool.groups : [])
      .filter((g) => g !== "all")
      .map((g) => profileLabelMap.get(g) || g);
    const params = Array.isArray(tool.params) ? tool.params : [];
    const catId = String(category?.id || "other");
    const copySvg = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';

    detailEl.innerHTML =
      '<div class="tool-detail-card">' +
        '<div class="tool-detail-head">' +
          '<div class="tool-detail-title-wrap">' +
            '<span class="tool-row-icon" data-cap="' + esc(catId) + '" aria-hidden="true">' +
              getToolCapIconSvg(catId, 15) +
            '</span>' +
            '<code class="tool-detail-name">' + esc(tool.name) + '</code>' +
          '</div>' +
          '<button type="button" class="btn xs primary" id="btnCopyDetailToolName">' + copySvg + '<span>复制</span></button>' +
        '</div>' +
        '<div class="tool-detail-meta-line">' +
          '<span class="tool-detail-dot" data-cap="' + esc(catId) + '" aria-hidden="true"></span>' +
          '<span>' + esc(category.label) + '</span>' +
          '<span class="tool-detail-sep">·</span>' +
          '<span>' + (tool.frozen_core ? "核心门面" : "按需调起") + '</span>' +
        '</div>' +
        '<div class="tool-detail-section">' +
          '<div class="tool-detail-desc">' + esc(tool.description || "暂无说明") + '</div>' +
        '</div>' +
        '<div class="tool-detail-section">' +
          '<div class="tool-detail-sec-label">参数（' + params.length + '）</div>' +
          (params.length
            ? '<div class="tool-param-list">' +
                params.map((p) => (
                  '<div class="tool-param-row">' +
                    '<div class="tool-param-top">' +
                      '<code class="tool-param-name">' + esc(p.name) + '</code>' +
                      '<span class="tool-param-req ' + (p.required ? "is-req" : "is-opt") + '">' + (p.required ? "必填" : "可选") + '</span>' +
                      '<code class="tool-param-type">' + esc(p.type || "any") + '</code>' +
                    '</div>' +
                    (p.description ? '<div class="tool-param-desc" title="' + esc(p.description) + '">' + esc(p.description) + '</div>' : '') +
                  '</div>'
                )).join("") +
              '</div>'
            : '<div class="tool-param-empty">无需传入参数</div>') +
        '</div>' +
      '</div>';

    const copyBtn = document.getElementById("btnCopyDetailToolName");
    copyBtn?.addEventListener("click", () => {
      copyText(tool.name, "已复制工具名：" + tool.name);
      if (copyBtn) {
        copyBtn.innerHTML = '<span>✓ 已复制</span>';
        setTimeout(() => {
          if (copyBtn.isConnected) copyBtn.innerHTML = copySvg + '<span>复制工具名</span>';
        }, 1500);
      }
    });
  }

  function renderToolCatalog() {
    renderToolCatalogEntry();
    syncToolInspectorViewMode();

    const root = document.getElementById("mcpToolCatalogRoot");
    const summaryEl = document.getElementById("toolCatalogDrawerSummary");
    const groupsRoot = document.getElementById("mcpScenarioGroupsRoot");
    const groupDescEl = document.getElementById("mcpScenarioGroupDesc");
    const modeSegEl = document.getElementById("mcpCatalogModeSeg");
    const clearBtn = document.getElementById("btnClearToolCatalogSearch");
    if (clearBtn) clearBtn.hidden = !catalogSearchQuery;

    if (!root) return;
    if (toolCatalogError && !toolCatalogState) {
      if (summaryEl) summaryEl.textContent = "工具目录读取失败";
      if (groupsRoot) groupsRoot.innerHTML = "";
      if (groupDescEl) groupDescEl.textContent = "";
      if (modeSegEl) modeSegEl.innerHTML = "";
      root.innerHTML =
        '<div class="tool-drawer-empty">' +
          '<div>读取失败，请重试</div>' +
          '<button type="button" class="btn xs" id="btnRetryToolCatalog" style="margin-top:10px;">重新加载</button>' +
        '</div>';
      document.getElementById("btnRetryToolCatalog")?.addEventListener("click", () => {
        refreshToolCatalog({ force: true });
      });
      renderToolDetailView();
      return;
    }
    if (!toolCatalogState) {
      if (summaryEl) summaryEl.textContent = "工具加载中…";
      root.innerHTML = '<div class="tool-drawer-empty">工具加载中…</div>';
      renderToolDetailView();
      return;
    }

    const total = Number(toolCatalogState.total || 0);
    const totalRo = Number(toolCatalogState.read_only_count || 0);
    const totalRw = Number(toolCatalogState.write_count || 0);
    const frozenCoreCount = Number(toolCatalogState.frozen_core_count || 0);
    const onDemandCount = Math.max(0, total - frozenCoreCount);
    const roPct = total > 0 ? Math.round((totalRo / total) * 100) : 50;
    const categories = Array.isArray(toolCatalogState.categories) ? toolCatalogState.categories : [];
    const rawProfiles = Array.isArray(toolCatalogState.profiles) ? toolCatalogState.profiles : [];
    const orderedProfiles = [
      ...rawProfiles.filter((p) => p.value === "all"),
      ...rawProfiles.filter((p) => p.value !== "all"),
    ];

    if (
      catalogScenarioFilter !== "__frozen_core__" &&
      orderedProfiles.length &&
      !orderedProfiles.some((p) => p.value === catalogScenarioFilter)
    ) {
      catalogScenarioFilter = "all";
      saveStoredCatalogPref(TOOL_CATALOG_STORAGE_PROFILE_KEY, "all");
    }

    if (summaryEl) {
      summaryEl.innerHTML =
        '<div class="tool-stat-inline">' +
          '<strong class="tool-stat-total">共 ' + total + ' 个工具</strong>' +
          '<span class="tool-stat-split">只读 ' + totalRo + ' · 写/执行 ' + totalRw + '</span>' +
          '<span class="tool-stat-bar" aria-hidden="true">' +
            '<span class="tool-stat-bar-ro" style="width:' + roPct + '%;"></span>' +
            '<span class="tool-stat-bar-rw" style="width:' + (100 - roPct) + '%;"></span>' +
          '</span>' +
        '</div>' +
        '<div class="tool-stat-core-inline" title="连云端 AI 时仅直接露出这 ' + frozenCoreCount + ' 个高频工具以省 Token，其余 ' + onDemandCount + ' 个通过 find_tools / invoke_tool 按需调起">' +
          '<span class="tool-stat-tag">核心门面 ' + frozenCoreCount + '</span>' +
          '<span class="tool-stat-note">远程默认暴露，其余 ' + onDemandCount + ' 个按需调起</span>' +
        '</div>';
    }

    if (groupsRoot) {
      const allProfile = orderedProfiles.find((p) => p.value === "all");
      const scenarioProfiles = orderedProfiles.filter((p) => p.value !== "all");
      const sideIconFor = (val, label) => {
        const key = (String(val || "") + " " + String(label || "")).toLowerCase();
        if (val === "all") {
          return '<span class="tool-side-ico is-blue mcp-ico-anim mcp-anim-list" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line class="ico-l1" x1="8" y1="6" x2="21" y2="6"/><line class="ico-l2" x1="8" y1="12" x2="21" y2="12"/><line class="ico-l3" x1="8" y1="18" x2="21" y2="18"/><line class="ico-d1" x1="3" y1="6" x2="3.01" y2="6"/><line class="ico-d2" x1="3" y1="12" x2="3.01" y2="12"/><line class="ico-d3" x1="3" y1="18" x2="3.01" y2="18"/></svg></span>';
        }
        if (val === "__frozen_core__") {
          return '<span class="tool-side-ico is-purple mcp-ico-anim mcp-anim-star" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path class="ico-p1" d="M12 2l3 6.5L22 9.3l-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 7-.8L12 2z"/></svg></span>';
        }
        if (key.includes("coding") || key.includes("编程")) {
          return '<span class="tool-side-ico is-blue mcp-ico-anim mcp-anim-code" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline class="ico-right" points="16 18 22 12 16 6"/><polyline class="ico-left" points="8 6 2 12 8 18"/></svg></span>';
        }
        if (key.includes("desktop") || key.includes("桌面") || key.includes("浏览")) {
          return '<span class="tool-side-ico is-purple mcp-ico-anim mcp-anim-screen" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect class="ico-p1" x="3" y="4" width="18" height="13" rx="2"/><line class="ico-p2" x1="8" y1="21" x2="16" y2="21"/><line class="ico-p2" x1="12" y1="17" x2="12" y2="21"/></svg></span>';
        }
        if (key.includes("terminal") || key.includes("终端") || key.includes("shell")) {
          return '<span class="tool-side-ico is-green mcp-ico-anim mcp-anim-term" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline class="ico-prompt" points="4 17 10 11 4 5"/><line class="ico-cursor" x1="12" y1="19" x2="20" y2="19"/></svg></span>';
        }
        if (key.includes("agent") || key.includes("编排") || key.includes("antigravity")) {
          return '<span class="tool-side-ico is-orange mcp-ico-anim mcp-anim-sliders" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line class="ico-k1" x1="2" y1="14" x2="6" y2="14"/><line class="ico-k2" x1="10" y1="8" x2="14" y2="8"/><line class="ico-k3" x1="18" y1="16" x2="22" y2="16"/></svg></span>';
        }
        return '<span class="tool-side-ico is-red mcp-ico-anim mcp-anim-chat" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path class="ico-bubble" d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><circle class="ico-dot1" cx="9" cy="10" r="0.8" fill="currentColor" stroke="none"/><circle class="ico-dot2" cx="12" cy="10" r="0.8" fill="currentColor" stroke="none"/><circle class="ico-dot3" cx="15" cy="10" r="0.8" fill="currentColor" stroke="none"/></svg></span>';
      };
      const renderSideItem = (val, label, count) => {
        const isActive = catalogScenarioFilter === val;
        const tip = val === "__frozen_core__"
          ? ("远程模式默认直接暴露这 " + frozenCoreCount + " 个工具以省 Token，其余 " + onDemandCount + " 个按需调起")
          : "";
        return (
          '<button type="button" role="tab" class="tool-side-item' + (isActive ? " active" : "") + '" data-scenario-group="' + esc(val) + '" aria-selected="' + (isActive ? "true" : "false") + '"' + (tip ? (' title="' + esc(tip) + '"') : '') + '>' +
            sideIconFor(val, label) +
            '<span class="tool-side-label">' + esc(label) + '</span>' +
            '<span class="tool-side-count">' + count + '</span>' +
          '</button>'
        );
      };
      groupsRoot.innerHTML =
        '<div class="tool-side-group">' +
          '<div class="tool-side-heading">视图</div>' +
          renderSideItem("all", allProfile?.label || "全部工具", allProfile ? Number(allProfile.tool_count ?? total) : total) +
          renderSideItem("__frozen_core__", "核心门面", frozenCoreCount) +
        '</div>' +
        '<div class="tool-side-group">' +
          '<div class="tool-side-heading">按场景</div>' +
          scenarioProfiles.map((p) => renderSideItem(p.value, p.label, Number(p.tool_count ?? 0))).join("") +
        '</div>';

      groupsRoot.querySelectorAll("button[data-scenario-group]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const val = String(btn.dataset.scenarioGroup || "all");
          catalogScenarioFilter = val;
          saveStoredCatalogPref(TOOL_CATALOG_STORAGE_PROFILE_KEY, val);
          renderToolCatalog();
        });
      });
    }

    const activeProfileMeta = orderedProfiles.find((p) => p.value === catalogScenarioFilter) || orderedProfiles[0] || null;
    if (groupDescEl) {
      groupDescEl.textContent = catalogScenarioFilter === "__frozen_core__"
        ? ("远程模式默认冻结暴露的 " + frozenCoreCount + " 个核心门面工具，兼顾高频操作与极低 Token 占用")
        : (activeProfileMeta?.desc || "");
    }

    const profileKeywordsByGroup = new Map();
    for (const p of orderedProfiles) {
      const kws = [p.value, p.label, p.desc]
        .concat(Array.isArray(p.search_keywords) ? p.search_keywords : [])
        .filter(Boolean)
        .map((s) => String(s).toLowerCase());
      profileKeywordsByGroup.set(p.value, kws);
    }

    const q = catalogSearchQuery.trim().toLowerCase();
    let scenarioTotal = 0;
    let roCount = 0;
    let rwCount = 0;

    const baseFilteredCategories = categories
      .map((cat) => {
        const matched = (cat.tools || []).filter((t) => {
          if (catalogScenarioFilter === "__frozen_core__") {
            if (!t.frozen_core) return false;
          } else if (catalogScenarioFilter !== "all") {
            const tGroups = Array.isArray(t.groups) ? t.groups : [];
            if (!tGroups.includes(catalogScenarioFilter)) return false;
          }
          if (!matchesCatalogSearch(cat, t, q, profileKeywordsByGroup)) return false;
          scenarioTotal += 1;
          if (t.read_only) roCount += 1;
          else rwCount += 1;
          return true;
        });
        return { ...cat, tools: matched };
      })
      .filter((cat) => cat.tools.length > 0);

    if (modeSegEl) {
      modeSegEl.innerHTML =
        '<button type="button" class="tool-mode-seg-btn' + (catalogModeFilter === "all" ? " active" : "") + '" data-cat-mode="all" aria-pressed="' + (catalogModeFilter === "all" ? "true" : "false") + '">全部 ' + scenarioTotal + '</button>' +
        '<button type="button" class="tool-mode-seg-btn' + (catalogModeFilter === "ro" ? " active" : "") + '" data-cat-mode="ro" aria-pressed="' + (catalogModeFilter === "ro" ? "true" : "false") + '">只读 ' + roCount + '</button>' +
        '<button type="button" class="tool-mode-seg-btn' + (catalogModeFilter === "rw" ? " active" : "") + '" data-cat-mode="rw" aria-pressed="' + (catalogModeFilter === "rw" ? "true" : "false") + '">写/执行 ' + rwCount + '</button>';
      modeSegEl.querySelectorAll("[data-cat-mode]").forEach((btn) => {
        btn.addEventListener("click", () => {
          catalogModeFilter = btn.dataset.catMode || "all";
          renderToolCatalog();
        });
      });
    }

    const filteredCategories = baseFilteredCategories
      .map((cat) => {
        const tools = cat.tools.filter((t) => {
          if (catalogModeFilter === "ro" && !t.read_only) return false;
          if (catalogModeFilter === "rw" && t.read_only) return false;
          return true;
        });
        return { ...cat, tools };
      })
      .filter((cat) => cat.tools.length > 0);

    if (!filteredCategories.length) {
      catalogSelectedToolName = "";
      root.innerHTML = '<div class="tool-drawer-empty">没有匹配的工具，试试清空搜索词或切换权限筛选</div>';
      renderToolDetailView();
      return;
    }

    const visibleToolNames = new Set(filteredCategories.flatMap((c) => c.tools.map((t) => t.name)));
    if (!catalogSelectedToolName || !visibleToolNames.has(catalogSelectedToolName)) {
      catalogSelectedToolName = filteredCategories[0].tools[0]?.name || "";
    }

    const isSearching = q.length > 0 || catalogScenarioFilter === "__frozen_core__";
    let activeOpenId = catalogExpandedCategoryId;
    if (!isSearching) {
      if (activeOpenId === "__none__") {
        activeOpenId = "";
      } else if (!activeOpenId || !filteredCategories.some((c) => c.id === activeOpenId)) {
        activeOpenId = filteredCategories[0].id;
      }
    }

    root.innerHTML =
      '<div class="tool-acc-list">' +
        filteredCategories
          .map((cat) => {
            const isOpen = isSearching ? true : activeOpenId === cat.id;
            const catId = String(cat.id || "other");
            const capIconSvg = getToolCapIconSvg(catId, 14);
            return (
              '<div class="tool-acc-item' + (isOpen ? " is-open" : "") + '" data-cat-id="' + esc(catId) + '">' +
                '<button type="button" class="tool-acc-head" data-acc-toggle="' + esc(catId) + '" aria-expanded="' + (isOpen ? "true" : "false") + '">' +
                  '<div class="tool-acc-head-main">' +
                    '<span class="tool-acc-title"><span class="tool-acc-dot" data-cap="' + esc(catId) + '" aria-hidden="true"></span>' + esc(cat.label) + '</span>' +
                    (cat.desc ? '<span class="tool-acc-desc">' + esc(cat.desc) + '</span>' : '') +
                  '</div>' +
                  '<span class="tool-acc-head-right">' +
                    '<span class="tool-acc-count">' + cat.tools.length + '</span>' +
                    '<span class="tool-acc-arrow" aria-hidden="true">›</span>' +
                  '</span>' +
                '</button>' +
                '<div class="tool-acc-body tool-list-rows"' + (isOpen ? '' : ' hidden') + '>' +
                  cat.tools
                    .map((t) => {
                      const isSelected = t.name === catalogSelectedToolName;
                      const shortDesc = String(t.description || "").replace(/\s+/g, " ").trim();
                      return (
                        '<button type="button" class="tool-list-row' + (isSelected ? " is-selected" : "") + '" data-inspect-tool="' + esc(t.name) + '" aria-current="' + (isSelected ? "true" : "false") + '">' +
                          '<span class="tool-row-icon" data-cap="' + esc(catId) + '" aria-hidden="true">' + capIconSvg + '</span>' +
                          '<span class="tool-row-main">' +
                            '<span class="tool-row-name-line">' +
                              '<code class="tool-row-code">' + esc(t.name) + '</code>' +
                              (t.frozen_core ? '<span class="tool-core-chip">核心门面</span>' : '') +
                            '</span>' +
                            '<span class="tool-row-desc">' + esc(shortDesc || "查看工具说明与参数") + '</span>' +
                          '</span>' +
                        '</button>'
                      );
                    })
                    .join("") +
                '</div>' +
              '</div>'
            );
          })
          .join("") +
      '</div>';

    root.querySelectorAll("[data-acc-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = String(btn.dataset.accToggle || "");
        if (isSearching) {
          const item = btn.closest(".tool-acc-item");
          const body = item?.querySelector(".tool-acc-body");
          if (item && body) {
            const nextOpen = !item.classList.contains("is-open");
            item.classList.toggle("is-open", nextOpen);
            body.hidden = !nextOpen;
            btn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
          }
          return;
        }
        catalogExpandedCategoryId = activeOpenId === id ? "__none__" : id;
        saveStoredCatalogPref(TOOL_CATALOG_STORAGE_CAT_KEY, catalogExpandedCategoryId);
        renderToolCatalog();
      });
    });

    root.querySelectorAll("[data-inspect-tool]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const name = String(btn.dataset.inspectTool || "");
        if (!name) return;
        catalogSelectedToolName = name;
        if (isToolModalCompact()) catalogCompactDetailOpen = true;
        renderToolDetailView();
      });
    });

    renderToolDetailView();
  }

  function openToolCatalogDrawer() {
    const drawer = document.getElementById("toolCatalogDrawer");
    const backdrop = document.getElementById("toolCatalogDrawerBackdrop");
    const entryBtn = document.getElementById("btnOpenToolCatalogDrawer");
    const searchInp = document.getElementById("mcpCatalogSearchInput");
    if (!drawer || !backdrop) return;

    if (toolCatalogCloseTimer) {
      clearTimeout(toolCatalogCloseTimer);
      toolCatalogCloseTimer = null;
    }

    catalogSearchQuery = "";
    catalogCompactDetailOpen = false;
    if (searchInp) searchInp.value = "";

    toolCatalogDrawerOpen = true;
    drawer.classList.add("tool-inspector", "tool-modal");
    drawer.hidden = false;
    backdrop.hidden = false;
    drawer.setAttribute("aria-hidden", "false");
    entryBtn?.setAttribute("aria-expanded", "true");
    document.body.classList.add("tool-drawer-open");

    renderToolCatalog();

    requestAnimationFrame(() => {
      backdrop.classList.add("open");
      drawer.classList.add("open");
      setTimeout(() => {
        if (toolCatalogDrawerOpen && searchInp) searchInp.focus({ preventScroll: true });
      }, 60);
    });

    if (!toolCatalogState) {
      refreshToolCatalog({ force: true });
    } else if (Date.now() - toolCatalogFetchedAt > TOOL_CATALOG_REFRESH_TTL_MS) {
      refreshToolCatalog({ silent: true });
    }
  }

  function closeToolCatalogDrawer() {
    if (!toolCatalogDrawerOpen) return;
    const drawer = document.getElementById("toolCatalogDrawer");
    const backdrop = document.getElementById("toolCatalogDrawerBackdrop");
    const entryBtn = document.getElementById("btnOpenToolCatalogDrawer");
    toolCatalogDrawerOpen = false;
    catalogCompactDetailOpen = false;
    drawer?.classList.remove("open", "is-compact-detail");
    backdrop?.classList.remove("open");
    drawer?.setAttribute("aria-hidden", "true");
    entryBtn?.setAttribute("aria-expanded", "false");
    document.body.classList.remove("tool-drawer-open");

    if (toolCatalogCloseTimer) clearTimeout(toolCatalogCloseTimer);
    toolCatalogCloseTimer = setTimeout(() => {
      if (!toolCatalogDrawerOpen) {
        if (drawer) drawer.hidden = true;
        if (backdrop) backdrop.hidden = true;
      }
      toolCatalogCloseTimer = null;
    }, 230);

    entryBtn?.focus({ preventScroll: true });
  }

  async function refreshToolCatalog({ force = false, silent = false } = {}) {
    if (toolCatalogLoading && !force) return;
    toolCatalogLoading = true;
    if (!silent) {
      toolCatalogError = false;
      renderToolCatalogEntry();
    }
    try {
      const data = await api("/api/cooperation/tools/catalog");
      toolCatalogState = data;
      toolCatalogError = false;
      toolCatalogFetchedAt = Date.now();
      renderToolCatalog();
    } catch {
      if (!silent || !toolCatalogState) {
        toolCatalogError = true;
        renderToolCatalog();
      }
    } finally {
      toolCatalogLoading = false;
    }
  }

  document.getElementById("btnOpenToolCatalogDrawer")?.addEventListener("click", () => {
    if (toolCatalogError && !toolCatalogState) {
      refreshToolCatalog({ force: true });
    }
    openToolCatalogDrawer();
  });
  document.getElementById("btnToolDetailBack")?.addEventListener("click", () => {
    catalogCompactDetailOpen = false;
    syncToolInspectorViewMode();
  });
  document.getElementById("btnCloseToolCatalogDrawer")?.addEventListener("click", closeToolCatalogDrawer);
  document.getElementById("toolCatalogDrawerBackdrop")?.addEventListener("click", closeToolCatalogDrawer);
  document.getElementById("mcpCatalogSearchInput")?.addEventListener("input", (e) => {
    catalogSearchQuery = String(e.target?.value || "");
    renderToolCatalog();
  });
  document.getElementById("btnClearToolCatalogSearch")?.addEventListener("click", () => {
    const inp = document.getElementById("mcpCatalogSearchInput");
    catalogSearchQuery = "";
    if (inp) {
      inp.value = "";
      inp.focus({ preventScroll: true });
    }
    renderToolCatalog();
  });
  window.addEventListener("resize", () => {
    if (toolCatalogDrawerOpen) syncToolInspectorViewMode();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && toolCatalogDrawerOpen) {
      e.preventDefault();
      if (isToolModalCompact() && catalogCompactDetailOpen) {
        catalogCompactDetailOpen = false;
        syncToolInspectorViewMode();
        return;
      }
      closeToolCatalogDrawer();
    }
  });

  // ===== 6. IN-APP AUDIT MODAL (NO EXTERNAL LINK JUMP) =====
  let auditOnlyErrors = false;
  let auditModalWindow = "24h";
  let auditModalOutcome = "";
  let auditModalCaller = "";
  function formatCompactAuditArgs(args) {
    if (!args || typeof args !== "object") return "{}";
    const parts = [];
    for (const [k, v] of Object.entries(args)) {
      if (v === undefined || v === null || v === "") continue;
      let valStr = typeof v === "string"
        ? v.replace(/^\/Users\/[^/]+\//, "~/").replace(/\s+/g, " ").trim()
        : JSON.stringify(v);
      if (valStr.length > 72) valStr = valStr.slice(0, 72) + "…";
      parts.push(k + "=" + valStr);
      if (parts.length >= 3) break;
    }
    return parts.length ? parts.join(" · ") : JSON.stringify(args);
  }
  function renderAuditModalControl() {
    const bar = document.getElementById("auditModalCtrlBar");
    const badge = document.getElementById("auditModalCtrlBadge");
    const desc = document.getElementById("auditModalCtrlDesc");
    const btn = document.getElementById("btnAuditModalTogglePause");
    const ctrl = auditModalData.control || {};
    if (!bar || !badge || !desc || !btn) return;
    if (ctrl.paused) {
      bar.classList.add("is-paused");
      badge.className = "news-badge bad";
      badge.textContent = "已暂停写入与执行";
      desc.textContent = "非只读工具已被本机拦截（只读工具仍可用）。" + (ctrl.updatedAt ? (" 暂停时间：" + ctrl.updatedAt.replace("T", " ").slice(0, 19)) : "");
      btn.className = "btn xs primary";
      btn.textContent = "恢复控制";
    } else {
      bar.classList.remove("is-paused");
      badge.className = "tag-quiet";
      badge.textContent = "正常运行中";
      desc.textContent = "所有读写与执行工具正常放行。可随时暂停写入与执行（不断开 MCP 连接，只读工具仍可用）。";
      btn.className = "btn xs danger";
      btn.textContent = "暂停写入与执行";
    }
  }

  function renderAuditModalBody() {
    renderAuditModalControl();
    const q = (document.getElementById("auditModalFilter")?.value || "").trim().toLowerCase();
    const pathEl = document.getElementById("auditModalPathLabel");
    const contentEl = document.getElementById("auditModalContent");
    const countPill = document.getElementById("auditModalCountPill");
    const traceBar = document.getElementById("auditModalTraceBar");
    if (traceBar) traceBar.style.display = auditModalTab === "trace" ? "flex" : "none";
    const winBar = document.getElementById("auditModalWindowBar");
    if (winBar) winBar.style.display = auditModalTab === "audit" ? "flex" : "none";
    if (!contentEl) return;

    const formatAuditTimeShort = (iso) => {
      if (!iso) return { short: "", full: "" };
      try {
        const d = new Date(iso);
        if (!Number.isFinite(d.getTime())) return { short: String(iso), full: String(iso) };
        const pad = (n) => String(n).padStart(2, "0");
        return {
          short: pad(d.getMonth() + 1) + "/" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds()),
          full: d.toLocaleString("zh-CN", { hour12: false }),
        };
      } catch {
        return { short: String(iso), full: String(iso) };
      }
    };
    const formatBytesShort = (n) => {
      const num = Number(n);
      if (!Number.isFinite(num) || num < 0) return "-";
      if (num >= 1024 * 1024) return (num / (1024 * 1024)).toFixed(1) + " MB";
      if (num >= 1024) return (num / 1024).toFixed(1) + " KB";
      return num + " B";
    };

    const copyIconHtml =
      '<span class="audit-copy-indicator" aria-hidden="true">' +
        '<svg class="audit-ico-copy" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>' +
        '<svg class="audit-ico-check" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>' +
      '</span>';
    const flashRowCopied = (tr) => {
      if (!tr) return;
      tr.classList.add("is-copied");
      clearTimeout(tr._copiedTimer);
      tr._copiedTimer = setTimeout(() => tr.classList.remove("is-copied"), 1600);
    };

    if (auditModalTab === "audit") {
      const all = Array.isArray(auditModalData.audit?.entries) ? auditModalData.audit.entries : [];
      const rows = all.filter((e) => !q || JSON.stringify(e).toLowerCase().includes(q));
      if (pathEl) pathEl.textContent = "日志文件：" + (auditModalData.audit?.path || "(disabled)");
      const normalizeAuditCaller = (raw) => {
        const s = String(raw || "").trim();
        const low = s.toLowerCase();
        if (!s || low.includes("本地测试") || low.includes("local-test") || s === "本机界面" || s === "本地" || low === "local") return "";
        if (/antigravity|\bagy\b/i.test(s)) return "Antigravity";
        if (/claude[-_\s]?code/i.test(s)) return "Claude Code";
        if (/claude/i.test(s)) return "Claude";
        if (/\bcursor\b/i.test(s)) return "Cursor";
        if (/\bcodex\b|openai/i.test(s)) return "Codex";
        if (/opencode/i.test(s)) return "OpenCode";
        if (/windsurf|codeium/i.test(s)) return "Windsurf";
        if (/\btrae\b/i.test(s)) return "Trae";
        if (/\bkiro\b/i.test(s)) return "Kiro";
        if (/\bmuse\b/i.test(s)) return "Muse";
        if (/\bcline\b|roo[-_\s]?code/i.test(s)) return "Cline";
        if (/workbuddy/i.test(s)) return "WorkBuddy AI";
        if (/vscode|visual\s*studio\s*code|copilot/i.test(s)) return "VS Code";
        if (/gemini|\bgoogle\b/i.test(s)) return "Gemini";
        const primary = s.split(" · ")[0].split("/")[0].trim();
        if (!primary || /^(static|local-direct|本机直连|静态令牌客户端)$/i.test(primary)) return "";
        return primary.slice(0, 32);
      };
      const mcpRows = rows.filter((e) => Boolean(normalizeAuditCaller(e.caller)));
      const errRows = mcpRows.filter((e) => (e.outcome ? e.outcome === "error" : !e.ok));
      const blockedCount = mcpRows.filter((e) => e.outcome === "blocked").length;
      const pendingCount = mcpRows.filter((e) => e.outcome === "pending_approval").length;
      if (auditOnlyErrors && !errRows.length) auditOnlyErrors = false;
      const visibleRows = auditOnlyErrors ? errRows : mcpRows;
      if (countPill) {
        const winTag = auditModalData.audit?.summary?.window ? (" · " + auditModalData.audit.summary.window) : "";
        countPill.textContent = auditOnlyErrors ? ("仅看错误 " + visibleRows.length + " 条" + winTag) : ("审计 " + mcpRows.length + " 条" + winTag);
      }
      if (!mcpRows.length) {
        contentEl.innerHTML = '<div class="empty">暂无匹配的审计记录</div>';
        return;
      }
      const sum = auditModalData.audit?.summary || null;
      const sumCounts = sum?.counts || null;
      const be = sum?.batch_efficiency || {};
      const byCaller = Array.isArray(sum?.by_caller) ? sum.by_caller : [];
      const errCount = sumCounts ? Number(sum?.effective_errors ?? sumCounts.error ?? 0) : errRows.length;
      const totalCallsVal = sumCounts ? Number(sumCounts.total ?? mcpRows.length) : mcpRows.length;
      const errRate = sumCounts ? Number(sum?.error_rate ?? 0).toFixed(1) : (mcpRows.length ? ((errCount / mcpRows.length) * 100).toFixed(1) : "0.0");
      const totalChars = byCaller.length
        ? byCaller.reduce((acc, c) => acc + (Number(c.total_response_chars) || 0), 0)
        : mcpRows.reduce((s, e) => s + (typeof e.response_chars === "number" ? e.response_chars : 0), 0);
      const estTokens = Math.round(totalChars / 3.8);
      const charsFmt = totalChars >= 1000 ? ((totalChars / 1000).toFixed(1) + "k 字") : (totalChars + " 字");
      const tokFmt = estTokens >= 1000 ? ("约 " + (estTokens / 1000).toFixed(1) + "k tok") : ("约 " + estTokens + " tok");
      const savedCalls = Number(be.estimated_saved_calls ?? 0);
      const kpiHtml =
        '<div class="audit-kpi-strip">' +
          '<button type="button" id="auditKpiAllBtn" class="audit-kpi-cell is-clickable' + (!auditOnlyErrors ? ' is-active' : '') + '" title="显示全部调用日志"><span class="audit-kpi-lbl">窗口调用 (' + esc(auditModalWindow) + ')</span><strong class="audit-kpi-val">' + totalCallsVal + '</strong></button>' +
          '<button type="button" id="auditKpiErrorsBtn" class="audit-kpi-cell is-clickable' + (auditOnlyErrors ? ' is-active-err' : '') + '" title="' + (errCount > 0 ? '点击筛选并查看失败原因' : '当前无失败记录') + '"><span class="audit-kpi-lbl">执行错误率' + (errCount > 0 ? (auditOnlyErrors ? ' · 仅看错误' : ' · 点击查看') : '') + '</span><strong class="audit-kpi-val' + (errCount > 0 ? ' is-warn' : '') + '">' + errRate + '% (' + errCount + ')</strong></button>' +
          '<div class="audit-kpi-cell" title="do_all_process / batch_invoke / wait_for_task 合并节省的轮次估算"><span class="audit-kpi-lbl">批量节省调用(估)</span><strong class="audit-kpi-val">' + savedCalls + ' 次</strong></div>' +
          '<div class="audit-kpi-cell" title="服务端精确累计返回字符量与估算 token（按约 3.8 字符/token）"><span class="audit-kpi-lbl">累计回传 / 估算</span><strong class="audit-kpi-val">' + esc(charsFmt + " · " + tokFmt) + '</strong></div>' +
        '</div>' +
        (byCaller.length
          ? '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:6px 0 8px;">' +
              '<span class="card-meta" style="font-size:11px;">按客户端：</span>' +
              '<button type="button" class="btn xs' + (!auditModalCaller ? ' primary' : ' ghost') + '" data-audit-caller="">全部</button>' +
              byCaller.slice(0, 6).map((c) => {
                const cCharsK = ((Number(c.total_response_chars) || 0) / 1000).toFixed(1);
                const active = auditModalCaller === c.caller;
                return '<button type="button" class="btn xs' + (active ? ' primary' : '') + '" data-audit-caller="' + esc(c.caller) + '" title="大返回(>8k)占比 ' + esc(c.large_response_rate) + '% · 失败 ' + esc(c.error_count) + '">' +
                  esc(c.caller) + ' · ' + esc(c.calls) + '次 / ' + esc(cCharsK) + 'k字 (' + esc(c.large_response_rate) + '%大)' +
                '</button>';
              }).join("") +
            '</div>'
          : '');
      const copyPayloads = [];
      contentEl.innerHTML =
        kpiHtml +
        '<table class="audit-table">' +
          '<colgroup>' +
            '<col style="width:118px;" />' +
            '<col style="width:68px;" />' +
            '<col style="width:130px;" />' +
            '<col style="width:64px;" />' +
            '<col style="width:78px;" />' +
            '<col style="width:78px;" />' +
            '<col />' +
          '</colgroup>' +
          '<thead><tr><th>时间</th><th>调用方</th><th>工具</th><th>状态</th><th>返回体积</th><th>耗时</th><th>' + (auditOnlyErrors ? '错误原因 / 参数摘要' : '参数摘要') + '</th></tr></thead><tbody>' +
        visibleRows.map((e, idx) => {
          const rc = typeof e.response_chars === "number" ? e.response_chars : null;
          const rcText = rc === null ? "-" : (rc >= 1000 ? (rc / 1000).toFixed(1) + "k 字" : rc + " 字");
          const rcStyle = rc !== null && rc >= 15000 ? ' style="color:var(--warn,#b56700);font-weight:600;"' : "";
          const prettyJson = JSON.stringify(e.args || {}, null, 2);
          const fullJson = JSON.stringify(e.args || {});
          const compactArgs = formatCompactAuditArgs(e.args || {});
          const tFmt = formatAuditTimeShort(e.timestamp);
          const errMsg = !e.ok
            ? (e.error || "旧日志未落盘具体错误正文（新失败已自动记录完整原因）")
            : "";
          copyPayloads.push({
            isError: !e.ok,
            text: !e.ok ? ("错误：" + errMsg + "\n参数：" + prettyJson) : prettyJson,
          });
          const compactHtml = !e.ok
            ? '<span class="audit-err-inline">错误：' + esc(errMsg) + '</span> · <code>' + esc(compactArgs) + '</code>'
            : '<code>' + esc(compactArgs) + '</code>';
          const fullHtml = (!e.ok ? '<div class="audit-err-reason">错误：' + esc(errMsg) + '</div>' : '')
            + '<code>' + esc(prettyJson) + '</code>';
          return '<tr class="audit-row' + (!e.ok ? ' is-error-row' : '') + '" data-audit-row-idx="' + idx + '">' +
            '<td class="audit-td-time" title="' + esc(tFmt.full) + '">' + esc(tFmt.short) + '</td>' +
            '<td><span class="tag-quiet">' + esc(normalizeAuditCaller(e.caller)) + '</span></td>' +
            '<td class="audit-td-tool" title="' + esc(e.tool) + '"><code>' + esc(e.tool) + '</code></td>' +
            '<td>' + (e.ok ? '<span class="audit-status-plain">OK</span>' : '<span class="audit-status-err">ERR</span>') + '</td>' +
            '<td class="audit-td-num"' + rcStyle + '>' + esc(rcText) + '</td>' +
            '<td class="audit-td-num">' + esc(e.durationMs ?? "-") + ' ms</td>' +
            '<td class="audit-td-args" title="' + esc(fullJson + (e.error ? ("\nERR: " + e.error) : "")) + '">' +
              '<div class="audit-args-wrap">' +
                '<div class="audit-args-content">' +
                  '<div class="audit-args-compact">' + compactHtml + '</div>' +
                  '<div class="audit-args-full">' + fullHtml + '</div>' +
                '</div>' +
                copyIconHtml +
              '</div>' +
            '</td>' +
          '</tr>';
        }).join("") +
        '</tbody></table>';
      document.getElementById("auditKpiErrorsBtn")?.addEventListener("click", () => {
        if (errCount === 0) {
          toast("当前日志中没有失败记录");
          return;
        }
        auditOnlyErrors = !auditOnlyErrors;
        renderAuditModalBody();
      });
      document.getElementById("auditKpiAllBtn")?.addEventListener("click", () => {
        if (auditOnlyErrors) {
          auditOnlyErrors = false;
          renderAuditModalBody();
        }
      });
      contentEl.querySelectorAll("[data-audit-caller]").forEach((btn) => {
        btn.addEventListener("click", () => {
          auditModalCaller = btn.dataset.auditCaller || "";
          loadAuditModalData();
        });
      });
      contentEl.querySelectorAll("tr.audit-row").forEach((tr) => {
        tr.addEventListener("click", () => {
          if (window.getSelection && String(window.getSelection()).trim()) return;
          const nowExpanded = tr.classList.toggle("is-expanded");
          if (nowExpanded) {
            const item = copyPayloads[Number(tr.dataset.auditRowIdx)];
            if (item) {
              flashRowCopied(tr);
              Promise.resolve(copyText(item.text, item.isError ? "✓ 已复制错误原因与参数" : "✓ 已复制参数")).catch(() => toast("复制失败"));
            }
          }
        });
      });
    } else if (auditModalTab === "snapshots") {
      const all = Array.isArray(auditModalData.snapshots?.snapshots) ? auditModalData.snapshots.snapshots : [];
      const rows = all.filter((s) => !q || (String(s.targetPath || "") + " " + String(s.id || "")).toLowerCase().includes(q));
      if (pathEl) {
        const rawDir = String(auditModalData.snapshots?.dir || "");
        pathEl.title = rawDir;
        pathEl.textContent = "快照目录：" + rawDir.replace(/^\/Users\/[^/]+\//, "~/");
      }
      if (countPill) countPill.textContent = "快照 " + rows.length + " 份";
      if (!rows.length) {
        contentEl.innerHTML = '<div class="empty">暂无文件快照</div>';
        return;
      }
      const snapCopyPayloads = [];
      contentEl.innerHTML =
        '<table class="audit-table audit-table-snapshots">' +
          '<colgroup><col style="width:120px;" /><col style="width:186px;" /><col /><col style="width:76px;" /></colgroup>' +
          '<thead><tr><th>时间</th><th>快照 ID</th><th>目标文件</th><th style="text-align:right;">大小</th></tr></thead><tbody>' +
        rows.map((s, idx) => {
          const tFmt = formatAuditTimeShort(s.createdAt);
          snapCopyPayloads.push(String(s.targetPath || s.id || ""));
          return '<tr class="audit-row" data-snap-row-idx="' + idx + '">' +
            '<td class="audit-td-time" title="' + esc(tFmt.full) + '">' + esc(tFmt.short) + '</td>' +
            '<td class="audit-td-tool" title="' + esc(s.id) + '"><code>' + esc(s.id) + '</code></td>' +
            '<td class="audit-td-args" title="' + esc(s.targetPath) + '">' +
              '<div class="audit-args-wrap">' +
                '<div class="audit-args-content">' +
                  '<code class="audit-args-compact">' + esc(String(s.targetPath || "").replace(/^\/Users\/[^/]+\//, "~/")) + '</code>' +
                  '<div class="audit-args-full"><code>' + esc(s.targetPath) + '</code></div>' +
                '</div>' +
                copyIconHtml +
              '</div>' +
            '</td>' +
            '<td class="audit-td-num" style="text-align:right;" title="' + esc(s.size) + ' B">' + esc(formatBytesShort(s.size)) + '</td>' +
          '</tr>';
        }).join("") +
        '</tbody></table>';
      contentEl.querySelectorAll("tr.audit-row").forEach((tr) => tr.addEventListener("click", () => {
        if (window.getSelection && String(window.getSelection()).trim()) return;
        const nowExpanded = tr.classList.toggle("is-expanded");
        if (nowExpanded) {
          const txt = snapCopyPayloads[Number(tr.dataset.snapRowIdx)];
          if (txt) {
            flashRowCopied(tr);
            Promise.resolve(copyText(txt, "✓ 已复制文件路径")).catch(() => toast("复制失败"));
          }
        }
      }));
    } else {
      const traceEnabled = Boolean(auditModalData.trace?.enabled);
      const traceChk = document.getElementById("chkAuditTraceEnabled");
      const traceBadge = document.getElementById("auditTraceStateBadge");
      if (traceChk) traceChk.checked = traceEnabled;
      if (traceBadge) {
        traceBadge.className = "tag-quiet";
        traceBadge.textContent = traceEnabled ? "已开启" : "已关闭";
      }
      const all = Array.isArray(auditModalData.trace?.entries) ? auditModalData.trace.entries : [];
      const rows = all.filter((e) => !q || JSON.stringify(e).toLowerCase().includes(q));
      if (pathEl) {
        const rawPath = String(auditModalData.trace?.path || "");
        pathEl.title = rawPath;
        pathEl.textContent = "日志文件：" + rawPath.replace(/^\/Users\/[^/]+\//, "~/");
      }
      if (countPill) countPill.textContent = "诊断 " + rows.length + " 条";
      if (!rows.length) {
        contentEl.innerHTML = '<div class="empty">' + (traceEnabled ? "已开启记录，等待新的 MCP 请求…" : "传输层诊断已关闭，排查连接问题时打开上方开关即可开始记录") + "</div>";
        return;
      }
      const hasTraceErr = rows.some((e) => Boolean(e.error));
      const traceCols = hasTraceErr
        ? '<colgroup><col style="width:120px;" /><col style="width:104px;" /><col style="width:56px;" /><col style="width:80px;" /><col style="width:230px;" /><col /></colgroup>'
        : '<colgroup><col style="width:120px;" /><col style="width:104px;" /><col style="width:56px;" /><col style="width:80px;" /><col /><col style="width:68px;" /></colgroup>';
      const traceCopyPayloads = [];
      contentEl.innerHTML =
        '<table class="audit-table audit-table-trace">' +
          traceCols +
          '<thead><tr><th>时间</th><th>HTTP</th><th>状态码</th><th>耗时</th><th>RPC / 工具</th><th>错误</th></tr></thead><tbody>' +
        rows.map((e, idx) => {
          const tFmt = formatAuditTimeShort(e.timestamp);
          const rpcText = [e.rpcMethod, e.toolName].filter(Boolean).join(" -> ") || "-";
          const httpText = ((e.method || "") + " " + (e.path || "")).trim() || "-";
          traceCopyPayloads.push([tFmt.full, httpText, e.status ?? "-", (e.durationMs ?? "-") + "ms", rpcText, e.error || ""].filter(Boolean).join(" | "));
          const isTraceErr = Boolean(e.error) || (typeof e.status === "number" && e.status >= 400) || !e.status;
          return '<tr class="audit-row' + (isTraceErr ? ' is-error-row' : '') + '" data-trace-row-idx="' + idx + '">' +
            '<td class="audit-td-time" title="' + esc(tFmt.full) + '">' + esc(tFmt.short) + '</td>' +
            '<td class="audit-td-tool" title="' + esc(httpText) + '"><code>' + esc(httpText) + '</code></td>' +
            '<td>' + (isTraceErr ? '<span class="audit-status-err">' + esc(e.status ?? "ERR") + '</span>' : '<span class="audit-status-plain">' + esc(e.status) + '</span>') + '</td>' +
            '<td class="audit-td-num">' + esc(e.durationMs ?? "-") + ' ms</td>' +
            '<td class="audit-td-tool" title="' + esc(rpcText) + '"><code>' + esc(rpcText) + '</code></td>' +
            '<td class="audit-td-args" title="' + esc(e.error || "-") + '">' +
              '<div class="audit-args-wrap">' +
                '<div class="audit-args-content">' +
                  '<code class="audit-args-compact">' + esc(e.error || "-") + '</code>' +
                  '<div class="audit-args-full"><code>' + esc(e.error || "-") + '</code></div>' +
                '</div>' +
                copyIconHtml +
              '</div>' +
            '</td>' +
          '</tr>';
        }).join("") +
        '</tbody></table>';
      contentEl.querySelectorAll("tr.audit-row").forEach((tr) => tr.addEventListener("click", () => {
        if (window.getSelection && String(window.getSelection()).trim()) return;
        const nowExpanded = tr.classList.toggle("is-expanded");
        if (nowExpanded) {
          const txt = traceCopyPayloads[Number(tr.dataset.traceRowIdx)];
          if (txt) {
            flashRowCopied(tr);
            Promise.resolve(copyText(txt, "✓ 已复制诊断记录")).catch(() => toast("复制失败"));
          }
        }
      }));
    }
  }

  async function loadAuditModalData() {
    const contentEl = document.getElementById("auditModalContent");
    if (contentEl && !auditModalData.audit.entries.length && !auditModalData.snapshots.snapshots.length) {
      contentEl.innerHTML = '<div class="empty">正在加载审计数据…</div>';
    }
    const qs = new URLSearchParams({ limit: "200", window: auditModalWindow });
    if (auditModalOutcome) qs.set("outcome", auditModalOutcome);
    if (auditModalCaller) qs.set("caller", auditModalCaller);
    const [a, s, t, c] = await Promise.all([
      fetch("/api/dashboard/audit?" + qs.toString()).then((r) => r.json()).catch(() => ({ path: "", entries: [] })),
      fetch("/api/dashboard/snapshots?limit=80").then((r) => r.json()).catch(() => ({ dir: "", snapshots: [] })),
      fetch("/api/dashboard/trace?limit=120").then((r) => r.json()).catch(() => ({ enabled: false, path: "", entries: [] })),
      fetch("/api/dashboard/control").then((r) => r.json()).catch(() => ({ paused: false, reason: "", updatedAt: null })),
    ]);
    auditModalData = { audit: a, snapshots: s, trace: t, control: c };
    renderAuditModalBody();
  }

  function openAuditModal() {
    const dlg = document.getElementById("auditDialog");
    if (!dlg) return;
    if (!dlg.open) dlg.showModal();
    const body = dlg.querySelector(".dialog-scroll-body");
    if (body) body.scrollTop = 0;
    loadAuditModalData();
  }

  document.getElementById("btnOpenAuditModal")?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openAuditModal();
  });
  document.getElementById("btnAuditModalRefresh")?.addEventListener("click", () => loadAuditModalData());
  document.getElementById("auditModalFilter")?.addEventListener("input", renderAuditModalBody);
  document.querySelectorAll("[data-audit-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      auditModalTab = btn.dataset.auditTab || "audit";
      document.querySelectorAll("[data-audit-tab]").forEach((b) => b.classList.toggle("active", b === btn));
      renderAuditModalBody();
    });
  });
  document.querySelectorAll("[data-audit-win]").forEach((btn) => {
    btn.addEventListener("click", () => {
      auditModalWindow = btn.dataset.auditWin || "24h";
      document.querySelectorAll("[data-audit-win]").forEach((b) => b.classList.toggle("active", b === btn));
      loadAuditModalData();
    });
  });
  document.querySelectorAll("[data-audit-outcome]").forEach((btn) => {
    btn.addEventListener("click", () => {
      auditModalOutcome = btn.dataset.auditOutcome || "";
      document.querySelectorAll("[data-audit-outcome]").forEach((b) => b.classList.toggle("active", b === btn));
      loadAuditModalData();
    });
  });
  document.getElementById("chkAuditTraceEnabled")?.addEventListener("change", async (e) => {
    const nextEnabled = Boolean(e.target.checked);
    try {
      const res = await fetch("/api/dashboard/trace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: nextEnabled }),
      }).then((r) => r.json());
      if (res && typeof res.enabled === "boolean") {
        auditModalData.trace = res;
        renderAuditModalBody();
        toast(res.enabled ? "✓ 已开启传输层诊断（实时生效，无需重启）" : "已关闭传输层诊断");
      }
    } catch (err) {
      e.target.checked = !nextEnabled;
      toast("切换传输层诊断开关失败：" + (err?.message || ""));
    }
  });
  document.getElementById("btnAuditModalTogglePause")?.addEventListener("click", async () => {
    const nextPaused = !Boolean(auditModalData.control?.paused);
    try {
      const res = await fetch("/api/dashboard/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paused: nextPaused, reason: nextPaused ? "Paused from in-app audit modal" : "" }),
      }).then((r) => r.json());
      if (res) {
        auditModalData.control = res;
        renderAuditModalControl();
        window.__COOPERATION_HUD__?.refreshToolsAndControl?.();
        toast(nextPaused ? "已暂停所有写入与执行工具" : "已恢复写入与执行控制");
      }
    } catch (err) {
      toast("切换安全控制状态失败：" + (err?.message || ""));
    }
  });

  async function refreshAll() {
    await Promise.allSettled([
      refreshMcpIdentity(),
      refreshTunnelStatus({ probe: true, force: true }),
      refreshPinStatus(),
      refreshResearchJobs(),
      refreshToolCatalog(),
      window.__COOPERATION_HUD__?.refreshToolsAndControl?.(),
    ]);
    updateMcpTabBadge();
  }

  // Wire into Cooperation SSE and MCP Tab
  const prevSse = window.__onCooperationSseEvent;
  window.__onCooperationSseEvent = (evtName, payload) => {
    if (typeof prevSse === "function") {
      try { prevSse(evtName, payload); } catch {}
    }
    if (evtName === "control_state" && payload?.control) {
      applyMcpIdentityUi(payload.control);
    } else if (evtName === "pin_state") {
      pinState = payload;
      renderPinBanner();
      renderPinSettings();
      updateMcpTabBadge();
    } else if (evtName === "pin_approval_required") {
      refreshPinStatus().then(updateMcpTabBadge);
    } else if (evtName === "tunnel_updated") {
      const prevStarting = Boolean(tunnelState?.starting);
      const prevLocal = tunnelState?.local_mcp || null;
      tunnelState = payload?.local_mcp ? payload : { ...payload, ...(prevLocal ? { local_mcp: prevLocal } : {}) };
      // Preserve active user typing in the tunnel URL editor across background watchdog SSE pushes
      const activeEl = document.activeElement;
      const isTypingTunnel = tunnelUrlEditing && activeEl && activeEl.id === "tunnelFullUrlInput";
      if (!isTypingTunnel) {
        renderTunnelSelector();
      }
      renderMcpStatusPill();
      const sh = payload?.self_heal;
      if (sh && sh.message && sh.at && sh.at !== lastToastedSelfHealAt) {
        lastToastedSelfHealAt = sh.at;
        if (sh.status === "recovered") {
          toast("✓ " + sh.message);
        } else {
          toast(sh.message);
        }
      } else if (payload?.last_error) {
        toast("隧道异常：" + payload.last_error);
      } else if (prevStarting && !payload?.starting && payload?.mcp_url) {
        toast("✓ 隧道已就绪：" + payload.mcp_url);
        setTimeout(() => {
          refreshTunnelStatus({ probe: true, force: true });
        }, 350);
      }
    } else if (evtName === "component_updated" && payload?.component === "tailscale-helper") {
      embeddedTsState = payload;
      notifyEmbeddedTsSync();
      const activeEl = document.activeElement;
      const isTypingTunnel = tunnelUrlEditing && activeEl && activeEl.id === "tunnelFullUrlInput";
      if (!isTypingTunnel) {
        renderTunnelSelector();
      }
    } else if (evtName === "schema_status_updated") {
      refreshMcpSchemaStatus();
    } else if (evtName === "mcp_hub_updated") {
      if (payload && Array.isArray(payload.servers)) {
        renderExternalMcpHubView(payload);
      } else {
        refreshExternalMcpHub();
      }
    } else if (evtName === "tool_event" && payload?.status && payload.status !== "running") {
      scheduleSessionBudgetRefresh(1500);
    } else if (evtName === "session_budget_reset") {
      boundaryHintState.visible = false;
      if (payload && typeof payload === "object") {
        latestSessionBudgetStats = { ...(latestSessionBudgetStats || {}), ...payload };
      }
      renderSessionContinueHint();
      renderMcpSegmentStatsLine();
    } else if (evtName === "session_boundary_remind" && payload) {
      if (quotaSaverControlState.handoffMode === "remind") {
        boundaryHintState = {
          visible: true,
          noProgressSignal: Boolean(payload.no_progress_signal),
          segmentId: String(payload.segment_id || ""),
        };
        renderSessionContinueHint();
      }
    } else if (evtName === "session_boundary_snoozed") {
      boundaryHintState.visible = false;
      renderSessionContinueHint();
    } else if (evtName === "session_segment_handoff" && payload) {
      boundaryHintState.visible = false;
      autoContinueNoticeState = {
        visible: true,
        previousSession: payload.previous_session || null,
      };
      renderSessionContinueHint();
      refreshSessionBudgetStats();
    } else if (evtName === "session_budget_warn") {
      // Mid-task warnings are disabled; only update passive MCP stats line
      if (payload && typeof payload === "object") {
        latestSessionBudgetStats = { ...(latestSessionBudgetStats || {}), ...payload };
        renderMcpSegmentStatsLine();
      }
    } else if (evtName === "research_job") {
      refreshResearchJobs();
    } else if (evtName === "quota_updated" || evtName === "providers_updated") {
      if (localAgentsLastData) renderLocalAgentsView(localAgentsLastData);
    }
  };

  document.getElementById("btnRefreshMcpTab")?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    refreshAll();
  });

  window.__COOPERATION_OPS__ = {
    refreshAll,
    refreshMcpIdentity,
    refreshTunnelStatus,
    refreshPinStatus,
    refreshResearchJobs,
    refreshToolCatalog,
    refreshSessionBudgetStats,
    evaluateSessionBoundary,
    performSegmentHandoff,
    getQuotaSaverControlState: () => ({ ...quotaSaverControlState }),
    refreshAgentQuotaBadges: () => {
      if (localAgentsLastData) renderLocalAgentsView(localAgentsLastData);
    },
    openAuditModal,
    onSseStateChanged: (connected) => {
      sseConnectedState = Boolean(connected);
      renderMcpStatusPill();
    },
  };

  // ===== 6. MCP FOLD DRAG-TO-REORDER (PERSISTED IN LOCALSTORAGE) =====
  const MCP_FOLD_ORDER_KEY = "cooperation_mcp_fold_order_v1";

  function applySavedMcpFoldOrder(container) {
    if (!container) return;
    let saved = [];
    try {
      const parsed = JSON.parse(localStorage.getItem(MCP_FOLD_ORDER_KEY) || "[]");
      if (Array.isArray(parsed)) saved = parsed.filter((x) => typeof x === "string" && x);
    } catch {}
    if (!saved.length) return;
    const folds = Array.from(container.querySelectorAll(":scope > details.mcp-fold[id]"));
    const byId = new Map(folds.map((el) => [el.id, el]));
    const ordered = [];
    for (const id of saved) {
      const el = byId.get(id);
      if (el) {
        ordered.push(el);
        byId.delete(id);
      }
    }
    for (const el of byId.values()) ordered.push(el);
    for (const el of ordered) container.appendChild(el);
  }

  function saveMcpFoldOrder(container) {
    if (!container) return;
    const ids = Array.from(container.querySelectorAll(":scope > details.mcp-fold[id]")).map((el) => el.id);
    try {
      localStorage.setItem(MCP_FOLD_ORDER_KEY, JSON.stringify(ids));
    } catch {}
  }

  function initMcpFoldSorting() {
    const container = document.getElementById("view-mcp");
    if (!container || container.dataset.foldSortInit === "1") return;
    container.dataset.foldSortInit = "1";

    applySavedMcpFoldOrder(container);

    let draggingFold = null;
    const clearDragMarkers = () => {
      container.querySelectorAll(":scope > details.mcp-fold").forEach((el) => {
        el.classList.remove("is-dragging", "is-drag-over-top", "is-drag-over-bottom");
      });
    };

    const folds = Array.from(container.querySelectorAll(":scope > details.mcp-fold[id]"));
    for (const fold of folds) {
      const summary = fold.querySelector(":scope > summary.settings-advanced-summary");
      if (!summary) continue;

      if (!summary.querySelector(".mcp-fold-drag-handle")) {
        const handle = document.createElement("span");
        handle.className = "mcp-fold-drag-handle";
        handle.setAttribute("aria-hidden", "true");
        handle.title = "按住拖动调整顺序";
        handle.textContent = "⋮⋮";
        summary.appendChild(handle);
      }

      summary.setAttribute("draggable", "true");
      summary.addEventListener("dragstart", (e) => {
        draggingFold = fold;
        fold.classList.add("is-dragging");
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          try { e.dataTransfer.setData("text/plain", fold.id); } catch {}
        }
      });
      summary.addEventListener("dragend", () => {
        draggingFold = null;
        clearDragMarkers();
      });

      fold.addEventListener("dragover", (e) => {
        if (!draggingFold || draggingFold === fold) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        const rect = fold.getBoundingClientRect();
        const isTopHalf = e.clientY < rect.top + rect.height / 2;
        fold.classList.toggle("is-drag-over-top", isTopHalf);
        fold.classList.toggle("is-drag-over-bottom", !isTopHalf);
      });

      fold.addEventListener("dragleave", (e) => {
        if (!fold.contains(e.relatedTarget)) {
          fold.classList.remove("is-drag-over-top", "is-drag-over-bottom");
        }
      });

      fold.addEventListener("drop", (e) => {
        if (!draggingFold || draggingFold === fold) return;
        e.preventDefault();
        const rect = fold.getBoundingClientRect();
        const isTopHalf = e.clientY < rect.top + rect.height / 2;
        if (isTopHalf) {
          container.insertBefore(draggingFold, fold);
        } else {
          container.insertBefore(draggingFold, fold.nextSibling);
        }
        clearDragMarkers();
        saveMcpFoldOrder(container);
        draggingFold = null;
      });
    }
  }

  // 静态分组布局，不再提供拖拽排序（去掉六点手柄）

  // Initial lightweight checks
  setTimeout(() => {
    renderMcpStatusPill();
    refreshMcpIdentity();
    refreshSessionBudgetStats();
    refreshTunnelStatus({ probe: true });
    refreshPinStatus().then(updateMcpTabBadge);
    refreshResearchJobs();
    refreshToolCatalog();
  }, 800);

  // Periodically refresh Web Extension online/offline state & dual-port session budget while panel is visible
  let budgetPollTick = 0;
  setInterval(() => {
    if (document.visibilityState === "hidden") return;
    const mcpPanelActive = document.getElementById("tab-mcp")?.classList.contains("active");
    if (mcpPanelActive || researchState?.web_bridge?.online) {
      refreshResearchJobs();
    }
    budgetPollTick += 1;
    if (budgetPollTick % 3 === 0 && window.__MCP_ENABLED__ !== false) {
      refreshSessionBudgetStats();
    }
  }, 6000);
})();
