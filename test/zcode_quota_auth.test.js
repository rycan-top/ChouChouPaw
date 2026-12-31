import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  readZCodeLocalLogQuota,
  parseZhipuPlanQuota,
  fetchQuota,
} from "../src/cooperation/providers.js";
import * as providersMod from "../src/cooperation/providers.js";
import {
  PROVIDER_CHANNEL_META,
  legacySnapshotToUnifiedRecord,
  defaultQuotaEngine,
} from "../src/cooperation/quota_model.js";

function makeTempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "gc-zcode-test-"));
}

describe("ZCode local log quota & official key integration", () => {
  it("removes readZCodeLocalConfigAuth and never makes direct HTTP calls even if config.json has a fake plaintext token", async () => {
    assert.equal("readZCodeLocalConfigAuth" in providersMod, false, "readZCodeLocalConfigAuth must be removed");
    const home = makeTempHome();
    try {
      fs.mkdirSync(path.join(home, ".zcode", "v2", "logs"), { recursive: true });
      fs.writeFileSync(
        path.join(home, ".zcode", "v2", "config.json"),
        JSON.stringify({
          baseUrl: "https://open.bigmodel.cn",
          accessToken: "fake-expired-plaintext-token-should-be-ignored",
          email: "user@example.cn",
        }),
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
              { show_name: "GLM-5.4", unit_type: "token", total_units: 3000000, used_units: 1500000, remaining_units: 1500000, period_end: 1798473599 },
            ],
          },
        },
      };
      fs.writeFileSync(
        path.join(home, ".zcode", "v2", "logs", "2026-12-28.log"),
        `[2026-12-28 01:18:46.189] [info] [coding-plan-availability] billing/balance 请求完成 ${JSON.stringify(balancePayload)}\n`,
        "utf8"
      );
      defaultQuotaEngine.setChannelEnabled("zcode", true, "zc-fake-tok");
      let netCalls = 0;
      try {
        const snap = await fetchQuota(
          { id: "zcode", name: "ZCode", adapter: "balance_api", baseUrl: "https://open.bigmodel.cn" },
          { id: "zc-fake-tok", label: "主账号", authRef: "" },
          async () => {
            netCalls += 1;
            throw new Error("must not call direct HTTP endpoint with config.json token");
          },
          undefined,
          { homeOverride: home, force: true }
        );
        assert.equal(netCalls, 0, "Fake plaintext token in config.json must never trigger HTTP direct call");
        assert.equal(snap.error, undefined);
        assert.equal(snap.plan, "ZCode Start Plan");
        assert.equal(snap.windows.length, 1);
        assert.equal(snap.windows[0].label, "GLM-5.4");
        assert.equal(snap.windows[0].usedPct, 50);
      } finally {
        defaultQuotaEngine.clearAccountChannelSwitch("zcode", "zc-fake-tok");
      }
    } finally {
      try { fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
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

    const prevSwitch = defaultQuotaEngine.isChannelEnabled("zcode", "zc-main");
    defaultQuotaEngine.setChannelEnabled("zcode", false, "zc-main");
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
      defaultQuotaEngine.setChannelEnabled("zcode", prevSwitch, "zc-main");
    }
  });

  it("degrades cleanly when local logs are empty without fake numbers and keeps single-source status", () => {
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
        note: "已检测到本机 ZCode 登录，暂未在本地日志中读取到额度；请打开 ZCode 刷新一次，或配置官方 API Key。",
      },
      { channelEnabled: true }
    );
    assert.equal(rec.status, "channel_invalid");
    assert.deepEqual(rec.windows, []);
    assert.ok(rec.statusMessage.includes("本地日志"));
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

      const prevEnabled = defaultQuotaEngine.isChannelEnabled("zcode", "zc-log");
      defaultQuotaEngine.setChannelEnabled("zcode", true, "zc-log");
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
        defaultQuotaEngine.setChannelEnabled("zcode", prevEnabled, "zc-log");
      }
    } finally {
      try { fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
    }
  });

  it("readZCodeLocalLogQuota falls back past >3 idle daily log files", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "zcode-log-rotate-"));
    try {
      const logsDir = path.join(home, ".zcode", "v2", "logs");
      fs.mkdirSync(logsDir, { recursive: true });
      const balancePayload = {
        payload: {
          code: 0,
          data: {
            server_time: 1798391926,
            plans: [{ plan_id: "zcode-v3-start-plan-0817", name: "ZCode Start Plan", status: "active" }],
            balances: [
              { entitlement_id: "ent-1", show_name: "GLM-5.4", total_units: 3000000, used_units: 1500000, remaining_units: 1500000, unit_type: "token", period_end: 1800716888 },
            ],
          },
        },
      };
      fs.writeFileSync(
        path.join(logsDir, "2026-12-28.log"),
        `[2026-12-28 01:18:46.189] [info] [coding-plan-availability] billing/balance 请求完成 ${JSON.stringify(balancePayload)}\n`,
        "utf8"
      );
      for (const day of ["2026-12-29.log", "2026-12-30.log", "2026-12-31.log"]) {
        fs.writeFileSync(
          path.join(logsDir, day),
          `[${day.slice(0, 10)} 10:00:00.000] [info] [renderer] [memory] reason=heartbeat\n`,
          "utf8"
        );
      }

      const parsed = readZCodeLocalLogQuota({ homeOverride: home });
      assert.equal(parsed.ok, true);
      assert.equal(parsed.plan, "ZCode Start Plan");
      assert.equal(parsed.windows.length, 1);
      assert.equal(parsed.windows[0].label, "GLM-5.4");
      assert.equal(parsed.windows[0].usedPct, 50);
    } finally {
      try { fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
    }
  });
});
