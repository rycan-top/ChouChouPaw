import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gc-cli-scan-"));
process.env.GC_LOCAL_AGENTS_CONFIG = path.join(tmp, "local-agents.json");
process.env.GC_PROVIDERS_DIR = path.join(tmp, "providers");
process.env.MAC_MCP_ALLOWED_DIRS = tmp;
process.env.GC_LOCAL_AGENT_TASKS_DIR = path.join(tmp, "agent-tasks");

const { scanLocalCliExecutables } = await import("../src/local_tools_scanner.js");
const {
  detectAgents,
  detectQuotaOnlyClis,
  checkCliAuthStatus,
  displayGroups,
  upsertCustomAgent,
  clearDetectAgentsCache,
  _setQuotaLoaderForTest,
} = await import("../src/tools/local_agents.js");
const { scanInstalledProviders } = await import("../src/cooperation/providers.js");

const isWin = process.platform === "win32";
const makeExe = (dir, name, body = "#!/bin/sh\necho ok\n") => {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, isWin ? `${name}.cmd` : name);
  fs.writeFileSync(file, isWin ? "@echo off\r\necho ok\r\n" : body, { mode: 0o755 });
  if (!isWin) fs.chmodSync(file, 0o755);
  return file;
};

try {
  _setQuotaLoaderForTest(async () => ({}));

  const home = path.join(tmp, "home");
  const localBin = path.join(home, ".local", "bin");
  const brewBin = path.join(tmp, "homebrew", "bin");
  const npmBin = path.join(home, ".npm-global", "bin");
  const nvmBin = path.join(home, ".nvm", "versions", "node", "v22.24.0", "bin");
  const traeBin = path.join(home, ".trae", "cli", "bin");

  // 1. Install known coding CLIs + newly installed traecli + non-coding bl + unknown AI CLI + system noise
  const traePath = makeExe(traeBin, "traecli");
  const blPath = makeExe(npmBin, "bl");
  const cursorPath = makeExe(localBin, "cursor-agent");
  const unregPath = makeExe(brewBin, "lingma-cli");
  const unregNoAuthPath = makeExe(nvmBin, "kilocode");
  makeExe(brewBin, "jq"); // non-AI noise, must be ignored

  // Symlink alias `agent -> cursor-agent` must be deduplicated, not emitted as unregistered
  if (!isWin) {
    fs.symlinkSync(cursorPath, path.join(localBin, "agent"));
  }

  // Config directory traces
  fs.mkdirSync(path.join(home, ".trae", "cli", "secrets"), { recursive: true });
  fs.mkdirSync(path.join(home, ".lingma"), { recursive: true });
  fs.writeFileSync(path.join(home, ".lingma", "auth.json"), "never-read-secret");
  fs.mkdirSync(path.join(home, ".bailian"), { recursive: true });
  fs.writeFileSync(path.join(home, ".bailian", "auth.json"), "never-read-secret");

  const scanOpts = {
    home,
    platform: process.platform,
    envPath: "",
    systemDirs: [brewBin],
    appRoots: [path.join(home, "Applications")],
    env: {},
  };

  // Verify raw directory scanner discovers executables across vendor/brew/npm/nvm dirs + config traces
  const rawScan = scanLocalCliExecutables(scanOpts);
  const scannedNames = rawScan.executables.map((e) => e.name);
  assert.ok(scannedNames.includes("traecli"), "scanner must find traecli in ~/.trae/cli/bin");
  assert.ok(scannedNames.includes("bl"), "scanner must find bl in ~/.npm-global/bin");
  assert.ok(scannedNames.includes("lingma-cli"), "scanner must find lingma-cli in homebrew bin");
  assert.ok(scannedNames.includes("kilocode"), "scanner must find kilocode in nvm bin");
  assert.ok(rawScan.configDirs.has("trae"), "configDirs must include .trae");
  assert.ok(rawScan.configDirs.has("lingma"), "configDirs must include .lingma");

  // 2. Detect agents: dictionary recognizes trae-cli & cursor-agent; unknown AI CLIs surface as unregistered; bl & jq do NOT enter dispatch list
  const agents = await detectAgents({ force: true, ...scanOpts, runStatusCmd: false });
  const byId = Object.fromEntries(agents.map((a) => [a.id, a]));

  assert.ok(byId["trae-cli"], "traecli must be recognized as trae-cli");
  assert.equal(byId["trae-cli"].binary, traePath);
  assert.equal(byId["trae-cli"].auth_status.status, "not_logged_in", "trae-cli without auth.age must be not_logged_in");
  assert.equal(byId["trae-cli"].auth_status.loggedIn, false);

  assert.ok(byId["cursor-agent"], "cursor-agent must be recognized");
  assert.equal(byId["agent"], undefined, "symlink alias agent -> cursor-agent must be deduplicated");
  assert.equal(byId["bl"], undefined, "non-coding bl CLI must NOT enter dispatch agents list");
  assert.equal(byId["jq"], undefined, "non-AI system utility jq must NOT enter dispatch agents list");

  // Unknown AI CLIs outside dictionary surface as 已发现·未登记
  assert.ok(byId["lingma-cli"], "unknown AI CLI lingma-cli must be discovered");
  assert.equal(byId["lingma-cli"].channel, "unregistered");
  assert.equal(byId["lingma-cli"].registration_status, "unregistered");
  assert.equal(byId["lingma-cli"].dispatchable, false);
  assert.equal(byId["lingma-cli"].auth_status.status, "ok", "lingma-cli with ~/.lingma/auth.json must detect logged in");
  assert.equal(byId["lingma-cli"].auth_status.loggedIn, true);

  assert.ok(byId["kilocode"], "unknown AI CLI kilocode must be discovered");
  assert.equal(byId["kilocode"].channel, "unregistered");
  assert.equal(byId["kilocode"].auth_status.status, "unknown", "CLI with no status cmd and no auth file must be unknown, never default loggedIn");
  assert.equal(byId["kilocode"].auth_status.loggedIn, null);
  assert.equal(byId["kilocode"].auth_status.badge, "登录状态未知");
  assert.equal(byId["kilocode"].auth_status.canProbe, true);

  // displayGroups puts unregistered CLIs in groups.unregistered (never dropped)
  const dg = displayGroups(agents);
  assert.ok(dg.groups.unregistered.some((a) => a.id === "lingma-cli"));
  assert.ok(dg.groups.unregistered.some((a) => a.id === "kilocode"));

  // 3. Login status detection: status command takes precedence; existence-only fallback for traecli_auth.age
  const stLoggedIn = await checkCliAuthStatus(
    { id: "trae-cli", binary: traePath },
    {
      home,
      env: {},
      runStatusCmd: true,
      execStatusFn: async () => ({ stdout: "Logged in as user@example.com\n", stderr: "", exitCode: 0 }),
    },
  );
  assert.equal(stLoggedIn.status, "ok");
  assert.equal(stLoggedIn.loggedIn, true);
  assert.equal(stLoggedIn.method, "status_cmd");

  const stNotLoggedIn = await checkCliAuthStatus(
    { id: "trae-cli", binary: traePath },
    {
      home,
      env: {},
      runStatusCmd: true,
      execStatusFn: async () => ({ stdout: "Not logged in\n", stderr: "", exitCode: 1 }),
    },
  );
  assert.equal(stNotLoggedIn.status, "not_logged_in");
  assert.equal(stNotLoggedIn.loggedIn, false);

  // Fallback to existence-only file check when status command fails/unavailable (never reads content)
  fs.writeFileSync(path.join(home, ".trae", "cli", "secrets", "traecli_auth.age"), "opaque-ciphertext");
  const stFileFallback = await checkCliAuthStatus(
    { id: "trae-cli", binary: traePath },
    {
      home,
      env: {},
      runStatusCmd: true,
      execStatusFn: async () => ({ stdout: "", stderr: "unknown subcommand", exitCode: 2 }),
    },
  );
  assert.equal(stFileFallback.status, "ok");
  assert.equal(stFileFallback.loggedIn, true);
  assert.equal(stFileFallback.method, "auth_file");

  // 4. Non-coding CLI (`bl`) is recognized in quota_only_clis AND in quota-side scanInstalledProviders
  const quotaClis = await detectQuotaOnlyClis({ ...scanOpts, runStatusCmd: false });
  const blEntry = quotaClis.find((q) => q.id === "bl");
  assert.ok(blEntry, "bl must be recognized in detectQuotaOnlyClis");
  assert.equal(blEntry.binary, blPath);
  assert.equal(blEntry.provider_id, "bailian-plan");
  assert.equal(blEntry.auth_status.loggedIn, true, "bl with ~/.bailian/auth.json must report logged in");

  const quotaProviders = scanInstalledProviders({
    homeOverride: home,
    appsDirOverride: path.join(home, "Applications"),
    envOverride: {},
    systemDirsOverride: [brewBin],
  });
  const bailianProv = quotaProviders.find((p) => p.id === "bailian-plan");
  assert.ok(bailianProv && bailianProv.detected, "quota side must detect bailian-plan when bl CLI is installed");
  assert.ok(bailianProv.sources.includes("bl CLI"), "bailian-plan sources must include bl CLI");
  const traeProv = quotaProviders.find((p) => p.id === "trae");
  assert.ok(traeProv && traeProv.detected && traeProv.sources.includes("traecli CLI"), "quota side must detect traecli CLI");

  // 5. Registering an unregistered CLI turns it into a dispatchable custom CLI
  upsertCustomAgent({ id: "lingma-cli", label: "Lingma CLI", binary: unregPath, args_template: ["-p", "{prompt}"] });
  clearDetectAgentsCache();
  const afterReg = await detectAgents({ force: true, ...scanOpts, runStatusCmd: false });
  const regEntry = afterReg.find((a) => a.id === "lingma-cli");
  assert.ok(regEntry, "registered lingma-cli must remain in agents");
  assert.equal(regEntry.channel, "cli");
  assert.equal(regEntry.dispatchable, true);
  assert.equal(regEntry.source, "custom");

  console.log("PASS: cli_scan_discovery.test.js");
} finally {
  _setQuotaLoaderForTest(null);
  fs.rmSync(tmp, { recursive: true, force: true });
}
