import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const { CLIENT_SCRIPT_PART: PROVIDERS_CLIENT_SCRIPT } = await import("../src/cooperation/web_client_providers.js");
const cssSrc = fs.readFileSync(path.join(rootDir, "src/cooperation/hud/hud.css"), "utf8");

// 1. Valid JS syntax
new Function(PROVIDERS_CLIENT_SCRIPT);

// 2. Unified account panel entry points route to provOpenAccountPanel
assert.ok(PROVIDERS_CLIENT_SCRIPT.includes("function provOpenAccountPanel("), "provOpenAccountPanel must exist");
assert.ok(PROVIDERS_CLIENT_SCRIPT.includes("function provCloseAccountPanel("), "provCloseAccountPanel must exist");
assert.ok(PROVIDERS_CLIENT_SCRIPT.includes('provOpenAccountPanel(pid, { mode: "edit", source: "quota" })'), "Quota card edit must open unified account panel");
assert.ok(PROVIDERS_CLIENT_SCRIPT.includes('provOpenAccountPanel(pid, { mode: "edit", source: "vendor"'), "Vendor modal edit must open unified account panel");
assert.ok(PROVIDERS_CLIENT_SCRIPT.includes('provOpenAccountPanel(pid, {\n        mode: "add",'), "Vendor modal add must open unified account panel");
assert.ok(PROVIDERS_CLIENT_SCRIPT.includes('provOpenAccountPanel(found.id, { mode: "add", source: "step1" })'), "Step 1 pick must open unified account panel");
assert.equal(PROVIDERS_CLIENT_SCRIPT.includes("provOpenAddModalForLine("), false, "Undefined legacy provOpenAddModalForLine calls must be removed");

// 3. Clear Key deduplicated to a single button with confirmation dialog explaining consequences
assert.equal(PROVIDERS_CLIENT_SCRIPT.includes("provEditKeyClearTopBtn"), false, "Duplicate top Clear Key button must be removed");
const clearBtnMatches = PROVIDERS_CLIENT_SCRIPT.match(/id="provEditKeyClearBtn"/g) || [];
assert.equal(clearBtnMatches.length, 1, "Clear Key button must appear exactly once in unified account panel");
assert.ok(
  PROVIDERS_CLIENT_SCRIPT.includes("仅删除本机钥匙串中的密钥，清除后该账号将无法查询额度；账号档案保留"),
  "Clear Key confirmation must explain consequences clearly",
);

// 4. Three distinct account/visibility operations consolidated in provEditOpsSec with proper hierarchy
assert.ok(PROVIDERS_CLIENT_SCRIPT.includes('id="provEditOpsSec"'), "Consolidated operations section must exist");
assert.ok(PROVIDERS_CLIENT_SCRIPT.includes('class="btn xs ghost" id="provEditHideBtn"'), "Hide from panel must use neutral ghost button style (not red danger)");
assert.equal(PROVIDERS_CLIENT_SCRIPT.includes('class="btn xs danger" id="provEditHideBtn"'), false, "Hide from panel must not be red danger");
assert.ok(PROVIDERS_CLIENT_SCRIPT.includes("删除当前账号"), "Delete account must live in consolidated operations section");
assert.ok(cssSrc.includes(".prov-edit-ops-sec") && cssSrc.includes(".prov-edit-op-row"), "Consolidated operations CSS rules must exist");

// 5. Both credential forms (subscription auto-scan + API key) live inside unified provRenderEditModalHtml
const editModalStart = PROVIDERS_CLIENT_SCRIPT.indexOf("function provRenderEditModalHtml(");
const editModalEnd = PROVIDERS_CLIENT_SCRIPT.indexOf("const PROV_MODAL_EXCLUDED_IDS", editModalStart);
const editModalSrc = PROVIDERS_CLIENT_SCRIPT.slice(editModalStart, editModalEnd);
assert.ok(editModalSrc.includes("自动扫描登录账号"), "Unified panel must support subscription auto-scan step");
assert.ok(editModalSrc.includes("provAddModalRefreshScan"), "Unified panel must render refresh scan button");
assert.ok(editModalSrc.includes("data-prov-edit-auth"), "Unified panel must allow switching credential modes for dual-mode lines");
assert.ok(editModalSrc.includes("已保存（不回显明文）"), "Unified panel must preserve non-echoing saved Key indicator");
assert.ok(editModalSrc.includes("凭据仅保存在本机 macOS 钥匙串"), "Unified panel must preserve local keychain privacy note");
assert.ok(editModalSrc.includes("provEditWakeupSec"), "Unified panel must include 5h wakeup section");
assert.ok(editModalSrc.includes("provEditModalBack"), "Unified panel must support returning to vendor product-line modal");

console.log("PASS: unified_account_panel.test.js (all unified panel & clear-key dedup checks)");
