import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkForUpdates,
  checkForHotUpdate,
  getCachedUpdateStatus,
  parseShellVersion3,
  compareShellVersion3,
  computeNextHotVersion,
} from "../src/cooperation/updater.js";
import { renderCooperationHtml } from "../src/cooperation/web_html.js";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-upd-ver-"));
const hotMetaPath = path.join(tmpDir, ".hot-meta.json");

const savedEnv = {
  CHOUCHOUPAW_HOT_ACTIVE: process.env.CHOUCHOUPAW_HOT_ACTIVE,
  CHOUCHOUPAW_SHELL_VERSION: process.env.CHOUCHOUPAW_SHELL_VERSION,
  CHOUCHOUPAW_HOT_BUILD: process.env.CHOUCHOUPAW_HOT_BUILD,
  CHOUCHOUPAW_BUNDLED_BUILD: process.env.CHOUCHOUPAW_BUNDLED_BUILD,
  CHOUCHOUPAW_HOT_META_PATH: process.env.CHOUCHOUPAW_HOT_META_PATH,
};
const origFetch = globalThis.fetch;

function restoreEnv() {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  globalThis.fetch = origFetch;
}

function mockNetwork({ releaseTag = "1.5.18", hotVersion = "1.5.19", hotBuild = "20261226000002-def67890", hotNotes = "### 问题修复\n- 修复弹窗编辑 API Key 输入框过窄" } = {}) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("releases/latest")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          tag_name: `v${releaseTag}`,
          html_url: `https://github.com/test/repo/releases/tag/v${releaseTag}`,
          body: "### 新增功能\n- 示例更新说明",
          published_at: "2026-12-26T00:00:00Z",
          assets: [
            {
              name: `ChouChouPaw-${releaseTag}-arm64.dmg`,
              browser_download_url: `https://github.com/test/repo/releases/download/v${releaseTag}/ChouChouPaw-${releaseTag}-arm64.dmg`,
              size: 12345678,
            },
          ],
        }),
      };
    }
    if (u.includes("hot-manifest.json")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          version: hotVersion,
          build: hotBuild,
          min_shell_version: "1.5.1",
          bundle_url: "https://example.invalid/hot.tar.gz",
          sha256: "c".repeat(64),
          size_bytes: 204800,
          notes: hotNotes,
        }),
      };
    }
    return { ok: false, status: 404, text: async () => "" };
  };
}

