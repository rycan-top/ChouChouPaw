import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  readZCodeLocalConfigAuth,
  readZCodeLocalLogQuota,
  parseZhipuPlanQuota,
  fetchQuota,
} from "../src/cooperation/providers.js";
import {
  PROVIDER_CHANNEL_META,
  legacySnapshotToUnifiedRecord,
  defaultQuotaEngine,
} from "../src/cooperation/quota_model.js";

function makeTempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "gc-zcode-test-"));
}

describe("ZCode local config auth & quota integration", () => {
  it("reads ~/.zcode/v2/config.json on demand and auto-selects CN vs INTL endpoint", () => {
    const homeCn = makeTempHome();
    const homeIntl = makeTempHome();
    try {
      fs.mkdirSync(path.join(homeCn, ".zcode", "v2"), { recursive: true });
      fs.writeFileSync(
        path.join(homeCn, ".zcode", "v2", "config.json"),
        JSON.stringify({
          baseUrl: "https://open.bigmodel.cn",
          accessToken: "zcode-cn-test-token",
          email: "user@example.cn",
          loginMethod: "email",
        }),
        "utf8"
      );
      const cn = readZCodeLocalConfigAuth({ homeOverride: homeCn });
      assert.equal(cn.found, true);
      assert.equal(cn.hasToken, true);
      assert.equal(cn.region, "cn");
      assert.equal(cn.baseUrl, "https://open.bigmodel.cn");
      assert.equal(cn.accountLabel, "user@example.cn");
      assert.equal(cn.reason, "ok");

      fs.mkdirSync(path.join(homeIntl, ".zcode", "v2"), { recursive: true });
      fs.writeFileSync(
        path.join(homeIntl, ".zcode", "v2", "config.json"),
        JSON.stringify({
          baseUrl: "https://api.z.ai",
          token: "zcode-intl-test-token",
          loginMethod: "wechat",
        }),
        "utf8"
      );
      const intl = readZCodeLocalConfigAuth({ homeOverride: homeIntl });
      assert.equal(intl.found, true);
      assert.equal(intl.hasToken, true);
      assert.equal(intl.region, "intl");
      assert.equal(intl.baseUrl, "https://api.z.ai");
      assert.equal(intl.accountLabel, "微信登录");
      assert.equal(intl.loginMethod, "微信登录");
    } finally {
      fs.rmSync(homeCn, { recursive: true, force: true });
      fs.rmSync(homeIntl, { recursive: true, force: true });
    }
  });

  it("parses 5h and 7d quota windows with remaining percentages and reset timestamps", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const parsed = parseZhipuPlanQuota({
      success: true,
      data: {
        level: "体验版",
        limits: [
          { unit: 3, number: 5, percentage: 24, nextResetTime: nowSec + 3600 },
          { unit: 6, number: 7, percentage: 61, nextResetTime: nowSec + 86400 },
        ],
      },
    });
    assert.ok(parsed);
    assert.equal(parsed.plan, "体验版");
    assert.equal(parsed.windows.length, 2);
    assert.equal(parsed.windows[0].label, "5 小时");
    assert.equal(parsed.windows[0].usedPercent, 24);
    assert.equal(parsed.windows[0].remainingPercent, 76);
    assert.ok(parsed.windows[0].resetAt);
    assert.equal(parsed.windows[1].label, "7 天");
    assert.equal(parsed.windows[1].usedPercent, 61);
    assert.equal(parsed.windows[1].remainingPercent, 39);
    assert.ok(parsed.windows[1].resetAt);
  });

  it("marks zcode as toggleable unofficial channel disabled by default and stops requests when off", async () => {
    assert.equal(PROVIDER_CHANNEL_META.zcode.source, "unofficial");
    assert.equal(PROVIDER_CHANNEL_META.zcode.toggleable, true);
    assert.equal(PROVIDER_CHANNEL_META.zcode.defaultEnabled, false);

    const prevSwitch = defaultQuotaEngine.isChannelEnabled("zcode");
    defaultQuotaEngine.setChannelEnabled("zcode", false);
    let fetchCalls = 0;
    try {
      const snap = await fetchQuota(
        { id: "zcode", name: "ZCode", adapter: "balance_api", baseUrl: "https://open.bigmodel.cn" },
        { id: "zc-main", label: "主账号", hasKey: false, authRef: "" },
        async () => {
          fetchCalls += 1;
          throw new Error("should not fetch when disabled");
        },
        undefined,
        { force: true, reason: "manual" }
      );
      assert.equal(fetchCalls, 0);
      assert.equal(snap.status, "disabled");
      assert.equal(snap.errorCode, "channel_disabled");
    } finally {
      defaultQuotaEngine.setChannelEnabled("zcode", prevSwitch);
    }
  });

  it("degrades cleanly on encrypted credentials without fake numbers and keeps single-source status", () => {
    const home = makeTempHome();
    try {
      fs.mkdirSync(path.join(home, ".zcode", "v2"), { recursive: true });
      fs.writeFileSync(path.join(home, ".zcode", "v2", "credential-source"), "os\n", "utf8");
      fs.writeFileSync(
        path.join(home, ".zcode", "v2", "config.json"),
        JSON.stringify({ accessToken: "enc:v1:ciphertext", baseUrl: "https://open.bigmodel.cn" }),
        "utf8"
      );
      const auth = readZCodeLocalConfigAuth({ homeOverride: home });
      assert.equal(auth.hasToken, false);
      assert.equal(auth.encrypted, true);
      assert.equal(auth.reason, "encrypted_local");

      const rec = legacySnapshotToUnifiedRecord(
        { id: "zcode", name: "ZCode", baseUrl: "https://open.bigmodel.cn" },
        { id: "zc-main", label: "主账号", hasKey: false },
        {
          providerId: "zcode",
          accountId: "zc-main",
          source: "unofficial",
          status: "channel_invalid",
          errorCode: "channel_broken",
          region: "cn",
          windows: [{ label: "5 小时", usedPercent: 99 }],
          note: "已检测到本机 ZCode 登录，但凭据受系统加密保护（不解密、不弹钥匙串）",
        },
        { channelEnabled: true }
      );
      assert.equal(rec.status, "channel_invalid");
      assert.deepEqual(rec.windows, []);
      assert.ok(rec.statusMessage.includes("加密"));
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("reads ZCode v2 local log billing/balance & MCP usage when credentials are OS-encrypted", async () => {
    const home = makeTempHome();
    try {
      fs.mkdirSync(path.join(home, ".zcode", "v2", "logs"), { recursive: true });
      fs.writeFileSync(path.join(home, ".zcode", "v2", "credential-source"), "os\n", "utf8");
      fs.writeFileSync(
        path.join(home, ".zcode", "v2", "credentials.json"),
        JSON.stringify({ zcodejwttoken: "enc:ciphertext-do-not-decrypt" }),
        "utf8"
      );
      const balancePayload = {
        code: 0,
        payload: {
          code: 0,
          data: {
            server_time: 1798391926,
            plans: [{ name: "ZCode Start Plan", status: "active" }],
            balances: [
              { show_name: "GLM-5.4", unit_type: "token", total_units: 3000000, used_units: 3000000, remaining_units: 0, period_end: 1798473599 },
              { show_name: "GLM-5.3-Flash", unit_type: "token", total_units: 5000000, used_units: 1000000, remaining_units: 4000000, period_end: 1798473599 },
            ],
          },
        },
      };
      const mcpPayload = {
        status: 200,
        body: JSON.stringify({
          code: 0,
          data: { server_time: 1798391920, next_refresh_at: 1798473600, level: "lite", total_usage: { used: 120, limit: 1000, remaining: 880 } },
        }),
      };
      fs.writeFileSync(
        path.join(home, ".zcode", "v2", "logs", "2026-12-28.log"),
        [
          `[2026-12-28 01:18:40.219] [info] [usage-stats] 官方 MCP 额度响应 ${JSON.stringify(mcpPayload)}`,
          `[2026-12-28 01:18:46.189] [info] [coding-plan-availability] billing/balance 请求完成 ${JSON.stringify(balancePayload)}`,
        ].join("\n"),
        "utf8"
      );

      const parsed = readZCodeLocalLogQuota({ homeOverride: home });
      assert.equal(parsed.ok, true);
      assert.equal(parsed.plan, "ZCode Start Plan");
      assert.equal(parsed.windows.length, 3);
      assert.equal(parsed.windows[0].label, "GLM-5.4");
      assert.equal(parsed.windows[0].usedPct, 100);
      assert.equal(parsed.windows[1].label, "GLM-5.3-Flash");
      assert.equal(parsed.windows[1].usedPct, 20);
      assert.equal(parsed.windows[2].label, "MCP");
      assert.equal(parsed.windows[2].usedPct, 12);

      const prevEnabled = defaultQuotaEngine.isChannelEnabled("zcode");
      defaultQuotaEngine.setChannelEnabled("zcode", true);
      try {
        const snap = await fetchQuota(
          { id: "zcode", name: "ZCode", adapter: "balance_api", baseUrl: "https://open.bigmodel.cn" },
          { id: "zc-log", label: "主账号", authRef: "" },
          async () => { throw new Error("should not call network when reading local log cache"); },
          undefined,
          { homeOverride: home, force: true }
        );
        assert.equal(snap.plan, "ZCode Start Plan");
        assert.equal(snap.windows.length, 3);
        assert.equal(snap.windows[0].label, "GLM-5.4");
        assert.equal(snap.windows[0].usedPct, 100);
        assert.equal(snap.windows[0].usedPercent, 100);
      } finally {
        defaultQuotaEngine.setChannelEnabled("zcode", prevEnabled);
      }
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
