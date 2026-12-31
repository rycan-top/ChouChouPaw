import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const { CLIENT_SCRIPT_PART: PROVIDERS_CLIENT_SCRIPT } = await import("../src/cooperation/web_client_providers.js");
const htmlBodySrc = fs.readFileSync(path.join(rootDir, "src/cooperation/web_html_body.js"), "utf8");
const settingsSrc = fs.readFileSync(path.join(rootDir, "src/cooperation/web_client_settings.js"), "utf8");
const cssSrc = fs.readFileSync(path.join(rootDir, "src/cooperation/hud/hud.css"), "utf8");

// 1. Valid JS syntax
new Function(PROVIDERS_CLIENT_SCRIPT);

// 2. Unified vendor modal: Domestic/International region tabs + GPT-style exclusive Login vs API Key tabs (no step bar, no product-line chooser)
const vendorModalStart = PROVIDERS_CLIENT_SCRIPT.indexOf("function provRenderVendorModalHtml(");
const vendorModalEnd = PROVIDERS_CLIENT_SCRIPT.indexOf("function provRenderDrawerHtml(", vendorModalStart);
const vendorModalSrc = PROVIDERS_CLIENT_SCRIPT.slice(vendorModalStart, vendorModalEnd);
assert.equal(vendorModalSrc.includes("prov-add-step-bar"), false, "Vendor modal must not render a step bar");
assert.equal(vendorModalSrc.includes("选择产品线"), false, "Vendor modal must not force product-line selection");
assert.ok(vendorModalSrc.includes("data-prov-vendor-region="), "Vendor modal must keep Domestic/International region switching for dual-region vendors");
assert.ok(vendorModalSrc.includes('data-prov-vendor-auth="account"') && vendorModalSrc.includes('data-prov-vendor-auth="api_key"'), "Vendor modal must use GPT-style exclusive Login vs API Key tabs");
assert.ok(vendorModalSrc.includes('else if (curAuthMode === "account" && hasAccountMode)') && vendorModalSrc.includes("} else if (hasKeyMode) {"), "Login and API Key sections must be mutually exclusive (not stacked together)");
assert.ok(vendorModalSrc.includes("data-prov-vendor-adopt-cand="), "Vendor modal must allow 1-click adopt of detected local login");
assert.ok(vendorModalSrc.includes('id="provVendorSaveKeyBtn"'), "Vendor modal must allow inline API Key save with auto-generated name");
assert.ok(vendorModalSrc.includes("provRenderBailianInlineLoginStatusHtml"), "Bailian API Key tab must show bl CLI login detection on the same screen");
assert.ok(vendorModalSrc.includes("provRenderUnofficialRowHtml"), "Vendor modal must render collapsed 1-row unofficial channel switch");

// 3. Edit modal: exclusive by account type (no rename/add-name pileup), keeps unofficial switch + usage alerts + contextual delete
const editModalStart = PROVIDERS_CLIENT_SCRIPT.indexOf("function provRenderEditModalHtml(");
const editModalEnd = PROVIDERS_CLIENT_SCRIPT.indexOf("function provRenderAlertModalHtml(", editModalStart);
const editModalSrc = PROVIDERS_CLIENT_SCRIPT.slice(editModalStart, editModalEnd);
assert.equal(editModalSrc.includes("prov-add-step-bar"), false, "Edit modal must not render a step bar");
assert.equal(editModalSrc.includes("provEditRenameAcctInput"), false, "Edit modal must not render redundant account rename input");
assert.equal(editModalSrc.includes("provEditNewAcctLabel"), false, "Edit modal must not render redundant new account name input");
assert.equal(editModalSrc.includes("provEditWakeupSec"), false, "Edit modal must not render 5h wakeup section (lives in card ⋯ menu)");
assert.equal(editModalSrc.includes("provEditOpsSec"), false, "Edit modal must not render redundant 3-row hide/clear/delete ops section");
assert.ok(editModalSrc.includes("if (!isKeyAccount)") && editModalSrc.includes('id="provEditLoginSec"') && editModalSrc.includes('id="provEditCredSec"'), "Edit modal must show either Login OR API Key exclusively by account type");
assert.ok(editModalSrc.includes("provRenderUnofficialRowHtml"), "Edit modal must keep unofficial channel switch");
assert.ok(editModalSrc.includes("provRenderAlertSectionHtml"), "Edit modal must keep usage alert settings");
assert.ok(editModalSrc.includes("删除 API Key") && editModalSrc.includes("删除账号"), "Edit modal must use contextual delete button (API Key vs Account)");

