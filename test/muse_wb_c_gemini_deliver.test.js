import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  migrateLegacyProvidersConfig,
  sanitizeConfig,
  fetchQuota,
  getQuotaHistory,
  parseResetLabelToIso,
} from "../src/cooperation/providers.js";
import { defaultQuotaEngine } from "../src/cooperation/quota_model.js";
import {
  buildGeminiDeliveryPayload,
  deliverQueueItemToGeminiApp,
} from "../src/cooperation/gemini_auto_deliver.js";
import { CLIENT_SCRIPT_PART as PROVIDERS_CLIENT } from "../src/cooperation/web_client_providers.js";
import { CLIENT_SCRIPT_PART as SEND_CLIENT } from "../src/cooperation/web_client_send.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-items234-test-"));
const prevDir = process.env.GC_PROVIDERS_DIR;
process.env.GC_PROVIDERS_DIR = tmpDir;

try {
  // === Item 2: Muse dead-card fix ===
  const migrated = migrateLegacyProvidersConfig({
    version: 2,
    activeProviderId: "muse",
    providers: [{
      id: "muse",
      name: "Muse（个人版）",
      adapter: "unavailable",
      enabled: true,
      accounts: [{ id: "muse-main", label: "主账号", authType: "session_ref" }],
    }],
  });
  assert.equal(migrated.migrated, true, "Stale muse adapter:unavailable should trigger auto-heal migration");
  assert.equal(migrated.config.providers.find((x) => x.id === "muse").adapter, "muse_app");

  const museSnapSynced = await fetchQuota(
    { id: "muse", name: "Muse（个人版）", adapter: "muse_app" },
    {
      id: "muse-main",
      label: "主账号",
      plan: "免费版",
      museSync: { usedPercent: 40, resetLabel: "周限额重置时间：12月30日", syncedAt: "2026-12-27T12:58:00Z" },
    },
  );
  assert.equal(museSnapSynced.source, "muse_app_ax");
  assert.equal(museSnapSynced.windows[0].usedPercent, 40);
  assert.equal(museSnapSynced.windows[0].resetLabel, "周限额重置时间：12月30日");

  // Date-only Muse reset label ("周限额重置时间：1月6日") means valid through Jan 6 -> resets at Jan 7 00:00 local (6d23h from Dec 31 00:26, not 5d23h)
  const dec31EarlyMs = new Date(2026, 11, 31, 0, 26, 0, 0).getTime();
  const expectedJan7Iso = new Date(2027, 0, 7, 0, 0, 0, 0).toISOString();
  assert.equal(
    parseResetLabelToIso("周限额重置时间：1月6日", dec31EarlyMs),
    expectedJan7Iso,
    "Date-only Chinese reset label must resolve to end-of-day (next local 00:00) across year rollover",
  );
  // Explicit HH:MM keeps exact date & time without +1 day shift
  assert.equal(
    parseResetLabelToIso("12月18日 12:00", new Date(2026, 11, 15, 9, 0, 0, 0).getTime()),
    new Date(2026, 11, 18, 12, 0, 0, 0).toISOString(),
    "Explicit HH:MM Chinese reset label must keep exact day and time",
  );
  // Legacy persisted museSync with stale start-of-day resetAt must self-heal from date-only resetLabel
  const staleJan6StartIso = new Date(2027, 0, 6, 0, 0, 0, 0).toISOString();
  const museSnapHealed = await fetchQuota(
    { id: "muse", name: "Muse（个人版）", adapter: "muse_app" },
    {
      id: "muse-main",
      label: "主账号",
      plan: "免费版",
      museSync: {
        usedPercent: 0,
        resetLabel: "周限额重置时间：1月6日",
        resetAt: staleJan6StartIso,
        syncedAt: new Date(dec31EarlyMs).toISOString(),
      },
    },
  );
  assert.equal(
    museSnapHealed.windows[0].resetAt,
    expectedJan7Iso,
    "sanitizeMuseSync must self-heal stale start-of-day resetAt for date-only resetLabel",
  );
  // Frontend provCountdownText for date-only Muse label must render calendar day countdown "6天后重置（1月6日）" (no fabricated hours)
  assert.ok(
    PROVIDERS_CLIENT.includes("provExtractDateOnlyCalendar"),
    "web_client_providers.js must extract exact calendar day for date-only reset labels",
  );
  {
    const fnMatch = PROVIDERS_CLIENT.match(
      /function provParseIsoOrDateMs[\s\S]*?window\.__gcProvCountdownText = provCountdownText;/,
    );
    assert.ok(fnMatch, "provCountdownText helpers must be extractable from web_client_providers.js");
    const RealDate = Date;
    const fixedNow = new RealDate(2026, 11, 31, 0, 37, 0, 0).getTime();
    class MockDate extends RealDate {
      constructor(...args) { super(...(args.length ? args : [fixedNow])); }
      static now() { return fixedNow; }
    }
    const provHistCache = {};
    const windowObj = {};
    new Function("Date", "provHistCache", "window", fnMatch[0])(MockDate, provHistCache, windowObj);
    const cd = windowObj.__gcProvCountdownText(expectedJan7Iso, "周限额重置时间：1月6日", "后重置", { usedPercent: 0 });
    assert.equal(cd, "6天后重置（1月6日）");
  }

  const museSnapEmpty = await fetchQuota(
    { id: "muse", name: "Muse（个人版）", adapter: "muse_app" },
    { id: "muse-main", label: "主账号" },
  );
  assert.notEqual(museSnapEmpty.status, "unavailable", "Muse must NEVER fall back to unavailable dead card");

  // === Item 3: WorkBuddy C-route panel sync ===
  defaultQuotaEngine.setChannelEnabled("workbuddy", false, "workbuddy-main"); // even when unofficial API switch is OFF
  const wbCfg = sanitizeConfig({
    version: 2,
    activeProviderId: "workbuddy",
    providers: [{
      id: "workbuddy",
      name: "WorkBuddy",
      adapter: "local_auto",
      enabled: true,
      accounts: [{
        id: "workbuddy-main",
        label: "微信登录",
        plan: "体验版",
        workbuddySync: {
          remaining: 2100,
          total: 2100,
          plan: "体验版",
          breakdown: { plan: 500, reward: 1600 },
          packages: [
            { name: "套餐基础积分", remaining: 500, expiresAt: "2027-01-01T00:00:00+08:00" },
            { name: "平台奖励积分", remaining: 1600, expiresAt: "2027-01-27T12:35:52+08:00" },
          ],
          resetAt: "2027-01-01T00:00:00+08:00",
          region: "cn",
          syncedAt: "2026-12-27T12:59:00Z",
        },
      }],
    }],
  });
  const wbProv = wbCfg.providers.find((x) => x.id === "workbuddy");
  assert.equal(wbProv.accounts[0].workbuddySync.remaining, 2100);
  const wbSnap = await fetchQuota(wbProv, wbProv.accounts[0]);
  assert.equal(wbSnap.source, "workbuddy_panel_ax");
  assert.equal(wbSnap.credits.remaining, 2100);
  assert.deepEqual(wbSnap.credits.breakdown, { plan: 500, reward: 1600 });
  assert.equal(wbSnap.packages.length, 2);
  const wbHist = getQuotaHistory("workbuddy", "workbuddy-main", 30);
  assert.equal(wbHist.length, 1, "WorkBuddy panel sync must record local credits history point for trend chart");
  assert.equal(wbHist[0].credits, 2100);

  // === Item 4: Gemini App auto-delivery layer ===
  // 4a. Short task -> direct mode, auto-launches closed Gemini.app, opens new chat, settles sent
  const shortItem = { id: "q_short", content: "修复按钮样式", target_channel: "", is_paused: false };
  assert.equal(buildGeminiDeliveryPayload(shortItem).mode, "direct");
  let launched = false;
  let pasteArgs = null;
  let settledOutcome = "";
  const deliveryStates = [];
  const res1 = await deliverQueueItemToGeminiApp(shortItem, {
    platform: "darwin",
    isRunningFn: async () => false,
    launchFn: async () => { launched = true; return { ok: true, launched: true }; },
    isTypingFn: async () => false,
    pasteFn: async (text, opts) => { pasteArgs = { text, opts }; return { ok: true, pasted: true, auto_sent: true }; },
    claimFn: () => shortItem,
    settleFn: (_id, _tok, outcome) => { settledOutcome = outcome; return shortItem; },
    updateDeliveryStateFn: (_id, st) => deliveryStates.push(st),
  });
  assert.equal(res1.delivered, true);
  assert.equal(launched, true, "Should auto-launch Gemini.app when closed");
  assert.equal(pasteArgs.opts.createNewChat, true, "Must start a new chat session");
  assert.equal(pasteArgs.opts.autoSend, true);
  assert.equal(settledOutcome, "sent");

  // 4b. Long task -> pointer mode (queue_next directive, does NOT claim/consume item)
  const longText = "A".repeat(700);
  const longItem = { id: "q_long", content: longText, target_channel: "", is_paused: false };
  const longPayload = buildGeminiDeliveryPayload(longItem);
  assert.equal(longPayload.mode, "pointer");
  assert.ok(longPayload.text.includes("queue_next") && longPayload.text.includes("q_long"));

  // 4c. User actively typing -> defer without stealing focus
  let scheduledRetry = null;
  const resTyping = await deliverQueueItemToGeminiApp(shortItem, {
    platform: "darwin",
    isRunningFn: async () => true,
    isTypingFn: async () => true,
    pasteFn: async () => { throw new Error("Must not paste while typing"); },
    updateDeliveryStateFn: (_id, st) => deliveryStates.push(st),
    scheduleRetryFn: (id, nextDefer, ms) => { scheduledRetry = { id, nextDefer, ms }; },
  });
  assert.equal(resTyping.delayed, true);
  assert.equal(resTyping.delivered, false);
  assert.ok(scheduledRetry && scheduledRetry.nextDefer === 1);

  // 4d. Accessibility revoked -> release claim, keep item pending, clear error reason
  let failSettle = "";
  let failState = null;
  const resAxDenied = await deliverQueueItemToGeminiApp(shortItem, {
    platform: "darwin",
    isRunningFn: async () => true,
    isTypingFn: async () => false,
    pasteFn: async () => ({ ok: true, pasted: false, needs_accessibility: true }),
    claimFn: () => shortItem,
    settleFn: (_id, _tok, outcome) => { failSettle = outcome; return shortItem; },
    updateDeliveryStateFn: (_id, st) => { failState = st; },
  });
  assert.equal(resAxDenied.delivered, false);
  assert.equal(failSettle, "release", "Failed delivery must release claim so item stays pending");
  assert.equal(failState.delivery_status, "failed");
  assert.ok(failState.delivery_error.includes("辅助功能权限"));

  // 4e. Toggle OFF -> skipped (falls back to pure queue pull)
  const resOff = await deliverQueueItemToGeminiApp(shortItem, {
    platform: "darwin",
    autoDeliverEnabled: false,
    isRunningFn: async () => { throw new Error("Should not probe when disabled"); },
  });
  assert.equal(resOff.skipped, true);
  assert.equal(resOff.reason, "disabled");

  // 4f. Test-isolation guard: A-step-* / [TEST] items must never auto-deliver to live Gemini.app
  const resTestIso = await deliverQueueItemToGeminiApp(
    { id: "q-test-iso", content: "A-step-3 verify mcp queue_add", target_channel: "desktop" },
    {
      platform: "darwin",
      autoDeliverEnabled: true,
      isRunningFn: async () => { throw new Error("Should not probe for isolated test item"); },
    },
  );
  assert.equal(resTestIso.skipped, true);
  assert.equal(resTestIso.reason, "test_item_isolated");

  // 4f2. Targeted existing session (e.g. "项目重启协助") must NEVER be hijacked into a new chat
  const resTargeted = await deliverQueueItemToGeminiApp(
    { id: "q-targeted", content: "现在刷新的时间间隔不对", session_title: "项目重启协助", session_key: "sess_restart", target_channel: "app" },
    {
      platform: "darwin",
      autoDeliverEnabled: true,
      isRunningFn: async () => { throw new Error("Should not hijack targeted existing session into new chat"); },
    },
  );
  assert.equal(resTargeted.skipped, true);
  assert.equal(resTargeted.reason, "targeted_session_queue");

  // 4g. Per-account alert titles include account email for AGY & Gemini App
  const { extractQuotaReadings } = await import("../src/cooperation/quota_alerts.js");
  const alertReadings = extractQuotaReadings({
    agy_account: { id: "acct-a", email: "alice@example.com" },
    gemini_app_account: { id: "acct-b", email: "bob@example.com" },
    agy_pools: [{ pool: "agy_gemini_weekly", title: "Antigravity 额度", windows: [{ kind: "weekly", label: "周池", pct: 12 }] }],
    gemini_app: { official_synced: true, current_remaining_pct: 15, weekly_remaining_pct: 80 },
  });
  assert.ok(alertReadings.some((r) => r.pool === "agy_gemini_weekly" && r.title.includes("alice@example.com")));
  assert.ok(alertReadings.some((r) => r.pool === "gemini_app" && r.title.includes("bob@example.com")));

  // 4h. Mandatory icon asset check: every icon file referenced in PROV_BRAND_ICON_FILES must exist on disk
  const iconMapMatch = PROVIDERS_CLIENT.match(/const PROV_BRAND_ICON_FILES = \{([\s\S]*?)\};/);
  assert.ok(iconMapMatch, "PROV_BRAND_ICON_FILES must exist");
  const iconFiles = [...iconMapMatch[1].matchAll(/:\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(iconFiles.length >= 20, "PROV_BRAND_ICON_FILES should contain brand icons");
  const iconsDir = path.resolve(process.cwd(), "src/cooperation/hud/assets/icons");
  for (const f of new Set(iconFiles)) {
    assert.ok(fs.existsSync(path.join(iconsDir, f)), `Missing brand icon asset: ${f}`);
  }

  // 4i. Newly added product-line IDs route cleanly in fetchQuota (mocked fetch, no network)
  const { setAccountSecret } = await import("../src/cooperation/providers.js");
  setAccountSecret("keychain:quota:kimi-code-intl-main", "sk-kimi-intl-test");
  const kimiIntlSnap = await fetchQuota(
    { id: "kimi-code-intl", name: "Kimi Code（国际）", adapter: "balance_api", baseUrl: "https://api.kimi.ai/coding/v1" },
    { id: "kimi-code-intl-main", label: "主账号", authRef: "keychain:quota:kimi-code-intl-main" },
    async (u) => {
      assert.ok(String(u).includes("api.kimi.ai/coding/v1/usages"), `Unexpected URL: ${u}`);
      return { ok: true, status: 200, json: async () => ({ limits: [{ window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" }, detail: { used: 20, limit: 100 } }] }) };
    },
  );
  assert.ok(Array.isArray(kimiIntlSnap.windows) && kimiIntlSnap.windows.length >= 1, "kimi-code-intl should parse 5h window");

  // Client JS syntax checks
  new Function(PROVIDERS_CLIENT);
  assert.ok(SEND_CLIENT.includes("data-q-retry-deliver"));

  console.log("muse_wb_c_gemini_deliver.test.js PASS (all checks)");
} finally {
  if (prevDir === undefined) delete process.env.GC_PROVIDERS_DIR;
  else process.env.GC_PROVIDERS_DIR = prevDir;
  try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
}
