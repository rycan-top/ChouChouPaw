import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_TOOL_PROFILE,
  TOOL_PROFILE_OPTIONS,
  parseEnvFileProfile,
  readCurrentToolProfile,
  resolveToolProfile,
  updateEnvContentProfile,
  writeToolProfileToEnvFile,
} from "../src/tool_profile.js";

// six scenario groups; default + fallback: unset/invalid -> coding (21 tools, token-lean)
assert.equal(DEFAULT_TOOL_PROFILE, "coding");
assert.equal(resolveToolProfile(undefined), "coding");
assert.equal(resolveToolProfile(""), "coding");
assert.equal(resolveToolProfile("bogus"), "coding");
assert.equal(resolveToolProfile("ALL"), "all");
assert.equal(resolveToolProfile(" desktop "), "desktop");
for (const p of ["coding", "desktop", "terminal", "antigravity", "cooperation", "all"]) {
  assert.equal(resolveToolProfile(p), p);
}
// legacy values map onto scenario groups (existing .env keeps working)
assert.equal(resolveToolProfile("dev-coding"), "coding");
assert.equal(resolveToolProfile("minimal"), "coding");
assert.equal(resolveToolProfile("full"), "all");
assert.equal(resolveToolProfile("dev"), "all");
assert.equal(resolveToolProfile("cooperation"), "cooperation");
assert.deepEqual(
  TOOL_PROFILE_OPTIONS.map((o) => o.value),
  ["coding", "desktop", "terminal", "antigravity", "cooperation", "all"],
);

// .env update: existing active line replaced in place, others preserved
let out = updateEnvContentProfile("A=1\nMAC_MCP_TOOL_PROFILE=full\nB=2\n", "coding");
assert.equal(out, "A=1\nMAC_MCP_TOOL_PROFILE=coding\nB=2\n");
// commented line uncommented in place
out = updateEnvContentProfile("# MAC_MCP_TOOL_PROFILE=full\nB=2\n", "desktop");
assert.equal(out, "MAC_MCP_TOOL_PROFILE=desktop\nB=2\n");
// missing key appended, other content preserved
out = updateEnvContentProfile("A=1\n", "all");
assert.equal(out, "A=1\nMAC_MCP_TOOL_PROFILE=all\n");
// empty file
out = updateEnvContentProfile("", "all");
assert.equal(out, "MAC_MCP_TOOL_PROFILE=all\n");
// active line wins over commented duplicate
out = updateEnvContentProfile("# MAC_MCP_TOOL_PROFILE=full\nMAC_MCP_TOOL_PROFILE=dev\n", "desktop");
assert.equal(parseEnvFileProfile(out), "desktop");

// parse: commented/absent -> null
assert.equal(parseEnvFileProfile("# MAC_MCP_TOOL_PROFILE=full\n"), null);
assert.equal(parseEnvFileProfile("A=1\n"), null);
assert.equal(parseEnvFileProfile('MAC_MCP_TOOL_PROFILE="full"\n'), "full"); // raw parse; resolve maps it

// write + read round-trip in a temp env file
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tool-profile-"));
const envPath = path.join(dir, ".env");
fs.writeFileSync(envPath, "# keep me\nOTHER=1\n# MAC_MCP_TOOL_PROFILE=full\n");
assert.equal(readCurrentToolProfile(envPath), resolveToolProfile(process.env.MAC_MCP_TOOL_PROFILE));
writeToolProfileToEnvFile("full", envPath); // legacy input normalized on write
assert.equal(readCurrentToolProfile(envPath), "all");
const written = fs.readFileSync(envPath, "utf8");
assert.ok(written.includes("# keep me") && written.includes("OTHER=1"), "other .env lines preserved");
writeToolProfileToEnvFile("dev-coding", envPath);
assert.equal(readCurrentToolProfile(envPath), "coding");
// invalid value in file -> default (coding); legacy value in file maps
fs.writeFileSync(envPath, "MAC_MCP_TOOL_PROFILE=bogus\n");
assert.equal(readCurrentToolProfile(envPath), "coding");
fs.writeFileSync(envPath, "MAC_MCP_TOOL_PROFILE=full\n");
assert.equal(readCurrentToolProfile(envPath), "all");
try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}

