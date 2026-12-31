/**
 * B7 Unit Tests: Bailian Official CLI (`bl usage`) + Grok Split (`supergrok` + `xai`)
 * - Bailian: window drift (5h+week vs monthly), empty `{}` unsubscribed, session expired, not_installed
 * - Grok split: SuperGrok ~/.grok/auth.json + weekly pool; xAI Management API team balance vs regular API Key unavailable
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-b7-test-"));
process.env.GC_PROVIDERS_DIR = tmpDir;
process.env.GC_DISABLE_HOST_KEYCHAIN = "1";

const {
  parseBailianUsageOutput,
  parseBailianFreeTierOutput,
  parseBailianAuthStatusOutput,
  probeBailianCliStatus,
  readSuperGrokLocalToken,
  parseSuperGrokQuota,
  parseXaiManagementBalance,
  fetchQuota,
  getCachedProviderSnapshot,
  getQuotaHistory,
  setAccountSecret,
} = await import("../src/cooperation/providers.js");
const {
  defaultQuotaEngine,
  DEFAULT_UNOFFICIAL_MIN_INTERVAL_MS,
} = await import("../src/cooperation/quota_model.js");
const { CLIENT_SCRIPT_PART: PROV_JS } = await import("../src/cooperation/web_client_providers.js");

try {
  // 1. Bailian window drift sample A: 5h + 7d windows
  const blDriftA = parseBailianUsageOutput(JSON.stringify({
    plan: "Coding Plan Pro",
    five_hour: { used: 30, total: 100, resetAt: "2027-01-01T05:00:00Z" },
    weekly: { usedPercent: 45, resetAt: "2027-01-07T00:00:00Z" },
  }));
  assert.equal(blDriftA.empty, false);
  assert.equal(blDriftA.windows.length, 2);
  assert.equal(blDriftA.windows[0].label, "5 小时");
  assert.equal(blDriftA.windows[1].label, "7 天");

  // 2. Bailian window drift sample B: monthly window only (never hardcodes 5h/week as 0)
  const blDriftB = parseBailianUsageOutput(JSON.stringify({
    plan: "Token Plan",
    monthly: { used: 250000, total: 1000000, resetAt: "2027-02-01T00:00:00Z" },
  }));
  assert.equal(blDriftB.windows.length, 1);
  assert.equal(blDriftB.windows[0].label, "本月");
  assert.equal(blDriftB.windows[0].usedPercent, 25);

  // 3. Bailian Plan (`bailian-plan`) has its own independent CN unofficial `bl` CLI switch (default OFF, 0 calls when OFF; when ON reads Coding/Token Plan only)
  let blPlanOffCalls = 0;
  const blPlanOff = await fetchQuota(
    { id: "bailian-plan", name: "百炼套餐", adapter: "local_auto", baseUrl: "" },
    { id: "bl-plan-off", label: "main", authRef: "keychain:quota:bl-plan-off" },
    fetch,
    { blBin: "/usr/local/bin/bl", execBl: async () => { blPlanOffCalls += 1; return { stdout: "{}" }; } },
  );
  assert.equal(blPlanOffCalls, 0, "Disabled bailian-plan unofficial switch must make 0 CLI calls");
  assert.equal(blPlanOff.status, "disabled");

  defaultQuotaEngine.setChannelEnabled("bailian-plan", true, "bl-empty");
  const blEmpty = await fetchQuota(
    { id: "bailian-plan", name: "百炼套餐", adapter: "local_auto", baseUrl: "" },
    { id: "bl-empty", label: "main", authRef: "keychain:quota:bl-empty" },
    fetch,
    { blBin: "/usr/local/bin/bl", execBl: async () => ({ stdout: "{}" }) },
  );
  assert.equal(blEmpty.windows.length, 0);
  assert.equal(blEmpty.freeTier, undefined, "Plan card must NOT mix in free tier");
  assert.equal(blEmpty.status, "not_logged_in");
  assert.ok(blEmpty.note.includes("未订阅") || blEmpty.note.includes("官方未返回该窗口"));

  defaultQuotaEngine.setChannelEnabled("bailian-plan", true, "bl-exp");
  const blExpired = await fetchQuota(
    { id: "bailian-plan", name: "百炼套餐", adapter: "local_auto", baseUrl: "" },
    { id: "bl-exp", label: "main", authRef: "keychain:quota:bl-exp" },
    fetch,
    { blBin: "/usr/local/bin/bl", execBl: async () => { throw new Error("session expired: 401 unauthorized"); } },
  );
  assert.equal(blExpired.unifiedRecord?.status, "login_expired");
  assert.ok(blExpired.note.includes("bl auth login"));

  defaultQuotaEngine.setChannelEnabled("bailian-plan", true, "bl-ok");
  const blCmds = [];
  const blOk = await fetchQuota(
    { id: "bailian-plan", name: "百炼套餐", adapter: "local_auto", baseUrl: "" },
    { id: "bl-ok", label: "main", authRef: "keychain:quota:bl-ok" },
    fetch,
    {
      blBin: "/usr/local/bin/bl",
      execBl: async (args) => {
        blCmds.push(args.join(" "));
        if (args[1] === "coding-plan") return { stdout: JSON.stringify({ plan: "Coding Plan", five_hour: { usedPercent: 18 } }) };
        return { stdout: JSON.stringify({ plan: "Token Plan", monthly: { usedPercent: 42 } }) };
      },
    },
  );
  assert.deepEqual(blCmds, ["usage coding-plan --output json", "usage token-plan --output json"]);
  assert.equal(blOk.windows.length, 2);
  assert.equal(blOk.source, "unofficial");

  // 4. Bailian Pay-as-you-go API (`bailian-api`) hosts Free Tier (independent pool, unofficial channel default OFF, 360s 2x interval) + Key connectivity
  assert.equal(DEFAULT_UNOFFICIAL_MIN_INTERVAL_MS, 360_000, "Unofficial min interval must be 360s (2x rule)");
  assert.equal(defaultQuotaEngine.isChannelEnabled("bailian-api", "bl-api-off"), false, "bailian-api free-tier channel must default OFF");
  setAccountSecret("keychain:quota:bl-api-off", "sk-demo-redacted-key");
  let blOffCalls = 0;
  const blApiOff = await fetchQuota(
    { id: "bailian-api", name: "阿里云百炼 按量 API", adapter: "balance_api", baseUrl: "https://dashscope.aliyuncs.com" },
    { id: "bl-api-off", label: "主账号", authRef: "keychain:quota:bl-api-off", hasKey: true },
    async () => ({ ok: true, status: 200, json: async () => ({ data: [{ id: "qwen-max" }] }) }),
    { blBin: "/usr/local/bin/bl", execBl: async () => { blOffCalls += 1; return { stdout: "{}" }; } },
  );
  assert.equal(blOffCalls, 0, "Disabled bailian-api unofficial channel must make 0 CLI calls");
  assert.equal(blApiOff.keyConnected, true, "Official Key connectivity probe must still work when unofficial CLI switch is OFF");
  assert.equal(blApiOff.freeTierStatus, "disabled");

  // 5. Bailian free-tier parser: sanitized sample (active + exhausted + expired models, stopOnExhaust confirmed)
  const sampleNowMs = Date.parse("2026-12-29T12:00:00Z");
  const sanitizedFreeTierJson = JSON.stringify({
    stopOnExhaust: true,
    models: [
      { model: "qwen-max", remaining: 850000, total: 1000000, expiresAt: "2027-06-28T00:00:00Z" },
      { model: "qwen-plus", remaining: 1000000, total: 1000000, expiresAt: "2027-03-15T00:00:00Z" },
      { model: "qwen-turbo", remaining: 0, total: 1000000, expiresAt: "2027-06-28T00:00:00Z" },
      { model: "qwen-old", remaining: 500000, total: 1000000, expiresAt: "2026-12-01T00:00:00Z" },
    ],
  });
  const ftParsed = parseBailianFreeTierOutput(sanitizedFreeTierJson, sampleNowMs);
  assert.equal(ftParsed.empty, false);
  assert.equal(ftParsed.freeTier.totalModels, 4);
  assert.equal(ftParsed.freeTier.activeModels, 2, "Only non-expired positive-remaining models count as active");
  assert.equal(ftParsed.freeTier.exhaustedModels, 1);
  assert.equal(ftParsed.freeTier.expiredModels, 1);
  assert.equal(ftParsed.freeTier.totalRemainingTokens, 1_850_000, "Expired tokens must NOT be included in totalRemainingTokens");
  assert.equal(ftParsed.freeTier.totalGrantTokens, 2_000_000);
  assert.equal(ftParsed.freeTier.earliestExpiresAt, "2027-03-15T00:00:00.000Z", "Earliest expiry must come from active models only");
  assert.equal(ftParsed.freeTier.stopOnExhaust, true);
  assert.equal(ftParsed.freeTier.models[0].model, "qwen-plus", "Active earliest-expiring model sorted first");

  // 5a-2. Bailian free-tier parser: `expires` field + mixed `autoStop: false` detection
  const expiresAndAutoStopJson = JSON.stringify({
    items: [
      { model: "qwen3-max", remaining: 900000, total: 1000000, expires: "2027-04-20", autoStop: true },
      { model: "qwen3-coder", remaining: 400000, total: 1000000, expires: "2027-02-10", autoStop: false },
      { model: "qwen3-vl", remaining: 300000, total: 1000000, expires: "2027-05-01", autoStop: false },
    ],
  });
  const ftExpStop = parseBailianFreeTierOutput(expiresAndAutoStopJson, sampleNowMs);
  assert.equal(ftExpStop.empty, false);
  assert.equal(ftExpStop.freeTier.earliestExpiresAt, "2027-02-10T00:00:00.000Z", "Must parse `expires` field for earliestExpiresAt");
  assert.equal(ftExpStop.freeTier.models[0].expiresAt, "2027-02-10T00:00:00.000Z", "Must populate per-model expiresAt from `expires`");
  assert.equal(ftExpStop.freeTier.stopOnExhaust, false, "Mixed autoStop=false must NOT mark stopOnExhaust=true");
  assert.equal(ftExpStop.freeTier.autoStopOffModels, 2, "Must count models with autoStop=false");

  // 5a-3. probeBailianCliStatus: not installed -> not logged in -> logged in with Coding Plan only
  const probeNotInst = await probeBailianCliStatus({ blBin: "" });
  assert.equal(probeNotInst.installed, false);
  assert.equal(probeNotInst.installCmd, "npm i -g bailian-cli");
  const probeNotLogin = await probeBailianCliStatus({
    blBin: "/usr/local/bin/bl",
    execBl: async (args) => {
      if (args[0] === "auth") return { stdout: JSON.stringify({ loggedIn: false }) };
      return { stdout: "{}" };
    },
  });
  assert.equal(probeNotLogin.installed, true);
  assert.equal(probeNotLogin.loggedIn, false);
  assert.equal(probeNotLogin.loginCmd, "bl auth login --oauth");
  const probeSub = await probeBailianCliStatus({
    blBin: "/usr/local/bin/bl",
    execBl: async (args) => {
      if (args[0] === "auth") return { stdout: JSON.stringify({ loggedIn: true, email: "bl_user@example.test" }) };
      if (args[1] === "coding-plan") return { stdout: JSON.stringify({ plan: "Coding Plan", five_hour: { usedPercent: 20 } }) };
      return { stdout: "{}" };
    },
  });
  assert.equal(probeSub.installed, true);
  assert.equal(probeSub.loggedIn, true);
  assert.equal(probeSub.accountLabel, "bl_user@example.test");
  assert.equal(probeSub.plans.codingPlan.subscribed, true);
  assert.equal(probeSub.plans.tokenPlan.subscribed, false);

  // 5b. Account identity parsing (sanitized email & UID tail; never returns "主账号")
  assert.equal(parseBailianAuthStatusOutput(JSON.stringify({ loggedIn: true, email: "demo_user@example.test" })).accountLabel, "demo_user@example.test");
  assert.equal(parseBailianAuthStatusOutput(JSON.stringify({ loggedIn: true, uid: "100000009876" })).accountLabel, "百炼账号 ···9876");
  assert.equal(parseBailianAuthStatusOutput(JSON.stringify({ loggedIn: true, account: "主账号", uid: "100000004321" })).accountLabel, "百炼账号 ···4321");

  // 5c. bailian-api with unofficial switch ON: fetches free tier (with legacy `bl usage free` fallback) + Key connectivity + trend history
  setAccountSecret("keychain:quota:bl-ft-api", "sk-demo-redacted-key-2");
  defaultQuotaEngine.setChannelEnabled("bailian-api", true, "bl-ft-api");
  const ftCmds = [];
  const blFtSnap = await fetchQuota(
    { id: "bailian-api", name: "阿里云百炼 按量 API", adapter: "balance_api", baseUrl: "https://dashscope.aliyuncs.com" },
    { id: "bl-ft-api", label: "主账号", authRef: "keychain:quota:bl-ft-api", hasKey: true },
    async () => ({ ok: true, status: 200, json: async () => ({ data: [{ id: "qwen-max" }] }) }),
    {
      blBin: "/usr/local/bin/bl",
      execBl: async (args) => {
        ftCmds.push(args.join(" "));
        if (args[0] === "auth") return { stdout: JSON.stringify({ loggedIn: true, account: "demo_acct@example.test" }) };
        if (args[0] === "benefit") throw new Error("unknown command: benefit");
        if (args[0] === "usage" && args[1] === "free") return { stdout: sanitizedFreeTierJson };
        return { stdout: "{}" };
      },
    },
  );
  assert.ok(ftCmds.includes("benefit free-tier --all --output json"), "Must try `bl benefit free-tier --all --output json` first for full pagination");
  assert.ok(ftCmds.includes("benefit free-tier --output json"), "Must fall back to `bl benefit free-tier --output json` when --all fails");
  assert.ok(ftCmds.includes("usage free --output json"), "Must fall back to legacy `bl usage free --output json`");
  assert.equal(blFtSnap.keyConnected, true, "Key connectivity remains separate & intact");
  assert.equal(blFtSnap.windows.length, 0, "Free tier stays separate from plan windows");
  assert.equal(blFtSnap.freeTier?.activeModels, 2);
  assert.equal(blFtSnap.freeTier?.totalRemainingTokens, 1_850_000);
  assert.equal(blFtSnap.accountLabel, "demo_acct@example.test");
  assert.equal(blFtSnap.unifiedRecord?.status, "ok");
  assert.equal(blFtSnap.unifiedRecord?.source, "unofficial");
  const ftHist = getQuotaHistory("bailian-api", "bl-ft-api", 30);
  assert.ok(ftHist.length >= 1 && ftHist[ftHist.length - 1].freeTierRemaining === 1_850_000, "Free tier remaining must enter quota trend history");

  // 5c-2. Cached / min_interval throttled bailian-api snapshot preserves freeTier + keyConnected without triggering failure backoff
  const blFtCached = getCachedProviderSnapshot(
    { id: "bailian-api", name: "阿里云百炼 按量 API", adapter: "balance_api", baseUrl: "https://dashscope.aliyuncs.com" },
    { id: "bl-ft-api", label: "demo_acct@example.test", authRef: "keychain:quota:bl-ft-api", hasKey: true },
  );
  assert.equal(blFtCached?.freeTier?.totalRemainingTokens, 1_850_000, "Cached snapshot must preserve freeTier across page reloads");
  assert.equal(blFtCached?.freeTierStatus, "ok", "Cached snapshot must preserve freeTierStatus=ok");
  assert.equal(blFtCached?.keyConnected, true, "Cached bailian-api snapshot must preserve keyConnected=true");

  const blFtThrottled = await fetchQuota(
    { id: "bailian-api", name: "阿里云百炼 按量 API", adapter: "balance_api", baseUrl: "https://dashscope.aliyuncs.com" },
    { id: "bl-ft-api", label: "demo_acct@example.test", authRef: "keychain:quota:bl-ft-api", hasKey: true },
    async () => { throw new Error("throttled auto call must not hit network"); },
    { blBin: "/usr/local/bin/bl", execBl: async () => { throw new Error("throttled auto call must not invoke CLI"); } },
    { auto: true, force: false, reason: "startup" },
  );
  assert.equal(blFtThrottled.throttled, true);
  assert.equal(blFtThrottled.throttleReason, "min_interval");
  assert.equal(blFtThrottled.freeTier?.totalRemainingTokens, 1_850_000, "min_interval throttled snapshot must preserve freeTier");
  assert.equal(blFtThrottled.keyConnected, true, "min_interval throttled snapshot must preserve keyConnected");

  // 5d. Login expired after previous good free-tier sync -> preserves last-good freeTier & updatedAt, prompts `bl auth login`, Key connectivity still intact
  const blFtExpired = await fetchQuota(
    { id: "bailian-api", name: "阿里云百炼 按量 API", adapter: "balance_api", baseUrl: "https://dashscope.aliyuncs.com" },
    { id: "bl-ft-api", label: "demo_acct@example.test", authRef: "keychain:quota:bl-ft-api", hasKey: true },
    async () => ({ ok: true, status: 200, json: async () => ({ data: [{ id: "qwen-max" }] }) }),
    { blBin: "/usr/local/bin/bl", execBl: async () => { throw new Error("session expired: 401 unauthorized"); } },
    { force: true },
  );
  assert.equal(blFtExpired.unifiedRecord?.status, "login_expired");
  assert.equal(blFtExpired.stale, true, "Login expired must mark stale=true");
  assert.equal(blFtExpired.freeTier?.totalRemainingTokens, 1_850_000, "Login expired must preserve last-good freeTier numbers");
  assert.equal(blFtExpired.updatedAt, blFtSnap.updatedAt, "Login expired must preserve last-good updatedAt");
  assert.ok(blFtExpired.freeTierNote.includes("bl auth login"), "Login expired note must guide `bl auth login`");
  assert.equal(blFtExpired.keyConnected, true, "Key connectivity must remain intact when CLI session expires");

  // 5d. Switch independence in fetchQuota: closing bailian-plan does NOT block bailian-api, and closing bailian-api does NOT block bailian-plan
  defaultQuotaEngine.setChannelEnabled("bailian-plan", false, "bl-indep");
  defaultQuotaEngine.setChannelEnabled("bailian-api", true, "bl-indep");
  let indepPlanCalls = 0;
  let indepApiCalls = 0;
  const indepPlanOff = await fetchQuota(
    { id: "bailian-plan", name: "百炼套餐", adapter: "local_auto", baseUrl: "" },
    { id: "bl-indep", label: "indep", authRef: "" },
    fetch,
    { blBin: "/usr/local/bin/bl", execBl: async () => { indepPlanCalls += 1; return { stdout: "{}" }; } },
    { force: true },
  );
  const indepApiOn = await fetchQuota(
    { id: "bailian-api", name: "阿里云百炼 按量 API", adapter: "balance_api", baseUrl: "https://dashscope.aliyuncs.com" },
    { id: "bl-indep", label: "indep", authRef: "" },
    fetch,
    { blBin: "/usr/local/bin/bl", execBl: async () => { indepApiCalls += 1; return { stdout: sanitizedFreeTierJson }; } },
    { force: true },
  );
  assert.equal(indepPlanOff.status, "disabled");
  assert.equal(indepPlanCalls, 0, "Disabled bailian-plan must make 0 CLI calls even when bailian-api is ON");
  assert.equal(indepApiOn.freeTierStatus, "ok", "Enabled bailian-api must still fetch free tier when bailian-plan is OFF");
  assert.ok(indepApiCalls >= 1);

  defaultQuotaEngine.setChannelEnabled("bailian-plan", true, "bl-indep");
  defaultQuotaEngine.setChannelEnabled("bailian-api", false, "bl-indep");
  let indepPlanCalls2 = 0;
  let indepApiCalls2 = 0;
  const indepPlanOn = await fetchQuota(
    { id: "bailian-plan", name: "百炼套餐", adapter: "local_auto", baseUrl: "" },
    { id: "bl-indep", label: "indep", authRef: "" },
    fetch,
    {
      blBin: "/usr/local/bin/bl",
      execBl: async (args) => {
        indepPlanCalls2 += 1;
        if (args[1] === "coding-plan") return { stdout: JSON.stringify({ plan: "Coding Plan", five_hour: { usedPercent: 12 } }) };
        return { stdout: "{}" };
      },
    },
    { force: true },
  );
  const indepApiOff = await fetchQuota(
    { id: "bailian-api", name: "阿里云百炼 按量 API", adapter: "balance_api", baseUrl: "https://dashscope.aliyuncs.com" },
    { id: "bl-indep", label: "indep", authRef: "" },
    fetch,
    { blBin: "/usr/local/bin/bl", execBl: async () => { indepApiCalls2 += 1; return { stdout: sanitizedFreeTierJson }; } },
    { force: true },
  );
  assert.equal(indepPlanOn.windows.length, 1, "Enabled bailian-plan must still fetch plan quota when bailian-api is OFF");
  assert.equal(indepPlanOn.unifiedRecord?.status, "ok");
  assert.ok(indepPlanCalls2 >= 1);
  assert.equal(indepApiOff.freeTierStatus, "disabled");
  assert.equal(indepApiCalls2, 0, "Disabled bailian-api must make 0 CLI calls even when bailian-plan is ON");

  // 5e. UI invariants: bailian-plan + bailian-api in PROV_UNOFFICIAL_IDS (not bailian-intl), dual-block card, expandable details, no "主账号" fallback
  const unoffMatch = PROV_JS.match(/const PROV_UNOFFICIAL_IDS = new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(unoffMatch && unoffMatch[1].includes('"bailian-api"') && unoffMatch[1].includes('"bailian-plan"'), "bailian-plan and bailian-api must be in PROV_UNOFFICIAL_IDS for unified 2x (360s) refresh & per-account toggle");
  assert.equal(unoffMatch[1].includes('"bailian-intl"'), false, "International Bailian card must NOT be marked unofficial");
  assert.equal(PROV_JS.includes("粘贴百炼通用按量 API Key"), false, "bailian-api card body must NOT render inline API Key input");
  assert.equal(PROV_JS.includes("按量 API · Key 连通状态"), false, "bailian-api card body must NOT render Key Connectivity prompt box");
  assert.ok(PROV_JS.includes("展开模型明细"), "bailian-api card must still render Free Tier expandable details");
  assert.ok(PROV_JS.includes("按量 API Key（可选）") && PROV_JS.includes("可选填：仅用于调用模型，查额度不需要"), "bailian-api edit modal must mark Key as optional and not needed for quota");
  assert.ok(PROV_JS.includes("function provAccountHasKey("), "Key presence must come from unified provAccountHasKey helper");
  assert.equal(PROV_JS.includes("后付费按量计费，无余额池"), false, "bailian-api alert schema must not hide measurable free-tier quota behind postpay-none note");
  assert.equal(PROV_JS.includes('provMaskHtml(lbl || pln || "主账号")'), false, "fmtAcctLabel must never fall back to placeholder 主账号");
  assert.ok(PROV_JS.includes('snap?.throttleReason === "rate_limited"'), "Backoff warning must only render for rate_limited, never for normal min_interval cooldown");
  assert.ok(PROV_JS.includes("recHasFt") && PROV_JS.includes("freeTier: rec.freeTier"), "provLoad unifiedRecords hydration must preserve freeTier on page reload");
  assert.ok(PROV_JS.includes("if (maxRem <= minRem) return \"\""), "Flat free-tier trend must not render an empty grid SVG");
  assert.ok(PROV_JS.includes("is-no-exp"), "Free-tier model list must omit trailing dash column when no model has expiry");
  assert.ok(PROV_JS.includes("data-prov-ft-unit") && PROV_JS.includes("provRankFreeTierTopUsage") && PROV_JS.includes("data-prov-ft-input"), "Free-tier UI must support Token/% unit switch, Top-N highest-usage ranking, and custom model input/pin");
  assert.ok(PROV_JS.includes("/api/cooperation/providers/bailian-cli-status"), "Bailian modal must probe bl CLI status on open");
  assert.ok(PROV_JS.includes("个模型未开启用完即停（可能转按量扣费）"), "UI must warn when models have autoStop=false");
  assert.ok(PROV_JS.includes("只验连通、查不了额度"), "Bailian Key input must state Key only verifies connectivity and cannot query quota");
  assert.equal(PROV_JS.includes('{ pid: "bailian-token", name: "Token Plan"'), false, "Bailian vendor modal must not force users to choose between separate Coding/Token Plan rows");

  // 6. SuperGrok: ~/.grok/auth.json + weekly pool
  const fakeHome = path.join(tmpDir, "home");
  fs.mkdirSync(path.join(fakeHome, ".grok"), { recursive: true });
  fs.writeFileSync(path.join(fakeHome, ".grok", "auth.json"), JSON.stringify({ access_token: "grok_tok_redacted" }));
  assert.equal(readSuperGrokLocalToken({ homeOverride: fakeHome, envOverride: {} }), "grok_tok_redacted");
  assert.equal(parseSuperGrokQuota({ remainingQueries: 60, totalQueries: 100 }).windows[0].usedPercent, 40);

  setAccountSecret("keychain:quota:sg-1", "grok_tok_redacted");
  assert.equal(defaultQuotaEngine.isChannelEnabled("supergrok"), false, "SuperGrok unofficial channel must default to OFF");
  let sgOffReqs = 0;
  const sgOff = await fetchQuota(
    { id: "supergrok", name: "SuperGrok", adapter: "local_auto", baseUrl: "https://grok.com" },
    { id: "sg-1", label: "grok-user", authRef: "keychain:quota:sg-1" },
    async () => { sgOffReqs += 1; return { ok: true, status: 200, json: async () => ({}) }; },
  );
  assert.equal(sgOffReqs, 0);
  assert.equal(sgOff.status, "disabled");
  defaultQuotaEngine.setChannelEnabled("supergrok", true, "sg-1");
  const sgSnap = await fetchQuota(
    { id: "supergrok", name: "SuperGrok", adapter: "local_auto", baseUrl: "https://grok.com" },
    { id: "sg-1", label: "grok-user", authRef: "keychain:quota:sg-1" },
    async () => ({ ok: true, status: 200, json: async () => ({ tier: "SuperGrok", remainingQueries: 75, totalQueries: 100 }) }),
  );
  assert.equal(sgSnap.windows[0].label, "周限额");
  assert.equal(sgSnap.windows[0].usedPercent, 25);
  assert.equal(sgSnap.unifiedRecord?.source, "unofficial");

  // 7. xAI API: Management Key + Team ID -> official balance; regular API Key -> unavailable
  assert.equal(parseXaiManagementBalance({ total: { val: -2550 } }).amount, "25.50");
  setAccountSecret("keychain:quota:xai-mgmt", "team_abc123:xai_mgmt_key_redacted");
  const xaiMgmt = await fetchQuota(
    { id: "xai", name: "xAI API", adapter: "balance_api", baseUrl: "https://api.x.ai" },
    { id: "xai-mgmt", label: "team", authRef: "keychain:quota:xai-mgmt" },
    async (u) => {
      assert.ok(String(u).includes("/v1/billing/teams/team_abc123/prepaid/balance"));
      return { ok: true, status: 200, json: async () => ({ total: { val: -4200 } }) };
    },
  );
  assert.equal(xaiMgmt.balance.amount, "42.00");
  assert.equal(xaiMgmt.source, "official");

  setAccountSecret("keychain:quota:xai-reg", "xai-regular-key-without-team");
  const xaiReg = await fetchQuota(
    { id: "xai", name: "xAI API", adapter: "balance_api", baseUrl: "https://api.x.ai" },
    { id: "xai-reg", label: "regular", authRef: "keychain:quota:xai-reg" },
    async () => { throw new Error("regular xAI key must not guess wallet balance"); },
  );
  assert.equal(xaiReg.status, "unavailable");

  console.log("PASS: b7_bailian_grok.test.js (Bailian bl usage drift/empty/expired + SuperGrok/xAI split)");
} finally {
  try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
}
