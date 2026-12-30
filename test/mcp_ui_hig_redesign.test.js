import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { getMcpToolCatalog } from "../src/server.js";
import { renderCooperationHtml } from "../src/cooperation/web_html.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const hudCss = fs.readFileSync(path.join(rootDir, "src/cooperation/hud/hud.css"), "utf8");
const opsSrc = fs.readFileSync(path.join(rootDir, "src/cooperation/hud/ops.js"), "utf8");
const providersSrc = fs.readFileSync(path.join(rootDir, "src/cooperation/web_client_providers.js"), "utf8");
const html = renderCooperationHtml("test-token");

// 1. JS syntax checks for ops.js & inline scripts
assert.doesNotThrow(() => new Function(opsSrc), "ops.js must parse cleanly with zero syntax errors");
const inlineScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
assert.ok(inlineScripts.length > 0);
for (const body of inlineScripts) {
  assert.doesNotThrow(() => new Function(body), "Inline scripts in web_html must parse cleanly");
}

// 2. Server tool catalog exposes structured parameter schemas for Inspector detail view
{
  const catalog = getMcpToolCatalog("all");
  assert.equal(catalog.total, 76);
  assert.equal(catalog.read_only_count + catalog.write_count, catalog.total);
  const allTools = catalog.categories.flatMap((c) => c.tools);
  const readFile = allTools.find((t) => t.name === "read_file");
  assert.ok(readFile, "read_file must exist in catalog");
  assert.ok(Array.isArray(readFile.params) && readFile.params.length >= 2, "read_file must expose params array");
  const pathParam = readFile.params.find((p) => p.name === "path");
  assert.ok(pathParam && pathParam.required === true && pathParam.type === "string", "read_file.path param metadata must be accurate");
  const startLineParam = readFile.params.find((p) => p.name === "start_line");
  assert.ok(startLineParam && startLineParam.required === false, "read_file.start_line must be optional");
}

// 3. MCP Page HIG structure: hero summary card, 3 grouped section containers, explicit MCP naming field
assert.ok(html.includes('id="mcpHeroSummary"') && html.includes('id="mcpHeroSubtitle"'), "Top status must use unified hero summary card");
assert.equal((html.match(/class="mcp-section-box"/g) || []).length, 3, "MCP page must have exactly 3 major grouped section containers");
assert.ok(html.includes("本机 MCP 名称"), "MCP naming row must use clear label 本机 MCP 名称");
assert.ok(html.includes("多台电脑都装了 cooperation 时"), "MCP naming row must explain purpose in plain language");
assert.ok(html.includes('id="mcpServerNameSavedFeedback"') && html.includes('id="btnCancelMcpServerName"'), "MCP naming must have inline saved feedback and cancel button");
assert.ok(html.includes('class="mcp-inline-edit-btn mcp-name-field-btn"'), "MCP naming button must use editable text-field affordance");
assert.ok(html.includes('id="mcpToolDetailView"') && html.includes('id="btnToolDetailBack"'), "Tools Inspector must have detail view and back button");
assert.ok(!opsSrc.includes('class="mcp-tool-pill '), "Tools Inspector must replace pill cloud with grouped list rows");
assert.ok(opsSrc.includes('class="tool-list-row'), "Tools Modal must render grouped list rows");
assert.ok(opsSrc.includes("当前已生效") && opsSrc.includes("应用更改"), "Networking Apply button must distinguish idle vs pending state");
assert.ok(opsSrc.includes("已授权客户端"), "Networking must label OAuth clients button clearly");
assert.ok(opsSrc.includes("与\" + peerShort + \"共享额度"), "Shared-quota sibling cards must indicate shared quota");

