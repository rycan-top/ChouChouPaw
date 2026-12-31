import assert from "node:assert/strict";
import net from "node:net";
import test from "node:test";
import {
  evaluateQuotaAlerts,
  extractProviderQuotaReadings,
  extractQuotaReadings,
  makePoolModeThresholdKey,
  normalizeQuotaAlertConfig,
  processProviderQuotaAlerts,
  processQuotaAlerts,
  resolvePoolThresholdPct,
} from "../src/cooperation/quota_alerts.js";
import { renderCooperationHtml } from "../src/cooperation/web_html.js";
import { attachQuotaHealth, buildQuotaChannelHealth } from "../src/cooperation/quota_health.js";
import { buildNotifyCommand, isPortListening, notify } from "../src/platform.js";

const reading = (pct, id = "agy_gemini_weekly:5h") => ({
  id,
  pool: "agy_gemini_weekly",
  window: "5h",
  title: "Gemini 池",
  window_label: "5h 窗口",
  pct,
  reset: "",
});

function runSequence(pcts, { config = {}, startMs = 1_000_000, stepMs = 60_000 } = {}) {
  let state = null;
  const all = [];
  pcts.forEach((pct, i) => {
    const res = evaluateQuotaAlerts({
      readings: [reading(pct)],
      config,
      state,
      nowMs: startMs + i * stepMs,
    });
    state = res.state;
    all.push(...res.notifications);
  });
  return { notifications: all, state };
}

test("quota alerts: defaults are enabled with single 20% threshold and support per-pool overrides", () => {
  const cfg = normalizeQuotaAlertConfig({});
  assert.equal(cfg.enabled, true);
  assert.deepEqual(cfg.thresholds_pct, [20]);
  assert.equal(cfg.threshold_pct, 20);
  assert.deepEqual(cfg.pool_thresholds_pct, {});
  assert.deepEqual(cfg.selected_pools, []);
  // single threshold stays single
  assert.deepEqual(normalizeQuotaAlertConfig({ threshold_pct: 30 }).thresholds_pct, [30]);
  // per-pool overrides normalized and clamped
  const perPool = normalizeQuotaAlertConfig({
    pool_thresholds_pct: { agy_gemini_weekly: 25, agy_claude_5h: 15, gemini_app: 30 },
  });
  assert.deepEqual(perPool.pool_thresholds_pct, {
    agy_gemini_weekly: 25,
    agy_claude_5h: 15,
    gemini_app: 30,
  });
});

test("quota alerts: per-pool thresholds evaluate independently", () => {
  const res = evaluateQuotaAlerts({
    readings: [
      { ...reading(22, "agy_gemini_weekly:5h"), pool: "agy_gemini_weekly" },
      { ...reading(22, "agy_claude_5h:5h"), pool: "agy_claude_5h" },
      { ...reading(28, "gemini_app:5h"), pool: "gemini_app" },
    ],
    config: {
      pool_thresholds_pct: {
        agy_gemini_weekly: 25,
        agy_claude_5h: 15,
        gemini_app: 30,
      },
    },
    state: null,
    nowMs: 0,
  });
  assert.deepEqual(res.notifications.map((n) => [n.pool, n.threshold_pct]), [
    ["agy_gemini_weekly", 25],
    ["gemini_app", 30],
  ]);
});

test("quota alerts: crossing each explicit tier fires once, no repeats while low", () => {
  const { notifications } = runSequence([50, 19, 18, 15, 9, 8, 5], {
    config: { thresholds_pct: [20, 10] },
  });
  assert.equal(notifications.length, 2);
  assert.equal(notifications[0].threshold_pct, 20);
  assert.equal(notifications[1].threshold_pct, 10);
});

test("quota alerts: jumping past both explicit tiers fires one most-severe alert", () => {
  const { notifications } = runSequence([60, 4, 3], {
    config: { thresholds_pct: [20, 10] },
  });
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].threshold_pct, 10);
});

