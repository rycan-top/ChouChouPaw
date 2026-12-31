// Cooperation Panel client script part: multi-provider quota panel (Magpie-aligned).
// Concatenated verbatim inside a single <script> by web_html.js; order matters (after core).
export const CLIENT_SCRIPT_PART = `
  // ===== MULTI-PROVIDER QUOTA PANEL (MAGPIE-ALIGNED CARDS, TABLE, PACE, TREND & DRAWER) =====
  let provCfg = null, provDrawerOpen = false, provDrawerClosing = false, provScanLoading = false;
  let provDiscovery = null;
  let provDiscoverySettings = { enabled: true, ignoredFingerprints: [] };
  let provChannelSwitches = null;
  const PROV_UNOFFICIAL_RISK_COPY = "通过本机登录凭据调用厂商未公开接口，接口可能变更，账号风险自担；凭据仅在本机使用、不上传。";
  function provCanonicalSwitchPair(pid, accountId = "") {
    const cleanPid = String(pid || "").trim().toLowerCase();
    const cleanAid = String(accountId || "").trim();
    return { pid: cleanPid, aid: cleanAid };
  }
  function provSharedSwitchSiblings(pid) {
    const cleanPid = String(pid || "").trim().toLowerCase();
    if (cleanPid === "zcode") return ["zhipu-coding"];
    if (cleanPid === "zhipu-coding") return ["zcode"];
    return [];
  }
  function provIsAccountChannelEnabled(pid, accountId = "") {
    const cleanPid = String(pid || "").trim().toLowerCase();
    const cleanAid = String(accountId || "").trim();
    const canon = provCanonicalSwitchPair(cleanPid, cleanAid);
    const acctMap = provChannelSwitches?.accountSwitches;
    if (acctMap && typeof acctMap === "object") {
      if (canon.aid && Object.prototype.hasOwnProperty.call(acctMap, canon.pid + ":" + canon.aid)) {
        return Boolean(acctMap[canon.pid + ":" + canon.aid]);
      }
      if (cleanAid && Object.prototype.hasOwnProperty.call(acctMap, cleanPid + ":" + cleanAid)) {
        return Boolean(acctMap[cleanPid + ":" + cleanAid]);
      }
      if (Object.prototype.hasOwnProperty.call(acctMap, canon.pid + ":*")) {
        return Boolean(acctMap[canon.pid + ":*"]);
      }
      if (Object.prototype.hasOwnProperty.call(acctMap, cleanPid + ":*")) {
        return Boolean(acctMap[cleanPid + ":*"]);
      }
      if (cleanAid) {
        const item = (Array.isArray(provChannelSwitches?.items) ? provChannelSwitches.items : [])
          .find((x) => x.providerId === cleanPid || x.providerId === canon.pid);
        return item ? Boolean(item.defaultEnabled) : false;
      }
    }
    const item = (Array.isArray(provChannelSwitches?.items) ? provChannelSwitches.items : [])
      .find((x) => x.providerId === cleanPid || x.providerId === canon.pid);
    return item ? Boolean(item.enabled) : false;
  }
  function provIsUnofficialToggleable(pid, acct = null) {
    const cleanPid = String(pid || "").trim().toLowerCase();
    if (!cleanPid) return false;
    if ((cleanPid === "zcode" || cleanPid === "zhipu-coding" || cleanPid === "kimi-code" || cleanPid === "kimi-code-intl" || cleanPid === "minimax-plan" || cleanPid === "minimax-plan-intl") && acct?.hasKey) return false;
    if ((cleanPid === "workbuddy" || cleanPid === "workbuddy-intl") && Boolean(acct?.workbuddySync) && !acct?.hasKey) return false;
    const items = Array.isArray(provChannelSwitches?.items) ? provChannelSwitches.items : [];
    if (items.length) return items.some((x) => x.providerId === cleanPid);
    return PROV_UNOFFICIAL_IDS.has(cleanPid);
  }
  function provEnsureProviderVisibleOnQuota(pid, opts = {}) {
    const cleanPid = String(pid || "").trim();
    if (!cleanPid || !provCfg || !Array.isArray(provCfg.providers)) return { provider: null, changed: false };
    let target = provCfg.providers.find((x) => x && x.id === cleanPid) || null;
    let changed = false;
    if (!target) {
      const ex = (Array.isArray(provCfg.extraPresets) ? provCfg.extraPresets : []).find((e) => e && e.id === cleanPid)
        || (Array.isArray(provCfg.presets) ? provCfg.presets : []).find((e) => e && e.id === cleanPid)
        || null;
      const resolved = provResolveProviderForPanel(cleanPid);
      const matched = opts.matchedExisting || null;
      const initAcctId = matched?.accountId || (cleanPid + "-main");
      const initLabel = matched?.identityLabel || "主账号";
      const initPlan = matched?.plan || (cleanPid === "muse" ? "免费版" : "");
      target = {
        ...(ex || {
          id: cleanPid,
          name: resolved?.name || cleanPid,
          adapter: resolved?.adapter || "local_auto",
          baseUrl: resolved?.baseUrl || "",
          ...(resolved?.brand ? { brand: resolved.brand } : {}),
          ...(resolved?.region ? { region: resolved.region } : {}),
        }),
        enabled: true,
        order: provCfg.providers.length + 1,
        activeAccountId: initAcctId,
        accounts: [{
          id: initAcctId,
          label: initLabel,
          plan: initPlan,
          authRef: "keychain:quota:" + initAcctId,
          ...(matched?.candidateId ? { fingerprint: matched.candidateId } : {}),
          ...(matched?.slotRef ? { slotRef: matched.slotRef } : {}),
        }],
      };
      provCfg.providers.push(target);
      changed = true;
    } else if (target.enabled !== true) {
      target.enabled = true;
      changed = true;
    }
    const bDef = provFindBrandDef(target.brand || target.id);
    if (bDef && provBrandActiveTab[bDef.brand] !== target.id) {
      provBrandActiveTab[bDef.brand] = target.id;
      provSaveBrandTabs();
    }
    provExpandedOverrides.set(target.id, true);
    provSaveExpandedOverrides();
    return { provider: target, changed };
  }

  window.__gcToggleUnofficialChannel = async (pid, on, el, accountId = "") => {
    const cleanPid = String(pid || "").trim().toLowerCase();
    const pObj = provExternalProviders().find(x => x.id === cleanPid);
    const cleanAid = String(accountId || pObj?.activeAccountId || pObj?.accounts?.[0]?.id || (cleanPid ? cleanPid + "-main" : "")).trim();
    try {
      const res = await api("/api/cooperation/quota/channel-switches", {
        method: "POST",
        body: JSON.stringify({ providerId: cleanPid, accountId: cleanAid, enabled: Boolean(on) }),
      });
      if (res?.channelSwitches) provChannelSwitches = res.channelSwitches;
      const affectedPids = [cleanPid, ...provSharedSwitchSiblings(cleanPid)];
      if (on) {
        const { changed: enabledChanged } = provEnsureProviderVisibleOnQuota(cleanPid);
        if (enabledChanged) await provSave();
      } else {
        let snapTouched = false;
        for (const tPid of affectedPids) {
          const tObj = provExternalProviders().find((x) => x.id === tPid);
          const tAid = tPid === cleanPid
            ? cleanAid
            : String(tObj?.activeAccountId || tObj?.accounts?.[0]?.id || (tPid + "-main")).trim();
          if (!tObj || !tAid) continue;
          const k = tPid + ":" + tAid;
          const prev = provSnapCache[k];
          const recHit = Array.isArray(res?.records)
            ? res.records.find((r) => r.providerId === tPid && r.accountId === tAid)
            : null;
          if (prev) {
            const keepBailianKeyStatus = tPid === "bailian-api" && prev.keyConnected;
            provSnapCache[k] = {
              ...prev,
              ...(keepBailianKeyStatus ? {
                freeTierStatus: "disabled",
                freeTierStale: Boolean(prev.freeTier && prev.freeTier.totalModels > 0),
                freeTierNote: "非官方通道已关闭，已保留上次同步的免费额度数据。",
              } : {
                status: "disabled",
                errorCode: "channel_disabled",
                stale: Boolean((prev.windows && prev.windows.length) || prev.balance || prev.credits || prev.freeTier || prev.updatedAt),
                note: recHit?.statusMessage || "非官方通道已关闭，已保留上次同步数据。",
              }),
              ...(recHit ? { unifiedRecord: recHit } : {}),
            };
            snapTouched = true;
          }
        }
        if (snapTouched) provSaveLocalCache();
      }
      toast(on ? "✓ 已开启该账号非官方通道（2 倍频率刷新）" : "已关闭该账号非官方通道，已停止请求并保留上次数据");
      provRender();
      if (on) {
        for (const tPid of affectedPids) {
          const tObj = provExternalProviders().find((x) => x.id === tPid);
          if (tPid === cleanPid || tObj?.enabled) {
            await provFetchOne(tPid, true);
          }
        }
      }
    } catch (err) {
      if (el) el.checked = !on;
      toast("保存失败：" + (err?.message || err));
    }
  };
  let provDiscoverySelected = new Set();
  let provAutoOpenedDiscoveryOnce = false;
  let provDrawerScrollToDiscovery = false;
  let provDrawerScrollToSettings = false;
  let provDrawerExpandAutoDisc = false;
  let provDrawerExpandRefresh = false;
  let provQuotaRefreshSecUi = (() => {
    try {
      const n = Math.round(Number(localStorage.getItem("gc_quota_refresh_sec")));
      return Number.isFinite(n) && n >= 30 && n <= 3600 ? n : 180;
    } catch { return 180; }
  })();
  let provQuotaRefreshEnabledUi = (() => {
    try {
      const raw = localStorage.getItem("gc_quota_refresh_sec");
      return raw === "0" ? false : true;
    } catch { return true; }
  })();
  window.__gcSyncQuotaRefreshUi = (sec, enabled) => {
    const n = Math.round(Number(sec));
    if (Number.isFinite(n) && n >= 30 && n <= 3600) provQuotaRefreshSecUi = n;
    if (enabled !== undefined) provQuotaRefreshEnabledUi = Boolean(enabled);
    const inp = document.getElementById("inpProvDrawerRefreshSec");
    if (inp && document.activeElement !== inp) inp.value = String(provQuotaRefreshSecUi);
    const chk = document.getElementById("chkProvDrawerRefreshEnabled");
    if (chk) chk.checked = provQuotaRefreshEnabledUi;
  };
  let provAddModalOpen = false;
  let provAddModalStep = 1; // 1 = choose preset, 2 = paste key or subscription account
  let provAddModalAuthMode = "api_key"; // "api_key" | "account"
  let provAddModalQuery = "";
  let provAddModalPreset = null;
  let provAddModalSubmitting = false;
  let provAddModalRegionChoice = null; // { brand, brandName, choices, key, label } when auto-detect needs 1-time user pick
  let provAddModalScanning = false;
  let provAddModalScanError = "";
  let provAddModalSelectedCands = new Set();
  let provDrawerQuery = "";
  let provVendorModalId = ""; // unified per-vendor modal id
  let provVendorRegion = ""; // 国内 / 国际 segment in vendor modal ("" = auto)
  let provVendorSelectedLineKey = ""; // "" = Level 1 (dual-region picker), non-empty = Level 2 (product credential page)
  let provVendorAuthMode = ""; // "account" | "api_key" ("" = auto)
  let provVendorKeyLinePid = ""; // selected API key line when vendor has >1 incompatible key types (e.g. zhipu/minimax)
  let provVendorKeySubmitting = false;
  let provVendorTestState = null; // { testing, ok, note, pid }
  let provVendorAddingSecondLocal = false;
  let provVendorRegionChoice = null; // { brand, brandName, choices, key, pid }
  let provDetailDrawerPid = ""; // state-layer right-side detail drawer target (never mutates list scroll)
  let provAlertModalPid = ""; // lightweight card-level usage alert modal
  let provBailianCliProbe = null;
  let provBailianCliProbing = false;
  let provBailianCliProbeErr = "";
  async function provRefreshBailianCliStatus({ force = false } = {}) {
    if (provBailianCliProbing) return;
    if (!force && provBailianCliProbe && (Date.now() - (provBailianCliProbe._at || 0)) < 15000) return;
    provBailianCliProbing = true;
    provBailianCliProbeErr = "";
    if (provVendorModalId === "bailian") provRenderVendorModalOnly();
    else if (provEditModalPid === "bailian-plan" || provEditModalPid === "bailian-intl" || provEditModalPid === "bailian-api") provRender();
    try {
      const res = await api("/api/cooperation/providers/bailian-cli-status");
      provBailianCliProbe = { ...(res || {}), _at: Date.now() };
    } catch (err) {
      provBailianCliProbeErr = String(err?.message || err || "检测失败");
    } finally {
      provBailianCliProbing = false;
      if (provVendorModalId === "bailian") provRenderVendorModalOnly();
      else if (provEditModalPid === "bailian-plan" || provEditModalPid === "bailian-intl" || provEditModalPid === "bailian-api") provRender();
    }
  }
  function provRenderUnofficialRowHtml(pid, acctId, isEnabled, acctDisplay = "") {
    const cleanPid = String(pid || "").trim().toLowerCase();
    const scopeNoteText = cleanPid === "bailian-plan"
      ? "仅控制国内套餐的 bl 本机查额度（与按量免费额度独立）；关闭后停止请求并保留上次快照，不影响按量或国际版。"
      : cleanPid === "bailian-api"
        ? "仅控制国内按量免费额度的 bl 本机查额度（与套餐开关独立）；关闭后停止请求并保留上次快照，官方 API Key 连通检测与模型调用不受影响。"
        : "";
    const scopeNoteHtml = scopeNoteText
      ? '<div class="card-meta" style="font-size:11px;margin-top:3px;">' + esc(scopeNoteText) + '</div>'
      : '';
    return '<div class="prov-edit-sec prov-unofficial-sec" id="provEditUnofficialSec">' +
      '<div class="prov-edit-inline-act">' +
        '<div style="min-width:0;flex:1;padding-right:10px;">' +
          '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
            '<strong>非官方通道</strong>' +
            (acctDisplay ? '<span class="card-meta acct-maskable">· ' + esc(acctDisplay) + '</span>' : '') +
            '<button type="button" class="prov-getkey-link" id="provEditUnofficialRefreshLink" title="非官方通道按 2 倍间隔自动刷新，点击调整">低频刷新 ↗</button>' +
          '</div>' +
          scopeNoteHtml +
          '<details class="prov-inline-help">' +
            '<summary>风险说明 ▸</summary>' +
            '<div class="prov-help-body">' + esc(PROV_UNOFFICIAL_RISK_COPY) + '</div>' +
          '</details>' +
        '</div>' +
        '<label class="hig-switch" aria-label="非官方通道开关">' +
          '<input type="checkbox" id="provEditUnofficialChk"' + (isEnabled ? ' checked' : '') +
          ' data-pid="' + esc(pid) + '" data-aid="' + esc(acctId || "") + '" onchange="window.__gcToggleUnofficialChannel(this.dataset.pid, this.checked, this, this.dataset.aid)" />' +
          '<span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>' +
        '</label>' +
      '</div>' +
    '</div>';
  }
  function provRenderBailianInlineLoginStatusHtml({ showAdoptBtn = false, planConfigured = false, targetPid = "", hasQuotaData = false } = {}) {
    const p = provBailianCliProbe;
    const refreshBtn = '<button type="button" class="btn xs ghost" id="provBailianCliRefreshBtn"' + (provBailianCliProbing ? ' disabled' : '') + '>' + (provBailianCliProbing ? '检测中…' : '↻ 刷新检测') + '</button>';
    const fmtPlanWins = (pl) => {
      if (!pl || !pl.subscribed) return "";
      const wins = Array.isArray(pl.windows) ? pl.windows : [];
      if (!wins.length) return "已订阅";
      return wins.slice(0, 2).map((w) => {
        const rem = Math.max(0, Math.round(100 - (Number(w.usedPercent) || 0)));
        return (w.label || "周期") + " 剩 " + rem + "%";
      }).join(" · ");
    };
    let inner = "";
    if (provBailianCliProbing && !p) {
      inner = '<div class="card-meta" style="font-size:11.5px;">正在检测 bl CLI…</div>';
    } else if (provBailianCliProbeErr && !p) {
      inner = '<div class="card-meta" style="font-size:11.5px;color:var(--danger,#dc2626);">检测失败：' + esc(provBailianCliProbeErr) + '</div>';
    } else if (p && !p.installed) {
      const cmd = p.installCmd || "npm i -g bailian-cli";
      inner =
        '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px;">' +
          '<span class="prov-scan-badge is-warn">未安装 bl CLI</span>' +
          '<span class="card-meta" style="font-size:11px;">安装并登录 bl CLI 后自动读取免费额度与套餐额度</span>' +
        '</div>' +
        '<div class="prov-scan-actions">' +
          '<code class="prov-scan-cmd">' + esc(cmd) + '</code>' +
          '<button type="button" class="btn xs ghost" data-prov-copy-cmd="' + esc(cmd) + '">复制命令</button>' +
        '</div>';
    } else if (p && p.installed && !p.loggedIn) {
      const cmd = p.loginCmd || "bl auth login --oauth";
      inner =
        '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px;">' +
          '<span class="prov-scan-badge is-warn">' + (p.expired ? 'bl 登录已过期' : 'bl 未登录') + '</span>' +
          '<span class="card-meta" style="font-size:11px;">登录后自动读取免费额度与已订阅套餐</span>' +
        '</div>' +
        '<div class="prov-scan-actions">' +
          '<code class="prov-scan-cmd">' + esc(cmd) + '</code>' +
          '<button type="button" class="btn xs ghost" data-prov-copy-cmd="' + esc(cmd) + '">复制命令</button>' +
        '</div>';
    } else if (p && p.installed && p.loggedIn) {
      const cp = p.plans?.codingPlan || { subscribed: false, windows: [] };
      const tp = p.plans?.tokenPlan || { subscribed: false, windows: [] };
      const hasAnyPlan = Boolean(cp.subscribed || tp.subscribed);
      const acctTag = p.accountLabel ? (' · ' + esc(p.accountLabel)) : '';
      const sources = [];
      if (cp.subscribed) sources.push("Coding Plan (" + fmtPlanWins(cp) + ")");
      if (tp.subscribed) sources.push("Token Plan (" + fmtPlanWins(tp) + ")");
      if (targetPid !== "bailian-plan") sources.push("免费额度");
      const isPlanOnlyNotSub = targetPid === "bailian-plan" && !hasAnyPlan;
      const adoptTarget = targetPid || (hasAnyPlan ? "bailian-plan" : "bailian-api");
      let statusActionHtml = "";
      if (showAdoptBtn) {
        if (isPlanOnlyNotSub) {
          statusActionHtml = '<span class="prov-scan-badge is-warn">未开通或查不到</span>';
        } else if (planConfigured && hasQuotaData) {
          statusActionHtml = '<span class="prov-scan-badge is-ok">已接入</span>';
        } else if (planConfigured) {
          statusActionHtml = '<span class="prov-scan-badge">已登录</span>';
        } else {
          statusActionHtml = '<button type="button" class="btn xs primary" data-prov-vendor-bailian-adopt="' + esc(adoptTarget) + '">一键添加</button>';
        }
      }
      inner =
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">' +
          '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
            '<span class="prov-scan-badge is-ok">bl 已登录' + acctTag + '</span>' +
            '<span class="card-meta" style="font-size:11px;">' +
              esc(isPlanOnlyNotSub ? "当前账号未开通 Token / Coding Plan" : ("额度来源：" + (sources.join(" / ") || "本机登录"))) +
            '</span>' +
          '</div>' +
          statusActionHtml +
        '</div>';
    } else {
      inner = '<div class="card-meta" style="font-size:11px;">点击刷新检测本机 bl CLI 登录态与额度来源</div>';
    }
    return '<div class="prov-scan-box prov-scan-box-flat prov-inline-login-strip" id="provBailianCliBox" style="padding:8px 10px;">' +
      '<div class="prov-scan-head" style="margin-bottom:4px;">' +
        '<span class="prov-scan-title">本机登录（bl CLI）</span>' +
        refreshBtn +
      '</div>' +
      inner +
    '</div>';
  }
  function provRenderBailianCliBoxHtml() {
    return provRenderBailianInlineLoginStatusHtml({ showAdoptBtn: false });
  }
  let provBrandActiveTab = (() => {
    try {
      const o = JSON.parse(localStorage.getItem("gc_prov_brand_tabs_v1") || "{}");
      return o && typeof o === "object" ? o : {};
    } catch { return {}; }
  })();
  function provSaveBrandTabs() {
    try { localStorage.setItem("gc_prov_brand_tabs_v1", JSON.stringify(provBrandActiveTab)); } catch {}
  }
  function provDualRegionBrands() {
    return Array.isArray(provCfg?.dualRegionBrands) ? provCfg.dualRegionBrands : [];
  }
  function provFindBrandDef(brandOrPid) {
    const k = String(brandOrPid || "").trim().toLowerCase();
    if (!k) return null;
    for (const b of provDualRegionBrands()) {
      if (b.brand === k || b.cn?.providerId === k || b.intl?.providerId === k) return b;
    }
    return null;
  }
  function provRegionBadgeText(p, brandDef) {
    if (!brandDef || !p) return "";
    const isIntl = p.region === "intl" || p.id === brandDef.intl?.providerId;
    return isIntl ? (brandDef.intl?.badgeLabel || "国际版") : (brandDef.cn?.badgeLabel || "国内版");
  }
  function provGroupEnabledForView(builtinCards, enabledProviders) {
    const brandBuckets = new Map();
    const out = [];
    for (const c of builtinCards) out.push({ id: c.id, kind: "builtin", data: c });
    for (const p of enabledProviders) {
      const bDef = provFindBrandDef(p.brand || p.id);
      if (!bDef) {
        out.push({ id: p.id, kind: "ext", data: p });
        continue;
      }
      let bucket = brandBuckets.get(bDef.brand);
      if (!bucket) {
        bucket = { id: "brand:" + bDef.brand, kind: "brand", brandDef: bDef, ledgers: [] };
        brandBuckets.set(bDef.brand, bucket);
        out.push(bucket);
      }
      bucket.ledgers.push(p);
    }
    // Sort ledgers inside each brand bucket deterministically: CN first, INTL second.
    // Unified rule across ALL dual-region brands (WorkBuddy, ZCode/Z.ai, Kimi, MiniMax, etc.):
    // if one region has real account data and the sibling is only an empty default placeholder,
    // hide the hollow sibling so single-region brands consistently show a single region badge
    // instead of a fake [国内 | 国际] tab.
    for (const b of brandBuckets.values()) {
      if (b.ledgers.length >= 2) {
        const realLedgers = b.ledgers.filter((lp) => provHasRealAccountData(lp));
        if (realLedgers.length >= 1 && realLedgers.length < b.ledgers.length) {
          b.ledgers = realLedgers;
        }
      }
      b.ledgers.sort((a, c) => {
        const ra = (a.region === "intl" || a.id === b.brandDef.intl?.providerId) ? 1 : 0;
        const rc = (c.region === "intl" || c.id === b.brandDef.intl?.providerId) ? 1 : 0;
        return ra - rc;
      });
    }
    return out;
  }
  function provActiveLedgerForBrand(entry) {
    if (!entry || !Array.isArray(entry.ledgers) || !entry.ledgers.length) return null;
    if (entry.ledgers.length === 1) return entry.ledgers[0];
    const savedPid = provBrandActiveTab[entry.brandDef.brand];
    return entry.ledgers.find((x) => x.id === savedPid) || entry.ledgers[0];
  }
  let provEditModalPid = "";
  let provEditModalMode = "edit"; // "edit" | "add"
  let provEditModalAuthMode = "api_key"; // "account" | "api_key"
  let provEditModalReturn = null; // { type: "quota" | "vendor" | "drawer" | "step1", vendorId?, vendorRegion? }
  let provEditModalRegionChoice = null;
  let provEditModalSubmitting = false;
  let provEditModalAddingAcct = false;
  let provEditModalSwitchingLocal = false;
  let provEditAlertDraftPoolKey = "";
  let provEditAlertDraftPct = {};

  function provFindVendorLineMeta(pid) {
    const id = String(pid || "").trim();
    if (!id) return null;
    for (const v of PROV_VENDOR_CATALOG) {
      const line = (v.lines || []).find((l) => l.pid === id);
      if (line) return { vendor: v, line };
    }
    return null;
  }

  function provResolveProviderForPanel(pid, extProviders = null, extraPresets = null) {
    const id = String(pid || "").trim();
    if (!id) return null;
    const extList = Array.isArray(extProviders) ? extProviders : provExternalProviders();
    const existing = extList.find((x) => x && x.id === id);
    if (existing) return existing;
    const extraList = Array.isArray(extraPresets) ? extraPresets : (Array.isArray(provCfg?.extraPresets) ? provCfg.extraPresets : []);
    const presetList = Array.isArray(provCfg?.presets) ? provCfg.presets : [];
    const presetDef = extraList.find((x) => x && x.id === id) || presetList.find((x) => x && x.id === id) || null;
    const vMeta = provFindVendorLineMeta(id);
    const bDef = provFindBrandDef(presetDef?.brand || id);
    const isIntl = Boolean((bDef && bDef.intl?.providerId === id) || /-intl$|^zai$/.test(id) || vMeta?.line?.region === "国际");
    const slot = bDef ? (isIntl ? bDef.intl : bDef.cn) : null;
    const lineName = vMeta?.line?.name || "";
    const vendorName = vMeta?.vendor?.name || "";
    const fallbackName = presetDef?.name || (vendorName && lineName && !lineName.includes(vendorName) ? (vendorName + " " + lineName) : (lineName || id));
    const cap = provAuthCapFor({ id, adapter: presetDef?.adapter, baseUrl: presetDef?.baseUrl || slot?.baseUrl || "" });
    const adapter = presetDef?.adapter || (cap.def === "api_key" ? "balance_api" : "local_auto");
    return {
      id,
      name: fallbackName,
      adapter,
      baseUrl: presetDef?.baseUrl || slot?.baseUrl || "",
      enabled: false,
      activeAccountId: id + "-main",
      accounts: [{ id: id + "-main", label: "主账号", plan: id === "muse" ? "免费版" : "", hasKey: false }],
      ...(bDef ? { brand: bDef.brand, region: isIntl ? "intl" : "cn" } : {}),
      _virtual: true,
    };
  }

  function provOpenAccountPanel(pid, opts = {}) {
    const id = String(pid || "").trim();
    if (!id) return;
    const resolved = provResolveProviderForPanel(id);
    if (!resolved) return;
    const cap = provAuthCapFor(resolved);
    const hasReal = !resolved._virtual && provHasRealAccountData(resolved);
    const mode = opts.mode || (hasReal ? "edit" : "add");
    const acct = (resolved.accounts || []).find((a) => a.id === resolved.activeAccountId) || (resolved.accounts || [])[0] || null;
    let nextAuth = opts.authMode && cap.modes.includes(opts.authMode) ? opts.authMode : "";
    if (!nextAuth) {
      if (hasReal && acct?.hasKey && cap.modes.includes("api_key")) nextAuth = "api_key";
      else nextAuth = cap.def || cap.modes[0] || "api_key";
    }
    provOpenMenuPid = "";
    provOpenAcctPopPid = "";
    provVendorModalId = "";
    provAddModalOpen = false;
    provEditModalPid = id;
    provEditModalMode = mode;
    provEditModalAuthMode = nextAuth;
    provEditModalSubmitting = false;
    provEditModalRegionChoice = null;
    provEditModalAddingAcct = Boolean(opts.focusNewAcct);
    provEditModalSwitchingLocal = false;
    provAddModalScanError = "";
    provAddModalSelectedCands = new Set();
    if (opts.returnTo !== undefined) {
      provEditModalReturn = opts.returnTo;
    } else if (opts.source === "vendor" && opts.vendorId) {
      provEditModalReturn = { type: "vendor", vendorId: opts.vendorId, vendorRegion: opts.vendorRegion || "" };
    } else if (opts.source === "step1") {
      provEditModalReturn = { type: "step1" };
    } else {
      provEditModalReturn = { type: opts.source || "quota" };
    }
    provRender();
    const portalEl = document.getElementById("provDrawerPortal");
    if (id === "bailian-plan" || id === "bailian-intl" || id === "bailian-api") {
      provRefreshBailianCliStatus();
    }
    if (nextAuth === "account") {
      provModalRefreshScan(resolved, { silent: true });
    } else if (opts.focusNewAcct) {
      requestAnimationFrame(() => portalEl?.querySelector("#provEditNewAcctLabel")?.focus());
    } else if (mode === "add") {
      requestAnimationFrame(() => portalEl?.querySelector('[data-prov-key-input="__edit__"]')?.focus());
    }
  }

  function provCloseAccountPanel({ returnToSource = false, fromDone = false } = {}) {
    if (!provEditModalPid) return;
    const closingPid = provEditModalPid;
    const ret = provEditModalReturn;
    provEditModalPid = "";
    provEditModalMode = "edit";
    provEditModalSubmitting = false;
    provEditModalRegionChoice = null;
    provEditModalAddingAcct = false;
    provEditModalSwitchingLocal = false;
    provEditModalReturn = null;
    if (fromDone && closingPid && provCfg) {
      const p = provCfg.providers?.find((x) => x.id === closingPid);
      const acct = p?.accounts?.find((a) => a.id === p.activeAccountId) || p?.accounts?.[0] || null;
      const hasUnoffOn = Boolean(acct && provIsUnofficialToggleable(closingPid, acct) && provIsAccountChannelEnabled(closingPid, acct.id));
      if (p && p.enabled === false && (provHasRealAccountData(p) || hasUnoffOn)) {
        const { changed } = provEnsureProviderVisibleOnQuota(closingPid);
        if (changed) {
          provSave().then(() => provFetchOne(closingPid, true)).catch(() => {});
        }
      }
    }
    if (returnToSource && ret) {
      if (ret.type === "vendor" && ret.vendorId) {
        provVendorModalId = ret.vendorId;
        provVendorRegion = ret.vendorRegion || "";
      } else if (ret.type === "step1") {
        provAddModalOpen = true;
        provAddModalStep = 1;
        provAddModalPreset = null;
      }
    }
    provRender();
  }
  let provImportableItems = null;
  let provImportPanelActive = false;
  let provImportSelected = new Set();
  const provIgnoredImports = new Set((() => {
    try {
      const arr = JSON.parse(localStorage.getItem("gc_prov_ignored_imports_v1") || "[]");
      return Array.isArray(arr) ? arr.map(String) : [];
    } catch { return []; }
  })());
  function provSaveIgnoredImports() {
    try { localStorage.setItem("gc_prov_ignored_imports_v1", JSON.stringify([...provIgnoredImports])); } catch {}
  }
  let provDiscExpandedSet = new Set();
  let provNewAdapterVal = "manual";
  let provMuseAutoSynced = false;
  let provAutoRefreshing = false;
  let provManualRefreshing = false;
  const provRefreshingPids = new Set();
  let provLastRefreshAt = 0;
  let provViewMode = localStorage.getItem("gc_prov_view_mode") || "cards"; // "cards" | "table"
  let provCardStyle = localStorage.getItem("gc_prov_card_style") || "rings"; // "rings" (collapsed rings) | "bars" (expanded bars)
  let provTrendRange = localStorage.getItem("gc_prov_trend_range") || "cycle"; // "cycle" | "7d" | "30d"
  let provMaskAccounts = localStorage.getItem("gc_prov_mask_acct") === "1";
  const PROV_BUILTIN_VIS_KEY = "gc_builtin_quota_vis_v1";
  let provBuiltinVis = (() => {
    try {
      const raw = JSON.parse(localStorage.getItem(PROV_BUILTIN_VIS_KEY) || "{}");
      return {
        builtin_antigravity: raw?.builtin_antigravity !== false,
        builtin_gemini_app: raw?.builtin_gemini_app !== false,
      };
    } catch {
      return { builtin_antigravity: true, builtin_gemini_app: true };
    }
  })();
  function provIsBuiltinVisible(id) {
    return provBuiltinVis[id] !== false;
  }
  function provSetBuiltinVisible(id, visible) {
    if (id !== "builtin_antigravity" && id !== "builtin_gemini_app") return;
    provBuiltinVis = { ...provBuiltinVis, [id]: Boolean(visible) };
    try { localStorage.setItem(PROV_BUILTIN_VIS_KEY, JSON.stringify(provBuiltinVis)); } catch {}
  }
  let provOrderList = (() => { try { const a = JSON.parse(localStorage.getItem("gc_prov_order_v1") || "[]"); return Array.isArray(a) ? a : []; } catch { return []; } })();
  let provDragId = "";
  function provSaveOrder(ids) {
    provOrderList = ids;
    try { localStorage.setItem("gc_prov_order_v1", JSON.stringify(ids)); } catch {}
  }
  function provSortItems(items) {
    if (!provOrderList.length) return items;
    const rank = new Map(provOrderList.map((id, i) => [id, i]));
    return items.slice().sort((a, b) => {
      const ra = rank.has(a.id) ? rank.get(a.id) : 9999;
      const rb = rank.has(b.id) ? rank.get(b.id) : 9999;
      return ra - rb;
    });
  }
  const PROV_ICO_SWITCH_SVG = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5.5h10M10.5 3 13 5.5 10.5 8M13 10.5H3M5.5 8 3 10.5 5.5 13"/></svg>';
  const PROV_ICO_ADD_SVG = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg>';
  const PROV_ICO_EYE_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.5 8s2.4-4 6.5-4 6.5 4 6.5 4-2.4 4-6.5 4-6.5-4-6.5-4Z"/><circle cx="8" cy="8" r="1.8"/></svg>';
  const PROV_ICO_EYE_OFF_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 2l12 12M6.7 6.7a1.8 1.8 0 0 0 2.6 2.6M4.3 4.3C2.6 5.4 1.5 8 1.5 8s2.4 4 6.5 4c1.3 0 2.5-.4 3.5-1M10.1 4.4A6.7 6.7 0 0 1 14.5 8s-.9 1.6-2.4 2.7"/></svg>';
  function provKeyInputHtml(pid, placeholder) {
    return '<div class="prov-key-input-wrap">' +
      '<input data-prov-key-input="' + esc(pid) + '" type="password" placeholder="' + esc(placeholder) + '" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false">' +
      '<button type="button" class="prov-key-eye-btn" data-prov-toggle-key-vis="' + esc(pid) + '" title="显示 / 隐藏 Key" aria-label="显示 / 隐藏 Key">' + PROV_ICO_EYE_SVG + '</button>' +
    '</div>';
  }
  let provOpenMenuPid = "";
  let provOpenAcctPopPid = "";
  const PROV_PANEL_SYNC_IDS = new Set(["muse", "workbuddy", "workbuddy-intl"]);
  const PROV_UNOFFICIAL_IDS = new Set([
    "openai", "codex", "anthropic", "claude", "github-copilot", "cursor",
    "zhipu-coding", "zcode", "kimi-code", "kimi-code-intl",
    "minimax-plan", "minimax-plan-intl", "windsurf",
    "command-code", "supergrok", "opencode-zen",
    "workbuddy", "workbuddy-intl",
    "bailian-plan", "bailian-api",
    "trae",
  ]);
  const provFreeTierExpandedKeys = new Set();
  const provFreeTierShowInactiveKeys = new Set();
  const provFreeTierShowAllKeys = new Set();
  const provFreeTierInputDraftByKey = Object.create(null);
  let provFreeTierUnitMode = (() => {
    try {
      const v = localStorage.getItem("gc_prov_ft_unit_v1");
      return v === "pct" || v === "token" ? v : "token";
    } catch { return "token"; }
  })();
  function provSetFreeTierUnitMode(mode) {
    provFreeTierUnitMode = mode === "pct" ? "pct" : "token";
    try { localStorage.setItem("gc_prov_ft_unit_v1", provFreeTierUnitMode); } catch {}
  }
  const provFreeTierPinnedByKey = (() => {
    try {
      const raw = JSON.parse(localStorage.getItem("gc_prov_ft_pinned_v1") || "{}");
      if (raw && typeof raw === "object") return raw;
    } catch {}
    return {};
  })();
  function provSaveFreeTierPinned() {
    try { localStorage.setItem("gc_prov_ft_pinned_v1", JSON.stringify(provFreeTierPinnedByKey)); } catch {}
  }
  function provGetFreeTierPinned(key) {
    const arr = provFreeTierPinnedByKey[key];
    return Array.isArray(arr) ? arr.filter((x) => typeof x === "string" && x.trim()) : [];
  }
  function provAddFreeTierPinned(key, rawText) {
    const tokens = String(rawText || "").split(/[,，\\n\\r\\s]+/).map((s) => s.trim()).filter(Boolean);
    if (!tokens.length) return false;
    const cur = provGetFreeTierPinned(key);
    const lowerSet = new Set(cur.map((x) => x.toLowerCase()));
    let changed = false;
    for (const t of tokens) {
      const clean = t.slice(0, 120);
      if (!lowerSet.has(clean.toLowerCase())) {
        cur.push(clean);
        lowerSet.add(clean.toLowerCase());
        changed = true;
      }
    }
    if (changed) {
      provFreeTierPinnedByKey[key] = cur.slice(0, 30);
      provSaveFreeTierPinned();
    }
    return changed;
  }
  function provRemoveFreeTierPinned(key, modelQuery) {
    const cur = provGetFreeTierPinned(key);
    const target = String(modelQuery || "").trim().toLowerCase();
    const next = cur.filter((x) => x.toLowerCase() !== target);
    if (next.length) provFreeTierPinnedByKey[key] = next;
    else delete provFreeTierPinnedByKey[key];
    provSaveFreeTierPinned();
  }
  const PROV_APP_DOWNLOADS = {
    zcode: { appName: "ZCode", url: "https://zcode.bigmodel.cn/", remindText: "安装 ZCode 后可自动显示 GLM 套餐额度" },
    "zhipu-coding": { appName: "ZCode", url: "https://zcode.bigmodel.cn/", remindText: "安装 ZCode 后可自动显示 GLM 套餐额度" },
    cursor: { appName: "Cursor", url: "https://www.cursor.com/", remindText: "安装 Cursor 后可自动显示订阅额度" },
    workbuddy: { appName: "WorkBuddy", url: "https://www.codebuddy.cn/", remindText: "安装 WorkBuddy 后可自动同步套餐与积分" },
    "workbuddy-intl": { appName: "WorkBuddy", url: "https://www.workbuddy.ai/", remindText: "安装 WorkBuddy 后可自动同步套餐与积分" },
    muse: { appName: "Muse", url: "https://muse.ai/", remindText: "安装 Muse 客户端后可同步个人版周额度" },
    kiro: { appName: "Kiro", url: "https://kiro.dev/", remindText: "安装 Kiro 后可自动读取月池积分" },
    qoder: { appName: "Qoder", url: "https://qoder.com/", remindText: "安装 Qoder 后可自动读取套餐额度" },
    amp: { appName: "Amp", url: "https://ampcode.com/", remindText: "安装 Amp CLI 后可自动读取额度" },
    "factory-droid": { appName: "Factory Droid", url: "https://factory.ai/", remindText: "安装 Factory Droid 后可自动读取额度" },
    windsurf: { appName: "Windsurf", url: "https://windsurf.com/", remindText: "安装 Windsurf 后可自动读取订阅额度" },
    "command-code": { appName: "Command Code", url: "https://commandcode.ai/", remindText: "安装 Command Code 后可自动读取额度" },
    trae: { appName: "Trae", url: "https://www.trae.cn/", remindText: "安装 Trae 国内版并登录后可开启非官方通道查询积分" },
  };
  const provDismissedReminds = new Set((() => {
    try {
      const arr = JSON.parse(localStorage.getItem("gc_prov_dismissed_reminds_v1") || "[]");
      return Array.isArray(arr) ? arr.map(String) : [];
    } catch { return []; }
  })());
  function provDismissRemind(id) {
    if (!id) return;
    provDismissedReminds.add(String(id));
    try { localStorage.setItem("gc_prov_dismissed_reminds_v1", JSON.stringify([...provDismissedReminds])); } catch {}
  }
  let provRefreshIntervalMin = (() => {
    try {
      const raw = localStorage.getItem("gc_quota_refresh_sec");
      if (raw !== null) {
        const n = Math.round(Number(raw));
        if (n === 0 || (Number.isFinite(n) && n >= 30 && n <= 3600)) return n;
      }
    } catch {}
    return 180;
  })(); // seconds: 0 = off, 30-3600s (default 180); unofficial = 2x, panel-sync (muse/workbuddy) = 5x
  let provAutoPollTimer = null;
  const provLastAutoPollByKey = Object.create(null);
  try {
    const savedPollTs = JSON.parse(localStorage.getItem("gc_prov_auto_poll_ts_v1") || "{}");
    if (savedPollTs && typeof savedPollTs === "object") {
      for (const [k, v] of Object.entries(savedPollTs)) {
        const ts = Number(v);
        if (Number.isFinite(ts) && ts > 0) provLastAutoPollByKey[k] = ts;
      }
    }
  } catch {}
  function provMarkAutoPoll(k, ts = Date.now()) {
    if (!k) return;
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return;
    provLastAutoPollByKey[k] = n;
    try { localStorage.setItem("gc_prov_auto_poll_ts_v1", JSON.stringify(provLastAutoPollByKey)); } catch {}
  }
  function provGetAutoPollMultiplier(tp, prevSnap) {
    if (!tp) return 1;
    if (PROV_PANEL_SYNC_IDS.has(tp.id) || tp.adapter === "muse_app") return 5;
    if (PROV_UNOFFICIAL_IDS.has(tp.id) || prevSnap?.unifiedRecord?.source === "unofficial" || prevSnap?.source === "unofficial") return 2;
    return 1;
  }
  function provGetLastPollTimestamp(k, ta, prevSnap) {
    const mem = Number(provLastAutoPollByKey[k] || 0);
    if (mem > 0) return mem;
    const candidates = [
      ta?.museSync?.syncedAt,
      ta?.workbuddySync?.syncedAt,
      prevSnap?.updatedAt,
      prevSnap?.fetchedAt,
      prevSnap?.unifiedRecord?.updatedAt,
    ];
    for (const raw of candidates) {
      if (!raw) continue;
      const parsed = typeof raw === "number" ? raw : Date.parse(String(raw));
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    return 0;
  }
  const PROV_WAKE_STALE_MS = 0; // wake uses configured interval below
  const PROV_SYSTEM_WAKE_STALE_MS = 15000;
  const provSnapCache = Object.create(null);
  const provHistCache = Object.create(null);
  const provAddAcctOpenSet = new Set();
  const provKeyEditOpenSet = new Set();
  const provExpandedOverrides = new Map(); // pid -> boolean (overrides global provCardStyle)
  try {
    const savedOverrides = JSON.parse(localStorage.getItem("gc-prov-expanded") || "{}");
    for (const [k, v] of Object.entries(savedOverrides)) provExpandedOverrides.set(k, Boolean(v));
  } catch {}
  function provSaveExpandedOverrides() {
    try { localStorage.setItem("gc-prov-expanded", JSON.stringify(Object.fromEntries(provExpandedOverrides))); } catch {}
  }
  const provMuseWaiters = new Map();
  const provWbWaiters = new Map();
  let provMuseLastError = "";
  let provWorkBuddyLastError = "";

  let provPointerDown = false;
  let provPointerDownTimer = null;
  let provRenderQueued = false;
  let provRenderDeferredForPointer = false;
  function provScheduleRender() {
    if (provPointerDown) {
      provRenderDeferredForPointer = true;
      return;
    }
    if (provRenderQueued) return;
    provRenderQueued = true;
    const scheduleFn = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (fn) => setTimeout(fn, 0);
    scheduleFn(() => {
      provRenderQueued = false;
      if (provPointerDown) {
        provRenderDeferredForPointer = true;
        return;
      }
      if (!provIsUserEditing()) provRender();
    });
  }
  window.__gcProvScheduleRender = provScheduleRender;
  window.__gcProvPointerDown = () => provPointerDown;
  const clearProvPointerDown = () => {
    if (provPointerDownTimer) { clearTimeout(provPointerDownTimer); provPointerDownTimer = null; }
    if (!provPointerDown) return;
    provPointerDown = false;
    if (provRenderDeferredForPointer) {
      provRenderDeferredForPointer = false;
      setTimeout(() => { if (!provPointerDown && !provIsUserEditing()) provRender(); }, 40);
    }
  };
  document.addEventListener?.("pointerdown", () => {
    provPointerDown = true;
    if (provPointerDownTimer) clearTimeout(provPointerDownTimer);
    // Safety auto-clear so dragstart/contextmenu/WKWebView quirks can never leave provPointerDown stuck true
    provPointerDownTimer = setTimeout(clearProvPointerDown, 1500);
  }, true);
  document.addEventListener?.("pointerup", clearProvPointerDown, true);
  document.addEventListener?.("pointercancel", clearProvPointerDown, true);
  document.addEventListener?.("dragstart", clearProvPointerDown, true);
  document.addEventListener?.("dragend", clearProvPointerDown, true);
  document.addEventListener?.("contextmenu", clearProvPointerDown, true);
  document.addEventListener?.("visibilitychange", clearProvPointerDown);
  window.addEventListener?.("blur", clearProvPointerDown);

  function provRenderVendorModalOnly() {
    provRender();
  }

  function provRenderDetailDrawerHtml() {
    if (!provDetailDrawerPid) return "";
    const pid = provDetailDrawerPid;
    const vaultLabel = provCfg?.vaultBackend === "keychain" ? "macOS 钥匙串" : "本机加密文件";
    let title = pid;
    let bodyHtml = "";
    let extraUnoffHtml = "";
    let isBuiltin = pid.startsWith("builtin_");

    // Temporarily force expanded view for this pid ONLY while rendering drawer content
    const hadOverride = provExpandedOverrides.has(pid);
    const prevOverride = provExpandedOverrides.get(pid);
    provExpandedOverrides.set(pid, true);
    try {
      if (isBuiltin) {
        const bCards = provBuildBuiltinCards();
        const item = bCards.find((c) => c.id === pid);
        if (!item) return "";
        title = provCleanCardTitle(item.name || pid, pid);
        bodyHtml = provRenderBuiltinCardHtml(item);
      } else {
        const extProviders = provCfg?.providers || [];
        const p = extProviders.find((x) => x.id === pid);
        if (!p) return "";
        title = provCleanCardTitle(p.name || pid, pid);
        const bDef = provFindBrandDef(pid);
        const brandCtx = bDef ? (() => {
          const ledgers = extProviders.filter((x) => x.enabled && provFindBrandDef(x.id)?.brand === bDef.brand);
          return ledgers.length > 1 ? { brandDef: bDef, ledgers, dragId: "brand:" + bDef.brand } : null;
        })() : null;
        bodyHtml = provRenderCardHtml(p, vaultLabel, brandCtx);
        const acct = p.accounts?.find((a) => a.id === p.activeAccountId) || p.accounts?.[0] || null;
        if (acct && provIsUnofficialToggleable(p.id, acct)) {
          const uOn = provIsAccountChannelEnabled(p.id, acct.id);
          extraUnoffHtml = provRenderUnofficialRowHtml(p.id, acct.id, uOn, provAcctDisplayName(p, acct));
        }
      }
    } finally {
      if (hadOverride) provExpandedOverrides.set(pid, prevOverride);
      else provExpandedOverrides.delete(pid);
    }

    return '<div class="prov-drawer-mask" id="provDetailDrawerMask"></div>' +
      '<aside class="prov-drawer prov-detail-drawer" id="provDetailDrawer" role="dialog" aria-label="' + esc(title) + ' 额度详情">' +
        '<div class="prov-drawer-head">' +
          '<div style="display:flex;align-items:center;gap:8px;min-width:0;">' +
            provBrandIconHtml(pid, title, "sm") +
            '<h3 style="margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(title) + '</h3>' +
          '</div>' +
          '<div class="prov-drawer-head-actions">' +
            '<button type="button" class="btn xs ghost" data-prov-detail-refresh="' + esc(pid) + '">↻ 刷新额度</button>' +
            (isBuiltin
              ? '<button type="button" class="btn xs ghost" data-builtin-manage-acct="1" data-builtin-alert-scope="' + (pid === "builtin_gemini_app" ? "gemini_app" : "antigravity") + '">编辑账号</button>'
              : '<button type="button" class="btn xs ghost" data-prov-open-edit="' + esc(pid) + '">编辑账号</button>') +
            '<button type="button" class="btn xs ghost" id="provDetailDrawerClose" aria-label="关闭">✕</button>' +
          '</div>' +
        '</div>' +
        '<div class="prov-drawer-body">' +
          bodyHtml +
          extraUnoffHtml +
        '</div>' +
      '</aside>';
  }

  function provRenderDetailDrawerOnly() {
    let portal = document.getElementById("provDrawerPortal");
    if (!portal) {
      portal = document.createElement("div");
      portal.id = "provDrawerPortal";
      document.body.appendChild(portal);
    }
    let layer = document.getElementById("provDetailDrawerLayer");
    if (!layer) {
      layer = document.createElement("div");
      layer.id = "provDetailDrawerLayer";
      portal.appendChild(layer);
    }
    layer.innerHTML = provRenderDetailDrawerHtml();
  }

  // Instant root-level click delegation for homepage cards, collapse buttons, Manage Models drawer,
  // and vendor product-line modals: guarantees <1ms response and zero dropped/unresponsive clicks.
  document.addEventListener("click", async (ev) => {
    const drawerBtn = ev.target?.closest?.("#provDrawerBtn");
    if (drawerBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provDrawerClosing = false;
      window.__gcOpenManageModelsDrawer?.();
      return;
    }
    const provCardMenuBtn = ev.target?.closest?.("[data-prov-menu-btn]");
    if (provCardMenuBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const pid = provCardMenuBtn.dataset.provMenuBtn || "";
      if (!pid) return;
      provOpenAcctPopPid = "";
      provOpenMenuPid = provOpenMenuPid === pid ? "" : pid;
      provRender();
      return;
    }
    const provCardAcctPopBtn = ev.target?.closest?.("[data-prov-acct-pop-btn]");
    if (provCardAcctPopBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const pid = provCardAcctPopBtn.dataset.provAcctPopBtn || "";
      if (!pid) return;
      provOpenMenuPid = "";
      provOpenAcctPopPid = provOpenAcctPopPid === pid ? "" : pid;
      provRender();
      return;
    }
    const provCardOpenEditBtn = ev.target?.closest?.("[data-prov-open-edit]");
    if (provCardOpenEditBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const pid = provCardOpenEditBtn.dataset.provOpenEdit || "";
      provOpenMenuPid = "";
      provOpenAcctPopPid = "";
      if (pid) provOpenAccountPanel(pid, { mode: "edit", source: "quota" });
      return;
    }
    const provBuiltinEditAcctBtn = ev.target?.closest?.("[data-builtin-edit-acct]");
    if (provBuiltinEditAcctBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provOpenMenuPid = "";
      provOpenAcctPopPid = "";
      provRender();
      const targetId = provBuiltinEditAcctBtn.dataset.builtinEditAcct || "";
      const scope = provBuiltinEditAcctBtn.dataset.builtinAlertScope || "";
      if (typeof window.__gcOpenQuotaAccountManager === "function") {
        window.__gcOpenQuotaAccountManager(targetId, scope);
      }
      return;
    }
    const provBuiltinManageAcctBtn = ev.target?.closest?.("[data-builtin-manage-acct]");
    if (provBuiltinManageAcctBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provOpenMenuPid = "";
      provOpenAcctPopPid = "";
      provRender();
      const scope = provBuiltinManageAcctBtn.dataset.builtinAlertScope || "";
      if (typeof window.__gcOpenQuotaAccountManager === "function") {
        window.__gcOpenQuotaAccountManager("", scope);
      }
      return;
    }
    const provBuiltinHideBtn = ev.target?.closest?.("[data-builtin-hide]");
    if (provBuiltinHideBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const bid = provBuiltinHideBtn.dataset.builtinHide || "";
      if (!bid) return;
      provSetBuiltinVisible(bid, false);
      provOpenMenuPid = "";
      provRender();
      toast("已从面板隐藏");
      return;
    }
    const provCardHideBtn = ev.target?.closest?.("[data-prov-hide]");
    if (provCardHideBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const pid = provCardHideBtn.dataset.provHide || "";
      const t = provCfg?.providers?.find(y => y.id === pid);
      if (t) { t.enabled = false; provOpenMenuPid = ""; await provSave(); }
      return;
    }
    const collapseHead = ev.target?.closest?.("[data-prov-collapse-head]");
    if (collapseHead) {
      if (ev.target?.closest?.('button, a, input, select, .prov-menu-wrap, [data-stop-toggle="1"], [data-prov-brand-tab]')) return;
      ev.preventDefault();
      ev.stopPropagation();
      const pid = collapseHead.dataset.provCollapseHead;
      if (!pid) return;
      provOpenMenuPid = "";
      provOpenAcctPopPid = "";
      provExpandedOverrides.set(pid, !provIsCardExpanded(pid));
      provSaveExpandedOverrides();
      provRender();
      return;
    }
    const openVendorBtn = ev.target?.closest?.("[data-prov-open-vendor]");
    if (openVendorBtn) {
      if (ev.target?.closest?.("[data-stop-vendor]")) return;
      ev.preventDefault();
      ev.stopPropagation();
      let vid = openVendorBtn.dataset.provOpenVendor || "";
      if (!vid) return;
      provVendorModalId = vid;
      provVendorRegion = openVendorBtn.dataset.provOpenRegion || "";
      provVendorSelectedLineKey = openVendorBtn.dataset.provOpenLine || "";
      provVendorAuthMode = "";
      provVendorKeyLinePid = "";
      provVendorTestState = null;
      provVendorAddingSecondLocal = false;
      provVendorRegionChoice = null;
      provAddModalScanError = "";
      provRenderVendorModalOnly();
      const vDef = PROV_VENDOR_CATALOG.find((v) => v.id === vid);
      const vRegions = [...new Set((vDef?.lines || []).map((l) => l.region).filter(Boolean))];
      const isDirectL2 = vRegions.length <= 1 || Boolean(provVendorSelectedLineKey);
      if (isDirectL2) {
        if (vid === "bailian") {
          provRefreshBailianCliStatus();
        } else {
          const firstLogin = vDef?.lines?.find((l) => !l.isBuiltin && !l.unavailable && l.authMode === "account");
          if (firstLogin) provModalRefreshScan({ id: firstLogin.pid, name: vDef.name }, { silent: true });
        }
      }
      return;
    }
    const l1PickBtn = ev.target?.closest?.("[data-prov-l1-pick]");
    if (l1PickBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const lineKey = l1PickBtn.dataset.provL1Pick || "";
      if (!lineKey) return;
      provVendorSelectedLineKey = lineKey;
      provVendorAuthMode = "";
      provVendorKeyLinePid = "";
      provVendorTestState = null;
      provVendorAddingSecondLocal = false;
      provVendorRegionChoice = null;
      provRenderVendorModalOnly();
      const vDef = PROV_VENDOR_CATALOG.find((v) => v.id === provVendorModalId);
      const picked = vDef?.lines?.find((l) => (l.productKey || l.pid) === lineKey);
      if (provVendorModalId === "bailian" && picked && picked.region === "国内") {
        provRefreshBailianCliStatus();
      } else if (picked && !picked.isBuiltin && !picked.unavailable && picked.authMode === "account") {
        provModalRefreshScan({ id: picked.pid, name: picked.name || vDef.name }, { silent: true });
      }
      return;
    }
    const vendorBackBtn = ev.target?.closest?.("#provVendorBackBtn");
    if (vendorBackBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provVendorSelectedLineKey = "";
      provVendorAuthMode = "";
      provVendorTestState = null;
      provVendorAddingSecondLocal = false;
      provVendorRegionChoice = null;
      provRenderVendorModalOnly();
      return;
    }
    const vendorAddSecondBtn = ev.target?.closest?.("[data-prov-vendor-add-second-local]");
    if (vendorAddSecondBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provVendorAddingSecondLocal = !provVendorAddingSecondLocal;
      provRenderVendorModalOnly();
      return;
    }
    const vendorTestKeyBtn = ev.target?.closest?.("#provVendorTestKeyBtn");
    if (vendorTestKeyBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const portalEl = document.getElementById("provDrawerPortal");
      const pid = vendorTestKeyBtn.dataset.provVendorKeyPid || "";
      const key = (portalEl?.querySelector('[data-prov-key-input="__vendor_key__"]')?.value || "").trim();
      if (!pid || !key) {
        toast("请先粘贴 API Key");
        portalEl?.querySelector('[data-prov-key-input="__vendor_key__"]')?.focus();
        return;
      }
      const extraIds = {};
      const gVal = (portalEl?.querySelector('#provExtraGroupId')?.value || "").trim();
      const oVal = (portalEl?.querySelector('#provExtraOrgId')?.value || "").trim();
      const pVal = (portalEl?.querySelector('#provExtraProjectId')?.value || "").trim();
      if (gVal) extraIds.groupId = gVal;
      if (oVal) extraIds.orgId = oVal;
      if (pVal) extraIds.projectId = pVal;
      provVendorTestState = { testing: true, ok: null, note: "正在测试连接…", pid };
      provRenderVendorModalOnly();
      try {
        const bDef = provFindBrandDef(pid);
        const r = await api("/api/cooperation/providers/test-key", {
          method: "POST",
          body: JSON.stringify({
            providerId: pid,
            ...(bDef ? { brand: bDef.brand } : {}),
            key,
            ...(Object.keys(extraIds).length ? { extraIds } : {}),
          }),
        });
        provVendorTestState = { testing: false, ok: Boolean(r?.ok), note: r?.note || r?.error || (r?.ok ? "连接成功" : "连接失败"), pid };
      } catch (err) {
        provVendorTestState = { testing: false, ok: false, note: String(err?.message || err || "测试失败"), pid };
      }
      provRenderVendorModalOnly();
      return;
    }
    const vendorReuseKeyBtn = ev.target?.closest?.("[data-prov-vendor-reuse-key]");
    if (vendorReuseKeyBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      if (provVendorKeySubmitting) return;
      const targetPid = vendorReuseKeyBtn.dataset.provVendorReuseKey || "";
      const fromPid = vendorReuseKeyBtn.dataset.provReuseFromPid || "";
      const fromAid = vendorReuseKeyBtn.dataset.provReuseFromAid || "";
      if (!targetPid || !fromPid) return;
      provVendorKeySubmitting = true;
      provRenderVendorModalOnly();
      try {
        const r = await api("/api/cooperation/providers/quick-add-key", {
          method: "POST",
          body: JSON.stringify({
            providerId: targetPid,
            reuseFromProviderId: fromPid,
            reuseFromAccountId: fromAid,
          }),
        });
        const finalPid = r?.providerId || targetPid;
        if (r?.config) provCfg = r.config;
        if (r?.snapshot && r?.accountId) provSnapCache[finalPid + ":" + r.accountId] = r.snapshot;
        if (Array.isArray(r?.history) && r?.accountId) provHistCache[finalPid + ":" + r.accountId] = r.history;
        const bDef = provFindBrandDef(finalPid);
        if (bDef) { provBrandActiveTab[bDef.brand] = finalPid; provSaveBrandTabs(); }
        provVendorKeySubmitting = false;
        provSaveLocalCache();
        toast("✓ 已复用已保存的 Key 并查询额度");
        provRender();
      } catch (err) {
        provVendorKeySubmitting = false;
        toast("复用失败：" + (err?.message || err));
        provRenderVendorModalOnly();
      }
      return;
    }
    const vendorAuthBtn = ev.target?.closest?.("[data-prov-vendor-auth]");
    if (vendorAuthBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const nextAuth = vendorAuthBtn.dataset.provVendorAuth || "";
      if (nextAuth === "account" || nextAuth === "api_key") {
        provVendorAuthMode = nextAuth;
        provVendorRegionChoice = null;
        provRenderVendorModalOnly();
        if (nextAuth === "account" && provVendorModalId && provVendorModalId !== "bailian") {
          const vDef = PROV_VENDOR_CATALOG.find((v) => v.id === provVendorModalId);
          const firstLogin = vDef?.lines?.find((l) => !l.isBuiltin && !l.unavailable && l.authMode === "account");
          if (firstLogin) provModalRefreshScan({ id: firstLogin.pid, name: vDef.name }, { silent: true });
        }
      }
      return;
    }
    const vendorKeyLineBtn = ev.target?.closest?.("[data-prov-vendor-key-line]");
    if (vendorKeyLineBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provVendorKeyLinePid = vendorKeyLineBtn.dataset.provVendorKeyLine || "";
      provVendorRegionChoice = null;
      provRenderVendorModalOnly();
      return;
    }
    const adoptCandBtn = ev.target?.closest?.("[data-prov-vendor-adopt-cand]");
    if (adoptCandBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const cid = adoptCandBtn.dataset.provVendorAdoptCand || "";
      if (!cid || adoptCandBtn.disabled) return;
      adoptCandBtn.disabled = true;
      adoptCandBtn.textContent = "接入中…";
      try {
        const r = await api("/api/cooperation/providers/confirm-discovered", {
          method: "POST",
          body: JSON.stringify({ candidateIds: [cid], mode: "add" }),
        });
        if (r?.config) provCfg = r.config;
        if (r?.discovery) provDiscovery = r.discovery;
        const addedPids = [...new Set((r?.added || []).map((x) => x.providerId).filter((x) => x && x !== "gemini"))];
        for (const ap of addedPids) {
          const bDef = provFindBrandDef(ap);
          if (bDef) { provBrandActiveTab[bDef.brand] = ap; provSaveBrandTabs(); }
          provExpandedOverrides.set(ap, true);
        }
        provSaveLocalCache();
        provRender();
        for (const ap of addedPids) await provFetchOne(ap, true);
        toast("✓ 已一键添加并刷新额度");
        if (typeof window.__gcRefreshQuotaAlertPanel === "function") window.__gcRefreshQuotaAlertPanel();
      } catch (err) {
        adoptCandBtn.disabled = false;
        adoptCandBtn.textContent = "一键添加";
        toast("添加失败：" + (err?.message || err));
      }
      return;
    }
    const bailianAdoptBtn = ev.target?.closest?.("[data-prov-vendor-bailian-adopt]");
    if (bailianAdoptBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const targetPid = bailianAdoptBtn.dataset.provVendorBailianAdopt || "bailian-plan";
      if (!provCfg || bailianAdoptBtn.disabled) return;
      bailianAdoptBtn.disabled = true;
      bailianAdoptBtn.textContent = "接入中…";
      try {
        let target = provCfg.providers.find((x) => x.id === targetPid);
        if (!target) {
          const ex = (provCfg.extraPresets || []).find((e) => e.id === targetPid)
            || (provCfg.presets || []).find((e) => e.id === targetPid);
          target = {
            ...(ex || { id: targetPid, name: targetPid === "bailian-api" ? "阿里云百炼 按量 API" : "阿里云百炼 订阅套餐", adapter: targetPid === "bailian-api" ? "balance_api" : "local_auto" }),
            enabled: true,
            order: provCfg.providers.length + 1,
            activeAccountId: targetPid + "-main",
            accounts: [{ id: targetPid + "-main", label: provBailianCliProbe?.accountLabel || "主账号", plan: "", authRef: "keychain:quota:" + targetPid + "-main" }],
          };
          provCfg.providers.push(target);
        } else {
          target.enabled = true;
          if (provBailianCliProbe?.accountLabel && target.accounts?.[0]?.label === "主账号") {
            target.accounts[0].label = provBailianCliProbe.accountLabel;
          }
        }
        provExpandedOverrides.set(targetPid, true);
        await provSave();
        await provFetchOne(targetPid, true);
        toast("✓ 已一键添加阿里云百炼并查额度");
        provRender();
      } catch (err) {
        bailianAdoptBtn.disabled = false;
        bailianAdoptBtn.textContent = "一键添加";
        toast("添加失败：" + (err?.message || err));
      }
      return;
    }
    const vendorSaveKeyBtn = ev.target?.closest?.("#provVendorSaveKeyBtn, [data-prov-vendor-pick-region]");
    if (vendorSaveKeyBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      if (provVendorKeySubmitting) return;
      const explicitRegion = vendorSaveKeyBtn.dataset.provVendorPickRegion || "";
      const portalEl = document.getElementById("provDrawerPortal");
      const rawPid = explicitRegion && provVendorRegionChoice?.pid
        ? provVendorRegionChoice.pid
        : (vendorSaveKeyBtn.dataset.provVendorKeyPid || portalEl?.querySelector("#provVendorSaveKeyBtn")?.dataset?.provVendorKeyPid || "");
      const key = explicitRegion && provVendorRegionChoice?.key
        ? provVendorRegionChoice.key
        : (portalEl?.querySelector('[data-prov-key-input="__vendor_key__"]')?.value || "").trim();
      if (!rawPid || !key) {
        toast("请粘贴 API Key");
        portalEl?.querySelector('[data-prov-key-input="__vendor_key__"]')?.focus();
        return;
      }
      provVendorKeySubmitting = true;
      provRenderVendorModalOnly();
      try {
        const bDef = provFindBrandDef(rawPid);
        const extraIds = {};
        const gVal = (portalEl?.querySelector('#provExtraGroupId')?.value || "").trim();
        const oVal = (portalEl?.querySelector('#provExtraOrgId')?.value || "").trim();
        const pVal = (portalEl?.querySelector('#provExtraProjectId')?.value || "").trim();
        if (gVal) extraIds.groupId = gVal;
        if (oVal) extraIds.orgId = oVal;
        if (pVal) extraIds.projectId = pVal;
        const payload = {
          providerId: rawPid,
          ...(bDef ? { brand: bDef.brand } : {}),
          ...(explicitRegion ? { region: explicitRegion } : {}),
          key,
          label: "",
          ...(Object.keys(extraIds).length ? { extraIds } : {}),
        };
        const r = await api("/api/cooperation/providers/quick-add-key", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        if (r && r.needsRegionChoice && Array.isArray(r.choices)) {
          provVendorKeySubmitting = false;
          provVendorRegionChoice = {
            vendorId: provVendorModalId,
            brand: r.brand,
            brandName: r.brandName || rawPid,
            choices: r.choices,
            key,
            pid: rawPid,
          };
          provRenderVendorModalOnly();
          return;
        }
        const finalPid = r?.providerId || rawPid;
        if (r?.config) provCfg = r.config;
        if (r?.snapshot && r?.accountId) provSnapCache[finalPid + ":" + r.accountId] = r.snapshot;
        if (Array.isArray(r?.history) && r?.accountId) provHistCache[finalPid + ":" + r.accountId] = r.history;
        if (bDef) { provBrandActiveTab[bDef.brand] = finalPid; provSaveBrandTabs(); }
        provExpandedOverrides.set(finalPid, true);
        provVendorKeySubmitting = false;
        provVendorRegionChoice = null;
        provSaveLocalCache();
        toast("✓ 已保存 API Key 并查询额度");
        provRender();
        if (typeof window.__gcRefreshQuotaAlertPanel === "function") window.__gcRefreshQuotaAlertPanel();
      } catch (err) {
        provVendorKeySubmitting = false;
        toast("保存失败：" + (err?.message || err));
        provRenderVendorModalOnly();
      }
      return;
    }
    const openAlertBtn = ev.target?.closest?.("[data-prov-open-alert]");
    if (openAlertBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const pid = openAlertBtn.dataset.provOpenAlert || "";
      if (pid) {
        provOpenMenuPid = "";
        provAlertModalPid = pid;
        provRender();
      }
      return;
    }
    const alertCloseBtn = ev.target?.closest?.("#provAlertModalClose, #provAlertModalDone");
    if (alertCloseBtn || ev.target?.id === "provAlertModalMask") {
      ev.preventDefault();
      ev.stopPropagation();
      provAlertModalPid = "";
      provRender();
      return;
    }
    const builtinOpenAlertBtn = ev.target?.closest?.("[data-builtin-open-alert]");
    if (builtinOpenAlertBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provOpenMenuPid = "";
      provRender();
      const aid = builtinOpenAlertBtn.dataset.builtinOpenAlert || "";
      const scope = builtinOpenAlertBtn.dataset.builtinAlertScope || "";
      if (typeof window.__gcOpenBuiltinAlertModal === "function") {
        window.__gcOpenBuiltinAlertModal(aid, scope);
      }
      return;
    }
    const cardDelBtn = ev.target?.closest?.("[data-prov-card-del-acct]");
    if (cardDelBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const pid = cardDelBtn.dataset.provCardDelAcct || "";
      const aid = cardDelBtn.dataset.provCardDelAid || "";
      provOpenMenuPid = "";
      const p = provCfg?.providers?.find((x) => x.id === pid);
      if (!p) { provRender(); return; }
      const curId = aid || p.activeAccountId || p.accounts?.[0]?.id || "";
      const targetAcct = (p.accounts || []).find((a) => a.id === curId);
      const targetName = provAcctDisplayName(p, targetAcct || {});
      const okDel = await window.__gcConfirm(
        "确认删除「" + targetName + "」的本地记录与凭据引用？不会影响原工具本身登录。",
        { title: "删除账号", confirmText: "确认删除", danger: true },
      );
      if (!okDel) { provRender(); return; }
      await api("/api/cooperation/providers/key", { method: "POST", body: JSON.stringify({ providerId: p.id, accountId: curId, key: "" }) }).catch(() => {});
      delete provSnapCache[p.id + ":" + curId];
      if ((p.accounts || []).length > 1) {
        p.accounts = p.accounts.filter((a) => a.id !== curId);
        p.activeAccountId = p.accounts[0].id;
      } else {
        p.enabled = false;
        p.accounts = [{ id: p.id + "-main", label: "主账号", plan: p.id === "muse" ? "免费版" : "", hasKey: false }];
        p.activeAccountId = p.id + "-main";
      }
      await provSave();
      toast("✓ 已删除账号：" + targetName);
      provRender();
      return;
    }
    const bailianCliRefreshBtn = ev.target?.closest?.("#provBailianCliRefreshBtn");
    if (bailianCliRefreshBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provRefreshBailianCliStatus({ force: true });
      return;
    }
    const openEditBtn = ev.target?.closest?.("[data-prov-open-edit]");
    if (openEditBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const pid = openEditBtn.dataset.provOpenEdit || "";
      if (pid) provOpenAccountPanel(pid, { mode: "edit", source: "quota" });
      return;
    }
    const vendorDoneBtn = ev.target?.closest?.("#provVendorModalDone");
    if (vendorDoneBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const closingVendorId = provVendorModalId;
      const closingRegion = provVendorRegion;
      const closingLineKey = provVendorSelectedLineKey;
      const enabledPids = [];
      if (closingVendorId && provCfg) {
        const vendor = PROV_VENDOR_CATALOG.find((v) => v.id === closingVendorId) || null;
        if (vendor && Array.isArray(vendor.lines)) {
          const allLines = vendor.lines;
          const regions = [...new Set(allLines.map((l) => l.region).filter(Boolean))];
          const isDualRegion = regions.length > 1 || allLines.length > 1;
          const activeRegion = regions.length > 1
            ? (regions.includes(closingRegion) ? closingRegion : regions[0])
            : (regions[0] || "");
          const regionLines = regions.length > 1 ? allLines.filter((l) => l.region === activeRegion) : allLines;
          const pickedLine = isDualRegion && closingLineKey
            ? (regionLines.find((l) => (l.productKey || l.pid) === closingLineKey) || allLines.find((l) => (l.productKey || l.pid) === closingLineKey) || regionLines[0])
            : null;
          const activeLines = pickedLine ? [pickedLine] : regionLines;
          for (const l of activeLines) {
            if (!l || l.unavailable) continue;
            if (l.isBuiltin) {
              if (!provIsBuiltinVisible(l.pid)) provSetBuiltinVisible(l.pid, true);
              continue;
            }
            const m = provModalMatchDiscovery({ id: l.pid });
            const pObj = provCfg.providers?.find((x) => x.id === l.pid) || null;
            const activeAcct = pObj?.accounts?.find((a) => a.id === pObj.activeAccountId) || pObj?.accounts?.[0] || null;
            const aid = activeAcct?.id || (l.pid + "-main");
            const unoffOn = provIsUnofficialToggleable(l.pid, activeAcct) && provIsAccountChannelEnabled(l.pid, aid);
            const hasReal = Boolean(pObj && provHasRealAccountData(pObj));
            const matchedEx = Array.isArray(m.existing) && m.existing.length ? m.existing[0] : null;
            if (matchedEx || hasReal || unoffOn) {
              const targetPid = (pObj || !matchedEx?.providerId) ? l.pid : matchedEx.providerId;
              const { provider: ensuredP, changed } = provEnsureProviderVisibleOnQuota(targetPid, { matchedExisting: matchedEx });
              if (changed && ensuredP) enabledPids.push(ensuredP.id);
              else if (ensuredP && ensuredP.enabled) {
                const bDef = provFindBrandDef(ensuredP.brand || ensuredP.id);
                if (bDef) { provBrandActiveTab[bDef.brand] = ensuredP.id; provSaveBrandTabs(); }
              }
            }
          }
        }
      }
      provVendorModalId = "";
      provVendorRegion = "";
      provVendorSelectedLineKey = "";
      provVendorTestState = null;
      provVendorAddingSecondLocal = false;
      if (enabledPids.length) {
        await provSave();
        toast("✓ 已回显到额度面板");
        for (const ep of enabledPids) {
          provFetchOne(ep, true).catch(() => {});
        }
      } else {
        provRender();
      }
      return;
    }
    const vendorCloseBtn = ev.target?.closest?.("#provVendorModalClose");
    if (vendorCloseBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provVendorModalId = "";
      provVendorRegion = "";
      provVendorSelectedLineKey = "";
      provVendorTestState = null;
      provVendorAddingSecondLocal = false;
      provRender();
      return;
    }
    if (ev.target?.id === "provVendorModalMask") {
      ev.stopPropagation();
      provVendorModalId = "";
      provVendorRegion = "";
      provVendorSelectedLineKey = "";
      provVendorTestState = null;
      provVendorAddingSecondLocal = false;
      provRender();
      return;
    }
    const regionBtn = ev.target?.closest?.("[data-prov-vendor-region]");
    if (regionBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provVendorRegion = regionBtn.dataset.provVendorRegion || "";
      provVendorSelectedLineKey = "";
      provVendorTestState = null;
      provVendorAddingSecondLocal = false;
      provRenderVendorModalOnly();
      return;
    }
    const vlineBuiltin = ev.target?.closest?.("[data-prov-vline-builtin]");
    if (vlineBuiltin) {
      ev.preventDefault();
      ev.stopPropagation();
      const bid = vlineBuiltin.dataset.provVlineBuiltin || "builtin_antigravity";
      const wasVisible = provIsBuiltinVisible(bid);
      provSetBuiltinVisible(bid, true);
      provVendorModalId = "";
      provRender();
      if (wasVisible && typeof window.__gcOpenQuotaAccountManager === "function") {
        window.__gcOpenQuotaAccountManager("", bid === "builtin_gemini_app" ? "gemini_app" : "antigravity");
      } else if (!wasVisible) {
        toast("✓ 已恢复显示");
      }
      return;
    }
    const vlineEdit = ev.target?.closest?.("[data-prov-vline-edit]");
    if (vlineEdit) {
      ev.preventDefault();
      ev.stopPropagation();
      const pid = vlineEdit.dataset.provVlineEdit || "";
      if (!pid) return;
      const fromVendorId = provVendorModalId;
      const fromVendorRegion = provVendorRegion;
      provOpenAccountPanel(pid, { mode: "edit", source: "vendor", vendorId: fromVendorId, vendorRegion: fromVendorRegion });
      return;
    }
    const vlineDel = ev.target?.closest?.("[data-prov-vline-del]");
    if (vlineDel) {
      ev.preventDefault();
      ev.stopPropagation();
      const pid = vlineDel.dataset.provVlineDel || "";
      const lineName = vlineDel.dataset.provVlineName || pid;
      if (!pid || !provCfg) return;
      const ok = await window.__gcConfirm(
        "确认删除「" + lineName + "」的本地记录与凭据引用？不会影响原工具本身的登录状态。",
        { title: "删除已添加产品线", confirmText: "确认删除", danger: true },
      );
      if (!ok) return;
      const target = provCfg.providers.find((y) => y.id === pid);
      if (target) {
        for (const a of (target.accounts || [])) {
          await api("/api/cooperation/providers/key", {
            method: "POST",
            body: JSON.stringify({ providerId: pid, accountId: a.id, key: "" }),
          }).catch(() => {});
          delete provSnapCache[pid + ":" + a.id];
        }
        target.enabled = false;
        target.accounts = [{
          id: pid + "-main",
          label: "主账号",
          plan: pid === "muse" ? "免费版" : "",
          hasKey: false,
        }];
        target.activeAccountId = pid + "-main";
        await provSave();
        toast("✓ 已删除「" + lineName + "」的本地记录与凭据引用（原工具登录不受影响）");
        provRender();
      }
      return;
    }
    const vlineAdd = ev.target?.closest?.("[data-prov-vline-add]");
    if (vlineAdd) {
      ev.preventDefault();
      ev.stopPropagation();
      const pid = vlineAdd.dataset.provVlineAdd || "";
      const authMode = vlineAdd.dataset.provVlineAuth || "account";
      if (!pid || !provCfg) return;
      const fromVendorId = provVendorModalId;
      const fromVendorRegion = provVendorRegion;
      provOpenAccountPanel(pid, {
        mode: "add",
        authMode: authMode === "account" ? "account" : "api_key",
        source: "vendor",
        vendorId: fromVendorId,
        vendorRegion: fromVendorRegion,
      });
      return;
    }
    const modalDelCandBtn = ev.target?.closest?.("[data-prov-modal-del-cand]");
    if (modalDelCandBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const cid = modalDelCandBtn.dataset.provModalDelCand || "";
      const lbl = modalDelCandBtn.dataset.provModalDelLabel || "该账号";
      if (!cid) return;
      const ok = await window.__gcConfirm(
        "确认移除「" + lbl + "」？移除后不再在列表中提示（不动原工具本身登录），点击「重新扫描」可恢复。",
        { title: "移除检测账号", confirmText: "确认移除", danger: true },
      );
      if (!ok) return;
      try {
        const res = await api("/api/cooperation/providers/discovery-settings", {
          method: "POST",
          body: JSON.stringify({ ignoreFingerprint: cid }),
        });
        provAddModalSelectedCands.delete(cid);
        if (res?.discovery) {
          provApplyDiscoveryPayload(res.discovery, res.settings);
        } else if (Array.isArray(provDiscovery?.candidates)) {
          provDiscovery.candidates = provDiscovery.candidates.filter((c) => c.candidateId !== cid);
        }
        provRender();
        toast("✓ 已移除「" + lbl + "」（原工具登录不受影响）");
      } catch (err) {
        toast("移除失败：" + (err?.message || err));
      }
      return;
    }
    const modalDelExBtn = ev.target?.closest?.("[data-prov-modal-del-existing]");
    if (modalDelExBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const pid = modalDelExBtn.dataset.provModalDelExisting || "";
      const aid = modalDelExBtn.dataset.provModalDelAcctId || "";
      const lbl = modalDelExBtn.dataset.provModalDelLabel || "该账号";
      const p = provCfg?.providers?.find((x) => x.id === pid);
      if (!p) return;
      const ok = await window.__gcConfirm(
        "确认删除「" + lbl + "」的本地记录与凭据引用？不会影响原工具本身的登录状态。",
        { title: "删除已接入账号", confirmText: "确认删除", danger: true },
      );
      if (!ok) return;
      try {
        const targetAcct = (p.accounts || []).find((a) => a.id === aid) || (p.accounts || [])[0];
        if (targetAcct) {
          await api("/api/cooperation/providers/key/clear", {
            method: "POST",
            body: JSON.stringify({ providerId: pid, accountId: targetAcct.id }),
          }).catch(() => {});
          delete provSnapCache[provCacheKey(p, targetAcct)];
          p.accounts = (p.accounts || []).filter((a) => a.id !== targetAcct.id);
        }
        if (!p.accounts.length) {
          p.enabled = false;
          p.activeAccountId = "";
        } else if (p.activeAccountId === aid) {
          p.activeAccountId = p.accounts[0].id;
        }
        await provSave();
        if (provEditModalPid) {
          const curP = provResolveProviderForPanel(provEditModalPid);
          if (curP) await provModalRefreshScan(curP, { silent: true });
        } else if (provAddModalPreset) {
          await provModalRefreshScan(provAddModalPreset, { silent: true });
        }
        provRender();
        toast("✓ 已删除「" + lbl + "」的本地记录与凭据引用");
      } catch (err) {
        toast("删除失败：" + (err?.message || err));
      }
      return;
    }
    const openUrlBtn = ev.target?.closest?.("[data-prov-open-url]");
    if (openUrlBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const url = openUrlBtn.dataset.provOpenUrl;
      if (!url) return;
      if (window.webkit?.messageHandlers?.openExternalUrl) {
        window.webkit.messageHandlers.openExternalUrl.postMessage({ url });
      } else {
        window.open(url, "_blank", "noopener");
      }
      return;
    }
    const unhideBtn = ev.target?.closest?.("[data-prov-unhide]");
    if (unhideBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const pid = unhideBtn.dataset.provUnhide || "";
      const p = provCfg?.providers?.find(x => x.id === pid);
      if (!p) return;
      if (!provHasRealAccountData(p)) {
        provOpenAccountPanel(pid, { mode: "add", authMode: "account", source: "drawer" });
        return;
      }
      p.enabled = true;
      await provSave();
      toast("✓ 已恢复显示");
      return;
    }
    const ftToggleBtn = ev.target?.closest?.("[data-prov-ft-toggle]");
    if (ftToggleBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const k = ftToggleBtn.dataset.provFtToggle || "";
      if (!k) return;
      if (provFreeTierExpandedKeys.has(k)) provFreeTierExpandedKeys.delete(k);
      else provFreeTierExpandedKeys.add(k);
      provRender();
      return;
    }
    const ftUnitBtn = ev.target?.closest?.("[data-prov-ft-unit]");
    if (ftUnitBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provSetFreeTierUnitMode(ftUnitBtn.dataset.provFtUnit || "token");
      provRender();
      return;
    }
    const ftShowAllBtn = ev.target?.closest?.("[data-prov-ft-show-all]");
    if (ftShowAllBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const k = ftShowAllBtn.dataset.provFtShowAll || "";
      if (!k) return;
      if (provFreeTierShowAllKeys.has(k)) provFreeTierShowAllKeys.delete(k);
      else provFreeTierShowAllKeys.add(k);
      provRender();
      return;
    }
    const ftPinAddBtn = ev.target?.closest?.("[data-prov-ft-pin-add]");
    if (ftPinAddBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const k = ftPinAddBtn.dataset.provFtPinAdd || "";
      if (!k) return;
      const box = ftPinAddBtn.closest(".prov-ft-box");
      const inp = box?.querySelector?.("[data-prov-ft-input]");
      const val = String(inp?.value || provFreeTierInputDraftByKey[k] || "").trim();
      if (!val) { inp?.focus?.(); return; }
      provAddFreeTierPinned(k, val);
      provFreeTierInputDraftByKey[k] = "";
      provFreeTierShowAllKeys.delete(k);
      provFreeTierExpandedKeys.add(k);
      provRender();
      return;
    }
    const ftPinRowBtn = ev.target?.closest?.("[data-prov-ft-pin-model]");
    if (ftPinRowBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const k = ftPinRowBtn.dataset.provFtPinKey || "";
      const m = ftPinRowBtn.dataset.provFtPinModel || "";
      if (!k || !m) return;
      const cur = provGetFreeTierPinned(k);
      if (cur.some((x) => x.toLowerCase() === m.toLowerCase())) {
        provRemoveFreeTierPinned(k, m);
      } else {
        provAddFreeTierPinned(k, m);
      }
      provRender();
      return;
    }
    const ftUnpinBtn = ev.target?.closest?.("[data-prov-ft-unpin]");
    if (ftUnpinBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const k = ftUnpinBtn.dataset.provFtUnpinKey || "";
      const m = ftUnpinBtn.dataset.provFtUnpin || "";
      if (!k || !m) return;
      provRemoveFreeTierPinned(k, m);
      provRender();
      return;
    }
    const ftClearPinsBtn = ev.target?.closest?.("[data-prov-ft-clear-pins]");
    if (ftClearPinsBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const k = ftClearPinsBtn.dataset.provFtClearPins || "";
      if (!k) return;
      delete provFreeTierPinnedByKey[k];
      provFreeTierInputDraftByKey[k] = "";
      provSaveFreeTierPinned();
      provRender();
      return;
    }
    const ftInactiveBtn = ev.target?.closest?.("[data-prov-ft-inactive]");
    if (ftInactiveBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const k = ftInactiveBtn.dataset.provFtInactive || "";
      if (!k) return;
      if (provFreeTierShowInactiveKeys.has(k)) provFreeTierShowInactiveKeys.delete(k);
      else provFreeTierShowInactiveKeys.add(k);
      provRender();
      return;
    }
    const detailCloseBtn = ev.target?.closest?.("#provDetailDrawerClose");
    if (detailCloseBtn || ev.target?.id === "provDetailDrawerMask") {
      ev.preventDefault();
      ev.stopPropagation();
      provDetailDrawerPid = "";
      provRenderDetailDrawerOnly();
      return;
    }
    const detailRefreshBtn = ev.target?.closest?.("[data-prov-detail-refresh]");
    if (detailRefreshBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const pid = detailRefreshBtn.dataset.provDetailRefresh || "";
      if (pid.startsWith("builtin_")) {
        if (typeof loadQuotaDashboard === "function") loadQuotaDashboard(true);
      } else if (pid) {
        await provFetchOne(pid, true);
      }
      provRenderDetailDrawerOnly();
      return;
    }
    const toggleCard = ev.target?.closest?.("[data-prov-toggle-card]");
    if (toggleCard) {
      if (ev.target?.closest?.('button, a, input, select, [data-stop-toggle="1"], [data-prov-brand-tab]')) return;
      ev.stopPropagation();
      const pid = toggleCard.dataset.provToggleCard;
      if (!pid) return;
      provOpenMenuPid = "";
      provOpenAcctPopPid = "";
      provExpandedOverrides.set(pid, true);
      provSaveExpandedOverrides();
      provRender();
      return;
    }
    // Root-level delegation for quota toolbar, card controls, and edit-modal controls so buttons
    // never lose their handlers across background re-renders or portal updates.
    const emptyAddBtn = ev.target?.closest?.("#provEmptyAdd");
    if (emptyAddBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provDrawerClosing = false;
      window.__gcOpenManageModelsDrawer?.();
      return;
    }
    const refreshAllBtn = ev.target?.closest?.("#provRefreshAllBtn");
    if (refreshAllBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      if (provManualRefreshing) return;
      if (typeof window.__gcSyncGeminiAppQuotaNow === "function") {
        window.__gcSyncGeminiAppQuotaNow({ silentOnly: false, quiet: true }).catch(() => {});
      }
      if (typeof loadQuotaDashboard === "function") loadQuotaDashboard(true);
      provFetchAll({ showFeedback: true, force: true, reason: "manual" });
      return;
    }
    const maskBtn = ev.target?.closest?.("#provMaskBtn");
    if (maskBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provMaskAccounts = !provMaskAccounts;
      try { localStorage.setItem("gc_prov_mask_acct", provMaskAccounts ? "1" : "0"); } catch {}
      provSyncMaskClass();
      provRender();
      return;
    }
    const viewBtn = ev.target?.closest?.("[data-prov-view]");
    if (viewBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provViewMode = viewBtn.dataset.provView;
      try { localStorage.setItem("gc_prov_view_mode", provViewMode); } catch {}
      provRender();
      return;
    }
    const pctBtn = ev.target?.closest?.("[data-prov-pct]");
    if (pctBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provPctMode = pctBtn.dataset.provPct;
      try { localStorage.setItem("gc_prov_pct_mode", provPctMode); } catch {}
      provRender();
      return;
    }
    const trendBtn = ev.target?.closest?.("[data-prov-trend]");
    if (trendBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provTrendRange = trendBtn.dataset.provTrend;
      try { localStorage.setItem("gc_prov_trend_range", provTrendRange); } catch {}
      provRender();
      return;
    }
    const styleBtn = ev.target?.closest?.("[data-prov-style]");
    if (styleBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provCardStyle = styleBtn.dataset.provStyle;
      provExpandedOverrides.clear();
      try { localStorage.setItem("gc_prov_card_style", provCardStyle); } catch {}
      provRender();
      return;
    }
    const brandTabBtn = ev.target?.closest?.("[data-prov-brand-tab]");
    if (brandTabBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const brand = brandTabBtn.dataset.provBrandTab;
      const targetPid = brandTabBtn.dataset.provBrandPid;
      if (!brand || !targetPid) return;
      provBrandActiveTab[brand] = targetPid;
      provSaveBrandTabs();
      provRender();
      const pObj = provCfg?.providers?.find((x) => x.id === targetPid);
      const acct = pObj?.accounts?.find((a) => a.id === pObj.activeAccountId) || pObj?.accounts?.[0];
      if (pObj && acct && !provSnapCache[provCacheKey(pObj, acct)]) {
        await provFetchOne(targetPid, false);
      }
      return;
    }
    const tblToggleRow = ev.target?.closest?.("[data-prov-tbl-toggle]");
    if (tblToggleRow && !ev.target?.closest?.("button, a, input, select, .prov-drag-grip")) {
      const pid = tblToggleRow.dataset.provTblToggle;
      if (pid) {
        if (provTableExpandedIds.has(pid)) provTableExpandedIds.delete(pid);
        else provTableExpandedIds.add(pid);
        provRender();
      }
      return;
    }
    const wakeBtn = ev.target?.closest?.("[data-prov-wake-pid]");
    if (wakeBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      if (wakeBtn.disabled) return;
      provOpenMenuPid = "";
      provTriggerProviderWakeup(wakeBtn.dataset.provWakePid, wakeBtn.dataset.provWakeAid, wakeBtn.dataset.provWakeName, wakeBtn);
      return;
    }
    const syncMuseBtn = ev.target?.closest?.("[data-prov-sync-muse-app]");
    if (syncMuseBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provOpenMenuPid = "";
      if (syncMuseBtn.disabled) return;
      const prevTxt = syncMuseBtn.textContent;
      syncMuseBtn.disabled = true;
      syncMuseBtn.textContent = "同步中…";
      try {
        await provSyncMuseApp({ silentOnly: false, showFeedback: true });
      } finally {
        syncMuseBtn.disabled = false;
        syncMuseBtn.textContent = prevTxt;
      }
      return;
    }
    const syncWbBtn = ev.target?.closest?.("[data-prov-sync-wb-app]");
    if (syncWbBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provOpenMenuPid = "";
      if (syncWbBtn.disabled) return;
      const targetPid = syncWbBtn.dataset.provSyncWbApp && syncWbBtn.dataset.provSyncWbApp !== "1" ? syncWbBtn.dataset.provSyncWbApp : "";
      const prevTxt = syncWbBtn.textContent;
      syncWbBtn.disabled = true;
      syncWbBtn.textContent = "同步中…";
      try {
        await provSyncWorkBuddyApp({ providerId: targetPid, silentOnly: false, showFeedback: true });
      } finally {
        syncWbBtn.disabled = false;
        syncWbBtn.textContent = prevTxt;
      }
      return;
    }
    const enableUnoffBtn = ev.target?.closest?.("[data-prov-enable-unofficial]");
    if (enableUnoffBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const pid = enableUnoffBtn.dataset.provEnableUnofficial;
      const aid = enableUnoffBtn.dataset.provEnableAccount || "";
      if (!pid || enableUnoffBtn.disabled) return;
      const prevTxt = enableUnoffBtn.textContent;
      enableUnoffBtn.disabled = true;
      enableUnoffBtn.textContent = "开启中…";
      try {
        const pObj = provExternalProviders().find(x => x.id === pid);
        const effAid = aid || pObj?.activeAccountId || pObj?.accounts?.[0]?.id || (pid ? pid + "-main" : "");
        const res = await api("/api/cooperation/quota/channel-switches", {
          method: "POST",
          body: JSON.stringify({ providerId: pid, accountId: effAid, enabled: true }),
        });
        if (res?.channelSwitches) provChannelSwitches = res.channelSwitches;
        const { changed } = provEnsureProviderVisibleOnQuota(pid);
        if (changed) await provSave();
        toast("✓ 已开启 " + (pObj?.name || pid) + " 非官方通道（2 倍频率刷新）");
        await provFetchOne(pid, true);
      } catch (err) {
        enableUnoffBtn.disabled = false;
        enableUnoffBtn.textContent = prevTxt;
        toast("开启非官方通道失败：" + (err?.message || err));
      }
      return;
    }
    const openAppBtn = ev.target?.closest?.("[data-prov-open-app]");
    if (openAppBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const appId = openAppBtn.dataset.provOpenApp;
      if (!appId || openAppBtn.disabled) return;
      openAppBtn.disabled = true;
      try {
        const r = await api("/api/cooperation/providers/open-app", {
          method: "POST",
          body: JSON.stringify({ appId }),
        });
        toast("✓ 已打开 " + (r?.appName || appId) + "，完成登录后点击「刷新检测」");
      } catch (err) {
        toast(String(err?.message || err || "打开应用失败"));
      } finally {
        openAppBtn.disabled = false;
      }
      return;
    }
    const builtinSwitchBtn = ev.target?.closest?.("[data-builtin-switch-acct]");
    if (builtinSwitchBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provOpenAcctPopPid = "";
      provRender();
      const targetId = builtinSwitchBtn.dataset.builtinSwitchAcct;
      const scope = builtinSwitchBtn.dataset.builtinSwitchScope || "";
      if (targetId && typeof window.__gcSwitchQuotaAccount === "function") {
        window.__gcSwitchQuotaAccount(targetId, scope);
      }
      return;
    }
    const builtinDelBtn = ev.target?.closest?.("[data-builtin-del-acct]");
    if (builtinDelBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provOpenMenuPid = "";
      provRender();
      const targetId = builtinDelBtn.dataset.builtinDelAcct;
      const targetName = builtinDelBtn.dataset.builtinDelName || targetId;
      if (targetId && typeof window.__gcDeleteQuotaAccount === "function") {
        window.__gcDeleteQuotaAccount(targetId, targetName, { skipConfirm: true });
      }
      return;
    }
    const mgrBuiltinEditBtn = ev.target?.closest?.("[data-prov-mgr-builtin-edit]");
    if (mgrBuiltinEditBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const scope = mgrBuiltinEditBtn.dataset.builtinAlertScope || "antigravity";
      if (typeof window.__gcOpenQuotaAccountManager === "function") {
        window.__gcOpenQuotaAccountManager("", scope);
      }
      return;
    }
    const switchAcctBtn = ev.target?.closest?.("[data-prov-acct][data-prov-acct-pid]");
    if (switchAcctBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provOpenAcctPopPid = "";
      const pid = switchAcctBtn.dataset.provAcctPid;
      const p = provCfg?.providers?.find(x => x.id === pid);
      if (!p) return;
      p.activeAccountId = switchAcctBtn.dataset.provAcct;
      await provSave();
      await provFetchOne(pid);
      return;
    }
    const addAcctBtn = ev.target?.closest?.("[data-prov-add-acct]");
    if (addAcctBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const pid = addAcctBtn.dataset.provAddAcct;
      if (pid) provOpenAccountPanel(pid, { mode: "edit", source: "quota", focusNewAcct: true });
      return;
    }
    const toggleKeyVisBtn = ev.target?.closest?.("[data-prov-toggle-key-vis]");
    if (toggleKeyVisBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const wrap = toggleKeyVisBtn.closest(".prov-key-input-wrap");
      const inp = wrap?.querySelector("input[data-prov-key-input]");
      if (!inp) return;
      const showing = inp.type === "text";
      inp.type = showing ? "password" : "text";
      toggleKeyVisBtn.innerHTML = showing ? PROV_ICO_EYE_SVG : PROV_ICO_EYE_OFF_SVG;
      toggleKeyVisBtn.classList.toggle("is-showing", !showing);
      inp.focus();
      return;
    }
    const editCloseBtn = ev.target?.closest?.("#provEditModalClose");
    if (editCloseBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provCloseAccountPanel({ returnToSource: false });
      return;
    }
    const editDoneBtn = ev.target?.closest?.("#provEditModalDone");
    if (editDoneBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provCloseAccountPanel({ returnToSource: Boolean(provEditModalReturn?.type === "vendor"), fromDone: true });
      return;
    }
    const editBackBtn = ev.target?.closest?.("#provEditModalCancel, #provEditModalBack");
    if (editBackBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provCloseAccountPanel({ returnToSource: true });
      return;
    }
    if (ev.target?.id === "provEditModalMask") {
      ev.stopPropagation();
      provCloseAccountPanel({ returnToSource: false });
      return;
    }
    const editAcctPillBtn = ev.target?.closest?.("[data-prov-edit-acct]");
    if (editAcctPillBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const p = provCfg?.providers?.find(x => x.id === provEditModalPid);
      if (!p) return;
      const nextId = editAcctPillBtn.dataset.provEditAcct;
      if (!nextId) return;
      provEditModalAddingAcct = false;
      if (nextId !== p.activeAccountId) {
        p.activeAccountId = nextId;
        await provSave();
        await provFetchOne(p.id);
      } else {
        provRender();
      }
      return;
    }
    const editToggleAddBtn = ev.target?.closest?.("[data-prov-edit-toggle-add]");
    if (editToggleAddBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provEditModalAddingAcct = !provEditModalAddingAcct;
      provRender();
      if (provEditModalAddingAcct) {
        requestAnimationFrame(() => document.querySelector('[data-prov-key-input="__edit__"]')?.focus());
      }
      return;
    }
    const editSwitchLocalBtn = ev.target?.closest?.("[data-prov-edit-switch-local]");
    if (editSwitchLocalBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      provEditModalSwitchingLocal = !provEditModalSwitchingLocal;
      provRender();
      return;
    }
    const editUnoffRefLink = ev.target?.closest?.("#provEditUnofficialRefreshLink");
    if (editUnoffRefLink) {
      ev.preventDefault();
      ev.stopPropagation();
      provEditModalPid = "";
      provVendorModalId = "";
      window.__gcOpenManageModelsDrawer?.({ scrollToSettings: true, expandRefresh: true });
      return;
    }
  }, true);

  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("input", (ev) => {
      const inp = ev.target?.closest?.("[data-prov-ft-input]");
      if (!inp) return;
      const k = inp.dataset.provFtInput || "";
      if (!k) return;
      const pos = inp.selectionStart;
      provFreeTierInputDraftByKey[k] = inp.value;
      provRender();
      const escSel = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(k) : k.replace(/"/g, '\\\\"');
      const nextInp = document.querySelector('[data-prov-ft-input="' + escSel + '"]');
      if (nextInp) {
        nextInp.focus();
        if (typeof pos === "number") {
          try { nextInp.setSelectionRange(pos, pos); } catch {}
        }
      }
    });
    document.addEventListener("keydown", (ev) => {
      const inp = ev.target?.closest?.("[data-prov-ft-input]");
      if (!inp) return;
      const k = inp.dataset.provFtInput || "";
      if (!k) return;
      if (ev.key === "Enter") {
        ev.preventDefault();
        ev.stopPropagation();
        const val = String(inp.value || "").trim();
        if (!val) return;
        provAddFreeTierPinned(k, val);
        provFreeTierInputDraftByKey[k] = "";
        provFreeTierShowAllKeys.delete(k);
        provFreeTierExpandedKeys.add(k);
        provRender();
        const escSel = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(k) : k.replace(/"/g, '\\\\"');
        const nextInp = document.querySelector('[data-prov-ft-input="' + escSel + '"]');
        if (nextInp) nextInp.focus();
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        provFreeTierInputDraftByKey[k] = "";
        provRender();
      }
    });
  }

  window.__onNativeMuseQuotaResult = (reqId, payload) => {
    const fn = provMuseWaiters.get(reqId);
    if (fn) { provMuseWaiters.delete(reqId); fn(payload); }
  };
  function callNativeSyncMuseQuota(accountId = "", silentOnly = false, onlyIfRunning = false) {
    const handler = window.webkit?.messageHandlers?.syncMuseAppQuota;
    if (!handler) return Promise.resolve({ ok: false, no_bridge: true, hint: "在浏览器里无法同步，请在 cooperation App 内打开" });
    const reqId = "muse_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
    return new Promise((resolve) => {
      const timer = setTimeout(() => { provMuseWaiters.delete(reqId); resolve({ ok: false, hint: "读取 Muse.app 用量超时" }); }, 6500);
      provMuseWaiters.set(reqId, (res) => { clearTimeout(timer); resolve(res || { ok: false }); });
      handler.postMessage({ reqId, accountId, silentOnly, onlyIfRunning });
    });
  }

  window.__onNativeWorkBuddyQuotaResult = (reqId, payload) => {
    const fn = provWbWaiters.get(reqId);
    if (fn) { provWbWaiters.delete(reqId); fn(payload); }
  };
  function callNativeSyncWorkBuddyQuota(accountId = "", silentOnly = false, region = "") {
    const handler = window.webkit?.messageHandlers?.syncWorkBuddyAppQuota;
    if (!handler) return Promise.resolve({ ok: false, no_bridge: true, hint: "在浏览器里无法同步，请在 cooperation App 内打开" });
    const reqId = "wb_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
    return new Promise((resolve) => {
      const timer = setTimeout(() => { provWbWaiters.delete(reqId); resolve({ ok: false, hint: "读取 WorkBuddy 积分面板超时" }); }, 5000);
      provWbWaiters.set(reqId, (res) => { clearTimeout(timer); resolve(res || { ok: false }); });
      handler.postMessage({ reqId, accountId, silentOnly, region });
    });
  }

  const provRoot = () => document.getElementById("providersRoot");
  function provExternalProviders() {
    if (!provCfg || !Array.isArray(provCfg.providers)) return [];
    return provCfg.providers.filter(p => p.id !== "gemini");
  }
  function provCacheKey(p, acct) {
    return p && acct ? (p.id + ":" + acct.id) : "";
  }
  function provMaskHtml(s) {
    const str = String(s || "").trim();
    if (!str) return "";
    return '<span class="acct-maskable">' + esc(str) + '</span>';
  }
  function provSyncMaskClass() {
    document.documentElement.classList.toggle("gc-mask-accounts", Boolean(provMaskAccounts));
  }
  provSyncMaskClass();
  function provIsCardExpanded(pid) {
    if (provExpandedOverrides.has(pid)) return provExpandedOverrides.get(pid);
    return provCardStyle === "bars";
  }
  function provShortWinLabel(lbl) {
    const s = String(lbl || "").trim();
    if (/claude/i.test(s) && /5\s*(h|小时)/i.test(s)) return "Claude 5h";
    if (/claude/i.test(s) && (/7\s*(d|天)/i.test(s) || /周/.test(s))) return "Claude 7d";
    if (/gemini/i.test(s) && /5\s*(h|小时)/i.test(s)) return "Gem 5h";
    if (/gemini/i.test(s) && (/7\s*(d|天)/i.test(s) || /周/.test(s))) return "Gem 7d";
    if (/5\s*(h|小时)/i.test(s) || /当前/.test(s)) return "5h";
    if (/7\s*(d|天)/i.test(s) || /周/.test(s)) return "7d";
    if (/月|month/i.test(s)) return "本月";
    return s;
  }
  // Semantic status color scale by remaining percentage: >50% normal/green, 20-50% yellow, <20% red, 0% bold red
  function provRingColor(remPct, _accent = "purple") {
    const pct = Number(remPct);
    if (!Number.isFinite(pct)) return "var(--q-green,#16a34a)";
    if (pct < 20) return "var(--q-danger,#dc2626)";
    if (pct <= 50) return "var(--q-warn,#d97706)";
    return "var(--q-green,#16a34a)";
  }
  function provRenderRingSvg(pctVal, remPct, shortLabel, accent = "purple", fullLabel = "") {
    const safe = Math.max(0, Math.min(100, Number(pctVal) || 0));
    const rem = Number.isFinite(Number(remPct)) ? Number(remPct) : safe;
    const r = 18;
    const c = 2 * Math.PI * r;
    const dash = ((safe / 100) * c).toFixed(1);
    const col = provRingColor(rem, accent);
    const disp = Math.round(safe) + "%";
    const statusCls = rem <= 0
      ? " is-danger is-zero"
      : (rem < 20 ? " is-danger" : (rem <= 50 ? " is-warn" : ""));
    const baseTip = String(fullLabel || shortLabel || "").trim();
    const tip = baseTip ? (baseTip + " · 剩余 " + disp) : ("剩余 " + disp);
    return '<div class="prov-ring-item' + statusCls + '"' + (tip ? ' title="' + esc(tip) + '"' : '') + '>' +
      '<svg class="prov-ring-svg" viewBox="0 0 44 44" aria-hidden="true">' +
        '<circle cx="22" cy="22" r="' + r + '" fill="none" class="prov-ring-track" stroke-width="4"/>' +
        '<circle cx="22" cy="22" r="' + r + '" fill="none" stroke="' + col + '" stroke-width="4" stroke-linecap="round" stroke-dasharray="' + dash + ' ' + c.toFixed(1) + '" transform="rotate(-90 22 22)"/>' +
        '<text x="22" y="25.5" text-anchor="middle" class="prov-ring-txt">' + esc(disp) + '</text>' +
      '</svg>' +
      '<span class="prov-ring-lbl">' + esc(shortLabel) + '</span>' +
    '</div>';
  }
  const PROV_CHANNEL_JARGON_RE = /^(?:官方直连|官方双周期|官方通道|官方|非官方通道|账号快照|历史快照|本机缓存|未识别方案|未识别|未知|unknown|auto|查不到|同步中|本地已登录|已同步|待同步|未登录|已关闭|未开启)$/i;
  function provCleanCardTitle(rawName, pid = "") {
    const id = String(pid || "").trim().toLowerCase();
    if (id === "builtin_antigravity") return "Antigravity";
    if (id === "builtin_gemini_app") return "Gemini App";
    if (id === "muse") return "Muse";
    if (id === "zhipu-coding") return "智谱 GLM";
    if (id === "bailian-plan" || id === "bailian-token" || id === "bailian-api" || id === "bailian-intl") return "阿里云百炼";
    let s = String(rawName || "").trim();
    s = s.replace(/\s*额度$/, "");
    s = s.replace(/\s*[（(](?:个人版|国内版|国际版|国际站|国内站|国际|国内)[）)]\s*$/, "");
    s = s.replace(/\s+(?:按量\s*API|Coding\s*Plan|Token\s*Plan|Agent\s*Plan)$/i, "");
    return s.trim() || String(rawName || "").trim();
  }
  function provCleanPlanLabel(rawPlan, { isPureBalance = false } = {}) {
    let s = String(rawPlan || "").trim();
    if (!s || PROV_CHANNEL_JARGON_RE.test(s)) {
      return isPureBalance ? "按量计费" : "";
    }
    if (/^按量(?:\s*API)?$/i.test(s)) return "按量计费";
    if (/^Muse\s*个人版$/i.test(s)) return "个人版";
    return s;
  }
  function provMergeRegionAndPlanPill(regionBadgeTxt, cleanPlan) {
    const reg = String(regionBadgeTxt || "").trim();
    const pln = String(cleanPlan || "").trim();
    if (!pln) return "";
    if (reg && !pln.includes(reg)) return reg + " · " + pln;
    return pln;
  }
  window.__gcProvCleanCardTitle = provCleanCardTitle;
  window.__gcProvCleanPlanLabel = provCleanPlanLabel;
  window.__gcProvMergeRegionAndPlanPill = provMergeRegionAndPlanPill;

  function provBuildBuiltinCards() {
    const d = typeof latestQuotaData !== "undefined" ? latestQuotaData : null;
    if (!d) return [];
    const cards = [];
    const agyAcct = d.agy_account || d.account || {};
    const gemAcct = d.gemini_app_account || d.account || {};
    const accountsSummary = Array.isArray(d.accounts_summary) ? d.accounts_summary : [];
    const agyAccounts = accountsSummary.map((a) => ({ ...a, is_active: a.id === agyAcct.id }));
    const gemAccounts = accountsSummary.map((a) => ({ ...a, is_active: a.id === gemAcct.id }));
    const fetchedIso = d.fetched_at || agyAcct.snapshot_at || "";
    const fetchedMs = fetchedIso ? Date.parse(fetchedIso) : NaN;
    const ageSec = Number.isFinite(fetchedMs) ? Math.max(0, Math.floor((Date.now() - fetchedMs) / 1000)) : null;
    const isStale = ageSec !== null && ageSec >= 180;
    const agyPools = Array.isArray(d.agy_pools) && d.agy_pools.length
      ? d.agy_pools
      : (Array.isArray(d.pools) ? d.pools.filter((p) => p.pool === "agy_gemini_weekly" || p.pool === "agy_claude_5h") : []);
    const agyStatus = d.agy_status && typeof d.agy_status === "object" ? d.agy_status : null;
    if (provIsBuiltinVisible("builtin_antigravity") && (agyPools.length || agyAcct.id || (agyStatus && agyStatus.state && agyStatus.state !== "ok"))) {
      const mergedWins = [];
      const mergedFamilies = [];
      let agyGem5hIdle = false;
      for (const pool of agyPools) {
        const isClaude = /claude|oss/i.test(String(pool.pool || ""));
        const prefix = isClaude ? "Claude " : "Gemini ";
        for (const [idx, w] of (Array.isArray(pool.windows) ? pool.windows : []).entries()) {
          const rem = Math.max(0, Math.min(100, Number(w.pct) || 0));
          if (!isClaude && w.kind === "5h" && rem >= 100 && (w.idle_unstarted || String(w.reset || "").includes("待唤醒"))) {
            agyGem5hIdle = true;
          }
          const baseLbl = String(w.label || w.kind || "周期")
            .replace(/滚动额度/g, "")
            .replace(/1周/g, "7d")
            .trim();
          mergedWins.push({
            label: prefix + baseLbl,
            usedPercent: Math.round((100 - rem) * 10) / 10,
            resetAt: String(w.reset_iso || w.reset_time || ""),
            resetLabel: String(w.reset || ""),
            syncedAt: fetchedIso,
            maxWindowHours: w.kind === "5h" ? 5 : (w.kind === "weekly" ? 168 : 0),
            accent: isClaude ? "purple" : (idx === 0 ? "ok" : "green"),
          });
        }
        if (Array.isArray(pool.families)) {
          for (const f of pool.families) {
            if (!mergedFamilies.includes(f)) mergedFamilies.push(f);
          }
        }
      }
      const agyEmptyNote = !mergedWins.length
        ? (agyStatus?.message || (!agyAcct.is_live ? "该账号暂无 Antigravity 额度快照，点击上方 ⇄ 可切回当前登录账号" : ""))
        : "";
      cards.push({
        id: "builtin_antigravity",
        switchScope: "antigravity",
        name: "Antigravity",
        plan: provCleanPlanLabel(agyAcct.tier || ""),
        sourceLabel: "Antigravity IDE / CLI（含内置 Claude）",
        updatedAt: d.fetched_at || "",
        windows: mergedWins,
        families: mergedFamilies,
        emptyNote: agyEmptyNote,
        installUrl: agyStatus?.state === "not_installed" ? (agyStatus.install_url || "https://antigravity.google/") : "",
        statusNotice: mergedWins.length && agyStatus?.state && agyStatus.state !== "ok" ? (agyStatus.message || "") : "",
        account: agyAcct,
        accounts: agyAccounts,
        isStale,
        wakePool: agyAcct.is_live ? "agy_gemini_weekly" : "",
        wakeTitle: "Antigravity",
        wakeIdle: agyGem5hIdle,
        wakeTooltip: "通过本机 agy 发送极轻探测，立即启动 Gemini 5 小时滚动计时",
      });
    }
    const gem = d.gemini_app;
    if (provIsBuiltinVisible("builtin_gemini_app") && gem) {
      const gemSyncedAt = gem.official_synced_at || gem.synced_at || "";
      const gemSyncedMs = gemSyncedAt ? Date.parse(gemSyncedAt) : NaN;
      const gemAgeSec = Number.isFinite(gemSyncedMs) ? Math.max(0, Math.floor((Date.now() - gemSyncedMs) / 1000)) : ageSec;
      const gemIsStale = gemAgeSec !== null && gemAgeSec >= 180;
      const gemIsIdle = Boolean(
        gem.official_synced &&
        gem.current_used_pct !== null &&
        gem.current_used_pct !== undefined &&
        Number(gem.current_used_pct) === 0 &&
        Number(gem.turns_5h || 0) === 0
      );
      const wins = [];
      if (gem.current_used_pct !== null && gem.current_used_pct !== undefined) {
        wins.push({
          label: "5 小时窗口",
          usedPercent: Math.max(0, Math.min(100, Number(gem.current_used_pct) || 0)),
          resetAt: gem.current_reset_at || "",
          resetLabel: gem.current_reset || "",
          syncedAt: gemSyncedAt,
          maxWindowHours: 5,
          accent: "ok",
        });
      }
      if (gem.weekly_used_pct !== null && gem.weekly_used_pct !== undefined) {
        wins.push({
          label: "周限额",
          usedPercent: Math.max(0, Math.min(100, Number(gem.weekly_used_pct) || 0)),
          resetAt: gem.weekly_reset_at || "",
          resetLabel: gem.weekly_reset || "",
          syncedAt: gemSyncedAt,
          maxWindowHours: 168,
          accent: "purple",
        });
      }
      cards.push({
        id: "builtin_gemini_app",
        switchScope: "gemini_app",
        name: "Gemini App",
        plan: provCleanPlanLabel(gemAcct.tier || ""),
        brand: { ch: "G", bg: "#1a73e8" },
        sourceLabel: gem.silent_channel?.label || "Gemini.app 同步",
        updatedAt: gemSyncedAt || d.fetched_at || "",
        windows: wins,
        credits: gem.ai_credits_remaining,
        turns: { today: gem.turns_today || 0, h5: gem.turns_5h || 0, d7: gem.turns_7d || 0, d30: gem.turns_30d || 0 },
        account: gemAcct,
        accounts: gemAccounts,
        isStale: gemIsStale,
        wakePool: "__gemini_app__",
        wakeTitle: "Gemini App",
        wakeIdle: gemIsIdle,
        wakeTooltip: "向 Gemini.app 新对话发送极轻消息 Hi，立即启动 5 小时滚动窗口计时并自动刷新额度",
      });
    }
    return cards;
  }
  function provRecordBuiltinHistory(card) {
    if (!card || !card.id || !Array.isArray(card.windows) || !card.windows.length) return;
    const key = card.id;
    const now = Date.now();
    const list = Array.isArray(provHistCache[key]) ? provHistCache[key] : [];
    const point = {
      ts: now,
      windows: card.windows.map(w => {
        const used = Math.min(100, Math.max(0, Number(w.usedPercent) || 0));
        return { label: String(w.label || ""), rem: Math.max(0, Math.round((100 - used) * 10) / 10), used };
      }),
    };
    const last = list[list.length - 1];
    const unchanged = last
      && (now - Number(last.ts || 0)) < 2 * 60 * 1000
      && JSON.stringify(last.windows || []) === JSON.stringify(point.windows);
    if (unchanged) return;
    const cutoff = now - 35 * 86400000;
    const next = list.filter(p => Number(p?.ts || 0) >= cutoff);
    next.push(point);
    provHistCache[key] = next.slice(-200);
    provSaveLocalCache();
  }
  function provRenderBuiltinCardHtml(item) {
    provRecordBuiltinHistory(item);
    const expanded = provIsCardExpanded(item.id);
    const wins = item.windows || [];
    const hist = provHistCache[item.id] || [];
    const resetSummary = wins.map(w => provCountdownText(w.resetAt, w.resetLabel, "后重置", {
      syncedAt: w.syncedAt,
      maxWindowHours: w.maxWindowHours,
      usedPercent: w.usedPercent,
      remainingPercent: w.remainingPercent,
      providerId: item.id,
      windowLabel: w.label,
    })).filter(Boolean).slice(0, 2).join(" · ");
    const wakeSt = item.wakePool && typeof window.__gcGetActiveWakeupState === "function"
      ? window.__gcGetActiveWakeupState(item.wakePool)
      : null;
    const wakeMenuLabel = wakeSt?.status === "running"
      ? ("唤醒中 " + Math.max(0.1, (Date.now() - wakeSt.startedAt) / 1000).toFixed(1) + "s…")
      : (wakeSt?.status === "done" ? "✓ 已唤醒 5h 窗口" : "一键唤醒 5h 窗口");
    const cleanTitle = provCleanCardTitle(item.name, item.id);
    const cleanPlan = provCleanPlanLabel(item.plan || "");

    if (!expanded) {
      const ringsHtml = wins.length
        ? '<div class="prov-rings-row">' + wins.map(w => {
            const used = Math.min(100, Math.max(0, Number(w.usedPercent) || 0));
            const rem = Math.max(0, Math.round((100 - used) * 10) / 10);
            return provRenderRingSvg(rem, rem, provShortWinLabel(w.label), w.accent || "ok");
          }).join("") + '</div>'
        : '<span class="card-meta">同步中…</span>';
      const ringSizeCls = wins.length >= 3 ? " has-many-rings" : "";
      return '<div class="prov-card is-ring-mode' + ringSizeCls + '" draggable="true" data-prov-drag="' + esc(item.id) + '" data-prov-card="' + esc(item.id) + '" data-prov-toggle-card="' + esc(item.id) + '" title="点击展开进度条与走势 · 拖拽可调整顺序">' +
        '<div class="prov-ring-card-body">' +
          '<div class="prov-ring-left">' +
            '<div class="prov-card-head">' +
              provBrandIconHtml(item.id, cleanTitle) +
              '<span class="prov-card-name">' + esc(cleanTitle) + '</span>' +
              (cleanPlan ? '<span class="prov-plan-pill">' + esc(cleanPlan) + '</span>' : '') +
            '</div>' +
            '<div class="prov-ring-sub">' + esc(resetSummary || item.sourceLabel) + '</div>' +
          '</div>' +
          ringsHtml +
        '</div>' +
      '</div>';
    }

    const winsHtml = wins.length
      ? '<div class="prov-wins-grid' + (wins.length === 1 ? ' is-single' : '') + '">' +
          wins.map(w => {
            const used = Math.min(100, Math.max(0, Number(w.usedPercent) || 0));
            const rem = Math.max(0, Math.round((100 - used) * 10) / 10);
            const col = provRingColor(rem, w.accent || "ok");
            const cdText = provCountdownText(w.resetAt, w.resetLabel, "后重置", { syncedAt: w.syncedAt, maxWindowHours: w.maxWindowHours });
            const pace = provComputePace(w);
            const tickHtml = pace ? ('<span class="prov-pace-tick" style="left:' + pace.idealRemPct + '%;" title="均匀基准剩余 ' + pace.idealRemPct + '%"></span>') : '';
            const paceSpan = pace
              ? (' · <span class="prov-pace ' + (pace.paceDelta >= 0 ? 'is-good' : 'is-warn') + '">' + (pace.paceDelta >= 0 ? ('比均匀省 +' + pace.paceDelta + '%') : ('超前消耗 ' + Math.abs(pace.paceDelta) + '%')) + '</span>')
              : '';
            return '<div class="prov-win-item">' +
              '<div class="prov-win-row">' +
                '<span class="prov-win-lbl">' + esc(w.label) + '</span>' +
                '<strong class="prov-win-val" style="color:' + col + ';">剩余 ' + rem + '%</strong>' +
              '</div>' +
              '<div class="prov-bar-track">' +
                '<div class="prov-bar-fill" style="width:' + rem + '%;background:' + col + ';"></div>' +
                tickHtml +
              '</div>' +
              ((cdText || paceSpan) ? '<div class="prov-win-sub">' + esc(cdText) + paceSpan + '</div>' : '') +
            '</div>';
          }).join("") +
        (item.statusNotice ? '<div class="card-meta" style="color:var(--warn,#b45309);margin-top:4px;">' + esc(item.statusNotice) + '</div>' : '') +
        '</div>'
      : '<div class="card-meta">' + esc(item.emptyNote || "正在等待后台自动同步官方双周期百分比…") + '</div>' +
        (item.installUrl ? '<div class="prov-empty-actions"><button type="button" class="btn xs primary" data-prov-open-url="' + esc(item.installUrl) + '">安装 Antigravity ↗</button></div>' : '');

    const trendHtml = wins.length ? provRenderWindowsTrendHtml(hist, wins) : "";
    const extraHtml = item.turns
      ? '<div class="prov-mini-stats">今日 ' + item.turns.today + ' · 5h ' + item.turns.h5 + ' · 7天 ' + item.turns.d7 + ' · 30天 ' + item.turns.d30 + (item.credits != null ? (' · AI 点数 ' + esc(item.credits)) : '') + '</div>'
      : (item.families?.length ? '<div class="prov-mini-stats">包含模型：' + esc(item.families.slice(0, 4).join(" · ")) + (item.families.length > 4 ? (' 等 ' + item.families.length + ' 个') : '') + '</div>' : '');

    const acct = item.account || {};
    const acctList = Array.isArray(item.accounts) && item.accounts.length
      ? item.accounts
      : (acct.id || acct.email || acct.label
        ? [{ id: acct.id || "default", display_name: acct.label || acct.email || "当前账号", tier: acct.tier || "", is_live: Boolean(acct.is_live), is_active: true }]
        : []);
    const statusPillHtml = item.isStale
      ? '<span class="prov-auth-pill is-warn" title="超过 3 分钟未同步，快照可能已过期"><span class="ink-dot warn"></span>可能已过期</span>'
      : (acct.is_live
        ? '<span class="prov-auth-pill is-ok"><span class="ink-dot ok"></span>当前登录</span>'
        : '<span class="prov-auth-pill"><span class="ink-dot"></span>历史快照</span>');
    const activeBuiltinAcct = acctList.find((a) => a.is_active || (acct.id && a.id === acct.id)) || acctList[0] || null;
    const otherBuiltinAccts = activeBuiltinAcct ? acctList.filter((a) => a.id !== activeBuiltinAcct.id) : [];
    const activeTierShort = activeBuiltinAcct ? provCleanPlanLabel(activeBuiltinAcct.tier || "").replace(/^Google AI\\s+/i, "").trim() : "";
    const activeDotCls = activeBuiltinAcct?.is_live ? "ink-dot ok" : "ink-dot";
    const acctPopOpen = provOpenAcctPopPid === item.id;
    const builtinAlertScope = item.id === "builtin_gemini_app" ? "gemini_app" : "antigravity";
    const acctStripHtml = otherBuiltinAccts.length > 0
      ? ('<div class="prov-acct-strip">' +
          (activeBuiltinAcct
            ? '<button type="button" class="prov-acct-pill is-active is-clickable" data-builtin-edit-acct="' + esc(activeBuiltinAcct.id) + '" data-builtin-alert-scope="' + builtinAlertScope + '" title="点击编辑当前账号与独立告警"><span class="' + activeDotCls + '"></span>' + provMaskHtml(activeBuiltinAcct.display_name || activeBuiltinAcct.email || activeBuiltinAcct.id) + (activeTierShort ? (' · ' + esc(activeTierShort)) : '') + '</button>'
            : '') +
          '<div class="prov-acct-pop-wrap">' +
            '<button type="button" class="prov-acct-ico-btn' + (acctPopOpen ? ' is-open' : '') + '" data-prov-acct-pop-btn="' + esc(item.id) + '" title="切换账号" aria-label="切换账号">' + PROV_ICO_SWITCH_SVG + '</button>' +
            '<div class="prov-acct-pop' + (acctPopOpen ? ' is-open' : '') + '">' +
              otherBuiltinAccts.map((a) => {
                const tShort = provCleanPlanLabel(a.tier || "").replace(/^Google AI\\s+/i, "").trim();
                return '<button type="button" class="prov-acct-pop-item" data-builtin-switch-acct="' + esc(a.id) + '" data-builtin-switch-scope="' + esc(item.switchScope || "") + '">' +
                  '<span class="' + (a.is_live ? 'ink-dot ok' : 'ink-dot') + '"></span>' +
                  '<span class="prov-acct-pop-name">' + provMaskHtml(a.display_name || a.email || a.id) + '</span>' +
                  (tShort ? '<span class="card-meta">' + esc(tShort) + '</span>' : '') +
                '</button>';
              }).join("") +
              '<div class="prov-acct-pop-sep"></div>' +
              '<button type="button" class="prov-acct-pop-item is-add" data-builtin-manage-acct="1" data-builtin-alert-scope="' + builtinAlertScope + '">+ 添加账号</button>' +
            '</div>' +
          '</div>' +
        '</div>')
      : "";

    const cardMenuOpenCls = (provOpenMenuPid === item.id || provOpenAcctPopPid === item.id) ? " has-open-menu" : "";
    return '<div class="prov-card' + cardMenuOpenCls + '" draggable="true" data-prov-drag="' + esc(item.id) + '" data-prov-card="' + esc(item.id) + '">' +
      '<div class="prov-card-head is-collapsible" data-prov-collapse-head="' + esc(item.id) + '" title="点击收起卡片">' +
        provBrandIconHtml(item.id, cleanTitle) +
        '<span class="prov-card-name">' + esc(cleanTitle) + '</span>' +
        (cleanPlan ? '<span class="prov-plan-pill">' + esc(cleanPlan) + '</span>' : '') +
        statusPillHtml +
        '<span class="prov-head-spacer"></span>' +
        '<div class="prov-menu-wrap">' +
          '<button type="button" class="btn xs ghost prov-ico-btn" data-prov-menu-btn="' + esc(item.id) + '" title="更多操作">⋯</button>' +
          '<div class="prov-menu-pop' + (provOpenMenuPid === item.id ? ' is-open' : '') + '">' +
            '<button type="button" class="prov-menu-item" ' + (activeBuiltinAcct ? ('data-builtin-edit-acct="' + esc(activeBuiltinAcct.id) + '"') : 'data-builtin-manage-acct="1"') + ' data-builtin-alert-scope="' + builtinAlertScope + '">编辑账号</button>' +
            '<button type="button" class="prov-menu-item" data-builtin-hide="' + esc(item.id) + '">从面板隐藏</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
      acctStripHtml +
      winsHtml +
      trendHtml +
      extraHtml +
      '<div class="prov-card-foot">' +
        '<span class="prov-foot-src">' + esc(item.sourceLabel) + '</span>' +
        '<span class="prov-foot-time">' + (item.updatedAt ? ('更新 ' + esc(provFormatLocalHm(item.updatedAt))) : '') + '</span>' +
      '</div>' +
    '</div>';
  }

  const PROV_BRAND_ICON_FILES = {
    builtin_antigravity: "antigravity-color.svg",
    builtin_agy_gemini_weekly: "antigravity-color.svg",
    builtin_agy_claude_5h: "claude-color.svg",
    builtin_gemini_app: "gemini-color.svg",
    gemini: "gemini-color.svg",
    "gemini-api": "gemini-color.svg",
    deepseek: "deepseek-color.svg",
    openai: "codex-color.svg",
    "openai-api": "codex-color.svg",
    codex: "codex-color.svg",
    anthropic: "claude-color.svg",
    "anthropic-api": "claude-color.svg",
    claude: "claude-color.svg",
    opencode: "opencode.svg",
    "opencode-zen": "opencode.svg",
    "command-code": "command-code.svg",
    "github-copilot": "copilot.svg",
    copilot: "copilot.svg",
    moonshot: "kimi.svg",
    "moonshot-intl": "kimi.svg",
    kimi: "kimi.svg",
    "kimi-code": "kimi.svg",
    "kimi-code-intl": "kimi.svg",
    zhipu: "zhipu-color.svg",
    "zhipu-coding": "zhipu-color.svg",
    zai: "zai.svg",
    zcode: "zcode.svg",
    minimax: "minimax-color.svg",
    "minimax-intl": "minimax-color.svg",
    "minimax-plan": "minimax-color.svg",
    "minimax-plan-intl": "minimax-color.svg",
    qwen: "bailian-color.svg",
    bailian: "bailian-color.svg",
    "bailian-plan": "bailian-color.svg",
    "bailian-token": "bailian-color.svg",
    "bailian-api": "bailian-color.svg",
    "bailian-intl": "bailian-color.svg",
    openrouter: "openrouter.svg",
    xai: "xai.svg",
    grok: "xai.svg",
    supergrok: "xai.svg",
    cursor: "cursor.svg",
    muse: "muse.png",
    "muse-code": "muse.png",
    windsurf: "windsurf.svg",
    trae: "trae.svg",
    "trae-intl": "trae.svg",
    kiro: "kiro-color.svg",
    workbuddy: "workbuddy-color.svg",
    "workbuddy-intl": "workbuddy-color.svg",
    siliconflow: "siliconcloud-color.svg",
    "siliconflow-intl": "siliconcloud-color.svg",
    doubao: "doubao-color.svg",
    "doubao-coding": "doubao-color.svg",
    "doubao-agent": "doubao-color.svg",
    "doubao-api": "doubao-color.svg",
    qoder: "qoder-color.svg",
    amp: "amp-color.svg",
    "factory-droid": "factory-droid.svg",
    factory: "factory-droid.svg",
    droid: "factory-droid.svg",
    "vercel-ai-gateway": "vercel.svg",
    vercel: "vercel.svg",
    aihubmix: "aihubmix-color.svg",
    "302ai": "ai302-color.svg",
    "302-ai": "ai302-color.svg",
    modelscope: "modelscope-color.svg",
  };
  function provFallbackToneIdx(seed) {
    const s = String(seed || "");
    let h = 0;
    for (let i = 0; i < s.length; i++) h = ((h * 31) + s.charCodeAt(i)) >>> 0;
    return h % 6;
  }
  function provBrandIconHtml(id, name, sizeCls = "") {
    const file = PROV_BRAND_ICON_FILES[id] || "";
    if (file) {
      return '<span class="prov-brand-svg' + (sizeCls ? " " + sizeCls : "") + '"><img src="/cooperation/hud/assets/icons/' + esc(file) + '" alt="" loading="lazy" /></span>';
    }
    const raw = String(name || id || "•").trim();
    const ch = (raw.replace(/^[^A-Za-z0-9\u4e00-\u9fff]+/, "").slice(0, 1) || raw.slice(0, 1) || "•").toUpperCase();
    const tone = provFallbackToneIdx(id || name);
    return '<span class="prov-brand-svg is-fallback' + (sizeCls ? " " + sizeCls : "") + '" data-tone="' + tone + '" aria-hidden="true">' + esc(ch) + '</span>';
  }
  window.__gcProvBrandIconHtml = provBrandIconHtml;
  function provParseIsoOrDateMs(raw, { endOfDay = false } = {}) {
    const s = String(raw || "").trim();
    if (!s) return NaN;
    const dOnly = s.match(/^(\\d{4})-(\\d{1,2})-(\\d{1,2})$/);
    if (dOnly) {
      return endOfDay
        ? new Date(Number(dOnly[1]), Number(dOnly[2]) - 1, Number(dOnly[3]), 23, 59, 59, 999).getTime()
        : new Date(Number(dOnly[1]), Number(dOnly[2]) - 1, Number(dOnly[3]), 0, 0, 0, 0).getTime();
    }
    const parsed = Date.parse(s);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  function provIsWbRewardExpired(w, nowMs = Date.now()) {
    if (!w) return false;
    const isReward = w.pool === "reward" || (!w.pool && /奖励|赠送/.test(String(w.label || "")));
    if (!isReward) return false;
    const raw = w.expiresAt || w.resetAt || "";
    if (!raw) return false;
    const expMs = provParseIsoOrDateMs(raw, { endOfDay: true });
    return Number.isFinite(expMs) && nowMs > expMs;
  }
  function provFilterActiveWbWindows(wins) {
    if (!Array.isArray(wins) || !wins.length) return [];
    const nowMs = Date.now();
    return wins.filter((w) => !provIsWbRewardExpired(w, nowMs));
  }
  function provCountdown(resetAt, suffix = "后重置") {
    const isExpiry = String(suffix || "").includes("到期");
    const t = provParseIsoOrDateMs(resetAt, { endOfDay: isExpiry });
    if (!Number.isFinite(t)) return "";
    const ms = t - Date.now();
    if (ms <= 0) return isExpiry ? "已到期" : "已到重置";
    const d = Math.floor(ms / 864e5), h = Math.floor(ms % 864e5 / 36e5), m = Math.floor(ms % 36e5 / 6e4);
    if (d > 0) return d + "天" + (h ? h + "小时" : "") + suffix;
    if (h > 0) return h + "小时" + (m ? m + "分钟" : "") + suffix;
    return Math.max(1, m) + "分钟" + suffix;
  }
  function provParseResetLabelToMs(label, opts = {}) {
    const raw = String(label || "").trim();
    if (!raw) return NaN;
    const anchorIso = String(opts?.syncedAt || opts?.anchorIso || "").trim();
    const maxWindowHours = Number(opts?.maxWindowHours || 0);
    const parsedAnchor = anchorIso ? Date.parse(anchorIso) : NaN;
    const nowMs = Date.now();
    const anchorMs = Number.isFinite(parsedAnchor) ? parsedAnchor : nowMs;
    const baseDate = new Date(anchorMs);
    // 1) "HH:MM" (e.g. "22:58") — anchor to syncedAt so stale snapshots never roll +24h into tomorrow
    const hm = raw.match(/^(\\d{1,2}):(\\d{2})$/);
    if (hm) {
      const target = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate(), Number(hm[1]), Number(hm[2]), 0, 0);
      if (target.getTime() <= anchorMs) {
        if (!(maxWindowHours > 0 && (anchorMs - target.getTime()) <= 15 * 60 * 1000)) {
          target.setDate(target.getDate() + 1);
        }
      }
      return target.getTime();
    }
    // 2) "Dec 30 at 18:58" or "Dec 30, 18:58" (date-only -> end of day = next local 00:00)
    const enMon = raw.match(/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\s+(\\d{1,2})(?:\\s*(?:at|,)\\s*(\\d{1,2}):(\\d{2}))?/i);
    if (enMon) {
      const months = { jan:0, feb:1, mar:2, apr:3, may:4, jun:5, jul:6, aug:7, sep:8, oct:9, nov:10, dec:11 };
      const mon = months[enMon[1].slice(0, 3).toLowerCase()];
      const day = Number(enMon[2]);
      const hasTime = enMon[3] !== undefined;
      const hh = hasTime ? Number(enMon[3]) : 0;
      const mi = hasTime ? Number(enMon[4]) : 0;
      const targetDay = hasTime ? day : day + 1;
      let yr = baseDate.getFullYear();
      let target = new Date(yr, mon, targetDay, hh, mi, 0, 0);
      if (target.getTime() < anchorMs - 24 * 3600 * 1000) {
        target = new Date(yr + 1, mon, targetDay, hh, mi, 0, 0);
      }
      return target.getTime();
    }
    // 3) "12月30日" / "1月1号刷新" / "周限额重置时间：12月30日" (date-only -> next local 00:00; optional HH:MM -> exact)
    const zhDate = raw.match(/(\\d{1,2})\\s*月\\s*(\\d{1,2})\\s*[日号](?:\\s*(\\d{1,2}):(\\d{2}))?/);
    if (zhDate) {
      const mon = Number(zhDate[1]) - 1;
      const day = Number(zhDate[2]);
      const hasTime = zhDate[3] !== undefined;
      const hh = hasTime ? Number(zhDate[3]) : 0;
      const mi = hasTime ? Number(zhDate[4]) : 0;
      const targetDay = hasTime ? day : day + 1;
      let yr = baseDate.getFullYear();
      let target = new Date(yr, mon, targetDay, hh, mi, 0, 0);
      if (target.getTime() < anchorMs - 24 * 3600 * 1000) {
        target = new Date(yr + 1, mon, targetDay, hh, mi, 0, 0);
      }
      return target.getTime();
    }
    // 4) "YYYY-MM-DD" or "MM-DD" inside text (e.g. "下次刷新 01-01", "到期 2027-01-27")
    const isoDate = raw.match(/(\\d{4})-(\\d{1,2})-(\\d{1,2})/);
    if (isoDate) {
      return new Date(Number(isoDate[1]), Number(isoDate[2]) - 1, Number(isoDate[3]) + 1, 0, 0, 0, 0).getTime();
    }
    const mdDate = raw.match(/(?:^|\\s)(\\d{1,2})-(\\d{1,2})(?:\\s|$)/);
    if (mdDate) {
      let yr = baseDate.getFullYear();
      let target = new Date(yr, Number(mdDate[1]) - 1, Number(mdDate[2]) + 1, 0, 0, 0, 0);
      if (target.getTime() < anchorMs - 24 * 3600 * 1000) {
        target = new Date(yr + 1, Number(mdDate[1]) - 1, Number(mdDate[2]) + 1, 0, 0, 0, 0);
      }
      return target.getTime();
    }
    // 5) Direct ISO / date string
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  function provIsDateOnlyResetSpec(resetAt, resetLabel) {
    const rawAt = String(resetAt || "").trim();
    const rawLbl = String(resetLabel || "").trim();
    const dateOnlyRe = /(\\d{1,2}\\s*月\\s*\\d{1,2}\\s*[日号]|(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\s+\\d{1,2}|\\b\\d{4}-\\d{1,2}-\\d{1,2}\\b|\\b\\d{1,2}-\\d{1,2}\\b)/i;
    // Check resetLabel first: backend parseResetLabelToIso() synthesizes an ISO timestamp at local 00:00:00
    // from date-only labels like "周限额重置时间：12月30日", so resetAt may contain "T16:00:00.000Z" even though
    // the upstream source only provided date precision.
    if (rawLbl) {
      if (/\\d{1,2}:\\d{2}/.test(rawLbl)) return false;
      if (dateOnlyRe.test(rawLbl)) return true;
    }
    if (/\\d{1,2}:\\d{2}/.test(rawAt) || /T\\d{2}:\\d{2}/i.test(rawAt)) return false;
    if (/^\\d{4}-\\d{1,2}-\\d{1,2}$/.test(rawAt)) return true;
    return dateOnlyRe.test(rawAt);
  }
  function provIsSameLocalDay(targetMs, nowMs = Date.now()) {
    if (!Number.isFinite(targetMs)) return false;
    const a = new Date(targetMs);
    const b = new Date(nowMs);
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }
  function provHasResetRebound(cacheKey, providerId, windowLabel, currentRemPct) {
    const key = String(cacheKey || "").trim();
    const pid = String(providerId || "").trim();
    if ((!key && !pid) || !Number.isFinite(currentRemPct)) return false;
    const hist = (key && provHistCache[key]) || (pid && provHistCache[pid]);
    if (!Array.isArray(hist) || hist.length < 2) return false;
    const prev = hist[hist.length - 2];
    const prevWins = Array.isArray(prev?.windows) ? prev.windows : [];
    const match = prevWins.find((w) => String(w?.label || "").trim() === String(windowLabel || "").trim()) || prevWins[0];
    if (!match) return false;
    const prevUsed = Number(match.usedPercent);
    if (!Number.isFinite(prevUsed)) return false;
    const prevRem = Math.max(0, Math.min(100, 100 - prevUsed));
    return (currentRemPct - prevRem) >= 5;
  }
  function provExtractDateOnlyCalendar(resetAt, resetLabel, nowMs = Date.now()) {
    const rawLbl = String(resetLabel || "").trim();
    const rawAt = String(resetAt || "").trim();
    const now = new Date(nowMs);
    const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const resolveYear = (mon, day) => {
      let yr = now.getFullYear();
      let cand = new Date(yr, mon, day).getTime();
      if (cand < todayMid - 180 * 864e5) yr += 1;
      return { yr, mon, day };
    };
    const mZh = rawLbl.match(/(\\d{1,2})\\s*月\\s*(\\d{1,2})\\s*[日号]/);
    if (mZh) return resolveYear(Number(mZh[1]) - 1, Number(mZh[2]));
    const mIsoLbl = rawLbl.match(/(\\d{4})-(\\d{1,2})-(\\d{1,2})/);
    if (mIsoLbl) return { yr: Number(mIsoLbl[1]), mon: Number(mIsoLbl[2]) - 1, day: Number(mIsoLbl[3]) };
    const mEn = rawLbl.match(/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\s+(\\d{1,2})/i);
    if (mEn) {
      const months = { jan:0, feb:1, mar:2, apr:3, may:4, jun:5, jul:6, aug:7, sep:8, oct:9, nov:10, dec:11 };
      return resolveYear(months[mEn[1].slice(0, 3).toLowerCase()], Number(mEn[2]));
    }
    const mMd = rawLbl.match(/(?:^|\\s)(\\d{1,2})-(\\d{1,2})(?:\\s|$)/);
    if (mMd) return resolveYear(Number(mMd[1]) - 1, Number(mMd[2]));
    const mIsoAt = rawAt.match(/^(\\d{4})-(\\d{1,2})-(\\d{1,2})$/);
    if (mIsoAt) return { yr: Number(mIsoAt[1]), mon: Number(mIsoAt[2]) - 1, day: Number(mIsoAt[3]) };
    return null;
  }
  function provCountdownText(resetAt, resetLabel, suffix = "后重置", opts = {}) {
    const raw = String(resetLabel || "").trim();
    const isExpiry = String(suffix || "").includes("到期");
    const maxWindowHours = Number(opts?.maxWindowHours || 0);
    const hasUsed = opts?.usedPercent !== undefined && opts?.usedPercent !== null && Number.isFinite(Number(opts.usedPercent));
    const hasRem = opts?.remainingPercent !== undefined && opts?.remainingPercent !== null && Number.isFinite(Number(opts.remainingPercent));
    const remPct = hasRem
      ? Math.max(0, Math.min(100, Number(opts.remainingPercent)))
      : (hasUsed ? Math.max(0, Math.min(100, 100 - Number(opts.usedPercent))) : null);
    const isDateOnly = provIsDateOnlyResetSpec(resetAt, raw);
    const expiredText = isExpiry ? "已到期" : (maxWindowHours > 0 && maxWindowHours <= 12 ? "已过重置 · 待同步" : "已到重置");
    const resolveExpiredText = (targetMs) => {
      if (isExpiry) return "已到期";
      if (maxWindowHours > 0 && maxWindowHours <= 12) return "已过重置 · 待同步";
      if (remPct !== null && remPct >= 99.9) return "已重置";
      if (remPct !== null && provHasResetRebound(opts?.cacheKey, opts?.providerId, opts?.windowLabel, remPct)) return "已重置";
      if (isDateOnly && provIsSameLocalDay(targetMs, Date.now())) return "今日重置";
      if (remPct !== null && remPct < 99.9) return "未重置";
      return expiredText;
    };
    if (isDateOnly) {
      const cal = provExtractDateOnlyCalendar(resetAt, raw, Date.now());
      if (cal) {
        const now = new Date();
        const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        const targetMid = new Date(cal.yr, cal.mon, cal.day).getTime();
        const dayDiff = Math.round((targetMid - todayMid) / 864e5);
        const mdLabel = (cal.mon + 1) + "月" + cal.day + "日";
        if (dayDiff > 0) return dayDiff + "天" + suffix + "（" + mdLabel + "）";
        if (dayDiff === 0) {
          if (!isExpiry && remPct !== null && remPct >= 99.9) return "已重置";
          return isExpiry ? ("今日到期（" + mdLabel + "）") : "今日重置";
        }
        return resolveExpiredText(targetMid);
      }
    }
    const formatTargetTs = (t) => {
      if (!Number.isFinite(t)) return "";
      const ms = t - Date.now();
      if (ms <= 0) return resolveExpiredText(t);
      // Hard guard: a 5h rolling window can never legitimately display 20+ hours remaining (stale HH:MM rolled +24h)
      if (!isExpiry && maxWindowHours > 0 && ms > (maxWindowHours + 1) * 3600 * 1000) {
        return resolveExpiredText(t);
      }
      return provCountdown(new Date(t).toISOString(), suffix);
    };
    if (resetAt) {
      const t = provParseIsoOrDateMs(resetAt, { endOfDay: isExpiry });
      const cd = formatTargetTs(t);
      if (cd) return cd;
    }
    // Already a countdown string like "4小时12分钟后重置" or "5天1小时后重置"
    if (raw && /后重置|后到期|后$/.test(raw)) {
      const syncedMs = opts?.syncedAt ? Date.parse(String(opts.syncedAt)) : NaN;
      const cdMs = Number.isFinite(syncedMs) ? provParseCountdownMs(raw) : NaN;
      if (Number.isFinite(syncedMs) && Number.isFinite(cdMs) && cdMs > 0) {
        const liveCd = formatTargetTs(syncedMs + cdMs);
        if (liveCd) return liveCd;
      }
      return raw;
    }
    const ts = provParseResetLabelToMs(raw, opts);
    if (Number.isFinite(ts)) {
      return formatTargetTs(ts);
    }
    return raw;
  }
  window.__gcProvCountdownText = provCountdownText;
  function provParseCountdownMs(label) {
    const raw = String(label || "").trim();
    if (!raw) return NaN;
    let total = 0, hit = false;
    const dM = raw.match(/(\\d+)\\s*(?:天|d\\b)/i);
    if (dM) { total += Number(dM[1]) * 86400000; hit = true; }
    const hM = raw.match(/(\\d+)\\s*(?:小时|h\\b)/i);
    if (hM) { total += Number(hM[1]) * 3600000; hit = true; }
    const mM = raw.match(/(\\d+)\\s*(?:分钟|分|m\\b)/i);
    if (mM) { total += Number(mM[1]) * 60000; hit = true; }
    return hit ? total : NaN;
  }
  function provWindowDurationMs(label) {
    const s = String(label || "").toLowerCase();
    if (/5\\s*h|5\\s*小时|当前/.test(s)) return 5 * 3600000;
    if (/7\\s*d|7\\s*天|周|week/.test(s)) return 7 * 86400000;
    if (/30\\s*d|月|month/.test(s)) return 30 * 86400000;
    return 7 * 86400000;
  }
  function provComputePace(w) {
    if (!w) return null;
    const rawLbl = String(w.resetLabel || "");
    if (/满额|full|idle/i.test(rawLbl) && Number(w.usedPercent || 0) <= 0.1) return null;
    const durationMs = provWindowDurationMs(w.label);
    let remMs = NaN;
    if (w.resetAt) {
      const t = Date.parse(w.resetAt);
      if (Number.isFinite(t)) remMs = t - Date.now();
    }
    if (!Number.isFinite(remMs) && w.resetLabel) {
      remMs = provParseCountdownMs(w.resetLabel);
      if (!Number.isFinite(remMs)) {
        const t = provParseResetLabelToMs(w.resetLabel, { syncedAt: w.syncedAt, maxWindowHours: w.maxWindowHours });
        if (Number.isFinite(t)) remMs = t - Date.now();
      }
    }
    if (w.maxWindowHours && Number.isFinite(remMs) && remMs > (Number(w.maxWindowHours) + 1) * 3600 * 1000) {
      return null;
    }
    const used = Math.min(100, Math.max(0, Number(w.usedPercent) || 0));
    const actualRem = Math.max(0, Math.round((100 - used) * 10) / 10);
    let elapsedPct = typeof w.elapsedPct === "number" ? w.elapsedPct : NaN;
    if (!Number.isFinite(elapsedPct)) {
      if (!Number.isFinite(remMs) || remMs < 0) return null;
      const clampedRem = Math.min(durationMs, Math.max(0, remMs));
      elapsedPct = ((durationMs - clampedRem) / durationMs) * 100;
    } else if (!Number.isFinite(remMs)) {
      remMs = durationMs * Math.max(0, (100 - elapsedPct) / 100);
    }
    const idealRemPct = Math.max(0, Math.min(100, Math.round((100 - elapsedPct) * 10) / 10));
    const paceDelta = Math.round(actualRem - idealRemPct);
    const elapsedMs = durationMs * (elapsedPct / 100);
    let survives = true;
    let etaText = "按当前速度，能撑到重置";
    let msToEmpty = Infinity;
    if (actualRem <= 0) {
      survives = false;
      msToEmpty = 0;
      etaText = "当前周期额度已用完";
    } else if (used > 0.5 && elapsedMs > 60000) {
      const ratePerMs = used / elapsedMs;
      msToEmpty = actualRem / ratePerMs;
      if (msToEmpty < remMs) {
        survives = false;
        const etaTs = Date.now() + msToEmpty;
        const etaCd = provCountdown(new Date(etaTs).toISOString()).replace(/后重置$/, "后用完");
        etaText = "预计 " + provFormatDateShort(etaTs) + " 用完（" + etaCd + "）";
      }
    }
    const cycleStartTs = Date.now() - elapsedMs;
    const resetTs = Date.now() + Math.max(0, remMs);
    return {
      label: w.label || "",
      durationMs,
      elapsedPct: Math.max(0, Math.min(100, elapsedPct)),
      idealRemPct,
      actualRem,
      paceDelta,
      survives,
      msToEmpty,
      remMs: Math.max(0, remMs),
      cycleStartTs,
      resetTs,
      etaText,
    };
  }
  function provFormatResetShort(resetAt) {
    const t = Date.parse(resetAt);
    if (!Number.isFinite(t)) return "";
    const d = new Date(t);
    const mm = d.getMonth() + 1, dd = d.getDate();
    const hh = String(d.getHours()).padStart(2, "0"), mi = String(d.getMinutes()).padStart(2, "0");
    return mm + "月" + dd + "日 " + hh + ":" + mi;
  }
  function provToLocalInputValue(iso) {
    const t = Date.parse(iso); if (!Number.isFinite(t)) return "";
    const d = new Date(t - new Date().getTimezoneOffset() * 60000);
    return d.toISOString().slice(0, 16);
  }
  function provBarColor(remPct) {
    if (remPct <= 10) return "var(--q-danger,#c0392b)";
    if (remPct <= 30) return "var(--q-warn,#c27c1a)";
    return "var(--q-purple,#6b5bd6)";
  }
  function provFormatLocalHm(iso) {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return "";
    try {
      return new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
    } catch {
      return String(iso || "").slice(11, 16);
    }
  }
  function provFormatDateShort(ts) {
    const d = new Date(ts);
    if (!Number.isFinite(d.getTime())) return "";
    return (d.getMonth() + 1) + "月" + d.getDate() + "日 " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  let provFoldOpenState = true;
  function provGetFoldOpen() {
    return provFoldOpenState;
  }
  function provSetFoldOpen(isOpen) {
    provFoldOpenState = Boolean(isOpen);
  }
  let provSaveCacheTimer = null;
  function provFlushLocalCacheNow() {
    if (provSaveCacheTimer) {
      clearTimeout(provSaveCacheTimer);
      provSaveCacheTimer = null;
    }
    try {
      localStorage.setItem("gc_providers_cache_v2", JSON.stringify({ cfg: provCfg, snapCache: provSnapCache, histCache: provHistCache }));
    } catch {}
  }
  function provSaveLocalCache(immediate = false) {
    if (immediate) {
      provFlushLocalCacheNow();
      return;
    }
    if (provSaveCacheTimer) return;
    provSaveCacheTimer = setTimeout(() => {
      provSaveCacheTimer = null;
      provFlushLocalCacheNow();
    }, 400);
  }
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("pagehide", () => { if (provSaveCacheTimer) provFlushLocalCacheNow(); });
    window.addEventListener("beforeunload", () => { if (provSaveCacheTimer) provFlushLocalCacheNow(); });
  }
  function provHydrateLocalCache() {
    try {
      const raw = localStorage.getItem("gc_providers_cache_v2") || localStorage.getItem("gc_providers_cache_v1");
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (parsed?.cfg && Array.isArray(parsed.cfg.providers)) {
        provCfg = parsed.cfg;
        if (parsed.snapCache && typeof parsed.snapCache === "object") Object.assign(provSnapCache, parsed.snapCache);
        if (parsed.histCache && typeof parsed.histCache === "object") Object.assign(provHistCache, parsed.histCache);
        return true;
      }
    } catch {}
    return false;
  }

  function provVisibleDiscoveryCandidates(disc) {
    const raw = disc?.enabled && Array.isArray(disc.candidates) ? disc.candidates : [];
    return raw.filter((c) => c && c.status !== "proxy" && c.status !== "discontinued");
  }

  function provApplyDiscoveryPayload(disc, settings) {
    if (disc && typeof disc === "object") {
      provDiscovery = disc;
      const visibleCands = provVisibleDiscoveryCandidates(disc);
      const validIds = new Set(visibleCands.map((c) => c.candidateId));
      for (const old of [...provDiscoverySelected]) {
        if (!validIds.has(old)) provDiscoverySelected.delete(old);
      }
      for (const c of visibleCands) {
        if (c.status === "ok" || c.status === "changed") provDiscoverySelected.add(c.candidateId);
      }
      provSyncHeaderManageBtn(visibleCands.length);
    }
    if (settings && typeof settings === "object") {
      provDiscoverySettings = {
        enabled: Boolean(settings.enabled),
        ignoredFingerprints: Array.isArray(settings.ignoredFingerprints) ? settings.ignoredFingerprints : [],
      };
    }
    if (settings && typeof window.__gcSyncDiscoverySettingsUi === "function") {
      window.__gcSyncDiscoverySettingsUi(settings);
    }
  }
  async function provRefreshDrawerChannelState() {
    try {
      const uni = await api("/api/cooperation/quota/unified");
      if (uni?.channelSwitches) provChannelSwitches = uni.channelSwitches;
    } catch {}
    if (provDrawerOpen) provRender();
  }
  window.__gcRefreshDrawerChannelState = provRefreshDrawerChannelState;
  window.__gcApplyDiscoveryPayload = (disc, settings, opts = {}) => {
    provApplyDiscoveryPayload(disc, settings);
    if (opts?.openDrawer) {
      provDrawerOpen = true;
      provDrawerScrollToDiscovery = true;
    }
    provRender();
  };
  window.__gcOpenManageModelsDrawer = ({ scrollToDiscovery = false, scrollToSettings = false, expandRefresh = false } = {}) => {
    provDrawerOpen = true;
    provDrawerScrollToDiscovery = Boolean(scrollToDiscovery);
    provDrawerScrollToSettings = Boolean(scrollToSettings);
    if (expandRefresh) provDrawerExpandRefresh = true;
    provRender();
    provRefreshDrawerChannelState();
  };

  function provSyncHeaderManageBtn(pendingDiscCount = 0) {
    const btn = document.getElementById("provDrawerBtn");
    const badge = document.getElementById("provDrawerBadge");
    if (!btn) return;
    const count = Math.max(0, Number(pendingDiscCount) || 0);
    btn.classList.toggle("has-pending", count > 0);
    btn.title = count > 0
      ? ("管理模型（发现 " + count + " 个未添加的本机已登录账号）")
      : "管理与添加模型额度（自动发现 / 手动接入）";
    if (badge) {
      badge.textContent = "";
      badge.style.display = count > 0 ? "inline-block" : "none";
    }
  }
  const initHeaderManageBtn = document.getElementById("provDrawerBtn");
  if (initHeaderManageBtn) {
    initHeaderManageBtn.onclick = () => window.__gcOpenManageModelsDrawer?.();
  }

  // Never auto-open the Manage Models drawer on launch/reload/onboarding; pending counts are surfaced via the prominent header button badge.
  window.__gcMaybeAutoOpenDiscoveryDrawer = () => false;

  async function provLoad(attempt = 0) {
    const root = provRoot(); if (!root) return;
    if (root.style.display === "none") root.style.display = "block";
    const hadWarmCache = attempt === 0 && provHydrateLocalCache();
    if (hadWarmCache) {
      provRender();
    } else if (attempt === 0) {
      root.innerHTML =
        '<details class="quota-section-fold" data-quota-fold="providers" open>' +
          '<summary class="quota-section-head">' +
            '<span class="quota-section-fold-title"><span class="fold-caret" aria-hidden="true">▸</span><span>模型额度总览</span></span>' +
            '<span class="card-meta">正在加载…</span>' +
          '</summary>' +
        '</details>';
    }
    try {
      const r = await api("/api/cooperation/providers");
      provCfg = r.config;
      // B2: Hydrate last-good unified records immediately on restart/reload before live refresh
      if (Array.isArray(r.unifiedRecords)) {
        for (const rec of r.unifiedRecords) {
          if (!rec || !rec.providerId || !rec.accountId) continue;
          const k = rec.providerId + ":" + rec.accountId;
          const balWin = (rec.windows || []).find((w) => w.kind === "balance");
          const credWin = (rec.windows || []).find((w) => w.kind === "credits_pool");
          const recHasFt = Boolean(rec.freeTier && Number(rec.freeTier.totalModels) > 0);
          const recSnap = {
            providerId: rec.providerId,
            accountId: rec.accountId,
            ...(rec.accountLabel ? { accountLabel: rec.accountLabel } : {}),
            plan: rec.plan || "",
            windows: (rec.windows || []).filter((w) => w.kind !== "balance"),
            balance: balWin ? { amount: balWin.remaining, currency: String(balWin.unit || "usd").toUpperCase() } : null,
            ...(credWin ? { credits: { remaining: credWin.remaining, total: credWin.total, unit: "积分" } } : {}),
            ...(recHasFt ? {
              freeTier: rec.freeTier,
              freeTierStatus: rec.status === "ok" ? "ok" : (rec.status || "ok"),
              freeTierUpdatedAt: rec.updatedAt || null,
            } : {}),
            source: rec.source,
            status: rec.status,
            errorCode: rec.errorCode || null,
            stale: Boolean(rec.stale),
            updatedAt: rec.updatedAt,
            note: rec.statusMessage || "",
            unifiedRecord: rec,
          };
          const existing = provSnapCache[k];
          if (!existing) {
            provSnapCache[k] = recSnap;
          } else {
            const existingHasFt = Boolean(existing.freeTier && Number(existing.freeTier.totalModels) > 0);
            const recMs = rec.updatedAt ? Date.parse(rec.updatedAt) : 0;
            const existMs = existing.updatedAt ? Date.parse(existing.updatedAt) : 0;
            const merged = (Number.isFinite(recMs) && Number.isFinite(existMs) && recMs > existMs)
              ? {
                  ...existing,
                  ...recSnap,
                  ...(existing.keyConnected && recSnap.keyConnected === undefined ? { keyConnected: existing.keyConnected, keyStatus: existing.keyStatus, keyNote: existing.keyNote } : {}),
                }
              : {
                  ...existing,
                  ...(recHasFt && !existingHasFt ? {
                    freeTier: rec.freeTier,
                    freeTierStatus: recSnap.freeTierStatus,
                    freeTierUpdatedAt: recSnap.freeTierUpdatedAt,
                  } : {}),
                  ...(rec.accountLabel && !existing.accountLabel ? { accountLabel: rec.accountLabel } : {}),
                  unifiedRecord: existing.unifiedRecord || rec,
                };
            if (merged.throttled && merged.throttleReason !== "rate_limited") {
              merged.throttled = false;
              merged.retryAfterMs = 0;
            }
            provSnapCache[k] = merged;
          }
        }
      }
      if (r.channelSwitches) provChannelSwitches = r.channelSwitches;
      provApplyDiscoveryPayload(r.discovery, r.discoverySettings);
      provSaveLocalCache();
    } catch (err) {
      if (attempt < 5) { setTimeout(() => provLoad(attempt + 1), 1000 * (attempt + 1)); return; }
      if (!hadWarmCache) {
        root.innerHTML = '<div class="card" style="display:block;padding:10px 12px;margin-bottom:10px;"><b>其他模型额度</b> <span class="card-meta">加载失败' + (err?.message ? "（" + esc(err.message) + "）" : "") + '</span> <button type="button" class="btn xs" onclick="location.reload()">重新加载</button></div>';
      }
      return;
    }
    provRender();
    if (provRefreshIntervalMin > 0) {
      provFetchAll({ auto: true, reason: "startup" });
    }
  }

  function provHideLegacy() {
    const dash = document.getElementById("quotaDashboardRoot");
    if (!dash) return;
    dash.querySelectorAll(".quota-section-fold-title").forEach(el => {
      if (el.textContent.includes("DeepSeek 额度与余额")) {
        const sec = el.closest("details") || el.parentElement;
        if (sec && sec.style.display !== "none") {
          sec.dataset.provLegacyHidden = "1";
          sec.style.display = "none";
        }
      }
    });
  }
  (function bindProvLegacyObserver() {
    const dash = document.getElementById("quotaDashboardRoot");
    if (!dash || typeof MutationObserver === "undefined") return;
    new MutationObserver(() => provHideLegacy()).observe(dash, { childList: true });
  })();

  const provActiveAlertsByKey = {};

  function provHandleQuotaAlertResponse(key, r) {
    if (!key || !r) return;
    if (Array.isArray(r.low_alerts)) {
      provActiveAlertsByKey[key] = r.low_alerts;
    }
    if (Array.isArray(r.quota_notifications) && r.quota_notifications.length && window.webkit?.messageHandlers?.notifyLowQuota) {
      const deliveries = Array.isArray(r.quota_notification_deliveries) ? r.quota_notification_deliveries : [];
      r.quota_notifications.forEach((note, idx) => {
        if (!deliveries[idx]?.ok) {
          try {
            window.webkit.messageHandlers.notifyLowQuota.postMessage({
              title: note.title || "额度偏低",
              body: note.body || "",
              id: note.id || "",
            });
          } catch {}
        }
      });
    }
  }

  function provAcctDisplayName(p, acct, snap = null) {
    const isPlaceholder = (s) => !s || s === "主账号";
    const lbl = String(acct?.label || "").trim();
    if (!isPlaceholder(lbl)) return lbl;
    const snapLbl = String(snap?.accountLabel || snap?.unifiedRecord?.accountLabel || "").trim();
    if (!isPlaceholder(snapLbl) && snapLbl !== "本机已登录") return snapLbl;
    const ident = String(acct?.identity || acct?.email || acct?.username || acct?.accountName || acct?.workbuddySync?.accountName || "").trim();
    if (!isPlaceholder(ident)) return ident;
    const rawId = String(acct?.id || "").trim();
    const pid = String(p?.id || "").trim();
    if (rawId && pid && rawId !== pid + "-main" && rawId.startsWith(pid + "-") && rawId.length > pid.length + 5) {
      const tail = rawId.slice(-4);
      if (pid === "bailian-plan" || pid === "bailian-intl") return "百炼账号 ···" + tail;
      return "账号 ···" + tail;
    }
    if (pid === "bailian-plan" || pid === "bailian-intl") return acct?.hasKey ? "套餐 Key 账号" : "百炼 CLI 账号";
    if (pid === "bailian-api") return acct?.hasKey ? "百炼按量 Key 账号" : "百炼 CLI 账号";
    if (acct?.slotRef || acct?.fingerprint) return "本机已登录";
    return acct?.hasKey ? "API Key 账号" : "本机已登录";
  }

  function provFormatTokensCompact(n) {
    const num = Number(n);
    if (!Number.isFinite(num) || num < 0) return "0";
    if (num >= 100_000_000) return (Math.round((num / 100_000_000) * 100) / 100).toLocaleString() + " 亿";
    if (num >= 10_000) {
      const wan = num / 10_000;
      return (wan >= 100 ? Math.round(wan) : Math.round(wan * 10) / 10).toLocaleString() + " 万";
    }
    return Math.round(num).toLocaleString();
  }

  function provRenderFreeTierTrendHtml(hist, ft) {
    const pts = (Array.isArray(hist) ? hist : [])
      .filter((p) => p && Number.isFinite(Number(p.freeTierRemaining)))
      .map((p) => ({ ts: Number(p.ts), rem: Number(p.freeTierRemaining) }));
    if (pts.length < 2) return "";
    const minRem = Math.min(...pts.map((p) => p.rem));
    const maxRem = Math.max(...pts.map((p) => p.rem));
    // Skip rendering an empty flat line with gridlines when consumption has not changed
    if (maxRem <= minRem) return "";
    const curRem = Number(ft?.totalRemainingTokens || 0);
    const maxVal = Math.max(Number(ft?.totalGrantTokens || 0), curRem, maxRem, 1);
    const t0 = pts[0].ts;
    const t1 = Math.max(pts[pts.length - 1].ts, t0 + 1);
    const yOf = (v) => Math.round(42 - (Math.min(1, Math.max(0, v / maxVal)) * 34));
    const coords = pts.map((p) => {
      const x = Math.round(2 + ((p.ts - t0) / (t1 - t0)) * 396);
      return x + "," + yOf(p.rem);
    }).join(" ");
    const curPct = Math.round((curRem / maxVal) * 100);
    return '<div class="prov-trend-box prov-ft-trend">' +
      '<div class="prov-trend-head">' +
        '<div class="prov-trend-legend"><span><i style="background:var(--q-ok,#2563eb)"></i>消耗趋势 · 剩余 ' + curPct + '%</span></div>' +
        '<span class="prov-trend-note">' + esc(provFormatTokensCompact(curRem)) + ' tok</span>' +
      '</div>' +
      '<div class="prov-trend-plot">' +
        '<svg class="prov-trend-svg prov-ft-trend-svg" viewBox="0 0 400 48" preserveAspectRatio="none">' +
          '<line x1="0" y1="8" x2="400" y2="8" class="prov-grid-line"/>' +
          '<line x1="0" y1="42" x2="400" y2="42" class="prov-grid-line"/>' +
          '<polyline fill="none" stroke="var(--q-ok,#2563eb)" stroke-width="2" points="' + coords + '"/>' +
        '</svg>' +
      '</div>' +
    '</div>';
  }

  function provRankFreeTierTopUsage(models) {
    return (Array.isArray(models) ? models.slice() : []).sort((a, b) => {
      const aUsed = Number.isFinite(Number(a?.used)) ? Number(a.used) : (a?.total ? Math.max(0, Number(a.total) - Number(a.remaining || 0)) : 0);
      const bUsed = Number.isFinite(Number(b?.used)) ? Number(b.used) : (b?.total ? Math.max(0, Number(b.total) - Number(b.remaining || 0)) : 0);
      const aUsedPct = a?.total > 0 ? (aUsed / Number(a.total)) : 0;
      const bUsedPct = b?.total > 0 ? (bUsed / Number(b.total)) : 0;
      if (Math.abs(aUsedPct - bUsedPct) > 1e-6) return bUsedPct - aUsedPct;
      if (aUsed !== bUsed) return bUsed - aUsed;
      const aTot = Number(a?.total || a?.remaining || 0);
      const bTot = Number(b?.total || b?.remaining || 0);
      if (aTot !== bTot) return bTot - aTot;
      if (Number(a?.remaining || 0) !== Number(b?.remaining || 0)) return Number(b?.remaining || 0) - Number(a?.remaining || 0);
      return String(a?.model || "").localeCompare(String(b?.model || ""));
    });
  }

  function provRenderFreeTierSectionHtml(key, ft, hist, hasPlanWindows) {
    if (!ft || !Number(ft.totalModels)) return "";
    const TOP_N = 5;
    const models = Array.isArray(ft.models) ? ft.models : [];
    const activeModels = models.filter((m) => m && m.active);
    const inactiveModels = models.filter((m) => m && !m.active);
    const isExpanded = provFreeTierExpandedKeys.has(key);
    const showInactive = provFreeTierShowInactiveKeys.has(key);
    const showAll = provFreeTierShowAllKeys.has(key);
    const unitMode = provFreeTierUnitMode === "pct" ? "pct" : "token";
    const pinnedQueries = provGetFreeTierPinned(key);
    const pinnedSetLower = new Set(pinnedQueries.map((x) => x.toLowerCase()));
    const draftQuery = String(provFreeTierInputDraftByKey[key] || "");
    const cleanDraft = draftQuery.trim().toLowerCase();
    const expCd = ft.earliestExpiresAt ? provCountdown(ft.earliestExpiresAt, "后到期") : "";
    const expDate = ft.earliestExpiresAt ? String(ft.earliestExpiresAt).slice(0, 10) : "";
    const expTxt = expCd ? (expCd + (expDate ? (" (" + expDate + ")") : "")) : expDate;
    const totalRem = Number(ft.totalRemainingTokens || 0);
    const totalGrant = Number(ft.totalGrantTokens || 0);
    const remPct = totalGrant > 0 ? Math.max(0, Math.min(100, Math.round((totalRem / totalGrant) * 100))) : null;
    const grantTxt = totalGrant > 0 ? (" / " + provFormatTokensCompact(totalGrant)) : "";
    const totalTokenStr = provFormatTokensCompact(totalRem) + grantTxt + " tok";
    const autoStopOff = Number(ft.autoStopOffModels || 0);
    const poolMeta = autoStopOff > 0
      ? (autoStopOff + " 个模型未开即停")
      : (ft.stopOnExhaust === false
        ? "未开即停"
        : (ft.stopOnExhaust === true ? "用完即停" : "独立池"));
    const poolMetaTitle = autoStopOff > 0
      ? (autoStopOff + " 个模型未开启用完即停（可能转按量扣费）")
      : (ft.stopOnExhaust === false
        ? "未开启用完即停（可能转按量扣费）"
        : (ft.stopOnExhaust === true ? "用完即停，不转按量扣费" : ""));
    const poolMetaWarn = autoStopOff > 0 || ft.stopOnExhaust === false;
    const barColor = remPct !== null ? provRingColor(remPct, "ok") : "var(--q-ok,#2563eb)";

    const heroPrimary = unitMode === "pct" && remPct !== null
      ? ("剩余 " + remPct + "%")
      : totalTokenStr;
    const heroSecondary = unitMode === "pct" && remPct !== null
      ? totalTokenStr
      : (remPct !== null ? ("剩余 " + remPct + "%") : "");

    let html = '<div class="prov-ft-box" data-stop-toggle="1">' +
      '<div class="prov-ft-head">' +
        '<div class="prov-ft-head-l">' +
          '<span class="prov-ft-title">免费额度</span>' +
          '<span class="prov-ft-count-pill">全部 ' + esc(String(ft.activeModels || 0) + ' / ' + String(ft.totalModels || 0)) + ' 模型</span>' +
        '</div>' +
        '<div class="prov-ft-unit-seg" role="group" aria-label="免费额度展示单位">' +
          '<button type="button" class="prov-ft-unit-btn' + (unitMode === "token" ? " is-active" : "") + '" data-prov-ft-unit="token">Token</button>' +
          '<button type="button" class="prov-ft-unit-btn' + (unitMode === "pct" ? " is-active" : "") + '" data-prov-ft-unit="pct">%</button>' +
        '</div>' +
      '</div>' +
      '<div class="prov-ft-hero">' +
        '<strong class="prov-ft-total">' + esc(heroPrimary) + '</strong>' +
        (heroSecondary ? '<span class="prov-ft-hero-sub">' + esc(heroSecondary) + '</span>' : '') +
      '</div>';
    if (remPct !== null) {
      html += '<div class="prov-ft-bar-track"><div class="prov-ft-bar-fill" style="width:' + remPct + '%;background:' + barColor + ';"></div></div>';
    }
    const metaParts = [];
    if (poolMeta) metaParts.push(poolMeta);
    if (expTxt) metaParts.push('最快 ' + expTxt);
    html += '<div class="prov-ft-meta-row">' +
      '<span class="prov-ft-meta-txt"' + (poolMetaWarn ? ' style="color:var(--warn,#d97706);"' : '') + (poolMetaTitle ? ' title="' + esc(poolMetaTitle) + '"' : '') + '>' + esc(metaParts.join(" · ")) + '</span>';
    if (models.length) {
      const toggleHint = pinnedQueries.length
        ? ("已选 " + pinnedQueries.length + " 个")
        : (activeModels.length > TOP_N ? ("Top " + TOP_N) : (String(activeModels.length || models.length) + " 个"));
      const btnLabel = isExpanded
        ? "收起模型明细 ▾"
        : ("展开模型明细（" + toggleHint + "）▸");
      html += '<button type="button" class="prov-ft-toggle-btn" data-prov-ft-toggle="' + esc(key) + '">' + esc(btnLabel) + '</button>';
    }
    html += '</div>';

    if (models.length && isExpanded) {
      const matchQuery = (m, qLower) => String(m?.model || "").toLowerCase().includes(qLower);
      const rankedActive = provRankFreeTierTopUsage(activeModels);
      const rankedAll = provRankFreeTierTopUsage(models);
      let displayModels = [];
      let listModeLabel = "";
      let unmatchedQueries = [];

      if (cleanDraft) {
        const searchTerms = cleanDraft.split(/[,，\\s]+/).filter(Boolean);
        displayModels = rankedAll.filter((m) => searchTerms.some((t) => matchQuery(m, t)));
        listModeLabel = '筛选结果（' + displayModels.length + ' / ' + models.length + '）';
      } else if (pinnedQueries.length && !showAll) {
        const seen = new Set();
        for (const q of pinnedQueries) {
          const ql = q.toLowerCase();
          const hits = rankedAll.filter((m) => matchQuery(m, ql));
          if (!hits.length) unmatchedQueries.push(q);
          for (const h of hits) {
            if (!seen.has(h.model)) {
              seen.add(h.model);
              displayModels.push(h);
            }
          }
        }
        listModeLabel = '自定义模型（' + displayModels.length + '）';
      } else if (showAll) {
        displayModels = rankedActive;
        listModeLabel = '全部有额度模型（' + rankedActive.length + '）';
      } else {
        displayModels = rankedActive.slice(0, TOP_N);
        listModeLabel = rankedActive.length > TOP_N
          ? ('用量最高 Top ' + TOP_N + '（共 ' + rankedActive.length + ' 个）')
          : ('全部模型（' + rankedActive.length + '）');
      }

      const hasAnyExp = displayModels.some((m) => m && (m.expiresAt || m.expired || m.exhausted));
      const renderModelRow = (m) => {
        const pct = (m.total && m.total > 0) ? Math.max(0, Math.min(100, Math.round((m.remaining / m.total) * 100))) : null;
        const mExp = m.expiresAt ? (provCountdown(m.expiresAt, "后到期") || String(m.expiresAt).slice(0, 10)) : "";
        const badge = m.expired ? '<span class="tag-quiet">已过期</span>' : (m.exhausted ? '<span class="tag-quiet">已用完</span>' : '');
        const noStopBadge = (m.active && m.autoStop === false) ? ' <span class="tag-quiet" style="color:var(--warn,#d97706);" title="未开启用完即停，用完后可能转按量扣费">未开即停</span>' : '';
        const tokText = provFormatTokensCompact(m.remaining) + (m.total ? (' / ' + provFormatTokensCompact(m.total)) : '');
        const valMain = unitMode === "pct" && pct !== null ? (pct + "%") : tokText;
        const valSub = unitMode === "pct" && pct !== null ? tokText : (pct !== null ? (pct + "%") : "");
        const rowBarColor = pct !== null ? provRingColor(pct, "ok") : "var(--q-ok,#2563eb)";
        const isPinned = pinnedSetLower.has(String(m.model || "").toLowerCase());
        return '<div class="prov-ft-row' + (m.active ? '' : ' is-inactive') + (hasAnyExp ? '' : ' is-no-exp') + '">' +
          '<div class="prov-ft-model-col">' +
            '<span class="prov-ft-model" title="' + esc(m.model) + '">' + esc(m.model) + noStopBadge + '</span>' +
            (pct !== null ? '<div class="prov-ft-mini-bar"><div class="prov-ft-mini-fill" style="width:' + pct + '%;background:' + rowBarColor + ';"></div></div>' : '') +
          '</div>' +
          '<div class="prov-ft-rem" title="' + esc(tokText + (pct !== null ? (' (' + pct + '%)') : '')) + '">' +
            '<span class="prov-ft-rem-main">' + esc(valMain) + '</span>' +
            (valSub ? '<span class="prov-ft-row-pct">' + esc(valSub) + '</span>' : '') +
          '</div>' +
          (hasAnyExp ? ('<span class="prov-ft-exp">' + (badge || esc(mExp || "—")) + '</span>') : '') +
          '<button type="button" class="prov-ft-pin-ico' + (isPinned ? ' is-pinned' : '') + '" data-prov-ft-pin-key="' + esc(key) + '" data-prov-ft-pin-model="' + esc(m.model) + '" title="' + (isPinned ? '移出关注模型' : '固定该模型') + '">' + (isPinned ? '★' : '☆') + '</button>' +
        '</div>';
      };

      html += '<div class="prov-ft-detail">' +
        '<div class="prov-ft-filter-bar">' +
          '<input type="text" class="prov-ft-input" data-prov-ft-input="' + esc(key) + '" value="' + esc(draftQuery) + '" placeholder="输入模型名筛选或回车固定（如 qwen4-max）" autocapitalize="off" autocorrect="off" autocomplete="off" spellcheck="false">' +
          '<button type="button" class="btn xs ghost prov-ft-pin-btn" data-prov-ft-pin-add="' + esc(key) + '">固定</button>' +
        '</div>';

      if (pinnedQueries.length) {
        html += '<div class="prov-ft-chips">' +
          pinnedQueries.map((q) =>
            '<span class="prov-ft-chip">' + esc(q) +
              '<button type="button" class="prov-ft-chip-x" data-prov-ft-unpin-key="' + esc(key) + '" data-prov-ft-unpin="' + esc(q) + '" aria-label="移除 ' + esc(q) + '">×</button>' +
            '</span>'
          ).join("") +
          '<button type="button" class="prov-ft-toggle-btn is-muted" data-prov-ft-clear-pins="' + esc(key) + '">清空</button>' +
        '</div>';
      }

      const canToggleAll = !cleanDraft && (rankedActive.length > TOP_N || pinnedQueries.length > 0);
      html += '<div class="prov-ft-list-head">' +
        '<span class="prov-ft-list-lbl">' + esc(listModeLabel) + '</span>' +
        (canToggleAll
          ? '<button type="button" class="prov-ft-toggle-btn" data-prov-ft-show-all="' + esc(key) + '">' +
              (showAll ? (pinnedQueries.length ? '仅看已选 ▾' : ('仅看 Top ' + TOP_N + ' ▾')) : ('查看全部 ' + rankedActive.length + ' 个 ▸')) +
            '</button>'
          : '') +
      '</div>';

      html += '<div class="prov-ft-list">';
      if (displayModels.length) {
        html += displayModels.map(renderModelRow).join("");
      } else {
        html += '<div class="card-meta" style="padding:6px 2px;">' +
          (cleanDraft ? ('未匹配到包含 “' + esc(draftQuery.trim()) + '” 的模型') : '当前无剩余可用免费额度模型') +
        '</div>';
      }
      if (unmatchedQueries.length) {
        html += '<div class="card-meta" style="padding:4px 2px;">未找到：' + esc(unmatchedQueries.join("、")) + '</div>';
      }
      if (inactiveModels.length && !cleanDraft && (showAll || !pinnedQueries.length)) {
        html += '<div class="prov-ft-inactive-bar">' +
          '<button type="button" class="prov-ft-toggle-btn" data-prov-ft-inactive="' + esc(key) + '">' +
            (showInactive ? ('收起已用完/已过期（' + inactiveModels.length + ' 个）▾') : ('查看已用完/已过期（' + inactiveModels.length + ' 个）▸')) +
          '</button>' +
        '</div>';
        if (showInactive) {
          html += inactiveModels.map(renderModelRow).join("");
        }
      }
      html += '</div></div>';
    }
    if (!hasPlanWindows) {
      html += provRenderFreeTierTrendHtml(hist, ft);
    }
    html += '</div>';
    return html;
  }

  function provBuildAlertModels() {
    if (!provCfg) return [];
    const list = [];
    const enabled = provExternalProviders().filter(x => x.enabled);
    for (const p of enabled) {
      const acct = p.accounts.find(a => a.id === p.activeAccountId) || p.accounts[0];
      if (!acct) continue;
      const key = provCacheKey(p, acct);
      const snap = provSnapCache[key] || null;
      const acctName = String(acct.label || "").trim();
      const showAcct = acctName && acctName !== "主账号";
      const poolId = "prov:" + p.id + ":" + acct.id;
      const hasWindows = Boolean(snap && !snap.error && Array.isArray(snap.windows) && snap.windows.length > 0);
      const hasBalance = Boolean(snap && !snap.error && snap.balance && snap.balance.amount !== null && snap.balance.amount !== undefined);
      const hasFreeTier = Boolean(snap && !snap.error && snap.freeTier && Number(snap.freeTier.totalModels) > 0);
      let mode = "unavailable";
      let unavailableReason = "";
      let currency = "";
      let amountUnit = "";
      let defaultAbs = 100;
      const isSubscriptionAcct = !provAccountHasKey(p, acct) || /free|pro|plus|订阅|套餐|体验|标准|专业|codex|claude|gemini/i.test(String(acct.plan || ""));
      const hasCredits = Boolean(snap && !snap.error && snap.credits && Number.isFinite(Number(snap.credits.remaining)));
      if (hasFreeTier) {
        mode = "dual_pool";
        amountUnit = "tokens";
        defaultAbs = 100000;
      } else if (hasCredits) {
        mode = "dual_pool";
        amountUnit = String(snap.credits.unit || "积分").trim() || "积分";
        defaultAbs = p.id === "trae" ? 50 : 100;
      } else if (hasWindows || (isSubscriptionAcct && snap && !snap.error && p.id !== "bailian-api")) {
        mode = "pct";
      } else if (hasBalance && provAccountHasKey(p, acct)) {
        mode = "balance";
        currency = String(snap.balance.currency || "").trim().toUpperCase();
      } else if (snap?.error) {
        unavailableReason = "快照异常 / 暂不可告警";
      } else if (p.adapter === "balance_api" && !provAccountHasKey(p, acct)) {
        unavailableReason = "未配置 Key / 暂无余额数据";
      } else {
        unavailableReason = "未同步或未校准 / 暂无额度数据";
      }
      list.push({
        id: poolId,
        providerId: p.id,
        accountId: acct.id,
        title: showAcct ? (p.name + " · " + acctName) : p.name,
        short: showAcct ? (p.name + " (" + acctName + ")") : p.name,
        sub: mode === "balance"
          ? ("余额监控" + (currency ? (" · " + currency) : ""))
          : (mode === "dual_pool"
            ? (hasFreeTier ? "免费额度（按模型池）" : (snap?.plan || acct.plan || (amountUnit + "池")))
            : (mode === "pct"
              ? (snap?.plan || acct.plan || provSourceLabel(snap, p))
              : unavailableReason)),
        mode,
        alertable: mode !== "unavailable",
        unavailableReason,
        currency,
        amountUnit,
        defaultAbs,
        maskAccount: showAcct,
        accountLabel: acctName,
      });
    }
    return list;
  }

  function provIsFiveHourWindow(w) {
    if (!w || typeof w !== "object") return false;
    const k = String(w.kind || "").toLowerCase();
    if (k === "5h" || k === "window_5h") return true;
    const lbl = String(w.label || "").trim();
    if (/5\s*(h|小时)|5h\s*滚动/i.test(lbl)) return true;
    if (Number(w.spanMs) > 0 && Number(w.spanMs) <= 6 * 3600 * 1000) return true;
    return false;
  }
  function provPickTotalOrWeeklyWindow(wins) {
    const arr = (Array.isArray(wins) ? wins : []).filter((w) => w && !provIsFiveHourWindow(w));
    if (!arr.length) return null;
    const isTotalOrMonth = (w) => {
      const k = String(w.kind || "").toLowerCase();
      if (k === "window_month" || k === "monthly" || k === "total") return true;
      const lbl = String(w.label || "");
      return /总|月|month|total|cycle|billing/i.test(lbl) && !/周|7\s*(d|天)|week/i.test(lbl);
    };
    const isWeekly = (w) => {
      const k = String(w.kind || "").toLowerCase();
      if (k === "window_week" || k === "weekly") return true;
      const lbl = String(w.label || "");
      return /周|7\s*(d|天)|week/i.test(lbl);
    };
    const monthly = arr.filter(isTotalOrMonth);
    if (monthly.length) return { kind: "total", windows: monthly };
    const weekly = arr.filter(isWeekly);
    if (weekly.length) return { kind: "week", windows: weekly };
    return { kind: "total", windows: arr };
  }

  function provFmtQuotaPct(val) {
    const n = Math.max(0, Math.min(100, Number(val) || 0));
    const rounded1 = Math.round(n * 10) / 10;
    return (Number.isInteger(rounded1) ? String(rounded1) : rounded1.toFixed(1)) + "%";
  }
  function provToneForRemPct(rem) {
    return rem <= 10 ? "danger" : (rem <= 30 ? "warn" : "ok");
  }
  function provCleanPoolWindowLabel(rawLabel, fallbackKind = "") {
    const cleaned = String(rawLabel || "")
      .replace(/^Antigravity\s*额度\s*·\s*/i, "")
      .replace(/滚动额度/g, "")
      .replace(/1周/g, "7d")
      .replace(/每周/g, "周")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned) return cleaned;
    if (fallbackKind === "week" || fallbackKind === "weekly" || fallbackKind === "window_week") return "周限额";
    if (fallbackKind === "total" || fallbackKind === "monthly" || fallbackKind === "window_month") return "周期额度";
    return "";
  }

  window.__GC_PROVIDERS_STATE__ = {
    getAlertModels: provBuildAlertModels,
    getQuotaSummaryForProvider: (providerId, agentId = "") => {
      const aid = String(agentId || "").toLowerCase();
      const pid = String(providerId || "").toLowerCase();
      const d = typeof latestQuotaData !== "undefined" ? latestQuotaData : null;
      // Unified rule: exact same data source & pool naming as the Quota page — NEVER show an untitled mystery percentage.
      if (aid === "agy" || aid === "antigravity-desktop") {
        const pools = Array.isArray(d?.agy_pools) && d.agy_pools.length
          ? d.agy_pools
          : (Array.isArray(d?.pools) ? d.pools.filter((p) => p.pool === "agy_gemini_weekly" || p.pool === "agy_claude_5h") : []);
        const weeklyEntries = [];
        const allEntries = [];
        for (const p of pools) {
          const isClaude = /claude|oss/i.test(String(p.pool || p.title || ""));
          const familyPrefix = isClaude ? "Claude" : "Gemini";
          for (const w of (Array.isArray(p.windows) ? p.windows : [])) {
            const rem = Number(w.pct);
            if (!Number.isFinite(rem)) continue;
            const is5h = provIsFiveHourWindow(w);
            const k = String(w.kind || "").toLowerCase();
            const lbl = String(w.label || "");
            const isWeekly = !is5h && (k === "weekly" || k === "window_week" || /周|7\s*(d|天)|week/i.test(lbl));
            const winShort = is5h ? "5h" : (isWeekly ? "7d" : provCleanPoolWindowLabel(lbl, k) || "周期");
            const poolLabel = familyPrefix + " " + winShort;
            const entry = { label: poolLabel, rem: Math.max(0, Math.min(100, rem)), isWeekly };
            allEntries.push(entry);
            if (isWeekly) weeklyEntries.push(entry);
          }
        }
        if (weeklyEntries.length) {
          const detail = allEntries.map((e) => e.label + " 剩 " + provFmtQuotaPct(e.rem)).join(" · ");
          if (weeklyEntries.length > 1) {
            const orderedWeekly = [...weeklyEntries].sort((a, b) => {
              const aGem = /^gemini/i.test(a.label) ? 0 : 1;
              const bGem = /^gemini/i.test(b.label) ? 0 : 1;
              return aGem - bGem;
            });
            const summaryText = orderedWeekly
              .map((e) => e.label.replace(/^Gemini\b/i, "Gem") + " " + provFmtQuotaPct(e.rem))
              .join(" · ");
            const minRem = Math.min(...orderedWeekly.map((e) => e.rem));
            const maxRem = Math.max(...orderedWeekly.map((e) => e.rem));
            const tone = maxRem <= 10 ? "danger" : (minRem <= 20 ? "warn" : provToneForRemPct(minRem));
            return {
              text: summaryText,
              tone,
              poolLabel: orderedWeekly.map((e) => e.label).join(" / "),
              detail: detail + "（CLI 与桌面版共享账号额度）",
              sharedGroup: "builtin_antigravity",
              pools: allEntries,
            };
          }
          const only = weeklyEntries[0];
          return {
            text: only.label + " 剩 " + provFmtQuotaPct(only.rem),
            tone: provToneForRemPct(only.rem),
            poolLabel: only.label,
            detail: detail + "（CLI 与桌面版共享账号额度）",
            sharedGroup: "builtin_antigravity",
            pools: allEntries,
          };
        }
        if (allEntries.length) {
          return {
            text: "额度见额度页",
            tone: "neutral",
            detail: allEntries.map((e) => e.label + " 剩 " + provFmtQuotaPct(e.rem)).join(" · "),
            sharedGroup: "builtin_antigravity",
            pools: allEntries,
          };
        }
        return null;
      }
      if (aid === "gemini-desktop" || aid === "gemini-app") {
        const gem = d?.gemini_app;
        let weekRem = null;
        if (gem?.weekly_remaining_pct != null && Number.isFinite(Number(gem.weekly_remaining_pct))) {
          weekRem = Math.max(0, Math.min(100, Number(gem.weekly_remaining_pct)));
        } else if (gem?.weekly_used_pct != null && Number.isFinite(Number(gem.weekly_used_pct))) {
          weekRem = Math.max(0, Math.min(100, 100 - Number(gem.weekly_used_pct)));
        }
        if (weekRem !== null) {
          const detailParts = [];
          if (gem?.current_used_pct != null && Number.isFinite(Number(gem.current_used_pct))) {
            detailParts.push("5 小时窗口 剩 " + provFmtQuotaPct(100 - Number(gem.current_used_pct)));
          }
          detailParts.push("周限额 剩 " + provFmtQuotaPct(weekRem));
          return {
            text: "周限额 剩 " + provFmtQuotaPct(weekRem),
            tone: provToneForRemPct(weekRem),
            poolLabel: "周限额",
            detail: detailParts.join(" · "),
            sharedGroup: "builtin_gemini_app",
          };
        }
        return null;
      }
      if (!pid || !provCfg) return null;
      const p = provExternalProviders().find((x) => x.id === pid);
      if (!p) return null;
      const acct = p.accounts.find((a) => a.id === p.activeAccountId) || p.accounts[0];
      if (!acct) return null;
      const snap = provSnapCache[provCacheKey(p, acct)];
      if (!snap) return null;
      const sharedGroup = "prov:" + p.id + ":" + acct.id;
      if (snap.balance && snap.balance.amount !== null && snap.balance.amount !== undefined) {
        const sym = snap.balance.currency === "USD" ? "$" : (snap.balance.currency === "CNY" ? "¥" : "");
        const num = Number(snap.balance.amount);
        const txt = "余额 " + sym + snap.balance.amount + (sym ? "" : (" " + (snap.balance.currency || "")));
        return {
          text: txt,
          tone: Number.isFinite(num) && num <= 5 ? "warn" : "ok",
          detail: (p.name || pid) + " " + txt,
          sharedGroup,
        };
      }
      if (snap.credits && Number.isFinite(Number(snap.credits.remaining))) {
        const remC = Number(snap.credits.remaining);
        const totC = Number(snap.credits.total);
        const unit = snap.credits.unit || "积分";
        if (Number.isFinite(totC) && totC > 0) {
          const pct = Math.max(0, Math.min(100, (remC / totC) * 100));
          return {
            text: unit + " 剩 " + provFmtQuotaPct(pct),
            tone: provToneForRemPct(pct),
            detail: unit + "剩余 " + remC.toLocaleString() + " / " + totC.toLocaleString(),
            sharedGroup,
          };
        }
        return {
          text: unit + "剩 " + remC.toLocaleString(),
          tone: remC <= 0 ? "danger" : "ok",
          detail: (p.name || pid) + " 剩余 " + remC.toLocaleString() + " " + unit,
          sharedGroup,
        };
      }
      const picked = provPickTotalOrWeeklyWindow(snap.windows);
      if (picked && picked.windows.length) {
        const items = picked.windows
          .map((w) => {
            if (w.usedPercent == null || !Number.isFinite(Number(w.usedPercent))) return null;
            const rem = Math.max(0, Math.min(100, 100 - Number(w.usedPercent)));
            const lbl = provCleanPoolWindowLabel(w.label, w.kind || picked.kind);
            return { label: lbl, rem };
          })
          .filter(Boolean);
        if (items.length) {
          items.sort((a, b) => a.rem - b.rem);
          const tightest = items[0];
          const detail = items.map((x) => (x.label || "周期额度") + " 剩 " + provFmtQuotaPct(x.rem)).join(" · ");
          if (!tightest.label && items.length > 1) {
            return { text: "额度见额度页", tone: "neutral", detail, sharedGroup };
          }
          const finalLabel = tightest.label || (picked.kind === "week" ? "周限额" : "周期额度");
          return {
            text: finalLabel + " 剩 " + provFmtQuotaPct(tightest.rem),
            tone: provToneForRemPct(tightest.rem),
            poolLabel: finalLabel,
            detail: items.length > 1 ? (detail + "（多池取最紧缺）") : detail,
            sharedGroup,
          };
        }
      }
      return null;
    },
    getActiveLowAlerts: () => {
      if (!provCfg) return [];
      const out = [];
      for (const p of provExternalProviders().filter(x => x.enabled)) {
        const acct = p.accounts.find(a => a.id === p.activeAccountId) || p.accounts[0];
        if (!acct) continue;
        const arr = provActiveAlertsByKey[provCacheKey(p, acct)];
        if (Array.isArray(arr) && arr.length) out.push(...arr);
      }
      return out;
    },
  };

  async function provSave() {
    const payload = { version: provCfg.version || 1, activeProviderId: provCfg.activeProviderId, providers: provCfg.providers };
    const r = await api("/api/cooperation/providers/config", { method: "POST", body: JSON.stringify({ config: payload }) });
    provCfg = r.config;
    if (r?.channelSwitches) provChannelSwitches = r.channelSwitches;
    provSaveLocalCache(); provRender();
    if (typeof window.__gcRefreshQuotaAlertPanel === "function") window.__gcRefreshQuotaAlertPanel();
  }

  async function provFetchOne(providerId, forceRender = false) {
    if (!provCfg || provRefreshingPids.has(providerId)) return;
    const p = provExternalProviders().find(x => x.id === providerId);
    if (!p) return;
    const acct = p.accounts.find(a => a.id === p.activeAccountId) || p.accounts[0];
    if (!acct) return;
    if (provIsUnofficialToggleable(p.id, acct) && provChannelSwitches && !provIsAccountChannelEnabled(p.id, acct.id)) {
      if (forceRender) provRender();
      return;
    }
    const key = provCacheKey(p, acct);
    provRefreshingPids.add(providerId);
    let fetchErr = null;
    try {
      if ((p.id === "muse" || p.adapter === "muse_app") && window.webkit?.messageHandlers?.syncMuseAppQuota) {
        const synced = await provSyncMuseApp({ accountId: acct.id, silentOnly: false, showFeedback: false });
        if (synced) return { ok: true, snapshot: key ? provSnapCache[key] : null };
      }
      if ((p.id === "workbuddy" || p.id === "workbuddy-intl") && !acct.hasKey && window.webkit?.messageHandlers?.syncWorkBuddyAppQuota) {
        const synced = await provSyncWorkBuddyApp({ providerId: p.id, accountId: acct.id, silentOnly: false, showFeedback: false });
        if (synced) return { ok: true, snapshot: key ? provSnapCache[key] : null };
      }
      const r = await api("/api/cooperation/providers/quota", {
        method: "POST",
        body: JSON.stringify({ providerId: p.id, accountId: acct.id, force: true, reason: "manual" }),
      });
      if (r?.config) provCfg = r.config;
      if (key && r?.snapshot) provSnapCache[key] = r.snapshot;
      if (key && Array.isArray(r?.history)) provHistCache[key] = r.history;
      provHandleQuotaAlertResponse(key, r);
      provLastRefreshAt = Date.now();
      provSaveLocalCache(true);
    } catch (err) {
      fetchErr = err;
    } finally {
      provRefreshingPids.delete(providerId);
    }
    if (forceRender || !provIsUserEditing()) provRender();
    if (typeof window.__gcRefreshQuotaAlertPanel === "function") window.__gcRefreshQuotaAlertPanel();
    return {
      ok: !fetchErr,
      error: fetchErr ? String(fetchErr?.message || fetchErr) : "",
      snapshot: key ? provSnapCache[key] : null,
    };
  }

  async function provSyncMuseApp({ accountId = "", silentOnly = false, onlyIfRunning = false, showFeedback = true, deferRender = false } = {}) {
    if (!provCfg) return false;
    const museProv = provExternalProviders().find((x) => x.id === "muse" || x.adapter === "muse_app");
    if (!museProv) return false;
    const museAcct = museProv.accounts.find((a) => a.id === (accountId || museProv.activeAccountId)) || museProv.accounts[0];
    if (!museAcct) return false;
    const res = await callNativeSyncMuseQuota(museAcct.id, silentOnly, onlyIfRunning);
    if (!res?.ok) {
      if (!silentOnly || !res?.silent_skip) {
        provMuseLastError = res?.no_bridge
          ? "在浏览器里无法同步，请在 cooperation App 内打开"
          : (res?.hint || "暂未读取到 Muse.app 设置页用量，请确认 Muse.app 已打开并登录");
        if (!deferRender) provScheduleRender();
      }
      if (showFeedback && !silentOnly) {
        toast(provMuseLastError);
      }
      return false;
    }
    provMuseLastError = "";
    try {
      const saved = await api("/api/cooperation/providers/muse-sync", {
        method: "POST",
        body: JSON.stringify({
          accountId: museAcct.id,
          usedPercent: res.used_pct,
          plan: res.plan || "",
          resetLabel: res.reset_label || "",
          source: "muse_app_ax",
        }),
      });
      if (saved?.config) provCfg = saved.config;
      const k = provCacheKey(museProv, museAcct);
      if (k && saved?.snapshot) provSnapCache[k] = saved.snapshot;
      if (k && Array.isArray(saved?.history)) provHistCache[k] = saved.history;
      if (k) provMarkAutoPoll(k, Date.now());
      provHandleQuotaAlertResponse(k, saved);
      provLastRefreshAt = Date.now();
      provSaveLocalCache();
      if (!deferRender) provScheduleRender();
      if (typeof window.__gcRefreshQuotaAlertPanel === "function") window.__gcRefreshQuotaAlertPanel();
      if (showFeedback) {
        const rem = Math.max(0, Math.round((100 - (Number(res.used_pct) || 0)) * 10) / 10);
        toast("✓ 已同步 Muse.app 用量（周剩余 " + rem + "%）");
      }
      return true;
    } catch (err) {
      provMuseLastError = "保存 Muse.app 同步结果失败：" + (err?.message || err);
      if (!deferRender) provScheduleRender();
      if (showFeedback) toast(provMuseLastError);
      return false;
    }
  }

  async function provSyncWorkBuddyApp({ providerId = "", accountId = "", silentOnly = false, showFeedback = true, deferRender = false, allowRetry = true } = {}) {
    if (!provCfg) return false;
    const wbProv = (providerId ? provExternalProviders().find((x) => x.id === providerId) : null)
      || provExternalProviders().find((x) => x.id === "workbuddy" || x.id === "workbuddy-intl");
    if (!wbProv) return false;
    const wbAcct = wbProv.accounts.find((a) => a.id === (accountId || wbProv.activeAccountId)) || wbProv.accounts[0];
    if (!wbAcct) return false;
    const reqRegion = (wbProv.id === "workbuddy-intl" || wbProv.region === "intl") ? "intl" : "cn";
    let res = await callNativeSyncWorkBuddyQuota(wbAcct.id, silentOnly, reqRegion);
    if (allowRetry && !res?.ok && !res?.silent_skip && !res?.no_bridge) {
      await new Promise((r) => setTimeout(r, 900));
      res = await callNativeSyncWorkBuddyQuota(wbAcct.id, silentOnly, reqRegion);
    }
    if (!res?.ok) {
      if (!silentOnly || !res?.silent_skip) {
        provWorkBuddyLastError = res?.no_bridge
          ? "在浏览器里无法同步，请在 cooperation App 内打开"
          : (res?.hint || "这次没读到积分，已保留上次数字；打开 WorkBuddy「套餐和积分」页等数字显示后，再点刷新");
        if (!deferRender) provScheduleRender();
      }
      if (showFeedback && !silentOnly) toast(provWorkBuddyLastError);
      return false;
    }
    provWorkBuddyLastError = "";
    try {
      const saved = await api("/api/cooperation/providers/workbuddy-sync", {
        method: "POST",
        body: JSON.stringify({
          accountId: wbAcct.id,
          remaining: res.remaining,
          reported_remaining: res.reported_remaining,
          total: res.total ?? null,
          plan: res.plan || "",
          accountName: res.accountName || "",
          breakdown: res.breakdown || undefined,
          packages: Array.isArray(res.packages) ? res.packages : undefined,
          resetAt: res.reset_at || "",
          region: res.region || reqRegion,
          source: "workbuddy_panel_ax",
        }),
      });
      if (saved?.config) provCfg = saved.config;
      const syncedRegion = res.region || reqRegion;
      const targetProv = provExternalProviders().find((x) => x.id === (syncedRegion === "intl" ? "workbuddy-intl" : "workbuddy")) || wbProv;
      const targetAcct = targetProv.accounts.find((a) => a.id === wbAcct.id) || targetProv.accounts[0] || wbAcct;
      const origK = provCacheKey(wbProv, wbAcct);
      const k = provCacheKey(targetProv, targetAcct);
      if (k && saved?.snapshot) provSnapCache[k] = saved.snapshot;
      if (k && Array.isArray(saved?.history)) provHistCache[k] = saved.history;
      const syncedNow = Date.now();
      if (origK) provMarkAutoPoll(origK, syncedNow);
      if (k && k !== origK) provMarkAutoPoll(k, syncedNow);
      provHandleQuotaAlertResponse(k, saved);
      provLastRefreshAt = Date.now();
      provSaveLocalCache();
      if (!deferRender) provScheduleRender();
      if (typeof window.__gcRefreshQuotaAlertPanel === "function") window.__gcRefreshQuotaAlertPanel();
      if (showFeedback) {
        toast("✓ 已同步 WorkBuddy 积分（可用 " + Number(res.remaining).toLocaleString() + " 积分）");
      }
      return true;
    } catch (err) {
      provWorkBuddyLastError = "保存 WorkBuddy 面板同步失败：" + (err?.message || err);
      if (!deferRender) provScheduleRender();
      if (showFeedback) toast(provWorkBuddyLastError);
      return false;
    }
  }

  let provFetchAllInFlight = false;
  async function provFetchAll({ showFeedback = false, force = false, auto = false, reason = "" } = {}) {
    if (!provCfg) return;
    const enabled = provExternalProviders().filter(x => x.enabled);
    if (!enabled.length) return;
    const isAutoReq = Boolean(auto && !force);
    if (isAutoReq && (!provRefreshIntervalMin || provRefreshIntervalMin <= 0)) return;
    if (provFetchAllInFlight) return;
    if (!isAutoReq && provManualRefreshing) return;
    const reqReason = reason || (force ? "manual" : (isAutoReq ? "poll" : "manual"));
    provFetchAllInFlight = true;
    // Only spin & disable the toolbar refresh button for explicit manual refresh, NEVER for background auto-polls
    if (!isAutoReq) {
      provManualRefreshing = true;
      const btn = document.getElementById("provRefreshAllBtn");
      if (btn) {
        btn.classList.add("is-spinning");
        btn.disabled = true;
      }
    }
    if (showFeedback) toast("正在刷新额度…");
    try {
      // Concurrency pool (max 3 in flight) so browser/WKWebView always keeps free HTTP/1.1 slots
      // for instant UI interactions (Manage Models, card expand, account switch) during refresh.
      const queue = enabled.slice();
      const workerCount = Math.min(3, queue.length);
      const runWorker = async () => {
        while (queue.length) {
          const tp = queue.shift();
          if (!tp) continue;
          const ta = tp.accounts.find(a => a.id === tp.activeAccountId) || tp.accounts[0];
          if (!ta) continue;
          // Skip local-login accounts paused because the original tool switched to another account
          if (ta.pausedBySwitch) continue;
          // Strictly skip disabled unofficial accounts so zero requests are emitted
          if (provIsUnofficialToggleable(tp.id, ta) && provChannelSwitches && !provIsAccountChannelEnabled(tp.id, ta.id)) {
            continue;
          }
          const k = provCacheKey(tp, ta);
          const attemptStartedAt = Date.now();
          // For auto polling (never manual force refresh), apply channel multipliers (official=1x, unofficial=2x, panel-sync=5x)
          if (isAutoReq && provRefreshIntervalMin > 0 && k) {
            const prevSnap = provSnapCache[k];
            const mult = provGetAutoPollMultiplier(tp, prevSnap);
            const baseMs = provRefreshIntervalMin * 1000;
            const minGapMs = baseMs * mult;
            const slackMs = Math.min(3000, Math.floor(baseMs * 0.05));
            const lastAt = provGetLastPollTimestamp(k, ta, prevSnap);
            if (lastAt > 0 && (attemptStartedAt - lastAt) < (minGapMs - slackMs)) continue;
          }
          try {
            // Background timer polls stay strictly silentOnly=true (zero interruption while working).
            // Explicit quota-tab wake (when stale >=15m) & manual Refresh All refresh running Muse.app via AX
            // without launching it, and Swift immediately restores focus to the previous app.
            if ((tp.id === "muse" || tp.adapter === "muse_app") && window.webkit?.messageHandlers?.syncMuseAppQuota) {
              const musePrevSnap = k ? provSnapCache[k] : null;
              const museLastAt = k ? provGetLastPollTimestamp(k, ta, musePrevSnap) : 0;
              const museWakeStale = reqReason === "wake" && (!museLastAt || (attemptStartedAt - museLastAt) >= 15 * 60 * 1000);
              const allowOpenMuse = !isAutoReq || museWakeStale;
              const synced = await provSyncMuseApp({
                accountId: ta.id,
                silentOnly: !allowOpenMuse,
                onlyIfRunning: true,
                showFeedback: false,
                deferRender: true,
              });
              if (isAutoReq && k) provMarkAutoPoll(k, attemptStartedAt);
              if (synced || isAutoReq) continue;
            }
            if ((tp.id === "workbuddy" || tp.id === "workbuddy-intl") && !ta.hasKey && window.webkit?.messageHandlers?.syncWorkBuddyAppQuota) {
              const synced = await provSyncWorkBuddyApp({ providerId: tp.id, accountId: ta.id, silentOnly: true, showFeedback: false, deferRender: true, allowRetry: false });
              if (isAutoReq && k) provMarkAutoPoll(k, attemptStartedAt);
              if (synced || isAutoReq) continue;
            }
            const r = await api("/api/cooperation/providers/quota", {
              method: "POST",
              body: JSON.stringify({
                providerId: tp.id,
                accountId: ta.id,
                auto: isAutoReq,
                force: Boolean(force),
                reason: reqReason,
              }),
            });
            if (isAutoReq && k) provMarkAutoPoll(k, attemptStartedAt);
            if (k && r?.snapshot) provSnapCache[k] = r.snapshot;
            if (k && Array.isArray(r?.history)) provHistCache[k] = r.history;
            provHandleQuotaAlertResponse(k, r);
          } catch {}
        }
      };
      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
      provLastRefreshAt = Date.now();
      provSaveLocalCache(true);
      provScheduleRender();
      if (typeof window.__gcRefreshQuotaAlertPanel === "function") window.__gcRefreshQuotaAlertPanel();
      if (showFeedback) toast("✓ 额度已刷新");
    } finally {
      provFetchAllInFlight = false;
      if (!isAutoReq) {
        provManualRefreshing = false;
        const freshBtn = document.getElementById("provRefreshAllBtn");
        if (freshBtn) {
          freshBtn.classList.remove("is-spinning");
          freshBtn.disabled = false;
        }
      }
    }
  }

  function provIsUserEditing() {
    if (provDrawerOpen || provAddModalOpen || provEditModalPid || provVendorModalId || provAlertModalPid || provDetailDrawerPid || provOpenMenuPid || provOpenAcctPopPid || provAddAcctOpenSet.size > 0 || provKeyEditOpenSet.size > 0) return true;
    const root = provRoot();
    if (!root) return false;
    const el = document.activeElement;
    if (el && root.contains(el) && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return true;
    const dirty = root.querySelectorAll("[data-prov-key-input], [data-prov-new-acct-label]");
    for (const inp of dirty) {
      if (String(inp.value || "").trim().length > 0) return true;
    }
    return false;
  }

  async function provAutoRefreshAll(reason = "poll") {
    if (!provCfg || provAutoRefreshing) return;
    const enabled = provExternalProviders().filter(x => x.enabled);
    if (!enabled.length) return;
    provAutoRefreshing = true;
    try {
      try {
        const fresh = await api("/api/cooperation/providers");
        if (fresh?.config) provCfg = fresh.config;
      } catch {}
      await provFetchAll({ auto: true, reason });
    } finally {
      provAutoRefreshing = false;
    }
  }
  window.__gcProvForceRefresh = (opts = {}) => provFetchAll({ force: true, showFeedback: false, reason: "manual", ...opts });
  window.__gcProvRefreshCachedFromServer = async (pid = "") => {
    try {
      const fresh = await api("/api/cooperation/providers");
      if (fresh?.config) provCfg = fresh.config;
      if (pid) {
        const p = provExternalProviders().find((x) => x.id === pid);
        const a = p?.accounts?.find((x) => x.id === p.activeAccountId) || p?.accounts?.[0];
        if (p && a) {
          const r = await api("/api/cooperation/providers/quota", {
            method: "POST",
            body: JSON.stringify({ providerId: p.id, accountId: a.id, cachedOnly: false, force: false, reason: "sse_sync" }),
          });
          const k = provCacheKey(p, a);
          if (k && r?.snapshot) provSnapCache[k] = r.snapshot;
          if (k && Array.isArray(r?.history)) provHistCache[k] = r.history;
        }
      }
      provSaveLocalCache();
      provScheduleRender();
    } catch {}
  };
  window.__gcProvOnWake = (reason = "wake") => {
    if (!provCfg || provAutoRefreshing || provManualRefreshing) return;
    if (!provRefreshIntervalMin || provRefreshIntervalMin <= 0) return;
    const isBootOrWake = reason === "system_wake" || reason === "startup";
    const staleMs = isBootOrWake ? Math.min(15000, provRefreshIntervalMin * 1000) : (provRefreshIntervalMin * 1000);
    if (provLastRefreshAt === 0 || (Date.now() - provLastRefreshAt) >= staleMs) {
      provAutoRefreshAll(reason === "system_wake" ? "system_wake" : (reason === "startup" ? "startup" : "wake"));
    }
  };

  async function provScanLocalSoftware() {
    if (provScanLoading) return;
    provScanLoading = true;
    provScanStatus = { kind: "loading", text: "正在增量检测新账号与登录变化…" };
    provRender();
    const startedAt = Date.now();
    try {
      const res = await api("/api/cooperation/providers/scan?delta=1");
      const elapsed = Date.now() - startedAt;
      if (elapsed < 280) await new Promise((r) => setTimeout(r, 280 - elapsed));
      if (res?.config) {
        provCfg = res.config;
        provSaveLocalCache();
      }
      provApplyDiscoveryPayload(res?.discovery, res?.discoverySettings);
      const delta = res?.discovery?.delta || null;
      const nowStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      if (delta && delta.noChanges) {
        provScanStatus = {
          kind: "ok",
          text: "已是最新（已接入账号不重复扫描 · " + nowStr + "）",
        };
        toast("已是最新");
      } else {
        const parts = [];
        if (delta?.addedCount > 0) parts.push("新发现 " + delta.addedCount + " 个账号");
        if (delta?.changedCount > 0) parts.push(delta.changedCount + " 个本机登录已切换");
        if (delta?.disappearedCount > 0) parts.push(delta.disappearedCount + " 个本机登录已消失");
        const summary = parts.length ? parts.join(" · ") : "检测完成";
        provScanStatus = {
          kind: "ok",
          text: summary + "（" + nowStr + "）",
        };
        if (typeof window.refreshLocalAgents === "function") {
          window.refreshLocalAgents(true, false).catch?.(() => {});
        }
        toast("✓ " + summary);
      }
    } catch (err) {
      provScanStatus = { kind: "err", text: "检测失败：" + (err?.message || err) };
      toast("检测新账号失败：" + (err?.message || err));
    } finally {
      provScanLoading = false;
      provRender();
    }
  }

  function provFilterHistory(hist) {
    if (!Array.isArray(hist) || !hist.length) return [];
    const now = Date.now();
    const days = provTrendRange === "7d" ? 7 : (provTrendRange === "30d" ? 30 : 14);
    const cutoff = now - days * 86400000;
    const filtered = hist.filter(pt => Number(pt?.ts || 0) >= cutoff);
    return filtered.length ? filtered : hist.slice(-20);
  }

  function provRenderBalanceTrendHtml(hist, curBal, currency) {
    const pts = provFilterHistory(hist).filter(x => typeof x.balance === "number" && Number.isFinite(x.balance));
    if (pts.length < 2) {
      return '<div class="prov-trend-empty">趋势积累中（积累 2 次以上刷新后自动绘制曲线）</div>';
    }
    const vals = pts.map(p => p.balance);
    const minV = Math.min(...vals), maxV = Math.max(...vals);
    const spanV = Math.max(0.01, maxV - minV);
    const t0 = pts[0].ts, t1 = Math.max(pts[pts.length - 1].ts, t0 + 1);
    const coords = pts.map(p => {
      const x = Math.round(((p.ts - t0) / (t1 - t0)) * 380 + 10);
      const y = Math.round(58 - ((p.balance - minV) / spanV) * 44);
      return x + "," + y;
    }).join(" ");
    const daysSpan = Math.max(1 / 24, (t1 - t0) / 86400000);
    const spent = Math.max(0, pts[0].balance - pts[pts.length - 1].balance);
    const daily = spent / daysSpan;
    const curSymbol = currency === "USD" ? "$" : (currency === "CNY" ? "¥" : (currency ? currency + " " : ""));
    const rateText = daily >= 0.01
      ? ("约每天 " + curSymbol + daily.toFixed(2) + (Number(curBal) > 0 ? " · 约可用 " + Math.min(999, Math.floor(Number(curBal) / daily)) + " 天" : ""))
      : "近期消耗平稳";
    const seriesData = {
      kind: "balance",
      curSymbol,
      pts: pts.map(p => ({
        xPct: Math.round(((p.ts - t0) / (t1 - t0)) * 95 + 2.5),
        time: provFormatDateShort(p.ts),
        rows: [{ label: "余额", val: curSymbol + p.balance.toFixed(2), color: "var(--q-purple,#7c3aed)" }],
      })),
    };
    return '<div class="prov-trend-box">' +
      '<div class="prov-trend-head"><span>余额走势</span><span class="prov-trend-note">' + esc(rateText) + '</span></div>' +
      '<div class="prov-trend-plot" data-trend-series="' + esc(JSON.stringify(seriesData)) + '">' +
        '<svg class="prov-trend-svg" viewBox="0 0 400 68" preserveAspectRatio="none">' +
          '<line x1="0" y1="16" x2="400" y2="16" class="prov-grid-line"/>' +
          '<line x1="0" y1="54" x2="400" y2="54" class="prov-grid-line"/>' +
          '<polyline fill="none" stroke="var(--q-purple,#7c3aed)" stroke-width="2" points="' + coords + '"/>' +
        '</svg>' +
        '<div class="prov-trend-cursor"></div>' +
        '<div class="prov-trend-tip"></div>' +
      '</div>' +
      '<div class="prov-trend-axis"><span>' + esc(provFormatDateShort(t0)) + '</span><span>现在</span></div>' +
    '</div>';
  }

  function provRenderCreditsTrendHtml(hist, creditsObj, snap = null) {
    if (!creditsObj || !Number.isFinite(Number(creditsObj.remaining))) return "";
    const unit = String(creditsObj.unit || "积分");
    const curRem = Math.max(0, Number(creditsObj.remaining));
    const pts = provFilterHistory(hist).filter(x => typeof x.credits === "number" && Number.isFinite(x.credits));
    // Periodic credits (e.g. WorkBuddy / Qoder monthly pools) show both diagonal ideal-pace line & actual remaining curve
    const now = Date.now();
    const nowDate = new Date(now);
    const monthStartMs = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1).getTime();
    const nextMonthStartMs = new Date(nowDate.getFullYear(), nowDate.getMonth() + 1, 1).getTime();
    let cycleEndMs = nextMonthStartMs;
    const uPkgs = Array.isArray(snap?.unifiedRecord?.packages) ? snap.unifiedRecord.packages : [];
    const parsedReset = Date.parse(String(creditsObj.resetAt || uPkgs[0]?.expiresAt || ""));
    if (Number.isFinite(parsedReset) && parsedReset > now && (parsedReset - now) <= 45 * 86400000) {
      cycleEndMs = parsedReset;
    }
    const cycleStartMs = Math.min(monthStartMs, cycleEndMs - 30 * 86400000);
    const cycleSpanMs = Math.max(86400000, cycleEndMs - cycleStartMs);
    const elapsedPct = Math.max(5, Math.min(95, Math.round(((now - cycleStartMs) / cycleSpanMs) * 100)));
    const idealRemPct = Math.max(0, Math.min(100, 100 - elapsedPct));

    const maxHistVal = pts.length ? Math.max(...pts.map(p => Number(p.credits) || 0)) : curRem;
    const baseTotal = Math.max(Number(creditsObj.total) || 0, curRem, maxHistVal, 1);
    const curRemPct = Math.max(0, Math.min(100, Math.round((curRem / baseTotal) * 100)));
    const paceDelta = curRemPct - idealRemPct;

    const yOf = (pct) => Math.round(66 - (Math.min(100, Math.max(0, pct)) / 100) * 60);
    const nowFrac = Math.max(0.16, Math.min(0.82, elapsedPct / 100));
    const xNow = Math.round(2 + nowFrac * 396);
    const idealYAtNow = yOf(idealRemPct);

    const plotPts = pts.length >= 2
      ? pts
      : [{ ts: Math.max(cycleStartMs, now - 3600000), credits: maxHistVal }, { ts: now, credits: curRem }];
    const t0 = plotPts[0].ts;
    const t1 = Math.max(plotPts[plotPts.length - 1].ts, t0 + 1);
    const coords = plotPts.map((p) => {
      const frac = (p.ts - t0) / (t1 - t0);
      const x = Math.round(2 + frac * (xNow - 2));
      const pct = (Math.max(0, Number(p.credits) || 0) / baseTotal) * 100;
      return x + "," + yOf(pct);
    }).join(" ");

    const rateText = paceDelta >= 0
      ? ("比均匀省 +" + paceDelta + "%")
      : ("超前消耗 " + Math.abs(paceDelta) + "%");
    const resetDateLabel = provCountdown(new Date(cycleEndMs).toISOString(), "后重置") || "下次重置";
    const seriesData = {
      kind: "credits",
      pts: plotPts.map((p) => {
        const frac = (p.ts - t0) / (t1 - t0);
        const xPx = 2 + frac * (xNow - 2);
        return {
          xPct: Math.round((xPx / 400) * 1000) / 10,
          time: provFormatDateShort(p.ts),
          rows: [
            { label: "实际剩余", val: Number(p.credits).toLocaleString() + " " + unit, color: "var(--q-ok,#2563eb)" },
            { label: "均匀基准", val: idealRemPct + "%", color: "var(--muted,#9ca3af)" },
          ],
        };
      }),
    };
    const legendHtml = '<span><i style="background:var(--q-ok,#2563eb)"></i>剩余 ' + curRemPct + '%</span>' +
      '<span><i class="is-ideal"></i>均匀基准</span>';
    return '<div class="prov-trend-box">' +
      '<div class="prov-trend-head">' +
        '<div class="prov-trend-legend">' + legendHtml + '</div>' +
        '<span class="prov-trend-note ' + (paceDelta >= 0 ? 'is-good' : 'is-warn') + '">' + esc(rateText) + '</span>' +
      '</div>' +
      '<div class="prov-trend-plot" data-trend-series="' + esc(JSON.stringify(seriesData)) + '">' +
        '<svg class="prov-trend-svg" viewBox="0 0 400 72" preserveAspectRatio="none">' +
          '<line x1="0" y1="6" x2="400" y2="6" class="prov-grid-line"/>' +
          '<line x1="0" y1="36" x2="400" y2="36" class="prov-grid-line"/>' +
          '<line x1="0" y1="66" x2="400" y2="66" class="prov-grid-line"/>' +
          '<polyline fill="none" stroke="var(--muted,#9ca3af)" stroke-width="1.3" stroke-dasharray="4 3" opacity="0.65" points="2,6 ' + xNow + ',' + idealYAtNow + ' 398,66"/>' +
          '<line x1="' + xNow + '" y1="4" x2="' + xNow + '" y2="68" stroke="var(--border-strong,#d1d5db)" stroke-width="1" stroke-dasharray="2 2"/>' +
          '<polyline fill="none" stroke="var(--q-ok,#2563eb)" stroke-width="2" points="' + coords + '"/>' +
          '<circle cx="' + xNow + '" cy="' + yOf(curRemPct) + '" r="3" fill="var(--q-ok,#2563eb)"/>' +
        '</svg>' +
        '<div class="prov-trend-cursor"></div>' +
        '<div class="prov-trend-tip"></div>' +
      '</div>' +
      '<div class="prov-trend-axis"><span>周期起</span><span>现在</span><span>' + esc(resetDateLabel) + '</span></div>' +
    '</div>';
  }

  function provRenderWindowsTrendHtml(hist, wins) {
    if (!wins || !wins.length) return "";
    const pts = provFilterHistory(hist).filter(x => Array.isArray(x.windows) && x.windows.length);
    const defaultAccents = ["ok", "purple", "green", "purple"];
    // When a card has >2 windows (e.g. Antigravity 4 pools), plot the primary 7d/weekly curves so the chart stays clean and matches the cycle diagonal
    const weeklyWins = wins.filter(w => /7d|周|week|月/i.test(String(w.label || "")));
    const shownWins = (wins.length > 2 && weeklyWins.length) ? weeklyWins.slice(0, 2) : wins.slice(0, 2);
    const colorOf = (w, idx) => {
      const used = Math.min(100, Math.max(0, Number(w.usedPercent) || 0));
      const rem = Math.max(0, Math.round((100 - used) * 10) / 10);
      return provRingColor(rem, w.accent || defaultAccents[idx % 4]);
    };
    const paceByIdx = shownWins.map(w => provComputePace(w));
    const validPaces = paceByIdx.filter(Boolean);
    const primaryPace = validPaces.find(p => !p.survives)
      || validPaces.find(p => /7d|周|week|月/i.test(p.label))
      || validPaces[0]
      || null;

    const legend = shownWins.map((w, idx) => {
      const used = Math.min(100, Math.max(0, Number(w.usedPercent) || 0));
      const rem = Math.max(0, Math.round((100 - used) * 10) / 10);
      return '<span><i style="background:' + colorOf(w, idx) + '"></i>' + esc(w.label) + ' 剩余 ' + rem + '%</span>';
    }).join("") + '<span><i class="is-ideal"></i>均匀基准</span>';

    // SVG plot area: x in [2, 398], y in [6, 66] (100% -> 6, 50% -> 36, 0% -> 66)
    const yOf = (remPct) => Math.round(66 - (Math.min(100, Math.max(0, remPct)) / 100) * 60);
    // Position "Now" at the real cycle elapsed fraction (clamped to [16%, 82%] so both history & forecast are clearly visible)
    const nowFrac = primaryPace
      ? Math.max(0.16, Math.min(0.82, primaryPace.elapsedPct / 100))
      : 0.65;
    const xNow = Math.round(2 + nowFrac * 396);
    const nowLeftPct = ((xNow / 400) * 100).toFixed(1);
    const idealYAtNow = primaryPace ? yOf(primaryPace.idealRemPct) : yOf(Math.round((1 - nowFrac) * 100));

    // Ideal diagonal passes cleanly from (2, 100%) -> (xNow, idealRemPct) -> (398, 0%)
    const gridSvg =
      '<line x1="0" y1="6" x2="400" y2="6" class="prov-grid-line" vector-effect="non-scaling-stroke"/>' +
      '<line x1="0" y1="36" x2="400" y2="36" class="prov-grid-line" vector-effect="non-scaling-stroke"/>' +
      '<line x1="0" y1="66" x2="400" y2="66" class="prov-grid-line" vector-effect="non-scaling-stroke"/>' +
      '<polyline fill="none" points="2,6 ' + xNow + ',' + idealYAtNow + ' 398,66" class="prov-ideal-line" vector-effect="non-scaling-stroke"/>' +
      '<line x1="' + xNow + '" y1="2" x2="' + xNow + '" y2="70" class="prov-now-line" vector-effect="non-scaling-stroke"/>';

    const tipFooter = primaryPace ? [
      "均匀基准 " + primaryPace.idealRemPct + "% · " + (primaryPace.paceDelta >= 0 ? ("比均匀省 +" + primaryPace.paceDelta + "%") : ("超前消耗 " + Math.abs(primaryPace.paceDelta) + "%")),
      primaryPace.etaText,
    ] : [];

    const idealDotHtml = primaryPace
      ? '<span class="prov-trend-dot is-ideal-dot" style="left:' + nowLeftPct + '%;top:' + ((idealYAtNow / 72) * 100).toFixed(1) + '%;" title="均匀基准剩余 ' + primaryPace.idealRemPct + '%"></span>'
      : "";

    const startLabel = primaryPace ? provFormatDateShort(primaryPace.cycleStartTs) : "周期开始";
    const endLabel = primaryPace ? (provCountdown(new Date(primaryPace.resetTs).toISOString(), "后重置") || "下次重置") : "下次重置";
    const nowStr = provFormatDateShort(Date.now());

    let linesSvg = "", dotsHtml = "";
    const startRows = [], nowRows = [], projRows = [];
    const cycleStartTs = primaryPace ? primaryPace.cycleStartTs : (Date.now() - 86400000);
    const nowTs = Date.now();

    shownWins.forEach((w, idx) => {
      const used = Math.min(100, Math.max(0, Number(w.usedPercent) || 0));
      const rem = Math.max(0, Math.round((100 - used) * 10) / 10);
      const col = colorOf(w, idx);
      const pace = paceByIdx[idx];
      const yNow = yOf(rem);

      // Build real historical segments from actual sampled points only (never fabricate straight line from 100% or bridge >6h gaps)
      const GAP_MS = 6 * 3600 * 1000;
      const realSamples = [];
      if (pts.length >= 1 && nowTs > cycleStartTs + 60000) {
        const span = nowTs - cycleStartTs;
        for (const p of pts) {
          if (p.ts <= cycleStartTs || p.ts >= nowTs - 15000) continue;
          const hit = p.windows.find(pw => pw.label === w.label) || p.windows[idx];
          if (!hit) continue;
          const val = Math.min(100, Math.max(0, Number(hit.rem ?? (100 - (hit.used ?? 0))) || 0));
          const x = Math.round(2 + ((p.ts - cycleStartTs) / span) * (xNow - 2));
          if (x > 2 && x < xNow - 1) realSamples.push({ ts: p.ts, x, y: yOf(val) });
        }
      }
      realSamples.push({ ts: nowTs, x: xNow, y: yNow });
      const segments = [];
      let curSeg = [];
      for (const sp of realSamples) {
        if (curSeg.length > 0 && (sp.ts - curSeg[curSeg.length - 1].ts) > GAP_MS) {
          if (curSeg.length >= 2) segments.push(curSeg);
          curSeg = [sp];
        } else {
          curSeg.push(sp);
        }
      }
      if (curSeg.length >= 2) segments.push(curSeg);
      for (const seg of segments) {
        linesSvg += '<polyline fill="none" stroke="' + col + '" stroke-width="2" vector-effect="non-scaling-stroke" points="' + seg.map(s => s.x + "," + s.y).join(" ") + '"/>';
      }
      for (const sp of realSamples.slice(0, -1)) {
        linesSvg += '<circle cx="' + sp.x + '" cy="' + sp.y + '" r="2.2" fill="' + col + '"/>';
      }

      // Real-slope dashed forecast line from (xNow, yNow) only when >=2 real points exist
      let xEnd = 398, yEnd = yNow, projRemAtEnd = rem;
      if (pace && !pace.survives && pace.remMs > 0 && Number.isFinite(pace.msToEmpty)) {
        const fracToEmpty = Math.max(0.04, Math.min(1, pace.msToEmpty / pace.remMs));
        xEnd = Math.round(xNow + fracToEmpty * (398 - xNow));
        yEnd = 66;
        projRemAtEnd = 0;
      } else if (pace && pace.elapsedPct > 1 && used > 0) {
        const totalProjUsed = used * (100 / pace.elapsedPct);
        projRemAtEnd = Math.max(0, Math.round((100 - totalProjUsed) * 10) / 10);
        yEnd = yOf(projRemAtEnd);
      }

      if (realSamples.length >= 2) {
        linesSvg += '<line x1="' + xNow + '" y1="' + yNow + '" x2="' + xEnd + '" y2="' + yEnd + '" stroke="' + col + '" stroke-width="1.6" stroke-dasharray="4 4" vector-effect="non-scaling-stroke" opacity="0.72"/>';
      }
      dotsHtml += '<span class="prov-trend-dot" style="left:' + nowLeftPct + '%;top:' + ((yNow / 72) * 100).toFixed(1) + '%;background:' + col + ';"></span>';

      startRows.push({ label: w.label, val: "100%", color: col });
      nowRows.push({ label: w.label, val: rem + "%", color: col });
      projRows.push({ label: w.label, val: projRemAtEnd <= 0 ? "已用完 (0%)" : ("预计剩 " + projRemAtEnd + "%"), color: col });
    });

    const hoverSeries = {
      footer: tipFooter,
      pts: [
        { xPct: 2, time: startLabel, rows: startRows },
        { xPct: Number(nowLeftPct), time: nowStr + "（现在）", rows: nowRows },
        { xPct: 98, time: endLabel + "（重置）", rows: projRows },
      ],
    };

    const verdict = primaryPace ? primaryPace.etaText : "悬停查看历史详情";
    const verdictCls = primaryPace && !primaryPace.survives ? " is-warn" : "";
    return '<div class="prov-trend-box">' +
      '<div class="prov-trend-head"><span>剩余额度走势</span><span class="prov-trend-note' + verdictCls + '">' + esc(verdict) + '</span></div>' +
      '<div class="prov-trend-body">' +
        '<div class="prov-y-axis"><span>100%</span><span>50%</span><span>0%</span></div>' +
        '<div class="prov-trend-plot" data-trend-series="' + esc(JSON.stringify(hoverSeries)) + '">' +
          '<svg class="prov-trend-svg" viewBox="0 0 400 72" preserveAspectRatio="none">' + gridSvg + linesSvg + '</svg>' +
          idealDotHtml +
          dotsHtml +
          '<div class="prov-trend-cursor"></div>' +
          '<div class="prov-trend-tip"></div>' +
        '</div>' +
      '</div>' +
      '<div class="prov-trend-axis"><span>' + esc(startLabel) + '</span><span>现在</span><span>' + esc(endLabel) + '</span></div>' +
      '<div class="prov-trend-legend">' + legend + '</div>' +
    '</div>';
  }

  function provSourceLabel(snap, p) {
    if (snap?.source === "workbuddy_panel_ax") return "WorkBuddy 面板同步";
    if (snap?.source === "muse_app_ax" || p?.adapter === "muse_app" || p?.id === "muse") return "Muse.app 同步";
    if (snap?.unifiedRecord?.sourceLabel) return snap.unifiedRecord.sourceLabel;
    if (!snap) return p.adapter === "unavailable" ? "查不到" : (p.adapter === "balance_api" ? "官方" : "非官方通道");
    if (snap.source === "codex_local" || snap.source === "claude_local" || snap.source === "workbuddy_api" || snap.source === "unofficial") return "非官方通道";
    if (snap.source === "opencode_local" || snap.source === "opencode_go" || snap.source === "balance_api" || snap.source === "official") return "官方";
    if (snap.source === "local_cache") return "本机缓存";
    if (snap.source === "unavailable") return "查不到";
    return "查不到";
  }

  function provAccountLoginHint(p) {
    const pid = p?.id || "";
    const adapter = p?.adapter || "";
    if (pid === "openai" || pid === "codex") {
      return "每个账号可独立配置 API Key；若使用本地 Codex CLI 登录，请在终端运行 codex login 切换。";
    }
    if (pid === "opencode" || adapter === "opencode_go") {
      return "每个账号可独立配置 OpenCode Go API Key；也可在终端运行 opencode auth login。";
    }
    if (pid === "anthropic" || pid === "claude") {
      return "支持多账号档案；本地 Claude Code 实时会话请在终端运行 claude login 切换。";
    }
    if (adapter === "balance_api") {
      return "每个账号独立保存 API Key，切换账号即自动查询对应余额。";
    }
    return "支持多账号档案；实际账号登录请在对应客户端 / CLI 内完成。";
  }

  // Single unified source of truth for Key/Token presence on a provider's active (or given) account.
  function provAccountHasKey(p, acct = null) {
    const target = acct || (Array.isArray(p?.accounts)
      ? (p.accounts.find((a) => a.id === p.activeAccountId) || p.accounts[0])
      : null);
    return Boolean(target?.hasKey);
  }

  function provAuthStatusBadgeHtml(p, acct, snap, supportsKey) {
    const uStatus = snap?.unifiedRecord?.status || "";
    const isToggleableUnoff = provIsUnofficialToggleable(p?.id, acct);
    const isDisabled = (isToggleableUnoff && provChannelSwitches && !provIsAccountChannelEnabled(p?.id, acct?.id))
      || uStatus === "disabled" || snap?.status === "disabled" || snap?.errorCode === "channel_disabled";
    if (isDisabled) {
      const hasPrev = Boolean((Array.isArray(snap?.windows) && snap.windows.length > 0) || snap?.balance || snap?.credits || (snap?.freeTier && Number(snap.freeTier.totalModels) > 0) || snap?.updatedAt);
      return '<span class="prov-auth-pill"><span class="ink-dot"></span>' + (hasPrev ? '已关闭' : '未开启') + '</span>';
    }
    if (p?.adapter === "unavailable" || uStatus === "unavailable") {
      return '<span class="prov-auth-pill"><span class="ink-dot"></span>查不到</span>';
    }
    if (p?.adapter === "muse_app" || p?.id === "muse") {
      const hasWins = Array.isArray(snap?.windows) && snap.windows.length > 0;
      return hasWins
        ? '<span class="prov-auth-pill is-ok"><span class="ink-dot ok"></span>已同步</span>'
        : '<span class="prov-auth-pill"><span class="ink-dot"></span>待同步</span>';
    }
    if (supportsKey && provAccountHasKey(p, acct)) {
      return '<span class="prov-auth-pill is-ok"><span class="ink-dot ok"></span>已配 Key</span>';
    }
    if (uStatus === "login_expired" || snap?.errorCode === "auth_expired") {
      return '<span class="prov-auth-pill"><span class="ink-dot"></span>登录失效</span>';
    }
    if (uStatus === "channel_invalid" || snap?.status === "channel_invalid") {
      return '<span class="prov-auth-pill"><span class="ink-dot"></span>暂不可读</span>';
    }
    if (uStatus === "ok") {
      return '<span class="prov-auth-pill is-ok"><span class="ink-dot ok"></span>已同步</span>';
    }
    if (snap?.source === "codex_local" || snap?.source === "claude_local" || snap?.source === "opencode_local") {
      return '<span class="prov-auth-pill is-ok"><span class="ink-dot ok"></span>本地已登录</span>';
    }
    if (uStatus === "not_installed" || snap?.status === "not_installed") {
      return '<span class="prov-auth-pill"><span class="ink-dot"></span>未安装</span>';
    }
    return '<span class="prov-auth-pill"><span class="ink-dot"></span>未登录</span>';
  }

  const PROV_WAKEUP_PREF_KEY = "gc_prov_wakeup_enabled_v1";
  let provWakeupPrefs = (() => {
    try {
      const raw = JSON.parse(localStorage.getItem(PROV_WAKEUP_PREF_KEY) || "{}");
      return raw && typeof raw === "object" ? raw : {};
    } catch { return {}; }
  })();
  function provIsWakeupEnabledFor(id) {
    const k = String(id || "").trim().toLowerCase();
    if (!k) return false;
    if (Object.prototype.hasOwnProperty.call(provWakeupPrefs, k)) return Boolean(provWakeupPrefs[k]);
    return k === "builtin_antigravity" || k === "builtin_gemini_app";
  }
  function provSetWakeupEnabledFor(id, on) {
    const k = String(id || "").trim().toLowerCase();
    if (!k) return;
    provWakeupPrefs[k] = Boolean(on);
    try { localStorage.setItem(PROV_WAKEUP_PREF_KEY, JSON.stringify(provWakeupPrefs)); } catch {}
    provRender();
  }
  window.__gcSetProviderWakeupEnabled = provSetWakeupEnabledFor;

  const provExtWakeStates = new Map();
  let provExtWakeTickTimer = null;

  function provHas5hWindow(p, snap) {
    if (!p) return false;
    const pid = String(p.id || "").trim().toLowerCase();
    const schema = provAlertSchemaFor(pid, p, snap);
    if (schema?.kind === "balance" || schema?.kind === "none" || schema?.kind === "credits_balance") return false;
    if (schema?.kind === "windows" && Array.isArray(schema.modes)) {
      return schema.modes.some((m) => m.key === "5h");
    }
    const wins = Array.isArray(snap?.windows) ? snap.windows : [];
    return wins.some((w) => /5\s*(h|小时)|5h/i.test(String(w?.label || w?.kind || "")));
  }

  function provWakeupGuideFor(pid, p, acct) {
    const id = String(pid || "").trim().toLowerCase();
    const hasKey = Boolean(acct?.hasKey);
    const cliNames = {
      claude: "claude", anthropic: "claude",
      codex: "codex", openai: "codex",
      gemini: "agy",
      opencode: "opencode", "opencode-go": "opencode",
      "muse-code": "muse",
      "bailian-plan": "bl", "bailian-intl": "bl",
      "factory-droid": "droid",
      "command-code": "command",
    };
    const keyOnlyIds = new Set(["kimi-code", "kimi-code-intl", "zhipu-coding", "zcode", "zai", "minimax-plan", "minimax-plan-intl", "doubao-coding", "doubao-agent"]);
    const cliName = cliNames[id] || "";
    const det = Array.isArray(provCfg?.detected) ? provCfg.detected.find((d) => d.id === id) : null;
    const cliReady = Boolean(cliName && (det?.detected || det?.cli || det?.clientMeta?.installed));
    if (cliReady) {
      return { autoCapable: true, hint: "通过本机 " + cliName + " CLI 发送极轻探测启动 5h 计时（会消耗极少量额度）。" };
    }
    if (hasKey) {
      return { autoCapable: true, hint: "通过已保存 API Key 发送 1 token 极轻探测启动 5h 计时。" };
    }
    if (cliName) {
      return { autoCapable: false, hint: "当前未检测到本机 " + cliName + " CLI（也未配 API Key），暂无法自动唤醒。手动做法：先安装并登录 " + cliName + " CLI，或直接在该客户端发一句「Hi」即可启动 5h 计时。" };
    }
    if (keyOnlyIds.has(id)) {
      return { autoCapable: false, hint: "当前未配置该套餐 API Key，暂无法自动唤醒。手动做法：配置对应套餐 API Key，或直接在该工具里发一句话即可启动 5h 计时。" };
    }
    return { autoCapable: false, hint: "该模型暂无自动唤醒接口。手动做法：直接在对应客户端或官网发一句「Hi」即可启动 5h 滚动计时。" };
  }

  function provIs5hWindowIdle(snap) {
    const wins = Array.isArray(snap?.windows) ? snap.windows : [];
    const w5 = wins.find((w) => /5\s*(h|小时)|5h/i.test(String(w?.label || w?.kind || "")));
    if (!w5) return false;
    const used = Number(w5.usedPercent);
    if (!Number.isFinite(used) || used > 0.1) return false;
    const rLbl = String(w5.resetLabel || "");
    if (!w5.resetAt || /待唤醒|满额|未启动/.test(rLbl)) return true;
    const rMs = Date.parse(String(w5.resetAt));
    return Number.isFinite(rMs) && rMs <= Date.now();
  }

  function provEnsureExtWakeTicker() {
    let anyRunning = false;
    const now = Date.now();
    for (const [k, st] of provExtWakeStates.entries()) {
      if (st?.status === "running") {
        if (now - st.startedAt > 35_000) provExtWakeStates.delete(k);
        else anyRunning = true;
      }
    }
    if (anyRunning && !provExtWakeTickTimer) {
      provExtWakeTickTimer = setInterval(() => {
        let still = false;
        const t = Date.now();
        document.querySelectorAll("[data-prov-wake-pid]").forEach((b) => {
          const k = (b.dataset.provWakePid || "") + ":" + (b.dataset.provWakeAid || "default");
          const st = provExtWakeStates.get(k);
          if (st?.status === "running") {
            still = true;
            b.disabled = true;
            b.textContent = "唤醒中 " + Math.max(0.1, (t - st.startedAt) / 1000).toFixed(1) + "s…";
          }
        });
        if (!still && provExtWakeTickTimer) {
          clearInterval(provExtWakeTickTimer);
          provExtWakeTickTimer = null;
        }
      }, 200);
    } else if (!anyRunning && provExtWakeTickTimer) {
      clearInterval(provExtWakeTickTimer);
      provExtWakeTickTimer = null;
    }
  }

  async function provTriggerProviderWakeup(pid, aid, name, btn) {
    const cleanPid = String(pid || "").trim();
    const cleanAid = String(aid || "default").trim();
    if (!cleanPid) return;
    const wakeKey = cleanPid + ":" + cleanAid;
    const prev = provExtWakeStates.get(wakeKey);
    if (prev && prev.status === "running" && (Date.now() - prev.startedAt) < 35_000) {
      toast((name || cleanPid) + " 正在唤醒中，请勿重复点击");
      return;
    }
    const now = Date.now();
    provExtWakeStates.set(wakeKey, { status: "running", startedAt: now, finishedAt: 0 });
    if (btn) {
      btn.disabled = true;
      btn.classList.remove("primary");
      btn.textContent = "唤醒中 0.1s…";
    }
    provEnsureExtWakeTicker();
    toast("正在向 " + (name || cleanPid) + " 发送极轻唤醒探测…");
    try {
      const res = await api("/api/cooperation/providers/wakeup", {
        method: "POST",
        body: JSON.stringify({ providerId: cleanPid, accountId: cleanAid }),
      });
      if (res?.ok) {
        provExtWakeStates.set(wakeKey, { status: "done", startedAt: now, finishedAt: Date.now() });
        const pObj = provCfg?.providers?.find((x) => x.id === cleanPid);
        const aObj = pObj?.accounts?.find((a) => a.id === cleanAid) || pObj?.accounts?.[0];
        const cacheK = pObj && aObj ? provCacheKey(pObj, aObj) : "";
        if (cacheK && res.snapshot) provSnapCache[cacheK] = res.snapshot;
        if (cacheK && Array.isArray(res.history)) provHistCache[cacheK] = res.history;
        provSaveLocalCache();
        toast(res.message || ("✓ 已唤醒 " + (name || cleanPid)));
      } else {
        provExtWakeStates.delete(wakeKey);
        toast(res?.message || ("唤醒 " + (name || cleanPid) + " 未完成"));
      }
    } catch (err) {
      provExtWakeStates.delete(wakeKey);
      toast("唤醒失败：" + (err?.message || err));
    } finally {
      provEnsureExtWakeTicker();
      provRender();
    }
  }

  function provRenderCardHtml(p, vaultLabel, brandCtx = null) {
    const acct = p.accounts.find(a => a.id === p.activeAccountId) || p.accounts[0];
    if (!acct) return "";
    const pid = p.id;
    const brandDef = brandCtx?.brandDef || provFindBrandDef(p.brand || pid);
    const brandLedgers = Array.isArray(brandCtx?.ledgers) ? brandCtx.ledgers : [p];
    const isDualActive = Boolean(brandDef && brandLedgers.length >= 2);
    const cardDisplayName = provCleanCardTitle(brandDef ? brandDef.name : p.name, pid);
    const regionBadgeTxt = brandDef && !isDualActive ? provRegionBadgeText(p, brandDef) : "";
    const detectedEntry = Array.isArray(provCfg?.detected) ? provCfg.detected.find(d => d.id === pid || (brandDef && d.id === brandDef.cn?.providerId)) : null;
    const brandTabsHtml = isDualActive
      ? '<div class="prov-seg prov-brand-tabs is-compact" role="tablist" data-stop-toggle="1" aria-label="' + esc(cardDisplayName) + ' 区域切换">' +
          brandLedgers.map((lp) => {
            const isIntl = lp.region === "intl" || lp.id === brandDef.intl?.providerId;
            const fullLbl = isIntl ? (brandDef.intl?.tabLabel || "国际版") : (brandDef.cn?.tabLabel || "国内版");
            const lbl = isIntl ? (brandDef.intl?.shortTabLabel || "国际") : (brandDef.cn?.shortTabLabel || "国内");
            const isAct = lp.id === pid;
            return '<button type="button" class="prov-seg-btn' + (isAct ? ' active' : '') + '" role="tab" aria-selected="' + (isAct ? 'true' : 'false') + '" title="切换到' + esc(fullLbl) + '" data-prov-brand-tab="' + esc(brandDef.brand) + '" data-prov-brand-pid="' + esc(lp.id) + '">' + esc(lbl) + '</button>';
          }).join("") +
        '</div>'
      : '';
    const dragId = brandCtx?.dragId || pid;
    const key = provCacheKey(p, acct);
    const snap = provSnapCache[key] || null;
    const hist = provHistCache[key] || [];
    const isPureBalance = pid === "deepseek" || pid === "moonshot" || pid === "moonshot-intl" || pid === "openrouter" || pid === "siliconflow-intl";
    const isOpenCode = pid === "opencode" || p.adapter === "opencode_go";
    const isMuseApp = pid === "muse" || p.adapter === "muse_app";
    const isWorkBuddy = pid === "workbuddy" || pid === "workbuddy-intl";
    const has5hCap = provHas5hWindow(p, snap);
    const extWakeKey = pid + ":" + (acct?.id || "default");
    const extWakeSt = provExtWakeStates.get(extWakeKey) || null;
    const extWakeRunning = Boolean(extWakeSt && extWakeSt.status === "running" && (Date.now() - extWakeSt.startedAt) < 35_000);
    const extWakeDone = Boolean(extWakeSt && extWakeSt.status === "done" && (Date.now() - extWakeSt.finishedAt) < 15_000);
    const extWakeMenuLabel = extWakeRunning
      ? ("唤醒中 " + Math.max(0.1, (Date.now() - extWakeSt.startedAt) / 1000).toFixed(1) + "s…")
      : (extWakeDone ? "✓ 已唤醒 5h 窗口" : "一键唤醒 5h 窗口");
    // Muse personal app NEVER falls back to dead "unavailable" card
    const isUnavailable = p.adapter === "unavailable" && !isMuseApp;
    const hasNativeMuseBridge = Boolean(window.webkit?.messageHandlers?.syncMuseAppQuota);
    const hasNativeWbBridge = Boolean(window.webkit?.messageHandlers?.syncWorkBuddyAppQuota);
    const museFailReason = isMuseApp ? (provMuseLastError || (!hasNativeMuseBridge ? "在浏览器里无法同步，请在 cooperation App 内打开" : "")) : "";
    const wbFailReason = isWorkBuddy ? (provWorkBuddyLastError || (!hasNativeWbBridge && !acct.hasKey && !snap?.credits ? "在浏览器里无法同步，请在 cooperation App 内打开" : "")) : "";
    const wins = Array.isArray(snap?.windows) ? snap.windows : [];
    const fallbackPlanFromId = pid === "zhipu-coding" || pid === "bailian-plan" || pid === "doubao-coding"
      ? "Coding Plan"
      : (pid === "bailian-token" ? "Token Plan" : (pid === "doubao-agent" ? "Agent Plan" : ""));
    const cleanPlan = provCleanPlanLabel(snap?.plan || acct.plan || fallbackPlanFromId, { isPureBalance });
    const mergedPlanPill = provMergeRegionAndPlanPill(regionBadgeTxt, cleanPlan);
    const planPillHtml = mergedPlanPill ? '<span class="prov-plan-pill">' + esc(mergedPlanPill) + '</span>' : '';
    const addAcctOpen = provAddAcctOpenSet.has(pid);
    const keyEditOpen = provKeyEditOpenSet.has(pid);
    const isCollapsed = !provIsCardExpanded(pid);
    const supportsKey = p.adapter === "balance_api" || isOpenCode || pid === "workbuddy" || pid === "workbuddy-intl" || pid === "bailian-plan" || pid === "bailian-intl" || pid === "cursor" || pid === "github-copilot";

    // B3: Unavailable providers render a clean 1-line notice + official deep link only (no numeric card)
    if (isUnavailable) {
      const cap = provAuthCapFor(p);
      const unavailMsg = (pid === "siliconflow" && brandDef?.cn?.unavailableNote)
        ? brandDef.cn.unavailableNote
        : "这家查不到额度，cooperation 不显示猜测数字。";
      return '<div class="prov-card is-unavailable-row" data-prov-card="' + esc(pid) + '">' +
        (isDualActive ? '<div style="margin-bottom:6px;">' + brandTabsHtml + '</div>' : '') +
        '<div class="prov-card-head" style="gap:8px;">' +
          provBrandIconHtml(pid, cardDisplayName, "sm") +
          '<span class="prov-card-name">' + esc(cardDisplayName) + '</span>' +
          planPillHtml +
          '<span class="card-meta" style="flex:1;">' + esc(unavailMsg) + '</span>' +
          (cap.homeUrl ? '<button type="button" class="btn xs ghost" data-prov-open-url="' + esc(cap.homeUrl) + '">去官网查看 ↗</button>' : '') +
        '</div>' +
      '</div>';
    }

    const isNoPublicApiManual = false;
    const isNoPublicBalanceApi = pid === "xai" || pid === "bailian-plan";
    const creditsObj = snap?.credits || null;
    const fmtCredits = (c) => {
      if (!c || !Number.isFinite(Number(c.remaining))) return "";
      const rem = Number(c.remaining).toLocaleString();
      const unit = String(c.unit || "积分");
      if (c.total && Number(c.total) > 0) return rem + " / " + Number(c.total).toLocaleString() + " " + unit;
      return rem + " " + unit;
    };
    const fmtCreditsBreakdown = (c) => {
      const b = c?.breakdown;
      if (!b || typeof b !== "object") return "";
      const parts = [];
      if (Number.isFinite(Number(b.plan))) parts.push("套餐 " + Number(b.plan).toLocaleString());
      if (Number.isFinite(Number(b.addon))) parts.push("加购 " + Number(b.addon).toLocaleString());
      if (Number.isFinite(Number(b.reward))) parts.push("奖励 " + Number(b.reward).toLocaleString());
      return parts.join(" · ");
    };

    // Collapsed Magpie ring / balance / credits tile
    const isToggleableUnoff = provIsUnofficialToggleable(pid, acct);
    const isChannelDisabled = (isToggleableUnoff && provChannelSwitches && !provIsAccountChannelEnabled(pid, acct?.id))
      || snap?.status === "disabled"
      || snap?.unifiedRecord?.status === "disabled"
      || snap?.errorCode === "channel_disabled";
    const freeTierObj = (snap?.freeTier && Number(snap.freeTier.totalModels) > 0) ? snap.freeTier : null;
    const hasPreservedNumbers = Boolean(
      wins.length > 0
      || (creditsObj && Number.isFinite(Number(creditsObj.remaining)))
      || (snap?.balance && snap.balance.amount !== null && snap.balance.amount !== undefined)
      || Boolean(freeTierObj)
    );
    if (isCollapsed && !addAcctOpen && !keyEditOpen) {
      let rightVisual = '<span class="card-meta">' + (isNoPublicBalanceApi ? "查不到" : "未配置") + '</span>';
      let subText = provSourceLabel(snap, p);
      let ringCount = 0;
      let isBalanceCard = false;
      const calcFreeTierPct = (ft) => {
        if (!ft || typeof ft !== "object") return null;
        if (ft.weightedRemainingPct !== null && ft.weightedRemainingPct !== undefined && Number.isFinite(Number(ft.weightedRemainingPct))) {
          return Math.max(0, Math.min(100, Math.round(Number(ft.weightedRemainingPct) * 10) / 10));
        }
        if (Number(ft.totalGrantTokens) > 0) {
          return Math.max(0, Math.min(100, Math.round((Number(ft.totalRemainingTokens || 0) / Number(ft.totalGrantTokens)) * 1000) / 10));
        }
        if (Array.isArray(ft.models) && ft.models.length > 0) {
          let remSum = 0;
          let totSum = 0;
          for (const m of ft.models) {
            const tot = Number(m?.total);
            if (Number.isFinite(tot) && tot > 0) {
              totSum += tot;
              remSum += Math.max(0, Number(m?.remaining) || 0);
            }
          }
          if (totSum > 0) {
            return Math.max(0, Math.min(100, Math.round((remSum / totSum) * 1000) / 10));
          }
        }
        return null;
      };
      if (pid === "bailian-api") {
        const hasKeyUnified = provAccountHasKey(p, acct);
        if (freeTierObj) {
          const ftPct = calcFreeTierPct(freeTierObj);
          if (ftPct !== null) {
            ringCount = 1;
            rightVisual = '<div class="prov-rings-row">' + provRenderRingSvg(ftPct, ftPct, "免费额度", "ok", "免费额度加权剩余百分比") + '</div>';
          } else {
            rightVisual = '<span class="card-meta">无总量分母</span>';
          }
          const ftExp = freeTierObj.earliestExpiresAt ? provCountdown(freeTierObj.earliestExpiresAt, "后到期") : "";
          const keyBadge = (snap?.keyConnected || hasKeyUnified) ? "Key 已配" : "";
          subText = ["免费额度", freeTierObj.activeModels + " 模型有额度", ftExp, keyBadge].filter(Boolean).join(" · ");
        } else if (snap?.keyConnected || hasKeyUnified) {
          rightVisual = '<span class="prov-auth-pill is-ok"><span class="ink-dot ok"></span>Key 已配</span>';
          subText = isChannelDisabled
            ? "免费额度未开启"
            : (snap?.freeTierNote || snap?.keyNote || "免费额度经 bl CLI 读取");
        } else if (isChannelDisabled) {
          rightVisual = '<span class="card-meta">未开启</span>';
          subText = "免费额度未开启";
        } else {
          rightVisual = '<span class="card-meta">' + (snap?.freeTierStatus === "not_installed" ? "未装 CLI" : "未登录") + '</span>';
          subText = snap?.freeTierNote || "需登录 bl CLI 读取免费额度";
        }
      } else if (isChannelDisabled && !hasPreservedNumbers) {
        rightVisual = '<span class="card-meta">未开启</span>';
        subText = "非官方通道未开启";
      } else if (snap?.error && !isChannelDisabled) {
        rightVisual = '<span class="prov-ring-err">异常</span>';
        subText = snap.error;
      } else if (isWorkBuddy && creditsObj && Number.isFinite(Number(creditsObj.remaining))) {
        const wbWins = provFilterActiveWbWindows(wins);
        const cRem = Number(creditsObj.remaining);
        const cTot = creditsObj.total && Number(creditsObj.total) > 0 ? Number(creditsObj.total) : null;
        const unit = String(creditsObj.unit || "积分");
        if (wbWins.length) {
          ringCount = Math.min(2, wbWins.length);
          rightVisual = '<div class="prov-rings-row">' + wbWins.slice(0, 2).map((w, idx) => {
            const isPlan = w.pool === "plan" || /套餐基础/.test(w.label || "");
            const remVal = Number.isFinite(Number(w.remaining)) ? Number(w.remaining) : null;
            const totVal = Number.isFinite(Number(w.total)) && Number(w.total) > 0 ? Number(w.total) : null;
            const remPct = w.remainingPercent !== null && w.remainingPercent !== undefined && Number.isFinite(Number(w.remainingPercent))
              ? Math.max(0, Math.min(100, Math.round(Number(w.remainingPercent) * 10) / 10))
              : (totVal && remVal !== null ? Math.max(0, Math.min(100, Math.round((remVal / totVal) * 1000) / 10)) : Math.max(0, Math.round((100 - (Number(w.usedPercent) || 0)) * 10) / 10));
            return provRenderRingSvg(remPct, remPct, isPlan ? "套餐" : "奖励", isPlan ? "ok" : "purple");
          }).join("") + '</div>';
          const wbCdParts = wbWins.slice(0, 2).map((w) => {
            const isPlan = w.pool === "plan" || /套餐基础/.test(w.label || "");
            const cd = provCountdownText(w.resetAt || w.expiresAt, w.resetLabel, isPlan ? "后重置" : "后到期");
            return cd ? ((isPlan ? "套餐 " : "奖励 ") + cd) : "";
          }).filter(Boolean);
          subText = wbCdParts.join(" · ");
        } else {
          const cd = provCountdown(creditsObj.resetAt, "后重置");
          if (cTot && cTot > 0) {
            const remPct = Math.max(0, Math.min(100, Math.round((cRem / cTot) * 1000) / 10));
            rightVisual = '<div class="prov-rings-row">' + provRenderRingSvg(remPct, remPct, unit, "ok", unit + "剩余百分比") + '</div>';
            subText = cd || ("剩余 " + remPct + "% · 点开详情查看原数");
          } else {
            rightVisual = '<span class="card-meta">无总量分母</span>';
            subText = cd || "点开详情查看积分原数";
          }
        }
      } else if (creditsObj && Number.isFinite(Number(creditsObj.remaining))) {
        const cRem = Number(creditsObj.remaining);
        const cTot = creditsObj.total && Number(creditsObj.total) > 0 ? Number(creditsObj.total) : null;
        const unit = String(creditsObj.unit || "积分");
        const remPct = cTot ? Math.max(0, Math.min(100, Math.round((cRem / cTot) * 1000) / 10)) : null;
        const cd = provCountdown(creditsObj.resetAt, "后重置");
        const expCd = !cd && creditsObj.expiresAt ? provCountdown(creditsObj.expiresAt, "后到期") : "";
        if (remPct !== null) {
          rightVisual = '<div class="prov-rings-row">' + provRenderRingSvg(remPct, remPct, unit, "ok", unit + "剩余百分比") + '</div>';
          subText = [cd || expCd, snap?.updatedAt ? ("更新 " + provFormatLocalHm(snap.updatedAt)) : ""].filter(Boolean).join(" · ") || "点开详情查看原数";
        } else {
          rightVisual = '<span class="card-meta">无总量分母</span>';
          subText = [cd || expCd, "点开详情查看原数"].filter(Boolean).join(" · ");
        }
      } else if (isPureBalance && snap?.balance && snap.balance.amount !== null && snap.balance.amount !== undefined) {
        isBalanceCard = true;
        const sym = snap.balance.currency === "USD" ? "$" : (snap.balance.currency === "CNY" ? "¥" : "");
        rightVisual = '<strong class="prov-ring-bal">' + esc(sym + snap.balance.amount + (sym ? "" : " " + (snap.balance.currency || ""))) + '</strong>';
        subText = "按量余额 · " + (snap.updatedAt ? provFormatLocalHm(snap.updatedAt) : "");
      } else if (wins.length) {
        ringCount = Math.min(3, wins.length);
        rightVisual = '<div class="prov-rings-row">' + wins.slice(0, 3).map((w, idx) => {
          const used = Math.min(100, Math.max(0, Number(w.usedPercent) || 0));
          const rem = Math.max(0, Math.round((100 - used) * 10) / 10);
          const acc = idx === 0 ? "ok" : (idx === 1 ? "purple" : "green");
          return provRenderRingSvg(rem, rem, provShortWinLabel(w.label), acc, w.label);
        }).join("") + '</div>';
        const rs = Array.from(new Set(wins.map(w => provCountdownText(w.resetAt, w.resetLabel, "后重置", {
          usedPercent: w.usedPercent,
          remainingPercent: w.remainingPercent,
          cacheKey: key,
          providerId: pid,
          windowLabel: w.label,
        })).filter(Boolean))).slice(0, 2).join(" · ");
        if (rs) subText = rs;
      } else if (freeTierObj) {
        const ftPct = calcFreeTierPct(freeTierObj);
        if (ftPct !== null) {
          ringCount = 1;
          rightVisual = '<div class="prov-rings-row">' + provRenderRingSvg(ftPct, ftPct, "免费额度", "ok", "免费额度加权剩余百分比") + '</div>';
        } else {
          rightVisual = '<span class="card-meta">无总量分母</span>';
        }
        const ftExp = freeTierObj.earliestExpiresAt ? provCountdown(freeTierObj.earliestExpiresAt, "后到期") : "";
        subText = ["免费额度", freeTierObj.activeModels + " 模型有额度", ftExp || "点开详情查看"].filter(Boolean).join(" · ");
      } else if (isMuseApp) {
        rightVisual = '<span class="card-meta">待同步</span>';
        subText = museFailReason || "未同步 · 点击卡片展开查看同步入口";
      } else if (isWorkBuddy) {
        rightVisual = '<span class="card-meta">待同步</span>';
        subText = wbFailReason || "未同步 · 点击卡片展开查看同步入口";
      } else if (isNoPublicApiManual) {
        subText = "无公开额度接口";
      } else if (isNoPublicBalanceApi) {
        subText = "无公开余额接口";
      }
      if (acct?.pausedBySwitch || snap?.status === "paused_switched") {
        subText = "本机已切换其他账号 · 已暂停同步" + (snap?.updatedAt ? (" · 最后同步 " + provFormatLocalHm(snap.updatedAt)) : "");
      } else if (isChannelDisabled && hasPreservedNumbers) {
        subText = "已关闭" + (snap?.updatedAt ? (" · 更新 " + provFormatLocalHm(snap.updatedAt)) : "");
      }
      if (isMuseApp && snap?.updatedAt) {
        const museAgeMin = Math.floor((Date.now() - Date.parse(snap.updatedAt)) / 60000);
        if (Number.isFinite(museAgeMin) && museAgeMin >= 30) {
          const ageTxt = museAgeMin >= 1440
            ? (Math.floor(museAgeMin / 1440) + "天前同步")
            : (museAgeMin >= 60 ? (Math.floor(museAgeMin / 60) + "小时前同步") : (museAgeMin + "分钟前同步"));
          subText = (subText ? (subText + " · ") : "") + ageTxt;
        }
      }
      const layoutModCls = (ringCount >= 3 ? " has-many-rings" : "") + (isBalanceCard ? " is-balance-card" : "");
      return '<div class="prov-card is-ring-mode' + layoutModCls + '" draggable="true" data-prov-drag="' + esc(dragId) + '" data-prov-card="' + esc(pid) + '" data-prov-toggle-card="' + esc(pid) + '" title="点击展开进度条详情 · 拖拽可调整顺序">' +
        '<div class="prov-ring-card-body">' +
          '<div class="prov-ring-left">' +
            '<div class="prov-card-head">' +
              provBrandIconHtml(pid, cardDisplayName) +
              '<span class="prov-card-name">' + esc(cardDisplayName) + '</span>' +
              planPillHtml +
              (isDualActive ? brandTabsHtml : '') +
            '</div>' +
            (subText ? '<div class="prov-ring-sub">' + esc(subText) + '</div>' : '') +
          '</div>' +
          rightVisual +
        '</div>' +
      '</div>';
    }

    const fmtAcctLabel = (a) => {
      const aSnap = a.id === acct.id ? snap : (provSnapCache[provCacheKey(p, a)] || null);
      const lbl = provAcctDisplayName(p, a, aSnap);
      const pln = provCleanPlanLabel(a.plan || "");
      if (!pln || lbl.toLowerCase().includes(pln.toLowerCase()) || (pid === "bailian-api" && pln === "按量 API")) {
        return provMaskHtml(lbl || pln || "本机已登录");
      }
      return provMaskHtml(lbl) + " · " + esc(pln);
    };

    const cardMenuOpenCls = (provOpenMenuPid === pid || provOpenAcctPopPid === pid) ? " has-open-menu" : "";
    let card = '<div class="prov-card' + cardMenuOpenCls + '" draggable="true" data-prov-drag="' + esc(dragId) + '" data-prov-card="' + esc(pid) + '">';
    // Header: click model/row to collapse; interactive controls (tabs/menu) stay independent
    card += '<div class="prov-card-head is-collapsible" data-prov-collapse-head="' + esc(pid) + '" title="' + (isCollapsed ? "点击展开详情" : "点击收起卡片") + '">' +
      provBrandIconHtml(pid, cardDisplayName) +
      '<span class="prov-card-name">' + esc(cardDisplayName) + '</span>' +
      planPillHtml +
      (isDualActive ? brandTabsHtml : '') +
      provAuthStatusBadgeHtml(p, acct, snap, supportsKey) +
      '<span class="prov-head-spacer"></span>' +
      '<div class="prov-menu-wrap">' +
        '<button type="button" class="btn xs ghost prov-ico-btn" data-prov-menu-btn="' + esc(pid) + '" title="更多操作">⋯</button>' +
        '<div class="prov-menu-pop' + (provOpenMenuPid === pid ? ' is-open' : '') + '">' +
          '<button type="button" class="prov-menu-item" data-prov-open-edit="' + esc(pid) + '">编辑账号</button>' +
          '<button type="button" class="prov-menu-item" data-prov-hide="' + esc(pid) + '">从面板隐藏</button>' +
        '</div>' +
      '</div>' +
    '</div>';

    // Account switcher strip: ONLY show when >1 account exists (single account hides switcher bar)
    if (!isCollapsed && p.accounts.length > 1) {
      const otherAccts = p.accounts.filter((a) => a.id !== acct.id);
      const acctPopOpen = provOpenAcctPopPid === pid;
      card += '<div class="prov-acct-strip">' +
        '<button type="button" class="prov-acct-pill is-active is-clickable" data-prov-open-edit="' + esc(pid) + '" title="点击编辑当前账号与配置">' + fmtAcctLabel(acct) + '</button>' +
        '<div class="prov-acct-pop-wrap">' +
          '<button type="button" class="prov-acct-ico-btn' + (acctPopOpen ? ' is-open' : '') + '" data-prov-acct-pop-btn="' + esc(pid) + '" title="切换账号" aria-label="切换账号">' + PROV_ICO_SWITCH_SVG + '</button>' +
          '<div class="prov-acct-pop' + (acctPopOpen ? ' is-open' : '') + '">' +
            otherAccts.map((a) =>
              '<button type="button" class="prov-acct-pop-item" data-prov-acct-pid="' + esc(pid) + '" data-prov-acct="' + esc(a.id) + '">' +
                '<span class="prov-acct-pop-name">' + fmtAcctLabel(a) + '</span>' +
              '</button>'
            ).join("") +
            '<div class="prov-acct-pop-sep"></div>' +
            '<button type="button" class="prov-acct-pop-item is-add" data-prov-add-acct="' + esc(pid) + '">+ 添加账号</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    }
    if (!isCollapsed && (acct?.pausedBySwitch || snap?.status === "paused_switched")) {
      card += '<div class="prov-err-box">' +
        '<span><b>本机已切换其他账号 · 已暂停同步</b>' + (snap?.updatedAt ? ('（已保留最后数据 · ' + esc(provFormatLocalHm(snap.updatedAt)) + '）') : '（已保留最后数据）') + ' · 切回原账号后自动恢复。</span>' +
      '</div>';
    }

    if (!isCollapsed && addAcctOpen) {
      card += '<div class="prov-inline-form-wrap">' +
        '<div class="prov-inline-form">' +
          '<input data-prov-new-acct-label="' + esc(pid) + '" type="text" placeholder="账号名称（如 个人号）" autocapitalize="off" autocorrect="off" autocomplete="off" spellcheck="false" style="flex:1;min-width:100px;">' +
          '<button type="button" class="btn xs primary" data-prov-save-acct="' + esc(pid) + '">添加</button>' +
          '<button type="button" class="btn xs ghost" data-prov-cancel-acct="' + esc(pid) + '">取消</button>' +
        '</div>' +
        '<div class="prov-login-hint">' + esc(provAccountLoginHint(p)) + '</div>' +
      '</div>';
    }

    // Main body
    if (!isCollapsed) {
      const uRec = snap?.unifiedRecord || null;
      if (isMuseApp && museFailReason && wins.length) {
        card += '<div class="prov-err-box">' +
          '<span><span class="tag-quiet">已过期</span> ' + esc(museFailReason) + '</span>' +
          '<button type="button" class="btn xs primary" data-prov-sync-muse-app="1">打开 Muse 设置同步</button>' +
        '</div>';
      } else if (isWorkBuddy && wbFailReason && creditsObj) {
        card += '<div class="prov-err-box">' +
          '<span>' + (snap?.credits || (snap?.windows && snap.windows.length) ? '<span class="tag-quiet">上次同步</span> ' : '<span class="tag-quiet">已过期</span> ') + esc(wbFailReason) + (snap?.updatedAt ? '（更新于 ' + esc(provFormatLocalHm(snap.updatedAt)) + '）' : '') + '</span>' +
          '<button type="button" class="btn xs primary" data-prov-sync-wb-app="' + esc(pid) + '">打开 WorkBuddy 查看积分</button>' +
        '</div>';
      } else if (snap?.throttled && snap?.throttleReason === "rate_limited" && Number(snap?.retryAfterMs) > 0) {
        const retryMins = Math.max(1, Math.ceil(Number(snap.retryAfterMs) / 60000));
        card += '<div class="card-meta" style="color:var(--warn,#b45309);margin-bottom:4px;">连续失败退避中 · 约 ' + retryMins + ' 分钟后自动重试（手动刷新不受限）</div>';
      }
      const errCap = provAuthCapFor(p);
      if (isChannelDisabled) {
        const disabledMsg = hasPreservedNumbers
          ? ("已关闭" + (snap?.updatedAt ? ("（更新于 " + provFormatLocalHm(snap.updatedAt) + "）") : "") + " · 已保留上次同步数据与趋势")
          : "非官方通道未开启";
        card += '<div class="prov-err-box">' +
          '<span>' + esc(disabledMsg) + '</span>' +
          '<span style="display:inline-flex;align-items:center;gap:6px;flex-shrink:0;">' +
            '<button type="button" class="btn xs primary" data-prov-enable-unofficial="' + esc(pid) + '" data-prov-enable-account="' + esc(acct.id) + '" title="' + esc(PROV_UNOFFICIAL_RISK_COPY) + '">' + (hasPreservedNumbers ? "重新开启" : "一键开启") + '</button>' +
          '</span>' +
        '</div>';
      } else if (uRec?.status === "login_expired" || uRec?.status === "channel_invalid") {
        card += '<div class="prov-err-box">' +
          '<span>' + esc(uRec.statusMessage || snap?.error || "暂时无法获取额度") + (snap?.updatedAt ? ('（更新于 ' + esc(provFormatLocalHm(snap.updatedAt)) + '）') : '') + '</span>' +
          (errCap.homeUrl
            ? '<span style="display:inline-flex;align-items:center;gap:6px;flex-shrink:0;"><button type="button" class="btn xs ghost" data-prov-open-url="' + esc(errCap.homeUrl) + '">去官网查看 ↗</button></span>'
            : '') +
        '</div>';
      } else if (snap?.error) {
        card += '<div class="prov-err-box">' +
          '<span><b>暂时无法获取额度</b>：' + esc(snap.error) + (snap?.updatedAt ? ('（更新于 ' + esc(provFormatLocalHm(snap.updatedAt)) + '）') : '') + '</span>' +
          (errCap.homeUrl
            ? '<span style="display:inline-flex;align-items:center;gap:6px;flex-shrink:0;"><button type="button" class="btn xs ghost" data-prov-open-url="' + esc(errCap.homeUrl) + '">去官网查看 ↗</button></span>'
            : '') +
        '</div>';
      }

      if (pid === "bailian-api") {
        // Bailian API card body: show ONLY free-tier quota numbers and status (never prompt for API Key on card; optional Key lives in Edit modal only).
        const ftSt = snap?.freeTierStatus || (isChannelDisabled ? "disabled" : "");
        if (freeTierObj) {
          card += provRenderFreeTierSectionHtml(key, freeTierObj, hist, false);
        } else if (!isChannelDisabled && ftSt !== "login_expired") {
          card += '<div class="prov-ft-box" data-stop-toggle="1">' +
            '<div class="prov-ft-head"><span class="prov-ft-title">免费额度</span><span class="tag-quiet">非官方</span></div>' +
            '<div class="card-meta">' + esc(snap?.freeTierNote || "免费额度靠本机 bl CLI 登录读取（查额度无需填 Key）") + '</div>' +
          '</div>';
        }
      } else if (isPureBalance) {
        if (!acct.hasKey) {
          const keyCap = provAuthCapFor(p);
          card += '<div class="prov-key-inline">' +
            provKeyInputHtml(pid, "粘贴 " + p.name + " API Key 查询余额") +
            '<button type="button" class="btn xs primary" data-prov-key-save="' + esc(pid) + '">保存</button>' +
            (keyCap.apiKeyUrl ? '<button type="button" class="btn xs ghost" data-prov-open-url="' + esc(keyCap.apiKeyUrl) + '">获取密钥 ↗</button>' : '') +
          '</div>';
        } else if (snap && snap.balance && snap.balance.amount !== null && snap.balance.amount !== undefined) {
          const sym = snap.balance.currency === "USD" ? "$" : (snap.balance.currency === "CNY" ? "¥" : "");
          const suffix = sym ? "" : (" " + (snap.balance.currency || ""));
          card += '<div class="prov-balance-row">' +
            '<span class="prov-balance-lbl">余额</span>' +
            '<strong class="prov-balance-num">' + esc(sym + snap.balance.amount + suffix) + '</strong>' +
          '</div>';
          card += provRenderBalanceTrendHtml(hist, snap.balance.amount, snap.balance.currency);
        } else if (!snap?.error) {
          card += '<div class="card-meta">' + esc(snap?.note || "正在查询余额…") + '</div>' +
            '<div class="prov-empty-actions">' +
              '<button type="button" class="btn xs ghost" data-prov-toggle-key="' + esc(pid) + '">修改 Key</button>' +
            '</div>';
        }
      } else {
        // Subscription / multi-window provider
        if (isWorkBuddy && creditsObj && Number.isFinite(Number(creditsObj.remaining))) {
          // WorkBuddy optimal presentation: backend-summed total + active pool rows (plan % + non-expired reward % + reset/expiry countdown) + dual trend lines
          const wbActiveWins = provFilterActiveWbWindows(wins);
          const fmtNum = (n) => Number.isFinite(Number(n)) ? Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 }) : "0";
          const fmtResetCountdown = (iso, isPlan) => {
            if (!iso) return "";
            return provCountdown(iso, isPlan ? "后重置" : "后到期");
          };
          const anomalyBadge = creditsObj.syncAnomaly
            ? '<span class="tag-quiet" style="margin-left:6px;color:var(--warn,#b45309);border-color:rgba(217,119,6,0.35);background:rgba(217,119,6,0.1);" title="' + esc(creditsObj.syncAnomalyNote || "分池之和与页面总计不一致，已保留上次可信值") + '">同步异常</span>'
            : '';
          card += '<div class="prov-balance-row" style="padding-top:2px;">' +
            '<span class="prov-balance-lbl">可用总积分 <span class="tag-quiet" style="margin-left:4px;font-weight:400;">先消耗套餐积分</span>' + anomalyBadge + '</span>' +
            '<strong class="prov-balance-num" style="font-size:18px;">' + esc(fmtNum(creditsObj.remaining) + " 积分") + '</strong>' +
          '</div>';
          if (creditsObj.syncAnomaly && creditsObj.syncAnomalyNote) {
            card += '<div class="card-meta" style="color:var(--warn,#b45309);margin-top:2px;">' + esc(creditsObj.syncAnomalyNote) + '</div>';
          }
          if (wbActiveWins.length) {
            card += '<div class="prov-wins-grid is-single" style="margin-top:4px;">' +
              wbActiveWins.map((w, wIdx) => {
                const isPlan = w.pool === "plan" || /套餐基础/.test(w.label || "");
                const remVal = Number.isFinite(Number(w.remaining)) ? Number(w.remaining) : null;
                const totVal = Number.isFinite(Number(w.total)) && Number(w.total) > 0 ? Number(w.total) : null;
                const remPct = w.remainingPercent !== null && w.remainingPercent !== undefined && Number.isFinite(Number(w.remainingPercent))
                  ? Math.max(0, Math.min(100, Math.round(Number(w.remainingPercent) * 10) / 10))
                  : (totVal && remVal !== null ? Math.max(0, Math.min(100, Math.round((remVal / totVal) * 1000) / 10)) : Math.max(0, Math.round((100 - (Number(w.usedPercent) || 0)) * 10) / 10));
                const col = provRingColor(remPct, isPlan ? "ok" : "purple");
                const numTxt = remVal !== null
                  ? ("剩余 " + fmtNum(remVal) + (totVal ? ("/" + fmtNum(totVal)) : ""))
                  : "";
                const cdTxt = fmtResetCountdown(w.resetAt || w.expiresAt, isPlan);
                return '<div class="prov-win-item">' +
                  '<div class="prov-win-row">' +
                    '<span class="prov-win-lbl">' + esc(isPlan ? "套餐积分" : "奖励积分") + '</span>' +
                    '<strong class="prov-win-val" style="color:' + col + ';">' + esc((numTxt ? (numTxt + " · ") : "") + "剩余 " + remPct + "%") + '</strong>' +
                  '</div>' +
                  '<div class="prov-bar-track">' +
                    '<div class="prov-bar-fill" style="width:' + remPct + '%;background:' + col + ';"></div>' +
                  '</div>' +
                  (cdTxt ? '<div class="prov-win-sub">' + esc(cdTxt) + '</div>' : '') +
                '</div>';
              }).join("") +
            '</div>';
            card += provRenderWindowsTrendHtml(hist, wbActiveWins);
          } else {
            const bd = fmtCreditsBreakdown(creditsObj);
            if (bd) card += '<div class="prov-mini-stats">' + esc(bd) + '</div>';
            card += provRenderCreditsTrendHtml(hist, creditsObj, snap);
          }
        } else if (wins.length) {
          const isWeeklyOut = wins.some(x => /7\s*天|周/.test(x.label || "") && Number(x.usedPercent) >= 100);
          card += '<div class="prov-wins-grid' + (wins.length === 1 ? ' is-single' : '') + '">' +
            wins.map((w, wIdx) => {
              const used = Math.min(100, Math.max(0, Number(w.usedPercent) || 0));
              const rem = Math.max(0, Math.round((100 - used) * 10) / 10);
              const valLabel = "剩余 " + rem + "%";
              const col = provRingColor(rem, wIdx === 0 ? "ok" : (wIdx === 1 ? "purple" : "green"));
              const pace = provComputePace(w);
              const tickPos = pace ? pace.idealRemPct : (typeof w.elapsedPct === "number" ? Math.max(0, Math.min(100, 100 - w.elapsedPct)) : null);
              const cd = provCountdownText(w.resetAt, w.resetLabel, "后重置", {
                usedPercent: w.usedPercent,
                remainingPercent: w.remainingPercent,
                cacheKey: key,
                providerId: p.id,
                windowLabel: w.label,
              });
              const resetParts = cd ? [cd] : [];
              const paceVal = pace ? pace.paceDelta : (typeof w.pacePct === "number" ? w.pacePct : null);
              const paceHtml = paceVal !== null
                ? (' · <span class="prov-pace ' + (paceVal >= 0 ? 'is-good' : 'is-warn') + '">' + (paceVal >= 0 ? ('比均匀省 +' + paceVal + '%') : ('超前消耗 ' + Math.abs(paceVal) + '%')) + '</span>')
                : "";
              const heldWarn = isWeeklyOut && /5\s*(h|小时)/i.test(w.label || "")
                ? '<div class="prov-win-sub is-warn">周额度已用完，当前窗口受限</div>'
                : "";
              return '<div class="prov-win-item">' +
                '<div class="prov-win-row">' +
                  '<span class="prov-win-lbl">' + esc(w.label || "周期") + (w.estimated ? ' <span class="tag-quiet">估算</span>' : '') + '</span>' +
                  '<strong class="prov-win-val" style="color:' + col + ';">' + esc(valLabel) + '</strong>' +
                '</div>' +
                '<div class="prov-bar-track">' +
                  '<div class="prov-bar-fill" style="width:' + rem + '%;background:' + col + ';"></div>' +
                  (tickPos !== null ? '<span class="prov-pace-tick" style="left:' + tickPos + '%;" title="均匀用量基准线"></span>' : '') +
                '</div>' +
                (resetParts.length || paceHtml
                  ? '<div class="prov-win-sub">' + esc(resetParts.join(" · ")) + paceHtml + '</div>'
                  : '') +
                heldWarn +
              '</div>';
            }).join("") +
          '</div>';
          card += provRenderWindowsTrendHtml(hist, wins);
        } else if (isOpenCode && !acct.hasKey && !snap?.error) {
          card += '<div class="prov-key-inline">' +
            provKeyInputHtml(pid, "粘贴 OpenCode Go API Key（或本地 opencode auth login）") +
            '<button type="button" class="btn xs primary" data-prov-key-save="' + esc(pid) + '">保存</button>' +
          '</div>';
        } else if (!isChannelDisabled && !snap?.error && !(creditsObj && Number.isFinite(Number(creditsObj.remaining))) && !freeTierObj) {
          const isLocallyDetected = snap?.source === "codex_local" || snap?.source === "claude_local" || snap?.source === "opencode_local";
          const keyCap = provAuthCapFor(p);
          let emptyActs = "";
          if (isMuseApp) {
            emptyActs = '<button type="button" class="btn xs primary" data-prov-sync-muse-app="1">打开 Muse 设置同步</button>';
          } else if (pid === "workbuddy" || pid === "workbuddy-intl") {
            emptyActs = '<button type="button" class="btn xs primary" data-prov-sync-wb-app="' + esc(pid) + '">同步 WorkBuddy 积分</button>';
          } else if (!isLocallyDetected && supportsKey && !acct.hasKey && !keyEditOpen) {
            const keyBtnLbl = (pid === "cursor" || pid === "github-copilot") ? "配置 Token" : "配置 API Key";
            emptyActs = '<button type="button" class="btn xs primary" data-prov-toggle-key="' + esc(pid) + '">' + keyBtnLbl + '</button>'
              + (keyCap.apiKeyUrl ? '<button type="button" class="btn xs ghost" data-prov-open-url="' + esc(keyCap.apiKeyUrl) + '">获取密钥 ↗</button>' : '');
          }
          const isZcodeProvider = pid === "zcode" || pid === "zhipu-coding";
          if (isZcodeProvider && !acct.hasKey && !wins.length && !isChannelDisabled) {
            const zcReason = snap?.note || uRec?.statusMessage || "暂未在 ZCode 本地日志中读取到额度，请打开 ZCode 刷新一次，或配置官方 API Key。";
            const zcAppBtnLbl = snap?.localLoggedIn ? "打开 ZCode 查看" : "去 ZCode 登录";
            const zcActs = '<button type="button" class="btn xs primary" data-prov-open-app="zcode">' + zcAppBtnLbl + '</button>' +
              '<button type="button" class="btn xs" data-prov-toggle-key="' + esc(pid) + '">配置套餐 Key</button>' +
              (keyCap.apiKeyUrl ? '<button type="button" class="btn xs ghost" data-prov-open-url="' + esc(keyCap.apiKeyUrl) + '">获取密钥 ↗</button>' : '');
            card += '<div class="card-meta">' + esc(zcReason) + '</div>' +
              '<div class="prov-empty-actions">' + zcActs + '</div>';
          } else {
            const isZcodeLocal = Boolean(isZcodeProvider && snap?.localLoggedIn);
            const emptyNote = isMuseApp && museFailReason
              ? museFailReason
              : (isWorkBuddy && wbFailReason
                  ? wbFailReason
                  : (isZcodeLocal
                      ? (snap?.note && !/未登录|查不到/.test(snap.note) ? snap.note : "已检测到本机 ZCode 登录（凭据加密存系统钥匙串，不解密）；如需自动刷新实时额度，请配置专属 API Key。")
                      : (snap?.note || "暂无自动额度数据，请检查本机登录状态后刷新")));
            card += '<div class="card-meta">' + esc(emptyNote) + '</div>' +
              (emptyActs ? ('<div class="prov-empty-actions">' + emptyActs + '</div>') : '');
          }
        }

        if (!isWorkBuddy && creditsObj && Number.isFinite(Number(creditsObj.remaining))) {
          const bd = fmtCreditsBreakdown(creditsObj);
          const uPkgs = Array.isArray(snap?.unifiedRecord?.packages) ? snap.unifiedRecord.packages : [];
          const pkgLines = uPkgs
            .filter((pk) => pk && pk.expiresAt && Number(pk.remaining) > 0 && !provIsWbRewardExpired({ pool: "reward", expiresAt: pk.expiresAt }))
            .map((pk) => {
              const cd = provCountdown(pk.expiresAt, "后到期");
              return "其中 " + pk.name + " " + Number(pk.remaining).toLocaleString() + (cd ? ("，" + cd) : "");
            })
            .join(" · ");
          const cRem = Number(creditsObj.remaining);
          const cTot = creditsObj.total && Number(creditsObj.total) > 0 ? Number(creditsObj.total) : null;
          const remPctTxt = cTot ? (" (" + Math.max(0, Math.min(100, Math.round((cRem / cTot) * 1000) / 10)) + "%)") : "";
          const expParts = [];
          if (creditsObj.expiresAt) {
            const ecd = provCountdown(creditsObj.expiresAt, "后到期") || String(creditsObj.expiresAt).slice(0, 10);
            if (ecd) expParts.push("最早到期 " + ecd);
          }
          if (Number(creditsObj.expiringSoonCredits) > 0) {
            expParts.push("临期积分 " + Number(creditsObj.expiringSoonCredits).toLocaleString() + " " + String(creditsObj.unit || "积分"));
          }
          card += '<div class="prov-balance-row" style="padding-top:2px;">' +
            '<span class="prov-balance-lbl">积分余额</span>' +
            '<strong class="prov-balance-num" style="font-size:18px;">' + esc(fmtCredits(creditsObj) + remPctTxt) + '</strong>' +
          '</div>' +
          (bd ? ('<div class="prov-mini-stats">' + esc(bd) + '</div>') : '') +
          (expParts.length ? ('<div class="prov-mini-stats">' + esc(expParts.join(" · ")) + '</div>') : '') +
          (pkgLines ? ('<div class="prov-mini-stats">' + esc(pkgLines) + '</div>') : '');
          if (!wins.length) {
            card += provRenderCreditsTrendHtml(hist, creditsObj, snap);
          }
        }
        if (freeTierObj) {
          card += provRenderFreeTierSectionHtml(key, freeTierObj, hist, wins.length > 0);
        }
        if (snap && snap.balance && snap.balance.amount !== null && snap.balance.amount !== undefined) {
          card += '<div class="prov-balance-row" style="padding-top:4px;">' +
            '<span class="prov-balance-lbl">API 余额</span>' +
            '<strong class="prov-balance-num" style="font-size:17px;">' + esc(snap.balance.amount + " " + (snap.balance.currency || "")) + '</strong>' +
          '</div>';
          if (!wins.length && !creditsObj) {
            card += provRenderBalanceTrendHtml(hist, snap.balance.amount, snap.balance.currency);
          }
        }
      }

      // Key edit form (when toggled from ⋯ menu; never shown inline on bailian-api card)
      if (supportsKey && keyEditOpen && pid !== "bailian-api") {
        const keyCap = provAuthCapFor(p);
        card += '<div class="prov-inline-form">' +
          provKeyInputHtml(pid, "输入新的 API Key") +
          '<button type="button" class="btn xs primary" data-prov-key-save="' + esc(pid) + '">保存</button>' +
          (keyCap.apiKeyUrl ? '<button type="button" class="btn xs ghost" data-prov-open-url="' + esc(keyCap.apiKeyUrl) + '">获取密钥 ↗</button>' : '') +
          (acct.hasKey ? '<button type="button" class="btn xs danger" data-prov-key-clear="' + esc(pid) + '">清除</button>' : '') +
          '<button type="button" class="btn xs ghost" data-prov-toggle-key="' + esc(pid) + '">取消</button>' +
        '</div>';
      }

      // B3: Inline manual calibration panel completely deleted (real DOM removal)
    }

    // Quiet single-line footer
    const footSrc = esc(provSourceLabel(snap, p) || vaultLabel);
    const resolvedFootAcct = provAcctDisplayName(p, acct, snap);
    const footAcct = resolvedFootAcct && resolvedFootAcct !== "主账号" && resolvedFootAcct !== "本机已登录" && resolvedFootAcct !== "API Key 账号"
      ? (' · ' + provMaskHtml(resolvedFootAcct))
      : "";
    card += '<div class="prov-card-foot">' +
      '<span class="prov-foot-src">' + footSrc + footAcct + '</span>' +
      '<span class="prov-foot-time">' + (snap?.updatedAt ? ((isChannelDisabled ? '已关闭 · 更新 ' : '更新 ') + esc(provFormatLocalHm(snap.updatedAt))) : (isChannelDisabled ? '已关闭' : '')) + '</span>' +
    '</div>';

    card += '</div>';
    return card;
  }

  const provTableExpandedIds = new Set();

  function provRenderTableHtml(orderedItems, vaultLabel) {
    const rows = orderedItems.map((entry) => {
      const id = entry.id;
      const isExpanded = provTableExpandedIds.has(id);
      const chevron = '<span class="prov-tbl-caret' + (isExpanded ? ' is-open' : '') + '" aria-hidden="true">▸</span>';
      let detailRow = "";
      if (isExpanded) {
        const prevOverride = provExpandedOverrides.get(id);
        provExpandedOverrides.set(id, true);
        const detailCard = entry.kind === "builtin"
          ? provRenderBuiltinCardHtml(entry.data)
          : provRenderCardHtml(entry.data, vaultLabel);
        if (prevOverride === undefined) provExpandedOverrides.delete(id);
        else provExpandedOverrides.set(id, prevOverride);
        detailRow = '<tr class="prov-tbl-detail-row"><td colspan="5"><div class="prov-tbl-detail-inner">' + detailCard + '</div></td></tr>';
      }

      if (entry.kind === "builtin") {
        const item = entry.data;
        const tblTitle = provCleanCardTitle(item.name, item.id);
        const tblPlan = provCleanPlanLabel(item.plan || "");
        const wins = Array.isArray(item.windows) ? item.windows : [];
        const metricHtml = wins.length
          ? '<div class="prov-tbl-chips">' + wins.map((w, idx) => {
              const used = Math.min(100, Math.max(0, Number(w.usedPercent) || 0));
              const rem = Math.max(0, Math.round((100 - used) * 10) / 10);
              const col = provRingColor(rem, w.accent || (idx === 0 ? "ok" : "purple"));
              return '<span class="prov-tbl-chip">' + esc(w.label) + ' <b style="color:' + col + ';">剩余 ' + rem + '%</b></span>';
            }).join("") + '</div>'
          : '<span class="prov-tbl-empty">同步中…</span>';
        const acctName = item.account?.label || item.account?.email || "";
        const acctCount = Array.isArray(item.accounts) && item.accounts.length > 1 ? (' (' + item.accounts.length + ')') : "";
        const planAcctCell = (tblPlan ? esc(tblPlan) : "") +
          (acctName ? ((tblPlan ? ' · ' : '') + provMaskHtml(acctName)) : (!tblPlan ? "—" : "")) +
          (acctCount ? '<span class="card-meta">' + esc(acctCount) + '</span>' : '');
        return '<tr class="prov-tbl-row' + (isExpanded ? ' is-expanded' : '') + '" draggable="true" data-prov-drag="' + esc(item.id) + '" data-prov-tbl-toggle="' + esc(item.id) + '">' +
          '<td class="prov-tbl-model"><div class="prov-tbl-model-cell"><span class="prov-drag-grip" title="拖拽调整顺序">⋮⋮</span>' + chevron + provBrandIconHtml(item.id, tblTitle, "sm") + '<strong class="prov-tbl-name">' + esc(tblTitle) + '</strong></div></td>' +
          '<td class="prov-tbl-muted">' + planAcctCell + '</td>' +
          '<td class="prov-tbl-metric">' + metricHtml + '</td>' +
          '<td class="prov-tbl-muted prov-tbl-num is-center">—</td>' +
          '<td class="prov-tbl-muted prov-tbl-num is-center">' + (item.updatedAt ? esc(provFormatLocalHm(item.updatedAt)) : "—") + '</td>' +
        '</tr>' + detailRow;
      }
      const p = entry.data;
      const tblBrandDef = entry.brandCtx?.brandDef || provFindBrandDef(p.brand || p.id);
      const tblTitle = provCleanCardTitle(tblBrandDef ? tblBrandDef.name : p.name, p.id);
      const tblRegionTxt = tblBrandDef && !(entry.brandCtx?.ledgers?.length >= 2) ? provRegionBadgeText(p, tblBrandDef) : "";
      const acct = p.accounts.find(a => a.id === p.activeAccountId) || p.accounts[0];
      const snap = acct ? provSnapCache[provCacheKey(p, acct)] : null;
      const wins = Array.isArray(snap?.windows) ? snap.windows : [];
      let metricHtml = '<span class="prov-tbl-empty">—</span>';
      const isRowToggleable = provIsUnofficialToggleable(p.id, acct);
      const isRowDisabled = (isRowToggleable && provChannelSwitches && !provIsAccountChannelEnabled(p.id, acct?.id))
        || snap?.status === "disabled" || snap?.unifiedRecord?.status === "disabled" || snap?.errorCode === "channel_disabled";
      const isWbRow = p.id === "workbuddy" || p.id === "workbuddy-intl";
      const displayWins = isWbRow ? provFilterActiveWbWindows(wins) : wins;
      const rowFreeTier = (snap?.freeTier && Number(snap.freeTier.totalModels) > 0) ? snap.freeTier : null;
      const hasRowNumbers = Boolean(displayWins.length || rowFreeTier || (snap?.balance && snap.balance.amount !== null && snap.balance.amount !== undefined));
      if (isRowDisabled && !hasRowNumbers) {
        metricHtml = '<span class="card-meta">非官方通道未开启</span>';
      } else if (snap?.error && !isRowDisabled) {
        metricHtml = '<span style="color:var(--q-danger,#c0392b);font-size:12px;">' + esc(snap.error) + '</span>';
      } else if (snap?.balance && snap.balance.amount !== null && snap.balance.amount !== undefined) {
        const sym = snap.balance.currency === "USD" ? "$" : (snap.balance.currency === "CNY" ? "¥" : "");
        metricHtml = '<strong class="prov-tbl-num">' + esc(sym + snap.balance.amount + (sym ? "" : " " + (snap.balance.currency || ""))) + '</strong>';
      } else if (displayWins.length) {
        metricHtml = '<div class="prov-tbl-chips">' + displayWins.map((w, idx) => {
          const isPlan = w.pool === "plan" || /套餐基础/.test(w.label || "");
          const used = Math.min(100, Math.max(0, Number(w.usedPercent) || 0));
          const rem = (w.remainingPercent !== null && w.remainingPercent !== undefined && Number.isFinite(Number(w.remainingPercent)))
            ? Math.max(0, Math.min(100, Math.round(Number(w.remainingPercent) * 10) / 10))
            : Math.max(0, Math.round((100 - used) * 10) / 10);
          const col = provRingColor(rem, idx === 0 ? "ok" : (idx === 1 ? "purple" : "green"));
          const lbl = isWbRow ? (isPlan ? "套餐" : "奖励") : w.label;
          const cd = provCountdownText(w.resetAt || w.expiresAt, w.resetLabel, (isWbRow && !isPlan) ? "后到期" : "后重置", {
            usedPercent: w.usedPercent,
            remainingPercent: w.remainingPercent,
            cacheKey: acct ? provCacheKey(p, acct) : "",
            providerId: p.id,
            windowLabel: w.label,
          });
          return '<span class="prov-tbl-chip">' + esc(lbl) + ' <b style="color:' + col + ';">剩余 ' + rem + '%</b>' + (cd ? (' <span class="card-meta">(' + esc(cd) + ')</span>') : '') + '</span>';
        }).join("") + '</div>';
      } else if (rowFreeTier) {
        const rowFtPct = (rowFreeTier.weightedRemainingPct !== null && rowFreeTier.weightedRemainingPct !== undefined && Number.isFinite(Number(rowFreeTier.weightedRemainingPct)))
          ? Math.max(0, Math.min(100, Math.round(Number(rowFreeTier.weightedRemainingPct) * 10) / 10))
          : (Number(rowFreeTier.totalGrantTokens) > 0
            ? Math.max(0, Math.min(100, Math.round((Number(rowFreeTier.totalRemainingTokens || 0) / Number(rowFreeTier.totalGrantTokens)) * 1000) / 10))
            : null);
        const rowFtCol = rowFtPct !== null ? provRingColor(rowFtPct, "ok") : "var(--muted,#64748b)";
        const rowFtValHtml = rowFtPct !== null
          ? ('<b style="color:' + rowFtCol + ';">剩余 ' + rowFtPct + '%</b>')
          : '<span class="card-meta">无总量分母</span>';
        metricHtml = '<div class="prov-tbl-chips"><span class="prov-tbl-chip">免费额度 ' + rowFtValHtml + ' <span class="card-meta">(' + esc(String(rowFreeTier.activeModels)) + '模型)</span></span></div>';
      } else if (p.id === "muse" || p.adapter === "muse_app") {
        metricHtml = '<span class="prov-tbl-empty">待同步</span>';
      }
      const paceWin = wins.find(w => typeof w.pacePct === "number");
      const paceText = paceWin ? ((paceWin.pacePct >= 0 ? "+" : "") + paceWin.pacePct + "%") : "—";
      const isPureBalRow = p.id === "deepseek" || p.id === "moonshot" || p.id === "moonshot-intl" || p.id === "openrouter" || p.id === "siliconflow-intl";
      const pCleanPlan = provCleanPlanLabel(snap?.plan || acct?.plan || "", { isPureBalance: isPureBalRow });
      const pPlan = provMergeRegionAndPlanPill(tblRegionTxt, pCleanPlan);
      const pLbl = provAcctDisplayName(p, acct, snap);
      const showLbl = pLbl && pLbl !== "主账号" && pLbl.toLowerCase() !== pCleanPlan.toLowerCase();
      const pAcctCount = p.accounts.length > 1 ? (' (' + p.accounts.length + ')') : "";
      const extPlanAcctCell = (pPlan ? esc(pPlan) : "") +
        (showLbl ? ((pPlan ? ' · ' : '') + provMaskHtml(pLbl)) : (!pPlan ? provMaskHtml(pLbl || "—") : "")) +
        (pAcctCount ? '<span class="card-meta">' + esc(pAcctCount) + '</span>' : '');
      return '<tr class="prov-tbl-row' + (isExpanded ? ' is-expanded' : '') + '" draggable="true" data-prov-drag="' + esc(p.id) + '" data-prov-tbl-toggle="' + esc(p.id) + '">' +
        '<td class="prov-tbl-model"><div class="prov-tbl-model-cell"><span class="prov-drag-grip" title="拖拽调整顺序">⋮⋮</span>' + chevron + provBrandIconHtml(p.id, tblTitle, "sm") + '<strong class="prov-tbl-name">' + esc(tblTitle) + '</strong></div></td>' +
        '<td class="prov-tbl-muted">' + extPlanAcctCell + '</td>' +
        '<td class="prov-tbl-metric">' + metricHtml + '</td>' +
        '<td class="prov-tbl-muted prov-tbl-num is-center">' + esc(paceText) + '</td>' +
        '<td class="prov-tbl-muted prov-tbl-num is-center">' + (snap?.updatedAt ? esc(provFormatLocalHm(snap.updatedAt)) : "—") + '</td>' +
      '</tr>' + detailRow;
    }).join("");
    return '<div class="prov-table-wrap"><table class="prov-table">' +
      '<thead><tr><th>模型</th><th>档位 / 账号</th><th class="is-center">剩余 / 余额</th><th class="is-center">配速</th><th class="is-center">更新</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>';
  }

  let provScanStatus = null;

  const PROV_VENDOR_IDS = new Set([
    "anthropic", "openai", "gemini", "deepseek", "xai",
    "moonshot", "moonshot-intl", "kimi-code", "kimi-code-intl", "zhipu", "zhipu-coding", "zcode", "zai", "minimax", "minimax-intl", "minimax-plan", "minimax-plan-intl", "qwen", "bailian-plan", "bailian-intl",
  ]);

  function provCategoryOf(it) {
    return PROV_VENDOR_IDS.has(it.primaryPid || it.id) ? "vendor" : "relay";
  }

  const PROV_AUTH_CAP_MAP = {
    // Only API Key
    deepseek: { modes: ["api_key"], def: "api_key", modeLabel: "官方余额 API Key", apiKeyUrl: "https://platform.deepseek.com/api_keys", homeUrl: "https://platform.deepseek.com/", homeLabel: "platform.deepseek.com" },
    moonshot: { modes: ["api_key"], def: "api_key", modeLabel: "Moonshot 开放平台 API Key", apiKeyUrl: "https://platform.moonshot.cn/console/api-keys", homeUrl: "https://platform.moonshot.cn/", homeLabel: "platform.moonshot.cn" },
    openrouter: { modes: ["api_key"], def: "api_key", modeLabel: "OpenRouter API Key", apiKeyUrl: "https://openrouter.ai/keys", homeUrl: "https://openrouter.ai/", homeLabel: "openrouter.ai" },
    siliconflow: { modes: ["api_key"], def: "api_key", unavailable: true, modeLabel: "查不到（仅官网查看）", cliHint: "这家查不到额度，cooperation 不显示猜测数字。", apiKeyUrl: "https://cloud.siliconflow.cn/account/ak", homeUrl: "https://cloud.siliconflow.cn/bills", homeLabel: "cloud.siliconflow.cn" },
    // Both Subscription Account & API Key (API-first — key required to query quota)
    zhipu: { modes: ["api_key"], def: "api_key", modeLabel: "智谱 bigmodel API Key（国内按量）", cliHint: "粘贴 bigmodel.cn API Key 查询国内按量余额", apiKeyUrl: "https://bigmodel.cn/usercenter/apikeys", homeUrl: "https://bigmodel.cn/", homeLabel: "bigmodel.cn" },
    "zhipu-coding": { modes: ["api_key", "account"], def: "api_key", modeLabel: "GLM Coding Plan（bigmodel.cn 专属 Key）", cliHint: "粘贴 GLM Coding Plan 专属 Key 自动查询额度窗口", apiKeyUrl: "https://bigmodel.cn/usercenter/apikeys", homeUrl: "https://bigmodel.cn/", homeLabel: "bigmodel.cn" },
    zcode: { modes: ["account", "api_key"], def: "account", modeLabel: "ZCode 客户端（国内版 · 本机登录自动扫描）", cliHint: "自动扫描本机 ZCode 登录态（不解密、不弹窗）；如需后台自动拉取实时额度，可切到 API Key 粘贴专属 Key", apiKeyUrl: "https://bigmodel.cn/usercenter/apikeys", homeUrl: "https://bigmodel.cn/", homeLabel: "bigmodel.cn" },
    zai: { modes: ["api_key"], def: "api_key", modeLabel: "Z.ai API Key（国际按量 / Coding Plan）", cliHint: "粘贴 Z.ai API Key，自动查询国际区额度", apiKeyUrl: "https://z.ai/manage-apikey/apikey-list", homeUrl: "https://z.ai/", homeLabel: "z.ai" },
    "kimi-code-intl": { modes: ["account", "api_key"], def: "account", modeLabel: "Kimi Code 国际套餐（kimi.ai）", cliHint: "自动扫描本机 kimi login，或切到 API Key 登录粘贴 kimi.ai 套餐 Key", apiKeyUrl: "https://www.kimi.ai/code/console", homeUrl: "https://www.kimi.ai/code", homeLabel: "kimi.ai" },
    "minimax-plan": { modes: ["api_key"], def: "api_key", modeLabel: "MiniMax M Plan 订阅（国内）", cliHint: "订阅 Key 与按量 API Key 不通用，请粘贴 M Plan 专属 Key", apiKeyUrl: "https://platform.minimaxi.com/", homeUrl: "https://platform.minimaxi.com/", homeLabel: "platform.minimaxi.com" },
    "minimax-plan-intl": { modes: ["api_key"], def: "api_key", modeLabel: "MiniMax M Plan 订阅（国际）", cliHint: "订阅 Key 与按量 API Key 不通用，请粘贴国际站 M Plan 专属 Key", apiKeyUrl: "https://platform.minimax.io/", homeUrl: "https://platform.minimax.io/", homeLabel: "platform.minimax.io" },
    "bailian-plan": { modes: ["account"], def: "account", modeLabel: "阿里云百炼 订阅套餐（Coding / Token Plan）", cliHint: "经本机 bl CLI（npm i -g bailian-cli && bl auth login --oauth）自动识别已订阅套餐与额度；所有百炼 Key 只能调模型、查不了额度", apiKeyUrl: "https://bailian.console.aliyun.com/", keyHint: "所有百炼 Key 只验连通、查不了额度；请通过本机 bl CLI 登录读取", homeUrl: "https://bailian.console.aliyun.com/", homeLabel: "bailian.console.aliyun.com" },
    "bailian-token": { modes: ["api_key"], def: "api_key", modeLabel: "阿里云百炼 Token Plan（专属 Key · 仅验连通）", cliHint: "Key 仅用于校验连通、查不了额度；套餐额度请安装 bl CLI 并运行 bl auth login --oauth 自动读取", apiKeyUrl: "https://bailian.console.aliyun.com/", keyHint: "Key 只验连通、查不了额度；额度请经本机 bl CLI 登录读取", homeUrl: "https://bailian.console.aliyun.com/", homeLabel: "bailian.console.aliyun.com" },
    "bailian-api": { modes: ["api_key"], def: "api_key", modeLabel: "阿里云百炼 按量 API + 免费额度", cliHint: "免费额度靠本机 bl CLI 登录读取（无需填 Key）；API Key 仅编辑弹窗可选填、用于调用模型（只验连通、查不了额度）", keyHint: "可选 · 仅用于调用模型（只验连通、查不了额度）；查免费额度靠本机 bl CLI 登录读取，无需填 Key", apiKeyUrl: "https://bailian.console.aliyun.com/", homeUrl: "https://bailian.console.aliyun.com/", homeLabel: "bailian.console.aliyun.com" },
    "doubao-coding": { modes: ["api_key"], def: "api_key", modeLabel: "豆包方舟 Coding Plan", cliHint: "粘贴火山方舟 Coding Plan 专属 Key", apiKeyUrl: "https://console.volcengine.com/ark", homeUrl: "https://console.volcengine.com/ark", homeLabel: "volcengine.com" },
    "doubao-agent": { modes: ["api_key"], def: "api_key", modeLabel: "豆包方舟 Agent Plan", cliHint: "粘贴火山方舟 Agent Plan 专属 Key", apiKeyUrl: "https://console.volcengine.com/ark", homeUrl: "https://console.volcengine.com/ark", homeLabel: "volcengine.com" },
    "doubao-api": { modes: ["api_key"], def: "api_key", modeLabel: "豆包方舟 按量 API", cliHint: "粘贴火山方舟按量 API Key", apiKeyUrl: "https://console.volcengine.com/ark", homeUrl: "https://console.volcengine.com/ark", homeLabel: "volcengine.com" },
    "gemini-api": { modes: ["api_key"], def: "api_key", modeLabel: "Gemini API（Google AI Studio）", cliHint: "粘贴 Google AI Studio API Key（仅存本机钥匙串）", apiKeyUrl: "https://aistudio.google.com/apikey", homeUrl: "https://aistudio.google.com/", homeLabel: "aistudio.google.com" },
    "anthropic-api": { modes: ["api_key"], def: "api_key", modeLabel: "Anthropic API（按量）", cliHint: "粘贴 Anthropic 控制台 API Key（与 Claude 订阅账号独立）", apiKeyUrl: "https://console.anthropic.com/settings/keys", homeUrl: "https://console.anthropic.com/", homeLabel: "console.anthropic.com" },
    "openai-api": { modes: ["api_key"], def: "api_key", modeLabel: "OpenAI API（按量）", cliHint: "粘贴 OpenAI 平台 API Key（与 ChatGPT/Codex 订阅账号独立）", apiKeyUrl: "https://platform.openai.com/api-keys", homeUrl: "https://platform.openai.com/", homeLabel: "platform.openai.com" },
    minimax: { modes: ["api_key"], def: "api_key", modeLabel: "MiniMax API Key（余额 / Token Plan 窗口）", cliHint: "粘贴 MiniMax 开放平台 API Key，自动查询余额或套餐窗口", apiKeyUrl: "https://platform.minimaxi.com/", homeUrl: "https://platform.minimaxi.com/", homeLabel: "platform.minimaxi.com" },
    qwen: { modes: ["account"], def: "account", unavailable: true, modeLabel: "查不到（仅官网查看）", cliHint: "这家查不到额度，cooperation 不显示猜测数字。", apiKeyUrl: "https://bailian.console.aliyun.com/", homeUrl: "https://bailian.console.aliyun.com/", homeLabel: "bailian.console.aliyun.com" },
    xai: { modes: ["api_key"], def: "api_key", tokenLabel: "Team ID:Management Key", modeLabel: "xAI API（Management Key 团队余额）", cliHint: "填 teamId:managementKey 查询官方团队余额；普通 API Key 钱包余额官方未提供查询", apiKeyUrl: "https://console.x.ai/", homeUrl: "https://console.x.ai/", homeLabel: "console.x.ai" },
    supergrok: { modes: ["account"], def: "account", modeLabel: "SuperGrok 本机登录态（非官方通道）", cliHint: "读取本机 ~/.grok/auth.json 查询 SuperGrok 周池额度（非官方通道，可单独开关）", homeUrl: "https://grok.com/", homeLabel: "grok.com" },
    // Both Subscription Account & API Key (Subscription-first)
    "kimi-code": { modes: ["account", "api_key"], def: "account", modeLabel: "Kimi Code 订阅账号 / API Key", cliHint: "自动扫描本机 kimi login，或切到 API Key 登录粘贴套餐 Key", apiKeyUrl: "https://www.kimi.com/code/console", homeUrl: "https://www.kimi.com/code", homeLabel: "kimi.com" },
    opencode: { modes: ["account", "api_key"], def: "account", modeLabel: "OpenCode 订阅账号 / Go API Key", cliHint: "支持在终端执行 opencode auth login 自动读取 5h / 7天 / 本月窗口，也可切到 API Key 登录", apiKeyUrl: "https://opencode.ai/auth", homeUrl: "https://opencode.ai/", homeLabel: "opencode.ai" },
    "opencode-zen": { modes: ["account"], def: "account", modeLabel: "OpenCode Zen（非官方通道，默认关闭）", cliHint: "OpenCode Zen 没有官方查余额的通道。开启后 cooperation 会借用你本机 OpenCode 的登录查余额，可能随时失效；登录只在本机使用，不上传。", homeUrl: "https://opencode.ai/", homeLabel: "opencode.ai" },
    anthropic: { modes: ["account", "api_key"], def: "account", modeLabel: "Claude 订阅账号 / API Key", cliHint: "支持在终端执行 claude login 自动读取 Claude Pro/Max 订阅额度，也可切到 API Key 登录", apiKeyUrl: "https://console.anthropic.com/settings/keys", homeUrl: "https://console.anthropic.com/", homeLabel: "console.anthropic.com" },
    openai: { modes: ["account", "api_key"], def: "account", modeLabel: "ChatGPT 订阅账号 / OpenAI API Key", cliHint: "支持在终端执行 codex login 自动读取 ChatGPT Plus/Pro 额度，也可切到 API Key 登录", apiKeyUrl: "https://platform.openai.com/api-keys", homeUrl: "https://platform.openai.com/", homeLabel: "platform.openai.com" },
    // Muse split: personal desktop app (read-only AX sync from Muse.app Settings -> Usage) vs Muse Code (official CLI)
    muse: { modes: ["account"], def: "account", modeLabel: "Muse.app 设置页同步", cliHint: "纯 macOS 无障碍只读读取本机 Muse.app 设置里的周限额与重置时间（不猜测数字）", homeUrl: "https://ai.meta.com/muse/", homeLabel: "ai.meta.com" },
    "muse-code": { modes: ["account"], def: "account", modeLabel: "Muse Code 官方 CLI", cliHint: "本机安装并登录 Muse Code CLI 后自动读取额度", homeUrl: "https://dev.meta.ai/products/muse-code", homeLabel: "dev.meta.ai" },
    cursor: { modes: ["account", "api_key"], def: "account", tokenLabel: "Access Token", modeLabel: "Cursor 本机登录态 / Token", cliHint: "在 Cursor CLI 登录后自动读取，或切到 Token 登录粘贴 Access Token", apiKeyUrl: "https://www.cursor.com/settings", homeUrl: "https://www.cursor.com/settings", homeLabel: "cursor.com" },
    "github-copilot": { modes: ["account", "api_key"], def: "account", tokenLabel: "Access Token", modeLabel: "GitHub Copilot 本机登录态 / Token", cliHint: "本机已登录 Copilot 后自动读取月度高级请求额度，也可粘贴 Token", apiKeyUrl: "https://github.com/settings/copilot", homeUrl: "https://github.com/settings/copilot", homeLabel: "github.com" },
    "command-code": { modes: ["account"], def: "account", modeLabel: "Command Code 本机登录态", cliHint: "在终端登录 Command Code 后自动读取积分与窗口额度", homeUrl: "https://commandcode.ai/", homeLabel: "commandcode.ai" },
    windsurf: { modes: ["account"], def: "account", modeLabel: "Windsurf 本机缓存", cliHint: "只读本机 Windsurf 缓存展示日/周窗口额度", homeUrl: "https://windsurf.com/subscription/usage", homeLabel: "windsurf.com" },
    kiro: { modes: ["account"], def: "account", modeLabel: "Kiro 官方 CLI", cliHint: "在终端运行 kiro-cli login 后自动读取积分月池", homeUrl: "https://kiro.dev/", homeLabel: "kiro.dev" },
    qoder: { modes: ["account", "api_key"], def: "account", tokenLabel: "PAT", modeLabel: "Qoder 官方 CLI / PAT", cliHint: "本机登录 Qoder 或粘贴 PAT 自动读取积分月池与分包", homeUrl: "https://qoder.com/", homeLabel: "qoder.com" },
    amp: { modes: ["account"], def: "account", modeLabel: "Amp 官方 CLI", cliHint: "本机安装并登录 Amp CLI 后自动读取 Credits", homeUrl: "https://ampcode.com/", homeLabel: "ampcode.com" },
    "factory-droid": { modes: ["api_key"], def: "api_key", modeLabel: "Factory Droid API Key", cliHint: "粘贴 Factory Droid API Key 自动读取官方滚动窗口额度", apiKeyUrl: "https://app.factory.ai/settings/api-keys", homeUrl: "https://factory.ai/", homeLabel: "factory.ai" },
    "ollama-cloud": { modes: ["api_key"], def: "api_key", modeLabel: "Ollama Cloud API Key", cliHint: "粘贴 Ollama Cloud API Key 自动读取官方余额与用量（本地 Ollama 无额度不建卡）", apiKeyUrl: "https://ollama.com/settings/keys", homeUrl: "https://ollama.com/", homeLabel: "ollama.com" },
    workbuddy: { modes: ["account", "api_key"], def: "account", tokenLabel: "Access Token", modeLabel: "WorkBuddy（本机微信登录自动扫描 / 标准版 Access Token）", cliHint: "自动扫描本机 WorkBuddy 微信登录态；接入后可一键同步积分面板（个人/免费版无需升级；标准版以上也可切到 Access Token 登录）。", apiKeyUrl: "https://www.codebuddy.cn/", homeUrl: "https://www.codebuddy.cn/", homeLabel: "codebuddy.cn" },
    "workbuddy-intl": { modes: ["account", "api_key"], def: "account", tokenLabel: "Access Token", modeLabel: "WorkBuddy 国际版（本机登录自动扫描 / 标准版 Access Token）", cliHint: "自动扫描本机 WorkBuddy 登录态；标准版以上也可切到 Access Token 登录。", apiKeyUrl: "https://www.workbuddy.ai/", homeUrl: "https://www.workbuddy.ai/", homeLabel: "workbuddy.ai" },
    "moonshot-intl": { modes: ["api_key"], def: "api_key", modeLabel: "Moonshot 国际站 API Key", apiKeyUrl: "https://platform.moonshot.ai/console/api-keys", homeUrl: "https://platform.moonshot.ai/", homeLabel: "platform.moonshot.ai" },
    "minimax-intl": { modes: ["api_key"], def: "api_key", modeLabel: "MiniMax 国际站 API Key", apiKeyUrl: "https://platform.minimax.io/", homeUrl: "https://platform.minimax.io/", homeLabel: "platform.minimax.io" },
    "siliconflow-intl": { modes: ["api_key"], def: "api_key", modeLabel: "SiliconFlow 国际站 API Key", apiKeyUrl: "https://cloud.siliconflow.com/account/ak", homeUrl: "https://cloud.siliconflow.com/", homeLabel: "cloud.siliconflow.com" },
    "bailian-intl": { modes: ["account"], def: "account", modeLabel: "Alibaba Cloud 百炼国际站（bl CLI）", cliHint: "安装 bailian-cli 并运行 bl auth login --oauth 登录国际站自动读取额度（Key 只验连通、查不了额度）。", keyHint: "Key 只验连通、查不了额度；额度请经本机 bl CLI 登录读取", apiKeyUrl: "https://modelstudio.console.alibabacloud.com/", homeUrl: "https://modelstudio.console.alibabacloud.com/", homeLabel: "alibabacloud.com" },
    "trae-intl": { modes: ["account"], def: "account", unavailable: true, modeLabel: "查不到（仅官网查看）", cliHint: "这家查不到额度，cooperation 不显示猜测数字。", homeUrl: "https://www.trae.ai/account-setting#usage", homeLabel: "trae.ai" },
    trae: { modes: ["account"], def: "account", modeLabel: "Trae 国内版本机登录态（非官方通道）", cliHint: "自动读取本机 Trae 国内版登录态；添加后请在账号编辑弹窗开启非官方通道查积分（令牌仅内存使用、不刷新、不落盘）。", homeUrl: "https://www.trae.cn/", homeLabel: "trae.cn" },
  };

  function provAccountGuideFor(pid) {
    const id = String(pid || "").trim().toLowerCase();
    const guides = {
      openai: { cliCmd: "codex login", appId: "openai", appLabel: "ChatGPT / Codex", tip: "在终端执行 codex login 登录后，点击上方「刷新检测」自动同步 ChatGPT/Codex 账号。" },
      anthropic: { cliCmd: "claude login", appId: "claude", appLabel: "Claude", tip: "在终端执行 claude login 登录后，点击上方「刷新检测」自动同步 Claude 账号。" },
      gemini: { cliCmd: "gemini", appId: "gemini", appLabel: "Antigravity / Gemini", tip: "打开 Antigravity 或在终端完成 Gemini CLI 登录后，点击上方「刷新检测」。" },
      zcode: { appId: "zcode", appLabel: "ZCode", tip: "打开 ZCode 客户端完成微信/账号登录后，点击上方「刷新检测」即可自动发现本机账号；如需静默拉取实时额度，可切到 API Key 粘贴专属 Key。" },
      "zhipu-coding": { appId: "zcode", appLabel: "ZCode", tip: "打开 ZCode 客户端完成微信/账号登录后，点击上方「刷新检测」即可自动发现本机账号；也可切到 API Key 登录粘贴专属 Key。" },
      workbuddy: { appId: "workbuddy", appLabel: "WorkBuddy", tip: "打开 WorkBuddy 客户端完成微信/账号登录后，点击上方「刷新检测」即可自动发现；接入后可在卡片一键同步积分面板。" },
      "workbuddy-intl": { appId: "workbuddy", appLabel: "WorkBuddy", tip: "打开 WorkBuddy 客户端完成登录后，点击上方「刷新检测」即可自动发现国际版账号。" },
      "kimi-code": { cliCmd: "kimi login", tip: "在终端运行 kimi login 完成后点击「刷新检测」，或切到 API Key 登录粘贴套餐 Key。" },
      "kimi-code-intl": { cliCmd: "kimi login", tip: "在终端登录 Kimi Code 国际站后点击「刷新检测」，或切到 API Key 登录粘贴 kimi.ai 套餐 Key。" },
      "bailian-plan": { cliCmd: "bl auth login --oauth", tip: "在终端执行 npm i -g bailian-cli 安装，再运行 bl auth login --oauth 登录，完成后点击「刷新检测」自动识别 Coding Plan / Token Plan。" },
      "bailian-intl": { cliCmd: "bl auth login --oauth", tip: "在终端安装 bailian-cli 并运行 bl auth login --oauth 完成百炼国际站登录后点击「刷新检测」。" },
      "bailian-api": { cliCmd: "bl auth login --oauth", tip: "在终端执行 npm i -g bailian-cli 安装，再运行 bl auth login --oauth（或 --console）登录，开启非官方通道后即可在按量 API 卡片查看免费额度。" },
      opencode: { cliCmd: "opencode auth login", tip: "在终端运行 opencode auth login 完成后点击「刷新检测」，即可自动读取 5h / 7天 / 本月窗口。" },
      "opencode-zen": { cliCmd: "opencode auth login", tip: "先在终端登录 OpenCode（opencode auth login）后点击「刷新检测」。" },
      muse: { appId: "muse", appLabel: "Muse", tip: "打开 Muse.app 完成登录后点击「刷新检测」；接入后可在卡片通过「打开 Muse 设置同步」读取周限额。" },
      "muse-code": { cliCmd: "muse login", tip: "在终端安装并登录 Muse Code CLI 后点击「刷新检测」。" },
      cursor: { appId: "cursor", appLabel: "Cursor", tip: "打开 Cursor 登录账号后点击「刷新检测」，也可切到 Access Token 登录。" },
      windsurf: { appId: "windsurf", appLabel: "Windsurf", tip: "打开 Windsurf 登录账号后点击「刷新检测」（只读本机缓存，无网络请求）。" },
      "github-copilot": { cliCmd: "gh auth login", tip: "在 IDE 登录 GitHub Copilot 或在终端运行 gh auth login 后点击「刷新检测」。" },
      "command-code": { cliCmd: "command-code login", tip: "在终端完成 Command Code 登录后点击「刷新检测」。" },
      kiro: { cliCmd: "kiro-cli login", appId: "kiro", appLabel: "Kiro", tip: "在终端运行 kiro-cli login 或打开 Kiro 客户端登录后点击「刷新检测」。" },
      qoder: { cliCmd: "qoder login", appId: "qoder", appLabel: "Qoder", tip: "打开 Qoder 登录或在终端登录后点击「刷新检测」，也可切到 PAT 登录。" },
      amp: { cliCmd: "amp login", tip: "在终端安装并运行 amp login 后点击「刷新检测」。" },
      supergrok: { cliCmd: "grok login", tip: "完成本机 Grok 登录（写入 ~/.grok/auth.json）后点击「刷新检测」。" },
      trae: { appId: "trae", appLabel: "Trae", tip: "打开 Trae 国内版完成登录后点击「刷新检测」；添加后在账号编辑弹窗开启非官方通道即可查积分。" },
    };
    return guides[id] || { tip: "请先在本机对应客户端或 CLI 完成登录，再点击上方「刷新检测」自动同步账号。" };
  }

  function provModalMatchDiscovery(sel) {
    const pid = String(sel?.id || "").trim().toLowerCase();
    if (!pid) return { candidates: [], existing: [] };
    const matchesStrict = (c) => String(c?.providerId || "").toLowerCase() === pid;
    const matchesAlias = (c) => {
      const cpid = String(c?.providerId || "").toLowerCase();
      if (cpid === pid) return true;
      if (pid === "zcode" || pid === "zhipu-coding") return cpid === "zcode" || cpid === "zhipu-coding" || (cpid === "zhipu" && String(c?.sourceTool || "") === "ZCode");
      if (pid === "workbuddy" || pid === "workbuddy-intl") return c?.brand === "workbuddy" || cpid === "workbuddy" || cpid === "workbuddy-intl";
      if (pid === "bailian-plan" || pid === "bailian-intl") return c?.brand === "bailian" || cpid === "bailian-plan" || cpid === "bailian-intl";
      if (pid === "kimi-code" || pid === "kimi-code-intl") return cpid === "kimi-code" || cpid === "kimi-code-intl";
      if (pid === "opencode-zen") return cpid === "opencode-zen" || cpid === "opencode";
      return false;
    };
    const allNew = Array.isArray(provDiscovery?.candidates) ? provDiscovery.candidates : [];
    const allExisting = Array.isArray(provDiscovery?.existingMatched) ? provDiscovery.existingMatched : [];
    const exactNew = allNew.filter(matchesStrict);
    const exactEx = allExisting.filter(matchesStrict);
    if (exactNew.length || exactEx.length) {
      return { candidates: exactNew, existing: exactEx };
    }
    return {
      candidates: allNew.filter(matchesAlias),
      existing: allExisting.filter(matchesAlias),
    };
  }

  async function provModalRefreshScan(sel, { silent = false } = {}) {
    if (!sel || provAddModalScanning) return;
    provAddModalScanning = true;
    provAddModalScanError = "";
    provRender();
    try {
      const res = await api("/api/cooperation/providers/discover-accounts");
      if (res && typeof res === "object") {
        provDiscovery = res;
        if (res.settings) provDiscoverySettings = res.settings;
      }
      const matched = provModalMatchDiscovery(sel);
      provAddModalSelectedCands = new Set(
        matched.candidates
          .filter((c) => c.status !== "discontinued")
          .map((c) => c.candidateId),
      );
      if (!silent) {
        const total = matched.candidates.length + matched.existing.length;
        if (total > 0) {
          toast("✓ 已扫描到 " + total + " 个本机登录账号");
        } else {
          toast("暂未检测到 " + (sel.name || sel.id) + " 本机登录，请先去登录后刷新");
        }
      }
    } catch (err) {
      provAddModalScanError = String(err?.message || err || "扫描失败");
      if (!silent) toast("扫描失败：" + provAddModalScanError);
    } finally {
      provAddModalScanning = false;
      provRender();
    }
  }

  function provAuthCapFor(preset) {
    const id = String(preset?.id || "");
    const baseUrl = String(preset?.baseUrl || "").toLowerCase();
    const raw = PROV_AUTH_CAP_MAP[id];
    if (raw) {
      let apiKeyUrl = raw.apiKeyUrl || "";
      let homeUrl = raw.homeUrl || "";
      let homeLabel = raw.homeLabel || "";
      // Strictly align button URL region with the provider's configured baseUrl
      if (id === "moonshot" && baseUrl.includes("moonshot.ai")) {
        apiKeyUrl = "https://platform.moonshot.ai/console/api-keys";
        homeUrl = "https://platform.moonshot.ai/";
        homeLabel = "platform.moonshot.ai";
      } else if (id === "zhipu" && baseUrl.includes("z.ai")) {
        apiKeyUrl = "https://z.ai/manage-apikey/apikey-list";
        homeUrl = "https://z.ai/";
        homeLabel = "z.ai";
      } else if (id === "siliconflow" && baseUrl.includes("siliconflow.com")) {
        apiKeyUrl = "https://cloud.siliconflow.com/account/ak";
        homeUrl = "https://cloud.siliconflow.com/";
        homeLabel = "cloud.siliconflow.com";
      } else if (id === "minimax" && baseUrl.includes("minimax.io")) {
        apiKeyUrl = "https://platform.minimax.io/";
        homeUrl = "https://platform.minimax.io/";
        homeLabel = "platform.minimax.io";
      }
      return { ...raw, apiKeyUrl, homeUrl, homeLabel };
    }
    const isApi = preset?.adapter === "balance_api";
    return {
      modes: isApi ? ["api_key", "account"] : ["account", "api_key"],
      def: isApi ? "api_key" : "account",
      modeLabel: isApi ? "官方余额 API Key" : "订阅账号 / API Key",
      cliHint: "填写该工具的订阅账号标识；不会索要或保存你的账号密码。",
    };
  }

  function provRenderAddModalHtml(extProviders, extraPresets) {
    if (!provAddModalOpen) return "";
    const allPresets = [];
    const seen = new Set();
    const seenBrands = new Set();
    const B3_NO_QUOTA_IDS = new Set(["cline", "aider", "goose", "klaus", "cherry-studio", "lm-studio", "ollama", "ollama-app", "hunyuan", "zed", "cherry-cloud", "lmstudio-cloud"]);
    for (const x of [...extProviders, ...extraPresets]) {
      if (!x || !x.id || x.id === "gemini" || B3_NO_QUOTA_IDS.has(x.id) || seen.has(x.id)) continue;
      const bDef = provFindBrandDef(x.brand || x.id);
      if (bDef) {
        if (seenBrands.has(bDef.brand)) continue;
        seenBrands.add(bDef.brand);
        seen.add(x.id);
        const capInfo = PROV_AUTH_CAP_MAP[bDef.cn.providerId] || {};
        const bothUnavail = false;
        allPresets.push({
          id: bDef.cn.providerId,
          brand: bDef.brand,
          name: bDef.name,
          adapter: bothUnavail ? "unavailable" : (x.adapter === "unavailable" && bDef.brand === "siliconflow" ? "balance_api" : (x.adapter || "balance_api")),
          baseUrl: bDef.cn.baseUrl || "",
          unavailable: bothUnavail,
          homeUrl: bDef.cn.homeUrl || capInfo.homeUrl || "",
          modeLabel: bothUnavail
            ? "查不到（官网查看）"
            : "双区合并卡 · 自动判定国内/国际版",
        });
        continue;
      }
      seen.add(x.id);
      const capInfo = PROV_AUTH_CAP_MAP[x.id] || {};
      allPresets.push({
        id: x.id,
        name: x.name || x.id,
        adapter: x.adapter || "local_auto",
        baseUrl: x.baseUrl || "",
        unavailable: Boolean(capInfo.unavailable || x.adapter === "unavailable"),
        homeUrl: capInfo.homeUrl || "",
        modeLabel: capInfo.unavailable || x.adapter === "unavailable"
          ? "查不到（官网查看）"
          : (x.adapter === "balance_api"
              ? "官方余额 API"
              : (x.adapter === "opencode_go" ? "套餐窗口 + Key" : "自动额度通道")),
      });
    }
    const q = String(provAddModalQuery || "").trim().toLowerCase();
    const filtered = q
      ? allPresets.filter((p) => p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q))
      : allPresets;
    const vendors = filtered.filter((p) => provCategoryOf(p) === "vendor");
    const relays = filtered.filter((p) => provCategoryOf(p) === "relay");

    const renderTile = (p) =>
      p.unavailable
        ? '<div class="prov-add-tile is-unavailable-notice" data-prov-unavailable="' + esc(p.id) + '">' +
            provBrandIconHtml(p.id, p.name, "sm") +
            '<span class="prov-add-tile-body">' +
              '<strong>' + esc(p.name) + '</strong>' +
              '<span>这家查不到额度，cooperation 不显示猜测数字。</span>' +
            '</span>' +
            (p.homeUrl ? '<button type="button" class="btn xs ghost" data-prov-open-url="' + esc(p.homeUrl) + '">去官网查看 ↗</button>' : '') +
          '</div>'
        : '<button type="button" class="prov-add-tile" data-prov-modal-pick="' + esc(p.id) + '">' +
            provBrandIconHtml(p.id, p.name, "sm") +
            '<span class="prov-add-tile-body">' +
              '<strong>' + esc(p.name) + '</strong>' +
              '<span>' + esc(p.modeLabel) + '</span>' +
            '</span>' +
            '<span class="prov-add-tile-arrow" aria-hidden="true">›</span>' +
          '</button>';

    let bodyHtml = "";
    let footHtml = "";
    {
      const unconfImp = Array.isArray(provImportableItems) ? provImportableItems.filter((it) => !it.alreadyHasKey) : [];
      bodyHtml =
        (unconfImp.length
          ? '<div class="prov-add-imp-banner">' +
              '<span>检测到本机配置文件中有 ' + unconfImp.length + ' 项未导入 Key</span>' +
              '<button type="button" class="btn xs" id="provModalGoImport">去导入 →</button>' +
            '</div>'
          : '') +
        '<input id="provAddModalSearch" class="prov-add-search" type="search" autocapitalize="off" autocorrect="off" autocomplete="off" spellcheck="false" value="' + esc(provAddModalQuery) + '" placeholder="搜索厂商，如 DeepSeek、Kimi、GLM、OpenRouter…" />' +
        '<div class="prov-add-scroll">' +
          (vendors.length
            ? '<div class="prov-add-group"><div class="prov-add-group-title">供应商 · 模型厂商</div><div class="prov-add-grid">' + vendors.map(renderTile).join("") + '</div></div>'
            : '') +
          (relays.length
            ? '<div class="prov-add-group"><div class="prov-add-group-title">中转 · 一个密钥，多家模型</div><div class="prov-add-grid">' + relays.map(renderTile).join("") + '</div></div>'
            : '') +
          (!vendors.length && !relays.length
            ? '<div class="prov-drawer-sec-note" style="padding:16px 0;text-align:center;">未找到匹配的供应商</div>'
            : '') +
        '</div>';
      footHtml =
        '<span class="card-meta" style="font-size:11.5px;">点击厂商自动检测本机登录态与已有 Key</span>' +
        '<button type="button" class="btn xs ghost" id="provAddModalCancel">取消</button>';
    }

    return '<div class="prov-add-mask" id="provAddModalMask">' +
      '<div class="prov-add-dialog" role="dialog" aria-modal="true" aria-label="添加供应商">' +
        '<div class="prov-add-head">' +
          '<h3>添加供应商</h3>' +
          '<button type="button" class="btn xs ghost" id="provAddModalClose" aria-label="关闭">✕</button>' +
        '</div>' +
        '<div class="prov-add-body">' + bodyHtml + '</div>' +
        '<div class="prov-add-foot">' + footHtml + '</div>' +
      '</div>' +
    '</div>';
  }

  // Per-provider verified quota pool alert schema (aligned with 2026-12-28 39-provider pool audit).
  // Ensures each card's Edit modal shows ONLY the real pool structure for that provider
  // (e.g. Muse = weekly only; Kimi Code = 5h + month; Windsurf = daily + weekly; DeepSeek = balance; Bailian API = postpay none).
  function provAlertSchemaFor(pid, p, snap) {
    const id = String(pid || "").trim().toLowerCase();
    const snapCur = String(snap?.balance?.currency || "").toUpperCase();
    const defCur = snapCur || (["deepseek", "moonshot", "zhipu", "minimax", "siliconflow"].includes(id) ? "CNY" : "USD");
    const hasSnapFreeTier = Boolean((snap?.freeTier && Number(snap.freeTier.totalModels) > 0) || (snap?.unifiedRecord?.freeTier && Number(snap.unifiedRecord.freeTier.totalModels) > 0));
    const hasSnapCreditsTotal = Boolean(snap?.credits && Number.isFinite(Number(snap.credits.remaining)) && Number(snap.credits.total) > 0);

    // 1. Bailian API: free tier has per-model token pools (measurable via bl CLI) -> dual_pool (% or tokens)
    if (id === "bailian-api") {
      return {
        kind: "dual_pool",
        unit: "tokens",
        defaultUnit: "pct",
        defaultAbs: 100000,
        absStep: 10000,
        absMin: 1000,
        absMax: 1000000000,
        singleLabel: "单模型免费额度余量 ≤",
        note: "按模型池逐一判断，任一模型先跌破即告警；有到期时间的模型临期自动提醒。按量后付费账单请在阿里云控制台查看。",
      };
    }
    // 1b. Truly unmeasurable providers (no balance / no token / no credit numbers)
    if (id === "qwen" || id === "trae-intl" || (p?.adapter === "unavailable" && !hasSnapFreeTier && !hasSnapCreditsTotal)) {
      return { kind: "none", note: "暂无可查询的额度数字，请前往官网控制台查看" };
    }
    // 2. Credits pack with fast expiry (ModelScope 魔粒)
    if (id === "modelscope") {
      if (hasSnapCreditsTotal) {
        return { kind: "dual_pool", unit: "魔粒", defaultUnit: "abs", defaultAbs: 100, absStep: 10, absMin: 1, absMax: 1000000, singleLabel: "魔粒余量 ≤", note: "短期魔粒 24h 过期，长期魔粒 90 天过期" };
      }
      return { kind: "credits_balance", unit: "魔粒", note: "短期魔粒 24h 过期，长期魔粒 90 天过期" };
    }
    // 3. Permanent API balances (6: DeepSeek, Kimi API, 智谱/Z.ai, xAI, SiliconFlow, 302.AI)
    if (["deepseek", "moonshot", "moonshot-intl", "zhipu", "zai", "xai", "siliconflow", "siliconflow-intl", "302ai"].includes(id)) {
      return { kind: "balance", currency: defCur, note: "" };
    }
    // 4. Expiring 1-year prepaid balances (6: OpenAI/Anthropic/Gemini API, OpenRouter, Vercel, AiHubMix)
    if (["openai-api", "anthropic-api", "gemini-api", "openrouter", "vercel-ai-gateway", "aihubmix"].includes(id)) {
      return { kind: "balance", currency: defCur, note: "预付余额通常 1 年过期，建议留意到期时间" };
    }
    // 5. Prepaid balance, expiry unverified (2: MiniMax API, OpenCode Zen)
    if (["minimax", "minimax-intl", "opencode-zen"].includes(id)) {
      return { kind: "balance", currency: defCur, note: "" };
    }
    // 6. Weekly-only pool (3: Muse 个人版, Cursor, SuperGrok)
    if (["muse", "cursor", "supergrok"].includes(id)) {
      return {
        kind: "windows",
        modes: [{ key: "weekly", label: "周池" }],
        defaultMode: "weekly",
        singleLabel: "周池余量 ≤",
        note: id === "muse" ? "Muse 个人版仅 7 天周池（无 5h 池）" : "",
      };
    }
    // 7. Daily + Weekly dual pool (1: Windsurf)
    if (id === "windsurf") {
      return {
        kind: "windows",
        modes: [
          { key: "daily", label: "日" },
          { key: "weekly", label: "周" },
          { key: "both", label: "双池" },
        ],
        defaultMode: "both",
        note: "日池 + 周池并行（无 5h / 月度池）",
      };
    }
    // 8. 5h + Monthly dual pool (1: Kimi Code — weekly cap removed 2026-12-23)
    if (id === "kimi-code" || id === "kimi-code-intl") {
      return {
        kind: "windows",
        modes: [
          { key: "5h", label: "5h" },
          { key: "monthly", label: "月" },
          { key: "both", label: "双池" },
        ],
        defaultMode: "both",
        note: "滚动 5h + 月度总池（周限额已取消）",
      };
    }
    // 9. Triple window: 5h + Weekly + Monthly (5: Factory Droid, 百炼 Coding, 豆包 Coding/Agent, OpenCode Go, Command Code)
    if (["factory-droid", "bailian-plan", "bailian-intl", "doubao-coding", "doubao-agent", "opencode", "opencode-go", "command-code"].includes(id)) {
      return {
        kind: "windows",
        modes: [
          { key: "5h", label: "5h" },
          { key: "weekly", label: "周" },
          { key: "monthly", label: "月" },
          { key: "all", label: "全部" },
        ],
        defaultMode: "all",
        note: "三窗并行（5h / 周 / 月），任一耗尽即限流",
      };
    }
    // 10. Credits / Token pools with measurable total (Trae, WorkBuddy, Kiro, Qoder, Amp, 百炼 Token Plan) -> dual_pool (% or abs)
    if (["trae", "workbuddy", "workbuddy-intl", "kiro", "qoder", "amp", "bailian-token"].includes(id)) {
      const isWb = id === "workbuddy" || id === "workbuddy-intl";
      const isTrae = id === "trae";
      const unitLbl = String(snap?.credits?.unit || (id === "bailian-token" ? "tokens" : "积分")).trim() || "积分";
      return {
        kind: "dual_pool",
        unit: unitLbl,
        defaultUnit: "pct",
        defaultAbs: id === "bailian-token" ? 100000 : (isTrae ? 50 : 100),
        absStep: id === "bailian-token" ? 10000 : 10,
        absMin: 1,
        absMax: id === "bailian-token" ? 1000000000 : 1000000,
        singleLabel: isWb ? "套餐积分余量 ≤" : (unitLbl + "余量 ≤"),
        note: isWb
          ? "支持按剩余比例（%）或剩余积分绝对值告警；奖励积分包到期前 7 天自动提醒。"
          : "支持按剩余比例（%）或剩余数量绝对值告警，二选一生效。",
      };
    }
    // 10b. Monthly percentage-only pool (GitHub Copilot)
    if (id === "github-copilot") {
      return {
        kind: "windows",
        modes: [{ key: "monthly", label: "月度池" }],
        defaultMode: "monthly",
        singleLabel: "月度池余量 ≤",
        note: "",
      };
    }
    // 11. 5h + Weekly dual pool (6: Claude, ChatGPT/Codex, Gemini, MiniMax M Plan, GLM Coding Plan / ZCode, Muse Code)
    if (["anthropic", "claude", "openai", "codex", "gemini", "minimax-plan", "minimax-plan-intl", "zhipu-coding", "zcode", "muse-code"].includes(id)) {
      return {
        kind: "windows",
        modes: [
          { key: "5h", label: "5h" },
          { key: "weekly", label: "周" },
          { key: "both", label: "双池" },
        ],
        defaultMode: "both",
        note: "",
      };
    }
    // Fallback for custom relays / unknown balance_api or measurable credit/free-tier providers
    if (hasSnapFreeTier) {
      return { kind: "dual_pool", unit: "tokens", defaultUnit: "pct", defaultAbs: 100000, absStep: 10000, absMin: 1000, absMax: 1000000000, singleLabel: "免费额度余量 ≤", note: "" };
    }
    if (hasSnapCreditsTotal) {
      const u = String(snap?.credits?.unit || "积分").trim() || "积分";
      return { kind: "dual_pool", unit: u, defaultUnit: "pct", defaultAbs: 100, absStep: 10, absMin: 1, absMax: 1000000, singleLabel: u + "余量 ≤", note: "" };
    }
    if (p?.adapter === "balance_api" || (snap?.balance && snap.balance.amount !== null && snap.balance.amount !== undefined)) {
      return { kind: "balance", currency: defCur, note: "" };
    }
    return {
      kind: "windows",
      modes: [
        { key: "5h", label: "5h" },
        { key: "weekly", label: "周" },
        { key: "both", label: "双池" },
      ],
      defaultMode: "both",
      note: "",
    };
  }

  function provRenderAlertSectionHtml(p, acct, snap) {
    const pid = p.id;
    const curAcctDisplay = provAcctDisplayName(p, acct);
    const alertApi = window.__gcQuotaAlertApi;
    const poolKey = "prov:" + pid + ":" + acct.id;
    if (provEditAlertDraftPoolKey !== poolKey) {
      provEditAlertDraftPoolKey = poolKey;
      provEditAlertDraftPct = {};
    }
    const alertSchema = provAlertSchemaFor(pid, p, snap);
    const acctAlertOn = alertApi ? alertApi.isPoolEnabled(poolKey) : true;
    const storedWinMode = alertApi ? alertApi.getPoolWindowMode(poolKey) : alertSchema.defaultMode;
    const validModeKeys = Array.isArray(alertSchema.modes) ? alertSchema.modes.map((m) => m.key) : [];
    const curWinMode = validModeKeys.includes(storedWinMode) ? storedWinMode : (alertSchema.defaultMode || "both");
    const getEditModePct = (mode) => {
      const mk = poolKey + ":" + mode;
      if (Object.prototype.hasOwnProperty.call(provEditAlertDraftPct, mk) && Number.isFinite(Number(provEditAlertDraftPct[mk]))) {
        return Number(provEditAlertDraftPct[mk]);
      }
      return alertApi ? alertApi.getPoolThresholdPct(poolKey, "", mode) : 20;
    };
    const curPct = getEditModePct(curWinMode);
    const curBal = alertApi ? alertApi.getBalanceThreshold(poolKey) : 10;
    const balCur = String(alertSchema.currency || snap?.balance?.currency || "USD").toUpperCase();
    const balSym = balCur === "CNY" ? "¥" : (balCur === "USD" ? "$" : "");
    let alertInnerHtml = "";
    if (alertSchema.kind === "none") {
      alertInnerHtml = '<div class="card-meta" style="font-size:11.5px;">' + esc(alertSchema.note) + '</div>';
    } else if (alertSchema.kind === "dual_pool") {
      const unitLbl = String(alertSchema.unit || "积分");
      const curUnit = alertApi
        ? alertApi.getPoolThresholdUnit(poolKey, "", alertSchema.defaultUnit || "pct")
        : (alertSchema.defaultUnit || "pct");
      const curAbs = alertApi
        ? alertApi.getPoolAbsThreshold(poolKey, "", alertSchema.defaultAbs || 100)
        : (alertSchema.defaultAbs || 100);
      const dualPct = alertApi ? alertApi.getPoolThresholdPct(poolKey, "", "pool") : 20;
      const unitSegHtml =
        '<div class="style-seg quota-alert-win-seg" role="group" aria-label="告警计量单位">' +
          '<button type="button" class="style-seg-btn' + (curUnit === "pct" ? ' active' : '') + '" data-prov-edit-alert-unit="pct">按比例 %</button>' +
          '<button type="button" class="style-seg-btn' + (curUnit === "abs" ? ' active' : '') + '" data-prov-edit-alert-unit="abs">按数量 ' + esc(unitLbl) + '</button>' +
        '</div>';
      const inputCtrlHtml = curUnit === "abs"
        ? '<span class="quota-alert-pct-box">' +
            '<input id="provEditAlertAbsInput" class="quota-alert-pct-input" style="width:92px;" type="number" min="' + esc(alertSchema.absMin || 1) + '" max="' + esc(alertSchema.absMax || 1000000000) + '" step="' + esc(alertSchema.absStep || 10) + '" value="' + esc(curAbs) + '" aria-label="剩余数量告警阈值" /> ' +
            esc(unitLbl) +
          '</span>' +
          '<button type="button" class="btn xs primary" id="provEditAlertAbsSaveBtn">保存</button>'
        : '<span class="quota-alert-pct-box">' +
            '<input id="provEditAlertPctInput" class="quota-alert-pct-input" type="number" min="1" max="80" step="1" value="' + esc(dualPct) + '" data-prov-edit-cur-win="pool" aria-label="余量告警阈值百分比" />%' +
          '</span>' +
          '<button type="button" class="btn xs primary" id="provEditAlertPctSaveBtn">保存</button>';
      alertInnerHtml =
        '<div class="prov-edit-inline-act" style="opacity:' + (acctAlertOn ? '1' : '0.55') + ';flex-wrap:wrap;gap:8px;">' +
          unitSegHtml +
          '<div style="display:inline-flex;align-items:center;gap:6px;">' +
            '<span class="card-meta">' + esc(alertSchema.singleLabel || "余量 ≤") + '</span>' +
            inputCtrlHtml +
          '</div>' +
        '</div>' +
        (alertSchema.note ? '<div class="card-meta" style="font-size:11px;margin-top:4px;opacity:0.85;">' + esc(alertSchema.note) + '</div>' : '');
    } else if (alertSchema.kind === "balance" || alertSchema.kind === "credits_balance") {
      const isCreditsBal = alertSchema.kind === "credits_balance";
      const unitLabel = isCreditsBal ? String(alertSchema.unit || "积分") : (balSym ? "" : balCur);
      const prefixSym = isCreditsBal ? "" : balSym;
      alertInnerHtml =
        '<div class="prov-edit-inline-act" style="opacity:' + (acctAlertOn ? '1' : '0.55') + ';">' +
          '<span class="card-meta">' + (isCreditsBal ? (esc(unitLabel) + '低于阈值时告警') : '余额低于阈值时告警') + '</span>' +
          '<div style="display:inline-flex;align-items:center;gap:6px;">' +
            '<span class="quota-alert-pct-box">' + esc(prefixSym) +
              '<input id="provEditAlertBalInput" class="quota-alert-pct-input" type="number" min="' + (isCreditsBal ? '1' : '0.1') + '" max="100000" step="' + (isCreditsBal ? '10' : '0.5') + '" value="' + esc(curBal) + '" aria-label="余额告警阈值" />' +
              (unitLabel ? (' ' + esc(unitLabel)) : '') +
            '</span>' +
            '<button type="button" class="btn xs primary" id="provEditAlertBalSaveBtn">保存</button>' +
          '</div>' +
        '</div>' +
        (alertSchema.note ? '<div class="card-meta" style="font-size:11px;margin-top:4px;opacity:0.85;">' + esc(alertSchema.note) + '</div>' : '');
    } else {
      const modesList = alertSchema.modes || [];
      const isSingleMode = modesList.length <= 1;
      const segHtml = !isSingleMode
        ? '<div class="style-seg quota-alert-win-seg" role="group" aria-label="监控窗口">' +
            modesList.map((m) =>
              '<button type="button" class="style-seg-btn' + (curWinMode === m.key ? ' active' : '') + '" data-prov-edit-alert-win="' + esc(m.key) + '">' + esc(m.label) + '</button>'
            ).join("") +
          '</div>'
        : '<span class="card-meta">' + esc(alertSchema.singleLabel || ((modesList[0]?.label || "余量") + " ≤")) + '</span>';
      const summaryHtml = !isSingleMode
        ? '<div class="card-meta" id="provEditAlertTierSummary" style="font-size:11px;margin-top:4px;opacity:' + (acctAlertOn ? '0.9' : '0.5') + ';">' +
            modesList.map((m) =>
              '<span' + (curWinMode === m.key ? ' style="color:var(--text);font-weight:600;"' : '') + '>' + esc(m.label) + ' ≤ ' + esc(getEditModePct(m.key)) + '%</span>'
            ).join(" · ") +
          '</div>'
        : '';
      alertInnerHtml =
        '<div class="prov-edit-inline-act" style="opacity:' + (acctAlertOn ? '1' : '0.55') + ';flex-wrap:wrap;gap:8px;">' +
          segHtml +
          '<div style="display:inline-flex;align-items:center;gap:6px;">' +
            (!isSingleMode ? '<span class="card-meta">余量 ≤</span>' : '') +
            '<span class="quota-alert-pct-box">' +
              '<input id="provEditAlertPctInput" class="quota-alert-pct-input" type="number" min="1" max="80" step="1" value="' + esc(curPct) + '" data-prov-edit-cur-win="' + esc(curWinMode) + '" aria-label="余量告警阈值百分比" />%' +
            '</span>' +
            '<button type="button" class="btn xs primary" id="provEditAlertPctSaveBtn">保存</button>' +
          '</div>' +
        '</div>' +
        summaryHtml +
        (alertSchema.note ? '<div class="card-meta" style="font-size:11px;margin-top:4px;opacity:0.85;">' + esc(alertSchema.note) + '</div>' : '');
    }
    return '<div class="prov-edit-sec" id="provEditAlertSec">' +
      '<div class="prov-edit-sec-head">' +
        '<strong>用量告警 · <span class="acct-maskable">' + esc(curAcctDisplay) + '</span></strong>' +
        (alertSchema.kind !== "none"
          ? '<label class="hig-switch" aria-label="开启当前账号用量告警" style="transform:scale(0.86);transform-origin:right center;">' +
              '<input type="checkbox" id="provEditAlertEnabled"' + (acctAlertOn ? ' checked' : '') + ' />' +
              '<span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>' +
            '</label>'
          : '') +
      '</div>' +
      alertInnerHtml +
    '</div>';
  }

  function provRenderEditModalHtml(extProviders, extraPresets) {
    if (!provEditModalPid) return "";
    const p = provResolveProviderForPanel(provEditModalPid, extProviders, extraPresets);
    if (!p) return "";
    const pid = p.id;
    const accounts = Array.isArray(p.accounts) && p.accounts.length
      ? p.accounts
      : [{ id: pid + "-main", label: "主账号", plan: "", hasKey: false }];
    const acct = accounts.find((a) => a.id === p.activeAccountId) || accounts[0];
    const snap = provSnapCache[provCacheKey(p, acct)] || null;
    const cap = provAuthCapFor(p);
    const modes = Array.isArray(cap.modes) && cap.modes.length ? cap.modes : ["api_key"];
    const supportsKey = modes.includes("api_key") || p.adapter === "balance_api" || p.adapter === "opencode_go";
    const supportsAccount = modes.includes("account");
    const isBailian = pid === "bailian-plan" || pid === "bailian-intl" || pid === "bailian-api";
    const isTokenProvider = pid === "workbuddy" || pid === "workbuddy-intl" || pid === "cursor" || pid === "github-copilot" || pid === "qoder";
    const keyLbl = cap.tokenLabel || (isTokenProvider ? "Access Token" : "API Key");
    const acctHasKey = typeof provAccountHasKey === "function" ? provAccountHasKey(p, acct) : Boolean(acct.hasKey);
    const hasRealAcct = !p._virtual && provHasRealAccountData(p);
    // Mutually exclusive: API Key account shows ONLY Key; Login account shows ONLY Login (no piling both!)
    const isKeyAccount = Boolean(
      (supportsKey && !supportsAccount)
      || p.adapter === "balance_api"
      || (supportsKey && acctHasKey)
    );
    const isUnofficialChannel = provIsUnofficialToggleable(pid, acct);
    const isChannelEnabled = isUnofficialChannel ? provIsAccountChannelEnabled(pid, acct.id) : false;
    const planDisp = String(acct.plan || snap?.plan || "").trim();
    const matchedDisc = !isKeyAccount && supportsAccount ? provModalMatchDiscovery(p) : { candidates: [], existing: [] };
    const scanGuide = !isKeyAccount && supportsAccount ? provAccountGuideFor(pid) : null;
    const selectableCands = matchedDisc.candidates.filter((c) => c.status !== "discontinued");
    const discDisabled = provDiscovery && provDiscovery.enabled === false;
    const dualBrandDef = provFindBrandDef(p.brand || pid);

    let bodyHtml = "";

    // Unified account switcher + add-account trigger (API Key providers support multi-account switch/add/delete)
    if (accounts.length > 1 || isKeyAccount) {
      const acctPillsHtml = accounts.map((a) => {
        const isAct = a.id === acct.id && !provEditModalAddingAcct;
        const lbl = provAcctDisplayName(p, a);
        const pln = String(a.plan || "").trim();
        const disp = (!pln || pln.toLowerCase() === lbl.toLowerCase()) ? provMaskHtml(lbl) : (provMaskHtml(lbl) + " · " + esc(pln));
        return '<button type="button" class="prov-acct-pill' + (isAct ? ' is-active' : '') + '" data-prov-edit-acct="' + esc(a.id) + '">' + disp + '</button>';
      }).join("");
      const addAcctPillHtml = isKeyAccount
        ? '<button type="button" class="prov-acct-pill' + (provEditModalAddingAcct ? ' is-active' : '') + '" data-prov-edit-toggle-add="1" title="添加新账号档案">＋ 添加账号</button>'
        : '';
      bodyHtml += '<div class="prov-edit-accts">' + acctPillsHtml + addAcctPillHtml + '</div>';
    }

    // Block 1: Exclusive Credential Block (either Login Status OR API Key, never both)
    if (!isKeyAccount) {
      if (isBailian) {
        bodyHtml += '<div class="prov-edit-sec" id="provEditLoginSec">' +
          provRenderBailianInlineLoginStatusHtml({ showAdoptBtn: false }) +
        '</div>';
      } else {
        const refreshBtn =
          '<button type="button" class="btn xs ghost" id="provAddModalRefreshScan"' + (provAddModalScanning ? ' disabled' : '') + '>' +
            (provAddModalScanning ? '检测中…' : '↻ 刷新检测') +
          '</button>';
        const guideActionsHtml =
          '<div class="prov-scan-actions">' +
            (scanGuide?.cliCmd
              ? '<code class="prov-scan-cmd">' + esc(scanGuide.cliCmd) + '</code>' +
                '<button type="button" class="btn xs ghost" data-prov-copy-cmd="' + esc(scanGuide.cliCmd) + '">复制命令</button>'
              : '') +
            (scanGuide?.appId
              ? '<button type="button" class="btn xs primary" data-prov-open-app="' + esc(scanGuide.appId) + '">打开 ' + esc(scanGuide.appLabel || p.name) + ' 去登录</button>'
              : '') +
            (cap.homeUrl
              ? '<button type="button" class="prov-getkey-link" data-prov-open-url="' + esc(cap.homeUrl) + '">官网 ↗</button>'
              : '') +
          '</div>';
        let scanInner = "";
        if (discDisabled) {
          scanInner = '<div class="card-meta" style="font-size:11.5px;">本机自动扫描已在管理模型中关闭。</div>';
        } else if (provAddModalScanning && !matchedDisc.candidates.length && !matchedDisc.existing.length) {
          scanInner = '<div class="card-meta" style="font-size:11.5px;">正在检测本机登录态…</div>';
        } else if (selectableCands.length || matchedDisc.existing.length) {
          const newRows = selectableCands.map((c) =>
            '<div class="prov-scan-item is-selected">' +
              '<div class="prov-scan-item-body">' +
                '<div class="prov-scan-item-top">' +
                  '<strong class="prov-scan-item-label">' + esc(c.identityLabel) + '</strong>' +
                  '<button type="button" class="btn xs primary" data-prov-vendor-adopt-cand="' + esc(c.candidateId) + '">一键添加</button>' +
                '</div>' +
                '<div class="prov-scan-item-meta">' + esc([c.sourceTool, c.plan, c.region === "intl" ? "国际版" : (c.region === "cn" ? "国内版" : "")].filter(Boolean).join(" · ")) + '</div>' +
              '</div>' +
            '</div>'
          ).join("");
          const exRows = matchedDisc.existing.map((c) =>
            '<div class="prov-scan-item is-added">' +
              '<span class="prov-scan-check-done" aria-hidden="true">✓</span>' +
              '<div class="prov-scan-item-body">' +
                '<div class="prov-scan-item-top">' +
                  '<strong class="prov-scan-item-label">' + esc(c.identityLabel) + '</strong>' +
                  '<span class="prov-scan-badge is-ok">已登录</span>' +
                '</div>' +
                '<div class="prov-scan-item-meta">' + esc([c.sourceTool, c.plan, c.region === "intl" ? "国际版" : (c.region === "cn" ? "国内版" : "")].filter(Boolean).join(" · ")) + '</div>' +
              '</div>' +
            '</div>'
          ).join("");
          const editSwitchGuideHtml = (matchedDisc.existing.length > 0 && !selectableCands.length)
            ? (provEditModalSwitchingLocal
              ? '<div class="prov-switch-warn-box">' +
                  '<div style="font-size:12px;font-weight:600;">检测到本机仍登录着原账号，请先在原工具中切换登录</div>' +
                  '<div class="card-meta" style="font-size:11px;margin-top:2px;">切换后旧账号将暂停同步（保留最后数据与时间），切回原账号可自动恢复。</div>' +
                  '<div class="prov-scan-actions" style="margin-top:6px;">' +
                    (scanGuide?.appId
                      ? '<button type="button" class="btn xs primary" data-prov-open-app="' + esc(scanGuide.appId) + '">打开 ' + esc(scanGuide.appLabel || p.name) + ' 切换</button>'
                      : (scanGuide?.cliCmd ? '<code class="prov-scan-cmd">' + esc(scanGuide.cliCmd) + '</code>' : '')) +
                    '<button type="button" class="btn xs ghost" id="provAddModalRefreshScan">↻ 重新检测</button>' +
                  '</div>' +
                '</div>'
              : '<div style="margin-top:6px;display:flex;justify-content:flex-end;">' +
                  '<button type="button" class="btn xs ghost" data-prov-edit-switch-local="1">切换 / 添加其他本机账号</button>' +
                '</div>')
            : '';
          scanInner = '<div class="prov-scan-list">' + newRows + exRows + '</div>' + editSwitchGuideHtml;
        } else {
          scanInner =
            '<div class="prov-scan-empty">' +
              '<div class="prov-scan-empty-title">未检测到 ' + esc(p.name) + ' 本机登录</div>' +
              guideActionsHtml +
            '</div>';
        }
        bodyHtml += '<div class="prov-edit-sec" id="provEditLoginSec">' +
          '<div class="prov-edit-sec-head">' +
            '<strong>登录状态</strong>' +
            refreshBtn +
          '</div>' +
          (provAddModalScanError ? '<div class="prov-scan-err">检测异常：' + esc(provAddModalScanError) + '</div>' : '') +
          scanInner +
        '</div>';
      }
    } else {
      const isBailianOptionalKey = pid === "bailian-api";
      const isAddingNewKeyAcct = Boolean(provEditModalAddingAcct);
      const keyPlaceholder = isAddingNewKeyAcct
        ? ("粘贴新账号的 " + p.name + " " + keyLbl + "（名称自动生成）")
        : (isBailianOptionalKey
          ? (acctHasKey ? "留空不变，粘贴新按量 API Key 替换" : "可选填：仅用于调用模型，查额度不需要")
          : (acctHasKey ? ("留空不变，粘贴新 " + keyLbl + " 替换") : ("粘贴 " + p.name + " " + keyLbl)));
      bodyHtml += '<div class="prov-edit-sec" id="provEditCredSec">' +
        '<div class="prov-edit-sec-head">' +
          '<strong>' + (isAddingNewKeyAcct ? ('添加新账号 · ' + esc(keyLbl)) : (isBailianOptionalKey ? '按量 API Key（可选）' : esc(keyLbl))) + '</strong>' +
          '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end;">' +
            (cap.apiKeyUrl
              ? '<button type="button" class="prov-getkey-link" data-prov-open-url="' + esc(cap.apiKeyUrl) + '">获取密钥 ↗</button>'
              : '') +
            '<span class="prov-auth-pill' + (!isAddingNewKeyAcct && acctHasKey ? ' is-ok' : '') + '">' + (isAddingNewKeyAcct ? '新账号' : (acctHasKey ? '已保存（不回显明文）' : '未配置')) + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="prov-edit-key-row">' +
          provKeyInputHtml("__edit__", keyPlaceholder) +
        '</div>' +
        '<div class="prov-edit-key-foot is-end">' +
          '<button type="button" class="btn xs primary" id="provEditKeySaveBtn">' + (isAddingNewKeyAcct ? (isTokenProvider ? "添加并保存 Token" : "添加并保存 Key") : (isTokenProvider ? "保存 Token" : "保存 Key")) + '</button>' +
        '</div>' +
        (provEditModalRegionChoice && provEditModalRegionChoice.brand === (p.brand || dualBrandDef?.brand)
          ? '<div class="prov-region-choice-box">' +
              '<div style="font-size:12px;font-weight:600;">无法自动判定该 Key 所属区域，请选择一次：</div>' +
              '<div style="display:flex;gap:8px;">' +
                provEditModalRegionChoice.choices.map((ch) =>
                  '<button type="button" class="btn xs primary" data-prov-edit-pick-region="' + esc(ch.region) + '">' + esc(ch.label) + '</button>'
                ).join("") +
              '</div>' +
            '</div>'
          : '') +
        (isBailianOptionalKey ? provRenderBailianInlineLoginStatusHtml({ showAdoptBtn: false }) : '') +
        '<div class="prov-add-sec-note">凭据仅保存在本机 macOS 钥匙串（隔离加密），不上传、不回显明文。</div>' +
      '</div>';
    }

    // Block 2: 非官方通道 (1 row, default off, risk collapsed)
    if (isUnofficialChannel) {
      bodyHtml += provRenderUnofficialRowHtml(pid, acct.id, isChannelEnabled);
    }

    // Block 2.5: 快捷操作（原 ⋯ 菜单中的同步 / 5h 唤醒统一收口到账号编辑面板）
    const editIsMuseApp = pid === "muse" || p.adapter === "muse_app";
    const editIsWorkBuddy = pid === "workbuddy" || pid === "workbuddy-intl";
    const editHas5hCap = provHas5hWindow(p, snap);
    const editWakeRunning = editHas5hCap && provExtWakeBusy && provExtWakeBusy.pid === pid && provExtWakeBusy.accountId === (acct?.id || "");
    const editWakeLabel = editWakeRunning ? "正在发送唤醒…" : "立即唤醒（启动 5h 计时）";
    if (editHas5hCap || editIsMuseApp || editIsWorkBuddy) {
      bodyHtml += '<div class="prov-add-sec" style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;">' +
        (editHas5hCap ? '<button type="button" class="btn xs ghost" id="provEditWakeupNowBtn" data-prov-wake-pid="' + esc(pid) + '" data-prov-wake-aid="' + esc(acct?.id || "") + '" data-prov-wake-name="' + esc(p.name) + '">' + esc(editWakeLabel) + '</button>' : '') +
        (editIsMuseApp ? '<button type="button" class="btn xs ghost" id="provEditMuseSyncBtn" data-prov-sync-muse-app="1">打开 Muse 设置同步</button>' : '') +
        (editIsWorkBuddy ? '<button type="button" class="btn xs ghost" id="provEditWbSyncBtn" data-prov-sync-wb-app="' + esc(pid) + '">打开 WorkBuddy 查看积分</button>' : '') +
      '</div>';
    }

    // Block 3: 用量告警 (always available in edit modal for non-unavailable providers)
    if ((hasRealAcct || p.enabled !== false) && p.adapter !== "unavailable") {
      bodyHtml += provRenderAlertSectionHtml(p, acct, snap);
    }

    const headLinkHtml = (cap.homeUrl || cap.apiKeyUrl) && cap.homeLabel
      ? '<button type="button" class="prov-getkey-link prov-add-head-link" data-prov-open-url="' + esc(cap.homeUrl || cap.apiKeyUrl) + '">' + esc(cap.homeLabel) + ' ↗</button>'
      : '';

    // Contextual single delete button: API Key -> 删除 API Key; Account -> 删除账号
    const footDeleteHtml = (isKeyAccount && acctHasKey)
      ? '<button type="button" class="btn xs danger" id="provEditKeyClearBtn">' + (isTokenProvider ? '删除 Token' : '删除 API Key') + '</button>'
      : (hasRealAcct ? '<button type="button" class="btn xs danger" data-prov-del-acct="' + esc(acct.id) + '">删除账号</button>' : '');

    return '<div class="prov-add-mask" id="provEditModalMask">' +
      '<div class="prov-add-dialog prov-edit-dialog" role="dialog" aria-modal="true" aria-label="' + esc(p.name) + ' 账号编辑">' +
        '<div class="prov-add-head">' +
          '<div style="display:flex;align-items:center;gap:8px;min-width:0;">' +
            provBrandIconHtml(pid, p.name, "sm") +
            '<h3 style="margin:0;">' + esc(p.name) + '</h3>' +
            (planDisp ? '<span class="prov-plan-pill">' + esc(planDisp) + '</span>' : '') +
            provAuthStatusBadgeHtml(p, acct, snap, supportsKey) +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">' +
            headLinkHtml +
            '<button type="button" class="btn xs ghost" id="provEditModalClose" aria-label="关闭">✕</button>' +
          '</div>' +
        '</div>' +
        '<div class="prov-add-body prov-edit-body">' + bodyHtml + '</div>' +
        '<div class="prov-add-foot">' +
          (footDeleteHtml || '<span class="card-meta" style="font-size:11.5px;">凭据仅存本机钥匙串，不上传</span>') +
          '<button type="button" class="btn xs primary" id="provEditModalDone">完成</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function provRenderAlertModalHtml(extProviders, extraPresets) {
    if (!provAlertModalPid) return "";
    const p = provResolveProviderForPanel(provAlertModalPid, extProviders, extraPresets);
    if (!p) return "";
    const pid = p.id;
    const accounts = Array.isArray(p.accounts) && p.accounts.length
      ? p.accounts
      : [{ id: pid + "-main", label: "主账号", plan: "", hasKey: false }];
    const acct = accounts.find((a) => a.id === p.activeAccountId) || accounts[0];
    const snap = provSnapCache[provCacheKey(p, acct)] || null;

    return '<div class="prov-add-mask" id="provAlertModalMask">' +
      '<div class="prov-add-dialog prov-edit-dialog" role="dialog" aria-modal="true" aria-label="' + esc(p.name) + ' 用量告警">' +
        '<div class="prov-add-head">' +
          '<div style="display:flex;align-items:center;gap:8px;min-width:0;">' +
            provBrandIconHtml(pid, p.name, "sm") +
            '<h3 style="margin:0;">' + esc(p.name) + ' · 用量告警</h3>' +
          '</div>' +
          '<button type="button" class="btn xs ghost" id="provAlertModalClose" aria-label="关闭">✕</button>' +
        '</div>' +
        '<div class="prov-add-body prov-edit-body">' + provRenderAlertSectionHtml(p, acct, snap) + '</div>' +
        '<div class="prov-add-foot">' +
          '<span class="card-meta" style="font-size:11.5px;">默认值已自动生效，仅对当前账号生效</span>' +
          '<button type="button" class="btn xs primary" id="provAlertModalDone">完成</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  // Canonical 1.3 / 1.4 Manage Models Catalog (Magpie 3-category + unified per-vendor product-line modal)
  const PROV_MODAL_EXCLUDED_IDS = new Set([
    "ollama", "ollama-app", "ollama-cloud", "cc-switch", "hunyuan", "qwen",
    "doubao", "doubao-coding", "doubao-agent", "doubao-api",
    "cline", "aider", "goose", "klaus", "cherry-studio", "lm-studio", "zed", "cherry-cloud", "lmstudio-cloud",
  ]);
  const PROV_VENDOR_CATALOG = [
    {
      id: "zcode", name: "智谱 GLM / ZCode", iconId: "zcode", category: "vendor", tag: "订阅 + API",
      lines: [
        { pid: "zcode", name: "智谱 GLM Coding Plan", kind: "本机登录", loginSubtitle: "本机登录", region: "国内", authMode: "account", endpoint: "open.bigmodel.cn", keyUrl: "https://bigmodel.cn/usercenter/apikeys", homeUrl: "https://bigmodel.cn/", hint: "本机 ZCode 登录自动识别，或使用 Coding Plan 额度" },
        { pid: "zhipu", name: "智谱 bigmodel 按量 API", kind: "API Key", region: "国内", authMode: "api_key", endpoint: "open.bigmodel.cn", keyUrl: "https://bigmodel.cn/usercenter/apikeys", homeUrl: "https://bigmodel.cn/", sharedKeySiblings: ["zhipu-coding", "zcode"], hint: "国内按量 API Key" },
        { pid: "zai", productKey: "zai-plan", name: "Z.ai Coding Plan", kind: "API Key", region: "国际", authMode: "api_key", endpoint: "api.z.ai", keyUrl: "https://z.ai/manage-apikey/apikey-list", homeUrl: "https://z.ai/", extraIds: ["orgId", "projectId"], sharedKeySiblings: ["zai"], hint: "国际区 Z.ai Coding Plan API Key" },
        { pid: "zai", productKey: "zai-api", name: "Z.ai 按量 API", kind: "API Key", region: "国际", authMode: "api_key", endpoint: "api.z.ai", keyUrl: "https://z.ai/manage-apikey/apikey-list", homeUrl: "https://z.ai/", extraIds: ["orgId", "projectId"], sharedKeySiblings: ["zai"], hint: "国际区 Z.ai 按量 API Key（独立账本）" },
      ],
    },
    {
      id: "zhipu", name: "智谱 GLM", iconId: "zhipu", category: "vendor", tag: "套餐 + API",
      lines: [
        { pid: "zhipu-coding", name: "智谱 GLM Coding Plan", kind: "API Key", region: "国内", authMode: "api_key", endpoint: "open.bigmodel.cn", keyUrl: "https://bigmodel.cn/usercenter/apikeys", sharedKeySiblings: ["zhipu"], hint: "bigmodel.cn · 粘贴 GLM Coding Plan 专属 Key" },
        { pid: "zhipu", name: "智谱 bigmodel 按量 API", kind: "API Key", region: "国内", authMode: "api_key", endpoint: "open.bigmodel.cn", keyUrl: "https://bigmodel.cn/usercenter/apikeys", sharedKeySiblings: ["zhipu-coding"], hint: "国内按量 API Key" },
      ],
    },
    {
      id: "kimi", name: "Kimi", iconId: "moonshot", category: "vendor", tag: "API 余额",
      lines: [
        { pid: "moonshot", name: "Kimi 国内按量 API", kind: "API Key", region: "国内", authMode: "api_key", endpoint: "api.moonshot.cn", keyUrl: "https://platform.moonshot.cn/console/api-keys", homeUrl: "https://platform.moonshot.cn/", hint: "国内按量 API" },
        { pid: "moonshot-intl", name: "Kimi International API", kind: "API Key", region: "国际", authMode: "api_key", endpoint: "api.moonshot.ai", keyUrl: "https://platform.moonshot.ai/console/api-keys", homeUrl: "https://platform.moonshot.ai/", hint: "国际按量 API" },
      ],
    },
    {
      id: "kimi-code", name: "Kimi Code", iconId: "kimi-code", category: "vendor", tag: "编程订阅",
      lines: [
        { pid: "kimi-code", name: "Kimi Code 国内套餐", kind: "本机登录", loginSubtitle: "本机登录", region: "国内", authMode: "account", endpoint: "api.kimi.com/coding/v1", keyUrl: "https://www.kimi.com/code/console", homeUrl: "https://www.kimi.com/code", hint: "kimi.com · 本机登录自动扫描" },
        { pid: "kimi-code-intl", name: "Kimi Code International", kind: "本机登录", loginSubtitle: "本机登录", region: "国际", authMode: "account", endpoint: "api.kimi.ai/coding/v1", keyUrl: "https://www.kimi.ai/code/console", homeUrl: "https://www.kimi.ai/code", hint: "kimi.ai · 本机登录自动扫描" },
      ],
    },
    {
      id: "minimax", name: "MiniMax", iconId: "minimax", category: "vendor", tag: "订阅 + API",
      lines: [
        { pid: "minimax-plan", name: "MiniMax M Plan 国内套餐", kind: "API Key", region: "国内", authMode: "api_key", endpoint: "api.minimax.cn", keyUrl: "https://platform.minimaxi.com/", homeUrl: "https://platform.minimaxi.com/", extraIds: ["groupId"], sharedKeySiblings: ["minimax"], hint: "国内 M Plan 订阅额度" },
        { pid: "minimax", name: "MiniMax 国内按量 API", kind: "API Key", region: "国内", authMode: "api_key", endpoint: "api.minimax.cn", keyUrl: "https://platform.minimaxi.com/", homeUrl: "https://platform.minimaxi.com/", extraIds: ["groupId"], sharedKeySiblings: ["minimax-plan"], hint: "国内按量余额" },
        { pid: "minimax-plan-intl", name: "MiniMax M Plan International", kind: "API Key", region: "国际", authMode: "api_key", endpoint: "api.minimax.io", keyUrl: "https://platform.minimax.io/", homeUrl: "https://platform.minimax.io/", extraIds: ["groupId"], sharedKeySiblings: ["minimax-intl"], hint: "国际 M Plan 订阅额度" },
        { pid: "minimax-intl", name: "MiniMax International API", kind: "API Key", region: "国际", authMode: "api_key", endpoint: "api.minimax.io", keyUrl: "https://platform.minimax.io/", homeUrl: "https://platform.minimax.io/", extraIds: ["groupId"], sharedKeySiblings: ["minimax-plan-intl"], hint: "国际按量余额" },
      ],
    },
    {
      id: "bailian", name: "阿里云百炼", iconId: "bailian-plan", category: "vendor", tag: "套餐 + API + 免费额度",
      lines: [
        { pid: "bailian-plan", name: "阿里云百炼 Token / Coding Plan", kind: "本机登录", loginSubtitle: "本机登录", region: "国内", authMode: "account", noKey: true, endpoint: "coding.dashscope.aliyuncs.com", homeUrl: "https://bailian.console.aliyun.com/", hint: "经本机 bl CLI 自动识别已订阅套餐与额度" },
        { pid: "bailian-api", name: "阿里云百炼 按量 API", kind: "本机登录", loginSubtitle: "本机登录", region: "国内", authMode: "account", keyOptional: true, endpoint: "dashscope.aliyuncs.com", keyUrl: "https://bailian.console.aliyun.com/", homeUrl: "https://bailian.console.aliyun.com/", hint: "默认 bl 本机登录查免费额度；API Key 可选填、仅用于模型调用" },
        { pid: "bailian-intl", productKey: "bailian-intl-plan", name: "Alibaba Cloud Token Plan", kind: "API Key", region: "国际", authMode: "api_key", endpoint: "dashscope-intl.aliyuncs.com", keyUrl: "https://modelstudio.console.alibabacloud.com/", homeUrl: "https://modelstudio.console.alibabacloud.com/", hint: "国际站 Model Studio Token Plan" },
        { pid: "bailian-intl", productKey: "bailian-intl-api", name: "Alibaba Cloud Model Studio 按量 API", kind: "API Key", region: "国际", authMode: "api_key", endpoint: "dashscope-intl.aliyuncs.com", keyUrl: "https://modelstudio.console.alibabacloud.com/", homeUrl: "https://modelstudio.console.alibabacloud.com/", hint: "国际站 Model Studio 按量 API" },
      ],
    },
    {
      id: "deepseek", name: "DeepSeek", iconId: "deepseek", category: "vendor", tag: "API 余额",
      lines: [
        { pid: "deepseek", name: "DeepSeek API 余额", kind: "API 余额", region: "国内", authMode: "api_key", keyUrl: "https://platform.deepseek.com/api_keys", hint: "无订阅；Harness 免费工具扣 API 余额" },
      ],
    },
    {
      id: "claude", name: "Claude", iconId: "anthropic", category: "vendor", tag: "订阅 + API",
      lines: [
        { pid: "anthropic", name: "Claude 订阅账号", kind: "订阅套餐", region: "国际", authMode: "account", homeUrl: "https://claude.ai/settings/usage", hint: "本机 claude login 自动发现" },
        { pid: "anthropic-api", name: "Anthropic API", kind: "API 余额", region: "国际", authMode: "api_key", keyUrl: "https://console.anthropic.com/settings/keys", hint: "Anthropic 控制台 API Key（与订阅独立）" },
      ],
    },
    {
      id: "openai", name: "OpenAI", iconId: "openai", category: "vendor", tag: "订阅 + API",
      lines: [
        { pid: "openai", name: "ChatGPT / Codex 订阅", kind: "订阅套餐", region: "国际", authMode: "account", homeUrl: "https://chatgpt.com/", hint: "本机 codex login 自动发现" },
        { pid: "openai-api", name: "OpenAI API", kind: "API 余额", region: "国际", authMode: "api_key", keyUrl: "https://platform.openai.com/api-keys", hint: "OpenAI 平台 API Key（与订阅独立）" },
      ],
    },
    {
      id: "gemini", name: "Gemini", iconId: "gemini", category: "vendor", tag: "订阅 + API",
      lines: [
        { pid: "builtin_antigravity", name: "Antigravity", kind: "订阅套餐", region: "国际", isBuiltin: true, hint: "本机 Antigravity / Gemini App 自动同步" },
        { pid: "builtin_gemini_app", name: "Gemini App", kind: "订阅套餐", region: "国际", isBuiltin: true, hint: "本机 Gemini.app / 网页端双周期额度自动同步" },
        { pid: "gemini-api", name: "Gemini API", kind: "API 余额", region: "国际", authMode: "api_key", keyUrl: "https://aistudio.google.com/apikey", hint: "Google AI Studio API Key" },
      ],
    },
    {
      id: "grok", name: "Grok", iconId: "xai", category: "vendor", tag: "订阅 + API",
      lines: [
        { pid: "supergrok", name: "SuperGrok 订阅", kind: "订阅套餐", region: "国际", authMode: "account", homeUrl: "https://grok.com/", hint: "本机登录态读取周池额度" },
        { pid: "xai", name: "xAI API", kind: "API 余额", region: "国际", authMode: "api_key", keyUrl: "https://console.x.ai/", hint: "Team ID:Management Key" },
      ],
    },
    // Agent-subscription-only vendors (no Key input; show subscription quota or honest unavailable + official link)
    {
      id: "cursor", name: "Cursor", iconId: "cursor", category: "vendor", tag: "智能体订阅",
      lines: [{ pid: "cursor", name: "Cursor 订阅额度", kind: "订阅套餐", region: "国际", authMode: "account", noKey: true, homeUrl: "https://www.cursor.com/settings", hint: "本机已登录自动发现，无需填 Key" }],
    },
    {
      id: "windsurf", name: "Windsurf", iconId: "windsurf", category: "vendor", tag: "智能体订阅",
      lines: [{ pid: "windsurf", name: "Windsurf 订阅额度", kind: "订阅套餐", region: "国际", authMode: "account", noKey: true, homeUrl: "https://windsurf.com/subscription/usage", hint: "只读本机缓存展示日/周窗口" }],
    },
    {
      id: "trae", name: "Trae", iconId: "trae", category: "vendor", tag: "智能体订阅",
      lines: [
        { pid: "trae", name: "Trae 国内版", kind: "订阅套餐", region: "国内", authMode: "account", noKey: true, homeUrl: "https://www.trae.cn/", hint: "本机登录态查询积分（非官方通道，默认关）" },
        { pid: "trae-intl", name: "Trae 国际版", kind: "订阅套餐", region: "国际", unavailable: true, noKey: true, homeUrl: "https://www.trae.ai/account-setting#usage", hint: "查不到额度，仅支持官网查看" },
      ],
    },
    {
      id: "qoder", name: "Qoder", iconId: "qoder", category: "vendor", tag: "智能体订阅",
      lines: [{ pid: "qoder", name: "Qoder 订阅额度", kind: "订阅套餐", region: "国内", authMode: "account", noKey: true, homeUrl: "https://qoder.com/", hint: "本机登录自动读取积分月池" }],
    },
    {
      id: "amp", name: "Amp", iconId: "amp", category: "vendor", tag: "智能体订阅",
      lines: [{ pid: "amp", name: "Amp 订阅额度", kind: "订阅套餐", region: "国际", authMode: "account", noKey: true, homeUrl: "https://ampcode.com/", hint: "本机登录自动读取 Credits" }],
    },
    {
      id: "factory-droid", name: "Factory Droid", iconId: "factory-droid", category: "vendor", tag: "智能体订阅",
      lines: [{ pid: "factory-droid", name: "Factory Droid 订阅额度", kind: "订阅套餐", region: "国际", authMode: "api_key", keyUrl: "https://app.factory.ai/settings/api-keys", homeUrl: "https://factory.ai/", hint: "粘贴 API Key 展示订阅滚动窗口额度" }],
    },
    {
      id: "workbuddy", name: "WorkBuddy", iconId: "workbuddy", category: "vendor", tag: "智能体订阅",
      lines: [
        { pid: "workbuddy", name: "WorkBuddy 国内版", kind: "订阅套餐", region: "国内", authMode: "account", noKey: true, homeUrl: "https://www.codebuddy.cn/", hint: "打开 WorkBuddy 积分面板只读同步" },
        { pid: "workbuddy-intl", name: "WorkBuddy 国际版", kind: "订阅套餐", region: "国际", authMode: "account", noKey: true, homeUrl: "https://www.workbuddy.ai/", hint: "打开 WorkBuddy 积分面板只读同步" },
      ],
    },
    {
      id: "github-copilot", name: "GitHub Copilot", iconId: "github-copilot", category: "vendor", tag: "智能体订阅",
      lines: [{ pid: "github-copilot", name: "GitHub Copilot 订阅", kind: "订阅套餐", region: "国际", authMode: "account", noKey: true, homeUrl: "https://github.com/settings/copilot", hint: "本机登录自动读取月度高级请求额度" }],
    },
    // Relays (third-party aggregators: API balance only, tagged 中转)
    {
      id: "siliconflow", name: "SiliconFlow", iconId: "siliconflow", category: "relay", tag: "中转",
      lines: [
        { pid: "siliconflow", name: "SiliconFlow 国内 API", kind: "API 余额", region: "国内", unavailable: true, keyUrl: "https://cloud.siliconflow.cn/account/ak", homeUrl: "https://cloud.siliconflow.cn/bills", hint: "中转 · 国内站暂查不到余额，可去官网查看" },
        { pid: "siliconflow-intl", name: "SiliconFlow 国际 API", kind: "API 余额", region: "国际", authMode: "api_key", keyUrl: "https://cloud.siliconflow.com/account/ak", hint: "中转 · 国际站 API 余额" },
      ],
    },
    {
      id: "openrouter", name: "OpenRouter", iconId: "openrouter", category: "relay", tag: "中转",
      lines: [
        { pid: "openrouter", name: "OpenRouter API 余额", kind: "API 余额", region: "国际", authMode: "api_key", keyUrl: "https://openrouter.ai/keys", hint: "中转 · 一个密钥调用多家模型" },
      ],
    },
    {
      id: "vercel-ai-gateway", name: "Vercel AI Gateway", iconId: "vercel-ai-gateway", category: "relay", tag: "中转",
      lines: [
        { pid: "vercel-ai-gateway", name: "Vercel AI Gateway 余额", kind: "API 余额", region: "国际", authMode: "api_key", keyUrl: "https://vercel.com/dashboard/ai-gateway", hint: "中转 · 官方 credits 接口查余额" },
      ],
    },
    {
      id: "aihubmix", name: "AiHubMix", iconId: "aihubmix", category: "relay", tag: "中转",
      lines: [
        { pid: "aihubmix", name: "AiHubMix 余额", kind: "API 余额", region: "国际", authMode: "api_key", keyUrl: "https://console.aihubmix.com/setting", hint: "中转 · 粘贴 Manage Key（系统访问令牌）查余额" },
      ],
    },
    {
      id: "302ai", name: "302.AI", iconId: "302ai", category: "relay", tag: "中转",
      lines: [
        { pid: "302ai", name: "302.AI 余额", kind: "API 余额", region: "国际", authMode: "api_key", keyUrl: "https://dash.302.ai/", hint: "中转 · Key 需开启余额查询权限" },
      ],
    },
    {
      id: "modelscope", name: "ModelScope 魔搭", iconId: "modelscope", category: "relay", tag: "中转",
      lines: [
        { pid: "modelscope", name: "ModelScope 魔粒余额", kind: "API 余额", region: "国内", authMode: "api_key", keyUrl: "https://www.modelscope.cn/my/myaccesstoken", hint: "中转 · 粘贴访问令牌查魔粒余额" },
      ],
    },
    {
      id: "opencode", name: "OpenCode", iconId: "opencode", category: "relay", tag: "中转",
      lines: [
        { pid: "opencode", name: "OpenCode Go 套餐", kind: "订阅套餐", region: "国际", authMode: "api_key", keyUrl: "https://opencode.ai/auth", hint: "订阅窗口额度（5 小时 / 周 / 月）· 粘贴 Go API Key 或本地 opencode auth login 自动发现" },
        { pid: "opencode-zen", name: "OpenCode Zen 余额", kind: "API 余额", region: "国际", authMode: "account", keyUrl: "https://opencode.ai/auth", hint: "非官方通道（默认关）· 只读引用本机 OpenCode 登录查余额，登录仅本机使用、不上传" },
      ],
    },
    {
      id: "muse", name: "Muse", iconId: "muse", category: "vendor", tag: "订阅",
      lines: [
        { pid: "muse", name: "Muse 个人版", kind: "订阅套餐", region: "", authMode: "account", hint: "同步本机 Muse.app 周额度" },
        { pid: "muse-code", name: "Muse Code", kind: "订阅套餐", region: "", authMode: "account", hint: "本机 Muse Code CLI（5h + 7天双池）" },
      ],
    },
  ];

  // Strict rule: a provider has a card / hidden state ONLY if it has real account data
  // (a saved Key/Token, a bound local login slot/sync, or a user-named account — never an empty default placeholder).
  function provHasRealAccountData(p) {
    if (!p || !Array.isArray(p.accounts) || !p.accounts.length) return false;
    const hasMeta = p.accounts.some((a) => Boolean(
      a?.hasKey
      || a?.slotRef
      || a?.fingerprint
      || a?.museSync
      || a?.workbuddySync
      || (a?.label && a.label !== "主账号")
    ));
    if (hasMeta) return true;
    const activeAcct = p.accounts.find((a) => a.id === p.activeAccountId) || p.accounts[0];
    if (activeAcct) {
      const snap = provSnapCache[provCacheKey(p, activeAcct)];
      if (snap && (snap.ok || snap.updatedAt || snap.plan || (Array.isArray(snap.windows) && snap.windows.length > 0))) {
        return true;
      }
      if (p.enabled !== false && provIsUnofficialToggleable(p.id, activeAcct) && provIsAccountChannelEnabled(p.id, activeAcct.id)) {
        return true;
      }
    }
    return false;
  }

  function provGetLineState(line, extById, detectedById) {
    if (line.isBuiltin) {
      const vis = provIsBuiltinVisible(line.pid);
      return { configured: vis, hasRealAccount: true, statusText: vis ? "已登录" : "未添加", statusCls: vis ? "is-ok" : "" };
    }
    if (line.unavailable) {
      return { configured: false, hasRealAccount: false, statusText: "查不到", statusCls: "" };
    }
    const p = extById.get(line.pid);
    const det = detectedById.get(line.pid)
      || (line.pid === "zhipu-coding" ? detectedById.get("zhipu") : null)
      || (line.pid === "workbuddy-intl" ? detectedById.get("workbuddy") : null);
    const accts = Array.isArray(p?.accounts) ? p.accounts : [];
    const activeAcct = accts.find((a) => a.id === p?.activeAccountId) || accts[0] || null;
    const hasKey = provAccountHasKey(p, activeAcct);
    const hasSavedLocal = accts.some((a) => Boolean(a.slotRef || a.fingerprint || a.museSync || a.workbuddySync || (a.label && a.label !== "主账号")));
    const activeSnap = p && activeAcct ? provSnapCache[provCacheKey(p, activeAcct)] : null;
    const hasSyncedLocal = Boolean(
      activeSnap && (activeSnap.ok || activeSnap.updatedAt || activeSnap.plan || (Array.isArray(activeSnap.windows) && activeSnap.windows.length > 0))
    );
    const hasEnabledUnofficial = Boolean(
      p && p.enabled !== false && activeAcct && provIsUnofficialToggleable(p.id, activeAcct) && provIsAccountChannelEnabled(p.id, activeAcct.id)
    );
    const hasRealAccount = hasKey || hasSavedLocal || hasSyncedLocal || hasEnabledUnofficial;
    const detectedLoggedIn = Boolean(det?.clientMeta?.loggedIn);
    const isEnabled = Boolean(p && p.enabled !== false);
    if (line.pid === "bailian-api") {
      if (isEnabled && hasRealAccount) {
        return { configured: true, hasRealAccount: true, statusText: hasKey ? "已填 Key" : "已登录", statusCls: "is-ok", provider: p };
      }
      if (detectedLoggedIn) {
        return { configured: false, hasRealAccount: false, detectedLoggedIn: true, statusText: "本机已登录", statusCls: "is-ok", provider: p };
      }
      return { configured: false, hasRealAccount: false, statusText: "未添加", statusCls: "", provider: p };
    }
    if (line.authMode === "api_key" && !line.noKey) {
      if (hasKey) return { configured: isEnabled, hasRealAccount: true, statusText: "已填 Key", statusCls: "is-ok", provider: p };
      if (line.pid === "zhipu-coding" && (detectedById.get("zhipu")?.clientMeta?.loggedIn || detectedById.get("zhipu-coding")?.clientMeta?.loggedIn)) {
        return { configured: Boolean(isEnabled && hasSavedLocal), hasRealAccount: hasSavedLocal, detectedLoggedIn: true, statusText: "已登录（ZCode）", statusCls: "is-ok", provider: p };
      }
      return { configured: false, hasRealAccount: false, statusText: "未添加", statusCls: "", provider: p };
    }
    if (isEnabled && hasRealAccount) {
      return { configured: true, hasRealAccount: true, statusText: "已登录", statusCls: "is-ok", provider: p };
    }
    if (detectedLoggedIn) {
      return { configured: false, hasRealAccount: false, detectedLoggedIn: true, statusText: "本机已登录", statusCls: "is-ok", provider: p };
    }
    return { configured: false, hasRealAccount: false, statusText: "未添加", statusCls: "", provider: p };
  }

  function provGetThreeTierProductStatus(line, extById, detectedById) {
    if (!line) return { tier: "none", label: "未添加", cls: "" };
    if (line.unavailable) return { tier: "unavailable", label: "暂不支持", cls: "" };
    if (line.isBuiltin) {
      return provIsBuiltinVisible(line.pid)
        ? { tier: "connected", label: "已接入", cls: "is-ok" }
        : { tier: "none", label: "未添加", cls: "" };
    }
    const p = extById.get(line.pid);
    const activeAcct = p?.accounts?.find((a) => a.id === p.activeAccountId) || p?.accounts?.[0] || null;
    const snap = (p && activeAcct) ? provSnapCache[p.id + ":" + activeAcct.id] : null;
    const hasQuotaData = Boolean(
      snap && (
        snap.status === "ok"
        || (Array.isArray(snap.windows) && snap.windows.length > 0)
        || (snap.balance && snap.balance.amount !== undefined && snap.balance.amount !== null)
        || (snap.freeTier && snap.freeTier.totalModels > 0)
        || (snap.credits && snap.credits.remaining !== undefined)
      )
    );
    const configured = Boolean(p && p.enabled && provHasRealAccountData(p));
    if (line.pid === "bailian-plan" && provBailianCliProbe?.loggedIn) {
      const hasPlan = Boolean(provBailianCliProbe?.plans?.codingPlan?.subscribed || provBailianCliProbe?.plans?.tokenPlan?.subscribed);
      if (!hasPlan) return { tier: "not_subscribed", label: "未开通或查不到", cls: "is-warn" };
    }
    if (configured && hasQuotaData) return { tier: "connected", label: "已接入", cls: "is-ok" };
    if (configured && snap && (snap.status === "empty" || snap.status === "unavailable")) {
      return { tier: "not_subscribed", label: "未开通或查不到", cls: "is-warn" };
    }
    if (configured) return { tier: "logged_in", label: "已登录", cls: "is-info" };
    const m = provModalMatchDiscovery({ id: line.pid });
    const det = detectedById.get(line.pid);
    if (m.candidates.some((c) => c.status === "ok" || c.status === "changed") || det?.clientMeta?.loggedIn) {
      return { tier: "logged_in", label: "已登录", cls: "is-info" };
    }
    return { tier: "none", label: "未添加", cls: "" };
  }

  function provRenderVendorModalHtml(extProviders, extraPresets, detectedById) {
    if (!provVendorModalId) return "";
    const extById = new Map(extProviders.map((x) => [x.id, x]));
    let vendor = PROV_VENDOR_CATALOG.find((v) => v.id === provVendorModalId);
    if (!vendor) {
      const customP = extById.get(provVendorModalId);
      if (!customP) return "";
      vendor = {
        id: customP.id,
        name: customP.name || customP.id,
        iconId: customP.id,
        category: "relay",
        tag: "中转",
        lines: [{ pid: customP.id, name: (customP.name || customP.id) + " API 余额", kind: "API Key", region: "", authMode: "api_key", hint: "自定义中转站 API 余额" }],
      };
    }

    const allLines = Array.isArray(vendor.lines) ? vendor.lines : [];
    // 1. Region selector (国内 / 国际) when vendor spans both regions
    const vendorRegions = [...new Set(allLines.map((l) => l.region).filter(Boolean))];
    const isDualRegion = vendorRegions.length > 1;
    let activeRegion = provVendorRegion;
    if (isDualRegion && !vendorRegions.includes(activeRegion)) {
      const configuredLine = allLines.find((l) => l.region && provGetLineState(l, extById, detectedById).configured);
      const detectedLine = allLines.find((l) => l.region && detectedById.get(l.pid)?.clientMeta?.loggedIn);
      activeRegion = configuredLine?.region || detectedLine?.region || (vendorRegions.includes("国内") ? "国内" : vendorRegions[0]);
    }
    const regionLines = isDualRegion
      ? allLines.filter((l) => !l.region || l.region === activeRegion)
      : allLines;

    // ===== Level 1 (ONLY for dual-region brands before picking a product) =====
    // Strictly: region toggle + product name rows ONLY. No login state, no unofficial toggle, no bottom keychain footer.
    if (isDualRegion && !provVendorSelectedLineKey) {
      const regionSegHtml =
        '<div class="style-seg prov-vendor-region-seg" role="group" aria-label="区域切换" style="display:flex;width:100%;">' +
          vendorRegions.map((r) =>
            '<button type="button" class="style-seg-btn' + (r === activeRegion ? ' active' : '') + '" data-prov-vendor-region="' + esc(r) + '" style="flex:1;">' +
              esc(r === "国内" ? "国内版" : (r === "国际" ? "国际版" : r)) +
            '</button>'
          ).join("") +
        '</div>';
      const productRowsHtml = regionLines.map((l) => {
        const lineKey = l.productKey || l.pid;
        const st = provGetThreeTierProductStatus(l, extById, detectedById);
        const subLabel = l.unavailable ? "官网查看" : (l.loginSubtitle || l.kind || (l.authMode === "account" ? "本机登录" : "API Key"));
        return '<button type="button" class="prov-l1-product-row" data-prov-l1-pick="' + esc(lineKey) + '">' +
          '<div class="prov-l1-product-main">' +
            '<div class="prov-l1-product-name">' + esc(l.name) + '</div>' +
            '<div class="prov-l1-product-sub">' + esc(subLabel) + (l.endpoint ? ' · ' + esc(l.endpoint) : '') + '</div>' +
          '</div>' +
          '<div class="prov-l1-product-right">' +
            (st.tier !== "none" ? '<span class="prov-scan-badge ' + esc(st.cls) + '">' + esc(st.label) + '</span>' : '') +
            '<span class="prov-l1-chevron" aria-hidden="true">›</span>' +
          '</div>' +
        '</button>';
      }).join("");
      return '<div class="prov-add-mask" id="provVendorModalMask">' +
        '<div class="prov-add-dialog prov-vendor-dialog prov-vendor-dialog-fixed" role="dialog" aria-modal="true" aria-label="' + esc(vendor.name) + '">' +
          '<div class="prov-add-head">' +
            '<div style="display:flex;align-items:center;gap:8px;min-width:0;">' +
              provBrandIconHtml(vendor.iconId, vendor.name, "sm") +
              '<h3 style="margin:0;">' + esc(vendor.name) + '</h3>' +
            '</div>' +
            '<button type="button" class="btn xs ghost" id="provVendorModalClose" aria-label="关闭">✕</button>' +
          '</div>' +
          '<div class="prov-add-body prov-edit-body">' +
            regionSegHtml +
            '<div class="prov-l1-product-list">' + productRowsHtml + '</div>' +
          '</div>' +
        '</div>' +
      '</div>';
    }

    // ===== Level 2 (Unified credential page for all vendors; single-region brands land here directly) =====
    const pickedLine = isDualRegion
      ? (regionLines.find((l) => (l.productKey || l.pid) === provVendorSelectedLineKey) || allLines.find((l) => (l.productKey || l.pid) === provVendorSelectedLineKey) || regionLines[0])
      : null;
    const lines = pickedLine ? [pickedLine] : regionLines;

    const builtinLines = lines.filter((l) => l.isBuiltin);
    const loginLines = lines.filter((l) => !l.isBuiltin && !l.unavailable && l.authMode === "account");
    const apiKeyLines = lines.filter((l) => !l.isBuiltin && !l.unavailable && l.authMode === "api_key" && !l.noKey);
    const unavailLines = lines.filter((l) => l.unavailable);
    const isBailian = vendor.id === "bailian";
    const isBailianCn = isBailian && (pickedLine ? pickedLine.region === "国内" : activeRegion === "国内");

    const hasAccountMode = builtinLines.length > 0 || loginLines.length > 0;
    const hasKeyMode = apiKeyLines.length > 0;

    // 2. Exclusive GPT-style auth mode (订阅账号登录 | API Key 登录) — ONLY when single product supports both (e.g. Codex/OpenAI, Claude)
    let curAuthMode = provVendorAuthMode;
    if (curAuthMode === "account" && !hasAccountMode) curAuthMode = "";
    if (curAuthMode === "api_key" && !hasKeyMode) curAuthMode = "";
    if (!curAuthMode) {
      if (hasAccountMode && hasKeyMode) {
        const anyLoginConfigured = builtinLines.some((l) => provIsBuiltinVisible(l.pid))
          || loginLines.some((l) => provGetLineState(l, extById, detectedById).configured);
        const anyKeyConfigured = apiKeyLines.some((l) => provGetLineState(l, extById, detectedById).configured);
        curAuthMode = (anyKeyConfigured && !anyLoginConfigured) ? "api_key" : "account";
      } else {
        curAuthMode = hasAccountMode ? "account" : "api_key";
      }
    }

    const headTitle = pickedLine ? pickedLine.name : vendor.name;
    const headRegionBadge = isDualRegion ? (activeRegion === "国内" ? "国内版" : "国际版") : "";
    const headUrl = lines.map((l) => l.homeUrl || l.keyUrl).find(Boolean) || allLines.map((l) => l.homeUrl || l.keyUrl).find(Boolean) || "";
    const headLabel = (() => {
      if (!headUrl) return "";
      try { return new URL(headUrl).hostname.replace(/^www\./, ""); } catch { return ""; }
    })();

    let bodyHtml = "";

    const modeSwitchInlineHtml = (hasAccountMode && hasKeyMode)
      ? '<div class="prov-seg" role="group" aria-label="接入方式">' +
          '<button type="button" class="prov-seg-btn' + (curAuthMode === "account" ? ' active' : '') + '" data-prov-vendor-auth="account">订阅账号登录</button>' +
          '<button type="button" class="prov-seg-btn' + (curAuthMode === "api_key" ? ' active' : '') + '" data-prov-vendor-auth="api_key">API Key 登录</button>' +
        '</div>'
      : '';

    // Unavailable-only region notice (e.g. Trae 国际版, SiliconFlow 国内)
    if (!hasAccountMode && !hasKeyMode && unavailLines.length > 0) {
      const u = unavailLines[0];
      bodyHtml += '<div class="prov-edit-sec">' +
        '<div class="prov-scan-empty">' +
          '<div class="prov-scan-empty-title">' + esc(u.name) + ' 暂不支持读取额度</div>' +
          '<div class="card-meta" style="font-size:11.5px;">' + esc(u.hint || "查不到额度，仅支持官网查看。") + '</div>' +
          (u.homeUrl ? '<div class="prov-scan-actions"><button type="button" class="btn xs primary" data-prov-open-url="' + esc(u.homeUrl) + '">去官网查看 ↗</button></div>' : '') +
        '</div>' +
      '</div>';
    } else if (curAuthMode === "account" && hasAccountMode) {
      // ===== Mode A: 本机登录与凭据 (ONLY local login primary path) =====
      if (builtinLines.length > 0) {
        const builtinRows = builtinLines.map((line) => {
          const vis = provIsBuiltinVisible(line.pid);
          return '<div class="prov-scan-item' + (vis ? ' is-added' : '') + '">' +
            (vis ? '<span class="prov-scan-check-done" aria-hidden="true">✓</span>' : '') +
            '<div class="prov-scan-item-body">' +
              '<div class="prov-scan-item-top">' +
                '<strong class="prov-scan-item-label">' + esc(line.name) + '</strong>' +
                (vis
                  ? '<span class="prov-scan-badge is-ok">已接入</span>'
                  : '<button type="button" class="btn xs primary" data-prov-vline-builtin="' + esc(line.pid) + '">一键添加</button>') +
              '</div>' +
            '</div>' +
          '</div>';
        }).join("");
        const builtinScope = builtinLines.length === 1 && builtinLines[0].pid === "builtin_gemini_app" ? "gemini_app" : "antigravity";
        bodyHtml += '<div class="prov-edit-sec" id="provVendorLoginSec">' +
          '<div class="prov-edit-sec-head">' +
            '<strong>本机登录与凭据</strong>' +
            (modeSwitchInlineHtml || '<button type="button" class="btn xs ghost" data-prov-mgr-builtin-edit="1" data-builtin-alert-scope="' + builtinScope + '">编辑账号</button>') +
          '</div>' +
          '<div class="prov-scan-list">' + builtinRows + '</div>' +
          (modeSwitchInlineHtml ? '<div class="prov-edit-key-foot is-end"><button type="button" class="btn xs ghost" data-prov-mgr-builtin-edit="1" data-builtin-alert-scope="' + builtinScope + '">编辑账号</button></div>' : '') +
        '</div>';
      } else if (isBailianCn) {
        const targetBailianPid = pickedLine?.pid || "bailian-plan";
        const bSt = provGetThreeTierProductStatus(pickedLine || loginLines[0], extById, detectedById);
        const bailianConfigured = bSt.tier === "connected" || bSt.tier === "logged_in";
        const bailianHasQuota = bSt.tier === "connected";
        bodyHtml += '<div class="prov-edit-sec" id="provVendorLoginSec">' +
          '<div class="prov-edit-sec-head">' +
            '<strong>本机登录与凭据</strong>' +
            '<span class="card-meta" style="font-size:11px;">本机登录</span>' +
          '</div>' +
          provRenderBailianInlineLoginStatusHtml({ showAdoptBtn: true, planConfigured: bailianConfigured, targetPid: targetBailianPid, hasQuotaData: bailianHasQuota }) +
          '<div class="prov-add-sec-note">本机登录同一时间只能接入一个账号；多账号并行请用 API Key（该产品支持时）。</div>' +
        '</div>';
        // Bailian CN progressive disclosure: optional API Key collapsed for bailian-api only
        if (targetBailianPid === "bailian-api") {
          const bApiP = extById.get("bailian-api");
          const bHasKey = Boolean(bApiP?.accounts?.some((a) => a?.hasKey));
          bodyHtml += '<details class="prov-collapsible-sec">' +
            '<summary>API Key（可选 · 仅用于模型调用，查额度不需要）' + (bHasKey ? ' <span class="prov-scan-badge is-ok" style="margin-left:6px;">已配置</span>' : '') + '</summary>' +
            '<div class="prov-collapsible-body">' +
              '<div class="prov-edit-key-row">' +
                provKeyInputHtml("__vendor_key__", "可选：粘贴阿里云百炼 API Key（仅用于模型调用）") +
              '</div>' +
              '<div class="prov-edit-key-foot is-end">' +
                '<button type="button" class="prov-getkey-link" data-prov-open-url="https://bailian.console.aliyun.com/">获取密钥 ↗</button>' +
                '<button type="button" class="btn xs ghost" id="provVendorTestKeyBtn" data-prov-vendor-key-pid="bailian-api">测试连接</button>' +
                '<button type="button" class="btn xs primary" id="provVendorSaveKeyBtn" data-prov-vendor-key-pid="bailian-api"' + (provVendorKeySubmitting ? ' disabled' : '') + '>' +
                  (provVendorKeySubmitting ? '正在保存…' : '保存 Key') +
                '</button>' +
              '</div>' +
            '</div>' +
          '</details>';
        }
      } else {
        const seenCandIds = new Set();
        const seenExKeys = new Set();
        const allCandidates = [];
        const allExisting = [];
        for (const l of loginLines) {
          const m = provModalMatchDiscovery({ id: l.pid });
          const pObj = extById.get(l.pid);
          const connectedAccts = (pObj && pObj.enabled && Array.isArray(pObj.accounts)) ? pObj.accounts : [];
          for (const c of m.candidates) {
            if (c.status === "discontinued" || seenCandIds.has(c.candidateId)) continue;
            // Deduplication: if this detected fingerprint/label is already connected on the quota page, do NOT show as "检测到可接入"
            const alreadyOnQuota = connectedAccts.some((a) =>
              (a.fingerprint && a.fingerprint === c.candidateId)
              || (c.identityLabel && String(a.label || "").trim().toLowerCase() === String(c.identityLabel).trim().toLowerCase())
            );
            if (alreadyOnQuota && c.status !== "changed") continue;
            seenCandIds.add(c.candidateId);
            allCandidates.push(c);
          }
          for (const c of m.existing) {
            const ek = (c.providerId || l.pid) + ":" + (c.accountId || c.identityLabel || "");
            if (seenExKeys.has(ek)) continue;
            seenExKeys.add(ek);
            const acctObj = connectedAccts.find((a) => a.id === c.accountId) || null;
            allExisting.push({ ...c, pausedBySwitch: Boolean(acctObj?.pausedBySwitch) });
          }
          const st = provGetLineState(l, extById, detectedById);
          if (st.configured && st.provider) {
            for (const acct of (st.provider.accounts || [])) {
              if (!acct || acct.authType === "api_key") continue;
              const ek = l.pid + ":" + (acct.id || "");
              if (seenExKeys.has(ek)) continue;
              seenExKeys.add(ek);
              allExisting.push({
                providerId: l.pid,
                accountId: acct.id || "",
                identityLabel: provAcctDisplayName(st.provider, acct),
                sourceTool: l.loginSubtitle || l.name,
                plan: acct.plan || "",
                pausedBySwitch: Boolean(acct.pausedBySwitch),
                region: l.region === "国际" ? "intl" : (l.region === "国内" ? "cn" : ""),
              });
            }
          }
        }
        const primaryLoginLine = loginLines[0];
        const scanGuide = provAccountGuideFor(primaryLoginLine.pid);
        const appReq = PROV_APP_DOWNLOADS[primaryLoginLine.pid] || null;
        const detPrimary = detectedById.get(primaryLoginLine.pid);
        const isAppUninstalled = Boolean(appReq && !allCandidates.length && !allExisting.length && !detPrimary?.detected && !detPrimary?.clientMeta?.installed && !detPrimary?.clientMeta?.loggedIn);
        const refreshBtn =
          '<button type="button" class="btn xs ghost" id="provAddModalRefreshScan"' + (provAddModalScanning ? ' disabled' : '') + '>' +
            (provAddModalScanning ? '检测中…' : '↻ 刷新检测') +
          '</button>';
        const guideActionsHtml =
          '<div class="prov-scan-actions">' +
            (scanGuide?.cliCmd
              ? '<code class="prov-scan-cmd">' + esc(scanGuide.cliCmd) + '</code>' +
                '<button type="button" class="btn xs ghost" data-prov-copy-cmd="' + esc(scanGuide.cliCmd) + '">复制命令</button>'
              : '') +
            (isAppUninstalled && appReq?.url
              ? '<button type="button" class="btn xs ghost" data-prov-open-url="' + esc(appReq.url) + '">官网下载 ↗</button>'
              : (scanGuide?.appId
                ? '<button type="button" class="btn xs primary" data-prov-open-app="' + esc(scanGuide.appId) + '">打开 ' + esc(scanGuide.appLabel || vendor.name) + ' 去登录</button>'
                : '')) +
            (headUrl
              ? '<button type="button" class="prov-getkey-link" data-prov-open-url="' + esc(headUrl) + '">官网 ↗</button>'
              : '') +
          '</div>';
        let loginInner = "";
        if (provDiscovery && provDiscovery.enabled === false) {
          loginInner = '<div class="card-meta" style="font-size:11.5px;">本机自动扫描已在管理模型中关闭。</div>';
        } else if (provAddModalScanning && !allCandidates.length && !allExisting.length) {
          loginInner = '<div class="card-meta" style="font-size:11.5px;">正在自动检测本机登录态…</div>';
        } else if (allCandidates.length || allExisting.length) {
          const candRows = allCandidates.map((c) =>
            '<div class="prov-scan-item is-selected">' +
              '<div class="prov-scan-item-body">' +
                '<div class="prov-scan-item-top">' +
                  '<strong class="prov-scan-item-label">' + esc(c.identityLabel) + '</strong>' +
                  '<button type="button" class="btn xs primary" data-prov-vendor-adopt-cand="' + esc(c.candidateId) + '">' + (c.status === "changed" ? '接入新账号' : '一键添加') + '</button>' +
                '</div>' +
                '<div class="prov-scan-item-meta">' + esc(c.status === "changed" ? (c.statusNote || "本机已切换新账号") : [c.sourceTool, c.plan, c.region === "intl" ? "国际版" : (c.region === "cn" ? "国内版" : "")].filter(Boolean).join(" · ")) + '</div>' +
              '</div>' +
            '</div>'
          ).join("");
          const tierInfo = provGetThreeTierProductStatus(primaryLoginLine, extById, detectedById);
          const exRows = allExisting.map((c) =>
            '<div class="prov-scan-item is-added">' +
              '<span class="prov-scan-check-done" aria-hidden="true">✓</span>' +
              '<div class="prov-scan-item-body">' +
                '<div class="prov-scan-item-top">' +
                  '<strong class="prov-scan-item-label">' + esc(c.identityLabel) + '</strong>' +
                  '<div class="prov-scan-item-right">' +
                    (c.pausedBySwitch
                      ? '<span class="prov-scan-badge is-warn">已暂停同步</span>'
                      : '<span class="prov-scan-badge ' + esc(tierInfo.cls || "is-ok") + '">' + esc(tierInfo.tier === "not_subscribed" ? "未开通或查不到" : (tierInfo.tier === "connected" ? "已接入" : "已登录")) + '</span>') +
                    '<button type="button" class="prov-scan-del-btn" data-prov-card-del-acct="' + esc(c.providerId) + '" data-prov-card-del-aid="' + esc(c.accountId || "") + '" title="删除账号记录（不动原工具登录）">删除</button>' +
                  '</div>' +
                '</div>' +
                '<div class="prov-scan-item-meta">' + esc(c.pausedBySwitch ? "本机已切换其他账号 · 已暂停同步（切回自动恢复）" : [c.sourceTool, c.plan, c.region === "intl" ? "国际版" : (c.region === "cn" ? "国内版" : "")].filter(Boolean).join(" · ")) + '</div>' +
              '</div>' +
            '</div>'
          ).join("");
          const secondSwitchGuideHtml = (allExisting.length > 0 && !allCandidates.length)
            ? (provVendorAddingSecondLocal
              ? '<div class="prov-switch-warn-box">' +
                  '<div style="font-size:12px;font-weight:600;">检测到本机仍登录着原账号，请先在原工具中切换登录</div>' +
                  '<div class="card-meta" style="font-size:11px;margin-top:2px;">切换后旧账号将暂停同步（保留最后数据与时间），切回原账号可自动恢复。</div>' +
                  '<div class="prov-scan-actions" style="margin-top:6px;">' +
                    (scanGuide?.appId
                      ? '<button type="button" class="btn xs primary" data-prov-open-app="' + esc(scanGuide.appId) + '">打开 ' + esc(scanGuide.appLabel || vendor.name) + ' 切换</button>'
                      : (scanGuide?.cliCmd ? '<code class="prov-scan-cmd">' + esc(scanGuide.cliCmd) + '</code>' : '')) +
                    '<button type="button" class="btn xs ghost" id="provAddModalRefreshScan">↻ 重新检测</button>' +
                  '</div>' +
                '</div>'
              : '<div style="margin-top:6px;display:flex;justify-content:flex-end;">' +
                  '<button type="button" class="btn xs ghost" data-prov-vendor-add-second-local="1">切换 / 添加其他本机账号</button>' +
                '</div>')
            : '';
          loginInner = '<div class="prov-scan-list">' + candRows + exRows + '</div>' + secondSwitchGuideHtml;
        } else {
          loginInner =
            '<div class="prov-scan-empty">' +
              '<div class="prov-scan-empty-title">未检测到 ' + esc(headTitle) + ' 本机登录</div>' +
              guideActionsHtml +
            '</div>';
        }
        const subTitleTag = primaryLoginLine.loginSubtitle ? '<span class="card-meta" style="font-size:11px;">' + esc(primaryLoginLine.loginSubtitle) + '</span>' : '';
        bodyHtml += '<div class="prov-edit-sec" id="provVendorLoginSec">' +
          '<div class="prov-edit-sec-head">' +
            '<strong>本机登录与凭据</strong>' +
            (modeSwitchInlineHtml || subTitleTag || refreshBtn) +
          '</div>' +
          '<div class="prov-scan-box prov-scan-box-flat">' +
            '<div class="prov-scan-head">' +
              '<span class="prov-scan-title">本机已登录账号</span>' +
              ((modeSwitchInlineHtml || subTitleTag) ? refreshBtn : '') +
            '</div>' +
            (provAddModalScanError ? '<div class="prov-scan-err">检测异常：' + esc(provAddModalScanError) + '</div>' : '') +
            loginInner +
          '</div>' +
          '<div class="prov-add-sec-note">本机登录同一时间只能接入一个账号；多账号并行请用 API Key（该产品支持时）。</div>' +
        '</div>';
      }
    } else if (hasKeyMode) {
      // ===== Mode B: API Key 登录 (ONLY API Key primary path) =====
      const selectedKeyLine = apiKeyLines.find((l) => l.pid === provVendorKeyLinePid) || apiKeyLines[0];
      const existingKeyAccts = [];
      for (const l of apiKeyLines) {
        const pObj = extById.get(l.pid);
        if (pObj && Array.isArray(pObj.accounts)) {
          for (const a of pObj.accounts) {
            if (a && a.hasKey) existingKeyAccts.push({ pid: l.pid, aid: a.id, name: provAcctDisplayName(pObj, a), kind: l.kind });
          }
        }
      }
      // Check if a sibling product in the same brand+region already has a saved Key (MiniMax / Z.ai reuse)
      let reusableSibling = null;
      if (!existingKeyAccts.length && Array.isArray(selectedKeyLine.sharedKeySiblings)) {
        for (const sibPid of selectedKeyLine.sharedKeySiblings) {
          const sibP = extById.get(sibPid);
          const sibA = sibP?.accounts?.find((a) => a && a.hasKey);
          if (sibP && sibA) {
            reusableSibling = { pid: sibP.id, aid: sibA.id, name: provAcctDisplayName(sibP, sibA) };
            break;
          }
        }
      }
      const keyTypeToggleHtml = apiKeyLines.length > 1
        ? '<div class="prov-seg" role="group" aria-label="密钥类型">' +
            apiKeyLines.map((l) =>
              '<button type="button" class="prov-seg-btn' + (l.pid === selectedKeyLine.pid ? ' active' : '') + '" data-prov-vendor-key-line="' + esc(l.pid) + '">' +
                esc(l.kind === "订阅套餐" ? "套餐 Key" : "按量 API") +
              '</button>'
            ).join("") +
          '</div>'
        : '';
      const keyUrl = selectedKeyLine.keyUrl || apiKeyLines.find((l) => l.keyUrl)?.keyUrl || "";
      const keyStatusPill = existingKeyAccts.length > 0
        ? '<span class="prov-auth-pill is-ok">已配置 ' + existingKeyAccts.length + ' 个 Key</span>'
        : '<span class="prov-auth-pill">未配置</span>';
      const existingKeysHtml = existingKeyAccts.length > 0
        ? '<div class="prov-vendor-keys-list">' +
            existingKeyAccts.map((k) =>
              '<span class="prov-plan-pill acct-maskable">✓ ' + esc(k.name) +
                ' <button type="button" class="prov-scan-del-btn" data-prov-card-del-acct="' + esc(k.pid) + '" data-prov-card-del-aid="' + esc(k.aid) + '" title="删除该 API Key" style="margin-left:4px;">×</button>' +
              '</span>'
            ).join("") +
          '</div>'
        : '';
      const reuseHtml = reusableSibling
        ? '<div class="prov-reuse-key-bar">' +
            '<span class="card-meta" style="font-size:11.5px;">同区域已保存 Key（' + esc(reusableSibling.name) + '）</span>' +
            '<button type="button" class="btn xs ghost" data-prov-vendor-reuse-key="' + esc(selectedKeyLine.pid) + '" data-prov-reuse-from-pid="' + esc(reusableSibling.pid) + '" data-prov-reuse-from-aid="' + esc(reusableSibling.aid) + '"' + (provVendorKeySubmitting ? ' disabled' : '') + '>使用已保存的 Key</button>' +
          '</div>'
        : '';
      const extraIdsList = Array.isArray(selectedKeyLine.extraIds) ? selectedKeyLine.extraIds : [];
      const extraIdsHtml = extraIdsList.length > 0
        ? '<details class="prov-collapsible-sec">' +
            '<summary>高级 / 团队版（个人用户不用填）</summary>' +
            '<div class="prov-collapsible-body">' +
              (extraIdsList.includes("groupId")
                ? '<label class="prov-extra-field"><span>MiniMax GroupId（可选）</span><input id="provExtraGroupId" type="text" placeholder="仅企业/团队版需要，个人版留空" autocomplete="off" /></label>'
                : '') +
              (extraIdsList.includes("orgId")
                ? '<label class="prov-extra-field"><span>团队组织 ID（可选）</span><input id="provExtraOrgId" type="text" placeholder="仅 Z.ai 团队版需要，个人版留空" autocomplete="off" /></label>'
                : '') +
              (extraIdsList.includes("projectId")
                ? '<label class="prov-extra-field"><span>项目 ID（可选）</span><input id="provExtraProjectId" type="text" placeholder="仅 Z.ai 团队版需要，个人版留空" autocomplete="off" /></label>'
                : '') +
            '</div>' +
          '</details>'
        : '';
      const testResultHtml = (provVendorTestState && provVendorTestState.pid === selectedKeyLine.pid)
        ? '<div class="prov-test-result ' + (provVendorTestState.testing ? '' : (provVendorTestState.ok ? 'is-ok' : 'is-err')) + '">' +
            esc(provVendorTestState.testing ? "正在测试连接…" : ((provVendorTestState.ok ? "✓ " : "✕ ") + provVendorTestState.note)) +
          '</div>'
        : '';
      bodyHtml += '<div class="prov-edit-sec" id="provVendorKeySec">' +
        '<div class="prov-edit-sec-head">' +
          '<strong>API Key</strong>' +
          '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end;">' +
            modeSwitchInlineHtml +
            keyTypeToggleHtml +
            (keyUrl ? '<button type="button" class="prov-getkey-link" data-prov-open-url="' + esc(keyUrl) + '">获取密钥 ↗</button>' : '') +
            keyStatusPill +
          '</div>' +
        '</div>' +
        (selectedKeyLine.endpoint ? '<div class="card-meta" style="font-size:11px;margin-bottom:4px;">端点：<code>' + esc(selectedKeyLine.endpoint) + '</code></div>' : '') +
        reuseHtml +
        existingKeysHtml +
        '<div class="prov-edit-key-row">' +
          provKeyInputHtml("__vendor_key__", "粘贴 " + headTitle + " API Key（名称自动生成）") +
        '</div>' +
        extraIdsHtml +
        testResultHtml +
        '<div class="prov-edit-key-foot is-end" style="gap:8px;">' +
          '<button type="button" class="btn xs ghost" id="provVendorTestKeyBtn" data-prov-vendor-key-pid="' + esc(selectedKeyLine.pid) + '"' + (provVendorTestState?.testing ? ' disabled' : '') + '>' +
            (provVendorTestState?.testing ? '测试中…' : '测试连接') +
          '</button>' +
          '<button type="button" class="btn xs primary" id="provVendorSaveKeyBtn" data-prov-vendor-key-pid="' + esc(selectedKeyLine.pid) + '"' + (provVendorKeySubmitting ? ' disabled' : '') + '>' +
            (provVendorKeySubmitting ? '正在连接…' : '保存并查额度') +
          '</button>' +
        '</div>' +
        (provVendorRegionChoice && provVendorRegionChoice.vendorId === vendor.id
          ? '<div class="prov-region-choice-box">' +
              '<div style="font-size:12px;font-weight:600;">无法自动判定该 Key 所属区域，请选择一次：</div>' +
              '<div style="display:flex;gap:8px;">' +
                provVendorRegionChoice.choices.map((ch) =>
                  '<button type="button" class="btn xs primary" data-prov-vendor-pick-region="' + esc(ch.region) + '">' + esc(ch.label) + '</button>'
                ).join("") +
              '</div>' +
            '</div>'
          : '') +
        (isBailianCn ? provRenderBailianInlineLoginStatusHtml({ showAdoptBtn: false }) : '') +
      '</div>';
    }

    // ===== Unofficial Channel (inside Level 2; each product manages its own switch) =====
    const activeLinesForUnoff = curAuthMode === "account" ? loginLines : apiKeyLines;
    let unofficialLine = activeLinesForUnoff.find((l) => !l.isBuiltin && !l.unavailable && provIsUnofficialToggleable(l.pid, extById.get(l.pid)?.accounts?.[0] || null));
    if (!unofficialLine && pickedLine && !pickedLine.isBuiltin && !pickedLine.unavailable && provIsUnofficialToggleable(pickedLine.pid, extById.get(pickedLine.pid)?.accounts?.[0] || null)) {
      unofficialLine = pickedLine;
    }
    if (unofficialLine) {
      const uProv = extById.get(unofficialLine.pid);
      const uAcct = uProv?.accounts?.find((a) => a.id === uProv.activeAccountId) || uProv?.accounts?.[0] || null;
      const uAid = uAcct?.id || (unofficialLine.pid + "-main");
      const uOn = provIsAccountChannelEnabled(unofficialLine.pid, uAid);
      bodyHtml += provRenderUnofficialRowHtml(unofficialLine.pid, uAid, uOn);
    }

    return '<div class="prov-add-mask" id="provVendorModalMask">' +
      '<div class="prov-add-dialog prov-vendor-dialog prov-vendor-dialog-fixed" role="dialog" aria-modal="true" aria-label="' + esc(headTitle) + '">' +
        '<div class="prov-add-head">' +
          '<div style="display:flex;align-items:center;gap:8px;min-width:0;">' +
            (isDualRegion ? '<button type="button" class="btn xs ghost" id="provVendorBackBtn" aria-label="返回" title="返回产品列表">←</button>' : '') +
            provBrandIconHtml(vendor.iconId, vendor.name, "sm") +
            '<h3 style="margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(headTitle) + '</h3>' +
            (headRegionBadge ? '<span class="prov-region-badge">' + esc(headRegionBadge) + '</span>' : '') +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">' +
            (headUrl && headLabel ? '<button type="button" class="prov-getkey-link prov-add-head-link" data-prov-open-url="' + esc(headUrl) + '">' + esc(headLabel) + ' ↗</button>' : '') +
            '<button type="button" class="btn xs ghost" id="provVendorModalClose" aria-label="关闭">✕</button>' +
          '</div>' +
        '</div>' +
        '<div class="prov-add-body prov-edit-body">' + bodyHtml + '</div>' +
        '<div class="prov-add-foot">' +
          '<span class="card-meta" style="font-size:11.5px;">所有凭据仅存本机钥匙串，不上传</span>' +
          '<button type="button" class="btn xs primary" id="provVendorModalDone">完成</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function provRenderDrawerHtml(extProviders, extraPresets, detectedById, presetIds) {
    if (!provDrawerOpen) return "";
    const extById = new Map(extProviders.map((x) => [x.id, x]));
    const q = String(provDrawerQuery || "").trim().toLowerCase();
    const matchesQ = (name, sub = "", id = "") => !q
      || String(name || "").toLowerCase().includes(q)
      || String(sub || "").toLowerCase().includes(q)
      || String(id || "").toLowerCase().includes(q);

    // Classify strictly by user state (top to bottom):
    // 1. 已添加: every vendor/relay actively shown on the dashboard (subscription OR API Key).
    // 2. 已安装未添加: locally installed/detected agents & tools not yet added to the dashboard.
    // 3. 供应商: remaining unadded official vendors.
    // 4. 中转: remaining unadded third-party relays.
    const addedRows = [];
    const installedUnaddedRows = [];
    const vendorUnaddedRows = [];
    const relayUnaddedRows = [];
    const catalogPids = new Set();
    for (const v of PROV_VENDOR_CATALOG) {
      for (const l of v.lines) catalogPids.add(l.pid);
      const lineStates = v.lines.map((l) => ({ line: l, state: provGetLineState(l, extById, detectedById) }));
      const configuredLines = lineStates.filter((x) => x.state.configured);
      const configuredCount = configuredLines.length;
      const anyDetected = v.lines.some((l) => Boolean(detectedById.get(l.pid)?.detected || detectedById.get(l.pid)?.clientMeta?.installed || detectedById.get(l.pid)?.clientMeta?.loggedIn));
      const searchText = [v.name, v.tag, ...v.lines.map((l) => l.name)].join(" ");
      if (!matchesQ(v.name, searchText, v.id)) continue;

      if (configuredCount > 0) {
        const statusText = configuredCount === 1
          ? (configuredLines[0].line.name + " · " + configuredLines[0].state.statusText)
          : ("已添加 " + configuredCount + " 条产品线");
        addedRows.push({
          id: v.id, name: v.name, iconId: v.iconId, tag: v.tag,
          status: statusText, statusOk: true, configured: true,
          vendorId: v.id, category: v.category,
        });
        continue;
      }

      const row = {
        id: v.id, name: v.name, iconId: v.iconId, tag: v.tag,
        status: anyDetected ? "已安装 · 未添加" : "未添加",
        statusOk: false, configured: false,
        category: v.category,
      };
      if (anyDetected) {
        installedUnaddedRows.push(row);
      } else if (v.category === "relay") {
        relayUnaddedRows.push(row);
      } else {
        vendorUnaddedRows.push(row);
      }
    }
    // User-added custom relays: active with key goes to 已添加, otherwise stays in 中转
    for (const p of extProviders) {
      if (!p?.id || catalogPids.has(p.id) || PROV_MODAL_EXCLUDED_IDS.has(p.id) || presetIds.has(p.id)) continue;
      if (!matchesQ(p.name, "中转", p.id)) continue;
      const hasReal = provHasRealAccountData(p);
      const isAdded = Boolean(p.enabled !== false && hasReal);
      const row = {
        id: p.id, name: p.name || p.id, iconId: p.id, tag: "中转",
        status: isAdded ? "已填 Key" : "未添加", statusOk: isAdded, configured: isAdded,
        vendorId: p.id, category: "relay", isCustom: true,
      };
      if (isAdded) addedRows.push(row);
      else relayUnaddedRows.push(row);
    }

    const enabledCount = extProviders.filter((p) => p?.enabled && p.adapter !== "unavailable").length
      + (provIsBuiltinVisible("builtin_antigravity") ? 1 : 0)
      + (provIsBuiltinVisible("builtin_gemini_app") ? 1 : 0);

    const renderSubRow = (r) =>
      '<button type="button" class="prov-mgr-item is-on" data-prov-open-vendor="' + esc(r.vendorId || r.id) + '" title="' + esc(r.name + (r.status ? (" · " + r.status) : "")) + '">' +
        provBrandIconHtml(r.iconId, r.name, "sm") +
        '<span class="prov-mgr-item-name">' + esc(r.name) + '</span>' +
        '<span class="prov-mgr-dot is-ok" aria-hidden="true"></span>' +
        (r.isCustom ? '<span class="prov-chip-del" data-prov-del="' + esc(r.id) + '" data-stop-vendor="1" title="删除自定义中转">×</span>' : '') +
      '</button>';

    const renderVendorRow = (r) =>
      '<button type="button" class="prov-mgr-item' + (r.configured ? ' is-on' : '') + '" data-prov-open-vendor="' + esc(r.id) + '" title="' + esc(r.name + " · " + r.tag + " · " + r.status) + '">' +
        provBrandIconHtml(r.iconId, r.name, "sm") +
        '<span class="prov-mgr-item-name">' + esc(r.name) + '</span>' +
        (r.configured ? '<span class="prov-mgr-dot is-ok" aria-hidden="true"></span>' : '') +
        (r.isCustom ? '<span class="prov-chip-del" data-prov-del="' + esc(r.id) + '" data-stop-vendor="1" title="删除自定义中转">×</span>' : '') +
      '</button>';

    const renderInstalledSplitRows = (inst, uninst) => {
      const merged = inst.concat(uninst);
      if (!merged.length) return "";
      return '<div class="prov-mgr-grid">' + merged.map(renderVendorRow).join("") + '</div>';
    };

    const scanBarHtml = provScanStatus
      ? ('<div class="prov-drawer-scan-bar is-' + esc(provScanStatus.kind) + '">' +
          (provScanStatus.kind === "loading"
            ? '<span class="mcp-spin-icon" aria-hidden="true"></span>'
            : '<span class="ink-dot ' + (provScanStatus.kind === "ok" ? "ok" : "danger") + '" aria-hidden="true"></span>') +
          '<span>' + esc(provScanStatus.text) + '</span>' +
        '</div>')
      : "";

    const combinedDiscoveryHtml = (() => {
      const impItems = provImportPanelActive && Array.isArray(provImportableItems)
        ? provImportableItems.filter((it) => !it.alreadyHasKey && !provIgnoredImports.has(it.importId))
        : [];
      // Discovery filter rules:
      // 1. Exclude non-official proxy/relay configs (status === "proxy") and discontinued accounts (status === "discontinued").
      // 2. Separate directly connectable accounts from OS-encrypted local credentials (status === "encrypted_local").
      const cands = provVisibleDiscoveryCandidates(provDiscovery);
      if (!impItems.length && !cands.length) return "";
      const parts = [];
      if (impItems.length) {
        const impCount = impItems.filter((it) => provImportSelected.has(it.importId)).length;
        const rowsHtml = impItems.map((it) => {
          const chk = provImportSelected.has(it.importId);
          const expKey = "imp:" + it.importId;
          const isOpen = provDiscExpandedSet.has(expKey);
          return '<div class="prov-disc-item' + (isOpen ? ' is-open' : '') + '">' +
            '<div class="prov-disc-row" data-prov-disc-toggle="' + esc(expKey) + '" title="点击展开详情">' +
              '<label class="prov-disc-check" data-stop-toggle="1"><input type="checkbox" data-prov-imp-chk="' + esc(it.importId) + '"' + (chk ? ' checked' : '') + ' /></label>' +
              provBrandIconHtml(it.providerId, it.providerName, "xs") +
              '<div class="prov-disc-line">' +
                '<strong>' + esc(it.providerName) + '</strong>' +
                '<span class="prov-disc-meta-mono">····' + esc(it.keyLast4) + '</span>' +
                '<span class="prov-disc-meta-trunc">' + esc(it.sourceTool) + (it.model ? (' · ' + esc(it.model)) : '') + '</span>' +
              '</div>' +
              '<span class="prov-disc-caret" aria-hidden="true">▸</span>' +
              '<div class="prov-disc-row-acts" data-stop-toggle="1">' +
                '<button type="button" class="btn xs ghost" data-prov-imp-ignore="' + esc(it.importId) + '" title="忽略后不再提示，点击右上角「重新扫描」可恢复">忽略</button>' +
              '</div>' +
            '</div>' +
            '<div class="prov-disc-detail">' +
              '<div>来源：' + esc(it.sourceTool) + '（' + esc(it.sourceFile) + '）' + (it.model ? (' · 模型：' + esc(it.model)) : '') + ' · 直接进系统钥匙串，不回显原文</div>' +
            '</div>' +
          '</div>';
        }).join("");
        parts.push(
          '<div class="prov-disc-head">' +
            '<div class="prov-disc-title">从本机配置导入 Key (' + impItems.length + ')</div>' +
            '<div class="prov-disc-actions">' +
              '<button type="button" class="btn xs primary" id="provImportSubmitBtn"' + (impCount ? '' : ' disabled') + '>导入所选 (' + impCount + ')</button>' +
            '</div>' +
          '</div>' +
          '<div class="prov-disc-list">' + rowsHtml + '</div>'
        );
      }
      if (cands.length) {
        const directCands = cands.filter((c) => c.status !== "encrypted_local");
        const encryptedCands = cands.filter((c) => c.status === "encrypted_local");
        const selCount = cands.filter((c) => provDiscoverySelected.has(c.candidateId)).length;
        const statusBadge = (st) => {
          if (st === "ok") return '<span class="prov-auth-pill is-ok"><span class="ink-dot ok"></span>已登录</span>';
          if (st === "encrypted_local") return '<span class="prov-auth-pill is-warn"><span class="ink-dot warn"></span>需手动同步</span>';
          if (st === "expired") return '<span class="prov-auth-pill is-danger"><span class="ink-dot danger"></span>已过期</span>';
          if (st === "changed") return '<span class="prov-auth-pill is-warn"><span class="ink-dot warn"></span>已变更</span>';
          return '<span class="prov-auth-pill"><span class="ink-dot"></span>待确认</span>';
        };
        const renderCandRow = (c) => {
          const checked = provDiscoverySelected.has(c.candidateId);
          const expKey = "cand:" + c.candidateId;
          const isOpen = provDiscExpandedSet.has(expKey);
          return '<div class="prov-disc-item' + (isOpen ? ' is-open' : '') + '">' +
            '<div class="prov-disc-row" data-prov-disc-toggle="' + esc(expKey) + '" title="点击展开详情">' +
              '<label class="prov-disc-check" data-stop-toggle="1">' +
                '<input type="checkbox" data-prov-disc-chk="' + esc(c.candidateId) + '"' + (checked ? ' checked' : '') + ' />' +
              '</label>' +
              provBrandIconHtml(c.providerId, c.providerName, "xs") +
              '<div class="prov-disc-line">' +
                '<strong>' + esc(c.sourceTool || c.providerName) + '</strong>' +
                '<span class="prov-disc-meta-mono">' + provMaskHtml(c.identityLabel) + '</span>' +
                statusBadge(c.status) +
              '</div>' +
              '<span class="prov-disc-caret" aria-hidden="true">▸</span>' +
              '<div class="prov-disc-row-acts" data-stop-toggle="1">' +
                '<button type="button" class="btn xs ghost" data-prov-disc-ignore="' + esc(c.candidateId) + '" title="忽略后不再提示，点击右上角「重新扫描」可恢复">忽略</button>' +
              '</div>' +
            '</div>' +
            '<div class="prov-disc-detail">' +
              '<div>' + (c.plan ? ('档位：' + esc(c.plan) + ' · ') : '') + esc(c.statusNote || ("来自 " + (c.slotRef || c.sourceTool))) + '</div>' +
              (c.status === "changed"
                ? '<div class="prov-disc-detail-acts"><button type="button" class="btn xs" data-prov-disc-update="' + esc(c.candidateId) + '">更新原账号</button></div>'
                : '') +
            '</div>' +
          '</div>';
        };
        const groupsHtml = [
          directCands.length
            ? '<div class="prov-disc-list">' + directCands.map(renderCandRow).join("") + '</div>'
            : "",
          encryptedCands.length
            ? '<div class="prov-disc-subhead">凭据加密 · 需手动同步或配 Key (' + encryptedCands.length + ')</div>' +
              '<div class="prov-disc-list">' + encryptedCands.map(renderCandRow).join("") + '</div>'
            : "",
        ].filter(Boolean).join("");
        parts.push(
          '<div class="prov-disc-head">' +
            '<div class="prov-disc-title">发现本机已登录账号 · 待确认 (' + cands.length + ')</div>' +
            '<div class="prov-disc-actions">' +
              '<button type="button" class="btn xs primary" id="provDiscConfirmBtn"' + (selCount ? '' : ' disabled') + '>添加所选 (' + selCount + ')</button>' +
              '<button type="button" class="btn xs ghost" id="provDiscIgnoreAllBtn">全部忽略</button>' +
            '</div>' +
          '</div>' +
          groupsHtml
        );
      }
      return '<div class="prov-disc-card">' + parts.join('<div class="prov-disc-sep"></div>') + '</div>';
    })();

    const drawerSettingsHtml = (() => {
      const autoDiscOn = Boolean(provDiscoverySettings?.enabled !== false);
      const refSec = Math.round(Number(state?.settings?.quota_refresh_interval_sec || provQuotaRefreshSecUi)) || 180;
      const refOn = state?.settings?.quota_refresh_enabled !== undefined
        ? Boolean(state.settings.quota_refresh_enabled)
        : Boolean(provQuotaRefreshEnabledUi);
      const chItems = Array.isArray(provChannelSwitches?.items) ? provChannelSwitches.items : [];
      const chEnabledCnt = chItems.filter((x) => x.enabled).length;
      const chTotalCnt = chItems.length;
      const enabledProviders = (provCfg?.providers || []).filter((p) => p && p.enabled);
      const panelIds = new Set(["muse", "workbuddy", "workbuddy-intl"]);
      const unofficialIds = PROV_UNOFFICIAL_IDS;
      const enabledPanelNames = [...new Set(enabledProviders.filter((p) => panelIds.has(p.id) || p.adapter === "muse_app").map((p) => p.name))];
      const enabledUnoffNames = [...new Set(enabledProviders.filter((p) => unofficialIds.has(p.id) && !panelIds.has(p.id)).map((p) => p.name))];
      const unoffBase = "Claude Code、Codex、GitHub Copilot、Cursor、Command Code、SuperGrok、OpenCode Zen、Windsurf、GLM / Kimi / MiniMax 套餐线";
      const panelBase = "Muse（个人版）、WorkBuddy";
      return '<div class="prov-drawer-sec" id="provDrawerSettingsZone">' +
        '<div class="prov-disc-card prov-drawer-compact-settings">' +
          '<div class="prov-drawer-set-item">' +
            '<div class="prov-drawer-set-row">' +
              '<button type="button" class="prov-drawer-set-toggle" id="provDrawerToggleAutoDisc" aria-expanded="' + (provDrawerExpandAutoDisc ? 'true' : 'false') + '">' +
                '<span class="prov-drawer-set-caret" aria-hidden="true">' + (provDrawerExpandAutoDisc ? '▾' : '▸') + '</span>' +
                '<span>自动发现</span>' +
              '</button>' +
              '<label class="hig-switch" aria-label="开启自动发现本机已登录账号">' +
                '<input id="chkProvDrawerAutoDiscover" type="checkbox"' + (autoDiscOn ? ' checked' : '') + ' />' +
                '<span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>' +
              '</label>' +
            '</div>' +
            '<div class="prov-drawer-set-detail"' + (provDrawerExpandAutoDisc ? '' : ' hidden') + '>' +
              '<div>只读本机工具的登录文件/系统钥匙串，引用凭据查额度；绝不上传、不落盘复制、不记日志，不读取浏览器 Cookie。首次发现需用户确认。</div>' +
              '<div style="margin-top:3px;">非官方通道已开启 <strong>' + chEnabledCnt + '/' + chTotalCnt + '</strong>（在各模型编辑弹窗内单独开关，默认关闭）。</div>' +
            '</div>' +
          '</div>' +
          '<div class="prov-drawer-set-sep"></div>' +
          '<div class="prov-drawer-set-item">' +
            '<div class="prov-drawer-set-row">' +
              '<button type="button" class="prov-drawer-set-toggle" id="provDrawerToggleRefresh" aria-expanded="' + (provDrawerExpandRefresh ? 'true' : 'false') + '">' +
                '<span class="prov-drawer-set-caret" aria-hidden="true">' + (provDrawerExpandRefresh ? '▾' : '▸') + '</span>' +
                '<span>刷新频率</span>' +
              '</button>' +
              '<div class="prov-drawer-set-controls">' +
                '<input id="inpProvDrawerRefreshSec" class="prov-drawer-sec-input" type="number" min="30" max="3600" step="10" value="' + esc(refSec) + '" aria-label="额度自动刷新间隔（秒）"' + (refOn ? '' : ' disabled') + ' />' +
                '<span class="prov-drawer-sec-unit">秒</span>' +
                '<label class="hig-switch" aria-label="开启额度自动刷新">' +
                  '<input id="chkProvDrawerRefreshEnabled" type="checkbox"' + (refOn ? ' checked' : '') + ' />' +
                  '<span class="hig-switch-track"><span class="hig-switch-thumb"></span></span>' +
                '</label>' +
              '</div>' +
            '</div>' +
            '<div class="prov-drawer-set-detail"' + (provDrawerExpandRefresh ? '' : ' hidden') + '>' +
                '<div>· <strong>1 倍（每 ' + esc(refSec) + ' 秒 · 官方 API Key）</strong>：DeepSeek、Kimi/MiniMax/智谱/千问 API、Grok/xAI、OpenRouter、SiliconFlow、Vercel AI Gateway、AiHubMix、302.AI、ModelScope、百炼官方 CLI。</div>' +
                '<div style="margin-top:3px;">· <strong>2 倍（每 ' + esc(refSec * 2) + ' 秒 · 非官方内部/套餐接口）</strong>：' + esc(unoffBase) + (enabledUnoffNames.length ? ('；当前已启用：' + esc(enabledUnoffNames.join("、"))) : '') + '。</div>' +
                '<div style="margin-top:3px;">· <strong>5 倍（每 ' + esc(refSec * 5) + ' 秒 · 面板同步 AX，不抢前台）</strong>：' + esc(panelBase) + (enabledPanelNames.length ? ('；当前已启用：' + esc(enabledPanelNames.join("、"))) : '') + '。</div>' +
                '<div style="margin-top:3px;">默认 180 秒（范围 30–3600 秒）；手动刷新不受倍率限制。</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';
    })();

    const dynamicRemindHtml = (() => {
      if (!detectedById.size) return "";
      const reminds = [];
      const zcodeDet = detectedById.get("zcode") || detectedById.get("zhipu-coding") || detectedById.get("zhipu");
      const zcodeDiscHit = Array.isArray(provDiscovery?.candidates) && provDiscovery.candidates.some((c) => c?.brand === "zcode" || c?.providerId === "zcode" || c?.sourceTool === "ZCode");
      const zcodeInstalled = Boolean(
        zcodeDet?.detected ||
        zcodeDet?.clientMeta?.installed ||
        zcodeDet?.clientMeta?.loggedIn ||
        extById.get("zcode")?.enabled ||
        zcodeDiscHit
      );
      if (!zcodeInstalled && !provDismissedReminds.has("zcode") && (extById.get("zhipu")?.enabled || extById.get("zhipu-coding")?.enabled)) {
        reminds.push({ id: "zcode", text: PROV_APP_DOWNLOADS.zcode.remindText, url: PROV_APP_DOWNLOADS.zcode.url });
      }
      for (const pid of ["cursor", "workbuddy", "muse"]) {
        const p = extById.get(pid);
        const det = detectedById.get(pid);
        const installed = Boolean(det?.detected || det?.clientMeta?.installed || det?.clientMeta?.loggedIn);
        if (p?.enabled && !installed && !provDismissedReminds.has(pid) && PROV_APP_DOWNLOADS[pid]) {
          reminds.push({ id: pid, text: PROV_APP_DOWNLOADS[pid].remindText, url: PROV_APP_DOWNLOADS[pid].url });
        }
      }
      if (!reminds.length) return "";
      return reminds.map((r) =>
        '<div class="prov-remind-bar">' +
          '<span class="prov-remind-text">' + esc(r.text) + '</span>' +
          '<button type="button" class="btn xs ghost" data-prov-open-url="' + esc(r.url) + '">官网下载 ↗</button>' +
          '<button type="button" class="btn xs ghost prov-remind-close" data-prov-dismiss-remind="' + esc(r.id) + '" aria-label="关闭提醒">✕</button>' +
        '</div>'
      ).join("");
    })();

    return '<div class="prov-drawer-mask" id="provDrawerMask"></div>' +
      '<aside class="prov-drawer" role="dialog" aria-label="管理模型">' +
        '<div class="prov-drawer-head">' +
          '<h3>管理模型</h3>' +
          '<div class="prov-drawer-head-actions">' +
            '<button type="button" class="btn xs" id="provDetectConfigBtn" title="手动扫描本机配置文件中可导入的 API Key">检测配置</button>' +
            '<button type="button" class="btn xs primary" id="provScanBtn"' + (provScanLoading ? ' disabled' : '') + ' title="增量检测本机新增或变更的登录账号（已接入账号不重复扫描）">' +
              (provScanLoading ? '<span class="mcp-spin-icon" aria-hidden="true"></span>检测中…' : '↻ 检测新账号') +
            '</button>' +
            '<button type="button" class="btn xs ghost" id="provDrawerClose" aria-label="关闭">✕</button>' +
          '</div>' +
        '</div>' +
        '<div class="prov-drawer-body">' +
          '<input id="provDrawerSearch" class="prov-add-search" type="search" autocapitalize="off" autocorrect="off" autocomplete="off" spellcheck="false" value="' + esc(provDrawerQuery) + '" placeholder="搜索厂商或产品线，如 智谱、Kimi、MiniMax、千问、OpenRouter…" />' +
          scanBarHtml +
          dynamicRemindHtml +
          '<div id="provDrawerDiscZone">' + combinedDiscoveryHtml + '</div>' +
          '<div class="prov-drawer-sec">' +
            '<h4>已添加 · ' + addedRows.length + '</h4>' +
            (addedRows.length
              ? '<div class="prov-mgr-grid">' + addedRows.map(renderSubRow).join("") + '</div>'
              : '<div class="prov-drawer-sec-note">暂无已添加的模型</div>') +
          '</div>' +
          (installedUnaddedRows.length
            ? '<div class="prov-drawer-sec">' +
                '<h4>已安装未添加 · ' + installedUnaddedRows.length + '</h4>' +
                '<div class="prov-mgr-grid">' + installedUnaddedRows.map(renderVendorRow).join("") + '</div>' +
              '</div>'
            : '') +
          (vendorUnaddedRows.length
            ? '<div class="prov-drawer-sec">' +
                '<h4>供应商 · ' + vendorUnaddedRows.length + '</h4>' +
                '<div class="prov-mgr-grid">' + vendorUnaddedRows.map(renderVendorRow).join("") + '</div>' +
              '</div>'
            : '') +
          (relayUnaddedRows.length
            ? '<div class="prov-drawer-sec">' +
                '<h4>中转 · ' + relayUnaddedRows.length + '</h4>' +
                '<div class="prov-mgr-grid">' + relayUnaddedRows.map(renderVendorRow).join("") + '</div>' +
              '</div>'
            : '') +
          drawerSettingsHtml +
          '<div class="prov-drawer-ticket-hint">' +
            '<span>未收录的 AI 工具？前往</span>' +
            '<button type="button" class="prov-link-btn" id="provRequestToolBtn">设置 → 反馈 / 提交工单</button>' +
            '<span>申请适配</span>' +
          '</div>' +
        '</div>' +
        '<div class="prov-drawer-foot">' +
          '<button type="button" class="btn xs primary" id="provDrawerDone" style="margin-left:auto;">完成（' + enabledCount + '）</button>' +
        '</div>' +
      '</aside>';
  }

  function provRenderDiscoveryZoneHtml() {
    // Magpie flow: scan & discover automatically -> user checks & confirms -> quota card appears
    const cands = provVisibleDiscoveryCandidates(provDiscovery);
    if (!cands.length) return "";
    const selCount = cands.filter((c) => provDiscoverySelected.has(c.candidateId)).length;
    const statusBadge = (st) => {
      if (st === "ok") return '<span class="prov-auth-pill is-ok"><span class="ink-dot ok"></span>已登录</span>';
      if (st === "expired") return '<span class="prov-auth-pill is-danger"><span class="ink-dot danger"></span>已过期</span>';
      if (st === "discontinued") return '<span class="prov-auth-pill"><span class="ink-dot"></span>已停用</span>';
      if (st === "proxy") return '<span class="prov-auth-pill is-warn"><span class="ink-dot warn"></span>代理</span>';
      if (st === "changed") return '<span class="prov-auth-pill is-warn"><span class="ink-dot warn"></span>已变更</span>';
      return '<span class="prov-auth-pill"><span class="ink-dot"></span>待确认</span>';
    };
    return '<div class="prov-disc-card">' +
      '<div class="prov-disc-head">' +
        '<div class="prov-disc-title">发现本机已登录账号 · 待确认 (' + cands.length + ')</div>' +
        '<div class="prov-disc-actions">' +
          '<button type="button" class="btn xs primary" id="provDiscConfirmBtn"' + (selCount ? '' : ' disabled') + '>添加所选 (' + selCount + ')</button>' +
          '<button type="button" class="btn xs ghost" id="provDiscIgnoreAllBtn">全部忽略</button>' +
        '</div>' +
      '</div>' +
      '<div class="prov-disc-list">' +
        cands.map((c) => {
          const checked = provDiscoverySelected.has(c.candidateId);
          const expKey = "cand:" + c.candidateId;
          const isOpen = provDiscExpandedSet.has(expKey);
          return '<div class="prov-disc-item' + (isOpen ? ' is-open' : '') + '">' +
            '<div class="prov-disc-row" data-prov-disc-toggle="' + esc(expKey) + '" title="点击展开详情">' +
              '<label class="prov-disc-check" data-stop-toggle="1">' +
                '<input type="checkbox" data-prov-disc-chk="' + esc(c.candidateId) + '"' + (checked ? ' checked' : '') + ' />' +
              '</label>' +
              provBrandIconHtml(c.providerId, c.providerName, "xs") +
              '<div class="prov-disc-line">' +
                '<strong>' + esc(c.sourceTool || c.providerName) + '</strong>' +
                '<span class="prov-disc-meta-mono">' + provMaskHtml(c.identityLabel) + '</span>' +
                statusBadge(c.status) +
              '</div>' +
              '<span class="prov-disc-caret" aria-hidden="true">▸</span>' +
              '<div class="prov-disc-row-acts" data-stop-toggle="1">' +
                '<button type="button" class="btn xs ghost" data-prov-disc-ignore="' + esc(c.candidateId) + '" title="忽略后不再提示，点击右上角「重新扫描」可恢复">忽略</button>' +
              '</div>' +
            '</div>' +
            '<div class="prov-disc-detail">' +
              '<div>' + (c.plan ? ('档位：' + esc(c.plan) + ' · ') : '') + esc(c.statusNote || ("来自 " + (c.slotRef || c.sourceTool))) + '</div>' +
              (c.status === "changed"
                ? '<div class="prov-disc-detail-acts"><button type="button" class="btn xs" data-prov-disc-update="' + esc(c.candidateId) + '">更新原账号</button></div>'
                : '') +
            '</div>' +
          '</div>';
        }).join("") +
      '</div>' +
    '</div>';
  }

  // Collapsible settings rows ("自动发现" / "刷新频率"): the whole row is the click target.
  // A single click reveals the detail, a double click folds it; the switch and the number
  // input keep their own behaviour. Toggling happens in place (no re-render) so the browser
  // can still pair the two clicks of a double-click on the same element.
  function provApplySetExpand(toggleId, expand) {
    const btn = document.getElementById(toggleId);
    if (!btn) return;
    const item = btn.closest(".prov-drawer-set-item");
    const detail = item?.querySelector(".prov-drawer-set-detail");
    btn.setAttribute("aria-expanded", expand ? "true" : "false");
    const caret = btn.querySelector(".prov-drawer-set-caret");
    if (caret) caret.textContent = expand ? "▾" : "▸";
    if (detail) detail.hidden = !expand;
    if (expand) {
      requestAnimationFrame(() => { item?.scrollIntoView({ block: "nearest" }); });
    }
  }

  function provBindSetRow(toggleId, getExpanded, setExpanded) {
    const btn = document.getElementById(toggleId);
    const row = btn?.closest(".prov-drawer-set-row");
    if (!btn || !row) return;
    const isControl = (ev) => Boolean(ev.target?.closest?.(".hig-switch, .prov-drawer-sec-input"));
    row.addEventListener("click", (ev) => {
      if (isControl(ev) || getExpanded()) return;
      setExpanded(true);
      provApplySetExpand(toggleId, true);
    });
    row.addEventListener("dblclick", (ev) => {
      if (isControl(ev) || !getExpanded()) return;
      setExpanded(false);
      provApplySetExpand(toggleId, false);
    });
    // Keyboard activation (Enter / Space) fires a click with detail 0 and has no double-click: toggle instead.
    btn.addEventListener("click", (ev) => {
      if (ev.detail !== 0) return;
      ev.stopPropagation();
      const next = !getExpanded();
      setExpanded(next);
      provApplySetExpand(toggleId, next);
    });
  }

  function provRender() {
    if (provDrawerClosing) return;
    const root = provRoot(); if (!root || !provCfg) return;
    if (root.style.display === "none") root.style.display = "block";
    const extProviders = provExternalProviders();
    const enabled = extProviders.filter(p => p.enabled);
    const detectedList = Array.isArray(provCfg.detected) ? provCfg.detected : [];
    const detectedById = new Map(detectedList.map(d => [d.id, d]));
    const presets = (Array.isArray(provCfg.presets) ? provCfg.presets : []).filter(pr => pr.id !== "gemini");
    const extraPresets = Array.isArray(provCfg.extraPresets) ? provCfg.extraPresets : [];
    const presetIds = new Set([...presets.map(pr => pr.id), ...extraPresets.map(pr => pr.id)]);
    const vaultLabel = provCfg.vaultBackend === "keychain" ? "macOS 钥匙串" : "独立凭证 (0600)";

    const builtinCards = provBuildBuiltinCards();
    const groupedItems = provGroupEnabledForView(builtinCards, enabled);
    const totalModels = groupedItems.length;
    const foldOpenAttr = provGetFoldOpen() ? " open" : "";

    let html =
      '<details class="quota-section-fold" data-quota-fold="providers"' + foldOpenAttr + '>' +
        '<summary class="quota-section-head">' +
          '<span class="quota-section-fold-title"><span class="fold-caret" aria-hidden="true">▸</span><span>模型额度总览</span></span>' +
        '</summary>' +
        '<div class="quota-section-fold-body">';

    const pendingDiscCount = provVisibleDiscoveryCandidates(provDiscovery).length;
    provSyncHeaderManageBtn(pendingDiscCount);
    // Unified macOS-style single-baseline toolbar (28px uniform height, logical grouping)
    html += '<div class="prov-toolbar">' +
      '<div class="prov-toolbar-left">' +
        '<span class="card-meta">' + (provLastRefreshAt ? ("更新于 " + esc(provFormatLocalHm(new Date(provLastRefreshAt).toISOString()))) : (totalModels + " 个模型")) + '</span>' +
      '</div>' +
      '<div class="prov-toolbar-right">' +
        '<div class="prov-seg" role="group" aria-label="视图切换">' +
          '<button type="button" class="prov-seg-btn' + (provViewMode === "cards" ? " active" : "") + '" data-prov-view="cards">卡片</button>' +
          '<button type="button" class="prov-seg-btn' + (provViewMode === "table" ? " active" : "") + '" data-prov-view="table">表格</button>' +
        '</div>' +
        '<div class="prov-seg" role="group" aria-label="展开形态">' +
          '<button type="button" class="prov-seg-btn' + (provCardStyle === "rings" ? " active" : "") + '" data-prov-style="rings" title="折叠为 Magpie 环形圈（点击单卡可展开进度条）">环形</button>' +
          '<button type="button" class="prov-seg-btn' + (provCardStyle === "bars" ? " active" : "") + '" data-prov-style="bars" title="全部展开为进度条与走势图">进度条</button>' +
        '</div>' +
        '<div class="prov-seg" role="group" aria-label="走势范围">' +
          '<button type="button" class="prov-seg-btn' + (provTrendRange === "cycle" ? " active" : "") + '" data-prov-trend="cycle">本周期</button>' +
          '<button type="button" class="prov-seg-btn' + (provTrendRange === "7d" ? " active" : "") + '" data-prov-trend="7d">7天</button>' +
          '<button type="button" class="prov-seg-btn' + (provTrendRange === "30d" ? " active" : "") + '" data-prov-trend="30d">30天</button>' +
        '</div>' +
        '<span class="prov-tb-sep" aria-hidden="true"></span>' +
        '<button type="button" class="prov-tb-btn' + (provMaskAccounts ? " is-active" : "") + '" id="provMaskBtn" title="隐藏邮箱与账号名">账号打码</button>' +
        '<button type="button" class="prov-manage-btn' + (provDrawerOpen ? " is-active" : "") + (pendingDiscCount > 0 ? " has-pending" : "") + '" id="provDrawerBtn" title="' + esc(pendingDiscCount > 0 ? ("管理模型（发现 " + pendingDiscCount + " 个未添加的本机已登录账号）") : "管理与添加模型额度") + '" aria-label="管理模型">' +
          '<span>管理模型</span>' +
          '<span id="provDrawerBadge" class="header-manage-badge" style="' + (pendingDiscCount > 0 ? "display:inline-block;" : "display:none;") + '" aria-hidden="true"></span>' +
        '</button>' +
        '<button type="button" class="prov-tb-btn is-icon' + (provManualRefreshing ? " is-spinning" : "") + '" id="provRefreshAllBtn"' + (provManualRefreshing ? " disabled" : "") + ' title="立即刷新全部模型额度（刷新中禁用防重复点）" aria-label="立即刷新全部模型额度">↻</button>' +
      '</div>' +
    '</div>';

    const orderedItems = provSortItems(groupedItems);

    if (orderedItems.length) {
      if (provViewMode === "table") {
        const tableFlat = orderedItems.map((entry) =>
          entry.kind === "brand"
            ? { id: entry.id, kind: "ext", data: provActiveLedgerForBrand(entry), brandCtx: { brandDef: entry.brandDef, ledgers: entry.ledgers, dragId: entry.id } }
            : entry
        );
        html += provRenderTableHtml(tableFlat, vaultLabel);
      } else {
        // Row-aligned 2-column CSS grid (expanded cards drop down in place within their column, no full-span or drawer)
        const allCardsHtml = orderedItems.map((entry) => {
          if (entry.kind === "builtin") return provRenderBuiltinCardHtml(entry.data);
          if (entry.kind === "brand") {
            const activeLedger = provActiveLedgerForBrand(entry);
            return activeLedger ? provRenderCardHtml(activeLedger, vaultLabel, { brandDef: entry.brandDef, ledgers: entry.ledgers, dragId: entry.id }) : "";
          }
          return provRenderCardHtml(entry.data, vaultLabel);
        }).filter(Boolean);
        const gridModeCls = provCardStyle === "rings" ? " is-ring-grid" : "";
        html += '<div class="prov-masonry-2col' + gridModeCls + '">' +
          allCardsHtml.join("") +
        '</div>';
      }
    } else {
      html += '<div class="prov-empty-card" id="provEmptyAdd">＋ 添加外部模型（DeepSeek / OpenCode Go / Claude / Codex / Muse…）</div>';
    }

    html += '</div></details>';
    // Preserve scroll positions across full innerHTML rebuild so expanding/clicking lower cards never jumps to top
    const prevRootHeight = root.offsetHeight || 0;
    const prevWinScrollX = typeof window.scrollX === "number" ? window.scrollX : 0;
    const prevWinScrollY = typeof window.scrollY === "number" ? window.scrollY : 0;
    const savedScrolls = [];
    for (let anc = root.parentElement; anc; anc = anc.parentElement) {
      if (anc.scrollTop > 0 || anc.scrollLeft > 0 || anc.scrollHeight > anc.clientHeight + 2) {
        savedScrolls.push([anc, anc.scrollTop, anc.scrollLeft]);
      }
    }
    if (prevRootHeight > 0) root.style.minHeight = prevRootHeight + "px";
    root.innerHTML = html;
    const restoreScrolls = () => {
      for (const [el, top, left] of savedScrolls) {
        if (el && el.isConnected) {
          if (el.scrollTop !== top) el.scrollTop = top;
          if (el.scrollLeft !== left) el.scrollLeft = left;
        }
      }
      if ((prevWinScrollY > 0 || prevWinScrollX > 0) && typeof window.scrollTo === "function" && (window.scrollY !== prevWinScrollY || window.scrollX !== prevWinScrollX)) {
        window.scrollTo(prevWinScrollX, prevWinScrollY);
      }
    };
    restoreScrolls();
    const releaseMinHeight = () => {
      restoreScrolls();
      if (root.style) root.style.minHeight = "";
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(releaseMinHeight);
    else releaseMinHeight();

    // Mount drawer in a document.body portal so it always floats above the sticky topbar
    let portal = document.getElementById("provDrawerPortal");
    if (!portal) {
      portal = document.createElement("div");
      portal.id = "provDrawerPortal";
      document.body.appendChild(portal);
    }
    const prevDrawerBody = portal.querySelector(".prov-drawer-body");
    const prevDrawerScrollTop = provDrawerOpen && prevDrawerBody ? prevDrawerBody.scrollTop : null;
    portal.innerHTML =
      '<div id="provDrawerLayer">' + provRenderDrawerHtml(extProviders, extraPresets, detectedById, presetIds) + '</div>' +
      '<div id="provDetailDrawerLayer">' + provRenderDetailDrawerHtml() + '</div>' +
      '<div id="provModalLayer">' +
        provRenderVendorModalHtml(extProviders, extraPresets, detectedById) +
        provRenderAddModalHtml(extProviders, extraPresets) +
        provRenderEditModalHtml(extProviders, extraPresets) +
        provRenderAlertModalHtml(extProviders, extraPresets) +
      '</div>';
    if (provDrawerOpen && provDrawerScrollToSettings) {
      provDrawerScrollToSettings = false;
      requestAnimationFrame(() => {
        portal.querySelector("#provDrawerSettingsZone")?.scrollIntoView({ behavior: "smooth", block: "end" });
      });
    } else if (provDrawerOpen && provDrawerScrollToDiscovery) {
      provDrawerScrollToDiscovery = false;
      requestAnimationFrame(() => {
        portal.querySelector("#provDrawerDiscZone")?.scrollIntoView({ behavior: "smooth", block: "end" });
      });
    } else if (provDrawerOpen && prevDrawerScrollTop !== null) {
      const nextDrawerBody = portal.querySelector(".prov-drawer-body");
      if (nextDrawerBody) nextDrawerBody.scrollTop = prevDrawerScrollTop;
    }
    provHideLegacy();
    setTimeout(provHideLegacy, 800);

    // Bindings
    const provFoldEl = root.querySelector('details[data-quota-fold="providers"]');
    if (provFoldEl) {
      const provSummaryEl = provFoldEl.querySelector(":scope > summary");
      if (provSummaryEl) {
        provSummaryEl.addEventListener("click", () => {
          // Capture intended post-click state synchronously (immune to WKWebView async/spurious toggle events)
          provSetFoldOpen(!provFoldEl.open);
        });
      }
    }

    const loadImportableConfigs = async ({ manual = false } = {}) => {
      if (!manual) return;
      provImportPanelActive = true;
      const btn = document.getElementById("provDetectConfigBtn");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "检测中…";
      }
      try {
        provIgnoredImports.clear();
        provSaveIgnoredImports();
        const [impRes, discRes] = await Promise.all([
          api("/api/cooperation/providers/importable-configs"),
          api("/api/cooperation/providers/discovery-settings", {
            method: "POST",
            body: JSON.stringify({ resetIgnored: true, skipImportable: true }),
          }).catch(() => null),
        ]);
        if (discRes?.discovery) provApplyDiscoveryPayload(discRes.discovery, discRes.settings);
        provImportableItems = Array.isArray(impRes?.items) ? impRes.items : [];
        provImportSelected.clear();
        let activeImpCnt = 0;
        for (const it of provImportableItems) {
          if (!it.alreadyHasKey && !provIgnoredImports.has(it.importId)) {
            provImportSelected.add(it.importId);
            activeImpCnt += 1;
          }
        }
        const visibleCands = (provDiscovery?.enabled && Array.isArray(provDiscovery.candidates))
          ? provDiscovery.candidates.filter((c) => c && c.status !== "proxy" && c.status !== "discontinued")
          : [];
        const totalFound = activeImpCnt + visibleCands.length;
        if (totalFound > 0) {
          provDrawerScrollToDiscovery = true;
          const parts = [];
          if (activeImpCnt > 0) parts.push(activeImpCnt + " 条配置 Key");
          if (visibleCands.length > 0) parts.push(visibleCands.length + " 个已登录账号");
          toast("✓ 检测到 " + parts.join("、"));
        } else {
          provImportPanelActive = false;
          toast("未检测到新的配置 Key 或待确认账号");
        }
      } catch (err) {
        provImportableItems = [];
        provImportPanelActive = false;
        toast("检测配置失败：" + (err?.message || err));
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = "检测配置";
        }
      }
      provRender();
    };
    const openDrawer = () => {
      provDrawerOpen = true;
      provScanStatus = null;
      provOpenMenuPid = "";
      provImportableItems = null;
      provImportPanelActive = false;
      provRender();
      provRefreshDrawerChannelState();
    };
    const closeDrawer = () => {
      if (provDrawerClosing || !provDrawerOpen) return;
      const drawerEl = portal.querySelector(".prov-drawer");
      const maskEl = portal.querySelector("#provDrawerMask");
      const targetBtn = document.getElementById("provDrawerBtn") || document.getElementById("provEmptyAdd");
      const reduceMotion = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      let canvasEl = null;
      let rafId = 0;
      const finishClose = (withCatchPulse = false) => {
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        if (canvasEl && canvasEl.parentNode) canvasEl.parentNode.removeChild(canvasEl);
        canvasEl = null;
        provDrawerClosing = false;
        provDrawerOpen = false;
        provRender();
        if (withCatchPulse) {
          const freshBtn = document.getElementById("provDrawerBtn") || document.getElementById("provEmptyAdd");
          if (freshBtn) {
            freshBtn.classList.remove("prov-drawer-btn-catch");
            void freshBtn.offsetWidth;
            freshBtn.classList.add("prov-drawer-btn-catch");
            setTimeout(() => freshBtn.classList.remove("prov-drawer-btn-catch"), 520);
          }
        }
      };
      if (!drawerEl || !targetBtn || reduceMotion) {
        finishClose(false);
        return;
      }
      const dr = drawerEl.getBoundingClientRect();
      const br = targetBtn.getBoundingClientRect();
      if (!dr.width || !dr.height || !br.width || !br.height) {
        finishClose(false);
        return;
      }
      provDrawerClosing = true;
      drawerEl.classList.add("is-closing");
      if (maskEl) maskEl.classList.add("is-closing");

      const tx = br.left + br.width / 2;
      const ty = br.top + br.height / 2;
      const dx = tx - (dr.left + dr.width / 2);
      const dy = ty - (dr.top + dr.height / 2);

      // 1) Dissolve the solid drawer surface into the sandstorm gust
      try {
        if (typeof drawerEl.animate === "function") {
          drawerEl.animate([
            {
              offset: 0,
              transform: "translate3d(0px, 0px, 0) scale(1, 1) skewX(0deg)",
              opacity: 1,
              filter: "blur(0px)",
            },
            {
              offset: 0.45,
              transform: "translate3d(" + (dx * 0.14).toFixed(1) + "px, " + (dy * 0.10).toFixed(1) + "px, 0) scale(0.92, 0.94) skewX(-3deg)",
              opacity: 0.55,
              filter: "blur(3px)",
            },
            {
              offset: 1,
              transform: "translate3d(" + (dx * 0.34).toFixed(1) + "px, " + (dy * 0.28).toFixed(1) + "px, 0) scale(0.72, 0.78) skewX(-6deg)",
              opacity: 0,
              filter: "blur(10px)",
            },
          ], {
            duration: 340,
            easing: "cubic-bezier(0.4, 0, 0.6, 1)",
            fill: "forwards",
          });
        } else {
          drawerEl.style.opacity = "0";
        }
      } catch {}

      // 2) Full-viewport high-DPI sandstorm vortex canvas sucking grains into #provDrawerBtn
      const vw = window.innerWidth || document.documentElement.clientWidth || 1200;
      const vh = window.innerHeight || document.documentElement.clientHeight || 800;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvasEl = document.createElement("canvas");
      canvasEl.className = "prov-sandstorm-canvas";
      canvasEl.width = Math.max(1, Math.round(vw * dpr));
      canvasEl.height = Math.max(1, Math.round(vh * dpr));
      canvasEl.style.width = vw + "px";
      canvasEl.style.height = vh + "px";
      document.body.appendChild(canvasEl);
      const ctx = canvasEl.getContext("2d");
      if (!ctx) {
        setTimeout(() => finishClose(true), 340);
        return;
      }
      ctx.scale(dpr, dpr);

      const palette = [
        "rgba(31, 41, 55, ",     // ink charcoal
        "rgba(75, 85, 99, ",     // slate dust
        "rgba(148, 134, 112, ",  // warm sand
        "rgba(184, 169, 146, ",  // fine paper sand
        "rgba(100, 116, 139, ",  // cool dust
        "rgba(37, 99, 235, ",    // subtle accent spark
      ];
      const particles = [];
      const count = 260;
      for (let i = 0; i < count; i++) {
        const rx = dr.left + Math.random() * dr.width;
        const ry = dr.top + Math.random() * dr.height;
        const nx = (rx - dr.left) / Math.max(1, dr.width); // 0 = left edge, 1 = right edge
        const ny = (ry - dr.top) / Math.max(1, dr.height);
        // Erosion wave sweeps from left/bottom inward toward the button
        const delay = Math.round((1 - nx) * 95 + ny * 65 + Math.random() * 55);
        const dur = 390 + Math.random() * 190;
        const swirlDir = (Math.random() < 0.72) ? 1 : -1;
        const swirlAmp = (28 + Math.random() * 78) * swirlDir;
        const windX = -(18 + Math.random() * 42);
        const windY = (Math.random() - 0.5) * 44;
        const colorIdx = i % 19 === 0 ? 5 : (i % 5);
        particles.push({
          sx: rx,
          sy: ry,
          px: rx,
          py: ry,
          delay,
          dur,
          swirlAmp,
          swirlFreq: 1.6 + Math.random() * 1.4,
          windX,
          windY,
          size: 1.3 + Math.random() * 2.5,
          alpha: 0.42 + Math.random() * 0.48,
          color: palette[colorIdx],
        });
      }

      const startTs = performance.now();
      const maxTotalMs = 680;
      let done = false;
      let pulsedEarly = false;
      const safeFinish = () => {
        if (done) return;
        done = true;
        finishClose(true);
      };
      const safetyTimer = setTimeout(safeFinish, maxTotalMs + 120);

      const tick = (now) => {
        if (done) return;
        const elapsed = now - startTs;
        ctx.clearRect(0, 0, vw, vh);

        // Subtle glowing suction halo at the target button during peak absorption
        if (elapsed > 260 && elapsed < 640) {
          const hp = Math.sin(((elapsed - 260) / 380) * Math.PI);
          const grad = ctx.createRadialGradient(tx, ty, 2, tx, ty, 36 + hp * 16);
          grad.addColorStop(0, "rgba(31, 41, 55, " + (0.16 * hp).toFixed(3) + ")");
          grad.addColorStop(0.55, "rgba(184, 169, 146, " + (0.10 * hp).toFixed(3) + ")");
          grad.addColorStop(1, "rgba(184, 169, 146, 0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(tx, ty, 52, 0, Math.PI * 2);
          ctx.fill();
        }

        if (!pulsedEarly && elapsed >= 470) {
          pulsedEarly = true;
          targetBtn.classList.remove("prov-drawer-btn-catch");
          void targetBtn.offsetWidth;
          targetBtn.classList.add("prov-drawer-btn-catch");
        }

        let activeCount = 0;
        for (let i = 0; i < particles.length; i++) {
          const p = particles[i];
          const tRaw = (elapsed - p.delay) / p.dur;
          if (tRaw < 0) {
            activeCount++;
            continue;
          }
          if (tRaw >= 1) continue;
          activeCount++;

          // Accelerating vortex pull (ease-in-out cubic biased toward strong suction at the end)
          const t = tRaw;
          const easePull = t < 0.35
            ? (t / 0.35) * 0.16
            : (0.16 + 0.84 * Math.pow((t - 0.35) / 0.65, 2.15));

          // Gust lift peaks early then collapses cleanly to 0 at target
          const gustEnv = Math.sin(t * Math.PI) * (1 - t);
          const bx = p.sx + (tx - p.sx) * easePull + p.windX * gustEnv;
          const by = p.sy + (ty - p.sy) * easePull + p.windY * gustEnv;

          // Swirling perpendicular vortex offset that tightens into a funnel as t -> 1
          const vx = tx - p.sx;
          const vy = ty - p.sy;
          const vLen = Math.hypot(vx, vy) || 1;
          const perpX = -vy / vLen;
          const perpY = vx / vLen;
          const funnelEnv = Math.sin(t * Math.PI) * Math.pow(1 - t, 0.75);
          const swirlWave = Math.sin(t * Math.PI * p.swirlFreq) * p.swirlAmp * funnelEnv;

          const x = bx + perpX * swirlWave;
          const y = by + perpY * swirlWave;

          // Fade in as grain lifts off, stay crisp in storm, vanish right into button center
          const aIn = Math.min(1, t / 0.14);
          const aOut = t > 0.84 ? Math.max(0, (1 - t) / 0.16) : 1;
          const alpha = p.alpha * aIn * aOut;
          const curSize = Math.max(0.7, p.size * (1 - t * 0.55));

          // Motion-blur dust streak from previous frame to current frame
          if (t > 0.04) {
            ctx.strokeStyle = p.color + (alpha * 0.52).toFixed(3) + ")";
            ctx.lineWidth = curSize * 0.85;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(p.px, p.py);
            ctx.lineTo(x, y);
            ctx.stroke();
          }

          ctx.fillStyle = p.color + alpha.toFixed(3) + ")";
          ctx.beginPath();
          ctx.arc(x, y, curSize * 0.65, 0, Math.PI * 2);
          ctx.fill();

          p.px = x;
          p.py = y;
        }

        if (activeCount === 0 || elapsed >= maxTotalMs) {
          clearTimeout(safetyTimer);
          safeFinish();
          return;
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    };
    const headerDrawerBtn = document.getElementById("provDrawerBtn");
    if (headerDrawerBtn) headerDrawerBtn.onclick = openDrawer;
    // #provEmptyAdd is handled by root delegation above.
    document.getElementById("provDrawerMask")?.addEventListener("click", closeDrawer);
    document.getElementById("provDrawerClose")?.addEventListener("click", closeDrawer);
    provBindSetRow("provDrawerToggleAutoDisc", () => provDrawerExpandAutoDisc, (v) => { provDrawerExpandAutoDisc = v; });
    provBindSetRow("provDrawerToggleRefresh", () => provDrawerExpandRefresh, (v) => { provDrawerExpandRefresh = v; });
    portal.querySelectorAll("[data-prov-dismiss-remind]").forEach((btn) => {
      btn.addEventListener("click", () => {
        provDismissRemind(btn.dataset.provDismissRemind);
        provRender();
      });
    });
    document.getElementById("chkProvDrawerAutoDiscover")?.addEventListener("change", async (e) => {
      const on = Boolean(e.target.checked);
      provDiscoverySettings = { ...(provDiscoverySettings || {}), enabled: on };
      if (typeof window.__gcSaveAutoDiscoverySetting === "function") {
        await window.__gcSaveAutoDiscoverySetting(on);
      } else {
        try {
          const res = await api("/api/cooperation/providers/discovery-settings", {
            method: "POST",
            body: JSON.stringify({ enabled: on }),
          });
          if (res?.settings) provDiscoverySettings = res.settings;
          if (res?.discovery) provDiscovery = res.discovery;
          toast(on ? "✓ 已开启自动发现本机已登录账号" : "已关闭自动发现（手动添加仍可用）");
        } catch (err) {
          e.target.checked = !on;
          provDiscoverySettings = { ...(provDiscoverySettings || {}), enabled: !on };
          toast("保存自动发现开关失败：" + (err?.message || err));
        }
      }
      provRender();
    });
    const saveDrawerRefresh = async () => {
      const inp = document.getElementById("inpProvDrawerRefreshSec");
      const chk = document.getElementById("chkProvDrawerRefreshEnabled");
      let sec = Math.round(Number(inp?.value));
      if (!Number.isFinite(sec) || sec < 30 || sec > 3600) {
        sec = 180;
        if (inp) inp.value = "180";
      }
      const on = chk ? Boolean(chk.checked) : true;
      provQuotaRefreshSecUi = sec;
      provQuotaRefreshEnabledUi = on;
      if (typeof window.__gcSaveQuotaRefreshSetting === "function") {
        await window.__gcSaveQuotaRefreshSetting(sec, on);
      } else {
        window.__gcSetQuotaRefreshInterval?.(on ? sec : 0);
        try {
          await api("/api/cooperation/settings", {
            method: "POST",
            body: JSON.stringify({ quota_refresh_interval_sec: sec, quota_refresh_enabled: on }),
          });
          if (state?.settings) { state.settings.quota_refresh_interval_sec = sec; state.settings.quota_refresh_enabled = on; }
          toast(on ? ("✓ 额度自动刷新已设为每 " + sec + " 秒") : "已关闭额度自动刷新（手动刷新仍可用）");
        } catch (err) {
          toast("保存刷新设置失败：" + (err?.message || err));
        }
      }
      provRender();
    };
    document.getElementById("inpProvDrawerRefreshSec")?.addEventListener("change", saveDrawerRefresh);
    document.getElementById("chkProvDrawerRefreshEnabled")?.addEventListener("change", saveDrawerRefresh);
    document.getElementById("provDrawerDone")?.addEventListener("click", closeDrawer);
    document.getElementById("provDetectConfigBtn")?.addEventListener("click", () => {
      loadImportableConfigs({ manual: true });
    });
    document.getElementById("provScanBtn")?.addEventListener("click", async () => {
      provImportPanelActive = false;
      provImportableItems = null;
      provScanLocalSoftware();
    });
    const openAddModal = (presetObj = null) => {
      if (!presetObj) provDrawerOpen = false;
      provAddModalOpen = true;
      provAddModalSubmitting = false;
      provAddModalRegionChoice = null;
      provAddModalQuery = "";
      if (presetObj) {
        provAddModalPreset = presetObj;
        provAddModalAuthMode = provAuthCapFor(presetObj).def;
        provAddModalStep = 2;
      } else {
        provAddModalPreset = null;
        provAddModalStep = 1;
      }
      provRender();
      if (provAddModalStep === 2) {
        const focusTarget = provAddModalAuthMode === "api_key"
          ? portal.querySelector('[data-prov-key-input="__modal__"]')
          : portal.querySelector("#provAddModalLabel");
        focusTarget?.focus();
      } else {
        portal.querySelector("#provAddModalSearch")?.focus();
      }
    };
    const closeAddModal = () => {
      provAddModalOpen = false;
      provAddModalSubmitting = false;
      provAddModalRegionChoice = null;
      provRender();
    };
    document.getElementById("provOpenAddModalBtn")?.addEventListener("click", () => openAddModal(null));
    document.getElementById("provAddModalClose")?.addEventListener("click", closeAddModal);
    document.getElementById("provAddModalCancel")?.addEventListener("click", closeAddModal);
    document.getElementById("provAddModalMask")?.addEventListener("click", (ev) => {
      if (ev.target && ev.target.id === "provAddModalMask") closeAddModal();
    });
    document.getElementById("provModalGoImport")?.addEventListener("click", () => {
      provAddModalOpen = false;
      openDrawer();
    });
    const searchInp = document.getElementById("provAddModalSearch");
    if (searchInp) {
      searchInp.addEventListener("input", () => {
        const pos = searchInp.selectionStart || searchInp.value.length;
        provAddModalQuery = searchInp.value;
        provRender();
        const nextInp = document.getElementById("provAddModalSearch");
        if (nextInp) {
          nextInp.focus();
          try { nextInp.setSelectionRange(pos, pos); } catch {}
        }
      });
    }
    portal.querySelectorAll("[data-prov-open-url]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const url = btn.dataset.provOpenUrl;
        if (!url) return;
        if (window.webkit?.messageHandlers?.openExternalUrl) {
          window.webkit.messageHandlers.openExternalUrl.postMessage({ url });
        } else {
          window.open(url, "_blank", "noopener");
        }
      };
    });
    portal.querySelectorAll("[data-prov-modal-pick]").forEach((btn) => {
      btn.onclick = () => {
        const pid = btn.dataset.provModalPick;
        const vMeta = provFindVendorLineMeta(pid);
        provAddModalOpen = false;
        if (vMeta?.vendor?.id) {
          provVendorModalId = vMeta.vendor.id;
          provVendorKeyLinePid = "";
          provVendorRegionChoice = null;
          provRender();
          if (vMeta.vendor.id === "bailian") provRefreshBailianCliStatus();
          else {
            const firstLogin = vMeta.vendor.lines?.find((l) => !l.isBuiltin && !l.unavailable && l.authMode === "account");
            if (firstLogin) provModalRefreshScan({ id: firstLogin.pid, name: vMeta.vendor.name }, { silent: true });
          }
          return;
        }
        const found = [...extProviders, ...extraPresets].find((x) => x && x.id === pid);
        if (!found) return;
        provVendorModalId = found.id;
        provVendorKeyLinePid = "";
        provVendorRegionChoice = null;
        provRender();
      };
    });
    const goBackStep1 = () => {
      provAddModalOpen = false;
      provAddModalPreset = null;
      provAddModalStep = 1;
      if (provDrawerOpen) provRender(); else openDrawer();
    };
    document.getElementById("provAddModalBackFoot")?.addEventListener("click", goBackStep1);
    portal.querySelectorAll("[data-prov-toggle-key-vis]").forEach((b) => {
      b.onclick = (ev) => {
        ev.preventDefault();
        const wrap = b.closest(".prov-key-input-wrap");
        const inp = wrap?.querySelector("input[data-prov-key-input]");
        if (!inp) return;
        const showing = inp.type === "text";
        inp.type = showing ? "password" : "text";
        b.innerHTML = showing ? PROV_ICO_EYE_SVG : PROV_ICO_EYE_OFF_SVG;
        b.classList.toggle("is-showing", !showing);
        inp.focus();
      };
    });
    portal.querySelectorAll("[data-prov-modal-brand-region]").forEach((b) => {
      b.onclick = () => {
        const nextPid = String(b.dataset.provModalBrandRegion || "").trim();
        if (!nextPid || !provAddModalPreset) return;
        const bDef = provFindBrandDef(nextPid);
        if (!bDef) return;
        const isIntl = nextPid === bDef.intl?.providerId;
        const slot = isIntl ? bDef.intl : bDef.cn;
        const nextCap = provAuthCapFor({ id: nextPid });
        const existingProv = provExternalProviders().find((x) => x.id === nextPid) || null;
        const nextName = existingProv?.name || (slot?.tabLabel ? (bDef.name + " · " + slot.badgeLabel) : bDef.name);
        provAddModalPreset = {
          ...provAddModalPreset,
          id: nextPid,
          brand: bDef.brand,
          region: isIntl ? "intl" : "cn",
          name: nextName,
          baseUrl: slot?.baseUrl || existingProv?.baseUrl || provAddModalPreset.baseUrl || "",
          modeLabel: nextCap.modeLabel || provAddModalPreset.modeLabel,
        };
        const allowedModes = Array.isArray(nextCap.modes) && nextCap.modes.length ? nextCap.modes : ["api_key"];
        if (!allowedModes.includes(provAddModalAuthMode)) {
          provAddModalAuthMode = nextCap.defaultMode || allowedModes[0];
        }
        provAddModalRegionChoice = null;
        provAddModalScanError = "";
        provRender();
        if (provAddModalAuthMode === "account") {
          provModalRefreshScan(provAddModalPreset, { silent: true });
        } else {
          portal.querySelector('[data-prov-key-input="__modal__"]')?.focus();
        }
      };
    });
    portal.querySelectorAll("[data-prov-modal-auth]").forEach((b) => {
      b.onclick = () => {
        const mode = b.dataset.provModalAuth;
        if (mode !== "account" && mode !== "api_key") return;
        provAddModalAuthMode = mode;
        provAddModalScanError = "";
        provRender();
        if (mode === "api_key") {
          portal.querySelector('[data-prov-key-input="__modal__"]')?.focus();
        } else if (provAddModalPreset) {
          provModalRefreshScan(provAddModalPreset, { silent: true });
        }
      };
    });
    document.getElementById("provAddModalRefreshScan")?.addEventListener("click", () => {
      if (provVendorModalId) {
        const vDef = PROV_VENDOR_CATALOG.find((v) => v.id === provVendorModalId);
        const firstLogin = vDef?.lines?.find((l) => !l.isBuiltin && !l.unavailable && l.authMode === "account");
        if (firstLogin) provModalRefreshScan({ id: firstLogin.pid, name: vDef.name }, { silent: false });
      } else if (provEditModalPid) {
        const curP = provResolveProviderForPanel(provEditModalPid);
        if (curP) provModalRefreshScan(curP, { silent: false });
      } else if (provAddModalPreset) {
        provModalRefreshScan(provAddModalPreset, { silent: false });
      }
    });
    portal.querySelectorAll("[data-prov-modal-cand]").forEach((chk) => {
      chk.onchange = () => {
        const cid = chk.dataset.provModalCand;
        if (!cid) return;
        if (chk.checked) provAddModalSelectedCands.add(cid);
        else provAddModalSelectedCands.delete(cid);
        provRender();
      };
    });
    portal.querySelectorAll("[data-prov-copy-cmd]").forEach((btn) => {
      btn.onclick = async () => {
        const cmd = btn.dataset.provCopyCmd || "";
        if (!cmd) return;
        try {
          await navigator.clipboard.writeText(cmd);
          toast("✓ 已复制登录命令：" + cmd);
        } catch {
          toast("请在终端执行：" + cmd);
        }
      };
    });
    // [data-prov-open-app] is handled by root delegation above.
    const submitQuickAddKey = async (explicitRegion = "") => {
      if (!provAddModalPreset || provAddModalSubmitting) return;
      const sel = provAddModalPreset;
      const cap = provAuthCapFor(sel);
      const curMode = cap.modes.includes(provAddModalAuthMode) ? provAddModalAuthMode : cap.def;
      const isKeyMode = curMode === "api_key";
      const key = explicitRegion && provAddModalRegionChoice?.key
        ? provAddModalRegionChoice.key
        : (portal.querySelector('[data-prov-key-input="__modal__"]')?.value || "").trim();
      const label = explicitRegion && provAddModalRegionChoice?.label !== undefined
        ? provAddModalRegionChoice.label
        : (portal.querySelector("#provAddModalLabel")?.value || "").trim();
      if (isKeyMode && !key) {
        toast("请粘贴 API Key");
        portal.querySelector('[data-prov-key-input="__modal__"]')?.focus();
        return;
      }
      if (!isKeyMode) {
        const matched = provModalMatchDiscovery(sel);
        const selectable = matched.candidates.filter((c) => c.status !== "discontinued");
        const picked = selectable.filter((c) => provAddModalSelectedCands.has(c.candidateId));
        if (!picked.length && matched.existing.length > 0) {
          const targetPid = matched.existing[0].providerId || sel.id;
          const targetAcctId = matched.existing[0].accountId || "";
          const targetProv = provCfg?.providers?.find((x) => x.id === targetPid);
          let needSave = false;
          if (targetProv) {
            if (!targetProv.enabled) {
              targetProv.enabled = true;
              needSave = true;
            }
            if (targetAcctId && targetProv.activeAccountId !== targetAcctId && (targetProv.accounts || []).some((a) => a.id === targetAcctId)) {
              targetProv.activeAccountId = targetAcctId;
              needSave = true;
            }
          }
          const bDef = provFindBrandDef(sel.brand || targetPid);
          if (bDef) {
            provBrandActiveTab[bDef.brand] = targetPid;
            provSaveBrandTabs();
          }
          provExpandedOverrides.set(targetPid, true);
          provAddModalOpen = false;
          provDrawerOpen = false;
          if (needSave) {
            await provSave();
          } else {
            provRender();
          }
          await provFetchOne(targetPid, true);
          toast("✓ 已接入并展示 " + sel.name + " 额度");
          return;
        }
        if (!picked.length) {
          toast("未检测到本机登录账号，请先去登录后点击「刷新检测」");
          return;
        }
        provAddModalSubmitting = true;
        provRender();
        try {
          const hasChanged = picked.some((c) => c.status === "changed");
          const r = await api("/api/cooperation/providers/confirm-discovered", {
            method: "POST",
            body: JSON.stringify({
              candidateIds: picked.map((c) => c.candidateId),
              mode: hasChanged ? "update" : "add",
            }),
          });
          if (r?.config) provCfg = r.config;
          if (r?.discovery) provDiscovery = r.discovery;
          const addedPids = [...new Set((r?.added || []).map((x) => x.providerId).filter((x) => x && x !== "gemini"))];
          const primaryPid = addedPids[0] || picked[0].providerId || sel.id;
          const bDef = provFindBrandDef(sel.brand || primaryPid);
          if (bDef) {
            provBrandActiveTab[bDef.brand] = primaryPid;
            provSaveBrandTabs();
          }
          provExpandedOverrides.set(primaryPid, true);
          provAddModalOpen = false;
          provAddModalSubmitting = false;
          provAddModalRegionChoice = null;
          provAddModalSelectedCands = new Set();
          provSaveLocalCache();
          provRender();
          for (const ap of addedPids) {
            await provFetchOne(ap, true);
          }
          toast("✓ 已自动接入 " + picked.length + " 个本机登录账号");
          if (typeof window.__gcRefreshQuotaAlertPanel === "function") window.__gcRefreshQuotaAlertPanel();
        } catch (err) {
          provAddModalSubmitting = false;
          toast("接入失败：" + (err?.message || err));
          provRender();
        }
        return;
      }
      provAddModalSubmitting = true;
      provRender();
      try {
        const bDef = provFindBrandDef(sel.brand || sel.id);
        const payload = {
          providerId: sel.id,
          ...(bDef ? { brand: bDef.brand } : {}),
          ...(explicitRegion ? { region: explicitRegion } : {}),
          key,
          label,
        };
        const r = await api("/api/cooperation/providers/quick-add-key", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        if (r && r.needsRegionChoice && Array.isArray(r.choices)) {
          provAddModalSubmitting = false;
          provAddModalRegionChoice = {
            brand: r.brand,
            brandName: r.brandName || sel.name,
            choices: r.choices,
            key,
            label,
          };
          provRender();
          return;
        }
        const finalPid = r?.providerId || sel.id;
        if (r?.config) provCfg = r.config;
        if (r?.snapshot && r?.accountId) provSnapCache[finalPid + ":" + r.accountId] = r.snapshot;
        if (Array.isArray(r?.history) && r?.accountId) provHistCache[finalPid + ":" + r.accountId] = r.history;
        if (bDef) {
          provBrandActiveTab[bDef.brand] = finalPid;
          provSaveBrandTabs();
        }
        provExpandedOverrides.set(finalPid, true);
        provAddModalOpen = false;
        provAddModalSubmitting = false;
        provAddModalRegionChoice = null;
        provSaveLocalCache();
        toast("✓ 已添加 " + sel.name + " 并查询额度");
        provRender();
        if (typeof window.__gcRefreshQuotaAlertPanel === "function") window.__gcRefreshQuotaAlertPanel();
      } catch (err) {
        provAddModalSubmitting = false;
        toast("添加失败：" + (err?.message || err));
        provRender();
      }
    };
    document.getElementById("provAddModalSubmit")?.addEventListener("click", () => submitQuickAddKey(""));
    portal.querySelectorAll("[data-prov-modal-pick-region]").forEach((btn) => {
      btn.onclick = () => submitQuickAddKey(btn.dataset.provModalPickRegion || "");
    });
    portal.querySelectorAll("[data-prov-disc-toggle]").forEach((row) => {
      row.addEventListener("click", (ev) => {
        if (ev.target && ev.target.closest?.('[data-stop-toggle="1"]')) return;
        const key = row.dataset.provDiscToggle;
        if (!key) return;
        const item = row.closest(".prov-disc-item");
        const willOpen = !provDiscExpandedSet.has(key);
        if (willOpen) provDiscExpandedSet.add(key); else provDiscExpandedSet.delete(key);
        if (item) item.classList.toggle("is-open", willOpen);
      });
    });
    portal.querySelectorAll("[data-prov-imp-chk]").forEach((chk) => {
      chk.onchange = () => {
        const id = chk.dataset.provImpChk;
        if (chk.checked) provImportSelected.add(id); else provImportSelected.delete(id);
        const btn = document.getElementById("provImportSubmitBtn");
        if (btn) {
          btn.disabled = provImportSelected.size === 0;
          btn.textContent = "导入所选 (" + provImportSelected.size + ")";
        }
      };
    });
    portal.querySelectorAll("[data-prov-imp-ignore]").forEach((b) => {
      b.onclick = async () => {
        const id = b.dataset.provImpIgnore;
        if (!id) return;
        provImportSelected.delete(id);
        provIgnoredImports.add(id);
        provSaveIgnoredImports();
        try {
          const res = await api("/api/cooperation/providers/discovery-settings", {
            method: "POST",
            body: JSON.stringify({ ignoreFingerprint: id }),
          });
          provImportableItems = Array.isArray(res?.importable)
            ? res.importable
            : (Array.isArray(provImportableItems) ? provImportableItems.filter((x) => x.importId !== id) : []);
          provApplyDiscoveryPayload(res?.discovery, res?.settings);
          provRender();
        } catch {
          provRender();
        }
      };
    });
    document.getElementById("provImportSubmitBtn")?.addEventListener("click", async () => {
      const ids = [...provImportSelected];
      if (!ids.length) return;
      try {
        const r = await api("/api/cooperation/providers/import-configs", {
          method: "POST",
          body: JSON.stringify({ importIds: ids }),
        });
        if (r?.config) provCfg = r.config;
        if (r?.snapshots) Object.assign(provSnapCache, r.snapshots);
        provImportableItems = Array.isArray(r?.importable) ? r.importable : [];
        provImportSelected.clear();
        provSaveLocalCache();
        toast("✓ 已导入 " + (r?.importedCount || ids.length) + " 项配置到钥匙串");
        provRender();
        if (typeof window.__gcRefreshQuotaAlertPanel === "function") window.__gcRefreshQuotaAlertPanel();
      } catch (err) {
        toast("导入失败：" + (err?.message || err));
      }
    });

    // Discovery confirmation bindings (inside Manage Models drawer portal)
    portal.querySelectorAll("[data-prov-disc-chk]").forEach((chk) => {
      chk.onchange = () => {
        const cid = chk.dataset.provDiscChk;
        if (chk.checked) provDiscoverySelected.add(cid); else provDiscoverySelected.delete(cid);
        const btn = document.getElementById("provDiscConfirmBtn");
        if (btn) {
          btn.disabled = provDiscoverySelected.size === 0;
          btn.textContent = "添加所选 (" + provDiscoverySelected.size + ")";
        }
      };
    });
    document.getElementById("provDiscConfirmBtn")?.addEventListener("click", async () => {
      const ids = [...provDiscoverySelected];
      if (!ids.length) return;
      try {
        const r = await api("/api/cooperation/providers/confirm-discovered", {
          method: "POST",
          body: JSON.stringify({ candidateIds: ids, mode: "add" }),
        });
        if (r?.config) provCfg = r.config;
        if (r?.snapshots) Object.assign(provSnapCache, r.snapshots);
        provApplyDiscoveryPayload(r?.discovery, null);
        provSaveLocalCache();
        toast("✓ 已添加 " + (r?.addedCount || ids.length) + " 个账号并刷新额度");
        provRender();
        if (typeof window.__gcRefreshQuotaAlertPanel === "function") window.__gcRefreshQuotaAlertPanel();
      } catch (err) {
        toast("添加失败：" + (err?.message || err));
      }
    });
    portal.querySelectorAll("[data-prov-disc-update]").forEach((b) => {
      b.onclick = async () => {
        const cid = b.dataset.provDiscUpdate;
        try {
          const r = await api("/api/cooperation/providers/confirm-discovered", {
            method: "POST",
            body: JSON.stringify({ candidateIds: [cid], mode: "update" }),
          });
          if (r?.config) provCfg = r.config;
          if (r?.snapshots) Object.assign(provSnapCache, r.snapshots);
          provApplyDiscoveryPayload(r?.discovery, null);
          provSaveLocalCache();
          toast("✓ 已更新账号绑定并刷新额度");
          provRender();
        } catch (err) {
          toast("更新失败：" + (err?.message || err));
        }
      };
    });
    portal.querySelectorAll("[data-prov-disc-ignore]").forEach((b) => {
      b.onclick = async () => {
        const cid = b.dataset.provDiscIgnore;
        try {
          const res = await api("/api/cooperation/providers/discovery-settings", {
            method: "POST",
            body: JSON.stringify({ ignoreFingerprint: cid }),
          });
          provApplyDiscoveryPayload(res?.discovery, res?.settings);
          provRender();
        } catch {}
      };
    });
    document.getElementById("provDiscIgnoreAllBtn")?.addEventListener("click", async () => {
      const allIds = (provDiscovery?.candidates || []).map((c) => c.candidateId);
      const impIds = (Array.isArray(provImportableItems) ? provImportableItems : [])
        .filter((it) => !it.alreadyHasKey)
        .map((it) => it.importId);
      for (const id of impIds) provIgnoredImports.add(id);
      if (impIds.length) provSaveIgnoredImports();
      const combinedIds = [...allIds, ...impIds];
      if (!combinedIds.length) return;
      try {
        const res = await api("/api/cooperation/providers/discovery-settings", {
          method: "POST",
          body: JSON.stringify({ ignoreFingerprints: combinedIds }),
        });
        provApplyDiscoveryPayload(res?.discovery, res?.settings);
        toast("已忽略并记住不再提示（点击右上角「重新扫描」可恢复）");
        provRender();
      } catch {}
    });
        portal.querySelector("#provDrawerResetIgnoredBtn")?.addEventListener("click", async () => {
      try {
        const res = await api("/api/cooperation/providers/discovery-settings", {
          method: "POST",
          body: JSON.stringify({ resetIgnored: true }),
        });
        provApplyDiscoveryPayload(res?.discovery, res?.settings);
        provDrawerScrollToDiscovery = true;
        toast("✓ 已恢复被忽略的候选账号");
        provRender();
      } catch (err) {
        toast("恢复失败：" + (err?.message || err));
      }
    });
    // Toolbar, view/style/trend/mask/refresh, brand-tab, table-toggle, wake, and edit-modal close/switch
    // handlers are delegated at document root above for zero-drop reliability across re-renders.
    portal.querySelectorAll("[data-prov-edit-auth]").forEach((b) => {
      b.onclick = () => {
        const mode = b.dataset.provEditAuth;
        if (mode !== "account" && mode !== "api_key") return;
        provEditModalAuthMode = mode;
        provAddModalScanError = "";
        provEditModalRegionChoice = null;
        provRender();
        if (mode === "api_key") {
          requestAnimationFrame(() => portal.querySelector('[data-prov-key-input="__edit__"]')?.focus());
        } else if (provEditModalPid) {
          const curP = provResolveProviderForPanel(provEditModalPid);
          if (curP) provModalRefreshScan(curP, { silent: true });
        }
      };
    });
    const submitUnifiedAccountPanel = async (explicitRegion = "") => {
      if (!provEditModalPid || provEditModalSubmitting) return;
      const p = provResolveProviderForPanel(provEditModalPid);
      if (!p) return;
      const cap = provAuthCapFor(p);
      const modes = Array.isArray(cap.modes) && cap.modes.length ? cap.modes : ["api_key"];
      const curMode = modes.includes(provEditModalAuthMode) ? provEditModalAuthMode : (cap.def || modes[0]);
      const isKeyMode = curMode === "api_key";
      const retAfter = provEditModalReturn;

      if (!isKeyMode) {
        const matched = provModalMatchDiscovery(p);
        const selectable = matched.candidates.filter((c) => c.status !== "discontinued");
        const picked = selectable.filter((c) => provAddModalSelectedCands.has(c.candidateId));
        if (!picked.length && matched.existing.length > 0) {
          const targetPid = matched.existing[0].providerId || p.id;
          const targetAcctId = matched.existing[0].accountId || "";
          const targetProv = provCfg?.providers?.find((x) => x.id === targetPid);
          let needSave = false;
          if (targetProv) {
            if (!targetProv.enabled) { targetProv.enabled = true; needSave = true; }
            if (targetAcctId && targetProv.activeAccountId !== targetAcctId && (targetProv.accounts || []).some((a) => a.id === targetAcctId)) {
              targetProv.activeAccountId = targetAcctId;
              needSave = true;
            }
          }
          const bDef = provFindBrandDef(p.brand || targetPid);
          if (bDef) { provBrandActiveTab[bDef.brand] = targetPid; provSaveBrandTabs(); }
          provExpandedOverrides.set(targetPid, true);
          if (needSave) await provSave();
          closeEditModal(Boolean(retAfter?.type === "vendor"));
          await provFetchOne(targetPid, true);
          toast("✓ 已接入并展示 " + p.name + " 额度");
          return;
        }
        if (!picked.length) {
          toast("未检测到本机登录账号，请先去登录后点击「刷新检测」");
          return;
        }
        provEditModalSubmitting = true;
        provRender();
        try {
          const hasChanged = picked.some((c) => c.status === "changed");
          const r = await api("/api/cooperation/providers/confirm-discovered", {
            method: "POST",
            body: JSON.stringify({
              candidateIds: picked.map((c) => c.candidateId),
              mode: hasChanged ? "update" : "add",
            }),
          });
          if (r?.config) provCfg = r.config;
          if (r?.discovery) provDiscovery = r.discovery;
          const addedPids = [...new Set((r?.added || []).map((x) => x.providerId).filter((x) => x && x !== "gemini"))];
          const primaryPid = addedPids[0] || picked[0].providerId || p.id;
          const bDef = provFindBrandDef(p.brand || primaryPid);
          if (bDef) { provBrandActiveTab[bDef.brand] = primaryPid; provSaveBrandTabs(); }
          provExpandedOverrides.set(primaryPid, true);
          provEditModalSubmitting = false;
          provEditModalRegionChoice = null;
          provAddModalSelectedCands = new Set();
          provSaveLocalCache();
          closeEditModal(Boolean(retAfter?.type === "vendor"));
          for (const ap of addedPids) await provFetchOne(ap, true);
          toast("✓ 已自动接入 " + picked.length + " 个本机登录账号");
          if (typeof window.__gcRefreshQuotaAlertPanel === "function") window.__gcRefreshQuotaAlertPanel();
        } catch (err) {
          provEditModalSubmitting = false;
          toast("接入失败：" + (err?.message || err));
          provRender();
        }
        return;
      }

      const key = explicitRegion && provEditModalRegionChoice?.key
        ? provEditModalRegionChoice.key
        : (portal.querySelector('[data-prov-key-input="__edit__"]')?.value || "").trim();
      const label = explicitRegion && provEditModalRegionChoice?.label !== undefined
        ? provEditModalRegionChoice.label
        : (portal.querySelector("#provEditAddLabel")?.value || "").trim();
      if (!key) {
        toast("请粘贴 " + (cap.tokenLabel || "API Key"));
        portal.querySelector('[data-prov-key-input="__edit__"]')?.focus();
        return;
      }
      provEditModalSubmitting = true;
      provRender();
      try {
        const bDef = provFindBrandDef(p.brand || p.id);
        const payload = {
          providerId: p.id,
          ...(bDef ? { brand: bDef.brand } : {}),
          ...(explicitRegion ? { region: explicitRegion } : {}),
          key,
          label,
        };
        const r = await api("/api/cooperation/providers/quick-add-key", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        if (r && r.needsRegionChoice && Array.isArray(r.choices)) {
          provEditModalSubmitting = false;
          provEditModalRegionChoice = {
            brand: r.brand,
            brandName: r.brandName || p.name,
            choices: r.choices,
            key,
            label,
          };
          provRender();
          return;
        }
        const finalPid = r?.providerId || p.id;
        if (r?.config) provCfg = r.config;
        if (r?.snapshot && r?.accountId) provSnapCache[finalPid + ":" + r.accountId] = r.snapshot;
        if (Array.isArray(r?.history) && r?.accountId) provHistCache[finalPid + ":" + r.accountId] = r.history;
        if (bDef) { provBrandActiveTab[bDef.brand] = finalPid; provSaveBrandTabs(); }
        provExpandedOverrides.set(finalPid, true);
        provEditModalSubmitting = false;
        provEditModalRegionChoice = null;
        provSaveLocalCache();
        closeEditModal(Boolean(retAfter?.type === "vendor"));
        toast("✓ 已添加 " + p.name + " 并查询额度");
        if (typeof window.__gcRefreshQuotaAlertPanel === "function") window.__gcRefreshQuotaAlertPanel();
      } catch (err) {
        provEditModalSubmitting = false;
        toast("添加失败：" + (err?.message || err));
        provRender();
      }
    };
    portal.querySelector("#provEditModalSubmit")?.addEventListener("click", () => submitUnifiedAccountPanel(""));
    portal.querySelector("#provEditInlineAdoptBtn")?.addEventListener("click", () => submitUnifiedAccountPanel(""));
    portal.querySelectorAll("[data-prov-edit-pick-region]").forEach((btn) => {
      btn.onclick = () => submitUnifiedAccountPanel(btn.dataset.provEditPickRegion || "");
    });
    portal.querySelectorAll("[data-prov-edit-region-pid]").forEach(b => b.onclick = async () => {
      const targetPid = b.dataset.provEditRegionPid;
      const brand = b.dataset.provEditRegionBrand || "";
      if (!targetPid || targetPid === provEditModalPid) return;
      const existingTarget = provCfg.providers.find(x => x.id === targetPid);
      if (brand && existingTarget && provHasRealAccountData(existingTarget)) {
        provBrandActiveTab[brand] = targetPid;
        provSaveBrandTabs();
      }
      provOpenAccountPanel(targetPid, { returnTo: provEditModalReturn });
      if (existingTarget && provHasRealAccountData(existingTarget)) {
        const targetAcct = existingTarget.accounts.find(a => a.id === existingTarget.activeAccountId) || existingTarget.accounts[0];
        if (targetAcct && !provSnapCache[provCacheKey(existingTarget, targetAcct)]) {
          await provFetchOne(targetPid, false);
        }
      }
    });
    // [data-prov-edit-acct] and #provEditUnofficialRefreshLink are handled by root delegation above.
    const saveEditedAcctName = async () => {
      const p = provCfg.providers.find(x => x.id === provEditModalPid);
      if (!p) return;
      const acct = p.accounts.find(a => a.id === p.activeAccountId) || p.accounts[0];
      const inp = portal.querySelector("#provEditRenameAcctInput");
      const nextLabel = (inp?.value || "").trim();
      if (!acct) return;
      if (!nextLabel) { toast("请填写账号名称"); inp?.focus(); return; }
      if (nextLabel === acct.label) { toast("账号名称未变化"); return; }
      acct.label = nextLabel.slice(0, 40);
      await provSave();
      toast("✓ 已更新账号名称");
    };
    portal.querySelector("#provEditRenameAcctBtn")?.addEventListener("click", saveEditedAcctName);
    portal.querySelector("#provEditRenameAcctInput")?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); saveEditedAcctName(); }
    });
    const addEditedNewAcct = async () => {
      const p = provCfg.providers.find(x => x.id === provEditModalPid);
      if (!p) return;
      const inp = portal.querySelector("#provEditNewAcctLabel");
      const label = (inp?.value || "").trim();
      if (!label) { toast("请填写账号名称"); inp?.focus(); return; }
      const id = p.id + "-" + Date.now().toString(36);
      const needsKey = p.adapter === "balance_api" || p.adapter === "opencode_go" || p.id === "workbuddy" || p.id === "cursor" || p.id === "github-copilot";
      p.accounts.push({ id, label, plan: "", authType: needsKey ? "api_key" : "oauth_cli", authRef: "keychain:quota:" + id });
      p.activeAccountId = id;
      provEditModalAddingAcct = false;
      await provSave();
      await provFetchOne(p.id);
      toast("✓ 已添加账号：" + label);
      if (needsKey) {
        requestAnimationFrame(() => portal.querySelector('[data-prov-key-input="__edit__"]')?.focus());
      }
    };
    portal.querySelector("#provEditAddAcctBtn")?.addEventListener("click", addEditedNewAcct);
    portal.querySelector("#provEditNewAcctLabel")?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); addEditedNewAcct(); }
    });
    portal.querySelector("#provEditKeySaveBtn")?.addEventListener("click", async () => {
      const p = provCfg.providers.find(x => x.id === provEditModalPid);
      if (!p) return;
      const inp = portal.querySelector('[data-prov-key-input="__edit__"]');
      const key = (inp?.value || "").trim();
      if (!key) { toast("请粘贴 API Key"); inp?.focus(); return; }
      if (provEditModalAddingAcct) {
        const suffix = key.length >= 4 ? ("…" + key.slice(-4)) : "";
        const id = p.id + "-" + Date.now().toString(36);
        const label = "账号 " + ((p.accounts?.length || 0) + 1) + (suffix ? (" (" + suffix + ")") : "");
        p.accounts.push({ id, label, plan: "", authType: "api_key", authRef: "keychain:quota:" + id });
        p.activeAccountId = id;
        p.enabled = true;
        await provSave();
        const r = await api("/api/cooperation/providers/key", { method: "POST", body: JSON.stringify({ providerId: p.id, accountId: id, key }) });
        if (r?.config) provCfg = r.config;
        provEditModalAddingAcct = false;
        if (inp) inp.value = "";
        provSaveLocalCache();
        provRender();
        toast("✓ 已添加新账号并保存 Key");
        await provFetchOne(p.id, true);
        return;
      }
      const r = await api("/api/cooperation/providers/key", { method: "POST", body: JSON.stringify({ providerId: p.id, accountId: p.activeAccountId, key }) });
      if (r?.config) provCfg = r.config;
      if (inp) inp.value = "";
      provSaveLocalCache();
      provRender();
      toast("Key 已保存（独立凭证）");
      await provFetchOne(p.id, true);
    });
    const handleEditKeyClear = async () => {
      const p = provCfg.providers.find(x => x.id === provEditModalPid);
      if (!p) return;
      const acct = (p.accounts || []).find(a => a.id === p.activeAccountId) || (p.accounts || [])[0];
      const acctName = provAcctDisplayName(p, acct || {});
      const isTok = p.id === "workbuddy" || p.id === "workbuddy-intl" || p.id === "cursor" || p.id === "github-copilot" || p.id === "qoder";
      const credWord = isTok ? "Token" : "API Key";
      const okClear = await window.__gcConfirm(
        "确认清除「" + acctName + "」的 " + credWord + "？仅删除本机钥匙串中的密钥，清除后该账号将无法查询额度；账号档案保留，可随时重新粘贴。",
        { title: "清除 " + credWord, confirmText: "确认清除", danger: true },
      );
      if (!okClear) return;
      const r = await api("/api/cooperation/providers/key", { method: "POST", body: JSON.stringify({ providerId: p.id, accountId: p.activeAccountId, key: "" }) });
      if (r?.config) provCfg = r.config;
      delete provSnapCache[p.id + ":" + p.activeAccountId];
      provSaveLocalCache();
      toast("已清除该账号 " + credWord + "（账号档案保留）");
      provRender();
      await provFetchOne(p.id, true);
    };
    portal.querySelector("#provEditKeyClearBtn")?.addEventListener("click", handleEditKeyClear);
    // #provEditUnofficialRefreshLink is handled by root delegation above.
    portal.querySelector("#provEditWbSyncBtn")?.addEventListener("click", async () => {
      const p = provCfg.providers.find(x => x.id === provEditModalPid);
      if (!p) return;
      await provSyncWorkBuddyApp({ providerId: p.id, accountId: p.activeAccountId, silentOnly: false, showFeedback: true });
    });
    portal.querySelector("#provEditMuseSyncBtn")?.addEventListener("click", async () => {
      await provSyncMuseApp({ silentOnly: false, showFeedback: true });
    });
    portal.querySelector("#provEditWakeupNowBtn")?.addEventListener("click", (ev) => {
      const btn = ev.currentTarget;
      if (!btn || btn.disabled) return;
      provTriggerProviderWakeup(btn.dataset.provWakePid, btn.dataset.provWakeAid, btn.dataset.provWakeName, btn);
    });
    portal.querySelector("#provEditBindCliBtn")?.addEventListener("click", async () => {
      const p = provCfg.providers.find(x => x.id === provEditModalPid);
      if (!p) return;
      try {
        const r = await api("/api/cooperation/providers/bind-cli-slot", {
          method: "POST",
          body: JSON.stringify({ providerId: p.id, accountId: p.activeAccountId }),
        });
        if (r?.config) provCfg = r.config;
        if (r?.snapshot) provSnapCache[p.id + ":" + p.activeAccountId] = r.snapshot;
        provSaveLocalCache();
        toast("✓ 已绑定当前 CLI 登录态");
        provRender();
      } catch (err) {
        toast("绑定失败：" + (err?.message || err));
      }
    });
    // Account-scoped usage alert controls (hosted in card ⋯ menu -> 用量告警 modal)
    const getAlertTargetProvider = () => provCfg?.providers?.find((x) => x.id === (provAlertModalPid || provEditModalPid)) || null;
    portal.querySelector("#provEditAlertEnabled")?.addEventListener("change", async (ev) => {
      const p = getAlertTargetProvider();
      if (!p || !window.__gcQuotaAlertApi) return;
      const acct = p.accounts.find(a => a.id === p.activeAccountId) || p.accounts[0];
      if (!acct) return;
      const poolKey = "prov:" + p.id + ":" + acct.id;
      const on = Boolean(ev.target.checked);
      await window.__gcQuotaAlertApi.savePatch(
        { low_quota_pool_enabled: { [poolKey]: on } },
        on ? "已开启该账号告警" : "已关闭该账号告警",
      );
      provRender();
    });
    const updateProvEditTierSummaryDom = (poolKey, activeMode) => {
      const sumEl = portal.querySelector("#provEditAlertTierSummary");
      if (!sumEl || !window.__gcQuotaAlertApi) return;
      const p = getAlertTargetProvider();
      const acct = p?.accounts?.find((a) => a.id === p.activeAccountId) || p?.accounts?.[0];
      const snap = (p && acct) ? provSnapCache[provCacheKey(p, acct)] : null;
      const schema = provAlertSchemaFor(p?.id, p, snap);
      const modes = Array.isArray(schema?.modes) && schema.modes.length > 1 ? schema.modes : [];
      if (!modes.length) return;
      const getVal = (m) => {
        const mk = poolKey + ":" + m;
        if (Object.prototype.hasOwnProperty.call(provEditAlertDraftPct, mk) && Number.isFinite(Number(provEditAlertDraftPct[mk]))) {
          return Number(provEditAlertDraftPct[mk]);
        }
        return window.__gcQuotaAlertApi.getPoolThresholdPct(poolKey, "", m);
      };
      sumEl.innerHTML = modes
        .map((m) => '<span' + (activeMode === m.key ? ' style="color:var(--text);font-weight:600;"' : '') + '>' + esc(m.label) + ' ≤ ' + esc(getVal(m.key)) + '%</span>')
        .join(" · ");
    };
    portal.querySelector("#provEditAlertPctInput")?.addEventListener("input", (ev) => {
      const p = getAlertTargetProvider();
      if (!p || !window.__gcQuotaAlertApi) return;
      const acct = p.accounts.find(a => a.id === p.activeAccountId) || p.accounts[0];
      if (!acct) return;
      const poolKey = "prov:" + p.id + ":" + acct.id;
      const curMode = ev.target?.dataset?.provEditCurWin || window.__gcQuotaAlertApi.getPoolWindowMode(poolKey);
      const n = Number(ev.target.value);
      if (Number.isFinite(n) && n >= 1 && n <= 80) {
        provEditAlertDraftPct[poolKey + ":" + curMode] = Math.round(n);
        updateProvEditTierSummaryDom(poolKey, curMode);
      }
    });
    portal.querySelectorAll("[data-prov-edit-alert-win]").forEach((btn) => {
      btn.onclick = async () => {
        const p = getAlertTargetProvider();
        if (!p || !window.__gcQuotaAlertApi) return;
        const acct = p.accounts.find(a => a.id === p.activeAccountId) || p.accounts[0];
        if (!acct) return;
        const poolKey = "prov:" + p.id + ":" + acct.id;
        const inp = portal.querySelector("#provEditAlertPctInput");
        if (inp) {
          const prevMode = inp.dataset.provEditCurWin || window.__gcQuotaAlertApi.getPoolWindowMode(poolKey);
          const n = Number(inp.value);
          if (Number.isFinite(n) && n >= 1 && n <= 80) {
            provEditAlertDraftPct[poolKey + ":" + prevMode] = Math.round(n);
          }
        }
        const mode = btn.dataset.provEditAlertWin || "both";
        const modeLabelMap = { "5h": "5h", daily: "日池", weekly: "周池", monthly: "月度池", both: "双池", all: "全部窗口" };
        const lbl = modeLabelMap[mode] || mode;
        await window.__gcQuotaAlertApi.savePatch(
          { low_quota_pool_window_modes: { [poolKey]: mode } },
          "监控窗口已设为：" + lbl,
        );
        provRender();
      };
    });
    portal.querySelectorAll("[data-prov-edit-alert-unit]").forEach((btn) => {
      btn.onclick = async () => {
        const p = getAlertTargetProvider();
        if (!p || !window.__gcQuotaAlertApi) return;
        const acct = p.accounts.find(a => a.id === p.activeAccountId) || p.accounts[0];
        if (!acct) return;
        const poolKey = "prov:" + p.id + ":" + acct.id;
        const unit = btn.dataset.provEditAlertUnit === "abs" ? "abs" : "pct";
        await window.__gcQuotaAlertApi.savePatch(
          { low_quota_pool_threshold_units: { [poolKey]: unit } },
          unit === "abs" ? "已切换为按剩余数量告警" : "已切换为按剩余比例（%）告警",
        );
        provRender();
      };
    });
    const saveProvEditAbs = async () => {
      const p = getAlertTargetProvider();
      const inp = portal.querySelector("#provEditAlertAbsInput");
      if (!p || !inp || !window.__gcQuotaAlertApi) return;
      const acct = p.accounts.find(a => a.id === p.activeAccountId) || p.accounts[0];
      if (!acct) return;
      const snap = provSnapCache[provCacheKey(p, acct)] || null;
      const schema = provAlertSchemaFor(p.id, p, snap);
      const minV = Number(schema?.absMin) || 1;
      const maxV = Number(schema?.absMax) || 1000000000;
      const defV = Number(schema?.defaultAbs) || 100;
      const n = Number(inp.value);
      const val = Number.isFinite(n) ? Math.max(minV, Math.min(maxV, Math.round(n * 100) / 100)) : defV;
      inp.value = String(val);
      const poolKey = "prov:" + p.id + ":" + acct.id;
      await window.__gcQuotaAlertApi.savePatch(
        {
          low_quota_pool_threshold_units: { [poolKey]: "abs" },
          low_quota_pool_abs_thresholds: { [poolKey]: val },
        },
        "已保存该账号告警阈值 ≤ " + val.toLocaleString() + " " + (schema?.unit || ""),
      );
      provRender();
    };
    portal.querySelector("#provEditAlertAbsSaveBtn")?.addEventListener("click", saveProvEditAbs);
    portal.querySelector("#provEditAlertAbsInput")?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); saveProvEditAbs(); }
    });
    const saveProvEditPct = async () => {
      const p = getAlertTargetProvider();
      const inp = portal.querySelector("#provEditAlertPctInput");
      if (!p || !inp || !window.__gcQuotaAlertApi) return;
      const acct = p.accounts.find(a => a.id === p.activeAccountId) || p.accounts[0];
      if (!acct) return;
      const n = Number(inp.value);
      const val = Number.isFinite(n) ? Math.max(1, Math.min(80, Math.round(n))) : 20;
      inp.value = String(val);
      const poolKey = "prov:" + p.id + ":" + acct.id;
      const curMode = inp.dataset.provEditCurWin || window.__gcQuotaAlertApi.getPoolWindowMode(poolKey);
      if (curMode === "pool") {
        await window.__gcQuotaAlertApi.savePatch(
          {
            low_quota_pool_threshold_units: { [poolKey]: "pct" },
            low_quota_pool_thresholds_pct: { [poolKey]: val },
          },
          "已保存该账号告警阈值 ≤ " + val + "%",
        );
        provRender();
        return;
      }
      const patchThresholds = { ...provEditAlertDraftPct, [poolKey + ":" + curMode]: val };
      provEditAlertDraftPct = {};
      await window.__gcQuotaAlertApi.savePatch(
        {
          low_quota_pool_window_modes: { [poolKey]: curMode },
          low_quota_pool_thresholds_pct: patchThresholds,
        },
        "已保存该账号告警阈值 ≤ " + val + "%",
      );
      provRender();
    };
    portal.querySelector("#provEditAlertPctSaveBtn")?.addEventListener("click", saveProvEditPct);
    portal.querySelector("#provEditAlertPctInput")?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); saveProvEditPct(); }
    });
    const saveProvEditBal = async () => {
      const p = getAlertTargetProvider();
      const inp = portal.querySelector("#provEditAlertBalInput");
      if (!p || !inp || !window.__gcQuotaAlertApi) return;
      const acct = p.accounts.find(a => a.id === p.activeAccountId) || p.accounts[0];
      if (!acct) return;
      const n = Number(inp.value);
      const val = Number.isFinite(n) ? Math.max(0.1, Math.min(100000, Math.round(n * 100) / 100)) : 10;
      inp.value = String(val);
      const poolKey = "prov:" + p.id + ":" + acct.id;
      await window.__gcQuotaAlertApi.savePatch(
        { low_quota_balance_thresholds: { [poolKey]: val } },
        "已保存该账号余额告警阈值",
      );
      provRender();
    };
    portal.querySelector("#provEditAlertBalSaveBtn")?.addEventListener("click", saveProvEditBal);
    portal.querySelector("#provEditAlertBalInput")?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); saveProvEditBal(); }
    });
    // B3: Edit modal manual calibration handlers deleted
    const handleEditDelAcct = async (targetAcctId = "") => {
      const p = provCfg.providers.find(x => x.id === provEditModalPid);
      if (!p) return;
      const curId = targetAcctId || p.activeAccountId;
      const targetAcct = p.accounts.find(a => a.id === curId);
      const targetName = String(targetAcct?.label || "").trim() || "该账号";
      const okDel = await window.__gcConfirm(
        p.accounts.length > 1 ? ("确认删除账号「" + targetName + "」？其凭证将一并清除。") : "确认删除账号？其凭证将一并清除。",
        { title: "删除账号", confirmText: "确认删除", danger: true },
      );
      if (!okDel) return;
      await api("/api/cooperation/providers/key", { method: "POST", body: JSON.stringify({ providerId: p.id, accountId: curId, key: "" }) }).catch(() => {});
      delete provSnapCache[p.id + ":" + curId];
      if (p.accounts.length > 1) {
        p.accounts = p.accounts.filter(a => a.id !== curId);
        p.activeAccountId = p.accounts[0].id;
        await provSave();
        await provFetchOne(p.id, true);
        toast("✓ 已删除当前账号");
      } else {
        const only = p.accounts[0];
        if (only) {
          only.label = "主账号";
          only.plan = p.id === "muse" ? "免费版" : "";
          delete only.calibration;
          delete only.fingerprint;
          delete only.slotRef;
          only.hasKey = false;
        }
        await provSave();
        await provFetchOne(p.id, true);
        toast("✓ 已清除当前账号与凭证");
      }
    };
    portal.querySelectorAll("[data-prov-del-acct]").forEach(b => b.onclick = () => handleEditDelAcct(b.dataset.provDelAcct));
    portal.querySelector("#provEditHideBtn")?.addEventListener("click", async () => {
      const p = provCfg.providers.find(x => x.id === provEditModalPid);
      if (!p) return;
      p.enabled = false;
      provEditModalPid = "";
      await provSave();
      toast("已从面板隐藏");
    });

    portal.querySelectorAll("[data-prov-unhide]").forEach(b => b.onclick = async () => {
      const pid = b.dataset.provUnhide;
      const p = provCfg.providers.find(x => x.id === pid);
      if (!p) return;
      if (!provHasRealAccountData(p)) {
        provOpenAccountPanel(pid, { mode: "add", authMode: "account", source: "drawer" });
        return;
      }
      p.enabled = true;
      await provSave();
      toast("✓ 已恢复显示");
    });
    // [data-prov-hide] and [data-builtin-hide] are handled by root delegation above.
    root.querySelectorAll("[data-wake-pool]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        if (btn.disabled) return;
        provOpenMenuPid = "";
        const poolId = btn.dataset.wakePool || "";
        const poolTitle = btn.dataset.wakeTitle || "";
        if (typeof window.__gcTriggerPoolWakeup === "function") {
          window.__gcTriggerPoolWakeup(poolId, poolTitle, btn);
        }
      };
    });

    // Manage Models search box + unified per-vendor product-line modal bindings
    const drawerSearchEl = portal.querySelector("#provDrawerSearch");
    if (drawerSearchEl) {
      drawerSearchEl.oninput = () => {
        provDrawerQuery = drawerSearchEl.value || "";
        const pos = drawerSearchEl.selectionStart;
        provRender();
        const nextInp = portal.querySelector("#provDrawerSearch");
        if (nextInp) {
          nextInp.focus();
          try { if (Number.isFinite(pos)) nextInp.setSelectionRange(pos, pos); } catch {}
        }
      };
    }
    // [data-prov-open-vendor], [data-prov-open-edit], [data-prov-unhide], [data-prov-mgr-builtin-edit],
    // and all vendor modal buttons are handled by root capture-phase delegation above.

    // Drawer checkbox enable/disable (query from portal since drawer is mounted on body)
    // Checking an unconfigured API-Key provider smoothly enters Step-2 Paste API Key (unified Magpie flow!)
    portal.querySelectorAll("[data-prov-enable]").forEach(c => {
      c.onchange = async () => {
        const id = c.dataset.provEnable;
        if (id === "builtin_antigravity" || id === "builtin_gemini_app") {
          provSetBuiltinVisible(id, c.checked);
          provRender();
          return;
        }
        // Dual-region brand unified checkbox ("brand:<brandId>")
        if (id.startsWith("brand:")) {
          const brandId = id.slice(6);
          const bDef = provFindBrandDef(brandId);
          if (!bDef) return;
          const memberPids = [bDef.cn.providerId, bDef.intl.providerId];
          const existingMembers = memberPids
            .map((mpid) => provCfg.providers.find((y) => y.id === mpid))
            .filter(Boolean);
          if (!c.checked) {
            for (const m of existingMembers) m.enabled = false;
            await provSave();
            return;
          }
          const isAcctConfigured = (p) => Boolean(
            p && Array.isArray(p.accounts) && p.accounts.some((a) => {
              if (a.hasKey || a.slotRef || a.fingerprint || a.calibration) return true;
              if (a.authType === "api_key") return false;
              const lbl = String(a.label || "").trim();
              return Boolean(lbl && lbl !== "主账号" && lbl !== "免费版" && !lbl.includes("···"));
            })
          );
          const configuredMembers = existingMembers.filter(isAcctConfigured);
          const detCn = detectedById.get(bDef.cn.providerId);
          const hasLocalClient = Boolean(detCn?.clientMeta?.loggedIn);
          if (configuredMembers.length) {
            for (const m of configuredMembers) m.enabled = true;
            await provSave();
            for (const m of configuredMembers) await provFetchOne(m.id, true);
            return;
          }
          if (hasLocalClient) {
            const prefPid = detCn.clientMeta.region === "intl" ? bDef.intl.providerId : bDef.cn.providerId;
            let target = provCfg.providers.find((y) => y.id === prefPid);
            if (!target) {
              const ex = extraPresets.find((e) => e.id === prefPid) || presets.find((e) => e.id === prefPid);
              if (ex) {
                target = {
                  ...ex, enabled: true, order: provCfg.providers.length + 1,
                  activeAccountId: prefPid + "-main",
                  accounts: [{ id: prefPid + "-main", label: "主账号", plan: "", authRef: "keychain:quota:" + prefPid + "-main" }],
                };
                provCfg.providers.push(target);
              }
            } else {
              target.enabled = true;
            }
            await provSave();
            await provFetchOne(prefPid, true);
            return;
          }
          // Unconfigured brand -> open one-step Add Modal with automatic region detection
          c.checked = false;
          const cap = provAuthCapFor({ id: bDef.cn.providerId, baseUrl: bDef.cn.baseUrl });
          openAddModal({
            id: bDef.cn.providerId,
            brand: bDef.brand,
            name: bDef.name,
            adapter: bDef.brand === "workbuddy" || bDef.brand === "bailian" ? "local_auto" : "balance_api",
            baseUrl: bDef.cn.baseUrl || "",
            modeLabel: "双区合并卡 · 自动判定国内/国际版",
          });
          return;
        }
        let target = provCfg.providers.find(y => y.id === id);
        const presetMeta = target || extraPresets.find(e => e.id === id) || presets.find(e => e.id === id);
        const hasConfiguredAcct = Boolean(
          target && Array.isArray(target.accounts) && target.accounts.some((a) => {
            if (a.hasKey || a.slotRef || a.fingerprint || a.calibration) return true;
            if (a.authType === "api_key") return false;
            const lbl = String(a.label || "").trim();
            return Boolean(lbl && lbl !== "主账号" && lbl !== "免费版" && !lbl.includes("···"));
          })
        );
        if (c.checked && presetMeta && presetMeta.adapter !== "unavailable" && !hasConfiguredAcct) {
          c.checked = false;
          const cap = provAuthCapFor(presetMeta);
          openAddModal({
            id: presetMeta.id,
            name: presetMeta.name || presetMeta.id,
            adapter: presetMeta.adapter || "local_auto",
            baseUrl: presetMeta.baseUrl || "",
            modeLabel: cap.modeLabel,
          });
          return;
        }
        if (!target && c.checked) {
          const ex = extraPresets.find(e => e.id === id) || presets.find(e => e.id === id);
          if (ex) {
            target = {
              ...ex, enabled: true, order: provCfg.providers.length + 1,
              activeAccountId: id + "-main",
              accounts: [{ id: id + "-main", label: "主账号", plan: "", authRef: "keychain:quota:" + id + "-main" }],
            };
            provCfg.providers.push(target);
          }
        } else if (target) {
          target.enabled = c.checked;
        }
        await provSave();
        if (c.checked) await provFetchOne(id, true);
      };
    });
    portal.querySelectorAll("[data-prov-del]").forEach(b => b.onclick = async (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      const id = b.dataset.provDel;
      if (id === "gemini") return;
      provCfg.providers = provCfg.providers.filter(y => y.id !== id);
      await provSave();
    });

    document.getElementById("provRequestToolBtn")?.addEventListener("click", () => {
      closeDrawer();
      if (typeof window.openToolRequestTicket === "function") {
        window.openToolRequestTicket("额度页 · 管理模型");
      } else {
        toast("请点击右上角「反馈/报告问题」提交新工具适配工单");
      }
    });

    document.getElementById("provExportBtn")?.addEventListener("click", () => {
      const exportData = { version: provCfg.version || 1, activeProviderId: provCfg.activeProviderId, providers: provCfg.providers };
      const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "providers.json"; a.click();
    });

    const imp = document.getElementById("provImportFile");
    if (imp) imp.onchange = async () => {
      const f = imp.files[0]; if (!f) return;
      try {
        const cfg = JSON.parse(await f.text());
        const r = await api("/api/cooperation/providers/import", { method: "POST", body: JSON.stringify({ config: cfg }) });
        provCfg = r.config; toast("配置已导入"); provRender(); provFetchAll();
      } catch { toast("导入失败：不是有效的 providers.json"); }
    };

    // Interactive Magpie-style hover crosshair + detail tooltip on trend plots
    root.querySelectorAll(".prov-trend-plot[data-trend-series]").forEach((plot) => {
      let parsed = null;
      try { parsed = JSON.parse(plot.dataset.trendSeries || "{}"); } catch {}
      const pts = Array.isArray(parsed?.pts) ? parsed.pts : [];
      if (!pts.length) return;
      const cursor = plot.querySelector(".prov-trend-cursor");
      const tip = plot.querySelector(".prov-trend-tip");
      if (!cursor || !tip) return;
      plot.addEventListener("mousemove", (ev) => {
        const rect = plot.getBoundingClientRect();
        if (!rect.width) return;
        const pct = Math.max(0, Math.min(100, ((ev.clientX - rect.left) / rect.width) * 100));
        let nearest = pts[0], bestDist = Math.abs(pts[0].xPct - pct);
        for (let i = 1; i < pts.length; i++) {
          const d = Math.abs(pts[i].xPct - pct);
          if (d < bestDist) { bestDist = d; nearest = pts[i]; }
        }
        cursor.style.display = "block";
        cursor.style.left = nearest.xPct + "%";
        const footLines = Array.isArray(parsed?.footer) ? parsed.footer : [];
        const footHtml = footLines.length
          ? '<div class="prov-tip-foot">' + footLines.map(l => '<div>' + esc(l) + '</div>').join("") + '</div>'
          : "";
        tip.innerHTML =
          '<div class="prov-tip-time">' + esc(nearest.time) + '</div>' +
          (nearest.rows || []).map(r =>
            '<div class="prov-tip-row"><span class="prov-tip-dot" style="background:' + r.color + ';"></span><span class="prov-tip-lbl">' + esc(r.label) + '</span><strong class="prov-tip-val">' + esc(r.val) + '</strong></div>'
          ).join("") +
          footHtml;
        tip.style.display = "block";
        const placeLeft = nearest.xPct > 56;
        tip.style.left = placeLeft ? "auto" : ("min(" + (nearest.xPct + 2) + "%, calc(100% - 160px))");
        tip.style.right = placeLeft ? ((100 - nearest.xPct + 2) + "%") : "auto";
      });
      plot.addEventListener("mouseleave", () => {
        cursor.style.display = "none";
        tip.style.display = "none";
      });
    });

    // Drag-and-drop reorder for both cards and table rows
    const orderedIds = orderedItems.map(x => x.id);
    root.querySelectorAll("[data-prov-drag]").forEach((el) => {
      el.addEventListener("dragstart", (ev) => {
        provDragId = el.dataset.provDrag || "";
        el.classList.add("is-dragging");
        try { ev.dataTransfer.effectAllowed = "move"; ev.dataTransfer.setData("text/plain", provDragId); } catch {}
      });
      el.addEventListener("dragend", () => {
        provDragId = "";
        root.querySelectorAll(".is-dragging, .is-drag-over").forEach(n => n.classList.remove("is-dragging", "is-drag-over"));
      });
      el.addEventListener("dragover", (ev) => {
        const targetId = el.dataset.provDrag || "";
        if (!provDragId || provDragId === targetId) return;
        ev.preventDefault();
        el.classList.add("is-drag-over");
      });
      el.addEventListener("dragleave", () => el.classList.remove("is-drag-over"));
      el.addEventListener("drop", (ev) => {
        ev.preventDefault();
        el.classList.remove("is-drag-over");
        const targetId = el.dataset.provDrag || "";
        if (!provDragId || !targetId || provDragId === targetId) return;
        const next = orderedIds.slice();
        const fromIdx = next.indexOf(provDragId);
        const toIdx = next.indexOf(targetId);
        if (fromIdx < 0 || toIdx < 0) return;
        const [moved] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, moved);
        provSaveOrder(next);
        provDragId = "";
        provRender();
      });
    });

    // Card external URL fallback (root capture-phase delegation handles clicks first)
    root.querySelectorAll("[data-prov-open-url]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const url = btn.dataset.provOpenUrl;
        if (!url) return;
        if (window.webkit?.messageHandlers?.openExternalUrl) {
          window.webkit.messageHandlers.openExternalUrl.postMessage({ url });
        } else {
          window.open(url, "_blank", "noopener");
        }
      };
    });
    // [data-prov-sync-muse-app], [data-prov-sync-wb-app], [data-prov-enable-unofficial],
    // [data-prov-open-app], [data-builtin-switch-acct], [data-builtin-edit-acct],
    // [data-builtin-manage-acct], [data-builtin-del-acct] are handled by root delegation above.
    root.querySelectorAll("[data-prov-bind-cli]").forEach(b => b.onclick = async () => {
      const pid = b.dataset.provBindCli;
      const p = provCfg.providers.find(x => x.id === pid);
      if (!p) return;
      provOpenMenuPid = "";
      try {
        const r = await api("/api/cooperation/providers/bind-cli-slot", {
          method: "POST",
          body: JSON.stringify({ providerId: pid, accountId: p.activeAccountId }),
        });
        if (r?.config) provCfg = r.config;
        if (r?.snapshot) provSnapCache[pid + ":" + p.activeAccountId] = r.snapshot;
        provSaveLocalCache();
        toast("✓ 已绑定当前 CLI 登录态");
        provRender();
      } catch (err) {
        toast("绑定失败：" + (err?.message || err));
      }
    });
    root.querySelectorAll("[data-prov-toggle-key]").forEach(b => b.onclick = () => {
      const pid = b.dataset.provToggleKey;
      provOpenMenuPid = "";
      provExpandedOverrides.set(pid, true);
      if (provKeyEditOpenSet.has(pid)) provKeyEditOpenSet.delete(pid); else provKeyEditOpenSet.add(pid);
      provRender();
      root.querySelector('[data-prov-key-input="' + pid + '"]')?.focus();
    });
    // [data-prov-acct], [data-prov-add-acct], and [data-prov-toggle-key-vis] are handled by root delegation above.
    root.querySelectorAll("[data-prov-cancel-acct]").forEach(b => b.onclick = () => {
      provAddAcctOpenSet.delete(b.dataset.provCancelAcct);
      provRender();
    });
    root.querySelectorAll("[data-prov-save-acct]").forEach(b => b.onclick = async () => {
      const pid = b.dataset.provSaveAcct;
      const p = provCfg.providers.find(x => x.id === pid);
      if (!p) return;
      const label = (root.querySelector('[data-prov-new-acct-label="' + pid + '"]')?.value || "").trim();
      if (!label) { toast("请填写账号名称"); return; }
      if ((pid === "muse" || p.adapter === "muse_app") && p.accounts.length === 1 && (p.accounts[0].label === "主账号" || p.accounts[0].label === "免费版")) {
        p.accounts[0].label = label;
        p.activeAccountId = p.accounts[0].id;
      } else {
        const id = pid + "-" + Date.now().toString(36);
        p.accounts.push({ id, label, plan: "", authRef: "keychain:quota:" + id });
        p.activeAccountId = id;
      }
      provAddAcctOpenSet.delete(pid);
      await provSave();
      await provFetchOne(pid);
    });
    // [data-prov-toggle-key-vis] is handled by root delegation above.
    root.querySelectorAll("[data-prov-del-acct]").forEach(b => b.onclick = async () => {
      const pid = b.dataset.provDelAcct;
      const p = provCfg.providers.find(x => x.id === pid);
      if (!p) return;
      provOpenMenuPid = "";
      provKeyEditOpenSet.delete(pid);
      provAddAcctOpenSet.delete(pid);
      const curId = p.activeAccountId;
      await api("/api/cooperation/providers/key", { method: "POST", body: JSON.stringify({ providerId: pid, accountId: curId, key: "" }) }).catch(() => {});
      delete provSnapCache[pid + ":" + curId];
      if (p.accounts.length > 1) {
        p.accounts = p.accounts.filter(a => a.id !== curId);
        p.activeAccountId = p.accounts[0].id;
        await provSave();
        await provFetchOne(pid, true);
        toast("✓ 已删除当前账号");
      } else {
        const only = p.accounts[0];
        if (only) {
          only.label = "主账号";
          only.plan = pid === "muse" ? "免费版" : "";
          delete only.calibration;
          delete only.fingerprint;
          delete only.slotRef;
          only.hasKey = false;
        }
        await provSave();
        await provFetchOne(pid, true);
        toast("✓ 已清除当前账号与凭证");
      }
    });
    root.querySelectorAll("[data-prov-key-save]").forEach(b => b.onclick = async () => {
      const pid = b.dataset.provKeySave;
      const p = provCfg.providers.find(x => x.id === pid);
      if (!p) return;
      const key = (root.querySelector('[data-prov-key-input="' + pid + '"]')?.value || "").trim();
      if (!key) { toast("请粘贴 API Key"); return; }
      const r = await api("/api/cooperation/providers/key", { method: "POST", body: JSON.stringify({ providerId: pid, accountId: p.activeAccountId, key }) });
      provCfg = r.config;
      provKeyEditOpenSet.delete(pid);
      provAddAcctOpenSet.delete(pid);
      provSaveLocalCache();
      provRender();
      toast("Key 已保存（独立凭证）");
      await provFetchOne(pid, true);
    });
    root.querySelectorAll("[data-prov-key-clear]").forEach(b => b.onclick = async () => {
      const pid = b.dataset.provKeyClear;
      const p = provCfg.providers.find(x => x.id === pid);
      if (!p) return;
      provOpenMenuPid = "";
      const r = await api("/api/cooperation/providers/key", { method: "POST", body: JSON.stringify({ providerId: pid, accountId: p.activeAccountId, key: "" }) });
      provCfg = r.config;
      provKeyEditOpenSet.delete(pid);
      delete provSnapCache[pid + ":" + p.activeAccountId];
      provSaveLocalCache();
      toast("已清除该账号 API Key");
      provRender();
      await provFetchOne(pid, true);
    });
  }

  document.addEventListener("click", (e) => {
    let changed = false;
    if (provOpenMenuPid && !e.target.closest?.(".prov-menu-wrap")) {
      provOpenMenuPid = "";
      changed = true;
    }
    if (provOpenAcctPopPid && !e.target.closest?.(".prov-acct-pop-wrap")) {
      provOpenAcctPopPid = "";
      changed = true;
    }
    if (changed) provRender();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && provEditModalPid) {
      provCloseAccountPanel({ returnToSource: true });
      return;
    }
    if (e.key === "Escape" && provAddModalOpen) {
      provAddModalOpen = false;
      provAddModalSubmitting = false;
      provRender();
      return;
    }
    if (e.key === "Escape" && provDrawerOpen && !provDrawerClosing) {
      document.getElementById("provDrawerClose")?.click();
      return;
    }
    if (e.key === "Escape" && (provOpenMenuPid || provOpenAcctPopPid)) {
      provOpenMenuPid = "";
      provOpenAcctPopPid = "";
      provRender();
    }
  });

  function provRestartPollTimer() {
    if (provAutoPollTimer) { clearInterval(provAutoPollTimer); provAutoPollTimer = null; }
    if (!provRefreshIntervalMin || provRefreshIntervalMin <= 0) return;
    provAutoPollTimer = setInterval(() => {
      if (!document.hidden && document.getElementById("view-quota")?.classList.contains("active")) {
        provAutoRefreshAll("poll");
      }
    }, provRefreshIntervalMin * 1000);
  }
  window.__gcSetQuotaRefreshInterval = (secVal) => {
    const raw = Math.round(Number(secVal));
    const n = raw === 0 ? 0 : (Number.isFinite(raw) && raw >= 30 && raw <= 3600 ? raw : 180);
    try { localStorage.setItem("gc_quota_refresh_sec", String(n)); } catch {}
    if (n !== provRefreshIntervalMin) {
      provRefreshIntervalMin = n;
      provRestartPollTimer();
    }
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", provLoad); else provLoad();
  provRestartPollTimer();
  document.addEventListener("visibilitychange", () => {
    if (provRefreshIntervalMin > 0 && !document.hidden && document.getElementById("view-quota")?.classList.contains("active") && (Date.now() - provLastRefreshAt) >= provRefreshIntervalMin * 1000) {
      provAutoRefreshAll("wake");
    }
  });
  document.querySelector('.tab-btn[data-tab="quota"]')?.addEventListener("click", () => {
    if (provRefreshIntervalMin > 0 && (Date.now() - provLastRefreshAt) >= provRefreshIntervalMin * 1000) {
      provAutoRefreshAll("wake");
    }
  });
`;
