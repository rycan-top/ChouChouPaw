import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DUAL_REGION_BRANDS,
  resolveProviderRegionMeta,
  sanitizeConfig,
  detectZCodeLocalMeta,
  scanInstalledProviders,
  scanUnregisteredAgentApps,
  detectRegionForBrandKey,
  readWorkBuddyLocalAuth,
  fetchQuota,
  setAccountSecret,
  getQuotaHistory,
  recordQuotaHistory,
} from "../src/cooperation/providers.js";
import { discoverLocalAccounts } from "../src/cooperation/account_discovery.js";
import { AGENT_DICTIONARY } from "../src/tools/local_agents.js";
import { extractProviderQuotaReadings } from "../src/cooperation/quota_alerts.js";
import { defaultQuotaEngine } from "../src/cooperation/quota_model.js";
import { CLIENT_SCRIPT_PART } from "../src/cooperation/web_client_providers.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-dual-wb-test-"));
const fakeHome = path.join(tmpDir, "home");
const fakeApps = path.join(tmpDir, "apps");
const provDir = path.join(tmpDir, "prov");
fs.mkdirSync(fakeHome, { recursive: true });
fs.mkdirSync(fakeApps, { recursive: true });
fs.mkdirSync(provDir, { recursive: true });

const prevDir = process.env.GC_PROVIDERS_DIR;
process.env.GC_PROVIDERS_DIR = provDir;

