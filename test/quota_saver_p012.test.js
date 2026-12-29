import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { zodToJsonSchema } from "zod-to-json-schema";
import {
  getControlState,
  getEffectiveBudgetTier,
  setControlQuotaSaver,
} from "../src/control.js";
import { matchEdit } from "../src/harness.js";
import { identifyMcpClient } from "../src/caller_context.js";
import { OAuth21Provider } from "../src/oauth.js";
import {
  getResponseGuardStats,
  guardPlainText,
  resetResponseGuardState,
} from "../src/response_guard.js";
import { resetReadFileCache } from "../src/tools/files.js";
import { registerPipelineTools } from "../src/tools/pipeline.js";
import { setActiveWorkspaceDirect } from "../src/tools/workspace.js";
import { classifyToolOutcome, textResult } from "../src/utils.js";
import { renderCooperationHtml } from "../src/cooperation/web_html.js";

process.env.MAC_MCP_QUIET_GUARD = "1";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-quota-saver-p012-"));
const prevControlPath = process.env.MAC_MCP_CONTROL_STATE_PATH;
const prevWsPath = process.env.MAC_MCP_WORKSPACE_STATE_PATH;
const prevBudgetPath = process.env.MAC_MCP_BUDGET_STATE_PATH;
const prevDbPath = process.env.GEMINI_COOPERATION_DB_PATH;
const prevTierEnv = process.env.MAC_MCP_BUDGET_TIER;

const controlFile = path.join(tmpDir, "control-state.json");
const wsStateFile = path.join(tmpDir, "workspace.json");
const budgetFile = path.join(tmpDir, "session-budget.json");
const dbFile = path.join(tmpDir, "data.db");
const workspaceDir = path.join(tmpDir, "repo");
fs.mkdirSync(path.join(workspaceDir, "src"), { recursive: true });

process.env.MAC_MCP_CONTROL_STATE_PATH = controlFile;
process.env.MAC_MCP_WORKSPACE_STATE_PATH = wsStateFile;
process.env.MAC_MCP_BUDGET_STATE_PATH = budgetFile;
process.env.GEMINI_COOPERATION_DB_PATH = dbFile;
delete process.env.MAC_MCP_BUDGET_TIER;

const { createMacMcpServer } = await import("../src/server.js");
const { SKIP_MCP_SEND_PREFIX, addQueueItem, composeQueueItemSendText, updateQueueItem } = await import("../src/cooperation/db.js");

