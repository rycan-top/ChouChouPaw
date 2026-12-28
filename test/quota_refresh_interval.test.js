import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { CLIENT_SCRIPT_PART as PROVIDERS_SCRIPT } from "../src/cooperation/web_client_providers.js";
import { CLIENT_SCRIPT_PART as SETTINGS_SCRIPT } from "../src/cooperation/web_client_settings.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

function createProvidersHarness({ initialStorage = {}, initialProviders = [], initialNow = 1_700_000_000_000 } = {}) {
  let fakeNow = initialNow;
  const store = new Map(Object.entries(initialStorage).map(([k, v]) => [k, String(v)]));
  const intervals = [];
  const timers = new Map();
  let nextTimerId = 1;
  const apiCalls = [];
  const nativeMuseCalls = [];
  const nativeWbCalls = [];
  let museResponder = () => ({ ok: true, used_pct: 40, plan: "Pro", reset_label: "下周一" });
  let wbResponder = () => ({ ok: true, remaining: 880, total: 1000, plan: "标准版", region: "cn" });

  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };

  const makeDummyEl = () => ({
    innerHTML: "",
    textContent: "",
    className: "",
    id: "",
    value: "",
    children: [],
    style: { setProperty() {}, removeProperty() {} },
    dataset: {},
    classList: {
      add() {},
      remove() {},
      toggle() {},
      contains(c) { return c === "active"; },
    },
    addEventListener() {},
    removeEventListener() {},
    appendChild(child) { return child; },
    removeChild(child) { return child; },
    insertBefore(child) { return child; },
    remove() {},
    setAttribute() {},
    getAttribute() { return null; },
    removeAttribute() {},
    getBoundingClientRect() { return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }; },
    querySelector: () => null,
    querySelectorAll: () => [],
    contains: () => false,
    closest: () => null,
    disabled: false,
  });
  const dummyEl = makeDummyEl();

  const docListeners = new Map();
  const document = {
    readyState: "complete",
    hidden: false,
    activeElement: null,
    documentElement: dummyEl,
    body: dummyEl,
    createElement: () => makeDummyEl(),
    getElementById: (id) => (id === "view-quota" || id === "providersRoot" ? dummyEl : null),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (ev, fn) => {
      if (!docListeners.has(ev)) docListeners.set(ev, []);
      docListeners.get(ev).push(fn);
    },
  };

  const windowObj = {
    localStorage,
    document,
    location: { reload() {} },
    webkit: {
      messageHandlers: {
        syncMuseAppQuota: {
          postMessage(msg) {
            nativeMuseCalls.push({ ...msg, at: fakeNow });
            queueMicrotask(() => {
              windowObj.__onNativeMuseQuotaResult(msg.reqId, museResponder(msg));
            });
          },
        },
        syncWorkBuddyAppQuota: {
          postMessage(msg) {
            nativeWbCalls.push({ ...msg, at: fakeNow });
            queueMicrotask(() => {
              windowObj.__onNativeWorkBuddyQuotaResult(msg.reqId, wbResponder(msg));
            });
          },
        },
      },
    },
  };

  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(fakeNow);
      else super(...args);
    }
    static now() { return fakeNow; }
    static parse(s) { return RealDate.parse(s); }
    static UTC(...args) { return RealDate.UTC(...args); }
  }

  const cfgObj = {
    providers: structuredClone(initialProviders),
  };

  async function api(url, opts = {}) {
    const body = opts.body ? JSON.parse(opts.body) : null;
    apiCalls.push({ url, body, at: fakeNow });
    if (url === "/api/cooperation/providers") {
      return { ok: true, config: structuredClone(cfgObj), unifiedRecords: [] };
    }
    if (url === "/api/cooperation/providers/muse-sync") {
      const p = cfgObj.providers.find((x) => x.id === "muse");
      if (p?.accounts?.[0]) {
        p.accounts[0].museSync = { usedPercent: body.usedPercent, syncedAt: new RealDate(fakeNow).toISOString() };
      }
      return {
        ok: true,
        config: structuredClone(cfgObj),
        snapshot: { providerId: "muse", accountId: body.accountId, source: "muse_app_ax", updatedAt: new RealDate(fakeNow).toISOString(), windows: [] },
        history: [],
      };
    }
    if (url === "/api/cooperation/providers/workbuddy-sync") {
      const pid = body.region === "intl" ? "workbuddy-intl" : "workbuddy";
      const p = cfgObj.providers.find((x) => x.id === pid);
      if (p?.accounts?.[0]) {
        p.accounts[0].workbuddySync = { remaining: body.remaining, syncedAt: new RealDate(fakeNow).toISOString() };
      }
      return {
        ok: true,
        config: structuredClone(cfgObj),
        snapshot: { providerId: pid, accountId: body.accountId, source: "workbuddy_panel_ax", updatedAt: new RealDate(fakeNow).toISOString(), credits: { remaining: body.remaining, total: body.total } },
        history: [],
      };
    }
    if (url === "/api/cooperation/providers/quota") {
      return {
        ok: true,
        snapshot: {
          providerId: body.providerId,
          accountId: body.accountId,
          source: body.providerId === "codex" ? "unofficial" : "official",
          updatedAt: new RealDate(fakeNow).toISOString(),
          windows: [],
        },
        history: [],
      };
    }
    return { ok: true };
  }

  const ctx = {
    window: windowObj,
    document,
    localStorage,
    Date: FakeDate,
    console,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    JSON,
    Promise,
    RegExp,
    Error,
    encodeURIComponent,
    decodeURIComponent,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    setTimeout: (fn, ms = 0) => {
      const id = nextTimerId++;
      if (Number(ms) < 5000) {
        const handle = setImmediate(() => { timers.delete(id); fn(); });
        timers.set(id, handle);
      } else {
        timers.set(id, null);
      }
      return id;
    },
    clearTimeout: (id) => {
      const handle = timers.get(id);
      if (handle) clearImmediate(handle);
      timers.delete(id);
    },
    setInterval: (fn, ms) => {
      const id = nextTimerId++;
      intervals.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearInterval: (id) => {
      const hit = intervals.find((t) => t.id === id);
      if (hit) hit.cleared = true;
    },
    api,
    toast: () => {},
    esc: (s) => String(s ?? ""),
    provRenderOverride: () => {},
  };

  // Expose internal helpers cleanly at the end of script for black-box verification
  const scriptWithProbe = `(function() {\n${PROVIDERS_SCRIPT}\nwindow.__testProbe = {\n  autoRefresh: (reason) => provAutoRefreshAll(reason),\n  fetchAll: (opts) => provFetchAll(opts),\n  getPollTs: () => ({ ...provLastAutoPollByKey }),\n  getIntervalSec: () => provRefreshIntervalMin,\n};\n})();`;
  vm.runInNewContext(scriptWithProbe, ctx, { filename: "web_client_providers.js" });

  async function flushMicrotasks(rounds = 12) {
    for (let i = 0; i < rounds; i++) {
      await new Promise((r) => setImmediate(r));
    }
  }

  return {
    window: windowObj,
    intervals,
    apiCalls,
    nativeMuseCalls,
    nativeWbCalls,
    store,
    advanceMs(ms) { fakeNow += ms; },
    setNow(ts) { fakeNow = ts; },
    setMuseResponder(fn) { museResponder = fn; },
    setWbResponder(fn) { wbResponder = fn; },
    flushMicrotasks,
    getActiveInterval() { return intervals.find((t) => !t.cleared) || null; },
  };
}

