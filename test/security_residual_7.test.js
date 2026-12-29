import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-sec7-test-"));
process.env.GC_PROVIDERS_DIR = tmpDir;
process.env.GC_DISABLE_HOST_KEYCHAIN = "1";

const {
  isLoopbackHttpOrigin,
  isValidChromeExtensionOrigin,
  resolveBridgeAllowOrigin,
} = await import("../src/cooperation/routes/helpers.js");
const { handleResearchBridgeRoutes } = await import("../src/cooperation/routes/research_bridge.js");
const { handleSyncRoutes } = await import("../src/cooperation/routes/sync.js");
const { handleProvidersRoutes } = await import("../src/cooperation/routes/providers.js");
const { checkForUpdates } = await import("../src/cooperation/updater.js");
const { fetchQuota } = await import("../src/cooperation/providers.js");
const { createQuotaEngine, defaultQuotaEngine } = await import("../src/cooperation/quota_model.js");
const {
  formatAgyProbeStatusMessage,
  probeAntigravityNativeTelemetryWithStatus,
} = await import("../src/cooperation/agy_probe.js");
const {
  OAuth21Provider,
  REFRESH_TOKEN_ABSOLUTE_MAX_MS,
  REFRESH_TOKEN_TTL_MS,
} = await import("../src/oauth.js");

const mkOrigin = (scheme, host, rest = "") => `${scheme}://${host}${rest}`;

function makeMockReq(method, bodyObj = null, headers = {}) {
  const req = new EventEmitter();
  req.method = method;
  req.headers = headers;
  process.nextTick(() => {
    if (bodyObj !== null) {
      req.emit("data", Buffer.from(JSON.stringify(bodyObj), "utf8"));
    }
    req.emit("end");
  });
  return req;
}

function makeMockRes() {
  return {
    status: 0,
    headers: {},
    body: "",
    writeHead(status, headers = {}) {
      this.status = status;
      this.headers = headers;
    },
    end(chunk = "") {
      this.body += String(chunk || "");
    },
    json() {
      return this.body ? JSON.parse(this.body) : null;
    },
  };
}

const origFetch = globalThis.fetch;

