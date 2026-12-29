import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { truncateText, textResult } from "../src/utils.js";
import { guardPlainText, resetResponseGuardState } from "../src/response_guard.js";
import { registerPipelineTools } from "../src/tools/pipeline.js";
import { resetReadFileCache } from "../src/tools/files.js";
import { createMacMcpServer } from "../src/server.js";

process.env.MAC_MCP_QUIET_GUARD = "1";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-budget-hardening-"));

try {
  // 1. truncateText default lowered from 100k to 12k
  {
    const huge = "x".repeat(30_000);
    const out = truncateText(huge);
    assert.ok(out.length < 13_000, `truncateText default should cap near 12k, got ${out.length}`);
    assert.ok(out.includes("truncated 18000 characters"), "must report omitted count");
  }

  // 2. Unified response_guard per-tool jsonMaxChars for invoke_tool / batch_invoke / wait_for_task
  {
    resetResponseGuardState();
    const bigInvokeJson = JSON.stringify({ ok: true, payload: "a".repeat(22_000) });
    const guarded = guardPlainText(bigInvokeJson, "invoke_tool", { now: 1_000_000 });
    const parsed = JSON.parse(guarded);
    assert.equal(parsed._truncated, true, "invoke_tool JSON > 16k must be truncated into envelope");
    assert.ok(parsed.full_output_path && fs.existsSync(parsed.full_output_path), "oversized JSON must spill to disk");
    fs.unlinkSync(parsed.full_output_path);
  }

  // 3. do_all_process compact write/action summaries + spill-to-disk + batch_invoke 16k cap + wait_for_task compact summary
  {
    const registered = new Map();
    const mockServer = {
      tool(name, _desc, _schema, _opts, handler) {
        registered.set(name, handler);
      },
    };
    const handlers = new Map([
      ["apply_patch", async () => textResult(JSON.stringify({ ok: true, applied_files: ["a.js"], big: "z".repeat(3000) }))],
      ["huge_read", async () => textResult("line\n".repeat(4000))],
      ["get_desktop_task_status", async () => textResult(JSON.stringify({ ok: true, status: "completed", response: "R".repeat(8000) }))],
    ]);
    registerPipelineTools(mockServer, {
      hasTool: (n) => handlers.has(n),
      isToolEnabled: () => true,
      invokeTool: async (n, a, e) => handlers.get(n)(a, e),
    });

    const doAll = registered.get("do_all_process");
    const pipeRes = await doAll({
      steps: [
        { id: "p1", tool: "apply_patch", args: {} },
        { id: "r1", tool: "huge_read", args: {} },
      ],
    });
    const pipeJson = JSON.parse(pipeRes.content[0].text);
    assert.equal(pipeJson.ok, true);
    assert.equal(pipeJson.results[0].truncated, true, "apply_patch ok step should summarize");
    assert.ok(pipeJson.results[0].full_output_path && fs.existsSync(pipeJson.results[0].full_output_path), "large summarized step should spill to disk");
    fs.unlinkSync(pipeJson.results[0].full_output_path);
    assert.equal(pipeJson.results[1].truncated, true);
    assert.ok(pipeJson.results[1].full_output_path && fs.existsSync(pipeJson.results[1].full_output_path));
    fs.unlinkSync(pipeJson.results[1].full_output_path);

    const batchInvoke = registered.get("batch_invoke");
    const bRes = await batchInvoke({
      calls: [
        { id: "a", tool: "huge_read", args: {} },
        { id: "b", tool: "huge_read", args: {} },
      ],
      max_total_chars: 35_000,
    });
    const bJson = JSON.parse(bRes.content[0].text);
    assert.ok(bRes.content[0].text.length < 18_000, `batch_invoke must respect 16k runtime cap, got ${bRes.content[0].text.length}`);
    for (const item of bJson.results) {
      if (item.full_output_path && fs.existsSync(item.full_output_path)) fs.unlinkSync(item.full_output_path);
    }

    const waitForTask = registered.get("wait_for_task");
    const wRes = await waitForTask({ task_id: "desk_123", kind: "desktop", timeout_seconds: 5, poll_interval_ms: 50 });
    const wJson = JSON.parse(wRes.content[0].text);
    assert.equal(wJson.ok, true);
    assert.equal(wJson.truncated, true, "large desktop response in wait_for_task should be summarized");
    assert.ok(wJson.full_output_path && fs.existsSync(wJson.full_output_path), "full task output spilled to disk");
    fs.unlinkSync(wJson.full_output_path);
  }

  // 4. read_file unchanged-read stub + invalidation on write_file
  {
    resetReadFileCache();
    const server = createMacMcpServer("all");
    const reg = server._registeredTools;
    const sampleFile = path.join(tmpDir, "sample.txt");
    const body = Array.from({ length: 40 }, (_, i) => `line ${i + 1}: ${"x".repeat(25)}`).join("\n");
    fs.writeFileSync(sampleFile, body, "utf8");

    const r1 = await reg.read_file.handler({ path: sampleFile }, {});
    const t1 = r1.content[0].text;
    assert.ok(t1.includes("line 1:"), "first read returns full content");

    const r2 = await reg.read_file.handler({ path: sampleFile }, {});
    const t2 = r2.content[0].text;
    assert.ok(t2.includes("[Unchanged since last read]"), `second identical read should return stub, got: ${t2.slice(0, 120)}`);
    assert.ok(t2.length < t1.length / 2, "stub must be much smaller than full content");

    // Different range is NOT stubbed
    const r3 = await reg.read_file.handler({ path: sampleFile, start_line: 10, end_line: 20 }, {});
    assert.ok(r3.content[0].text.includes("10: line 10:"), "different range returns content");

    // Modifying file invalidates stub
    fs.writeFileSync(sampleFile, `${body}\nline 41: new content`, "utf8");
    const r4 = await reg.read_file.handler({ path: sampleFile }, {});
    assert.ok(r4.content[0].text.includes("line 41: new content"), "modified file must return fresh content");
  }

  // 5. read_handoff pagination + find_tools param descriptions + switch_tool_profile quota warning
  {
    const server = createMacMcpServer("coding");
    const reg = server._registeredTools;

    // read_handoff pagination
    const bigHandoff = "# HANDOFF\n" + "detail line\n".repeat(400);
    fs.writeFileSync(path.join(tmpDir, "HANDOFF.md"), bigHandoff, "utf8");
    const h1 = await reg.read_handoff.handler({ workspace_dir: tmpDir, include_plan: false, max_chars: 1000, offset: 0 }, {});
    assert.ok(h1.content[0].text.includes("read_handoff(offset="), "read_handoff must include pagination continuation hint");

    // find_tools includes parameter types and descriptions
    const ft = await reg.find_tools.handler({ query: "read_handoff", include_params: true }, {});
    const ftJson = JSON.parse(ft.content[0].text);
    const match = ftJson.matches.find((m) => m.name === "read_handoff");
    assert.ok(match && Array.isArray(match.params), "find_tools must return params");
    assert.ok(
      match.params.some((p) => p.includes("(number)") && p.includes(":")),
      `find_tools params should include type & description, got: ${JSON.stringify(match.params)}`,
    );

    // switch_tool_profile("all") emits quota_warning
    const sw = await reg.switch_tool_profile.handler({ profile: "all", persist: false }, {});
    const swJson = JSON.parse(sw.content[0].text);
    assert.equal(swJson.ok, true);
    assert.ok(swJson.quota_warning && swJson.quota_warning.includes("QUOTA WARNING"), "switching to 'all' must emit quota_warning");
  }
} finally {
  try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
}

console.log("PASS: tool_budget_hardening.test.js");