const SAMPLE_PROVIDERS = [
  {
    id: "muse",
    name: "Muse（个人版）",
    adapter: "muse_app",
    enabled: true,
    activeAccountId: "muse-main",
    accounts: [{ id: "muse-main", label: "主账号" }],
  },
  {
    id: "workbuddy",
    name: "WorkBuddy",
    adapter: "local_auto",
    enabled: true,
    activeAccountId: "wb-main",
    accounts: [{ id: "wb-main", label: "主账号", hasKey: false }],
  },
  {
    id: "codex",
    name: "Codex",
    adapter: "local_auto",
    enabled: true,
    activeAccountId: "codex-main",
    accounts: [{ id: "codex-main", label: "主账号" }],
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    adapter: "balance_api",
    enabled: true,
    activeAccountId: "ds-main",
    accounts: [{ id: "ds-main", label: "主账号", hasKey: true }],
  },
];

// 1. Verify 1x (official), 2x (unofficial), and 5x (Muse & WorkBuddy panel-sync) intervals
{
  const h = createProvidersHarness({
    initialStorage: { gc_quota_refresh_sec: "60" },
    initialProviders: SAMPLE_PROVIDERS,
  });
  await h.flushMicrotasks();

  // Startup auto refresh fires once for all 4 providers (no prior timestamp)
  assert.equal(h.nativeMuseCalls.length, 1, "Muse should sync once on initial startup");
  assert.equal(h.nativeWbCalls.length, 1, "WorkBuddy should sync once on initial startup");
  assert.equal(h.apiCalls.filter((c) => c.url === "/api/cooperation/providers/quota" && c.body.providerId === "codex").length, 1);
  assert.equal(h.apiCalls.filter((c) => c.url === "/api/cooperation/providers/quota" && c.body.providerId === "deepseek").length, 1);

  const pollTs = h.window.__testProbe.getPollTs();
  assert.ok(pollTs["muse:muse-main"] > 0, "Muse auto poll timestamp MUST be recorded after native sync");
  assert.ok(pollTs["workbuddy:wb-main"] > 0, "WorkBuddy auto poll timestamp MUST be recorded after native sync");

  // Tick 1 (+60s): official (1x) refreshes; unofficial (2x=120s) and panel-sync (5x=300s) MUST NOT refresh
  h.advanceMs(60_000);
  await h.window.__testProbe.autoRefresh("poll");
  await h.flushMicrotasks();
  assert.equal(h.apiCalls.filter((c) => c.url === "/api/cooperation/providers/quota" && c.body.providerId === "deepseek").length, 2, "Official 1x refreshes at 60s");
  assert.equal(h.apiCalls.filter((c) => c.url === "/api/cooperation/providers/quota" && c.body.providerId === "codex").length, 1, "Unofficial 2x skipped at 60s");
  assert.equal(h.nativeMuseCalls.length, 1, "Muse 5x MUST NOT refresh at 60s");
  assert.equal(h.nativeWbCalls.length, 1, "WorkBuddy 5x MUST NOT refresh at 60s");

  // Tick 2 (+120s total): official + unofficial refresh; Muse & WorkBuddy still skipped
  h.advanceMs(60_000);
  await h.window.__testProbe.autoRefresh("poll");
  await h.flushMicrotasks();
  assert.equal(h.apiCalls.filter((c) => c.url === "/api/cooperation/providers/quota" && c.body.providerId === "deepseek").length, 3);
  assert.equal(h.apiCalls.filter((c) => c.url === "/api/cooperation/providers/quota" && c.body.providerId === "codex").length, 2, "Unofficial 2x refreshes at 120s");
  assert.equal(h.nativeMuseCalls.length, 1, "Muse 5x MUST NOT refresh at 120s");
  assert.equal(h.nativeWbCalls.length, 1, "WorkBuddy 5x MUST NOT refresh at 120s");

  // Tick 4 (+240s total): Muse & WorkBuddy still skipped (< 300s - 3s slack)
  h.advanceMs(120_000);
  await h.window.__testProbe.autoRefresh("poll");
  await h.flushMicrotasks();
  assert.equal(h.nativeMuseCalls.length, 1, "Muse 5x MUST NOT refresh at 240s");
  assert.equal(h.nativeWbCalls.length, 1, "WorkBuddy 5x MUST NOT refresh at 240s");

  // Tick 5 (+299s total, inside 3s jitter slack for 300s): Muse & WorkBuddy refresh right on time
  h.advanceMs(59_000);
  await h.window.__testProbe.autoRefresh("poll");
  await h.flushMicrotasks();
  assert.equal(h.nativeMuseCalls.length, 2, "Muse 5x refreshes at 5th interval tick");
  assert.equal(h.nativeWbCalls.length, 2, "WorkBuddy 5x refreshes at 5th interval tick");

  // Manual force refresh bypasses 5x throttle immediately
  h.advanceMs(5_000);
  await h.window.__gcProvForceRefresh();
  await h.flushMicrotasks();
  assert.equal(h.nativeMuseCalls.length, 3, "Manual refresh bypasses Muse 5x gate");
  assert.equal(h.nativeWbCalls.length, 3, "Manual refresh bypasses WorkBuddy 5x gate");
}