try {
  // === 1. bridge 前缀反射 & sync.js 重复 web-sync 清理 ===
  const loopbackBase = mkOrigin("http", "127.0.0.1:3848");
  const localhostOrigin = mkOrigin("http", "localhost:5173");
  const ipv6Loopback = mkOrigin("http", "[::1]:3848");
  const evilLocalhost = mkOrigin("http", "localhost.evil.invalid");
  const evilIp = mkOrigin("http", "127.0.0.1.evil.invalid:3848");
  const httpsLocalhost = mkOrigin("https", "localhost:3848");
  const geminiOrigin = mkOrigin("https", "gemini.google.com");

  assert.equal(isLoopbackHttpOrigin(loopbackBase), true);
  assert.equal(isLoopbackHttpOrigin(localhostOrigin), true);
  assert.equal(isLoopbackHttpOrigin(ipv6Loopback), true);
  assert.equal(isLoopbackHttpOrigin(evilLocalhost), false);
  assert.equal(isLoopbackHttpOrigin(evilIp), false);
  assert.equal(isLoopbackHttpOrigin(httpsLocalhost), false);

  const validExt = mkOrigin("chrome-extension", "a".repeat(32));
  assert.equal(isValidChromeExtensionOrigin(validExt), true);
  assert.equal(isValidChromeExtensionOrigin(mkOrigin("chrome-extension", "evil")), false);
  assert.equal(isValidChromeExtensionOrigin(mkOrigin("chrome-extension", "z".repeat(32))), false);

  assert.equal(resolveBridgeAllowOrigin(evilLocalhost), loopbackBase);
  assert.equal(resolveBridgeAllowOrigin(evilIp), loopbackBase);
  assert.equal(resolveBridgeAllowOrigin(mkOrigin("chrome-extension", "short")), loopbackBase);
  assert.equal(resolveBridgeAllowOrigin(validExt), validExt);
  assert.equal(resolveBridgeAllowOrigin(geminiOrigin), geminiOrigin);

  // Live route check on research_bridge
  {
    const req = makeMockReq("GET", null, { origin: evilLocalhost });
    const res = makeMockRes();
    const handled = await handleResearchBridgeRoutes(
      req,
      res,
      "/api/cooperation/research/bridge/sessions",
      new URL(`${loopbackBase}/api/cooperation/research/bridge/sessions`),
      { verifyMutationAuth: () => true }
    );
    assert.equal(handled, true);
    assert.equal(res.headers["Access-Control-Allow-Origin"], loopbackBase);
  }

  // Ensure duplicate /api/cooperation/quota/web-sync route is removed from sync.js
  const syncSrc = fs.readFileSync(new URL("../src/cooperation/routes/sync.js", import.meta.url), "utf8");
  const webSyncHits = syncSrc.match(/pathname === "\/api\/cooperation\/quota\/web-sync"/g) || [];
  assert.equal(webSyncHits.length, 1, "sync.js must have exactly one /api/cooperation/quota/web-sync route");

  // === 2. appcast 竞速：优先带签名 appcast.xml，不让无签名 GitHub API 抢跑 ===
  {
    const dmgUrl = mkOrigin("https", "example.invalid", "/releases/download/v1.9.0/app.dmg");
    const tagUrl = mkOrigin("https", "example.invalid", "/releases/tag/v1.9.0");
    const sparkleNs = mkOrigin("http", "www.andymatuschak.org", "/xml-namespaces/sparkle");
    let ghCalled = 0;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("appcast.xml")) {
        await new Promise((r) => setTimeout(r, 35));
        return {
          ok: true,
          status: 200,
          text: async () =>
            `<?xml version="1.0" encoding="utf-8"?>` +
            `<rss version="2.0" xmlns:sparkle="${sparkleNs}"><channel><item>` +
            `<sparkle:shortVersionString>1.9.0</sparkle:shortVersionString>` +
            `<sparkle:version>1.9.0</sparkle:version>` +
            `<enclosure url="${dmgUrl}" length="12345" sparkle:edSignature="ED25519_SIG_VERIFIED"/>` +
            `</item></channel></rss>`,
        };
      }
      if (u.includes("api.github.com/repos")) {
        ghCalled += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({ tag_name: "v1.9.0", html_url: tagUrl, assets: [] }),
        };
      }
      return { ok: false, status: 404, text: async () => "" };
    };
    const upd = await checkForUpdates({ repo: "test/repo", currentVersion: "1.6.4" });
    assert.equal(upd.ok, true);
    assert.equal(upd.source, "appcast");
    assert.equal(upd.ed_signature_present, true);
    assert.equal(ghCalled, 0, "GitHub API must not be raced/called when signed appcast.xml succeeds");

    // Fallback when appcast returns 404
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("appcast.xml")) return { ok: false, status: 404, text: async () => "" };
      if (u.includes("api.github.com/repos")) {
        ghCalled += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            tag_name: "v1.9.1",
            html_url: tagUrl,
            assets: [{ name: "app.dmg", browser_download_url: dmgUrl, size: 999 }],
          }),
        };
      }
      return { ok: false, status: 404, text: async () => "" };
    };
    const fallbackUpd = await checkForUpdates({ repo: "test/repo", currentVersion: "1.6.4" });
    assert.equal(fallbackUpd.source, "github_releases");
    assert.equal(fallbackUpd.ed_signature_present, false);
    assert.equal(fallbackUpd.latest_version, "1.9.1");
    assert.equal(ghCalled, 1);
    globalThis.fetch = origFetch;
  }

  // === 3. ZCode 直调已移除：即使存在明文 config.json 也不再直调，只走官方 Key -> 本地日志 ===
  {
    const zaiBase = mkOrigin("https", "api.z.ai");
    const fakeHome = fs.mkdtempSync(path.join(tmpDir, "zcode-home-"));
    fs.mkdirSync(path.join(fakeHome, ".zcode", "v2", "logs"), { recursive: true });
    fs.writeFileSync(
      path.join(fakeHome, ".zcode", "v2", "setting.json"),
      JSON.stringify({ providerFamilyDomain: "z.ai" }),
      "utf8"
    );
    fs.writeFileSync(
      path.join(fakeHome, ".zcode", "v2", "config.json"),
      JSON.stringify({
        baseUrl: zaiBase,
        accessToken: "zcode-intl-local-secret",
        email: "intl@example.invalid",
      }),
      "utf8"
    );
    const balLog = {
      code: 0,
      payload: {
        code: 0,
        data: {
          server_time: 1798391926,
          plans: [{ name: "ZCode Intl Pro", status: "active" }],
          balances: [
            { show_name: "GLM-5.4", unit_type: "token", total_units: 1000, used_units: 200, remaining_units: 800, period_end: 1798473599 },
          ],
        },
      },
    };
    fs.writeFileSync(
      path.join(fakeHome, ".zcode", "v2", "logs", "2026-12-29.log"),
      `[2026-12-29 10:00:00.000] [info] [coding-plan-availability] billing/balance 请求完成 ${JSON.stringify(balLog)}\n`,
      "utf8"
    );
    defaultQuotaEngine.setChannelEnabled("zcode", false, "zai-main");
    let netCalls = 0;
    const snapOff = await fetchQuota(
      { id: "zai", name: "Z.ai", adapter: "balance_api", baseUrl: zaiBase },
      { id: "zai-main", label: "主账号", authRef: "" },
      async () => {
        netCalls += 1;
        throw new Error("should not call network when zcode unofficial channel is OFF");
      },
      undefined,
      { homeOverride: fakeHome, force: true }
    );
    assert.equal(netCalls, 0, "zai without API key must make 0 ZCode network calls when unofficial switch is OFF");
    assert.equal(snapOff.status, "disabled");
    assert.equal(snapOff.errorCode, "channel_disabled");

    // Once zcode unofficial channel is explicitly enabled, reads local logs with ZERO HTTP calls
    defaultQuotaEngine.setChannelEnabled("zcode", true, "zai-main");
    const snapOn = await fetchQuota(
      { id: "zai", name: "Z.ai", adapter: "balance_api", baseUrl: zaiBase },
      { id: "zai-main", label: "主账号", authRef: "" },
      async () => {
        netCalls += 1;
        throw new Error("ZCode direct HTTP call is removed; must read local logs only");
      },
      undefined,
      { homeOverride: fakeHome, force: true }
    );
    assert.equal(netCalls, 0, "ZCode local mode must never make HTTP calls even with config.json plaintext token");
    assert.equal(snapOn.plan, "ZCode Intl Pro");
    assert.equal(snapOn.windows.length, 1);
    defaultQuotaEngine.clearAccountChannelSwitch("zcode", "zai-main");
  }

  // === 4. cachedOnly 回落：缓存未命中时严禁穿透发起实网 fetch ===
  {
    let liveFetchCount = 0;
    globalThis.fetch = async () => {
      liveFetchCount += 1;
      throw new Error("cachedOnly must never fall through to live network fetch");
    };
    const req = makeMockReq("POST", {
      providerId: "deepseek",
      accountId: "uncached-test-acct",
      cachedOnly: true,
    });
    const res = makeMockRes();
    const handled = await handleProvidersRoutes(
      req,
      res,
      "/api/cooperation/providers/quota",
      new URL(`${loopbackBase}/api/cooperation/providers/quota`),
      { verifyMutationAuth: () => true }
    );
    globalThis.fetch = origFetch;
    assert.equal(handled, true);
    assert.equal(res.status, 200);
    const body = res.json();
    assert.equal(body.ok, true);
    assert.equal(body.cached, false);
    assert.equal(body.snapshot, null);
    assert.equal(liveFetchCount, 0);
  }

  // === 5. 节流键含账号维度：同厂商多账号互不连坐 ===
  {
    let now = 1_700_000_000_000;
    const eng = createQuotaEngine({
      cachePath: path.join(tmpDir, "throt-cache.json"),
      switchesPath: path.join(tmpDir, "throt-switches.json"),
      nowFn: () => now,
      minIntervalMs: 120_000,
    });
    eng.recordThrottleOutcome("deepseek", { accountId: "acct-a", status: "error", errorCode: "rate_limited" }, { nowMs: now });
    const thA = eng.checkThrottle("deepseek", "acct-a", { force: false, nowMs: now + 10_000 });
    const thB = eng.checkThrottle("deepseek", "acct-b", { force: false, nowMs: now + 10_000 });
    assert.equal(thA.allowed, false);
    assert.equal(thA.reason, "rate_limited");
    assert.equal(thB.allowed, true, "Rate limit on acct-a must NOT throttle acct-b");

    eng.recordThrottleOutcome("deepseek", { accountId: "acct-b", status: "error", errorCode: "rate_limited" }, { nowMs: now });
    eng.clearThrottle("deepseek", "acct-a");
    assert.equal(eng.checkThrottle("deepseek", "acct-a", { force: false, nowMs: now + 10_000 }).allowed, true);
    assert.equal(eng.checkThrottle("deepseek", "acct-b", { force: false, nowMs: now + 10_000 }).allowed, false);

    eng.clearThrottle("deepseek");
    assert.equal(eng.checkThrottle("deepseek", "acct-b", { force: false, nowMs: now + 10_000 }).allowed, true);
  }

  // === 6. wildcard 空 accountId 不可写 ===
  {
    for (const badBody of [
      { providerId: "cursor", enabled: true },
      { providerId: "cursor", accountId: "", enabled: true },
      { providerId: "cursor", accountId: "*", enabled: true },
      { providerId: "cursor", accountId: "all", enabled: true },
    ]) {
      const req = makeMockReq("POST", badBody);
      const res = makeMockRes();
      const handled = await handleSyncRoutes(
        req,
        res,
        "/api/cooperation/quota/channel-switches",
        new URL(`${loopbackBase}/api/cooperation/quota/channel-switches`),
        { verifyMutationAuth: () => true }
      );
      assert.equal(handled, true);
      assert.equal(res.status, 400, `Expected 400 for body ${JSON.stringify(badBody)}`);
    }
    assert.equal(defaultQuotaEngine.isChannelEnabled("cursor", "acct-x"), false);

    const reqOk = makeMockReq("POST", { providerId: "cursor", accountId: "acct-1", enabled: true });
    const resOk = makeMockRes();
    await handleSyncRoutes(
      reqOk,
      resOk,
      "/api/cooperation/quota/channel-switches",
      new URL(`${loopbackBase}/api/cooperation/quota/channel-switches`),
      { verifyMutationAuth: () => true }
    );
    assert.equal(resOk.status, 200);
    assert.equal(defaultQuotaEngine.isChannelEnabled("cursor", "acct-1"), true);
    assert.equal(defaultQuotaEngine.isChannelEnabled("cursor", "acct-2"), false);
    defaultQuotaEngine.clearAccountChannelSwitch("cursor", "acct-1");
  }

  // === 7. web-bridge 指数退避 ===
  {
    const bgSrc = fs.readFileSync(
      new URL("../extensions/gemini-web-bridge/background.js", import.meta.url),
      "utf8"
    );
    assert.ok(bgSrc.includes("STREAM_BACKOFF_MIN_MS"), "background.js must define STREAM_BACKOFF_MIN_MS");
    assert.ok(bgSrc.includes("STREAM_BACKOFF_MAX_MS"), "background.js must define STREAM_BACKOFF_MAX_MS");
    assert.ok(bgSrc.includes("computeBackoffDelayMs"), "background.js must compute exponential backoff");
    assert.ok(bgSrc.includes("nextStreamRetryAt") && bgSrc.includes("nextPollRetryAt"), "background.js must gate stream & poll retries by backoff timestamp");
    assert.equal(bgSrc.includes("setTimeout(connectBridgeStream, 2000)"), false, "Fixed 2s tight reconnect loop must be removed");
  }

  // === 8. release.yml appcast 串行与旧版本防降级 ===
  {
    const relYml = fs.readFileSync(
      new URL("../.github/workflows/release.yml", import.meta.url),
      "utf8"
    );
    assert.ok(relYml.includes("concurrency:"), "release.yml must declare concurrency group");
    assert.ok(relYml.includes("cancel-in-progress: false"), "release.yml must queue rather than cancel active releases");
    assert.ok(relYml.includes("id: appcast_guard"), "release.yml must guard appcast against older tag reruns");
    assert.ok(relYml.includes("make_latest:"), "release.yml must guard GitHub latest release pointer");
  }

  // === 9. quota_model 底层彻底封死 wildcard（读写拦截 + 存量迁移丢弃） ===
  {
    const swPath = path.join(tmpDir, "wild-switches.json");
    const cachePath = path.join(tmpDir, "wild-cache.json");
    fs.writeFileSync(
      swPath,
      JSON.stringify({
        version: 2,
        accounts: {
          "cursor:*": true,
          "zcode:all": true,
          "cursor:acct-keep": true,
        },
      }),
      "utf8"
    );
    const warnings = [];
    const eng = createQuotaEngine({
      cachePath,
      switchesPath: swPath,
      logger: { warn: (m) => warnings.push(String(m)) },
    });
    assert.equal(eng.isChannelEnabled("cursor", "acct-other"), false, "Legacy wildcard must NOT enable other accounts");
    assert.equal(eng.isChannelEnabled("cursor", "acct-keep"), true, "Explicit per-account switch must be preserved");
    assert.ok(warnings.some((w) => w.includes("wildcard")), "Dropping legacy wildcard must log a warning");
    const persisted = JSON.parse(fs.readFileSync(swPath, "utf8"));
    assert.equal("cursor:*" in persisted.accounts, false, "Legacy wildcard key must be stripped from disk");
    assert.equal("zcode:all" in persisted.accounts, false, "Legacy :all key must be stripped from disk");
    assert.equal(persisted.accounts["cursor:acct-keep"], true);

    eng.setChannelEnabled("anthropic", true, "");
    eng.setChannelEnabled("anthropic", true, "*");
    eng.setChannelEnabled("anthropic", true, "all");
    assert.equal(eng.isChannelEnabled("anthropic", "a-1"), false);
  }

  // === 10. agy 三类失败文案（未安装 / 未登录 / 超时报错保留上次 HH:MM） ===
  {
    const notInst = await probeAntigravityNativeTelemetryWithStatus({
      discoverEndpoints: () => [],
      locateBin: () => null,
      env: {},
    });
    assert.equal(notInst.ok, false);
    assert.equal(notInst.agy_status.state, "not_installed");
    assert.equal(notInst.agy_status.message, "未检测到 Antigravity（agy），安装并登录后自动显示额度");
    assert.ok(notInst.agy_status.install_url);

    const notLogged = await probeAntigravityNativeTelemetryWithStatus({
      discoverEndpoints: () => [],
      locateBin: () => "/usr/local/bin/agy",
      execCli: async () => {
        const err = new Error("Not logged in");
        err.stderr = "Please login first: unauthenticated";
        throw err;
      },
      env: {},
    });
    assert.equal(notLogged.ok, false);
    assert.equal(notLogged.agy_status.state, "not_logged_in");
    assert.equal(notLogged.agy_status.message, "agy 未登录，打开 Antigravity 登录一次");

    const timedOut = await probeAntigravityNativeTelemetryWithStatus({
      discoverEndpoints: () => [],
      locateBin: () => "/usr/local/bin/agy",
      execCli: async () => {
        const err = new Error("ETIMEDOUT");
        err.code = "ETIMEDOUT";
        throw err;
      },
      env: {},
    });
    assert.equal(timedOut.ok, false);
    assert.equal(timedOut.agy_status.state, "error");
    const staleMsg = formatAgyProbeStatusMessage("error", { lastUpdatedAt: new Date(2026, 11, 29, 9, 5, 0).getTime() });
    assert.equal(staleMsg, "上次更新 09:05，暂时取不到");
  }

  // === 11. OAuth Refresh Token 90 天滑动 + 180 天绝对上限 + 存量收敛 ===
  {
    assert.equal(REFRESH_TOKEN_TTL_MS, 90 * 24 * 60 * 60 * 1000);
    assert.equal(REFRESH_TOKEN_ABSOLUTE_MAX_MS, 180 * 24 * 60 * 60 * 1000);
    const oauthStatePath = path.join(tmpDir, "oauth-ttl-state.json");
    const provider = new OAuth21Provider({ statePath: oauthStatePath, approvalPassword: "test-password" });
    const reg = provider.registerClient({
      client_name: "ttl-test-client",
      redirect_uris: [mkOrigin("https", "example.invalid", "/callback")],
    });
    const clientId = reg.json.client_id;
    const issued = provider._issueTokenPair(clientId, "mcp:tools");
    const rt = issued.json.refresh_token;
    const rec = provider.state.refreshTokens[rt];
    assert.ok(rec.expiresAt - rec.createdAt <= REFRESH_TOKEN_TTL_MS + 1000);
    assert.equal(rec.absoluteExpiresAt, rec.createdAt + REFRESH_TOKEN_ABSOLUTE_MAX_MS);

    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const legacyRt = "mcp_rt_legacy_converge_test";
    provider.state.refreshTokens[legacyRt] = {
      clientId,
      scope: "mcp:tools",
      createdAt: now - 120 * dayMs,
      lastRefreshedAt: now - 10 * dayMs,
      expiresAt: now + 355 * dayMs,
    };
    provider._saveState();
    const convRes = provider.handleTokenRequest(
      { headers: {} },
      new URLSearchParams({ grant_type: "refresh_token", refresh_token: legacyRt, client_id: clientId })
    );
    assert.equal(convRes.status, 200);
    const convRec = provider.state.refreshTokens[legacyRt];
    assert.ok(convRec.expiresAt <= convRec.createdAt + REFRESH_TOKEN_ABSOLUTE_MAX_MS + 1000);
    assert.ok(convRec.expiresAt < now + 65 * dayMs, "Legacy token must converge to 180d absolute cap");

    const expiredRt = "mcp_rt_over_180d_test";
    provider.state.refreshTokens[expiredRt] = {
      clientId,
      scope: "mcp:tools",
      createdAt: now - 181 * dayMs,
      lastRefreshedAt: now - 5 * dayMs,
      expiresAt: now + 85 * dayMs,
    };
    provider._saveState();
    const overRes = provider.handleTokenRequest(
      { headers: {} },
      new URLSearchParams({ grant_type: "refresh_token", refresh_token: expiredRt, client_id: clientId })
    );
    assert.equal(overRes.status, 400);
    assert.equal(overRes.json.error, "invalid_grant");
    assert.equal(Boolean(provider.state.refreshTokens[expiredRt]), false);
  }

  console.log("PASS: security_residual_7.test.js (all 11 security & reliability fixes verified)");
} finally {
  globalThis.fetch = origFetch;
  try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
}
