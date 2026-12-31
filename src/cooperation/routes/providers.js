import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { readJsonBody, sendJson } from "./helpers.js";
import {
  loadProvidersConfig, saveProvidersConfig, publicProvidersView,
  setAccountSecret, getAccountSecret, hasAccountSecret, fetchQuota, getCachedProviderSnapshot, parseResetLabelToIso, scanInstalledProviders,
  scanUnregisteredAgentApps, detectRegionForBrandKey,
  getQuotaHistory, detectLocalProviderPlan, bindCliAuthSlot, activateCliAuthSlot, wakeupProvider5hWindow,
  probeBailianCliStatus,
  PRESET_PROVIDERS, EXTRA_DETECTABLE_PROVIDERS,
} from "../providers.js";
import {
  getDiscoverySettings,
  updateDiscoverySettings,
  discoverLocalAccounts,
  confirmDiscoveredAccounts,
  discoverImportableKeyConfigs,
  importDiscoveredKeyConfigs,
} from "../account_discovery.js";
import { getSetting, setSetting } from "../db.js";
import { notify } from "../../platform.js";
import { loadQuotaNotifyConfig } from "../quota.js";
import { processProviderQuotaAlerts } from "../quota_alerts.js";
import { clearDetectAgentsCache } from "../../tools/local_agents.js";
import { defaultQuotaEngine, isUnifiedQuotaEngineEnabled } from "../quota_model.js";
import { listQuotaSnapshots } from "../quota_snapshots.js";

async function evaluateProviderAlertIfEnabled(provider, account, snapshot) {
  if (!provider || provider.enabled === false || process.env.GC_DISABLE_QUOTA_NOTIFY === "1") {
    return { notifications: [], deliveries: [], active: [] };
  }
  try {
    return await processProviderQuotaAlerts(provider, account, snapshot, {
      config: loadQuotaNotifyConfig(),
      getSettingFn: getSetting,
      setSettingFn: setSetting,
      notifyFn: notify,
    });
  } catch (err) {
    console.warn("[quota-alerts] provider evaluation failed:", err?.message || err);
    return { notifications: [], deliveries: [], active: [] };
  }
}