try {
  // 1. All 9 dual-region brands exist and map cleanly (ZCode/Z.ai merged, Zhipu GLM standalone, Kimi API & Kimi Code split, MiniMax API & M Plan split)
  assert.equal(DUAL_REGION_BRANDS.length, 9);
  const brandIds = DUAL_REGION_BRANDS.map((b) => b.brand);
  assert.deepEqual(brandIds, ["zcode", "kimi", "kimi-code", "minimax", "minimax-plan", "siliconflow", "workbuddy", "trae", "bailian"]);

  const mmPlanCn = resolveProviderRegionMeta({ id: "minimax-plan", baseUrl: "https://api.minimax.cn" });
  const mmPlanIntl = resolveProviderRegionMeta({ id: "minimax-plan-intl", baseUrl: "https://api.minimax.io" });
  assert.equal(mmPlanCn.brand, "minimax-plan");
  assert.equal(mmPlanCn.ledger, "minimax-plan-cn");
  assert.equal(mmPlanCn.region, "cn");
  assert.equal(mmPlanIntl.brand, "minimax-plan");
  assert.equal(mmPlanIntl.ledger, "minimax-plan-intl");
  assert.equal(mmPlanIntl.region, "intl");

  const zCn = resolveProviderRegionMeta({ id: "zcode", baseUrl: "https://open.bigmodel.cn" });
  const zIntl = resolveProviderRegionMeta({ id: "zai", baseUrl: "https://api.z.ai" });
  assert.equal(zCn.brand, "zcode");
  assert.equal(zCn.ledger, "zcode-cn");
  assert.equal(zCn.region, "cn");
  assert.equal(zIntl.brand, "zcode");
  assert.equal(zIntl.ledger, "zcode-intl");
  assert.equal(zIntl.region, "intl");

  // Standalone Zhipu GLM stays independent; Kimi Code is its own dual-region brand
  const glmStandalone = resolveProviderRegionMeta({ id: "zhipu" });
  assert.equal(glmStandalone.region, "");
  assert.equal(glmStandalone.ledger, "zhipu");
  const kimiCode = resolveProviderRegionMeta({ id: "kimi-code" });
  assert.equal(kimiCode.brand, "kimi-code");
  assert.equal(kimiCode.region, "cn");
  assert.equal(kimiCode.ledger, "kimi-code-cn");
  const kimiCodeIntl = resolveProviderRegionMeta({ id: "kimi-code-intl" });
  assert.equal(kimiCodeIntl.brand, "kimi-code");
  assert.equal(kimiCodeIntl.region, "intl");
  assert.equal(kimiCodeIntl.ledger, "kimi-code-intl");
  const qoder = resolveProviderRegionMeta({ id: "qoder" });
  assert.equal(qoder.region, "");
  assert.equal(qoder.ledger, "qoder");

  // 2. sanitizeConfig enriches brand/ledger/region while preserving zcode + zai records & history
  const sanitized = sanitizeConfig({
    version: 2,
    activeProviderId: "zcode",
    providers: [
      { id: "zcode", name: "ZCode", adapter: "balance_api", baseUrl: "https://open.bigmodel.cn", enabled: true, accounts: [{ id: "zcode-main", label: "CN账号" }] },
      { id: "zai", name: "Z.ai", adapter: "balance_api", baseUrl: "https://api.z.ai", enabled: true, accounts: [{ id: "zai-main", label: "INTL账号" }] },
    ],
  });
  const pCn = sanitized.providers.find((x) => x.id === "zcode");
  const pIntl = sanitized.providers.find((x) => x.id === "zai");
  assert.equal(pCn.brand, "zcode");
  assert.equal(pCn.ledger, "zcode-cn");
  assert.equal(pCn.region, "cn");
  assert.equal(pIntl.brand, "zcode");
  assert.equal(pIntl.ledger, "zcode-intl");
  assert.equal(pIntl.region, "intl");

  recordQuotaHistory({ providerId: "zcode", accountId: "zcode-main", windows: [{ label: "5h", usedPercent: 20 }] });
  recordQuotaHistory({ providerId: "zai", accountId: "zai-main", windows: [{ label: "5h", usedPercent: 75 }] });
  assert.equal(getQuotaHistory("zcode", "zcode-main", 30).length, 1);
  assert.equal(getQuotaHistory("zai", "zai-main", 30).length, 1);
  assert.notEqual(
    getQuotaHistory("zcode", "zcode-main", 30)[0].windows[0].used,
    getQuotaHistory("zai", "zai-main", 30)[0].windows[0].used,
  );

  // 3. ZCode in AGENT_DICTIONARY + scan dictionary + zero-decryption metadata reader
  assert.ok(AGENT_DICTIONARY.some((d) => d.id === "zcode" && d.providerId === "zhipu"));
  fs.mkdirSync(path.join(fakeApps, "ZCode.app"), { recursive: true });
  fs.mkdirSync(path.join(fakeHome, ".zcode", "v2"), { recursive: true });
  fs.writeFileSync(path.join(fakeHome, ".zcode", "v2", "setting.json"), JSON.stringify({
    providerFamilyDomain: "bigmodel",
    providerFamilyConnectionSelections: { bigmodel: { kind: "individual-coding-plan" } },
  }));
  fs.writeFileSync(path.join(fakeHome, ".zcode", "v2", "credentials.json"), JSON.stringify({
    "oauth:zai_cn:access_token": "ENC_BLOB_SHOULD_NEVER_LEAK",
    "oauth:linked_bigmodel": "ENC_LINKED_SHOULD_NEVER_LEAK",
  }));
  const zcMeta = detectZCodeLocalMeta({ homeOverride: fakeHome, appsDirOverride: fakeApps });
  assert.equal(zcMeta.installed, true);
  assert.equal(zcMeta.loggedIn, true);
  assert.equal(zcMeta.region, "cn");
  assert.equal(zcMeta.encrypted, true);
  assert.equal(JSON.stringify(zcMeta).includes("ENC_BLOB"), false);

  const scanned = scanInstalledProviders({ homeOverride: fakeHome, appsDirOverride: fakeApps, skipEnv: true, platformOverride: "darwin" });
  const zhipuScan = scanned.find((x) => x.id === "zhipu");
  assert.equal(zhipuScan.detected, true);
  assert.ok(zhipuScan.sources.includes("ZCode.app"));
  assert.equal(zhipuScan.clientMeta?.client, "ZCode");

  // 4. Generic unregistered agent App fallback scanner
  fs.mkdirSync(path.join(fakeApps, "NovaCoder AI.app"), { recursive: true });
  fs.mkdirSync(path.join(fakeApps, "Safari.app"), { recursive: true });
  const unreg = scanUnregisteredAgentApps({ homeOverride: fakeHome, appsDirsOverride: [fakeApps], platformOverride: "darwin" });
  assert.equal(unreg.length, 1);
  assert.equal(unreg[0].name, "NovaCoder AI");
  assert.equal(unreg[0].status, "unregistered");

  // 5. Region auto-detection + one-time disambiguation fallback
  const autoZcodeLocal = await detectRegionForBrandKey("zcode", "", { homeOverride: fakeHome });
  assert.equal(autoZcodeLocal.ok, true);
  assert.equal(autoZcodeLocal.region, "cn");
  assert.equal(autoZcodeLocal.providerId, "zcode");
  assert.equal(autoZcodeLocal.source, "zcode_local");

  const autoZai = await detectRegionForBrandKey("zcode", "test-key-intl", {
    fetchImpl: async (url) => ({ status: String(url).includes("api.z.ai") ? 200 : 401 }),
    homeOverride: fakeHome,
  });
  assert.equal(autoZai.ok, true);
  assert.equal(autoZai.region, "intl");
  assert.equal(autoZai.providerId, "zai");

  const autoMmPlanIntl = await detectRegionForBrandKey("minimax-plan", "sk-cp-test-intl", {
    fetchImpl: async (url) => ({ status: String(url).includes("api.minimax.io/v1/token_plan/remains") ? 200 : 401 }),
    homeOverride: fakeHome,
  });
  assert.equal(autoMmPlanIntl.ok, true);
  assert.equal(autoMmPlanIntl.region, "intl");
  assert.equal(autoMmPlanIntl.providerId, "minimax-plan-intl");

  // Bailian international (`bailian-intl`) uses `bl` CLI cleanly instead of falling through to unavailable
  const bailianIntlSnap = await fetchQuota(
    { id: "bailian-intl", name: "阿里云百炼（国际站）", region: "intl", adapter: "local_auto", baseUrl: "https://dashscope-intl.aliyuncs.com" },
    { id: "bl-intl-1", label: "国际站" },
    fetch,
    {
      blBin: "/usr/local/bin/bl",
      execBl: async (args) => {
        if (args[1] === "coding-plan") {
          return { stdout: JSON.stringify({ plan: "Coding Plan Intl", windows: [{ label: "月度额度", usedPercent: 25 }] }) };
        }
        return { stdout: JSON.stringify({ windows: [] }) };
      },
    },
  );
  assert.equal(bailianIntlSnap.source, "official");
  assert.ok(Array.isArray(bailianIntlSnap.windows) && bailianIntlSnap.windows.length >= 1);
  assert.ok(String(bailianIntlSnap.note || "").includes("国际站"));

  // `zai` does NOT cross-pollinate CN ZCode local session when ZCode is logged into CN
  const zaiCnGuardSnap = await fetchQuota(
    { id: "zai", name: "Z.ai", region: "intl", adapter: "balance_api", baseUrl: "https://api.z.ai" },
    { id: "zai-local-guard", label: "Z.ai" },
    fetch,
    { homeOverride: fakeHome },
  );
  assert.equal(zaiCnGuardSnap.status, "not_logged_in");
  assert.equal(zaiCnGuardSnap.zcodeDegraded, undefined);

  const ambigKimi = await detectRegionForBrandKey("kimi", "test-ambig-key", {
    fetchImpl: async () => ({ status: 401 }),
    homeOverride: fakeHome,
  });
  assert.equal(ambigKimi.ok, false);
  assert.equal(ambigKimi.needsRegionChoice, true);
  assert.equal(ambigKimi.choices.length, 2);

  // 6. Plan 2: WorkBuddy encrypted WeChat login detection (read-only metadata, zero decryption, zero leak)
  const FAKE_ENC_ENVELOPE = "WB_SECRET_ENCRYPTED_ENVELOPE_DO_NOT_LEAK_12345";
  fs.mkdirSync(path.join(fakeHome, ".workbuddy", "auth"), { recursive: true });
  fs.writeFileSync(path.join(fakeHome, ".workbuddy", "auth", "workbuddy-desktop.info"), JSON.stringify({
    auth: {
      accessToken: { $wbEncrypted: 1, envelope: FAKE_ENC_ENVELOPE },
      refreshToken: { $wbEncrypted: 1, envelope: FAKE_ENC_ENVELOPE },
      domain: "www.workbuddy.cn",
    },
    account: {
      uid: "11111111-2222-3333-4444-55555555abcd",
      nickname: { $wbEncrypted: 1, envelope: FAKE_ENC_ENVELOPE },
      type: "personal",
      loginMethod: "wechat",
      lastLogin: true,
    },
  }));

  const wbAuth = readWorkBuddyLocalAuth({ homeOverride: fakeHome });
  assert.equal(wbAuth.token, "");
  assert.equal(wbAuth.encrypted, true);
  assert.equal(wbAuth.loggedIn, true);
  assert.equal(wbAuth.region, "cn");
  assert.equal(wbAuth.loginMethod, "wechat");
  assert.equal(wbAuth.accountType, "personal");
  assert.equal(wbAuth.uidLast4, "abcd");
  assert.equal(JSON.stringify(wbAuth).includes(FAKE_ENC_ENVELOPE), false);

  const disc = discoverLocalAccounts({ homeOverride: fakeHome, envOverride: {}, consentOverride: true, ignoredOverride: [], allowKeychain: false });
  const wbCand = disc.candidates.find((c) => c.brand === "workbuddy");
  assert.ok(wbCand, "WorkBuddy WeChat login should be discovered as a candidate");
  assert.equal(wbCand.status, "encrypted_local");
  assert.equal(wbCand.region, "cn");
  assert.ok(wbCand.statusNote.includes("不解密") && wbCand.statusNote.includes("无需升级"));
  assert.equal(JSON.stringify(disc).includes(FAKE_ENC_ENVELOPE), false);

  // 7. WorkBuddy intl ledger fetchQuota + dual-region alert titles
  defaultQuotaEngine.setChannelEnabled("workbuddy-intl", true, "wb-intl-1");
  setAccountSecret("keychain:quota:wb-intl-1", "wb-intl-token-xyz");
  const intlSnap = await fetchQuota(
    { id: "workbuddy-intl", name: "WorkBuddy", region: "intl", adapter: "local_auto", baseUrl: "https://www.workbuddy.ai" },
    { id: "wb-intl-1", label: "海外号", authRef: "keychain:quota:wb-intl-1" },
    async (url) => {
      assert.ok(String(url).includes("workbuddy.ai/v2/billing/meter/get-user-resource"));
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { Accounts: [{ PackageName: "Pro", CycleCapacityRemain: 15, CycleCapacitySize: 100 }] } }),
      };
    },
  );
  assert.equal(intlSnap.credits.remaining, 15);
  const readings = extractProviderQuotaReadings(
    { id: "workbuddy-intl", name: "WorkBuddy", region: "intl" },
    { id: "wb-intl-1", label: "海外号" },
    intlSnap,
  );
  assert.ok(readings.length >= 1);
  assert.ok(readings[0].title.includes("国际版"), `Expected region label in alert title, got: ${readings[0].title}`);

  // 8. WorkBuddy global/intl Application Support path & codebuddy.ai detection
  const intlHome = fs.mkdtempSync(path.join(os.tmpdir(), "gc-wb-intl-"));
  try {
    const intlAuthDir = path.join(intlHome, "Library", "Application Support", "com.workbuddy.workbuddy-ai", "auth");
    fs.mkdirSync(intlAuthDir, { recursive: true });
    fs.writeFileSync(path.join(intlAuthDir, "workbuddy-desktop.info"), JSON.stringify({
      auth: {
        accessToken: { $wbEncrypted: 1, envelope: FAKE_ENC_ENVELOPE },
        domain: "www.codebuddy.ai",
      },
      account: {
        userId: "intl-user-9876",
        email: "dev@example.com",
        loginMethod: "email",
        lastLogin: true,
      },
    }));
    const wbIntlAuth = readWorkBuddyLocalAuth({ homeOverride: intlHome });
    assert.equal(wbIntlAuth.loggedIn, true);
    assert.equal(wbIntlAuth.encrypted, true);
    assert.equal(wbIntlAuth.region, "intl");
    assert.equal(wbIntlAuth.uidLast4, "9876");
    assert.equal(JSON.stringify(wbIntlAuth).includes(FAKE_ENC_ENVELOPE), false);
  } finally {
    try { fs.rmSync(intlHome, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
  }

  // 9. Client script syntax validation
  new Function(CLIENT_SCRIPT_PART);

  console.log("dual_region_workbuddy.test.js PASS (9/9 checks)");
} finally {
  if (prevDir === undefined) delete process.env.GC_PROVIDERS_DIR;
  else process.env.GC_PROVIDERS_DIR = prevDir;
  try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
}
