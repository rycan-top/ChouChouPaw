import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-wb-cache-test-"));
process.env.MAC_MCP_DATA_DIR = tmpDir;
process.env.GC_PROVIDERS_DIR = tmpDir;
process.env.GC_DISABLE_HOST_KEYCHAIN = "1";

const { setSetting } = await import("../src/cooperation/db.js");
const { isWebBridgeQuotaSyncEnabled } = await import("../src/cooperation/quota.js");
const { defaultQuotaEngine } = await import("../src/cooperation/quota_model.js");

try {
  // 1. Web bridge quota sync switch: default ON, respects setting and per-account switch
  assert.equal(isWebBridgeQuotaSyncEnabled(), true, "Default web bridge quota sync should be enabled");
  setSetting("web_quota_sync_enabled", false);
  assert.equal(isWebBridgeQuotaSyncEnabled(), false, "Setting web_quota_sync_enabled=false must disable sync");
  assert.equal(isWebBridgeQuotaSyncEnabled("user@example.com"), false);
  setSetting("web_quota_sync_enabled", true);
  assert.equal(isWebBridgeQuotaSyncEnabled(), true, "Re-enabling setting restores sync");

  defaultQuotaEngine.setChannelEnabled("gemini-web", false, "user@example.com");
  assert.equal(
    isWebBridgeQuotaSyncEnabled("user@example.com"),
    false,
    "Per-account gemini-web switch OFF must disable sync for that account"
  );
  assert.equal(
    isWebBridgeQuotaSyncEnabled(),
    false,
    "When only gemini-web switches are OFF, global poll check should report disabled"
  );
  defaultQuotaEngine.setChannelEnabled("gemini-web", true, "user@example.com");
  assert.equal(
    isWebBridgeQuotaSyncEnabled("user@example.com"),
    true,
    "Re-enabling per-account gemini-web switch restores sync"
  );

  // 2. account_discovery must pass non-force options to fetchQuota
  const discSrc = fs.readFileSync(
    new URL("../src/cooperation/account_discovery.js", import.meta.url),
    "utf8"
  );
  const fetchCalls = discSrc.match(/await fetchQuota\([^)]+\)/g) || [];
  assert.equal(fetchCalls.length, 2, "account_discovery should have 2 fetchQuota calls");
  for (const call of fetchCalls) {
    assert.ok(
      call.includes("force: false") && call.includes('reason: "discovery"'),
      `fetchQuota call must pass non-force discovery options: ${call}`
    );
  }

  // 3. web.js /api/cooperation/updates/check short TTL cache + ?force=1 bypass
  const webSrc = fs.readFileSync(new URL("../src/cooperation/web.js", import.meta.url), "utf8");
  assert.ok(webSrc.includes("UPDATES_CHECK_CACHE_TTL_MS"), "web.js must define updates check cache TTL");
  assert.ok(webSrc.includes('url?.searchParams?.get("force") === "1"'), "web.js must support ?force=1 cache bypass");

  const settingsSrc = fs.readFileSync(
    new URL("../src/cooperation/web_client_settings.js", import.meta.url),
    "utf8"
  );
  assert.ok(
    settingsSrc.includes('silent ? "/api/cooperation/updates/check" : "/api/cooperation/updates/check?force=1"'),
    "Manual update check must bypass cache with ?force=1 while silent check uses cache"
  );

  // 4. Extension quota_main_world.js: 429 backoff + cross-tab dedup + non-forced boot + switch command
  const qmSrc = fs.readFileSync(
    new URL("../extensions/gemini-web-bridge/quota_main_world.js", import.meta.url),
    "utf8"
  );
  assert.ok(qmSrc.includes("r.status === 429"), "quota_main_world must check HTTP 429 status");
  assert.ok(qmSrc.includes("gwb_rpc_backoff_until_v1"), "quota_main_world must persist backoff in localStorage");
  assert.ok(qmSrc.includes("gwb_last_usage_rpc_at_v1"), "quota_main_world must dedup usage RPC across tabs");
  assert.ok(qmSrc.includes("replayUsageRpc(false)"), "quota_main_world boot must not force usage RPC");
  assert.ok(!qmSrc.includes("replayUsageRpc(true)"), "quota_main_world must not call replayUsageRpc(true) on boot");
  assert.ok(qmSrc.includes('ev.data.type === "set-quota-enabled"'), "quota_main_world must honor set-quota-enabled");

  // 5. Routes wire web_quota_enabled & channel_disabled guard
  const rbSrc = fs.readFileSync(
    new URL("../src/cooperation/routes/research_bridge.js", import.meta.url),
    "utf8"
  );
  assert.ok(rbSrc.includes("web_quota_enabled: webQuotaEnabled"), "research_bridge poll must expose web_quota_enabled");
  const syncSrc = fs.readFileSync(
    new URL("../src/cooperation/routes/sync.js", import.meta.url),
    "utf8"
  );
  assert.ok(
    syncSrc.includes('skipped: "channel_disabled"'),
    "sync.js web-sync must skip when web bridge quota sync is disabled"
  );

  console.log("PASS: web_bridge_and_cache_fixes.test.js");
} finally {
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {}
}