// 2. Cold restart with recent syncedAt on account MUST respect 5x interval without re-syncing immediately
{
  const now = 1_700_001_000_000;
  const twoMinAgoIso = new Date(now - 120_000).toISOString();
  const providersWithRecentSync = [
    {
      id: "muse",
      name: "Muse（个人版）",
      adapter: "muse_app",
      enabled: true,
      activeAccountId: "muse-main",
      accounts: [{ id: "muse-main", label: "主账号", museSync: { usedPercent: 35, syncedAt: twoMinAgoIso } }],
    },
    {
      id: "workbuddy",
      name: "WorkBuddy",
      adapter: "local_auto",
      enabled: true,
      activeAccountId: "wb-main",
      accounts: [{ id: "wb-main", label: "主账号", hasKey: false, workbuddySync: { remaining: 500, syncedAt: twoMinAgoIso } }],
    },
  ];
  const h = createProvidersHarness({
    initialNow: now,
    initialStorage: { gc_quota_refresh_sec: "60" }, // 5x = 300s, syncedAt is only 120s ago
    initialProviders: providersWithRecentSync,
  });
  await h.flushMicrotasks();
  assert.equal(h.nativeMuseCalls.length, 0, "Cold start must respect Muse syncedAt within 5x window");
  assert.equal(h.nativeWbCalls.length, 0, "Cold start must respect WorkBuddy syncedAt within 5x window");
}