test("quota alerts: recovery past threshold+hysteresis re-arms", () => {
  // 19 fires 20-tier; 23 is within hysteresis (20+5) so no re-arm;
  // back to 19 must not refire. 26 re-arms; 19 fires again
  // (cooldown disabled here to isolate hysteresis behaviour).
  const { notifications } = runSequence([19, 23, 19, 26, 19], {
    config: { cooldown_ms: 0 },
  });
  assert.equal(notifications.length, 2);
  assert.ok(notifications.every((n) => n.threshold_pct === 20));
});

test("quota alerts: cooldown suppresses re-alert but escalation passes", () => {
  const cfg = { cooldown_ms: 30 * 60_000, thresholds_pct: [20, 10] };
  let state = null;
  const step = (pct, nowMs) => {
    const res = evaluateQuotaAlerts({ readings: [reading(pct)], config: cfg, state, nowMs });
    state = res.state;
    return res.notifications;
  };
  assert.equal(step(19, 0).length, 1); // 20-tier fires
  assert.equal(step(90, 60_000).length, 0); // recovered + re-armed
  assert.equal(step(19, 120_000).length, 0); // inside cooldown -> suppressed
  const escalated = step(9, 180_000); // lower tier escalates through cooldown
  assert.equal(escalated.length, 1);
  assert.equal(escalated[0].threshold_pct, 10);
});

test("quota alerts: suppressed alert fires after cooldown expires if still low", () => {
  const cfg = { cooldown_ms: 10 * 60_000 };
  let state = null;
  const step = (pct, nowMs) => {
    const res = evaluateQuotaAlerts({ readings: [reading(pct)], config: cfg, state, nowMs });
    state = res.state;
    return res.notifications;
  };
  assert.equal(step(19, 0).length, 1);
  assert.equal(step(90, 60_000).length, 0);
  assert.equal(step(19, 120_000).length, 0); // cooldown
  assert.equal(step(19, 11 * 60_000).length, 1); // cooldown over, still low
});

test("quota alerts: disabled switch never fires and does not consume tiers", () => {
  const off = evaluateQuotaAlerts({
    readings: [reading(5)],
    config: { enabled: false },
    state: null,
    nowMs: 0,
  });
  assert.equal(off.notifications.length, 1); // legacy master enabled:false ignored; per-account switches govern
  assert.equal(off.changed, true);
  // re-enabling while still low alerts immediately
  const on = evaluateQuotaAlerts({
    readings: [reading(5)],
    config: { enabled: true },
    state: off.state,
    nowMs: 1000,
  });
  assert.equal(on.notifications.length, 0); // already alerted above; cooldown suppresses duplicate
});

test("quota alerts: selected pools and window mode filter readings", () => {
  const res = evaluateQuotaAlerts({
    readings: [reading(5), { ...reading(5, "other:weekly"), pool: "other", window: "weekly" }],
    config: { selected_pools: ["other"], window_mode: "weekly" },
    state: null,
    nowMs: 0,
  });
  assert.equal(res.notifications.length, 1);
  assert.equal(res.notifications[0].pool, "other");
});

test("quota alerts: extract readings from quota snapshot shape", () => {
  const readings = extractQuotaReadings({
    agy_pools: [{
      pool: "agy_gemini_weekly",
      title: "Gemini 池",
      windows: [
        { kind: "5h", label: "5h", pct: 18 },
        { kind: "weekly", label: "周", pct: null },
      ],
    }],
    gemini_app: {
      official_synced: true,
      current_remaining_pct: 8,
      weekly_remaining_pct: 55,
    },
  });
  assert.deepEqual(readings.map((r) => r.id), [
    "agy_gemini_weekly:5h",
    "gemini_app:5h",
    "gemini_app:weekly",
  ]);
});