// dynamic runtime profile counts & frozen core facade count (no hardcoded tool_count drift)
const { getMcpToolCatalog } = await import("../src/server.js");
const { FROZEN_CODING_TOOLS } = await import("../src/harness.js");
const { FROZEN_CORE_TOOL_COUNT } = await import("../src/tool_profile.js");
const prev = process.env.MAC_MCP_TOOL_PROFILE;
const allCatalog = getMcpToolCatalog("all");
assert.equal(allCatalog.frozen_core_count, FROZEN_CODING_TOOLS.size, "catalog frozen_core_count must match FROZEN_CODING_TOOLS.size");
assert.equal(FROZEN_CORE_TOOL_COUNT, FROZEN_CODING_TOOLS.size, "FROZEN_CORE_TOOL_COUNT must match FROZEN_CODING_TOOLS.size");
assert.equal(
  allCatalog.read_only_count + allCatalog.write_count,
  allCatalog.total,
  "read_only_count + write_count must equal total",
);
const agOption = TOOL_PROFILE_OPTIONS.find((o) => o.value === "antigravity");
assert.ok(agOption, "antigravity profile value must remain for backward compatibility");
assert.equal(agOption.label, "Agent 编排", "antigravity display label must be renamed to Agent 编排");
assert.equal(agOption.desc, "本地 CLI/Agent 委派、Worktree 隔离与 Git 交接");
assert.ok(!Object.hasOwn(agOption, "tool_count"), "TOOL_PROFILE_OPTIONS must not hardcode tool_count");
assert.equal(resolveToolProfile("antigravity"), "antigravity", "legacy antigravity config must still resolve");

for (const opt of TOOL_PROFILE_OPTIONS) {
  process.env.MAC_MCP_TOOL_PROFILE = opt.value;
  const catalog = getMcpToolCatalog();
  const profileEntry = allCatalog.profiles.find((p) => p.value === opt.value);
  assert.ok(profileEntry, `allCatalog.profiles must contain ${opt.value}`);
  assert.equal(catalog.total, profileEntry.tool_count, `${opt.value} runtime tool_count drift: catalog=${catalog.total} profile=${profileEntry.tool_count}`);
  assert.equal(catalog.profile, opt.value);
}
// unset env -> coding catalog (18 in non-frozen local mode; 17 in frozen OAuth mode)
delete process.env.MAC_MCP_TOOL_PROFILE;
assert.equal(getMcpToolCatalog().profile, "coding");
assert.equal(getMcpToolCatalog().total, 18);
if (prev === undefined) delete process.env.MAC_MCP_TOOL_PROFILE;
else process.env.MAC_MCP_TOOL_PROFILE = prev;


// HUD 工具与能力 regression guard: single-row entry button + slide-over right drawer,
// no manual profile switcher dropdown, no hardcoded "15 核心门面".
const { renderCooperationHtml } = await import("../src/cooperation/web_html.js");
const hudHtml = renderCooperationHtml("test-token");
assert.equal((hudHtml.match(/id="btnToolProfile"/g) || []).length, 0, "manual profile dropdown button must be removed");
assert.equal((hudHtml.match(/id="toolProfileMenu"/g) || []).length, 0, "manual profile dropdown menu must be removed");
assert.ok(!hudHtml.includes("15 核心门面"), "hardcoded '15 核心门面' copy must be removed");
const mcpViewAt = hudHtml.indexOf('id="view-mcp"');
const entryRowAt = hudHtml.indexOf('id="btnOpenToolCatalogDrawer"');
const drawerAt = hudHtml.indexOf('id="toolCatalogDrawer"');
const groupsAt = hudHtml.indexOf('id="mcpScenarioGroupsRoot"');
const catalogAt = hudHtml.indexOf('id="mcpToolCatalogRoot"');
assert.ok(mcpViewAt !== -1 && entryRowAt > mcpViewAt, "single-row 工具与能力 entry must live inside view-mcp");
assert.ok(drawerAt !== -1 && groupsAt > drawerAt && groupsAt < catalogAt,
  "profile pills live inside the slide-over tool catalog drawer above the category accordion");
assert.ok(!hudHtml.includes('id="btnToggleAllMcpFolds"'),
  "MCP tab must not include the removed toggle-all folds button");
const openMcpFolds = [...hudHtml.matchAll(/<details[^>]*class="[^"]*mcp-fold[^"]*"[^>]*open[^>]*>/g)].map((m) => m[0]);
assert.ok(openMcpFolds.every((tag) => tag.includes("mcpFoldLocalAgents")),
  "MCP folds collapsed by default except local agents");