// 3. Disabling auto refresh (0) MUST block wake & poll triggers
{
  const h = createProvidersHarness({
    initialStorage: { gc_quota_refresh_sec: "0" },
    initialProviders: SAMPLE_PROVIDERS,
  });
  await h.flushMicrotasks();
  assert.equal(h.nativeMuseCalls.length, 0, "Startup auto-refresh skipped when auto-refresh is disabled");
  assert.equal(h.nativeWbCalls.length, 0, "Startup auto-refresh skipped when auto-refresh is disabled");
  assert.equal(h.getActiveInterval(), null, "No poll timer active when disabled");

  h.advanceMs(600_000);
  h.window.__gcProvOnWake("focus");
  h.window.__gcProvOnWake("system_wake");
  await h.flushMicrotasks();
  assert.equal(h.nativeMuseCalls.length, 0, "Wake must NOT trigger Muse refresh when disabled");
  assert.equal(h.nativeWbCalls.length, 0, "Wake must NOT trigger WorkBuddy refresh when disabled");
}

// 4. Silent skip on Muse/WorkBuddy during auto poll still records throttle timestamp and avoids fallback quota POST
{
  const h = createProvidersHarness({
    initialStorage: { gc_quota_refresh_sec: "60" },
    initialProviders: SAMPLE_PROVIDERS.slice(0, 2),
  });
  h.setMuseResponder(() => ({ ok: false, silent_skip: true, reason: "app_not_running" }));
  h.setWbResponder(() => ({ ok: false, silent_skip: true, reason: "app_not_running" }));
  await h.flushMicrotasks();
  assert.equal(h.nativeMuseCalls.length, 1);
  assert.equal(h.nativeWbCalls.length, 1);
  assert.equal(h.apiCalls.filter((c) => c.url === "/api/cooperation/providers/quota").length, 0, "Auto silent_skip must not fall through to /providers/quota");

  h.advanceMs(60_000);
  await h.window.__testProbe.autoRefresh("poll");
  await h.flushMicrotasks();
  assert.equal(h.nativeMuseCalls.length, 1, "Muse silent_skip still honors 5x backoff");
  assert.equal(h.nativeWbCalls.length, 1, "WorkBuddy silent_skip still honors 5x backoff");
}

// 5. Swift native passive Muse reader guard: MUST be strictly read-only (never call syncMuseAppQuota / openMuseSettingsViaMenuBar)
{
  const swiftSrc = fs.readFileSync(path.join(repoRoot, "apps/gemini-cooperation-menubar/gemini_quota.swift"), "utf8");
  const startIdx = swiftSrc.indexOf("func maybePassiveReadMuseQuota()");
  assert.ok(startIdx > 0, "maybePassiveReadMuseQuota must exist");
  const nextMark = swiftSrc.indexOf("// MARK: - WorkBuddy", startIdx);
  const body = swiftSrc.slice(startIdx, nextMark > startIdx ? nextMark : startIdx + 1200);
  assert.ok(!body.includes("syncMuseAppQuota("), "maybePassiveReadMuseQuota must NOT call syncMuseAppQuota (bypasses 5x interval)");
  assert.ok(!body.includes("openMuseSettingsViaMenuBar("), "maybePassiveReadMuseQuota must NOT open Muse settings menu");
  assert.ok(body.includes("readMuseUsageSnapshotFromWindow("), "maybePassiveReadMuseQuota should stay strictly read-only");

  // 5b. Background silentOnly for BOTH Muse and WorkBuddy MUST short-circuit before opening settings menus (zero popups / zero focus steal)
  const museSyncIdx = swiftSrc.indexOf("func syncMuseAppQuota(");
  const museMenuIdx = swiftSrc.indexOf("openMuseSettingsViaMenuBar(appEl)", museSyncIdx);
  assert.ok(museSyncIdx > 0 && museMenuIdx > museSyncIdx);
  assert.ok(
    swiftSrc.slice(museSyncIdx, museMenuIdx).includes("if silentOnly {"),
    "syncMuseAppQuota must short-circuit on silentOnly BEFORE opening Muse settings menu",
  );
  const wbSyncIdx = swiftSrc.indexOf("func syncWorkBuddyAppQuota(");
  const wbMenuIdx = swiftSrc.indexOf("openWorkBuddySettingsViaMenuBar(appEl)", wbSyncIdx);
  assert.ok(wbSyncIdx > 0 && wbMenuIdx > wbSyncIdx);
  assert.ok(
    swiftSrc.slice(wbSyncIdx, wbMenuIdx).includes("if silentOnly {"),
    "syncWorkBuddyAppQuota must short-circuit on silentOnly BEFORE opening WorkBuddy settings menu",
  );
}

