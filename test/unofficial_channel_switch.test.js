/**
 * Per-Model & Per-Account Unofficial Channel Switch Acceptance Tests:
 * 1. Every toggleable unofficial model defaults to OFF and makes 0 requests when OFF.
 * 2. Official API Key / CLI probe / AX panel-sync models are NOT toggleable.
 * 3. Per-account independence (same model, acct-a ON / acct-b OFF) & persistence across restart.
 * 4. Disabling after a successful sync preserves last-good numbers & updatedAt and emits 0 requests.
 * 5. Deleting an account clears its switch & cached record.
 * 6. Legacy v1 enabled switches migrate to OFF with a one-time dismissible notice.
 * 7. UI & route invariants: single edit-modal switch, exact risk copy, no global toggle, no official CLI in PROV_UNOFFICIAL_IDS.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-unoff-sw-test-"));
process.env.GC_PROVIDERS_DIR = tmpDir;
process.env.GC_DISABLE_HOST_KEYCHAIN = "1";

const {
  PROVIDER_CHANNEL_META,
  COPY_UNOFFICIAL_NOTICE,
  createQuotaEngine,
  defaultQuotaEngine,
} = await import("../src/cooperation/quota_model.js");
const { fetchQuota } = await import("../src/cooperation/providers.js");
const { CLIENT_SCRIPT_PART: PROV_JS } = await import("../src/cooperation/web_client_providers.js");
const syncRouteSrc = fs.readFileSync(
  new URL("../src/cooperation/routes/sync.js", import.meta.url),
  "utf8"
);

const EXPECTED_RISK_COPY =
  "通过本机登录凭据调用厂商未公开接口，接口可能变更，账号风险自担；凭据仅在本机使用、不上传。";

try {
  // 1. Exact risk copy
  assert.equal(COPY_UNOFFICIAL_NOTICE, EXPECTED_RISK_COPY);
  assert.ok(PROV_JS.includes(EXPECTED_RISK_COPY), "Frontend must include exact fixed risk copy");

  // 2. Per-unofficial-model matrix: all toggleable unofficial models default OFF & emit 0 fetch requests
  const expectedUnofficialIds = [
    "anthropic",
    "claude",
    "openai",
    "codex",
    "github-copilot",
    "cursor",
    "command-code",
    "supergrok",
    "opencode-zen",
    "windsurf",
    "zcode",
    "zhipu-coding",
    "kimi-code",
    "kimi-code-intl",
    "minimax-plan",
    "minimax-plan-intl",
    "workbuddy",
    "workbuddy-intl",
  ];

  for (const pid of expectedUnofficialIds) {
    const meta = PROVIDER_CHANNEL_META[pid];
    assert.ok(meta, `PROVIDER_CHANNEL_META must define ${pid}`);
    assert.equal(meta.toggleable, true, `${pid} must be toggleable`);
    assert.equal(meta.defaultEnabled, false, `${pid} must default to OFF`);
    assert.equal(
      defaultQuotaEngine.isChannelEnabled(pid, `${pid}-acc-1`),
      false,
      `${pid} default switch state must be false`
    );

    let reqCount = 0;
    const snap = await fetchQuota(
      { id: pid, name: meta.name, adapter: "local_auto", baseUrl: "https://example.invalid" },
      { id: `${pid}-acc-1`, label: "测试账号", hasKey: false, authRef: "" },
      async () => {
        reqCount += 1;
        throw new Error(`Unexpected network request for disabled unofficial provider ${pid}`);
      },
      undefined,
      { force: true, reason: "manual" }
    );
    assert.equal(reqCount, 0, `${pid} must make 0 network requests when OFF`);
    assert.equal(snap.status, "disabled", `${pid} must report disabled status when OFF`);
    assert.equal(snap.errorCode, "channel_disabled", `${pid} must report channel_disabled`);
    assert.deepEqual(snap.windows, [], `${pid} fresh disabled account has no fake windows`);
  }

  // 3. Official Key / Official CLI / AX Panel-Sync providers must NOT be toggleable
  const nonToggleableIds = [
    "deepseek",
    "zhipu",
    "zai",
    "moonshot",
    "minimax",
    "openrouter",
    "kiro",
    "qoder",
    "amp",
    "factory-droid",
    "opencode",
    "opencode-go",
    "bailian-plan",
    "muse",
    "muse-code",
  ];
  for (const pid of nonToggleableIds) {
    const meta = PROVIDER_CHANNEL_META[pid];
    assert.ok(meta, `PROVIDER_CHANNEL_META must define ${pid}`);
    assert.equal(meta.toggleable, false, `Official/CLI/AX provider ${pid} must NOT be toggleable`);
  }

  // 4. Multi-account independence, persistence across restart, close preserves last-good numbers, delete clears switch
  const swPath = path.join(tmpDir, "multi-acct-switches.json");
  const cachePath = path.join(tmpDir, "multi-acct-cache.json");
  let now = 1_735_000_000_000;
  let usageCalls = [];

  const makeEngine = () => {
    const eng = createQuotaEngine({
      cachePath,
      switchesPath: swPath,
      nowFn: () => now,
      minIntervalMs: 60_000,
      unofficialMinIntervalMs: 120_000,
    });
    eng.registerAdapter({
      id: "cursor",
      source: "unofficial",
      defaultEnabled: false,
      toggleable: true,
      async usage(_ctx, account) {
        usageCalls.push(account.id);
        return {
          plan: "Pro",
          windows: [
            {
              kind: "window_5h",
              label: "5 小时",
              usedPercent: account.id === "cur-a" ? 35 : 70,
              resetAt: "2026-12-28T08:00:00Z",
            },
          ],
        };
      },
    });
    return eng;
  };

  const eng1 = makeEngine();
  assert.equal(eng1.isChannelEnabled("cursor", "cur-a"), false);
  assert.equal(eng1.isChannelEnabled("cursor", "cur-b"), false);

  // Enable ONLY cur-a; cur-b stays OFF
  eng1.setChannelEnabled("cursor", true, "cur-a");
  assert.equal(eng1.isChannelEnabled("cursor", "cur-a"), true);
  assert.equal(eng1.isChannelEnabled("cursor", "cur-b"), false);

  const recA1 = await eng1.runUsage("cursor", { id: "cur-a", label: "主号" }, { force: true });
  const recB1 = await eng1.runUsage("cursor", { id: "cur-b", label: "副号" }, { force: true });
  assert.equal(recA1.status, "ok");
  assert.equal(recA1.windows[0].usedPercent, 35);
  assert.ok(recA1.updatedAt);
  assert.equal(recB1.status, "disabled");
  assert.deepEqual(recB1.windows, []);
  assert.deepEqual(usageCalls, ["cur-a"], "Only enabled account cur-a may trigger usage fetch");

  // Simulate app restart / upgrade: new engine instance keeps cur-a ON and cur-b OFF
  const eng2 = makeEngine();
  assert.equal(eng2.isChannelEnabled("cursor", "cur-a"), true, "Switch ON must persist across restart");
  assert.equal(eng2.isChannelEnabled("cursor", "cur-b"), false, "Switch OFF must persist across restart");

  // Disable cur-a: must preserve last-good numbers & updatedAt and make 0 further requests
  eng2.setChannelEnabled("cursor", false, "cur-a");
  now += 600_000;
  const recAOff = await eng2.runUsage("cursor", { id: "cur-a", label: "主号" }, { force: true });
  assert.equal(recAOff.status, "disabled");
  assert.equal(recAOff.stale, true);
  assert.equal(recAOff.windows.length, 1, "Closing switch must preserve last-good numbers");
  assert.equal(recAOff.windows[0].usedPercent, 35);
  assert.equal(recAOff.updatedAt, recA1.updatedAt, "Closing switch must preserve last-good updatedAt");
  assert.deepEqual(usageCalls, ["cur-a"], "Disabled account must make 0 additional requests");

  // Delete account cur-a -> clears its switch & cached record
  eng2.setChannelEnabled("cursor", true, "cur-a");
  eng2.clearAccountChannelSwitch("cursor", "cur-a");
  assert.equal(eng2.isChannelEnabled("cursor", "cur-a"), false, "Deleting account must clear its switch");
  assert.equal(eng2.getCachedRecord("cursor", "cur-a"), null, "Deleting account must clear its cached record");

  // 5. Legacy v1 flat switches migration -> resets previously-ON channels to OFF + one-time notice
  const migSwPath = path.join(tmpDir, "legacy-v1-switches.json");
  const migCachePath = path.join(tmpDir, "legacy-v1-cache.json");
  fs.writeFileSync(
    migSwPath,
    JSON.stringify({ anthropic: true, cursor: true, openai: false }),
    "utf8"
  );
  const migEng1 = createQuotaEngine({ cachePath: migCachePath, switchesPath: migSwPath });
  assert.equal(migEng1.isChannelEnabled("anthropic", "a-1"), false, "Migrated v1 ON channel must reset to OFF");
  assert.equal(migEng1.isChannelEnabled("cursor", "c-1"), false, "Migrated v1 ON channel must reset to OFF");
  const migView1 = migEng1.getChannelSwitchesView();
  assert.ok(migView1.migrationNotice, "Migration must surface a one-time panel notice");
  assert.deepEqual(
    migView1.migrationNotice.migratedProviders.sort(),
    ["anthropic", "cursor"],
    "Migration notice must list previously enabled providers"
  );
  // Dismiss notice & verify it stays dismissed across reload
  migEng1.dismissChannelMigrationNotice();
  const migEng2 = createQuotaEngine({ cachePath: migCachePath, switchesPath: migSwPath });
  assert.equal(migEng2.getChannelSwitchesView().migrationNotice, null, "Dismissed migration notice must stay dismissed");

  // 6. Frontend & route invariants
  const editChkMatches = PROV_JS.match(/id="provEditUnofficialChk"/g) || [];
  assert.equal(editChkMatches.length, 1, "Edit modal must render exactly one unofficial switch checkbox");
  assert.equal(PROV_JS.includes("provEditUnofficialToggleBtn"), false, "Duplicate unofficial button must not exist");
  assert.equal(
    PROV_JS.includes("data-prov-open-unofficial-settings"),
    false,
    "Cards must not render global unofficial settings jump buttons"
  );
  const unoffSetMatch = PROV_JS.match(/const PROV_UNOFFICIAL_IDS = new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(unoffSetMatch, "PROV_UNOFFICIAL_IDS must exist");
  for (const officialCli of ["\"kiro\"", "\"qoder\"", "\"amp\"", "\"factory-droid\"", "\"opencode\"", "\"opencode-go\""]) {
    assert.equal(
      unoffSetMatch[1].includes(officialCli),
      false,
      `Official CLI ${officialCli} must NOT be inside PROV_UNOFFICIAL_IDS`
    );
  }
  assert.ok(
    syncRouteSrc.includes("/api/cooperation/quota/channel-switches/dismiss-migration"),
    "sync route must expose dismiss-migration endpoint"
  );
  assert.ok(
    syncRouteSrc.includes("if (isAll || !pid"),
    "sync route must reject global all:true channel toggles"
  );

  console.log(
    `PASS: unofficial_channel_switch.test.js (${expectedUnofficialIds.length} unofficial models default-OFF/0-req, ${nonToggleableIds.length} official/CLI/AX excluded, multi-account isolation, close-preserves-last-good, delete-cleanup, v1 migration notice, UI invariants)`
  );
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