// Multi-provider quota panel API. Secrets are write-only (never returned).
export async function handleProvidersRoutes(req, res, pathname, url, ctx = {}) {
  if (!pathname.startsWith("/api/cooperation/providers")) return false;
  if (pathname === "/api/cooperation/providers" && req.method === "GET") {
    sendJson(res, 200, {
      ok: true,
      config: publicProvidersView(),
      discovery: discoverLocalAccounts(),
      discoverySettings: getDiscoverySettings(),
      ...(isUnifiedQuotaEngineEnabled() ? {
        unifiedRecords: defaultQuotaEngine.getAllCachedRecords(),
        channelSwitches: defaultQuotaEngine.getChannelSwitchesView(),
      } : {}),
    });
    return true;
  }
  if (pathname === "/api/cooperation/providers/quota-snapshots" && req.method === "GET") {
    const provider = String(url.searchParams.get("provider") || "").trim();
    const accountId = String(url.searchParams.get("accountId") || url.searchParams.get("account_id") || "").trim();
    const sinceMs = Number(url.searchParams.get("since_ms") || 0) || 0;
    const limit = Number(url.searchParams.get("limit") || 100) || 100;
    const snapshots = listQuotaSnapshots({ provider, accountId, sinceMs, limit });
    sendJson(res, 200, { ok: true, count: snapshots.length, snapshots });
    return true;
  }
  if (pathname === "/api/cooperation/providers/scan" && req.method === "GET") {
    clearDetectAgentsCache();
    const isDelta = url?.searchParams?.get("delta") === "1";
    const items = scanInstalledProviders();
    sendJson(res, 200, {
      ok: true,
      items,
      unregisteredApps: [],
      config: publicProvidersView(),
      discovery: discoverLocalAccounts({ installedItems: items, delta: isDelta }),
      discoverySettings: getDiscoverySettings(),
      scannedAt: new Date().toISOString(),
    });
    return true;
  }
  if (pathname === "/api/cooperation/providers/discover-accounts" && req.method === "GET") {
    const isDelta = url?.searchParams?.get("delta") === "1";
    sendJson(res, 200, {
      ...discoverLocalAccounts({ delta: isDelta }),
      settings: getDiscoverySettings(),
    });
    return true;
  }
  if (pathname === "/api/cooperation/providers/importable-configs" && req.method === "GET") {
    sendJson(res, 200, {
      ok: true,
      items: discoverImportableKeyConfigs(),
    });
    return true;
  }
  if (pathname === "/api/cooperation/providers/bailian-cli-status" && req.method === "GET") {
    const status = await probeBailianCliStatus().catch((err) => ({
      ok: false,
      error: String(err?.message || err || "检测失败"),
      installed: false,
      loggedIn: false,
      expired: false,
      installCmd: "npm i -g bailian-cli",
      loginCmd: "bl auth login --oauth",
      accountLabel: "",
      plans: {
        codingPlan: { subscribed: false, plan: "", windows: [] },
        tokenPlan: { subscribed: false, plan: "", windows: [] },
      },
    }));
    sendJson(res, 200, status);
    return true;
  }
  if (pathname === "/api/cooperation/providers/history" && req.method === "GET") {
    const pid = String(url?.searchParams?.get("providerId") || "").trim();
    const aid = String(url?.searchParams?.get("accountId") || "").trim();
    const days = Number(url?.searchParams?.get("days") || 30);
    sendJson(res, 200, { ok: true, history: pid && aid ? getQuotaHistory(pid, aid, days) : [] });
    return true;
  }
  if (req.method !== "POST") { sendJson(res, 405, { ok: false, error: "method not allowed" }); return true; }
  if (pathname === "/api/cooperation/providers/calibrate") {
    sendJson(res, 410, {
      ok: false,
      error: "手动校准入口已在 B3 退役，请使用自动额度通道。",
    });
    return true;
  }
  if (ctx.verifyMutationAuth && !ctx.verifyMutationAuth(req, res)) return true;
  const body = await readJsonBody(req).catch(() => ({}));
  if (pathname === "/api/cooperation/providers/muse-sync") {
    const cfg = loadProvidersConfig();
    let p = cfg.providers.find((x) => x.id === "muse" || x.adapter === "muse_app");
    if (!p) {
      p = {
        id: "muse",
        name: "Muse（个人版）",
        adapter: "muse_app",
        baseUrl: "",
        enabled: true,
        order: cfg.providers.length + 1,
        activeAccountId: "muse-main",
        accounts: [{ id: "muse-main", label: "主账号", plan: "", authType: "session_ref", authRef: "keychain:quota:muse-main" }],
      };
      cfg.providers.push(p);
    }
    const a = p.accounts.find((x) => x.id === (body.accountId || p.activeAccountId)) || p.accounts[0];
    if (!a) { sendJson(res, 404, { ok: false, error: "未找到 Muse 账号" }); return true; }
    const usedRaw = Number(body.usedPercent ?? body.used_pct);
    if (!Number.isFinite(usedRaw)) {
      sendJson(res, 400, { ok: false, error: "缺少有效的 usedPercent 数值" });
      return true;
    }
    const resetLabel = String(body.resetLabel || body.reset_label || "").trim().slice(0, 60);
    const resetAt = String(body.resetAt || body.reset_at || "").trim() || (resetLabel ? parseResetLabelToIso(resetLabel) : "");
    a.museSync = {
      label: String(body.label || "周限额").trim().slice(0, 24) || "周限额",
      usedPercent: Math.min(100, Math.max(0, usedRaw)),
      resetLabel,
      resetAt,
      source: "muse_app_ax",
      syncedAt: new Date().toISOString(),
    };
    if (body.plan && String(body.plan).trim()) {
      a.plan = String(body.plan).trim().slice(0, 20);
    }
    const acctName = String(body.accountName || "").trim();
    if (acctName && (!a.label || a.label === "主账号")) {
      a.label = acctName.slice(0, 48);
    }
    defaultQuotaEngine.clearThrottle(p.id, a.id);
    saveProvidersConfig(cfg);
    const snapshot = await fetchQuota(p, a, fetch, undefined, { force: true, reason: "muse_sync" });
    const alertRes = await evaluateProviderAlertIfEnabled(p, a, snapshot);
    ctx?.broadcastSse?.("quota_updated", { source: "muse_app_ax", providerId: "muse" });
    sendJson(res, 200, {
      ok: true,
      config: publicProvidersView(),
      snapshot,
      history: getQuotaHistory(p.id, a.id, 30),
      low_alerts: alertRes.active,
      quota_notifications: alertRes.notifications,
      quota_notification_deliveries: alertRes.deliveries,
    });
    return true;
  }
  if (pathname === "/api/cooperation/providers/workbuddy-sync") {
    const cfg = loadProvidersConfig();
    const isIntl = String(body.region || "").trim().toLowerCase() === "intl";
    const targetPid = isIntl ? "workbuddy-intl" : "workbuddy";
    let p = cfg.providers.find((x) => x.id === targetPid);
    if (!p) {
      p = {
        id: targetPid,
        name: isIntl ? "WorkBuddy（国际版）" : "WorkBuddy",
        adapter: "local_auto",
        baseUrl: isIntl ? "https://www.workbuddy.ai" : "https://www.codebuddy.cn",
        enabled: true,
        order: cfg.providers.length + 1,
        activeAccountId: `${targetPid}-main`,
        accounts: [{ id: `${targetPid}-main`, label: "主账号", plan: "", authType: "session_ref", authRef: `keychain:quota:${targetPid}-main` }],
      };
      cfg.providers.push(p);
    }
    const a = p.accounts.find((x) => x.id === (body.accountId || p.activeAccountId)) || p.accounts[0];
    if (!a) { sendJson(res, 404, { ok: false, error: "未找到 WorkBuddy 账号" }); return true; }
    const remNum = Number(body.remaining);
    if (!Number.isFinite(remNum) || remNum < 0) {
      sendJson(res, 400, { ok: false, error: "缺少有效的 remaining 积分数值" });
      return true;
    }
    const candidateSync = {
      remaining: remNum,
      ...(body.reported_remaining !== undefined && Number.isFinite(Number(body.reported_remaining)) ? { reported_remaining: Number(body.reported_remaining) } : {}),
      total: body.total !== undefined && body.total !== null && Number.isFinite(Number(body.total)) ? Number(body.total) : null,
      plan: String(body.plan || "").trim().slice(0, 24),
      accountName: String(body.accountName || "").trim().slice(0, 48),
      breakdown: body.breakdown && typeof body.breakdown === "object" ? body.breakdown : undefined,
      packages: Array.isArray(body.packages) ? body.packages : undefined,
      resetAt: String(body.resetAt || body.reset_at || "").trim().slice(0, 40),
      region: isIntl ? "intl" : "cn",
      source: "workbuddy_panel_ax",
      syncedAt: new Date().toISOString(),
    };
    // Consistency guard: if page-reported total disagrees with sum of pools by > 1,
    // mark "同步异常" and preserve the last trusted workbuddySync values!
    const pkgList = Array.isArray(candidateSync.packages) ? candidateSync.packages : [];
    const poolSum = pkgList.length
      ? Math.round(pkgList.reduce((s, pk) => s + (Number.isFinite(Number(pk?.remaining)) ? Number(pk.remaining) : 0), 0) * 100) / 100
      : null;
    const reportedNum = candidateSync.reported_remaining;
    const hasConsistencyMismatch = poolSum !== null && Number.isFinite(reportedNum) && Math.abs(reportedNum - poolSum) > 1;
    if (hasConsistencyMismatch && a.workbuddySync && Number.isFinite(Number(a.workbuddySync.remaining))) {
      a.workbuddySync = {
        ...a.workbuddySync,
        syncAnomaly: true,
        syncAnomalyNote: `同步异常：页面总计(${reportedNum})与分池之和(${poolSum})不一致，已保留上次可信值`,
        lastAnomalyAt: new Date().toISOString(),
      };
    } else if (hasConsistencyMismatch) {
      a.workbuddySync = {
        ...candidateSync,
        remaining: poolSum,
        syncAnomaly: true,
        syncAnomalyNote: `同步异常：页面总计(${reportedNum})与分池之和(${poolSum})不一致，暂按分池之和显示`,
        lastAnomalyAt: new Date().toISOString(),
      };
    } else {
      a.workbuddySync = {
        ...candidateSync,
        ...(poolSum !== null ? { remaining: poolSum } : {}),
        syncAnomaly: false,
        syncAnomalyNote: "",
      };
    }
    if (body.plan && String(body.plan).trim()) {
      a.plan = String(body.plan).trim().slice(0, 20);
    }
    defaultQuotaEngine.clearThrottle(p.id, a.id);
    saveProvidersConfig(cfg);
    const snapshot = await fetchQuota(p, a, fetch, undefined, { force: true, reason: "workbuddy_panel_sync" });
    const alertRes = await evaluateProviderAlertIfEnabled(p, a, snapshot);
    sendJson(res, 200, {
      ok: true,
      config: publicProvidersView(),
      snapshot,
      history: getQuotaHistory(p.id, a.id, 30),
      low_alerts: alertRes.active,
      quota_notifications: alertRes.notifications,
      quota_notification_deliveries: alertRes.deliveries,
    });
    return true;
  }
  if (pathname === "/api/cooperation/providers/open-app") {
    const ALLOWED_APPS = {
      zcode: ["ZCode"],
      "zhipu-coding": ["ZCode"],
      zhipu: ["ZCode"],
      zai: ["ZCode"],
      workbuddy: ["WorkBuddy AI", "WorkBuddy", "CodeBuddy"],
      "workbuddy-intl": ["WorkBuddy AI", "WorkBuddy", "CodeBuddy"],
      muse: ["Muse"],
      cursor: ["Cursor"],
      windsurf: ["Windsurf"],
      trae: ["Trae", "TRAE"],
      "trae-intl": ["Trae", "TRAE"],
      qoder: ["Qoder"],
      kiro: ["Kiro"],
      claude: ["Claude"],
      anthropic: ["Claude"],
      openai: ["ChatGPT", "Codex"],
      gemini: ["Antigravity", "Gemini"],
    };
    const key = String(body.appId || body.providerId || "").trim().toLowerCase();
    const candidates = ALLOWED_APPS[key];
    if (!candidates) {
      sendJson(res, 400, { ok: false, error: "不支持启动该应用" });
      return true;
    }
    if (process.platform !== "darwin") {
      sendJson(res, 400, { ok: false, error: "仅 macOS 支持一键打开桌面应用" });
      return true;
    }
    const home = os.homedir();
    let appName = "";
    for (const name of candidates) {
      if (
        fs.existsSync(path.join("/Applications", `${name}.app`)) ||
        fs.existsSync(path.join(home, "Applications", `${name}.app`))
      ) {
        appName = name;
        break;
      }
    }
    if (!appName) {
      sendJson(res, 404, { ok: false, notInstalled: true, error: `本机未安装 ${candidates[0]}.app，请先下载安装后再登录` });
      return true;
    }
    await new Promise((resolve) => {
      execFile("open", ["-a", appName], { timeout: 5000 }, (err) => {
        if (err) {
          sendJson(res, 500, { ok: false, error: `打开 ${appName} 失败：${err.message || err}` });
        } else {
          sendJson(res, 200, { ok: true, appName });
        }
        resolve();
      });
    });
    return true;
  }
  if (pathname === "/api/cooperation/providers/discovery-settings") {
    const settings = updateDiscoverySettings({
      enabled: body.enabled,
      ignoreFingerprint: body.ignoreFingerprint || "",
      ignoreFingerprints: Array.isArray(body.ignoreFingerprints) ? body.ignoreFingerprints : null,
      resetIgnored: Boolean(body.resetIgnored),
    });
    sendJson(res, 200, {
      ok: true,
      settings,
      discovery: discoverLocalAccounts(),
      ...(body.skipImportable ? {} : { importable: discoverImportableKeyConfigs() }),
    });
    return true;
  }
  if (pathname === "/api/cooperation/providers/confirm-discovered") {
    const result = await confirmDiscoveredAccounts({
      candidateIds: Array.isArray(body.candidateIds) ? body.candidateIds : [],
      mode: body.mode === "update" ? "update" : "add",
    });
    if (!result.ok) {
      sendJson(res, 400, result);
      return true;
    }
    sendJson(res, 200, {
      ...result,
      config: publicProvidersView(),
      discovery: discoverLocalAccounts(),
    });
    return true;
  }
  if (pathname === "/api/cooperation/providers/import-configs") {
    const result = await importDiscoveredKeyConfigs({
      importIds: Array.isArray(body.importIds) ? body.importIds : [],
    });
    if (!result.ok) {
      sendJson(res, 400, result);
      return true;
    }
    sendJson(res, 200, {
      ...result,
      config: publicProvidersView(),
      importable: discoverImportableKeyConfigs(),
    });
    return true;
  }
  if (pathname === "/api/cooperation/providers/test-key") {
    const rawPid = String(body.providerId || "").trim().toLowerCase();
    const rawBrand = String(body.brand || "").trim().toLowerCase();
    const rawRegion = String(body.region || "").trim().toLowerCase();
    let rawKey = String(body.key || "").trim();
    const reuseFromPid = String(body.reuseFromProviderId || "").trim().toLowerCase();
    const reuseFromAid = String(body.reuseFromAccountId || "").trim();
    if (!rawKey && reuseFromPid) {
      const cfgTmp = loadProvidersConfig();
      const srcP = cfgTmp.providers.find((x) => x.id === reuseFromPid);
      const srcA = srcP?.accounts?.find((a) => (reuseFromAid ? a.id === reuseFromAid : a.id === srcP.activeAccountId)) || srcP?.accounts?.[0];
      if (srcA?.authRef) rawKey = String(getAccountSecret(srcA.authRef) || "").trim();
    }
    if ((!rawPid && !rawBrand) || !rawKey) {
      sendJson(res, 400, { ok: false, error: "请选择厂商并填写 API Key" });
      return true;
    }
    let pid = rawPid;
    let resolvedRegion = rawRegion;
    if (rawBrand) {
      const det = await detectRegionForBrandKey(rawBrand, rawKey, {
        explicitRegion: rawRegion,
        baseUrl: String(body.baseUrl || "").trim(),
        fetchImpl: fetch,
      });
      if (!det.ok && det.needsRegionChoice) {
        sendJson(res, 200, det);
        return true;
      }
      pid = det.providerId || rawPid;
      resolvedRegion = det.region || rawRegion;
    }
    const preset = [...PRESET_PROVIDERS, ...EXTRA_DETECTABLE_PROVIDERS].find((x) => x.id === pid);
    const cfg = loadProvidersConfig();
    const existingP = cfg.providers.find((x) => x.id === pid);
    const tempProvider = existingP ? { ...existingP, ...(resolvedRegion ? { region: resolvedRegion } : {}) } : (preset ? { ...preset, ...(resolvedRegion ? { region: resolvedRegion } : {}) } : { id: pid, name: pid, adapter: "balance_api", baseUrl: String(body.baseUrl || "").trim() });
    const tempRef = `temp:test:${pid}:${Date.now().toString(36)}`;
    const tempAcct = {
      id: `test-${Date.now().toString(36)}`,
      label: "测试连接",
      authType: "api_key",
      authRef: tempRef,
      ...(body.extraIds && typeof body.extraIds === "object" ? { extraIds: body.extraIds } : {}),
    };
    setAccountSecret(tempRef, rawKey);
    try {
      const snapshot = await fetchQuota(tempProvider, tempAcct, fetch, undefined, { force: true, reason: "test_key" });
      const connected = Boolean(snapshot && (snapshot.status === "ok" || snapshot.keyConnected || snapshot.balance || (Array.isArray(snapshot.windows) && snapshot.windows.length > 0)));
      sendJson(res, 200, {
        ok: connected,
        providerId: pid,
        region: resolvedRegion || tempProvider.region || "",
        status: snapshot?.status || (connected ? "ok" : "error"),
        note: snapshot?.note || snapshot?.keyNote || (connected ? "连接成功，已读取到额度/余额" : "连接失败，请检查 Key 或区域"),
        balance: snapshot?.balance || null,
        windows: Array.isArray(snapshot?.windows) ? snapshot.windows : [],
      });
    } finally {
      setAccountSecret(tempRef, "");
    }
    return true;
  }
  if (pathname === "/api/cooperation/providers/quick-add-key") {
    const rawPid = String(body.providerId || "").trim().toLowerCase();
    const rawBrand = String(body.brand || "").trim().toLowerCase();
    const rawRegion = String(body.region || "").trim().toLowerCase();
    let rawKey = String(body.key || "").trim();
    const reuseFromPid = String(body.reuseFromProviderId || "").trim().toLowerCase();
    const reuseFromAid = String(body.reuseFromAccountId || "").trim();
    if (!rawKey && reuseFromPid) {
      const cfgTmp = loadProvidersConfig();
      const srcP = cfgTmp.providers.find((x) => x.id === reuseFromPid);
      const srcA = srcP?.accounts?.find((a) => (reuseFromAid ? a.id === reuseFromAid : a.id === srcP.activeAccountId)) || srcP?.accounts?.[0];
      if (srcA?.authRef) rawKey = String(getAccountSecret(srcA.authRef) || "").trim();
    }
    if ((!rawPid && !rawBrand) || !rawKey) {
      sendJson(res, 400, { ok: false, error: "请选择厂商并填写 API Key" });
      return true;
    }
    let pid = rawPid;
    let resolvedRegion = rawRegion;
    if (rawBrand) {
      const det = await detectRegionForBrandKey(rawBrand, rawKey, {
        explicitRegion: rawRegion,
        baseUrl: String(body.baseUrl || "").trim(),
        fetchImpl: fetch,
      });
      if (!det.ok && det.needsRegionChoice) {
        sendJson(res, 200, det);
        return true;
      }
      pid = det.providerId || rawPid;
      resolvedRegion = det.region || rawRegion;
    }
    const cfg = loadProvidersConfig();
    let p = cfg.providers.find((x) => x.id === pid);
    if (!p) {
      const preset = [...PRESET_PROVIDERS, ...EXTRA_DETECTABLE_PROVIDERS].find((x) => x.id === pid);
      if (!preset) {
        sendJson(res, 404, { ok: false, error: "未找到该厂商预设" });
        return true;
      }
      p = {
        ...preset,
        ...(resolvedRegion ? { region: resolvedRegion } : {}),
        enabled: true,
        order: cfg.providers.length + 1,
        activeAccountId: `${pid}-main`,
        accounts: [{ id: `${pid}-main`, label: "主账号", plan: "", authType: "api_key", authRef: `keychain:quota:${pid}-main` }],
      };
      cfg.providers.push(p);
    }
    p.enabled = true;
    const keyLast4 = rawKey.length >= 4 ? rawKey.slice(-4) : rawKey;
    const label = String(body.label || "").trim().slice(0, 40) || `${p.name} ···${keyLast4}`;
    const incomingExtraIds = body.extraIds && typeof body.extraIds === "object"
      ? {
          ...(String(body.extraIds.groupId || "").trim() ? { groupId: String(body.extraIds.groupId).trim().slice(0, 80) } : {}),
          ...(String(body.extraIds.orgId || "").trim() ? { orgId: String(body.extraIds.orgId).trim().slice(0, 80) } : {}),
          ...(String(body.extraIds.projectId || "").trim() ? { projectId: String(body.extraIds.projectId).trim().slice(0, 80) } : {}),
        }
      : null;
    let acct = null;
    if (p.accounts.length === 1 && p.accounts[0].label === "主账号" && !hasAccountSecret(p.accounts[0].authRef)) {
      acct = p.accounts[0];
      acct.label = label;
      acct.authType = "api_key";
      if (incomingExtraIds && Object.keys(incomingExtraIds).length > 0) acct.extraIds = incomingExtraIds;
    } else {
      const aid = `${pid}-${Date.now().toString(36)}`;
      acct = {
        id: aid,
        label,
        plan: p.adapter === "balance_api" ? "按量" : "",
        authType: "api_key",
        authRef: `keychain:quota:${aid}`,
        ...(incomingExtraIds && Object.keys(incomingExtraIds).length > 0 ? { extraIds: incomingExtraIds } : {}),
      };
      p.accounts.push(acct);
    }
    const detPlan = detectLocalProviderPlan(pid);
    if (detPlan?.plan) acct.plan = detPlan.plan;
    p.activeAccountId = acct.id;
    setAccountSecret(acct.authRef, rawKey);
    defaultQuotaEngine.clearThrottle(p.id, acct.id);
    saveProvidersConfig(cfg);
    const snapshot = await fetchQuota(p, acct, fetch, undefined, { force: true, reason: "add_key" });
    const alertRes = await evaluateProviderAlertIfEnabled(p, acct, snapshot);
    sendJson(res, 200, {
      ok: true,
      providerId: p.id,
      region: resolvedRegion || p.region || "",
      accountId: acct.id,
      config: publicProvidersView(),
      snapshot,
      history: getQuotaHistory(p.id, acct.id, 30),
      low_alerts: alertRes.active,
      quota_notifications: alertRes.notifications,
      quota_notification_deliveries: alertRes.deliveries,
    });
    return true;
  }
  if (pathname === "/api/cooperation/providers/config") {
    // Save whole config (enable/disable, order, add/remove provider/account, active ids).
    // Auto-populate account.plan from local tool config files when available;
    // if unavailable, preserve any existing plan without clearing it.
    const incoming = body.config || body;
    const prevCfg = loadProvidersConfig();
    const planHints = {};
    if (incoming && Array.isArray(incoming.providers)) {
      for (const p of incoming.providers) {
        if (!p || !Array.isArray(p.accounts)) continue;
        const prevP = prevCfg.providers.find((x) => x.id === p.id);
        if (prevP && p.activeAccountId && prevP.activeAccountId !== p.activeAccountId) {
          try { activateCliAuthSlot(p.id, p.activeAccountId); } catch {}
        }
        const detected = detectLocalProviderPlan(p.id);
        if (detected.plan) {
          const activeAcct = p.accounts.find((a) => a && a.id === p.activeAccountId) || p.accounts[0];
          if (activeAcct) activeAcct.plan = detected.plan;
          planHints[p.id] = detected;
        } else if (detected.reason) {
          planHints[p.id] = detected;
        }
      }
    }
    const cfg = saveProvidersConfig(incoming);
    // Clean up per-account unofficial channel switch state when an account is deleted
    for (const prevP of prevCfg.providers || []) {
      const nextP = (cfg.providers || []).find((x) => x.id === prevP.id);
      const nextIds = new Set((nextP?.accounts || []).map((a) => a.id));
      for (const prevA of prevP.accounts || []) {
        if (!nextIds.has(prevA.id)) {
          try { defaultQuotaEngine.clearAccountChannelSwitch(prevP.id, prevA.id); } catch {}
        }
      }
    }
    sendJson(res, 200, { ok: true, config: publicProvidersView(), saved: cfg.providers.length, planHints, channelSwitches: defaultQuotaEngine.getChannelSwitchesView() });
    return true;
  }
  if (pathname === "/api/cooperation/providers/bind-cli-slot") {
    const cfg = loadProvidersConfig();
    const p = cfg.providers.find((x) => x.id === body.providerId);
    const a = p?.accounts.find((x) => x.id === (body.accountId || p.activeAccountId));
    if (!p || !a) { sendJson(res, 404, { ok: false, error: "账号不存在" }); return true; }
    const resBind = bindCliAuthSlot(p.id, a.id);
    if (!resBind.ok) { sendJson(res, 400, resBind); return true; }
    defaultQuotaEngine.clearThrottle(p.id, a.id);
    const detected = detectLocalProviderPlan(p.id);
    if (detected.plan) {
      a.plan = detected.plan;
      saveProvidersConfig(cfg);
    }
    const snapshot = await fetchQuota(p, a, fetch, undefined, { force: true, reason: "bind_cli" });
    sendJson(res, 200, { ok: true, config: publicProvidersView(), snapshot });
    return true;
  }
  if (pathname === "/api/cooperation/providers/key") {
    const cfg = loadProvidersConfig();
    const p = cfg.providers.find((x) => x.id === body.providerId);
    const a = p?.accounts.find((x) => x.id === body.accountId);
    if (!a) { sendJson(res, 404, { ok: false, error: "账号不存在" }); return true; }
    setAccountSecret(a.authRef, String(body.key || "").trim());
    defaultQuotaEngine.clearThrottle(p.id, a.id);
    sendJson(res, 200, { ok: true, config: publicProvidersView() });
    return true;
  }
  if (pathname === "/api/cooperation/providers/wakeup") {
    const cfg = loadProvidersConfig();
    const p = cfg.providers.find((x) => x.id === body.providerId);
    const a = p?.accounts.find((x) => x.id === body.accountId) || p?.accounts[0];
    if (!p || !a) {
      sendJson(res, 404, { ok: false, error: "模型或账号不存在" });
      return true;
    }
    const wakeRes = await wakeupProvider5hWindow(p, a, fetch);
    sendJson(res, 200, {
      ...wakeRes,
      history: getQuotaHistory(p.id, a.id, 30),
    });
    return true;
  }
  if (pathname === "/api/cooperation/providers/quota") {
    const cfg = loadProvidersConfig();
    const p = cfg.providers.find((x) => x.id === body.providerId) || cfg.providers[0];
    const a = p.accounts.find((x) => x.id === body.accountId) || p.accounts[0];
    const cachedOnly = body.cachedOnly === true;
    const isAuto = Boolean(body.auto);
    const isForce = body.force === true || (!isAuto && !cachedOnly);
    const reason = String(body.reason || "");
    if (cachedOnly) {
      const cachedSnap = getCachedProviderSnapshot(p, a);
      sendJson(res, 200, {
        ok: true,
        cached: Boolean(cachedSnap),
        snapshot: cachedSnap || null,
        history: getQuotaHistory(p.id, a.id, 30),
      });
      return true;
    }
    const snapshot = await fetchQuota(p, a, fetch, undefined, { auto: isAuto || cachedOnly, force: isForce, reason });
    const localPlan = detectLocalProviderPlan(p.id);
    const resolvedPlan = String(snapshot?.plan || localPlan.plan || "").trim().slice(0, 20);
    const rawSnapAcct = String(snapshot?.accountLabel || snapshot?.unifiedRecord?.accountLabel || "").trim().slice(0, 48);
    const genericLabels = new Set(["主账号", "本机已登录", "API Key 账号", "微信已登录", "百炼 CLI 账号", "套餐 Key 账号"]);
    let configChanged = false;
    if (resolvedPlan && resolvedPlan !== a.plan) {
      a.plan = resolvedPlan;
      configChanged = true;
    }
    if (rawSnapAcct && !genericLabels.has(rawSnapAcct) && (!a.label || a.label === "主账号")) {
      a.label = rawSnapAcct;
      configChanged = true;
    }
    if (configChanged) {
      saveProvidersConfig(cfg);
    }
    const alertRes = await evaluateProviderAlertIfEnabled(p, a, snapshot);
    sendJson(res, 200, {
      ok: true,
      snapshot,
      ...(configChanged ? { config: publicProvidersView() } : {}),
      history: getQuotaHistory(p.id, a.id, 30),
      low_alerts: alertRes.active,
      quota_notifications: alertRes.notifications,
      quota_notification_deliveries: alertRes.deliveries,
    });
    return true;
  }
  if (pathname === "/api/cooperation/providers/import") {
    const cfg = saveProvidersConfig(body.config || body);
    sendJson(res, 200, { ok: true, config: publicProvidersView(), imported: cfg.providers.length });
    return true;
  }
  sendJson(res, 404, { ok: false, error: "unknown providers route" });
  return true;
}