// 6. db_sync.js has no duplicate quota_refresh_interval_sec keys & settings client uses restartQuotaPillPollTimer
{
  const dbSyncSrc = fs.readFileSync(path.join(repoRoot, "src/cooperation/db_sync.js"), "utf8");
  const secKeyMatches = dbSyncSrc.match(/\bquota_refresh_interval_sec\s*:/g) || [];
  assert.equal(secKeyMatches.length, 1, "db_sync.js must not declare duplicate quota_refresh_interval_sec keys");
  assert.ok(SETTINGS_SCRIPT.includes("restartQuotaPillPollTimer"), "web_client_settings.js must drive top quota poll timer from configured interval");
}

// 7. Gemini App 5h reset time anchored to synced_at + expired guard (never rolls +24h to 20+ hours) & boot auto-refresh
{
  const { resolveResetLabelToIso } = await import("../src/cooperation/quota.js");
  // Simulate local 02:56 sync with reset label "06:58" -> must anchor to 06:58 SAME day (~4h02m after sync)
  const syncLocal = new Date(2026, 11, 28, 2, 56, 0, 0);
  const resolvedIso = resolveResetLabelToIso("06:58", syncLocal.toISOString(), { maxWindowHours: 5 });
  assert.ok(resolvedIso, "resolveResetLabelToIso must resolve HH:MM");
  const expectedLocal = new Date(2026, 11, 28, 6, 58, 0, 0);
  assert.equal(Date.parse(resolvedIso), expectedLocal.getTime(), "06:58 synced at 02:56 must resolve to same-day 06:58");

  // Later at 10:25 local (past 06:58), provCountdownText must report expired instead of rolling +24h to "20小时33分钟后重置"
  const ten25Local = new Date(2026, 11, 28, 10, 25, 0, 0).getTime();
  const h = createProvidersHarness({
    initialNow: ten25Local,
    initialStorage: { gc_quota_refresh_sec: "180" },
    initialProviders: [],
  });
  await h.flushMicrotasks();
  const expiredByIso = h.window.__gcProvCountdownText(resolvedIso, "06:58", "后重置", { syncedAt: syncLocal.toISOString(), maxWindowHours: 5 });
  assert.equal(expiredByIso, "已过重置 · 待同步", "Expired 5h resetAt must show 已过重置 · 待同步");

  const expiredByLabel = h.window.__gcProvCountdownText("", "06:58", "后重置", { syncedAt: syncLocal.toISOString(), maxWindowHours: 5 });
  assert.equal(expiredByLabel, "已过重置 · 待同步", "Expired 5h HH:MM anchored to syncedAt must never roll +24h");

  // Even without syncedAt, a 5h window whose HH:MM rolls +24h (>6h away) must be guarded as expired
  const expiredNoAnchor = h.window.__gcProvCountdownText("", "06:58", "后重置", { maxWindowHours: 5 });
  assert.equal(expiredNoAnchor, "已过重置 · 待同步", "5h window without anchor must never display 20+ hours remaining");

  // Valid future 5h window (e.g. 13:55 from 10:25 = 3h30m) displays accurate countdown
  const validFuture = h.window.__gcProvCountdownText("", "13:55", "后重置", { syncedAt: new Date(ten25Local).toISOString(), maxWindowHours: 5 });
  assert.equal(validFuture, "3小时30分钟后重置", "Valid future 5h reset renders accurate countdown");

  // Startup boot auto-refresh hooks exist in Swift & settings
  const menubarSrc = fs.readFileSync(path.join(repoRoot, "apps/gemini-cooperation-menubar/menubar.swift"), "utf8");
  const webDelSrc = fs.readFileSync(path.join(repoRoot, "apps/gemini-cooperation-menubar/web_delegates.swift"), "utf8");
  assert.ok(menubarSrc.includes("for bootDelay in [5.0, 32.0]"), "menubar.swift schedules early boot passive Gemini quota read");
  assert.ok(webDelSrc.includes('notifyWebPanelWake(reason: "startup")'), "web_delegates.swift notifies web panel on startup load finish");
  assert.ok(SETTINGS_SCRIPT.includes("maybeAutoSyncGeminiAppIfStale"), "web_client_settings.js auto-syncs stale Gemini App quota on boot/wake");
}

console.log("quota_refresh_interval.test.js passed");
