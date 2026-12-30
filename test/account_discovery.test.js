import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  computeAccountFingerprint,
  getDiscoverySettings,
  updateDiscoverySettings,
  discoverLocalAccounts,
  confirmDiscoveredAccounts,
  discoverImportableKeyConfigs,
  importDiscoveredKeyConfigs,
} from "../src/cooperation/account_discovery.js";
import { loadProvidersConfig, saveProvidersConfig, hasAccountSecret, detectZCodeLocalMeta } from "../src/cooperation/providers.js";
import { CLIENT_SCRIPT_PART } from "../src/cooperation/web_client_providers.js";

function makeFakeJwt(payloadObj) {
  const h = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  return `${h}.${p}.FAKE_SIGNATURE_SECRET_9999`;
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "gc-disc-test-"));
const prevDataDir = process.env.GC_PROVIDERS_DIR;
process.env.GC_PROVIDERS_DIR = path.join(tmpRoot, "gc-data");

const fakeHome = path.join(tmpRoot, "home");
fs.mkdirSync(path.join(fakeHome, ".codex"), { recursive: true });
fs.mkdirSync(path.join(fakeHome, ".claude"), { recursive: true });
fs.mkdirSync(path.join(fakeHome, ".gemini"), { recursive: true });
fs.mkdirSync(path.join(fakeHome, ".local", "share", "opencode"), { recursive: true });

// Fake secrets that MUST NEVER appear in any discovery/import response!
const SECRET_CODEX_ACCESS = "sk-codex-super-secret-access-token-XYZ123";
const SECRET_CODEX_REFRESH = "rt-codex-super-secret-refresh-token-XYZ456";
const SECRET_CODEX_APIKEY = "sk-openai-api-key-super-secret-9876";
const SECRET_CLAUDE_OAUTH = "sk-ant-oat01-super-secret-claude-token-ABC789";
const SECRET_CLAUDE_PROXY = "sk-deepseek-proxy-secret-token-7788";
const SECRET_GEMINI_ACCESS = "ya29.super-secret-gemini-access-token-DEF000";
const SECRET_OPENCODE_KEY = "oc-go-super-secret-key-GHI321";

// 1) Codex auth.json
const codexJwt = makeFakeJwt({
  email: "codex-user@example.com",
  exp: Math.floor(Date.now() / 1000) + 3600,
  "https://api.openai.com/auth": { chatgpt_plan_type: "plus" },
});
fs.writeFileSync(
  path.join(fakeHome, ".codex", "auth.json"),
  JSON.stringify({
    OPENAI_API_KEY: SECRET_CODEX_APIKEY,
    tokens: {
      id_token: codexJwt,
      access_token: SECRET_CODEX_ACCESS,
      refresh_token: SECRET_CODEX_REFRESH,
    },
  }),
);

// 2) Claude .credentials.json + .claude.json + proxy settings.json
fs.writeFileSync(
  path.join(fakeHome, ".claude", ".credentials.json"),
  JSON.stringify({
    claudeAiOauth: {
      accessToken: SECRET_CLAUDE_OAUTH,
      subscriptionType: "max",
      rateLimitTier: "default_claude_max_5x",
      expiresAt: Date.now() - 60_000, // expired without refreshToken -> status = expired
    },
  }),
);
fs.writeFileSync(
  path.join(fakeHome, ".claude.json"),
  JSON.stringify({ oauthAccount: { emailAddress: "claude-max@example.com" } }),
);
fs.writeFileSync(
  path.join(fakeHome, ".claude", "settings.json"),
  JSON.stringify({
    env: {
      ANTHROPIC_BASE_URL: "https://api.deepseek.com/anthropic",
      ANTHROPIC_AUTH_TOKEN: SECRET_CLAUDE_PROXY,
      ANTHROPIC_MODEL: "deepseek-chat",
    },
  }),
);

