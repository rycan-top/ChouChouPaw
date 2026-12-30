import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import {
  checkForUpdates,
  checkForHotUpdate,
  getCachedUpdateStatus,
  getHotUpdateRuntimeInfo,
} from "../src/cooperation/updater.js";
import { renderCooperationHtml } from "../src/cooperation/web_html.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const hudCss = fs.readFileSync(path.join(rootDir, "src/cooperation/hud/hud.css"), "utf8");
const providersClientSrc = fs.readFileSync(path.join(rootDir, "src/cooperation/web_client_providers.js"), "utf8");
const settingsClientSrc = fs.readFileSync(path.join(rootDir, "src/cooperation/web_client_settings.js"), "utf8");
const fullHtml = renderCooperationHtml("test-token");

// ===== 1. Grouped two-section hierarchy & surface separation CSS =====
assert.ok(hudCss.includes("--quota-group-bg:") && hudCss.includes("--quota-card-bg:"), "Quota grouped container and elevated card tokens must exist");
assert.match(hudCss, /\.quota-dashboard\s*\{[^}]*gap:\s*(?:2[4-9]|3[0-2])px/, "Two quota sections must have 24-32px vertical spacing");
assert.match(hudCss, /\.quota-section-fold\s*\{[^}]*background:\s*var\(--quota-group-bg/, "Section fold must be a grouped container surface");
assert.match(hudCss, /\.quota-section-fold-title\s*\{[^}]*font-size:\s*1[6-8]px/, "Section title must be visibly larger than card titles");
assert.match(hudCss, /\.prov-card\.is-ring-mode\s*\{[^}]*height:\s*auto;/, "Ring-mode cards must not be locked to fixed 86px height");
assert.ok(!/\.prov-card\.is-ring-mode\s*\{[^}]*(?<!min-)height:\s*86px;/.test(hudCss), "Fixed height: 86px on .prov-card.is-ring-mode must be removed");
// Verify the rendered inline <script> compiles with zero JS syntax errors
const inlineScripts = [...fullHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
assert.ok(inlineScripts.length > 0, "Rendered HTML must include inline client scripts");
for (const scriptBody of inlineScripts) {
  assert.doesNotThrow(() => new Function(scriptBody), "Inline client script must have valid JS syntax");
}
assert.ok(hudCss.includes("@container (max-width: 495px)") && hudCss.includes("@container (max-width: 430px)"), "Container queries must stack ring-mode cards on narrow widths");
assert.match(hudCss, /\.prov-card-name\s*\{[^}]*flex-shrink:\s*0;/, "Card titles must not shrink away or truncate to 1 letter");
assert.match(hudCss, /\.prov-ring-sub\s*\{[^}]*-webkit-line-clamp:\s*2;/, "Ring card subtitle must allow 2 lines instead of 1-line hard clip");
assert.match(hudCss, /@media\s*\(max-width:\s*860px\)\s*\{\s*\.prov-masonry-2col\s*\{\s*grid-template-columns:\s*1fr;/, "Masonry 2-col grid must collapse to 1-col at 860px");
assert.match(hudCss, /@media\s*\(max-width:\s*780px\)\s*\{[^}]*\.quota-ent-grid\s*\{\s*grid-template-columns:\s*1fr;/, "Google ecosystem grid must collapse to 1-col at 780px");

// ===== 2. No action buttons on quota card faces & zero single-item refresh / card collapse buttons =====
assert.ok(!providersClientSrc.includes("museQuickSyncBtnHtml"), "Muse card face must not render inline 同步 button");
assert.ok(!providersClientSrc.includes("wakeBtnHtml"), "Builtin card face must not render inline 一键唤醒 button");
assert.ok(!providersClientSrc.includes("extWakeBtnHtml"), "External provider card face must not render inline 一键唤醒 button");
assert.ok(!settingsClientSrc.includes("data-ai-studio-refresh=\"1\""), "AI Studio card face must not render inline 探测 button");
assert.ok(!providersClientSrc.includes("data-prov-collapse="), "Card headers must NOT render ^ collapse buttons");
assert.ok(!providersClientSrc.includes("[data-prov-collapse]"), "Dead card collapse-button listener must be removed");
assert.ok(!providersClientSrc.includes("data-prov-refresh="), "All per-provider single-item refresh buttons (table/menu/retry) must be removed");
assert.ok(!providersClientSrc.includes("data-prov-refresh-all="), "Per-card/table-row refresh-all buttons (which caused Antigravity->Gemini crosstalk) must be removed");
assert.ok(!providersClientSrc.includes("prov-tbl-act"), "Table view must not render a trailing single-item refresh action column");
assert.ok(!settingsClientSrc.includes("btnRefreshDeepseekBal"), "Legacy per-provider DeepSeek refresh button must be removed");
assert.ok(providersClientSrc.includes('id="provRefreshAllBtn"'), "Page-level global refresh button must remain the single manual refresh entry");
assert.ok(providersClientSrc.includes('id="provEditWakeupNowBtn"'), "5h wakeup action must remain accessible inside external provider edit modal");
assert.ok(providersClientSrc.includes('id="provEditMuseSyncBtn"'), "Muse sync action must remain accessible inside Muse edit modal");
assert.ok(settingsClientSrc.includes('id="btnBuiltinMgrWakeNow"'), "Builtin 5h wakeup action must remain accessible inside builtin account manager modal");

// Builtin & external account strip must clean unknown tier labels so "未识别方案" never shows
assert.ok(
  providersClientSrc.includes('provCleanPlanLabel(activeBuiltinAcct.tier || "")'),
  "Builtin account strip must filter unknown tier labels via provCleanPlanLabel"
);
assert.ok(
  providersClientSrc.includes('const pln = provCleanPlanLabel(a.plan || "");'),
  "External account strip must filter unknown plan labels via provCleanPlanLabel"
);

// Voice recording bar replaces entire footer toolbar row (left trash+timer, full-width dense waveform, right stop only, no up-arrow)
assert.ok(
  hudCss.includes(".unified-composer-footer.is-voice-recording > .unified-composer-footer-left") &&
  hudCss.includes(".unified-composer-footer.is-voice-recording > .unified-composer-footer-right"),
  "Voice recording mode must hide left/right footer toolbars so voice bar occupies the entire toolbar row"
);
assert.ok(fullHtml.includes('data-voice-discard="1"') && fullHtml.includes('data-voice-stop="1"'), "Voice bar must have left discard and right stop controls");
assert.ok(!fullHtml.includes("data-voice-send"), "Voice bar must NOT have an up-arrow send control");

// ===== 3. Clean card titles & subscription-only plan pills (evaluate helpers directly) =====
{
  const helperStart = providersClientSrc.indexOf("const PROV_CHANNEL_JARGON_RE");
  const helperEnd = providersClientSrc.indexOf("function provBuildBuiltinCards()");
  assert.ok(helperStart > 0 && helperEnd > helperStart, "Card title/plan helpers must exist");
  const sandbox = { window: {} };
  vm.runInNewContext(providersClientSrc.slice(helperStart, helperEnd), sandbox);
  const { __gcProvCleanCardTitle: cleanTitle, __gcProvCleanPlanLabel: cleanPlan, __gcProvMergeRegionAndPlanPill: mergePill } = sandbox.window;

  assert.equal(cleanTitle("Antigravity 额度", "builtin_antigravity"), "Antigravity");
  assert.equal(cleanTitle("Gemini App", "builtin_gemini_app"), "Gemini App");
  assert.equal(cleanTitle("Muse（个人版）", "muse"), "Muse");
  assert.equal(cleanTitle("WorkBuddy（国际版）", "workbuddy-intl"), "WorkBuddy");
  assert.equal(cleanTitle("阿里云百炼 Coding Plan", "bailian-plan"), "阿里云百炼");
  assert.equal(cleanTitle("某模型 额度", "custom"), "某模型");

  // Channel jargon & unknown plans must be stripped completely
  for (const bad of ["官方直连", "官方双周期", "账号快照", "历史快照", "非官方通道", "未识别方案", "unknown", "auto", ""]) {
    assert.equal(cleanPlan(bad), "", `Channel/unknown label "${bad}" must be hidden`);
  }
  assert.equal(cleanPlan("Google AI Pro"), "Google AI Pro");
  assert.equal(cleanPlan("免费版"), "免费版");
  assert.equal(cleanPlan("体验版"), "体验版");
  assert.equal(cleanPlan("Coding Plan"), "Coding Plan");
  assert.equal(cleanPlan("按量"), "按量计费");
  assert.equal(cleanPlan("", { isPureBalance: true }), "按量计费");

  // Region + plan merged into a single pill; unknown plan hides pill completely
  assert.equal(mergePill("国内版", "Coding Plan"), "国内版 · Coding Plan");
  assert.equal(mergePill("国内版", "体验版"), "国内版 · 体验版");
  assert.equal(mergePill("", "Google AI Pro"), "Google AI Pro");
  assert.equal(mergePill("国内版", ""), "");
  assert.equal(mergePill("", ""), "");
}

// ===== 4. Hot update state machine: two-channel version comparison & zero residual dot =====
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-upd-sm-"));
const hotMetaPath = path.join(tmpDir, ".hot-meta.json");
const savedEnv = {
  GEMINI_COOPERATION_HOT_ACTIVE: process.env.GEMINI_COOPERATION_HOT_ACTIVE,
  GEMINI_COOPERATION_SHELL_VERSION: process.env.GEMINI_COOPERATION_SHELL_VERSION,
  GEMINI_COOPERATION_HOT_BUILD: process.env.GEMINI_COOPERATION_HOT_BUILD,
  GEMINI_COOPERATION_BUNDLED_BUILD: process.env.GEMINI_COOPERATION_BUNDLED_BUILD,
  GEMINI_COOPERATION_HOT_META_PATH: process.env.GEMINI_COOPERATION_HOT_META_PATH,
};
const origFetch = globalThis.fetch;

function mockUpdateEndpoints({ releaseTag, hotVersion, hotBuild, hotSha = "e".repeat(64), minShell = "1.5.1" }) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("releases/latest")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          tag_name: `v${releaseTag}`,
          html_url: `https://github.com/test/repo/releases/tag/v${releaseTag}`,
          body: "### 功能优化\n- 示例说明",
          published_at: "2026-12-29T00:00:00Z",
          assets: [
            {
              name: `Gemini-Cooperation-${releaseTag}-universal-lite.dmg`,
              browser_download_url: `https://github.com/test/repo/releases/download/v${releaseTag}/Gemini-Cooperation-${releaseTag}-universal-lite.dmg`,
              size: 11_400_000,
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
          min_shell_version: minShell,
          bundle_url: "https://example.invalid/hot.tar.gz",
          sha256: hotSha,
          size_bytes: 320_000,
          notes: "### 问题修复\n- 修复额度页分层与提示点残留",
        }),
      };
    }
    return { ok: false, status: 404, text: async () => "" };
  };
}

try {
  // Scenario A: Hot update applied -> restarted -> same target version/build MUST NOT prompt again
  const appliedBuild = "20261229160000-bc03d68";
  const appliedSha = "a".repeat(64);
  fs.writeFileSync(hotMetaPath, JSON.stringify({ version: "1.6.4", build: appliedBuild, sha256: appliedSha }));
  process.env.GEMINI_COOPERATION_HOT_ACTIVE = "1";
  process.env.GEMINI_COOPERATION_SHELL_VERSION = "1.6.4";
  process.env.GEMINI_COOPERATION_HOT_BUILD = appliedBuild;
  process.env.GEMINI_COOPERATION_BUNDLED_BUILD = "20261228100000-0000000";
  process.env.GEMINI_COOPERATION_HOT_META_PATH = hotMetaPath;

  mockUpdateEndpoints({ releaseTag: "1.6.4", hotVersion: "1.6.4", hotBuild: appliedBuild, hotSha: appliedSha });
  const appA = await checkForUpdates({ repo: "test/repo" });
  const hotA = await checkForHotUpdate({ repo: "test/repo", hotMetaPath });
  const cachedA = getCachedUpdateStatus({ hotMetaPath });

  assert.equal(appA.has_update, false);
  assert.equal(hotA.has_hot_update, false);
  assert.equal(cachedA.has_update, false);
  assert.equal(cachedA.kind, "none");

  // Scenario B1: Hot bundle is ALREADY v1.6.4, native shell is v1.6.3, min_shell_version = 1.5.1 (compatible!)
  // Effective version (1.6.4) == target release (1.6.4) -> NO misleading top banner or gear blue dot!
  process.env.GEMINI_COOPERATION_SHELL_VERSION = "1.6.3";
  const rtB1 = getHotUpdateRuntimeInfo({ hotMetaPath });
  assert.equal(rtB1.shell_version, "1.6.3");
  assert.equal(rtB1.effective_version, "1.6.4");

  const appB1 = await checkForUpdates({ repo: "test/repo" });
  const hotB1 = await checkForHotUpdate({ repo: "test/repo", hotMetaPath });
  const cachedB1 = getCachedUpdateStatus({ hotMetaPath });

  assert.equal(appB1.shell_behind, true, "Should still know native shell is behind");
  assert.equal(appB1.hot_already_at_latest, true, "Should recognize hot bundle already delivers v1.6.4");
  assert.equal(appB1.has_update, false, "Must NOT raise misleading update banner/dot when effective version == target");
  assert.equal(appB1.status, "up_to_date_via_hot");
  assert.equal(hotB1.has_hot_update, false);
  assert.equal(cachedB1.has_update, false);
  assert.equal(cachedB1.hot_already_at_latest, true);
  assert.equal(cachedB1.kind, "none");

  // Scenario B2: Hot bundle is v1.6.4 on native shell v1.6.3, BUT min_shell_version is raised to 1.6.4 -> MUST prompt native shell upgrade!
  mockUpdateEndpoints({ releaseTag: "1.6.4", hotVersion: "1.6.4", hotBuild: appliedBuild, hotSha: appliedSha, minShell: "1.6.4" });
  const hotB2 = await checkForHotUpdate({ repo: "test/repo", hotMetaPath });
  const cachedB2 = getCachedUpdateStatus({ hotMetaPath });
  assert.equal(hotB2.needs_shell_upgrade, true);
  assert.equal(cachedB2.has_update, true);
  assert.equal(cachedB2.has_shell_update, true);
  assert.equal(cachedB2.needs_shell_upgrade, true);
  assert.equal(cachedB2.kind, "shell");

  // Scenario C: Truly newer release v1.6.5 arrives (> effective_version v1.6.4) -> MUST prompt!
  mockUpdateEndpoints({ releaseTag: "1.6.5", hotVersion: "1.6.4", hotBuild: appliedBuild, hotSha: appliedSha, minShell: "1.5.1" });
  const appC = await checkForUpdates({ repo: "test/repo" });
  const cachedC = getCachedUpdateStatus({ hotMetaPath });
  assert.equal(appC.has_update, true);
  assert.equal(appC.latest_version, "1.6.5");
  assert.equal(cachedC.has_update, true);
  assert.equal(cachedC.kind, "shell");

  // Scenario D: Client single-surface state machine guarantees banner & dots hide when capsule is visible
  assert.ok(fullHtml.includes("function isUpdateFlowActive()"), "Client must enforce explicit updateUiPhase state machine");
  assert.ok(fullHtml.includes("for (const dotId of [\"gearUpdateDot\", \"settingsAboutUpdateDot\", \"settingsUpdateDot\"])"), "Showing progress capsule must hide all update dots immediately");
  assert.ok(fullHtml.includes("badge: \"热更新已是最新\""), "Manual check when hot-already-at-latest must distinguish hot vs native shell honestly");

  // Scenario E: Google Ecosystem Credits & Perks — subgroup split, allowance tag, action labels & non-wrapping AI Studio header
  assert.ok(settingsClientSrc.includes('data-ent-group="ai_pro"') && settingsClientSrc.includes('data-ent-group="ecosystem_dev"'), "Google ecosystem section must split AI Pro vs Ecosystem/Dev subgroups");
  assert.ok(settingsClientSrc.includes("AI Pro 包含") && settingsClientSrc.includes("生态 / 开发者权益"), "Subgroup titles must clearly separate AI Pro Included vs Ecosystem/Developer Perks");
  assert.ok(settingsClientSrc.includes("ent-acct-chip") && settingsClientSrc.includes("跨账号权益："), "Cross-account cards must render account tail chip with tooltip");
  assert.ok(settingsClientSrc.includes('<span class="ent-hero-tag">套餐额度</span>'), "Reference allowance hero must display 套餐额度 pill next to big figure");
  assert.ok(settingsClientSrc.includes('isStorage ? "查看已用" : "查看剩余"'), "Action labels must distinguish 查看已用 (storage) vs 查看剩余 (credits/CU)");
  assert.ok(settingsClientSrc.includes("官网全部福利 ↗") && !settingsClientSrc.includes(">更多… ↗<"), "External benefits link must explicitly say 官网全部福利 ↗ instead of ambiguous 更多…");
  assert.ok(settingsClientSrc.includes("项额度与权益") && !settingsClientSrc.includes("项可查余额"), "Summary metadata must say 额度与权益 instead of misleading 可查余额");
  assert.match(hudCss, /\.ent-card-head\s*\{[^}]*flex-wrap:\s*nowrap;/, "ent-card-head must not wrap title & buttons onto 2 lines");
  assert.match(hudCss, /\.ent-card-title\s*\{[^}]*flex:\s*1 1 auto;[^}]*min-width:\s*0;[^}]*text-overflow:\s*ellipsis;/, "ent-card-title must truncate gracefully with ellipsis");
  assert.ok(!/\.ent-card-title\s*\{[^}]*flex-shrink:\s*0;/.test(hudCss), "ent-card-title must not lock flex-shrink: 0");
  assert.match(hudCss, /\.ent-badge-group\s*\{[^}]*flex-wrap:\s*nowrap;[^}]*flex-shrink:\s*0;/, "AI Studio dual buttons group must stay single-line and non-shrinking");
  assert.match(hudCss, /a\.ent-badge-link\s*\{[^}]*white-space:\s*nowrap;[^}]*flex-shrink:\s*0;/, "ent-badge-link pills must never wrap text");

  console.log("quota_ui_hig_and_updater.test.js PASS (all checks)");
} finally {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  globalThis.fetch = origFetch;
  try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
}
