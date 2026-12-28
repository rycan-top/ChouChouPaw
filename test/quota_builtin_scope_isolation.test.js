import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "gc-builtin-scope-"));
const prevDbPath = process.env.GEMINI_COOPERATION_DB_PATH;
process.env.GEMINI_COOPERATION_DB_PATH = path.join(tmpDir, "cooperation.db");

const {
  upsertQuotaAccount,
  setQuotaTierOverride,
  switchQuotaAccount,
} = await import("../src/cooperation/quota.js");
const { getSetting } = await import("../src/cooperation/db.js");

function readAccountsStore() {
  const raw = getSetting("quota_accounts_v1", "");
  return raw ? JSON.parse(raw) : {};
}

try {
  // 1. Create two accounts via Antigravity scope and Gemini App scope:
  //    Account identity (email/label) is shared, but tier_override & active switch are isolated.
  const first = upsertQuotaAccount({
    email: "alpha@example.com",
    label: "主号",
    tier_override: "pro",
    switch_to: true,
    scope: "antigravity",
  });
  assert.equal(first.ok, true);
  assert.equal(first.scope, "antigravity");

  const second = upsertQuotaAccount({
    email: "beta@example.com",
    label: "副号",
    tier_override: "ultra",
    switch_to: true,
    scope: "gemini_app",
  });
  assert.equal(second.ok, true);
  assert.equal(second.scope, "gemini_app");

  let store = readAccountsStore();
  // Active accounts must remain independent
  assert.equal(store.agy_active_account_id, "alpha@example.com", "AGY active account should stay alpha");
  assert.equal(store.gemini_app_active_account_id, "beta@example.com", "Gemini App active account should be beta");

  // 2. Updating alpha in Antigravity scope updates shared label, sets agy_tier_override,
  //    and does NOT touch gemini_app_tier_override or gemini_app_active_account_id.
  upsertQuotaAccount({
    email: "alpha@example.com",
    label: "主号-已同步名称",
    tier_override: "ultra",
    switch_to: true,
    scope: "antigravity",
  });
  store = readAccountsStore();
  assert.equal(store.accounts["alpha@example.com"].label, "主号-已同步名称", "account label is shared");
  assert.equal(store.accounts["alpha@example.com"].agy_tier_override, "ultra");
  assert.equal(store.accounts["alpha@example.com"].gemini_app_tier_override, undefined, "Gemini App tier must not be synced from AGY");
  assert.equal(store.gemini_app_active_account_id, "beta@example.com", "Gemini App active account must not be changed by AGY save");

  // 3. Updating alpha in Gemini App scope sets gemini_app_tier_override without altering agy_tier_override
  upsertQuotaAccount({
    email: "alpha@example.com",
    label: "主号-已同步名称",
    tier_override: "free",
    switch_to: false,
    scope: "gemini_app",
  });
  store = readAccountsStore();
  assert.equal(store.accounts["alpha@example.com"].agy_tier_override, "ultra", "AGY tier must remain ultra");
  assert.equal(store.accounts["alpha@example.com"].gemini_app_tier_override, "free", "Gemini App tier should be free");

  // 4. setQuotaTierOverride respects scope isolation
  setQuotaTierOverride("pro", "alpha@example.com", "gemini_app");
  store = readAccountsStore();
  assert.equal(store.accounts["alpha@example.com"].agy_tier_override, "ultra", "AGY tier untouched by gemini_app override");
  assert.equal(store.accounts["alpha@example.com"].gemini_app_tier_override, "pro");

  // 5. switchQuotaAccount isolates scopes
  switchQuotaAccount("beta@example.com", "antigravity");
  switchQuotaAccount("alpha@example.com", "gemini_app");
  store = readAccountsStore();
  assert.equal(store.agy_active_account_id, "beta@example.com");
  assert.equal(store.gemini_app_active_account_id, "alpha@example.com");

  // 6. Frontend regression check: editingBuiltinAlertScope must NOT be redeclared inside renderQuotaDashboard
  const settingsSrc = fs.readFileSync(
    path.resolve("src/cooperation/web_client_settings.js"),
    "utf8",
  );
  const renderIdx = settingsSrc.indexOf("function renderQuotaDashboard(");
  assert.ok(renderIdx > 0, "renderQuotaDashboard should exist");
  const declIdx = settingsSrc.indexOf("let editingBuiltinAlertScope =");
  assert.ok(declIdx > 0 && declIdx < renderIdx, "editingBuiltinAlertScope must be hoisted above renderQuotaDashboard");
  assert.equal(
    settingsSrc.indexOf("let editingBuiltinAlertScope =", renderIdx),
    -1,
    "editingBuiltinAlertScope must not be redeclared inside renderQuotaDashboard",
  );
  assert.ok(
    settingsSrc.includes("body: JSON.stringify({ email, label, tier_override, switch_to, scope: currentScope })"),
    "quotaAccountForm must submit scope when saving account",
  );

  console.log("PASS quota_builtin_scope_isolation.test.js");
} finally {
  if (prevDbPath === undefined) delete process.env.GEMINI_COOPERATION_DB_PATH;
  else process.env.GEMINI_COOPERATION_DB_PATH = prevDbPath;
  await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
}