// 4. Google multi-account dialog: compact capsule pills under title + email, alias, tier, and alerts (no switch-after-save checkbox)
const googleDlgMatch = htmlBodySrc.match(/<dialog id="quotaAccountDialog"[\s\S]*?<\/dialog>/);
assert.ok(googleDlgMatch, "quotaAccountDialog must exist");
assert.ok(googleDlgMatch[0].includes('class="quota-mgr-pills"'), "Google account dialog must use compact capsule pill list under header");
assert.ok(googleDlgMatch[0].includes('id="qafEmail"') && googleDlgMatch[0].includes('id="qafLabel"') && googleDlgMatch[0].includes('id="qafTierSeg"'), "Google account dialog must keep email, alias, and tier inputs");
assert.ok(googleDlgMatch[0].includes('id="quotaAccountAlertSection"'), "Google account dialog must keep usage alerts section");
assert.equal(googleDlgMatch[0].includes('id="qafSwitch"'), false, "Google account dialog must not render switch-after-save checkbox");
assert.ok(cssSrc.includes(".quota-mgr-pills") && cssSrc.includes(".quota-mgr-pill"), "Capsule pill CSS rules must exist");
assert.ok(settingsSrc.includes("quota-mgr-pill"), "Settings script must render capsule account pills");

// 5. Regression: Vendor modal Done echoes configured/unofficial-enabled providers to quota panel
assert.ok(
  PROVIDERS_CLIENT_SCRIPT.includes("function provEnsureProviderVisibleOnQuota(") &&
  PROVIDERS_CLIENT_SCRIPT.includes('const vendorDoneBtn = ev.target?.closest?.("#provVendorModalDone")') &&
  PROVIDERS_CLIENT_SCRIPT.includes("provEnsureProviderVisibleOnQuota(targetPid"),
  "Vendor modal Done must ensure configured/matched/unofficial-enabled providers are enabled and echoed to quota panel"
);
assert.ok(
  PROVIDERS_CLIENT_SCRIPT.includes("const { changed: enabledChanged } = provEnsureProviderVisibleOnQuota(cleanPid);"),
  "Enabling unofficial channel must ensure the provider is enabled and visible on quota panel"
);

// 6. Regression: Antigravity / Gemini unify Edit Account entry & add/switch/delete capabilities
const builtinCardStart = PROVIDERS_CLIENT_SCRIPT.indexOf("function provRenderBuiltinCardHtml(");
const builtinCardEnd = PROVIDERS_CLIENT_SCRIPT.indexOf("const PROV_BRAND_ICON_FILES", builtinCardStart);
const builtinCardSrc = PROVIDERS_CLIENT_SCRIPT.slice(builtinCardStart, builtinCardEnd);
assert.ok(builtinCardSrc.includes(">编辑账号</button>") && !builtinCardSrc.includes(">管理账号</button>"), "Builtin cards (Antigravity/Gemini) must use unified '编辑账号' menu label");
assert.ok(googleDlgMatch[0].includes('id="quotaMgrTitle"') && googleDlgMatch[0].includes('id="btnQuotaMgrDelete"') && googleDlgMatch[0].includes('id="btnQuotaMgrSwitch"'), "Google account dialog must expose unified Edit Account title + switch + delete actions");
assert.ok(editModalSrc.includes('data-prov-edit-toggle-add="1"') && editModalSrc.includes('data-prov-edit-switch-local="1"'), "External edit modal must support adding API-Key accounts and switching local accounts");

// 7. Regression: Quota page click-reliability (root delegation, pointerdown safety clear, stable mount)
assert.ok(
  PROVIDERS_CLIENT_SCRIPT.includes("provPointerDownTimer = setTimeout(clearProvPointerDown, 1500)") &&
  PROVIDERS_CLIENT_SCRIPT.includes('document.addEventListener?.("dragstart", clearProvPointerDown, true)'),
  "provPointerDown must auto-clear on dragstart/timeout so renders never stall"
);
assert.ok(
  PROVIDERS_CLIENT_SCRIPT.includes("provVendorModalId || provAlertModalPid || provDetailDrawerPid"),
  "provIsUserEditing must guard vendor/alert/detail modals against background re-renders"
);
assert.ok(
  PROVIDERS_CLIENT_SCRIPT.includes('ev.target?.closest?.("#provRefreshAllBtn")') &&
  PROVIDERS_CLIENT_SCRIPT.includes('ev.target?.closest?.("[data-prov-style]")') &&
  PROVIDERS_CLIENT_SCRIPT.includes('ev.target?.closest?.("[data-prov-wake-pid]")') &&
  PROVIDERS_CLIENT_SCRIPT.includes('ev.target?.closest?.("#provEditModalDone")'),
  "Quota toolbar, card actions, and edit modal buttons must be delegated at document root"
);
assert.ok(
  settingsSrc.includes('root.querySelector("#quotaExtraSectionsMount")') &&
  settingsSrc.includes("window.__gcProvPointerDown"),
  "renderQuotaDashboard must keep #providersRoot mounted in place across background refreshes"
);

console.log("PASS: unified_account_panel.test.js (all GPT-style exclusive login/API, region tab, alerts, Done echo, unified Edit Account & click reliability checks)");
