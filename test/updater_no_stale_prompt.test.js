import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import {
  checkForUpdates,
  checkForHotUpdate,
  getCachedUpdateStatus,
  getHotUpdateRuntimeInfo,
  clearCachedUpdateStatus,
} from "../src/cooperation/updater.js";
import { renderCooperationHtml } from "../src/cooperation/web_html.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-upd-reg-"));
const hotMetaPath = path.join(tmpDir, ".hot-meta.json");
const plistPath = path.join(tmpDir, "Info.plist");

const savedEnv = {
  GEMINI_COOPERATION_APP_VERSION: process.env.GEMINI_COOPERATION_APP_VERSION,
  GEMINI_COOPERATION_SHELL_VERSION: process.env.GEMINI_COOPERATION_SHELL_VERSION,
  GEMINI_COOPERATION_HOT_ACTIVE: process.env.GEMINI_COOPERATION_HOT_ACTIVE,
  GEMINI_COOPERATION_HOT_BUILD: process.env.GEMINI_COOPERATION_HOT_BUILD,
  GEMINI_COOPERATION_BUNDLED_BUILD: process.env.GEMINI_COOPERATION_BUNDLED_BUILD,
  GEMINI_COOPERATION_HOT_META_PATH: process.env.GEMINI_COOPERATION_HOT_META_PATH,
};

function writePlist(version, bundledBuild) {
  fs.writeFileSync(
    plistPath,
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleVersion</key><string>${version}</string>
  <key>GCBundledBuild</key><string>${bundledBuild}</string>
</dict></plist>`,
  );
}

let mockState = {
  releaseVer: "1.6.5",
  hotVer: "1.6.5",
  hotBuild: "20261229121949-b278ea1a",
  hotSha: "0".repeat(64),
  minShell: "1.5.1",
};

const server = http.createServer((req, res) => {
  if (req.url === "/appcast.xml") {
    res.writeHead(200, { "Content-Type": "application/xml" });
    res.end(`<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel><item>
    <title>v${mockState.releaseVer}</title>
    <sparkle:shortVersionString>${mockState.releaseVer}</sparkle:shortVersionString>
    <sparkle:version>${mockState.releaseVer}</sparkle:version>
    <enclosure url="https://example.invalid/Gemini-Cooperation-${mockState.releaseVer}.dmg" length="38000000" type="application/octet-stream" />
  </item></channel>
</rss>`);
    return;
  }
  if (req.url === "/hot-manifest.json") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      version: mockState.hotVer,
      build: mockState.hotBuild,
      min_shell_version: mockState.minShell,
      bundle_url: "https://example.invalid/hot-bundle.tar.gz",
      sha256: mockState.hotSha,
      size_bytes: 409600,
      notes: "### 问题修复\n- 示例热更新说明",
    }));
    return;
  }
  res.writeHead(404);
  res.end();
});

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const { port } = server.address();
const appcastUrl = `http://127.0.0.1:${port}/appcast.xml`;
const manifestUrl = `http://127.0.0.1:${port}/hot-manifest.json`;

/**
 * Lightweight DOM + localStorage harness to execute the real client-side
 * update indicator, dismiss persistence, and version-guard logic extracted from web_client_settings.js.
 */
function createClientUpdateHarness({ initialBadge = "当前 v1.6.5", persistedStorage = new Map() } = {}) {
  const elements = new Map();
  const makeEl = (id, initText = "") => {
    const classes = new Set();
    const el = {
      id,
      textContent: initText,
      title: "",
      disabled: false,
      style: { display: "none" },
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c),
        toggle: (c, force) => (force ? classes.add(c) : classes.delete(c)),
      },
      listeners: {},
      addEventListener(ev, fn) {
        this.listeners[ev] = fn;
      },
    };
    elements.set(id, el);
    return el;
  };

  makeEl("appVersionBadge", initialBadge);
  makeEl("gearUpdateDot");
  makeEl("settingsAboutUpdateDot");
  makeEl("settingsUpdateDot");
  makeEl("settingsUpdateStateTag");
  makeEl("btnCheckAppUpdates", "检查更新");
  makeEl("homeUpdateBanner");
  makeEl("homeUpdateBannerText", "发现新版本");
  makeEl("btnHomeApplyUpdate", "立即更新");
  makeEl("btnDismissHomeUpdate");
  makeEl("updateRestartPill");

  const storageObj = {
    getItem: (k) => (persistedStorage.has(k) ? persistedStorage.get(k) : null),
    setItem: (k, v) => persistedStorage.set(k, String(v)),
    removeItem: (k) => persistedStorage.delete(k),
  };

  const html = renderCooperationHtml("test-token");
  const startIdx = html.indexOf("let availableUpdateState = null;");
  const endIdx = html.indexOf("function setUpdateButtonsBusy(");
  assert.ok(startIdx > 0 && endIdx > startIdx, "Failed to locate client update indicator block in rendered HTML");
  const snippet = html.slice(startIdx, endIdx);

  const ctx = vm.createContext({
    document: {
      getElementById: (id) => elements.get(id) || null,
    },
    localStorage: storageObj,
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    lastUpdateCheckPayload: null,
  });

  vm.runInContext(
    `${snippet}
    this.__api = {
      compareSemverClient,
      getUpdateSig,
      isUpdateBannerDismissed,
      markShellVersionApplied,
      getAppliedShellVersion,
      updateAvailableIndicators,
      setNativeAppVersion(v) {
        knownNativeAppVersion = String(v || "").replace(/^v/i, "").trim();
        const b = document.getElementById("appVersionBadge");
        if (b && knownNativeAppVersion) b.textContent = "当前 v" + knownNativeAppVersion;
        if (availableUpdateState) updateAvailableIndicators(availableUpdateState);
      },
      setCompletedCheck(flag, payload) {
        hasCompletedUpdateCheck = Boolean(flag);
        lastUpdateCheckPayload = payload || null;
      },
      dismissCurrent() {
        if (availableUpdateState) {
          localStorage.setItem(HOME_UPDATE_DISMISS_KEY, getUpdateSig(availableUpdateState));
        }
        const hb = document.getElementById("homeUpdateBanner");
        if (hb) hb.style.display = "none";
      },
      getState: () => availableUpdateState,
    };`,
    ctx,
  );

  return { elements, api: ctx.__api, storage: persistedStorage };
}