// 3) Gemini CLI personal Gmail account
fs.writeFileSync(
  path.join(fakeHome, ".gemini", "google_accounts.json"),
  JSON.stringify({ active: "personal-dev@gmail.com" }),
);
fs.writeFileSync(
  path.join(fakeHome, ".gemini", "oauth_creds.json"),
  JSON.stringify({ access_token: SECRET_GEMINI_ACCESS }),
);

// 4) OpenCode auth.json
fs.writeFileSync(
  path.join(fakeHome, ".local", "share", "opencode", "auth.json"),
  JSON.stringify({
    "opencode-go": { key: SECRET_OPENCODE_KEY, email: "oc@example.com" },
  }),
);

// In-memory settings store for testing consent & ignore list
const memSettings = new Map();
const getSettingFn = (k, def = "") => (memSettings.has(k) ? memSettings.get(k) : def);
const setSettingFn = (k, v) => memSettings.set(k, String(v));

try {
  // Test 1: Default posture is auto-discovery ON out of the box (no manual consent/checkbox wall)
  const defaultDisc = discoverLocalAccounts({
    homeOverride: fakeHome,
    envOverride: { HOME: fakeHome },
    installedItems: [{ id: "openai", detected: true }],
    allowKeychain: false,
    getSettingFn,
  });
  assert.equal(defaultDisc.enabled, true);
  assert.equal(defaultDisc.needsConsent, false);
  assert.equal(defaultDisc.candidates.length, 4);

  // Test 2: Explicitly disabled consent MUST NOT read any auth files
  updateDiscoverySettings({ enabled: false }, { getSettingFn, setSettingFn });
  const denied = discoverLocalAccounts({
    homeOverride: fakeHome,
    envOverride: { HOME: fakeHome },
    installedItems: [{ id: "openai", detected: true }],
    allowKeychain: false,
    getSettingFn,
  });
  assert.equal(denied.enabled, false);
  assert.equal(denied.needsConsent, false);
  assert.equal(denied.candidates.length, 0);

  // Test 3: Enable discovery -> discovers Codex, Claude (expired), Gemini CLI (discontinued), OpenCode (ok)
  updateDiscoverySettings({ enabled: true }, { getSettingFn, setSettingFn });
  const disc = discoverLocalAccounts({
    homeOverride: fakeHome,
    envOverride: { HOME: fakeHome },
    installedItems: [
      { id: "openai", detected: true },
      { id: "anthropic", detected: true },
      { id: "opencode", detected: true },
      { id: "muse", detected: true },
      { id: "cursor", detected: false },
    ],
    allowKeychain: false,
    getSettingFn,
  });
  assert.equal(disc.enabled, true);
  assert.equal(disc.candidates.length, 4);

  // Zero secret leakage check across entire serialized response!
  const discText = JSON.stringify(disc);
  for (const sec of [
    SECRET_CODEX_ACCESS,
    SECRET_CODEX_REFRESH,
    SECRET_CODEX_APIKEY,
    SECRET_CLAUDE_OAUTH,
    SECRET_CLAUDE_PROXY,
    SECRET_GEMINI_ACCESS,
    SECRET_OPENCODE_KEY,
    "FAKE_SIGNATURE_SECRET_9999",
  ]) {
    assert.equal(discText.includes(sec), false, `Secret leaked in discovery output: ${sec}`);
  }

  const codexCand = disc.candidates.find((c) => c.providerId === "openai");
  assert.equal(codexCand.identityLabel, "codex-user@example.com");
  assert.equal(codexCand.plan, "Codex plus");
  assert.equal(codexCand.status, "ok");

  const claudeCand = disc.candidates.find((c) => c.providerId === "anthropic");
  assert.equal(claudeCand.identityLabel, "claude-max@example.com");
  assert.equal(claudeCand.status, "expired");

  const gemCand = disc.candidates.find((c) => c.providerId === "gemini");
  assert.equal(gemCand.identityLabel, "personal-dev@gmail.com");
  assert.equal(gemCand.status, "discontinued");

  const ocCand = disc.candidates.find((c) => c.providerId === "opencode");
  assert.equal(ocCand.identityLabel, "oc@example.com");
  assert.equal(ocCand.plan, "Go");
  assert.equal(ocCand.status, "ok");

  // Installed-but-not-logged-in guidance includes Muse (installed, no login) and NEVER includes Cursor (uninstalled)
  assert.equal(disc.notLoggedInTools.some((t) => t.providerId === "muse"), true);
  assert.equal(disc.notLoggedInTools.some((t) => t.providerId === "cursor"), false);

  // Test 4: Confirm Codex candidate -> adds account with fingerprint, subsequent scan deduplicates!
  const fakeFetch = async () => ({ ok: false, status: 401, json: async () => ({}), text: async () => "" });
  const confirmed = await confirmDiscoveredAccounts(
    { candidateIds: [codexCand.candidateId], mode: "add" },
    { homeOverride: fakeHome, envOverride: { HOME: fakeHome }, fetchImpl: fakeFetch, getSettingFn },
  );
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.addedCount, 1);

  const cfgAfter = loadProvidersConfig();
  const openaiProv = cfgAfter.providers.find((p) => p.id === "openai");
  assert.equal(openaiProv.enabled, true);
  assert.equal(openaiProv.accounts[0].label, "codex-user@example.com");
  assert.equal(openaiProv.accounts[0].fingerprint, codexCand.candidateId);

  const rescan = discoverLocalAccounts({
    homeOverride: fakeHome,
    envOverride: { HOME: fakeHome },
    installedItems: [],
    allowKeychain: false,
    getSettingFn,
  });
  assert.equal(rescan.candidates.some((c) => c.providerId === "openai"), false, "Already-added account must be deduplicated");
  assert.equal(rescan.alreadyAddedCount, 1);

  // Test 5: Ignore fingerprint -> hidden until resetIgnored
  updateDiscoverySettings({ ignoreFingerprint: gemCand.candidateId }, { getSettingFn, setSettingFn });
  const afterIgnore = discoverLocalAccounts({
    homeOverride: fakeHome,
    envOverride: { HOME: fakeHome },
    installedItems: [],
    allowKeychain: false,
    getSettingFn,
  });
  assert.equal(afterIgnore.candidates.some((c) => c.providerId === "gemini"), false);
  assert.equal(afterIgnore.ignoredCount, 1);

  updateDiscoverySettings({ resetIgnored: true }, { getSettingFn, setSettingFn });
  assert.equal(getDiscoverySettings({ getSettingFn }).ignoredFingerprints.length, 0);

  // Test 6: Account switched in CLI (same slotRef, new email) -> detected as status="changed"
  const newCodexJwt = makeFakeJwt({
    email: "codex-work@example.com",
    exp: Math.floor(Date.now() / 1000) + 3600,
    "https://api.openai.com/auth": { chatgpt_plan_type: "pro" },
  });
  fs.writeFileSync(
    path.join(fakeHome, ".codex", "auth.json"),
    JSON.stringify({ tokens: { id_token: newCodexJwt, access_token: "new-tok", refresh_token: "new-rt" } }),
  );
  const afterSwitch = discoverLocalAccounts({
    homeOverride: fakeHome,
    envOverride: { HOME: fakeHome },
    installedItems: [],
    allowKeychain: false,
    getSettingFn,
  });
  const changedCodex = afterSwitch.candidates.find((c) => c.providerId === "openai");
  assert.equal(changedCodex.status, "changed");
  assert.equal(changedCodex.changedFromLabel, "codex-user@example.com");
  assert.equal(changedCodex.identityLabel, "codex-work@example.com");

  // Test 7: Importable Key configs (Claude settings.json DeepSeek proxy) -> zero raw key leakage & imports to vault!
  const importable = discoverImportableKeyConfigs({ homeOverride: fakeHome, envOverride: { HOME: fakeHome } });
  const impText = JSON.stringify(importable);
  assert.equal(impText.includes(SECRET_CLAUDE_PROXY), false, "Raw proxy key must NEVER appear in importable preview");
  const dsImp = importable.find((x) => x.providerId === "deepseek");
  assert.ok(dsImp, "Should discover DeepSeek key from ~/.claude/settings.json");
  assert.equal(dsImp.keyLast4, "7788");

  const impRes = await importDiscoveredKeyConfigs(
    { importIds: [dsImp.importId] },
    { homeOverride: fakeHome, envOverride: { HOME: fakeHome }, fetchImpl: fakeFetch },
  );
  assert.equal(impRes.ok, true);
  assert.equal(impRes.importedCount, 1);
  const cfgImp = loadProvidersConfig();
  const dsProv = cfgImp.providers.find((p) => p.id === "deepseek");
  assert.equal(dsProv.enabled, true);
  assert.equal(hasAccountSecret(dsProv.accounts.find((a) => a.id === dsProv.activeAccountId).authRef), true);

  // Test 8: Fingerprint determinism
  assert.equal(
    computeAccountFingerprint("openai", "~/.codex/auth.json", "A@B.com"),
    computeAccountFingerprint("openai", "~/.codex/auth.json", "a@b.com"),
  );

  // Test 9: Expanded drawer discovery (GitHub Copilot hosts.json, Grok CLI, shell env keys) with ZERO secret leak
  const SECRET_COPILOT_OAUTH = "ghu_super_secret_copilot_token_5555";
  const SECRET_GROK_KEY = "xai-super-secret-grok-key-4444";
  const SECRET_ENV_OR = "sk-or-v1-super-secret-openrouter-3333";
  fs.mkdirSync(path.join(fakeHome, ".config", "github-copilot"), { recursive: true });
  fs.writeFileSync(
    path.join(fakeHome, ".config", "github-copilot", "hosts.json"),
    JSON.stringify({ "github.com": { user: "octocat-dev", oauth_token: SECRET_COPILOT_OAUTH } }),
  );
  fs.mkdirSync(path.join(fakeHome, ".grok"), { recursive: true });
  fs.writeFileSync(
    path.join(fakeHome, ".grok", "user-settings.json"),
    JSON.stringify({ apiKey: SECRET_GROK_KEY, defaultModel: "grok-3" }),
  );
  const discExpanded = discoverLocalAccounts({
    homeOverride: fakeHome,
    envOverride: { HOME: fakeHome, OPENROUTER_API_KEY: SECRET_ENV_OR },
    installedItems: [],
    allowKeychain: false,
    getSettingFn,
  });
  assert.equal(JSON.stringify(discExpanded).includes(SECRET_COPILOT_OAUTH), false, "Copilot oauth_token must never leak");
  const copilotCand = discExpanded.candidates.find((c) => c.providerId === "github-copilot");
  assert.ok(copilotCand, "Should discover GitHub Copilot username from hosts.json");
  assert.equal(copilotCand.identityLabel, "octocat-dev");

  const impExpanded = discoverImportableKeyConfigs({
    homeOverride: fakeHome,
    envOverride: { HOME: fakeHome, OPENROUTER_API_KEY: SECRET_ENV_OR },
    getSettingFn,
  });
  const impExpText = JSON.stringify(impExpanded);
  assert.equal(impExpText.includes(SECRET_GROK_KEY), false, "Grok API key must never leak");
  assert.equal(impExpText.includes(SECRET_ENV_OR), false, "Env OPENROUTER_API_KEY must never leak");
  assert.ok(impExpanded.some((x) => x.providerId === "xai" && x.keyLast4 === "4444"), "Should discover Grok CLI key");
  assert.ok(impExpanded.some((x) => x.providerId === "openrouter" && x.keyLast4 === "3333"), "Should discover OPENROUTER_API_KEY env var");

  // Test 10: ZCode onboarding userId + zhipu-coding mapping + existingMatched on confirm
  const SECRET_ZCODE_ENC = "zcode-os-encrypted-secret-blob-9876";
  fs.mkdirSync(path.join(fakeHome, ".zcode", "v2"), { recursive: true });
  fs.writeFileSync(
    path.join(fakeHome, ".zcode", "v2", "setting.json"),
    JSON.stringify({ providerFamilyDomain: "bigmodel", providerFamilyConnectionSelections: { bigmodel: { kind: "coding-plan" } } }),
  );
  fs.writeFileSync(
    path.join(fakeHome, ".zcode", "v2", "onboarding-record.json"),
    JSON.stringify({ version: 2, entries: [{ userId: "07c35d34-460e-49c1-83c4-f5c3c6bf8cc1" }] }),
  );
  fs.writeFileSync(
    path.join(fakeHome, ".zcode", "v2", "credentials.json"),
    JSON.stringify({ "oauth:zai_cn:access_token": SECRET_ZCODE_ENC, "oauth:linked_bigmodel": SECRET_ZCODE_ENC }),
  );
  const zcMeta = detectZCodeLocalMeta({ homeOverride: fakeHome, appsDirOverride: path.join(fakeHome, "Applications") });
  assert.equal(zcMeta.loggedIn, true);
  assert.equal(zcMeta.userId, "07c35d34-460e-49c1-83c4-f5c3c6bf8cc1");
  assert.equal(zcMeta.uidLast4, "8cc1");

  const discZcode = discoverLocalAccounts({
    homeOverride: fakeHome,
    envOverride: { HOME: fakeHome },
    installedItems: [],
    allowKeychain: false,
    getSettingFn,
  });
  assert.equal(JSON.stringify(discZcode).includes(SECRET_ZCODE_ENC), false, "ZCode encrypted blob must never leak");
  const zcCand = discZcode.candidates.find((c) => c.sourceTool === "ZCode");
  assert.ok(zcCand, "Should discover ZCode login");
  assert.equal(zcCand.providerId, "zcode", "Domestic ZCode login must map to zcode");
  assert.equal(zcCand.brand, "zcode", "ZCode login must belong to zcode dual-region brand");
  assert.ok(zcCand.identityLabel.includes("8cc1"), "ZCode identityLabel should include uidLast4");

  const zcConfirm = await confirmDiscoveredAccounts(
    { candidateIds: [zcCand.candidateId] },
    { homeOverride: fakeHome, envOverride: { HOME: fakeHome }, fetchImpl: fakeFetch, getSettingFn },
  );
  assert.equal(zcConfirm.ok, true);
  const discAfterZcode = discoverLocalAccounts({
    homeOverride: fakeHome,
    envOverride: { HOME: fakeHome },
    installedItems: [],
    allowKeychain: false,
    getSettingFn,
  });
  assert.ok(
    discAfterZcode.existingMatched.some((c) => c.providerId === "zcode" && c.alreadyAdded === true),
    "Confirmed ZCode account should appear in existingMatched on rescan",
  );

  // Test 11: Newly added subscription scanners (Bailian, SuperGrok, Windsurf, Kiro, Qoder, Amp, Kimi Intl, Muse + Muse Code) with ZERO secret leak
  const SECRET_NEW_SCANNERS = [
    "bl-secret-token-1111",
    "supergrok-secret-token-2222",
    "kiro-secret-token-3333",
    "qoder-secret-pat-4444",
    "amp-secret-token-5555",
    "kimi-intl-secret-6666",
    "muse-code-secret-7777",
  ];
  fs.mkdirSync(path.join(fakeHome, ".bailian"), { recursive: true });
  fs.writeFileSync(path.join(fakeHome, ".bailian", "auth.json"), JSON.stringify({ account: "dev@aliyun.test", access_token: SECRET_NEW_SCANNERS[0] }));
  fs.writeFileSync(path.join(fakeHome, ".grok", "auth.json"), JSON.stringify({ email: "grok@x.test", access_token: SECRET_NEW_SCANNERS[1], plan: "SuperGrok" }));
  fs.mkdirSync(path.join(fakeHome, ".codeium", "windsurf"), { recursive: true });
  fs.writeFileSync(path.join(fakeHome, ".codeium", "windsurf", "cached_plan_info.json"), JSON.stringify({ planName: "Pro", daily: { usedPercent: 25 } }));
  fs.writeFileSync(path.join(fakeHome, ".codeium", "windsurf", "user_settings.json"), JSON.stringify({ email: "ws@codeium.test" }));
  fs.mkdirSync(path.join(fakeHome, ".kiro"), { recursive: true });
  fs.writeFileSync(path.join(fakeHome, ".kiro", "auth.json"), JSON.stringify({ email: "kiro@aws.test", accessToken: SECRET_NEW_SCANNERS[2] }));
  fs.mkdirSync(path.join(fakeHome, ".qoder"), { recursive: true });
  fs.writeFileSync(path.join(fakeHome, ".qoder", "auth.json"), JSON.stringify({ username: "qoder-dev", token: SECRET_NEW_SCANNERS[3] }));
  fs.mkdirSync(path.join(fakeHome, ".amp"), { recursive: true });
  fs.writeFileSync(path.join(fakeHome, ".amp", "auth.json"), JSON.stringify({ email: "amp@sourcegraph.test", token: SECRET_NEW_SCANNERS[4] }));
  fs.mkdirSync(path.join(fakeHome, ".kimi"), { recursive: true });
  fs.writeFileSync(path.join(fakeHome, ".kimi", "credentials.json"), JSON.stringify({ email: "kimi@global.test", base_url: "https://api.kimi.ai/coding/v1", access_token: SECRET_NEW_SCANNERS[5] }));
  fs.mkdirSync(path.join(fakeHome, "Library", "Application Support", "Muse"), { recursive: true });
  fs.mkdirSync(path.join(fakeHome, ".muse"), { recursive: true });
  fs.writeFileSync(path.join(fakeHome, ".muse", "auth.json"), JSON.stringify({ email: "muse@meta.test", access_token: SECRET_NEW_SCANNERS[6] }));

  const discNew = discoverLocalAccounts({
    homeOverride: fakeHome,
    envOverride: { HOME: fakeHome },
    installedItems: [],
    allowKeychain: false,
    getSettingFn,
  });
  const discNewText = JSON.stringify(discNew);
  for (const s of SECRET_NEW_SCANNERS) {
    assert.equal(discNewText.includes(s), false, `Secret ${s} must NEVER leak in discovery output`);
  }
  for (const [pid, expectedLabel] of [
    ["bailian-plan", "dev@aliyun.test"],
    ["supergrok", "grok@x.test"],
    ["windsurf", "ws@codeium.test"],
    ["kiro", "kiro@aws.test"],
    ["qoder", "qoder-dev"],
    ["amp", "amp@sourcegraph.test"],
    ["kimi-code-intl", "kimi@global.test"],
    ["muse", "Muse.app 本机客户端"],
    ["muse-code", "muse@meta.test"],
  ]) {
    const hit = discNew.candidates.find((c) => c.providerId === pid);
    assert.ok(hit, `Expected discovery candidate for ${pid}`);
    assert.equal(hit.identityLabel, expectedLabel);
  }

  // Test 12: One-screen vendor modal uses auto-scan (no step bar, no manual subscription account input)
  new Function(CLIENT_SCRIPT_PART);
  assert.ok(CLIENT_SCRIPT_PART.includes('id="provVendorLoginSec"'), "One-screen vendor modal should render unified Login section");
  assert.ok(CLIENT_SCRIPT_PART.includes("provAddModalRefreshScan"), "Vendor/edit modal should include refresh scan button");
  assert.ok(CLIENT_SCRIPT_PART.includes("data-prov-open-app"), "Vendor/edit modal should support launching desktop apps to sign in");
  assert.equal(CLIENT_SCRIPT_PART.includes("填写订阅账号"), false, "Manual subscription account step title must be removed");
  assert.equal(CLIENT_SCRIPT_PART.includes("请填写订阅账号（邮箱或用户名）"), false, "Manual subscription account validation must be removed");

  // Test 13: Enabled providers with manually added / renamed accounts (no fingerprint/slotRef) should not resurface as pending candidates
  const cfgBeforeManual = loadProvidersConfig();
  const museProv = cfgBeforeManual.providers.find((p) => p.id === "muse");
  if (museProv) {
    museProv.enabled = true;
    museProv.accounts = [{ id: "muse-main", label: "主账号" }];
    museProv.activeAccountId = "muse-main";
  } else {
    cfgBeforeManual.providers.push({
      id: "muse",
      name: "Muse（个人版）",
      adapter: "muse_app",
      enabled: true,
      order: 98,
      activeAccountId: "muse-main",
      accounts: [{ id: "muse-main", label: "主账号" }],
    });
  }
  const wbProv = cfgBeforeManual.providers.find((p) => p.id === "workbuddy");
  if (wbProv) {
    wbProv.enabled = true;
    wbProv.accounts = [{ id: "workbuddy-main", label: "自定义别名" }];
    wbProv.activeAccountId = "workbuddy-main";
  } else {
    cfgBeforeManual.providers.push({
      id: "workbuddy",
      name: "WorkBuddy",
      adapter: "workbuddy_local",
      enabled: true,
      order: 99,
      activeAccountId: "workbuddy-main",
      accounts: [{ id: "workbuddy-main", label: "自定义别名" }],
    });
  }
  saveProvidersConfig(cfgBeforeManual);

  fs.mkdirSync(path.join(fakeHome, ".workbuddy", "auth"), { recursive: true });
  fs.writeFileSync(
    path.join(fakeHome, ".workbuddy", "auth", "workbuddy-desktop.info"),
    JSON.stringify({
      auth: {
        accessToken: { $wbEncrypted: 1, envelope: "WB_TEST_ENVELOPE" },
        domain: "www.workbuddy.cn",
      },
      account: {
        uid: "11111111-2222-3333-4444-555555559999",
        type: "personal",
        loginMethod: "wechat",
        lastLogin: true,
      },
    }),
    "utf8",
  );
  const discAfterManualEnabled = discoverLocalAccounts({
    homeOverride: fakeHome,
    envOverride: { HOME: fakeHome },
    installedItems: [],
    allowKeychain: false,
    getSettingFn,
  });
  assert.equal(
    discAfterManualEnabled.candidates.some((c) => c.providerId === "muse" || c.providerId === "workbuddy"),
    false,
    "Enabled Muse/WorkBuddy with manual or renamed accounts must not resurface as pending candidates",
  );
  assert.ok(
    discAfterManualEnabled.existingMatched.some((c) => c.providerId === "muse" && c.accountId === "muse-main"),
    "Enabled Muse manual account should be reconciled into existingMatched",
  );
  assert.ok(
    discAfterManualEnabled.existingMatched.some((c) => c.providerId === "workbuddy" && c.accountId === "workbuddy-main"),
    "Enabled WorkBuddy renamed account should be reconciled into existingMatched",
  );

  console.log("account_discovery.test.js PASS (13/13 checks)");
} finally {
  if (prevDataDir === undefined) delete process.env.GC_PROVIDERS_DIR;
  else process.env.GC_PROVIDERS_DIR = prevDataDir;
  try { fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
}