// switch_tool_profile: model self-switch toggles enabled set + persists .env
{
  const { createMacMcpServer } = await import("../src/server.js");
  const swDir = fs.mkdtempSync(path.join(os.tmpdir(), "tool-profile-switch-"));
  const swEnv = path.join(swDir, ".env");
  const prevEnvFile = process.env.GEMINI_COOPERATION_ENV_FILE;
  const prevProfile = process.env.MAC_MCP_TOOL_PROFILE;
  process.env.GEMINI_COOPERATION_ENV_FILE = swEnv;
  process.env.MAC_MCP_TOOL_PROFILE = "coding";
  try {
    let observedProfile = null;
    const server = createMacMcpServer(undefined, {
      onProfileChange: (next) => {
        observedProfile = next;
      },
    });
    const reg = server._registeredTools;
    const enabledNames = () => Object.entries(reg).filter(([, t]) => t.enabled).map(([n]) => n);
    assert.equal(enabledNames().length, 18);
    assert.ok(enabledNames().includes("switch_tool_profile"));
    assert.ok(enabledNames().includes("do_all_process"));
    assert.ok(enabledNames().includes("batch_invoke"));
    assert.ok(enabledNames().includes("wait_for_task"));
    assert.ok(enabledNames().includes("find_tools"));
    assert.ok(enabledNames().includes("invoke_tool"));
    assert.ok(!enabledNames().includes("take_screenshot"));

    const handler = reg.switch_tool_profile.handler;
    const res = await handler({ profile: "desktop" }, {});
    assert.ok(!res.isError, res.content?.[0]?.text);
    const payload = JSON.parse(res.content[0].text);
    assert.equal(payload.profile, "desktop");
    assert.equal(payload.previous, "coding");
    assert.equal(payload.changed, true);
    assert.equal(payload.persisted, false, "model self-switch defaults to session-only (does not overwrite .env)");
    assert.equal(observedProfile, "desktop", "onProfileChange notifies stateless HTTP host of in-memory switch");
    assert.equal(enabledNames().length, 14);
    assert.ok(enabledNames().includes("take_screenshot"));
    assert.ok(!enabledNames().includes("edit_file"), "desktop group has no coding tools");
    assert.equal(process.env.MAC_MCP_TOOL_PROFILE, "coding", "session-only switch does not mutate process default");
    assert.equal(readCurrentToolProfile(swEnv), "coding", "session-only switch does not pollute .env");

    // Switch through new scenario groups
    const toTerminal = JSON.parse((await handler({ profile: "terminal" }, {})).content[0].text);
    assert.equal(toTerminal.changed, true);
    assert.equal(enabledNames().length, 14);
    assert.ok(enabledNames().includes("open_terminal_session"));
    assert.ok(enabledNames().includes("run_background_shell"));

    const toAgy = JSON.parse((await handler({ profile: "antigravity" }, {})).content[0].text);
    assert.equal(toAgy.changed, true);
    assert.equal(enabledNames().length, 15);
    assert.ok(enabledNames().includes("manage_antigravity_worktree"));

    const toCoop = JSON.parse((await handler({ profile: "cooperation" }, {})).content[0].text);
    assert.equal(toCoop.changed, true);
    assert.equal(enabledNames().length, 22);
    assert.ok(enabledNames().includes("prompt_upsert"));
    assert.ok(enabledNames().includes("start_gemini_research"));

    // Explicit persist: true writes to .env when requested
    const persistedRes = JSON.parse((await handler({ profile: "desktop", persist: true }, {})).content[0].text);
    assert.equal(persistedRes.persisted, true);
    assert.equal(readCurrentToolProfile(swEnv), "desktop", "explicit persist writes to .env");

    const again = JSON.parse((await handler({ profile: "desktop" }, {})).content[0].text);
    assert.equal(again.changed, false);

    const toAll = JSON.parse((await handler({ profile: "all" }, {})).content[0].text);
    assert.equal(toAll.changed, true);
    assert.equal(toAll.persisted, false, "escalating to all stays session-only by default");
    assert.equal(enabledNames().length, 76);
  } finally {
    if (prevEnvFile === undefined) delete process.env.GEMINI_COOPERATION_ENV_FILE;
    else process.env.GEMINI_COOPERATION_ENV_FILE = prevEnvFile;
    if (prevProfile === undefined) delete process.env.MAC_MCP_TOOL_PROFILE;
    else process.env.MAC_MCP_TOOL_PROFILE = prevProfile;
    try { fs.rmSync(swDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
  }
}

console.log("tool_profile.test.js: all assertions passed");