// 4. CSS tokens & grouped hierarchy rules
assert.match(hudCss, /#view-mcp\.active\s*\{[^}]*gap:\s*24px/, "MCP sections must have generous 24px gap");
assert.match(hudCss, /\.mcp-section-box\s*\{[^}]*background:\s*var\(--quota-group-bg/, "MCP section boxes must share Quota grouped surface token");
assert.match(hudCss, /\.mcp-section-title\s*\{[^}]*font-size:\s*17px/, "MCP section title must be 17px (visibly larger than 13.5px row title)");
assert.match(hudCss, /\.tool-drawer\.tool-inspector\.tool-modal\s*\{[^}]*backdrop-filter:/, "Tool Modal must use native translucent backdrop material");
assert.match(hudCss, /\.tool-modal-columns\s*\{[^}]*grid-template-columns:/, "Tool Modal must use 3-column master-detail layout on desktop");
assert.match(hudCss, /\.tool-drawer\[hidden\],\s*\.tool-drawer-backdrop\[hidden\]\s*\{\s*display:\s*none\s*!important;/, "Closed modal must have display:none!important when hidden so it never occludes underlying clicks");
assert.match(hudCss, /\.tool-drawer\.tool-inspector\.tool-modal\s*\{[^}]*pointer-events:\s*none;/, "Unopened modal must disable pointer-events");

// 5. Multi-agent quota pool consistency (Antigravity multi-pool, Gemini App, external providers)
{
  const start = providersSrc.indexOf("function provIsFiveHourWindow(w)");
  const end = providersSrc.indexOf("async function provSave()");
  assert.ok(start > 0 && end > start, "Quota summary helpers must be extractable");
  const mockQuota = {
    agy_pools: [
      {
        pool: "agy_gemini_weekly",
        title: "Antigravity 额度",
        windows: [
          { kind: "5h", label: "5h 滚动额度", pct: 45.6 },
          { kind: "weekly", label: "1周滚动额度", pct: 60.5 },
        ],
      },
      {
        pool: "agy_claude_5h",
        title: "AGY 内置 Claude 5.5 / OSS 池",
        windows: [
          { kind: "5h", label: "5h 滚动额度", pct: 100 },
          { kind: "weekly", label: "1周滚动额度", pct: 50 },
        ],
      },
    ],
    gemini_app: {
      current_used_pct: 36,
      weekly_used_pct: 46,
      weekly_remaining_pct: 54,
    },
  };
  const sandbox = {
    window: {},
    latestQuotaData: mockQuota,
    provCfg: { version: 1, providers: [] },
    provExternalProviders: () => [
      { id: "deepseek", name: "DeepSeek", enabled: true, activeAccountId: "a1", accounts: [{ id: "a1" }] },
      { id: "anthropic", name: "Claude", enabled: true, activeAccountId: "a2", accounts: [{ id: "a2" }] },
    ],
    provCacheKey: (p, a) => `${p.id}:${a.id}`,
    provSnapCache: {
      "deepseek:a1": { balance: { amount: 12.06, currency: "CNY" } },
      "anthropic:a2": {
        windows: [
          { kind: "window_5h", label: "5h 窗口", usedPercent: 10 },
          { kind: "window_week", label: "Sonnet 1周滚动额度", usedPercent: 58 },
          { kind: "window_week", label: "Opus 1周滚动额度", usedPercent: 25 },
        ],
      },
    },
    provActiveAlertsByKey: {},
    provBuildAlertModels: () => [],
  };
  vm.runInNewContext(providersSrc.slice(start, end), sandbox);
  const { getQuotaSummaryForProvider } = sandbox.window.__GC_PROVIDERS_STATE__;

  const agyCli = getQuotaSummaryForProvider("gemini", "agy");
  const agyDesk = getQuotaSummaryForProvider("gemini", "antigravity-desktop");
  assert.equal(agyCli.text, "Gem 7d 60.5% · Claude 7d 50%", "Antigravity must show all weekly pools together (Gem 7d & Claude 7d)");
  assert.equal(agyDesk.text, "Gem 7d 60.5% · Claude 7d 50%", "Antigravity CLI and Desktop must share exact same source/calculation");
  assert.equal(agyCli.sharedGroup, "builtin_antigravity");
  assert.equal(agyDesk.sharedGroup, "builtin_antigravity");
  assert.ok(agyCli.detail.includes("Gemini 7d 剩 60.5%") && agyCli.detail.includes("Claude 7d 剩 50%"), "Detail tooltip must show all pools matching Quota page");

  const gem = getQuotaSummaryForProvider("gemini-app", "gemini-app");
  assert.equal(gem.text, "周限额 剩 54%", "Gemini App must display labeled weekly pool");

  const ds = getQuotaSummaryForProvider("deepseek", "deepseek-desktop");
  assert.equal(ds.text, "余额 ¥12.06", "Balance provider must display currency balance clearly");

  const claude = getQuotaSummaryForProvider("anthropic", "claude");
  assert.equal(claude.text, "Sonnet 7d 剩 42%", "Multi-window external provider must display tightest pool with pool name");
  assert.ok(claude.detail.includes("Opus 7d 剩 75%"), "External detail must include sibling pool");
}

console.log("mcp_ui_hig_redesign.test.js PASS (all checks)");
