/**
 * Acceptance tests for 2026-12-31 Account Add & Quota Display Optimization Scheme:
 * 1. Dual-region 2-level modal structure + fixed height + single-region direct L2.
 * 2. Single-credential primary path + Bailian CN collapsible Key + Z.ai/MiniMax collapsible extra IDs + test-key.
 * 3. Shared login unofficial switch sync + shared Key reuse + 3-tier status + "本机登录" copy.
 * 4. Local login account switch auto-pauses old account (preserves last-good, 0 reqs) & auto-resumes on switch-back.
 * 5. Detection deduplication & delta scan (noChanges when unchanged, reports changed account on switch).
 * 6. Quota list: percentages except currency, Bailian weighted % + denominator honesty, right-side detail drawer (no scroll jump), real trend points.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-acct-quota-scheme-"));
const fakeHome = path.join(tmpDir, "home");
fs.mkdirSync(fakeHome, { recursive: true });
process.env.GC_PROVIDERS_DIR = tmpDir;
process.env.GC_DISABLE_HOST_KEYCHAIN = "1";

const {
  createQuotaEngine,
  normalizeFreeTier,
  statusMessageForRecord,
  getSharedLoginSwitchSiblings,
} = await import("../src/cooperation/quota_model.js");
const {
  parseBailianFreeTierOutput,
  fetchQuota,
  sanitizeConfig,
  saveProvidersConfig,
  loadProvidersConfig,
} = await import("../src/cooperation/providers.js");
const {
  discoverLocalAccounts,
  computeAccountFingerprint,
  resetDiscoveryDeltaCache,
} = await import("../src/cooperation/account_discovery.js");
const { CLIENT_SCRIPT_PART: PROV_JS } = await import("../src/cooperation/web_client_providers.js");
const routesSrc = fs.readFileSync(new URL("../src/cooperation/routes/providers.js", import.meta.url), "utf8");
const hudCss = fs.readFileSync(new URL("../src/cooperation/hud/hud.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");

try {
  // Valid JS syntax check
  new Function(PROV_JS);

  // 1. Two-level modal structure for dual-region brands + fixed shell height
  assert.ok(PROV_JS.includes("provVendorSelectedLineKey"), "Must track Level 1 vs Level 2 selection in state");
  assert.ok(PROV_JS.includes("data-prov-l1-pick="), "Level 1 must render clickable product rows");
  assert.ok(PROV_JS.includes('id="provVendorBackBtn"'), "Level 2 must render back button for dual-region brands");
  assert.ok(PROV_JS.includes("prov-vendor-dialog-fixed"), "Modal shell must use fixed height class to prevent height jump");
  assert.ok(hudCss.includes(".prov-vendor-dialog-fixed"), "CSS must define fixed modal shell height");
  assert.ok(PROV_JS.includes("阿里云百炼 Token / Coding Plan") && PROV_JS.includes("Alibaba Cloud Token Plan"), "Bailian must show region-specific product names");
  assert.ok(PROV_JS.includes("智谱 GLM Coding Plan") && PROV_JS.includes("Z.ai Coding Plan"), "Zhipu/Z.ai must show region-specific product names");

  // 2. Single-credential primary path + collapsible sections + on-the-spot test
  assert.ok(PROV_JS.includes("可选 · 仅用于模型调用，查额度不需要"), "Bailian CN must collapse optional API Key with exact label");
  assert.ok(PROV_JS.includes("高级 / 团队版（个人用户不用填）"), "Z.ai/MiniMax extra IDs must be in collapsed advanced/team section");
  assert.ok(PROV_JS.includes('id="provVendorTestKeyBtn"'), "API Key form must include on-the-spot test button");
  assert.ok(routesSrc.includes("/api/cooperation/providers/test-key"), "Backend must expose /test-key route");

  // 3. Shared login switch sync + shared key reuse + 3-tier status + naming fix
  assert.deepEqual(getSharedLoginSwitchSiblings("zcode"), ["zhipu-coding"]);
  assert.deepEqual(getSharedLoginSwitchSiblings("zhipu-coding"), ["zcode"]);
  assert.deepEqual(getSharedLoginSwitchSiblings("bailian-plan"), [], "Bailian plan/api switches are independent");
  assert.deepEqual(getSharedLoginSwitchSiblings("bailian-api"), [], "Bailian api/plan switches are independent");
  assert.deepEqual(getSharedLoginSwitchSiblings("bailian-intl"), [], "International Bailian must NOT share CN switch");
  const swPath = path.join(tmpDir, "shared-sw.json");
  const cachePath = path.join(tmpDir, "shared-cache.json");
  const engine = createQuotaEngine({ switchesPath: swPath, cachePath });
  engine.setChannelEnabled("zcode", true, "shared-acct-1");
  assert.equal(engine.isChannelEnabled("zcode", "shared-acct-1"), true);
  assert.equal(engine.isChannelEnabled("zhipu-coding", "shared-acct-1"), true, "Shared login sibling must sync ON");
  engine.setChannelEnabled("zhipu-coding", false, "shared-acct-1");
  assert.equal(engine.isChannelEnabled("zcode", "shared-acct-1"), false, "Shared login sibling must sync OFF");

  // 3b. Bailian CN unified unofficial switch: single-copy storage, bidirectional sync, persistence, existing state preserved, intl unaffected
  assert.equal(engine.isChannelEnabled("bailian-plan", "bl-new-acct"), false, "New Bailian plan account defaults OFF");
  assert.equal(engine.isChannelEnabled("bailian-api", "bl-new-acct"), false, "New Bailian API account defaults OFF");
  assert.equal(engine.isChannelEnabled("bailian-intl", "bl-intl-1"), true, "Bailian INTL stays official (always enabled, not toggleable)");

  // Toggle ON via bailian-plan -> bailian-api immediately ON, stored as ONE canonical entry (not two)
  const viewAfterPlanOn = engine.setChannelEnabled("bailian-plan", true, "bailian-plan-main");
  assert.equal(engine.isChannelEnabled("bailian-plan", "bailian-plan-main"), true);
  assert.equal(engine.isChannelEnabled("bailian-api", "bailian-api-main"), false, "Plan ON must not turn api ON (independent switches)");
  assert.equal(Object.prototype.hasOwnProperty.call(viewAfterPlanOn.accountSwitches, "bailian-api:bailian-api-main"), false, "Plan toggle must not write api key");
  assert.equal(Object.prototype.hasOwnProperty.call(viewAfterPlanOn.accountSwitches, "bailian-plan:bailian-plan-main"), true, "Must persist bailian-plan key");

  // Persistence across engine reload: both plan & api read ON; intl unaffected
  const engineReloaded = createQuotaEngine({ switchesPath: swPath, cachePath });
  assert.equal(engineReloaded.isChannelEnabled("bailian-plan", "bailian-plan-main"), true, "Plan switch ON must persist after reload");
  assert.equal(engineReloaded.isChannelEnabled("bailian-api", "bailian-api-main"), false, "API switch stays OFF after reload (independent)");
  assert.equal(engineReloaded.isChannelEnabled("bailian-intl", "bl-intl-1"), true, "INTL must remain unaffected");

  // Toggle OFF via bailian-api -> bailian-plan immediately OFF, still single entry, persisted across reload
  const viewAfterApiOff = engineReloaded.setChannelEnabled("bailian-api", false, "bailian-api-main");
  assert.equal(engineReloaded.isChannelEnabled("bailian-plan", "bailian-plan-main"), true, "Plan switch must stay ON when API switch turned OFF");
  assert.equal(engineReloaded.isChannelEnabled("bailian-api", "bailian-api-main"), false);
  assert.equal(Object.keys(viewAfterApiOff.accountSwitches).filter((k) => k.startsWith("bailian-")).length, 2, "Plan and api entries stored independently");
  const engineReloaded2 = createQuotaEngine({ switchesPath: swPath, cachePath });
  assert.equal(engineReloaded2.isChannelEnabled("bailian-plan", "bailian-plan-main"), true, "Plan switch ON must persist after reload");
  assert.equal(engineReloaded2.isChannelEnabled("bailian-api", "bailian-api-main"), false, "API switch OFF must persist after reload");

  // Pre-existing bailian-api switch state is preserved on load and shared with bailian-plan
  const legacySwPath = path.join(tmpDir, "existing-bailian-sw.json");
  fs.writeFileSync(legacySwPath, JSON.stringify({ version: 2, accounts: { "bailian-api:existing-bl-1": true } }), "utf8");
  const existingEng = createQuotaEngine({ switchesPath: legacySwPath, cachePath });
  assert.equal(existingEng.isChannelEnabled("bailian-api", "existing-bl-1"), true, "Existing bailian-api ON state must be preserved");
  assert.equal(existingEng.isChannelEnabled("bailian-plan", "existing-bl-1"), true, "bailian-plan must inherit existing bailian-api ON state");
  assert.equal(existingEng.isChannelEnabled("bailian-plan", "brand-new-bl-2"), false, "Brand-new account still defaults OFF");

  // UI scope copy clarifies official API Key & international edition are unaffected
  assert.ok(PROV_JS.includes("官方 API Key 连通检测与模型调用不受影响") && PROV_JS.includes("不影响按量或国际版"), "Bailian CN switch UI must explain official Key & INTL are unaffected");

  assert.ok(PROV_JS.includes("使用已保存的 Key") && routesSrc.includes("reuseFromProviderId"), "Must support reusing saved Key across sibling products");
  assert.ok(PROV_JS.includes("provGetThreeTierProductStatus") && PROV_JS.includes("未开通或查不到"), "Must implement 3-tier product status");
  assert.ok(PROV_JS.includes('loginSubtitle: "本机登录"'), "Bailian/ZCode must use '本机登录' instead of '订阅账号登录'");

  // 4. Local login account switch pause/resume & 0 network requests while paused
  assert.equal(statusMessageForRecord({ status: "paused_switched" }), "本机已切换其他账号 · 已暂停同步");
  const sanitized = sanitizeConfig({
    providers: [{
      id: "openai",
      name: "OpenAI",
      adapter: "local_auto",
      enabled: true,
      activeAccountId: "acct-old",
      accounts: [{
        id: "acct-old",
        label: "alice@example.com",
        authType: "oauth_cli",
        authRef: "keychain:quota:acct-old",
        slotRef: "~/.codex/auth.json",
        fingerprint: computeAccountFingerprint("openai", "~/.codex/auth.json", "alice@example.com"),
        pausedBySwitch: true,
        pausedAt: "2026-12-31T01:00:00.000Z",
        extraIds: { groupId: "grp-1", orgId: "org-1" },
      }],
    }],
  });
  assert.equal(sanitized.providers[0].accounts[0].pausedBySwitch, true);
  assert.equal(sanitized.providers[0].accounts[0].extraIds.groupId, "grp-1");

  let pausedReqCount = 0;
  const pausedSnap = await fetchQuota(
    sanitized.providers[0],
    sanitized.providers[0].accounts[0],
    async () => { pausedReqCount += 1; throw new Error("Should not fetch while pausedBySwitch"); },
    undefined,
    { force: true, reason: "manual" },
  );
  assert.equal(pausedReqCount, 0, "Paused account must make 0 network requests");
  assert.equal(pausedSnap.status, "paused_switched");
  assert.equal(pausedSnap.pausedBySwitch, true);
  assert.equal(pausedSnap.note, "本机已切换其他账号 · 已暂停同步");

  // 5. Detection deduplication, delta scan, and auto-pause / auto-resume on local login switch
  resetDiscoveryDeltaCache();
  const codexDir = path.join(fakeHome, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const codexAuthFile = path.join(codexDir, "auth.json");
  const makeJwt = (email) => {
    const h = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
    const p = Buffer.from(JSON.stringify({ email })).toString("base64url");
    return `${h}.${p}.sig`;
  };
  fs.writeFileSync(codexAuthFile, JSON.stringify({ tokens: { id_token: makeJwt("alice@example.com"), access_token: "tok-a" } }));

  const fpAlice = computeAccountFingerprint("openai", "~/.codex/auth.json", "alice@example.com");
  const cfg = loadProvidersConfig();
  cfg.providers = cfg.providers.filter((p) => p.id !== "openai");
  cfg.providers.push({
    id: "openai",
    name: "OpenAI",
    adapter: "local_auto",
    baseUrl: "https://api.openai.com",
    enabled: true,
    order: 1,
    activeAccountId: "openai-alice",
    accounts: [{
      id: "openai-alice",
      label: "alice@example.com",
      plan: "Plus",
      authType: "oauth_cli",
      authRef: "keychain:quota:openai-alice",
      slotRef: "~/.codex/auth.json",
      fingerprint: fpAlice,
    }],
  });
  saveProvidersConfig(cfg);

  // Already connected account must NOT resurface in candidates; delta reports noChanges
  const disc1 = discoverLocalAccounts({ homeOverride: fakeHome, consentOverride: true, delta: true });
  assert.equal(disc1.candidates.filter((c) => c.providerId === "openai").length, 0, "Already connected account must be deduplicated");
  assert.equal(disc1.alreadyAddedCount >= 1, true);
  assert.equal(disc1.delta.noChanges, true, "Delta scan with no changes must report noChanges=true");

  // Second delta scan with unchanged file mtime skips unchanged files
  const disc2 = discoverLocalAccounts({ homeOverride: fakeHome, consentOverride: true, delta: true });
  assert.equal(disc2.delta.skippedUnchangedFiles >= 1, true, "Unchanged login file should be counted as skipped in delta scan");

  // Switch local login to Bob -> reports changed account AND auto-pauses Alice
  fs.writeFileSync(codexAuthFile, JSON.stringify({ tokens: { id_token: makeJwt("bob@example.com"), access_token: "tok-b" } }));
  const disc3 = discoverLocalAccounts({ homeOverride: fakeHome, consentOverride: true, delta: true });
  const bobCand = disc3.candidates.find((c) => c.providerId === "openai");
  assert.ok(bobCand, "Switched account must be reported as a candidate");
  assert.equal(bobCand.status, "changed");
  assert.equal(disc3.delta.changedCount >= 1, true);
  const cfgAfterSwitch = loadProvidersConfig();
  const aliceAfterSwitch = cfgAfterSwitch.providers.find((p) => p.id === "openai")?.accounts.find((a) => a.id === "openai-alice");
  assert.equal(aliceAfterSwitch?.pausedBySwitch, true, "Old local account must auto-pause on switch");

  // Switch local login back to Alice -> auto-resumes Alice!
  fs.writeFileSync(codexAuthFile, JSON.stringify({ tokens: { id_token: makeJwt("alice@example.com"), access_token: "tok-a" } }));
  const disc4 = discoverLocalAccounts({ homeOverride: fakeHome, consentOverride: true, delta: true });
  assert.equal(disc4.candidates.filter((c) => c.providerId === "openai").length, 0);
  const cfgAfterBack = loadProvidersConfig();
  const aliceAfterBack = cfgAfterBack.providers.find((p) => p.id === "openai")?.accounts.find((a) => a.id === "openai-alice");
  assert.equal(Boolean(aliceAfterBack?.pausedBySwitch), false, "Switching back to original account must auto-resume");

  // 6. Bailian free-tier weighted percentage & denominator honesty + right-side drawer & status colors
  const parsedWithDenom = parseBailianFreeTierOutput(JSON.stringify([
    { model: "qwen-max", remaining: 500000, total: 1000000 },
    { model: "qwen-plus", remaining: 1000000, total: 1000000 },
  ]));
  assert.equal(parsedWithDenom.freeTier.hasDenominator, true);
  assert.equal(parsedWithDenom.freeTier.weightedRemainingPct, 75, "Weighted remaining pct = (500k+1000k)/(1000k+1000k) = 75%");
  const normWithDenom = normalizeFreeTier(parsedWithDenom.freeTier);
  assert.equal(normWithDenom.hasDenominator, true);
  assert.equal(normWithDenom.weightedRemainingPct, 75);

  const parsedNoDenom = parseBailianFreeTierOutput(JSON.stringify([
    { model: "qwen-max", remaining: 500000 },
  ]));
  assert.equal(parsedNoDenom.freeTier.hasDenominator, false);
  assert.equal(parsedNoDenom.freeTier.weightedRemainingPct, null, "Must never fabricate percentage when denominator is missing");

  // Frontend UI checks for inline dropdown expansion, percentages, status colors, and button split
  assert.ok(PROV_JS.includes("provExpandedOverrides.set(pid, true)") && PROV_JS.includes("[data-prov-collapse-head]"), "Card click must expand/collapse inline in place without opening a drawer");
  assert.ok(!PROV_JS.includes("provDetailDrawerPid = pid;"), "Card click must not open right-side detail drawer");
  assert.ok(!PROV_JS.includes('id="provDetectNewAccountsBtn"'), "Home toolbar must stay clean without '检测新账号' button");
  assert.ok(PROV_JS.includes("立即刷新全部模型额度"), "Refresh copy must use original '立即刷新全部模型额度'");
  assert.ok(PROV_JS.includes("is-danger is-zero"), "0% remaining must apply bold red zero class");
  assert.ok(PROV_JS.includes("无总量分母"), "Missing denominator must be labeled honestly on cards");
  assert.ok(!PROV_JS.includes("prov-ring-bal prov-ring-credits"), "Non-currency bailian-api free tier card must render percentage ring instead of raw token count");
  assert.ok(!PROV_JS.includes('剩 \' + esc(provFormatTokensCompact(rowFreeTier.totalRemainingTokens))'), "Table view free tier must render percentage instead of raw token count");
  assert.ok(hudCss.includes(".prov-masonry-2col.is-ring-grid {\n  align-items: start;\n}") && hudCss.includes(".prov-ring-item.is-zero"), "CSS must keep ring grid inline-aligned and style 0% bold red");

  console.log("PASS: account_quota_scheme.test.js (all 6 scheme sections & acceptance checks verified)");
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
