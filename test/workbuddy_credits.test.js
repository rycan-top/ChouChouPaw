import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  fetchWorkBuddyCredits,
  fetchQuota,
  isWorkBuddyPoolExpired,
  parseWorkBuddySummary,
  parseWorkBuddyResources,
  setAccountSecret,
} from "../src/cooperation/providers.js";
import { defaultQuotaEngine } from "../src/cooperation/quota_model.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-wb-test-"));
const prevDir = process.env.GC_PROVIDERS_DIR;
process.env.GC_PROVIDERS_DIR = tmpDir;

const FAKE_TOKEN = "wb-super-secret-bearer-token-998877";

try {
  // 1. CN summary parser (350 = plan 100 + addon 0 + reward 250)
  const cnParsed = parseWorkBuddySummary({
    data: {
      packageName: "基础积分",
      packageRemain: 100,
      addonRemain: 0,
      rewardRemain: 250,
      totalRemain: 350,
      totalCapacity: 350,
      nextResetTime: "2027-01-01T00:00:00Z",
    },
  });
  assert.ok(cnParsed);
  assert.equal(cnParsed.credits.remaining, 350);
  assert.deepEqual(cnParsed.credits.breakdown, { plan: 100, addon: 0, reward: 250 });

  // 2. CN fetch endpoint & method (MUST NOT contain /v2)
  let seenUrl = "";
  let seenMethod = "";
  const cnRes = await fetchWorkBuddyCredits(FAKE_TOKEN, {
    region: "cn",
    fetchImpl: async (url, opts) => {
      seenUrl = String(url);
      seenMethod = opts.method;
      assert.equal(opts.headers.Authorization, `Bearer ${FAKE_TOKEN}`);
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { packageRemain: 100, addonRemain: 0, rewardRemain: 250 } }),
      };
    },
  });
  assert.equal(cnRes.ok, true);
  assert.equal(seenMethod, "POST");
  assert.equal(seenUrl, "https://www.codebuddy.cn/billing/meter/get-user-resource-summary");
  assert.equal(seenUrl.includes("/v2/"), false, "CN endpoint must NOT have /v2 prefix");
  assert.equal(cnRes.credits.remaining, 350);
  assert.equal(JSON.stringify(cnRes).includes(FAKE_TOKEN), false, "Token must never leak");

  // 3. Intl resources parser & exact request body
  const intlParsed = parseWorkBuddyResources({
    data: {
      Accounts: [
        { PackageName: "Monthly Plan", CycleCapacityRemain: 80, CycleCapacitySize: 100, CycleEndTime: "2027-01-01T00:00:00Z" },
        { PackageName: "Reward Bonus", CapacityRemain: 250, CapacitySize: 250 },
        { PackageName: "Add-on Pack", CapacityRemain: 20, CapacitySize: 50 },
      ],
    },
  });
  assert.ok(intlParsed);
  assert.equal(intlParsed.credits.remaining, 350);
  assert.equal(intlParsed.credits.total, 400);
  assert.deepEqual(intlParsed.credits.breakdown, { plan: 80, addon: 20, reward: 250 });

  let intlBody = null;
  let intlUrl = "";
  const intlRes = await fetchWorkBuddyCredits(FAKE_TOKEN, {
    region: "intl",
    fetchImpl: async (url, opts) => {
      intlUrl = String(url);
      intlBody = JSON.parse(opts.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            Accounts: [{ PackageName: "Monthly Plan", CycleCapacityRemain: 100, CycleCapacitySize: 100 }],
          },
        }),
      };
    },
  });
  assert.equal(intlRes.ok, true);
  assert.equal(intlUrl, "https://www.workbuddy.ai/v2/billing/meter/get-user-resource");
  assert.deepEqual(intlBody, { PageNumber: 1, PageSize: 100, ProductCode: "p_tcaca", Status: [0, 3] });

  // 4. HTTP 401 -> clean expired-token message, zero token leak
  const expiredRes = await fetchWorkBuddyCredits(FAKE_TOKEN, {
    region: "cn",
    fetchImpl: async () => ({ ok: false, status: 401 }),
  });
  assert.equal(expiredRes.ok, false);
  assert.ok(expiredRes.error.includes("过期") || expiredRes.error.includes("401"));
  assert.equal(JSON.stringify(expiredRes).includes(FAKE_TOKEN), false);

  // 5. fetchQuota default OFF (opt-in) -> enable -> without token gives honest note, no fake credits
  assert.equal(defaultQuotaEngine.isChannelEnabled("workbuddy", "wb-no-tok"), false, "WorkBuddy unofficial channel must default to OFF");
  defaultQuotaEngine.setChannelEnabled("workbuddy", true, "wb-no-tok");
  defaultQuotaEngine.setChannelEnabled("workbuddy", true, "wb-tok");
  const noTokSnap = await fetchQuota(
    { id: "workbuddy", name: "WorkBuddy AI", adapter: "manual", baseUrl: "" },
    { id: "wb-no-tok", label: "rycan.top@gmail.com", plan: "", authRef: "keychain:quota:wb-no-tok" },
  );
  assert.equal(noTokSnap.credits, undefined);
  assert.ok(noTokSnap.note.includes("Access Token"));

  // 6. fetchQuota with token -> live CN credits + breakdown
  setAccountSecret("keychain:quota:wb-tok", FAKE_TOKEN);
  const liveSnap = await fetchQuota(
    { id: "workbuddy", name: "WorkBuddy AI", adapter: "manual", baseUrl: "" },
    { id: "wb-tok", label: "rycan.top@gmail.com", plan: "", authRef: "keychain:quota:wb-tok" },
    async () => ({
      ok: true,
      status: 200,
      json: async () => ({ data: { packageName: "基础积分", packageRemain: 100, addonRemain: 0, rewardRemain: 250, totalCapacity: 350 } }),
    }),
  );
  assert.equal(liveSnap.source, "workbuddy_api");
  assert.equal(liveSnap.credits.remaining, 350);
  assert.deepEqual(liveSnap.credits.breakdown, { plan: 100, addon: 0, reward: 250 });
  assert.equal(JSON.stringify(liveSnap).includes(FAKE_TOKEN), false);

  // 7. WorkBuddy panel sync: plan % + unexpired reward % both shown; expired reward pool hidden
  const nowMs = Date.now();
  const futureDate = new Date(nowMs + 7 * 86400_000).toISOString().slice(0, 10);
  const pastDate = new Date(nowMs - 2 * 86400_000).toISOString().slice(0, 10);
  assert.equal(isWorkBuddyPoolExpired(futureDate, nowMs), false);
  assert.equal(isWorkBuddyPoolExpired(pastDate, nowMs), true);

  const panelBothSnap = await fetchQuota(
    { id: "workbuddy", name: "WorkBuddy", adapter: "local_auto", baseUrl: "" },
    {
      id: "wb-panel-both",
      label: "微信已登录",
      plan: "个人版",
      workbuddySync: {
        remaining: 330,
        total: 400,
        packages: [
          { name: "套餐基础积分", pool: "plan", remaining: 80, total: 100, expiresAt: futureDate },
          { name: "平台奖励积分", pool: "reward", remaining: 250, total: 300, expiresAt: futureDate },
        ],
      },
    },
  );
  assert.equal(panelBothSnap.windows.length, 2, "unexpired reward pool must be shown alongside plan pool");
  assert.equal(panelBothSnap.windows[0].pool, "plan");
  assert.equal(panelBothSnap.windows[0].remainingPercent, 80);
  assert.equal(panelBothSnap.windows[1].pool, "reward");
  assert.equal(Math.round(panelBothSnap.windows[1].remainingPercent * 10) / 10, 83.3);

  const panelExpiredRewardSnap = await fetchQuota(
    { id: "workbuddy", name: "WorkBuddy", adapter: "local_auto", baseUrl: "" },
    {
      id: "wb-panel-expired-reward",
      label: "微信已登录",
      plan: "个人版",
      workbuddySync: {
        remaining: 80,
        total: 100,
        packages: [
          { name: "套餐基础积分", pool: "plan", remaining: 80, total: 100, expiresAt: futureDate },
          { name: "平台奖励积分", pool: "reward", remaining: 50, total: 300, expiresAt: pastDate },
        ],
      },
    },
  );
  assert.equal(panelExpiredRewardSnap.windows.length, 1, "expired reward pool must be hidden");
  assert.equal(panelExpiredRewardSnap.windows[0].pool, "plan");

  // 8. WorkBuddy Intl OOPIF panel sync payload (375 = plan 100 + addon 0 + reward 275) & Swift AX contract
  const futureDate2 = new Date(nowMs + 14 * 86400_000).toISOString().slice(0, 10) + "T12:16:00+08:00";
  const futureDate1 = new Date(nowMs + 2 * 86400_000).toISOString().slice(0, 10) + "T23:59:59+08:00";
  const intlPanelSnap = await fetchQuota(
    { id: "workbuddy-intl", name: "WorkBuddy（国际版）", region: "intl", adapter: "local_auto", baseUrl: "https://www.workbuddy.ai" },
    {
      id: "workbuddy-intl-main",
      label: "rycan.top@gmail.com",
      plan: "Free",
      workbuddySync: {
        remaining: 375,
        reported_remaining: 375,
        total: 100,
        plan: "Free",
        accountName: "rycan.top@gmail.com",
        breakdown: { plan: 100, addon: 0, reward: 275 },
        packages: [
          { name: "套餐基础积分", pool: "plan", remaining: 100, total: 100, used: 0, expiresAt: futureDate2 },
          { name: "官方活动发放", pool: "reward", remaining: 25, expiresAt: futureDate1 },
          { name: "注册欢迎奖励", pool: "reward", remaining: 250, expiresAt: futureDate2 },
        ],
        resetAt: futureDate2,
        region: "intl",
      },
    },
  );
  assert.equal(intlPanelSnap.source, "workbuddy_panel_ax");
  assert.equal(intlPanelSnap.plan, "Free");
  assert.equal(intlPanelSnap.credits.remaining, 375);
  assert.deepEqual(intlPanelSnap.credits.breakdown, { plan: 100, addon: 0, reward: 275 });
  assert.equal(intlPanelSnap.credits.syncAnomaly, undefined);
  assert.equal(intlPanelSnap.windows.length, 2);
  assert.equal(intlPanelSnap.windows[0].pool, "plan");
  assert.equal(intlPanelSnap.windows[0].remaining, 100);
  assert.equal(intlPanelSnap.windows[0].remainingPercent, 100);
  assert.equal(intlPanelSnap.windows[1].pool, "reward");
  assert.equal(intlPanelSnap.windows[1].remaining, 275);

  const swiftQuotaPath = new URL("../apps/gemini-cooperation-menubar/gemini_quota.swift", import.meta.url);
  const swiftSrc = fs.readFileSync(swiftQuotaPath, "utf8");
  assert.ok(swiftSrc.includes('"com.workbuddy.workbuddy-ai"'), "Swift must include Intl bundle ID com.workbuddy.workbuddy-ai");
  assert.ok(swiftSrc.includes("AXUIElementCopyElementAtPosition"), "Swift must penetrate OOPIF via AXUIElementCopyElementAtPosition");
  assert.ok(swiftSrc.includes("credits-usage") && swiftSrc.includes("plans-usage"), "Swift must target credits-usage container and plans-usage AXWebArea");
  assert.ok(swiftSrc.includes("套餐与积分") && swiftSrc.includes("套餐和积分") && swiftSrc.includes("plan & credits"), "Swift nav matcher must support 套餐与积分 / 套餐和积分 / Plan & Credits");
  assert.ok(swiftSrc.includes("剩余可用积分") && swiftSrc.includes("套餐积分") && swiftSrc.includes("基础积分"), "Swift parser must support Intl credits labels");

  console.log("workbuddy_credits.test.js PASS (8/8 checks)");
} finally {
  if (prevDir === undefined) delete process.env.GC_PROVIDERS_DIR;
  else process.env.GC_PROVIDERS_DIR = prevDir;
  try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
}