try {
  // ===== 1. 当前等于目标不提示 (1.6.5 == 1.6.5) =====
  clearCachedUpdateStatus();
  process.env.GEMINI_COOPERATION_APP_VERSION = "1.6.5";
  process.env.GEMINI_COOPERATION_SHELL_VERSION = "1.6.5";
  process.env.GEMINI_COOPERATION_HOT_ACTIVE = "0";
  process.env.GEMINI_COOPERATION_HOT_BUILD = "";
  process.env.GEMINI_COOPERATION_BUNDLED_BUILD = "20261229121949-b278ea1a";
  process.env.GEMINI_COOPERATION_HOT_META_PATH = "";

  mockState = {
    releaseVer: "1.6.5",
    hotVer: "1.6.5",
    hotBuild: "20261229121949-b278ea1a",
    hotSha: "0".repeat(64),
    minShell: "1.5.1",
  };
  const eqApp = await checkForUpdates({ appcastUrl, hotMetaPath: "" });
  const eqHot = await checkForHotUpdate({ manifestUrl, hotMetaPath: "" });
  const eqCached = getCachedUpdateStatus({ hotMetaPath: "" });
  assert.equal(eqApp.has_update, false, "Equal version must not prompt shell update");
  assert.equal(eqApp.status, "up_to_date");
  assert.equal(eqHot.has_hot_update, false, "Equal build must not prompt hot update");
  assert.equal(eqCached.has_update, false);
  assert.equal(eqCached.kind, "none");

  // ===== 2. 当前高于目标不提示 (1.6.6 > 1.6.5, even if hot manifest has newer build stamp!) =====
  clearCachedUpdateStatus();
  process.env.GEMINI_COOPERATION_APP_VERSION = "1.6.6";
  process.env.GEMINI_COOPERATION_SHELL_VERSION = "1.6.6";
  process.env.GEMINI_COOPERATION_BUNDLED_BUILD = "20261229100000-local66";
  mockState = {
    releaseVer: "1.6.5",
    hotVer: "1.6.5",
    hotBuild: "20261230000000-olderver",
    hotSha: "1".repeat(64),
    minShell: "1.5.1",
  };
  const higherApp = await checkForUpdates({ appcastUrl, hotMetaPath: "" });
  const higherHot = await checkForHotUpdate({ manifestUrl, hotMetaPath: "" });
  const higherCached = getCachedUpdateStatus({ hotMetaPath: "" });
  assert.equal(higherApp.has_update, false, "Higher current version must never prompt older release");
  assert.equal(higherHot.has_hot_update, false, "Lower-semver hot bundle must never prompt over higher shell version");
  assert.equal(higherCached.has_update, false);
  assert.equal(higherCached.kind, "none");

  // ===== 3. 目标更高才提示 (1.6.6 > 1.6.5) =====
  clearCachedUpdateStatus();
  process.env.GEMINI_COOPERATION_APP_VERSION = "1.6.5";
  process.env.GEMINI_COOPERATION_SHELL_VERSION = "1.6.5";
  process.env.GEMINI_COOPERATION_BUNDLED_BUILD = "20261229121949-b278ea1a";
  mockState = {
    releaseVer: "1.6.6",
    hotVer: "1.6.5",
    hotBuild: "20261229121949-b278ea1a",
    hotSha: "0".repeat(64),
    minShell: "1.5.1",
  };
  const newerApp = await checkForUpdates({ appcastUrl, hotMetaPath: "" });
  const newerCached = getCachedUpdateStatus({ hotMetaPath: "" });
  assert.equal(newerApp.has_update, true, "Strictly newer release must prompt");
  assert.equal(newerApp.latest_version, "1.6.6");
  assert.equal(newerCached.has_update, true);
  assert.equal(newerCached.kind, "shell");

  // ===== 4. Live .app on-disk Info.plist upgraded to 1.6.5 while old Node env still says 1.6.3 =====
  // Exact reproduction of the live machine incident!
  clearCachedUpdateStatus();
  process.env.GEMINI_COOPERATION_APP_VERSION = "1.6.4";
  process.env.GEMINI_COOPERATION_SHELL_VERSION = "1.6.3";
  process.env.GEMINI_COOPERATION_HOT_ACTIVE = "1";
  process.env.GEMINI_COOPERATION_HOT_BUILD = "20261229082724-bc03d68a";
  process.env.GEMINI_COOPERATION_BUNDLED_BUILD = "20261229074027-7d5a014e";
  fs.writeFileSync(
    hotMetaPath,
    JSON.stringify({ version: "1.6.4", build: "20261229082724-bc03d68a", sha256: "d".repeat(64) }),
  );
  writePlist("1.6.5", "20261229121949-b278ea1a");
  mockState = {
    releaseVer: "1.6.5",
    hotVer: "1.6.5",
    hotBuild: "20261229121949-b278ea1a",
    hotSha: "0".repeat(64),
    minShell: "1.5.1",
  };
  const liveRt = getHotUpdateRuntimeInfo({ hotMetaPath, bundleInfoPlistPath: plistPath });
  assert.equal(liveRt.shell_version, "1.6.5", "Live Info.plist 1.6.5 must supersede stale env 1.6.3");
  assert.equal(liveRt.effective_version, "1.6.5");
  const liveApp = await checkForUpdates({ appcastUrl, hotMetaPath, bundleInfoPlistPath: plistPath });
  const liveHot = await checkForHotUpdate({ manifestUrl, hotMetaPath, bundleInfoPlistPath: plistPath });
  const liveCached = getCachedUpdateStatus({ hotMetaPath, bundleInfoPlistPath: plistPath });
  assert.equal(liveApp.has_update, false, "Must NOT prompt v1.6.5 when installed .app Info.plist is already v1.6.5");
  assert.equal(liveHot.has_hot_update, false, "Must NOT prompt hot build <= installed GCBundledBuild");
  assert.equal(liveCached.has_update, false);
  assert.equal(liveCached.kind, "none");

  // ===== 5. Client-side UI invariants: same-version suppression, settings up-to-date tag, restart & dismiss =====
  const sharedStorage = new Map();
  const h1 = createClientUpdateHarness({ initialBadge: "当前 v1.6.5", persistedStorage: sharedStorage });
  h1.api.setCompletedCheck(true, { ok: true, has_update: false });

  // 5a: Stale backend tries to push shell v1.6.5 while UI is already v1.6.5 -> MUST suppress everything!
  h1.api.updateAvailableIndicators({
    kind: "shell",
    version: "1.6.5",
    shellVersion: "1.6.3",
    effectiveVersion: "1.6.4",
    needsShellUpgrade: false,
  });
  assert.equal(h1.api.getState(), null, "Client must drop stale v1.6.5 prompt when native version is 1.6.5");
  assert.equal(h1.elements.get("homeUpdateBanner").style.display, "none");
  assert.equal(h1.elements.get("gearUpdateDot").style.display, "none");
  assert.equal(h1.elements.get("settingsAboutUpdateDot").style.display, "none");
  assert.equal(h1.elements.get("settingsUpdateDot").style.display, "none");
  assert.equal(h1.elements.get("btnCheckAppUpdates").textContent, "检查更新");
  assert.equal(h1.elements.get("settingsUpdateStateTag").style.display, "inline-flex");
  assert.equal(h1.elements.get("settingsUpdateStateTag").textContent, "已是最新版本");

  // 5b: Higher version v1.6.6 arrives -> banner, dots, button MUST show!
  h1.api.updateAvailableIndicators({
    kind: "shell",
    version: "1.6.6",
    shellVersion: "1.6.5",
    effectiveVersion: "1.6.5",
    build: "build-a",
    needsShellUpgrade: false,
  });
  assert.equal(h1.elements.get("homeUpdateBanner").style.display, "flex");
  assert.equal(h1.elements.get("gearUpdateDot").style.display, "inline-block");
  assert.equal(h1.elements.get("settingsAboutUpdateDot").style.display, "inline-block");
  assert.equal(h1.elements.get("settingsUpdateDot").style.display, "inline-block");
  assert.equal(h1.elements.get("btnCheckAppUpdates").textContent, "立即更新 v1.6.6");
  assert.equal(h1.elements.get("settingsUpdateStateTag").style.display, "none");

  // 5c: User clicks dismiss (×) on v1.6.6 -> persists in localStorage, survives polls with different build AND survives restart!
  h1.api.dismissCurrent();
  assert.equal(h1.elements.get("homeUpdateBanner").style.display, "none");
  // Simulate restart with fresh JS context & empty sessionStorage, same localStorage
  const h2 = createClientUpdateHarness({ initialBadge: "当前 v1.6.5", persistedStorage: sharedStorage });
  h2.api.updateAvailableIndicators({
    kind: "shell",
    version: "1.6.6",
    shellVersion: "1.6.5",
    effectiveVersion: "1.6.5",
    build: "build-b-changed",
    needsShellUpgrade: false,
  });
  assert.equal(h2.elements.get("homeUpdateBanner").style.display, "none", "Dismissed v1.6.6 banner must NOT reappear after restart or build change");

  // 5d: Even newer v1.6.7 arrives -> banner MUST appear again!
  h2.api.updateAvailableIndicators({
    kind: "shell",
    version: "1.6.7",
    shellVersion: "1.6.5",
    effectiveVersion: "1.6.5",
    needsShellUpgrade: false,
  });
  assert.equal(h2.elements.get("homeUpdateBanner").style.display, "flex", "Newer v1.6.7 must re-show banner even though v1.6.6 was dismissed");
  assert.equal(h2.elements.get("btnCheckAppUpdates").textContent, "立即更新 v1.6.7");

  // 5e: After shell update to v1.6.7 completes -> cleared and persisted across restart (no resurrection)
  h2.api.markShellVersionApplied("1.6.7");
  h2.api.updateAvailableIndicators(null);
  const h3 = createClientUpdateHarness({ initialBadge: "当前 v1.6.5", persistedStorage: sharedStorage });
  h3.api.setCompletedCheck(true, { ok: true, has_update: false });
  h3.api.updateAvailableIndicators({
    kind: "shell",
    version: "1.6.7",
    shellVersion: "1.6.5",
    effectiveVersion: "1.6.5",
    needsShellUpgrade: false,
  });
  assert.equal(h3.api.getState(), null, "Completed v1.6.7 must not resurrect after restart");
  assert.equal(h3.elements.get("homeUpdateBanner").style.display, "none");
  assert.equal(h3.elements.get("gearUpdateDot").style.display, "none");
  assert.equal(h3.elements.get("settingsUpdateStateTag").textContent, "已是最新版本");

  // ===== 6. 热包新、原生壳旧 (needsShellUpgrade = true) 文案明确区分外壳与版本 =====
  const h4 = createClientUpdateHarness({ initialBadge: "当前 v1.6.3", persistedStorage: new Map() });
  h4.api.updateAvailableIndicators({
    kind: "shell",
    version: "1.6.5",
    shellVersion: "1.6.3",
    effectiveVersion: "1.6.5",
    minShellVersion: "1.6.5",
    needsShellUpgrade: true,
  });
  assert.equal(h4.elements.get("homeUpdateBanner").style.display, "flex");
  assert.ok(
    h4.elements.get("homeUpdateBannerText").textContent.includes("应用外壳需升级至 v1.6.5（当前外壳 v1.6.3）"),
    `Expected shell-upgrade banner copy, got: ${h4.elements.get("homeUpdateBannerText").textContent}`,
  );
  assert.equal(
    h4.elements.get("btnCheckAppUpdates").textContent,
    "更新外壳 v1.6.3 → v1.6.5",
    "Button must clearly distinguish shell version vs target version",
  );
  assert.equal(h4.elements.get("btnHomeApplyUpdate").textContent, "更新外壳");

  // Once native shell actually updates to 1.6.5 -> needsShellUpgrade also clears immediately!
  h4.api.setCompletedCheck(true, { ok: true, has_update: false });
  h4.api.setNativeAppVersion("1.6.5");
  assert.equal(h4.api.getState(), null, "Once native shell reaches 1.6.5, shell-upgrade prompt must clear immediately");
  assert.equal(h4.elements.get("homeUpdateBanner").style.display, "none");
  assert.equal(h4.elements.get("gearUpdateDot").style.display, "none");
  assert.equal(h4.elements.get("btnCheckAppUpdates").textContent, "检查更新");

  console.log("updater_no_stale_prompt.test.js PASS (6/6 scenarios)");
} finally {
  server.close();
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
}