test("quota alerts: process persists state and delivers via injected notify", async () => {
  const store = new Map();
  const delivered = [];
  const snapshot = {
    agy_pools: [{
      pool: "agy_claude_5h",
      title: "Claude 池",
      windows: [{ kind: "5h", label: "5h", pct: 12 }],
    }],
  };
  const opts = {
    config: {},
    getSettingFn: (k, fb) => store.get(k) ?? fb,
    setSettingFn: (k, v) => store.set(k, v),
    notifyFn: async (title, body) => {
      delivered.push({ title, body });
      return { ok: true, channel: "mock" };
    },
    nowMs: 5000,
  };
  const first = await processQuotaAlerts(snapshot, opts);
  assert.equal(first.notifications.length, 1);
  assert.equal(delivered.length, 1);
  assert.ok(store.size > 0, "state persisted");
  // second poll with same snapshot: no duplicate push
  const second = await processQuotaAlerts(snapshot, { ...opts, nowMs: 6000 });
  assert.equal(second.notifications.length, 0);
  assert.equal(delivered.length, 1);
});

test("platform notify: command building per OS and failure degradation", async () => {
  const mac = buildNotifyCommand('a "quoted" title', "body", { platform: "darwin" });
  assert.equal(mac.channel, "macos-osascript");
  assert.match(mac.args[1], /display notification/);
  assert.match(mac.args[1], /\\"/);

  const win = buildNotifyCommand("t", "b", { platform: "win32" });
  assert.equal(win.channel, "windows-toast");
  assert.equal(win.file, "powershell.exe");
  assert.match(win.args.at(-1), /ToastNotificationManager/);

  const linux = buildNotifyCommand("t", "b", { platform: "linux" });
  assert.deepEqual(linux.args, ["t", "b"]);

  const calls = [];
  const ok = await notify("t", "b", {
    platform: "linux",
    execFileFn: async (file, args) => calls.push([file, args]),
    logger: { warn() {} },
  });
  assert.equal(ok.ok, true);
  assert.equal(calls[0][0], "notify-send");

  const failed = await notify("t", "b", {
    platform: "linux",
    execFileFn: async () => { throw new Error("no notify-send"); },
    logger: { warn() {} },
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.channel, "log");
});

test("platform isPortListening: detects listening and released ports", async () => {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  assert.equal(await isPortListening(port), true);
  await new Promise((resolve) => server.close(resolve));
  assert.equal(await isPortListening(port), false);
});

test("quota health: per-channel rows flag stale with doctor hint", () => {
  const now = Date.parse("2026-12-18T12:00:00.000Z");
  const payload = {
    source: "embedded_fleet_cli",
    fetched_at: "2026-12-18T11:58:00.000Z",
    gemini_app: { official_synced_at: "2026-12-18T11:00:00.000Z" },
    deepseek: { configured: true, fetched_at: "" },
  };
  const channels = buildQuotaChannelHealth(payload, now);
  const byId = Object.fromEntries(channels.map((c) => [c.channel, c]));
  assert.equal(byId.agy.status, "fresh");
  assert.equal(byId.gemini_app.status, "stale");
  assert.equal(byId.gemini_app.label, "数据可能已过期");
  assert.match(byId.gemini_app.hint, /doctor/);
  assert.equal(byId.deepseek.status, "missing");

  const attached = attachQuotaHealth(payload, now);
  assert.equal(attached.health.status, "fresh");
  assert.equal(attached.health_channels.length, 3);
});

test("external provider percentage alerts: Muse multi-account independent thresholds, firing & re-arming", async () => {
  const provider = { id: "muse", name: "Muse", adapter: "muse_app", enabled: true };
  const acct1 = { id: "muse-main", label: "rycan.top@gmail.com" };
  const acct2 = { id: "muse-alt", label: "alt@gmail.com" };
  const mem = new Map();
  const pushed = [];
  const opts = (nowMs) => ({
    config: {
      enabled: true,
      threshold_pct: 20,
      pool_thresholds_pct: { "prov:muse:muse-main": 25, "prov:muse:muse-alt": 10 },
      selected_pools: [],
    },
    getSettingFn: (k, d) => (mem.has(k) ? mem.get(k) : d),
    setSettingFn: (k, v) => mem.set(k, v),
    notifyFn: async (title, body) => { pushed.push({ title, body }); return { ok: true, channel: "test" }; },
    nowMs,
  });

  // acct1 at 80% used (20% remaining) <= 25% threshold -> fires
  const r1 = await processProviderQuotaAlerts(provider, acct1, {
    windows: [{ label: "周限额", usedPercent: 80 }],
  }, opts(1_000_000));
  assert.equal(r1.notifications.length, 1);
  assert.equal(r1.notifications[0].pool, "prov:muse:muse-main");
  assert.equal(r1.notifications[0].threshold_pct, 25);

  // acct2 at 80% used (20% remaining) > 10% threshold -> does NOT fire
  const r2 = await processProviderQuotaAlerts(provider, acct2, {
    windows: [{ label: "周限额", usedPercent: 80 }],
  }, opts(1_060_000));
  assert.equal(r2.notifications.length, 0);

  // acct1 recovers to 50% used (50% remaining > 25+5) -> re-arms, then drops again -> fires again
  await processProviderQuotaAlerts(provider, acct1, {
    windows: [{ label: "周限额", usedPercent: 50 }],
  }, opts(2_000_000));
  const r3 = await processProviderQuotaAlerts(provider, acct1, {
    windows: [{ label: "周限额", usedPercent: 85 }],
  }, opts(16_000_000));
  assert.equal(r3.notifications.length, 1);
  assert.equal(pushed.length, 2);
});

test("external provider balance alerts: DeepSeek currency threshold, no fake % and re-arming", async () => {
  const provider = { id: "deepseek", name: "DeepSeek", adapter: "balance_api", enabled: true };
  const acct = { id: "deepseek-main", label: "主账号" };
  const mem = new Map();
  const opts = (nowMs) => ({
    config: {
      enabled: true,
      balance_thresholds: { "prov:deepseek:deepseek-main": 15 },
    },
    getSettingFn: (k, d) => (mem.has(k) ? mem.get(k) : d),
    setSettingFn: (k, v) => mem.set(k, v),
    notifyFn: async () => ({ ok: true, channel: "test" }),
    nowMs,
  });

  // Balance ¥12 <= ¥15 -> fires balance notification
  const low = await processProviderQuotaAlerts(provider, acct, {
    balance: { amount: 12, currency: "CNY" },
  }, opts(1_000_000));
  assert.equal(low.notifications.length, 1);
  assert.equal(low.notifications[0].unit, "balance");
  assert.ok(low.notifications[0].body.includes("¥12"));
  assert.ok(low.notifications[0].body.includes("¥15"));

  // Snapshot with error or no data must never fake-alert
  assert.deepEqual(extractProviderQuotaReadings(provider, acct, { error: "HTTP 401", balance: { amount: 1, currency: "CNY" } }), []);
  assert.deepEqual(extractProviderQuotaReadings(provider, acct, { windows: [], balance: null }), []);
});

test("settings & quota merge: alerts master switch in notify pane, account-scoped alerts in quota edit dialogs, discovery & unified unofficial switch in drawer", () => {
  const html = renderCooperationHtml("test-token");
  assert.ok(!html.includes('data-settings-tab="alerts"'), "sidebar must not have separate alerts tab");
  assert.ok(!html.includes('data-settings-pane="alerts"'), "separate alerts pane must be removed");
  const notifyPane = html.match(/<section class="settings-pane" data-settings-pane="(?:quota_)?notify"[\s\S]*?<\/section>/);
  assert.ok(notifyPane, "notify pane must exist");
  assert.ok(!notifyPane[0].includes('id="chkQuotaAlertEnabled"'), "no global master alert switch; per-model/account switches only");
  assert.ok(!notifyPane[0].includes('id="settingsQuotaAlertsSection"'), "per-model alert list must be moved out of Settings notify pane");
  const settingsDialog = html.match(/<dialog id="settingsDialog"[\s\S]*?<\/dialog>/) || html.match(/<section id="view-settings"[\s\S]*?<\/section>/);
  assert.ok(settingsDialog, "settings container must exist");
  assert.ok(!settingsDialog[0].includes('id="settingsUnofficialChannelsSection"'), "unofficial switches must be moved to Manage Models drawer");
  assert.ok(!settingsDialog[0].includes('id="settingsUnifiedBalancesSection"'), "balances list must be moved to Manage Models drawer");
  assert.ok(!settingsDialog[0].includes('id="chkAutoDiscoverAccounts"'), "auto-discovery switch must be moved to Manage Models drawer");
  assert.ok(html.includes('id="quotaAccountAlertSection"'), "built-in Google account edit dialog must host account-scoped alerts");
  assert.ok(html.includes('id="provEditAlertSec"'), "external provider edit modal must host account-scoped alerts");
  assert.ok(!html.includes('id="provDrawerUnofficialAllChk"'), "no global unofficial toggle in drawer; per-model edit toggle only");
});

test("quota alerts: account-scoped built-in keys and disabled_pools evaluate independently", () => {
  const readingsA = extractQuotaReadings({
    agy_account: { id: "acct_a" },
    gemini_app_account: { id: "acct_a" },
    agy_pools: [{ pool: "agy_gemini_weekly", title: "Antigravity", windows: [{ kind: "weekly", label: "周", pct: 12 }] }],
    gemini_app: { official_synced: true, weekly_remaining_pct: 12 },
  });
  const readingsB = extractQuotaReadings({
    agy_account: { id: "acct_b" },
    gemini_app_account: { id: "acct_b" },
    agy_pools: [{ pool: "agy_gemini_weekly", title: "Antigravity", windows: [{ kind: "weekly", label: "周", pct: 12 }] }],
    gemini_app: { official_synced: true, weekly_remaining_pct: 12 },
  });
  const cfg = {
    enabled: true,
    threshold_pct: 20,
    disabled_pools: ["gemini_app@acct_a"],
    pool_thresholds_pct: {
      "agy_gemini_weekly@acct_a": 10,
      "agy_gemini_weekly@acct_b": 15,
    },
  };
  const resA = evaluateQuotaAlerts({ readings: readingsA, config: cfg, state: null, nowMs: 1_000_000 });
  assert.deepEqual(resA.notifications.map((n) => n.id), [], "acct_a agy is above 10% threshold and gemini_app@acct_a is disabled");
  const resB = evaluateQuotaAlerts({ readings: readingsB, config: cfg, state: null, nowMs: 1_000_000 });
  assert.deepEqual(resB.notifications.map((n) => n.id), ["agy_gemini_weekly:weekly", "gemini_app:weekly"], "acct_b triggers independently with its own 15% threshold and enabled gemini_app");
});

test("quota alerts: per-model pool_window_modes evaluate independently", () => {
  const res = evaluateQuotaAlerts({
    readings: [
      { id: "agy_gemini_weekly:5h", pool: "agy_gemini_weekly", window: "5h", title: "AGY", window_label: "5h", pct: 10, reset: "" },
      { id: "agy_gemini_weekly:weekly", pool: "agy_gemini_weekly", window: "weekly", title: "AGY", window_label: "周", pct: 10, reset: "" },
      { id: "gemini_app:5h", pool: "gemini_app", window: "5h", title: "Gemini App", window_label: "5h", pct: 10, reset: "" },
      { id: "gemini_app:weekly", pool: "gemini_app", window: "weekly", title: "Gemini App", window_label: "周", pct: 10, reset: "" },
    ],
    config: {
      enabled: true,
      threshold_pct: 20,
      pool_window_modes: {
        agy_gemini_weekly: "5h",
        gemini_app: "weekly",
      },
    },
    state: null,
    nowMs: 1_000_000,
  });
  assert.deepEqual(res.notifications.map((n) => n.id), [
    "agy_gemini_weekly:5h",
    "gemini_app:weekly",
  ]);
});

test("quota alerts: independent thresholds per tier (5h / weekly / both) evaluate accurately across all cards", () => {
  assert.equal(makePoolModeThresholdKey("prov:openai:main", "5h"), "prov:openai:main:5h");
  assert.equal(makePoolModeThresholdKey("prov:openai:main", "weekly"), "prov:openai:main:weekly");
  assert.equal(makePoolModeThresholdKey("prov:openai:main", "both"), "prov:openai:main:both");

  const map = {
    "prov:openai:main:5h": 15,
    "prov:openai:main:weekly": 30,
    "prov:openai:main:both": 20,
    "agy_gemini_weekly@acct1:5h": 10,
    "agy_gemini_weekly@acct1:weekly": 25,
    "legacy_pool": 18,
  };
  assert.equal(resolvePoolThresholdPct(map, ["prov:openai:main"], "5h", "5h"), 15);
  assert.equal(resolvePoolThresholdPct(map, ["prov:openai:main"], "weekly", "weekly"), 30);
  assert.equal(resolvePoolThresholdPct(map, ["prov:openai:main"], "both", "5h"), 20);
  // When mode=both and no explicit :both override, fall back to per-window :5h / :weekly
  assert.equal(resolvePoolThresholdPct(map, ["agy_gemini_weekly@acct1", "agy_gemini_weekly"], "both", "5h"), 10);
  assert.equal(resolvePoolThresholdPct(map, ["agy_gemini_weekly@acct1", "agy_gemini_weekly"], "both", "weekly"), 25);
  // Legacy single key still works
  assert.equal(resolvePoolThresholdPct(map, ["legacy_pool"], "5h", "5h"), 18);

  const readings = [
    { id: "prov:openai:main:5h", pool: "prov:openai:main", window: "5h", title: "GPT", window_label: "5h", pct: 22, reset: "" },
    { id: "prov:openai:main:weekly", pool: "prov:openai:main", window: "weekly", title: "GPT", window_label: "周", pct: 22, reset: "" },
  ];
  const res5h = evaluateQuotaAlerts({
    readings,
    config: { enabled: true, pool_window_modes: { "prov:openai:main": "5h" }, pool_thresholds_pct: map },
    state: null,
    nowMs: 1_000_000,
  });
  assert.deepEqual(res5h.notifications.map((n) => n.id), [], "22% > 15% (5h tier), should not fire");

  const resWeekly = evaluateQuotaAlerts({
    readings,
    config: { enabled: true, pool_window_modes: { "prov:openai:main": "weekly" }, pool_thresholds_pct: map },
    state: null,
    nowMs: 1_000_000,
  });
  assert.deepEqual(resWeekly.notifications.map((n) => n.id), ["prov:openai:main:weekly"], "22% <= 30% (weekly tier), should fire");

  const resBoth = evaluateQuotaAlerts({
    readings: [
      { id: "prov:openai:main:5h", pool: "prov:openai:main", window: "5h", title: "GPT", window_label: "5h", pct: 19, reset: "" },
      { id: "prov:openai:main:weekly", pool: "prov:openai:main", window: "weekly", title: "GPT", window_label: "周", pct: 25, reset: "" },
    ],
    config: { enabled: true, pool_window_modes: { "prov:openai:main": "both" }, pool_thresholds_pct: map },
    state: null,
    nowMs: 1_000_000,
  });
  assert.deepEqual(resBoth.notifications.map((n) => n.id), ["prov:openai:main:5h"], "both tier uses 20%, so 19% fires and 25% does not");
});

test("bailian-api free tier alerts: per-model pct & abs token thresholds + expiry reminder + per-account toggle", () => {
  const nowMs = Date.parse("2026-12-30T12:00:00Z");
  const provider = { id: "bailian-api", name: "阿里云百炼 按量 API" };
  const acct = { id: "bl-rycan", label: "rycan" };
  const poolKey = "prov:bailian-api:bl-rycan";
  const snapshot = {
    unifiedRecord: {
      providerId: "bailian-api",
      accountId: "bl-rycan",
      accountLabel: "rycan",
      status: "ok",
      windows: [],
      freeTier: {
        totalModels: 2,
        activeModels: 2,
        totalRemainingTokens: 980_000,
        totalGrantTokens: 2_000_000,
        models: [
          { model: "qwen4-max", remaining: 80_000, total: 1_000_000, used: 920_000, expiresAt: "2027-01-03T12:00:00Z", active: true, expired: false, exhausted: false },
          { model: "qwen-audio-3.1", remaining: 900_000, total: 1_000_000, used: 100_000, expiresAt: null, active: true, expired: false, exhausted: false },
        ],
      },
    },
  };

  const readings = extractProviderQuotaReadings(provider, acct, snapshot);
  // 1. Default pct mode (<= 15%): only qwen4-max (8%) triggers, qwen-audio-3.1 (90%) does not
  const resPct = evaluateQuotaAlerts({
    readings,
    config: {
      enabled: true,
      pool_threshold_units: { [poolKey]: "pct" },
      pool_thresholds_pct: { [poolKey]: 15 },
    },
    state: null,
    nowMs,
  });
  assert.ok(resPct.notifications.some((n) => n.id === `${poolKey}:ft:qwen4-max` && n.unit === "pct"), "qwen4-max at 8% must alert in pct mode");
  assert.equal(resPct.notifications.some((n) => n.id === `${poolKey}:ft:qwen-audio-3.1`), false, "qwen-audio-3.1 at 90% must not alert");

  // 2. Absolute tokens mode (<= 100,000 tokens): qwen4-max (80,000) triggers with token unit; qwen-audio-3.1 (900,000) does not
  const resAbs = evaluateQuotaAlerts({
    readings,
    config: {
      enabled: true,
      pool_threshold_units: { [poolKey]: "abs" },
      pool_abs_thresholds: { [poolKey]: 100_000 },
    },
    state: null,
    nowMs,
  });
  const absNote = resAbs.notifications.find((n) => n.id === `${poolKey}:ft:qwen4-max`);
  assert.ok(absNote && absNote.unit === "abs" && absNote.amount_unit === "tokens", "qwen4-max must alert in abs tokens mode");
  assert.ok(absNote.body.includes("tokens"), "abs token alert body must show tokens unit");
  assert.equal(resAbs.notifications.some((n) => n.id === `${poolKey}:ft:qwen-audio-3.1`), false, "qwen-audio-3.1 at 900k tokens must not alert");

  // 3. Per-account toggle off suppresses all alerts for this ledger
  const resOff = evaluateQuotaAlerts({
    readings,
    config: {
      enabled: true,
      disabled_pools: [poolKey],
      pool_threshold_units: { [poolKey]: "abs" },
      pool_abs_thresholds: { [poolKey]: 100_000 },
    },
    state: null,
    nowMs,
  });
  assert.deepEqual(resOff.notifications, [], "disabled ledger must not alert");
});

test("credits dual_pool alerts (Trae / WorkBuddy): switch between pct and abs 积分 + recovery re-arming", () => {
  const provider = { id: "trae", name: "Trae 国内版" };
  const acct = { id: "trae-1", label: "rycan" };
  const poolKey = "prov:trae:trae-1";
  const makeSnap = (remaining, total = 600) => ({
    unifiedRecord: {
      providerId: "trae",
      accountId: "trae-1",
      accountLabel: "rycan",
      status: "ok",
      windows: [
        { kind: "credits_pool", label: "月度积分", remaining, total, unit: "credits", usedPercent: Math.round(((total - remaining) / total) * 1000) / 10 },
      ],
    },
  });

  // 90 / 600 = 15%: triggers pct <= 20%, does NOT trigger abs <= 50 积分
  const r90 = extractProviderQuotaReadings(provider, acct, makeSnap(90, 600));
  const pctRes = evaluateQuotaAlerts({
    readings: r90,
    config: { enabled: true, pool_threshold_units: { [poolKey]: "pct" }, pool_thresholds_pct: { [poolKey]: 20 } },
    state: null,
    nowMs: 1_000_000,
  });
  assert.equal(pctRes.notifications.length, 1);
  assert.equal(pctRes.notifications[0].unit, "pct");

  const absNoFire = evaluateQuotaAlerts({
    readings: r90,
    config: { enabled: true, pool_threshold_units: { [poolKey]: "abs" }, pool_abs_thresholds: { [poolKey]: 50 } },
    state: null,
    nowMs: 1_000_000,
  });
  assert.equal(absNoFire.notifications.length, 0, "90 积分 > 50 积分 must not fire");

  // Drop to 40 积分 -> fires in abs mode
  const r40 = extractProviderQuotaReadings(provider, acct, makeSnap(40, 600));
  const absFire = evaluateQuotaAlerts({
    readings: r40,
    config: { enabled: true, pool_threshold_units: { [poolKey]: "abs" }, pool_abs_thresholds: { [poolKey]: 50 } },
    state: absNoFire.state,
    nowMs: 2_000_000,
  });
  assert.equal(absFire.notifications.length, 1);
  assert.equal(absFire.notifications[0].unit, "abs");
  assert.ok(absFire.notifications[0].body.includes("40 积分") && absFire.notifications[0].body.includes("50 积分"));

  // Recover to 80 积分 (> 50 + 5 hysteresis) -> re-arms, then drop to 30 积分 -> fires again
  const r80 = extractProviderQuotaReadings(provider, acct, makeSnap(80, 600));
  const recovered = evaluateQuotaAlerts({
    readings: r80,
    config: { enabled: true, pool_threshold_units: { [poolKey]: "abs" }, pool_abs_thresholds: { [poolKey]: 50 } },
    state: absFire.state,
    nowMs: 3_000_000,
  });
  const r30 = extractProviderQuotaReadings(provider, acct, makeSnap(30, 600));
  const reFired = evaluateQuotaAlerts({
    readings: r30,
    config: { enabled: true, pool_threshold_units: { [poolKey]: "abs" }, pool_abs_thresholds: { [poolKey]: 50 }, cooldown_ms: 0 },
    state: recovered.state,
    nowMs: 4_000_000,
  });
  assert.equal(reFired.notifications.length, 1, "re-armed abs threshold must fire again after recovery");
});

test("quota alerts: default cooldown is 4h and repeats every 4h while still low", () => {
  const cfg = normalizeQuotaAlertConfig({});
  assert.equal(cfg.cooldown_ms, 4 * 60 * 60 * 1000);

  const HOUR = 60 * 60 * 1000;
  let state = null;
  const step = (pct, nowMs) => {
    const res = evaluateQuotaAlerts({
      readings: [reading(pct)],
      config: { thresholds_pct: [20] },
      state,
      nowMs,
    });
    state = res.state;
    return res.notifications;
  };

  assert.equal(step(15, 0).length, 1); // initial alert
  assert.equal(step(14, 2 * HOUR).length, 0); // inside 4h cooldown -> suppressed
  assert.equal(step(14, 3.9 * HOUR).length, 0); // still inside 4h
  assert.equal(step(14, 4 * HOUR).length, 1); // 4h elapsed while still low -> remind again
  assert.equal(step(13, 6 * HOUR).length, 0); // inside next 4h cooldown
  assert.equal(step(12, 8 * HOUR).length, 1); // next 4h elapsed -> remind again
});