try {
  // Case 0: 3-segment shell vs 4-segment hot version helpers
  assert.equal(parseShellVersion3("v1.7.2.3"), "1.7.2");
  assert.equal(parseShellVersion3("1.7.2"), "1.7.2");
  assert.equal(compareShellVersion3("1.7.2.9", "1.7.2"), 0);
  assert.equal(compareShellVersion3("1.7.2.1", "1.7.1.9"), 1);
  assert.equal(computeNextHotVersion("1.7.2", ""), "1.7.2.1");
  assert.equal(computeNextHotVersion("1.7.2", "1.7.2.1"), "1.7.2.2");
  assert.equal(computeNextHotVersion("1.7.2", "1.7.2.9"), "1.7.2.10");
  assert.equal(computeNextHotVersion("1.7.3", "1.7.2.5"), "1.7.3.1");

  // Case 1: Hot bundle v1.5.18.1 active on shell v1.5.18, remote release still v1.5.18, remote hot is v1.5.18.2
  fs.writeFileSync(
    hotMetaPath,
    JSON.stringify({ version: "1.5.18.1", build: "20261226000001-abc12345", sha256: "a".repeat(64) }),
  );
  process.env.CHOUCHOUPAW_HOT_ACTIVE = "1";
  process.env.CHOUCHOUPAW_SHELL_VERSION = "1.5.18";
  process.env.CHOUCHOUPAW_HOT_BUILD = "20261226000001-abc12345";
  process.env.CHOUCHOUPAW_BUNDLED_BUILD = "20261225000000-00000000";
  process.env.CHOUCHOUPAW_HOT_META_PATH = hotMetaPath;
  mockNetwork({ releaseTag: "1.5.18", hotVersion: "1.5.18.2", hotBuild: "20261226000002-def67890" });

  const r1 = await checkForUpdates({ repo: "test/repo" });
  assert.equal(r1.ok, true);
  assert.equal(r1.has_update, false);
  assert.equal(r1.shell_version, "1.5.18");
  assert.equal(r1.effective_version, "1.5.18.1");
  assert.equal(r1.message, "当前已是最新版本（v1.5.18）");

  const h1 = await checkForHotUpdate({ repo: "test/repo", hotMetaPath });
  assert.equal(h1.ok, true);
  assert.equal(h1.has_hot_update, true);
  assert.equal(h1.needs_shell_upgrade, false);
  assert.ok(h1.message.includes("发现可用热更新"));

  const html1 = renderCooperationHtml("tok");
  assert.ok(
    html1.includes('id="appVersionBadge" class="tag-quiet" title="当前版本 v1.5.18.1（壳 v1.5.18）">当前 v1.5.18.1</span>'),
    "SSR #appVersionBadge must show effective 4-segment hot version v1.5.18.1 with shell tooltip",
  );

  // Case 2: Hot bundle already up to date -> message says "已是最新热更新"
  mockNetwork({ releaseTag: "1.5.18", hotVersion: "1.5.18.1", hotBuild: "20261226000001-abc12345" });
  const h2 = await checkForHotUpdate({ repo: "test/repo", hotMetaPath });
  assert.equal(h2.has_hot_update, false);
  assert.equal(h2.message, "已是最新热更新");

  // Case 3: Remote release is newer 3-segment shell (1.5.20) + newer hot (1.5.20.1) -> shell update triggers once
  mockNetwork({ releaseTag: "1.5.20", hotVersion: "1.5.20.1", hotBuild: "20261226000005-eee11111" });
  const r2 = await checkForUpdates({ repo: "test/repo" });
  const h3 = await checkForHotUpdate({ repo: "test/repo", hotMetaPath });
  assert.equal(h3.needs_shell_upgrade, true, "Cross-shell hot manifest (1.5.20.1 on shell 1.5.18) must require shell upgrade");
  assert.equal(h3.has_hot_update, false);
  assert.equal(r2.ok, true);
  assert.equal(r2.has_update, true);
  assert.equal(r2.shell_behind, true);
  assert.equal(r2.latest_version, "1.5.20");
  assert.equal(r2.shell_version, "1.5.18");
  assert.ok(r2.message.includes("发现新版本 v1.5.20（当前壳 v1.5.18）"));

  // Case 4: Client dot visibility, merged shell+hot single prompt & single reminder for standalone hot/shell
  assert.ok(html1.includes('const HOT_NOTES_SEEN_KEY = "gc_hot_notes_seen_sig_v1";'));
  assert.ok(html1.includes('const APPLIED_HOT_SIG_KEY = "gc_applied_hot_sig_v1";'));
  assert.ok(html1.includes('const SYNC_HOT_AFTER_SHELL_KEY = "gc_sync_hot_after_shell_v1";'));
  assert.ok(html1.includes('const dotDisplay = (!suppressDots && (hasShell || hasHot)) ? "inline-block" : "none";'));
  assert.ok(html1.includes('if (gearDot) gearDot.style.display = dotDisplay;'));
  assert.ok(html1.includes('if (settingsDot) settingsDot.style.display = dotDisplay;'));
  assert.ok(html1.includes("function mergeShellAndHotNotes("), "Simultaneous shell + hot updates must merge notes into one single prompt");
  assert.ok(html1.includes("function markSyncHotAfterShell("), "Paired shell + hot update must record post-shell silent hot sync marker");
  assert.ok(html1.includes("if (!hotRes.has_hot_update || hotRes.needs_shell_upgrade) return false;"), "Applied hot bundle must never keep a residual indicator dot");
  assert.ok(html1.includes('banner.style.display = "none";'), "Settings update row must not render inline update details below it");
  assert.ok(html1.includes('if (target === "about" && availableUpdateState?.kind === "hot")'), "Clicking About & Updates tab once must clear hot-update dot");
  assert.ok(html1.includes("if (hasAnyUpdate && !dismissed && !capsuleActive)"), "Home banner must appear once for either shell or standalone hot update");
  assert.ok(html1.includes("markHotBuildApplied(getHotSig(info))"), "Applying hot update must persist applied sig and clear residual dots");
  assert.ok(html1.includes('title: "发现可用热更新"'), "Hot update dialog title must not include a version number");

  // Case 5: No redundant top-bar update pill in main header; fast hot-update SSE/focus sync, cached status, and menubar popover update button + blue dot
  assert.equal(html1.includes('id="btnHeaderCheckUpdate"'), false, "Main top header must NOT include redundant #btnHeaderCheckUpdate button");
  assert.equal(html1.includes('id="headerUpdateDot"'), false, "Main top header must NOT include #headerUpdateDot");
  assert.ok(html1.includes('es.addEventListener("update_available"'), "Client SSE must listen for server update_available pushes");
  assert.ok(html1.includes("async function checkHotUpdateFast("), "Client must expose fast hot-update checker");
  assert.ok(
    html1.includes('window.addEventListener("focus", onPageWakeCheckUpdates)') ||
      (html1.includes("window.__gcOnPageWakeCheckUpdates?.()") && html1.includes('window.addEventListener("focus"')),
    "Window focus must trigger fast hot-update check",
  );

  // Verify getCachedUpdateStatus reflects latest check & suppresses redundant hot flag when shell update is available
  const cachedAfterShell = getCachedUpdateStatus({ hotMetaPath });
  assert.equal(cachedAfterShell.has_update, true);
  assert.equal(cachedAfterShell.has_shell_update, true);
  assert.equal(cachedAfterShell.has_hot_update, false, "Simultaneous shell + hot must surface as a single shell update");
  assert.equal(cachedAfterShell.kind, "shell");
  assert.equal(cachedAfterShell.latest_version, "1.5.20");

  mockNetwork({ releaseTag: "1.5.18", hotVersion: "1.5.18.3", hotBuild: "20261226000009-fff99999" });
  await checkForUpdates({ repo: "test/repo" });
  await checkForHotUpdate({ repo: "test/repo", hotMetaPath });
  const cachedHotPending = getCachedUpdateStatus({ hotMetaPath });
  assert.equal(cachedHotPending.has_update, true);
  assert.equal(cachedHotPending.has_hot_update, true);
  assert.equal(cachedHotPending.kind, "hot");
  // Simulate hot update applied on disk -> cached status immediately clears stale hot flag
  fs.writeFileSync(
    hotMetaPath,
    JSON.stringify({ version: "1.5.18.3", build: "20261226000009-fff99999", sha256: "c".repeat(64) }),
  );
  const cachedHotApplied = getCachedUpdateStatus({ hotMetaPath });
  assert.equal(cachedHotApplied.has_hot_update, false);
  assert.equal(cachedHotApplied.has_update, false);

  const popoverSwift = fs.readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../apps/chouchoupaw-menubar/status_popover.swift"),
    "utf8",
  );
  assert.ok(popoverSwift.includes('symbol: "arrow.down.circle"'), "Menubar popover header must include update icon button");
  assert.ok(popoverSwift.includes("updateBadgeDot"), "Menubar popover update icon button must include blue updateBadgeDot indicator");
  assert.ok(popoverSwift.includes("/api/cooperation/updates/status"), "Menubar popover must read cached update status");
  assert.ok(popoverSwift.includes("onCheckUpdates"), "Menubar popover must expose onCheckUpdates callback");

  // Case 6: Pure hot updates auto-apply silently by default (with fallback to manual prompt on failure),
  // same-commit older-timestamp hot builds are suppressed when already bundled,
  // and Swift shell accepts newer 4-segment hot versions even if local .app bundledBuild has a newer timestamp.
  assert.ok(
    html1.includes("if (autoApplyHot && allowAutoHot && canNativeHot)"),
    "Pure hot updates must silently auto-apply by default without requiring shouldSilentSyncAfterShell",
  );
  assert.equal(
    html1.includes("shouldSilentSyncAfterShell && autoApplyHot"),
    false,
    "Pure hot updates must not be gated by shouldSilentSyncAfterShell",
  );

  // Same-commit hot build with earlier timestamp than locally reinstalled bundledBuild -> no redundant update
  fs.rmSync(hotMetaPath, { force: true });
  process.env.CHOUCHOUPAW_SHELL_VERSION = "1.7.3";
  process.env.CHOUCHOUPAW_BUNDLED_BUILD = "20261231162226-6167e274";
  process.env.CHOUCHOUPAW_HOT_ACTIVE = "0";
  process.env.CHOUCHOUPAW_HOT_BUILD = "";
  mockNetwork({ releaseTag: "1.7.3", hotVersion: "1.7.3.1", hotBuild: "20261231154803-6167e274" });
  const sameCommitHot = await checkForHotUpdate({ repo: "test/repo", hotMetaPath });
  assert.equal(sameCommitHot.has_hot_update, false, "Same-commit hot bundle older than bundled_build must not prompt");

  // Different-commit 4-segment hot build with earlier timestamp than locally reinstalled bundledBuild -> still detected
  mockNetwork({ releaseTag: "1.7.3", hotVersion: "1.7.3.1", hotBuild: "20261231154803-9999aaaa" });
  const diffCommitHot = await checkForHotUpdate({ repo: "test/repo", hotMetaPath });
  assert.equal(diffCommitHot.has_hot_update, true, "Different-commit newer 4-segment hot version must still be detected");

  const updaterSwift = fs.readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../apps/chouchoupaw-menubar/updater_shell.swift"),
    "utf8",
  );
  assert.ok(updaterSwift.includes("func shellVersion3("), "Swift shell must compare 3-segment shell version for hot-server eligibility");
  assert.ok(
    updaterSwift.includes("let hotIsStale = !hotMatchesShell || (!hotVersionNewer && !buildIsFresh)"),
    "Swift shell must allow newer 4-segment hot version on matching shell even when local bundledBuild timestamp is newer",
  );

  console.log("updater_version_display.test.js PASS (6/6 checks)");
} finally {
  restoreEnv();
  try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
}