try {

  // 1. Control state: quota saver, budgetTier, 3-tier handoffMode (and legacy longSessionRemindEnabled stays false)
  {
    const init = getControlState();
    assert.equal(init.quotaSaverEnabled, true);
    assert.equal(init.budgetTier, "saver");
    assert.equal(init.effectiveBudgetTier, "saver");
    assert.equal(init.handoffMode, "remind");
    assert.equal(init.contextWeightCharThreshold, 50_000);
    assert.equal(init.contextWeightCallThreshold, 15);
    assert.equal(init.longSessionRemindEnabled, false);

    const balanced = setControlQuotaSaver({ budgetTier: "balanced", handoffMode: "auto", contextWeightCallThreshold: 12 });
    assert.equal(balanced.effectiveBudgetTier, "balanced");
    assert.equal(balanced.handoffMode, "auto");
    assert.equal(balanced.contextWeightCallThreshold, 12);

    const offSaver = setControlQuotaSaver({ quotaSaverEnabled: false });
    assert.equal(offSaver.effectiveBudgetTier, "full");
    assert.equal(getEffectiveBudgetTier(), "full");

    setControlQuotaSaver({ quotaSaverEnabled: true, budgetTier: "saver", handoffMode: "remind" });
  }

  // 2. P0: Relative path resolution against active workspace + range-superset read stub + batch_read_files cache share
  {
    await setActiveWorkspaceDirect(workspaceDir, "demo-repo");
    resetReadFileCache();
    const relFile = path.join("src", "sample.js");
    const absFile = path.join(workspaceDir, relFile);
    const body = Array.from({ length: 60 }, (_, i) => `export const line_${i + 1} = "${"x".repeat(20)}";`).join("\n");
    fs.writeFileSync(absFile, body, "utf8");

    const server = createMacMcpServer("all");
    const reg = server._registeredTools;

    // Relative path read_file resolves from activeWorkspace (no ENOENT on ~/.gemini-cooperation)
    const r1 = await reg.read_file.handler({ path: relFile, start_line: 1, end_line: 40 }, {});
    assert.ok(!r1.isError, `relative read_file should succeed, got: ${r1.content[0].text}`);
    assert.ok(r1.content[0].text.includes("1: export const line_1"));

    // Sub-range within previously returned untruncated range (L1-L40) hits stub
    const rSub = await reg.read_file.handler({ path: relFile, start_line: 10, end_line: 25 }, {});
    assert.ok(rSub.content[0].text.includes("[Unchanged since last read]"), `sub-range should hit stub, got: ${rSub.content[0].text.slice(0, 140)}`);

    // Relative search_files resolves from activeWorkspace
    const sRes = await reg.search_files.handler({ directory: "src", content_query: "line_42", max_results: 10 }, {});
    assert.ok(!sRes.isError && sRes.content[0].text.includes("line_42"), `relative search_files failed: ${sRes.content[0].text}`);

    // batch_read_files records untruncated range (L41-L60) into shared cache so follow-up read_file hits stub
    const br = await reg.batch_read_files.handler({ files: [{ path: relFile, start_line: 41, end_line: 60 }] }, {});
    assert.ok(br.content[0].text.includes("41: export const line_41"));
    const rAfterBatch = await reg.read_file.handler({ path: relFile, start_line: 45, end_line: 58 }, {});
    assert.ok(rAfterBatch.content[0].text.includes("[Unchanged since last read]"), "read_file after batch_read_files should hit shared stub");
  }

  // 3. P0: matchEdit exact multi-match line numbers + inline context snippet on mismatch
  {
    const src = ["const a = 1;", "const target = 2;", "const b = 3;", "const target = 2;", "const c = 4;"].join("\n");
    const dup = matchEdit(src, "const target = 2;", "const target = 9;");
    assert.equal(dup.ok, false);
    assert.ok(dup.reason.includes("L2") && dup.reason.includes("L4"), `expected L2, L4 in reason, got: ${dup.reason}`);

    const longSrc = [
      "function demo() {",
      "  const alpha = 10;",
      "  const beta = 20;",
      "  const gamma = 30;",
      "  return alpha + beta + gamma;",
      "}",
    ].join("\n");
    const miss = matchEdit(longSrc, "  const alpha = 10;\n  const beta = 999;\n  const gamma = 777;", "  return 0;", { fuzzyThreshold: 0.95 });
    assert.equal(miss.ok, false);
    assert.ok(miss.reason.includes("Actual file lines"), `expected inline file snippet on mismatch, got: ${miss.reason}`);
    assert.ok(miss.reason.includes("const beta = 20;"), "inline snippet must show real file line");
  }

  // 4. P0: do_all_process & batch_invoke suppress inner audit/budget + smart next_start_line + consumed read auto-summary
  {
    resetResponseGuardState(Date.now());
    const seenExtras = [];
    const registered = new Map();
    const mockServer = {
      tool(name, _desc, _schema, _opts, handler) {
        registered.set(name, handler);
      },
    };
    const bigNumbered = Array.from({ length: 120 }, (_, i) => `${i + 1}: const row_${i + 1} = "${"z".repeat(40)}";`).join("\n");
    const handlers = new Map([
      ["read_file", async (_args, extra) => {
        seenExtras.push(extra);
        return textResult(bigNumbered);
      }],
      ["echo_tool", async ({ msg }, extra) => {
        seenExtras.push(extra);
        return textResult(`echo:${String(msg || "").slice(0, 30)}`);
      }],
    ]);
    registerPipelineTools(mockServer, {
      hasTool: (n) => handlers.has(n),
      isToolEnabled: () => true,
      invokeTool: async (n, a, e) => handlers.get(n)(a, e),
    });

    const doAll = registered.get("do_all_process");
    const seqRes = await doAll({
      parallel: false,
      steps: [
        { id: "r1", tool: "read_file", args: {} },
        { id: "e1", tool: "echo_tool", args: { msg: "{{steps.r1.text}}" } },
      ],
    });
    const seqJson = JSON.parse(seqRes.content[0].text);
    assert.equal(seqJson.ok, true);
    assert.equal(seqJson.results[0].truncated, true, "consumed intermediate read step should auto-summarize");
    assert.ok(seqJson.results[0].output.includes("[summarized;"), "consumed read step must be summarized");
    assert.ok(seenExtras.every((e) => e?.__suppressAudit === true && e?.__suppressBudgetRecord === true), "pipeline inner calls must suppress duplicate audit & budget");
    for (const r of seqJson.results) {
      if (r.full_output_path && fs.existsSync(r.full_output_path)) fs.unlinkSync(r.full_output_path);
    }

    const batchInvoke = registered.get("batch_invoke");
    const bRes = await batchInvoke({
      calls: [
        { id: "a", tool: "read_file", args: {} },
        { id: "b", tool: "read_file", args: {} },
        { id: "c", tool: "read_file", args: {} },
      ],
    });
    const bJson = JSON.parse(bRes.content[0].text);
    assert.ok(bJson.results[0].output.includes("next_start_line="), `truncated read_file in batch_invoke must include next_start_line, got: ${bJson.results[0].output.slice(-160)}`);
    for (const r of bJson.results) {
      if (r.full_output_path && fs.existsSync(r.full_output_path)) fs.unlinkSync(r.full_output_path);
    }

    // batch_invoke must NOT duplicate output string alongside parsed json on non-truncated JSON results
    handlers.set("json_tool", async () => textResult(JSON.stringify({ ok: true, items: [1, 2, 3] })));
    const bjRes = await batchInvoke({ calls: [{ id: "j1", tool: "json_tool", args: {} }] });
    const bjJson = JSON.parse(bjRes.content[0].text);
    assert.deepEqual(bjJson.results[0].json, { ok: true, items: [1, 2, 3] });
    assert.equal(bjJson.results[0].output, undefined, "batch_invoke must omit duplicate output string when json is emitted");

    // wait_for_task shell failure classifies as shell_nonzero (not generic runtime)
    const wfClass = classifyToolOutcome(
      "wait_for_task",
      textResult(JSON.stringify({ ok: false, kind: "shell", status: "failed" }), true),
    );
    assert.equal(wfClass.outcome, "error");
    assert.equal(wfClass.error_kind, "shell_nonzero");
  }

  // 5. P0: suppressRecord in response_guard avoids double counting
  {
    const now = Date.now();
    resetResponseGuardState(now);
    guardPlainText("x".repeat(4000), "read_file", { now, suppressRecord: true });
    assert.equal(getResponseGuardStats(now).total_chars, 0, "suppressRecord must not add to budget window");
    guardPlainText("x".repeat(4000), "read_file", { now, suppressRecord: false });
    assert.equal(getResponseGuardStats(now).total_chars, 4000);
  }

  // 6. P1: Slimmed 17-tool frozen facade <= 10,000 chars + no-MCP instruction + non-echoing cooperation writes
  {
    const server = createMacMcpServer("coding", { freezeToolList: true });
    const reg = server._registeredTools;
    let totalSchemaChars = 0;
    let enabledCount = 0;
    for (const [name, info] of Object.entries(reg)) {
      if (info.enabled === false) continue;
      enabledCount += 1;
      const schema = info.inputSchema ? zodToJsonSchema(info.inputSchema, { target: "jsonSchema7" }) : {};
      totalSchemaChars += JSON.stringify({ name, description: info.description || "", inputSchema: schema }).length;
    }
    assert.equal(enabledCount, 17, "frozen facade must keep all 17 core tools");
    assert.ok(totalSchemaChars <= 10_000, `slimmed 17-tool schema must be <= 10k chars, got ${totalSchemaChars}`);
    assert.ok(
      String(server.server?._instructions || "").includes("General questions: answer directly WITHOUT calling MCP"),
      "instructions must enforce general-question no-MCP rule",
    );

    const bigText = "B".repeat(5000);
    const pUp = await reg.prompt_upsert.handler({ title: "Big Prompt", content: bigText, category: "通用", tags: [] }, {});
    assert.ok(pUp.content[0].text.length < 400, "prompt_upsert must not echo full prompt content");
    // Seed context weight and verify conv_organize resets it ONLY after saving structured summary
    guardPlainText("x".repeat(6000), "read_file", { now: Date.now(), suppressRecord: false });
    assert.ok(getResponseGuardStats(Date.now()).total_chars >= 6000);
    const cOrg = await reg.conv_organize.handler({ title: "Big Conv", summary: bigText }, {});
    assert.ok(cOrg.content[0].text.length < 400, "conv_organize must not echo full summary");
    assert.equal(JSON.parse(cOrg.content[0].text).context_weight_reset, true);
    assert.equal(getResponseGuardStats(Date.now()).total_chars, 0, "saving handoff summary must reset server context weight");
    // batch_invoke must have readOnlyHint=true so pure-read batches are never blocked by pause/PIN
    assert.equal(reg.batch_invoke.annotations?.readOnlyHint, true, "batch_invoke outer annotation must be readOnlyHint=true");
  }

  // 7. P1: OAuth client name persistence + Gemini redirect_uri fallback
  {
    const oauthState = path.join(tmpDir, "oauth-state.json");
    const secretsFile = path.join(tmpDir, "secrets.json");
    const oauth = new OAuth21Provider({ statePath: oauthState, secretsPath: secretsFile, approvalPassword: "test-password" });
    const regRes = oauth.registerClient({
      client_name: "mcp",
      redirect_uris: ["https://gemini.google.com/oauth/callback"],
    });
    const cid = regRes.json.client_id;
    assert.equal(
      identifyMcpClient({ oauthClientName: "mcp", redirectUris: regRes.json.redirect_uris }),
      "Gemini",
      "client_name='mcp' with Gemini redirect_uri must map to Gemini",
    );
    const updated = oauth.updateClientDetectedName(cid, "Gemini");
    assert.equal(updated, true);
    const oauth2 = new OAuth21Provider({ statePath: oauthState, secretsPath: secretsFile, approvalPassword: "test-password" });
    assert.equal(oauth2.state.clients[cid].detected_client_name, "Gemini", "detected client name must persist across restarts");
  }

  // 8. P1/P2: Queue skip_mcp DB persistence + composeQueueItemSendText + rendered HTML compiles cleanly
  {
    const item = addQueueItem({ content: "讲一个简短笑话", skip_mcp: true });
    assert.equal(item.skip_mcp, true);
    const composed = composeQueueItemSendText(item);
    assert.ok(composed.startsWith(SKIP_MCP_SEND_PREFIX), `skip_mcp item must prepend pure-chat hint, got: ${composed}`);
    const toggledOff = updateQueueItem(item.id, { skip_mcp: false });
    assert.equal(toggledOff.skip_mcp, false);
    assert.equal(composeQueueItemSendText(toggledOff), "讲一个简短笑话");

    // 9. find_tools exact match + full enums & defaults; unified status in mac_mcp_doctor; run_shell output_mode
    const server = createMacMcpServer("coding", { freezeToolList: true });
    const reg = server._registeredTools;

    const ftExact = await reg.find_tools.handler({ query: "send_terminal_key", include_params: true }, {});
    const ftExactJson = JSON.parse(ftExact.content[0].text);
    assert.equal(ftExactJson.exact, true, "exact tool-name lookup should return exact=true");
    assert.equal(ftExactJson.returned, 1);
    const keySpec = ftExactJson.matches[0].param_specs.find((p) => p.name === "key");
    const repeatSpec = ftExactJson.matches[0].param_specs.find((p) => p.name === "repeat");
    assert.ok(keySpec && Array.isArray(keySpec.enum) && keySpec.enum.includes("ctrl_c") && keySpec.enum.includes("escape"), "must include full enum list");
    assert.equal(keySpec.required, true);
    assert.equal(repeatSpec?.default, 1, "must include default value");
    assert.ok(ftExactJson.matches[0].params.some((s) => s.includes("default=1")), "formatted params must surface default=");

    const ftStatus = await reg.find_tools.handler({ query: "status", include_params: false }, {});
    const ftStatusJson = JSON.parse(ftStatus.content[0].text);
    assert.ok(ftStatusJson.matches.some((m) => m.name === "mac_mcp_doctor"), "query='status' must discover mac_mcp_doctor");

    const docCompact = await reg.mac_mcp_doctor.handler({ compact: true, include_quota: true, probe_tunnel: false }, {});
    const docJson = JSON.parse(docCompact.content[0].text);
    assert.equal(docJson.ok, true);
    assert.ok(docJson.version && docJson.process?.pid && docJson.tunnel && docJson.context_budget && Array.isArray(docJson.quota_summary), "compact status must include version, process, tunnel, context_budget, and quota_summary");

    if (process.platform !== "win32") {
      const genCmd = "seq 1 60 | awk '{if($1==33) print \"TARGET_HIT_33\"; else print \"row_\"$1}'";
      const shHead = await reg.run_shell.handler({ command: genCmd, cwd: workspaceDir, output_mode: "head" }, {});
      assert.ok(shHead.content[0].text.includes("row_1") && shHead.content[0].text.includes("[head:"), `head mode failed: ${shHead.content[0].text.slice(-140)}`);
      const shTail = await reg.run_shell.handler({ command: genCmd, cwd: workspaceDir, output_mode: "tail" }, {});
      assert.ok(shTail.content[0].text.includes("row_60") && shTail.content[0].text.includes("[tail:"), `tail mode failed: ${shTail.content[0].text.slice(-140)}`);
      const shFilt = await reg.run_shell.handler({ command: genCmd, cwd: workspaceDir, output_mode: "filter", filter: "TARGET_HIT_33" }, {});
      assert.ok(shFilt.content[0].text.includes("TARGET_HIT_33") && shFilt.content[0].text.includes("1 hit(s)"), `filter mode failed: ${shFilt.content[0].text}`);
    }

    const html = renderCooperationHtml("test-token");
    assert.ok(html.includes('id="chkQueueSkipMcp"'), "queue composer must include skip-MCP toggle");
    assert.ok(html.includes('id="chkQuotaSaverEnabled"'), "settings must include quota-saver toggle");
    assert.ok(html.includes('id="contextWeightHandoffBanner"'), "UI must include server context-weight handoff banner");
    assert.ok(html.includes('data-audit-win="5h"'), "HUD audit modal must include 5h/24h/7d window switcher");
    assert.ok(!html.includes('id="longSessionBanner"'), "legacy turn-based longSessionBanner must remain absent");

    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    for (let i = 0; i < scripts.length; i += 1) {
      new vm.Script(scripts[i], { filename: `cooperation-p012-${i}.js` });
    }
  }
} finally {
  if (prevControlPath === undefined) delete process.env.MAC_MCP_CONTROL_STATE_PATH;
  else process.env.MAC_MCP_CONTROL_STATE_PATH = prevControlPath;
  if (prevWsPath === undefined) delete process.env.MAC_MCP_WORKSPACE_STATE_PATH;
  else process.env.MAC_MCP_WORKSPACE_STATE_PATH = prevWsPath;
  if (prevBudgetPath === undefined) delete process.env.MAC_MCP_BUDGET_STATE_PATH;
  else process.env.MAC_MCP_BUDGET_STATE_PATH = prevBudgetPath;
  if (prevDbPath === undefined) delete process.env.GEMINI_COOPERATION_DB_PATH;
  else process.env.GEMINI_COOPERATION_DB_PATH = prevDbPath;
  if (prevTierEnv === undefined) delete process.env.MAC_MCP_BUDGET_TIER;
  else process.env.MAC_MCP_BUDGET_TIER = prevTierEnv;
  try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
}

console.log("PASS: quota_saver_p012.test.js");
