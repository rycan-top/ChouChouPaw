import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { homeDir } from "./platform.js";
import { createMacMcpServer } from "./server.js";

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const out = {};
    for (const k of Object.keys(value).sort()) {
      if (value[k] !== undefined) out[k] = canonicalize(value[k]);
    }
    return out;
  }
  return value;
}

function sha256(str) {
  return crypto.createHash("sha256").update(str, "utf8").digest("hex");
}

let cachedFingerprintPromise = null;

function writeSchemaStateAtomic(statePath, obj) {
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const tmp = `${statePath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { encoding: "utf8", mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch {}
  fs.renameSync(tmp, statePath);
}

/**
 * Compute canonical SHA-256 fingerprint (overall + per-tool) of the frozen
 * remote OAuth tools/list contract. Memoized per process since the frozen
 * contract is immutable for a running Node binary.
 */
export async function computeFrozenSchemaFingerprint({ fresh = false } = {}) {
  if (!fresh && cachedFingerprintPromise) return cachedFingerprintPromise;
  const run = (async () => {
    const srv = createMacMcpServer("coding", { freezeToolList: true });
    const [cT, sT] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "schema-lock", version: "1.0.0" });
    try {
      await Promise.all([srv.connect(sT), client.connect(cT)]);
      const { tools = [] } = await client.listTools();
      const sortedTools = [...tools]
        .map((t) =>
          canonicalize({
            name: t.name,
            description: t.description || "",
            inputSchema: t.inputSchema || {},
            annotations: t.annotations || {},
          }),
        )
        .sort((a, b) => a.name.localeCompare(b.name));

      const perTool = {};
      const perToolStructural = {};
      const sortedStructural = sortedTools.map((t) =>
        canonicalize({
          name: t.name,
          inputSchema: t.inputSchema || {},
        }),
      );
      for (const t of sortedTools) {
        perTool[t.name] = sha256(JSON.stringify(t)).slice(0, 16);
      }
      for (const t of sortedStructural) {
        perToolStructural[t.name] = sha256(JSON.stringify(t)).slice(0, 16);
      }
      const overall = sha256(JSON.stringify(sortedTools));
      const structural = sha256(JSON.stringify(sortedStructural));
      return {
        tool_count: sortedTools.length,
        overall_sha256: overall,
        per_tool: perTool,
        structural_sha256: structural,
        per_tool_structural: perToolStructural,
      };
    } finally {
      await client.close().catch(() => {});
      await srv.close().catch(() => {});
    }
  })();
  if (!fresh) {
    cachedFingerprintPromise = run.catch((err) => {
      cachedFingerprintPromise = null;
      throw err;
    });
  }
  return run;
}

export function getSchemaStatePath(overridePath) {
  if (overridePath) return overridePath;
  return (
    process.env.CHOUCHOUPAW_SCHEMA_STATE_PATH?.trim() ||
    path.join(homeDir(), ".chouchoupaw", "mcp_schema_state.json")
  );
}

/**
 * Compare current frozen tools/list hash against last acknowledged runtime hash.
 * - First run: silently writes baseline (`needs_resync: false`).
 * - Same hash: silent (`needs_resync: false`).
 * - Changed hash: marks `needs_resync: true` with exact `changed_tools` list.
 */
export async function checkRuntimeSchemaChange(overridePath) {
  const current = await computeFrozenSchemaFingerprint();
  const statePath = getSchemaStatePath(overridePath);
  let saved = null;
  try {
    saved = JSON.parse(fs.readFileSync(statePath, "utf8"));
  } catch {
    saved = null;
  }

  if (!saved || !saved.acknowledged_sha256) {
    const init = {
      acknowledged_sha256: current.overall_sha256,
      acknowledged_per_tool: current.per_tool,
      acknowledged_structural_sha256: current.structural_sha256,
      acknowledged_per_tool_structural: current.per_tool_structural,
      tool_count: current.tool_count,
      updated_at: new Date().toISOString(),
    };
    try {
      writeSchemaStateAtomic(statePath, init);
    } catch {}
    return {
      ok: true,
      needs_resync: false,
      change_level: "none",
      changed_tools: [],
      added_tools: [],
      removed_tools: [],
      modified_tools: [],
      current_sha256: current.overall_sha256,
      current_structural_sha256: current.structural_sha256,
      tool_count: current.tool_count,
    };
  }

  // Upgrade legacy state file that lacks structural baseline without false-alarming
  if (!saved.acknowledged_structural_sha256) {
    const upgraded = {
      ...saved,
      acknowledged_structural_sha256: current.structural_sha256,
      acknowledged_per_tool_structural: current.per_tool_structural,
    };
    if (saved.acknowledged_sha256 === current.overall_sha256) {
      try { writeSchemaStateAtomic(statePath, upgraded); } catch {}
      return {
        ok: true,
        needs_resync: false,
        change_level: "none",
        changed_tools: [],
        added_tools: [],
        removed_tools: [],
        modified_tools: [],
        current_sha256: current.overall_sha256,
        current_structural_sha256: current.structural_sha256,
        tool_count: current.tool_count,
      };
    }
    saved = upgraded;
  }

  // Tier 1: Structural change (tool names or inputSchema changed) -> requires reconnect banner
  if (saved.acknowledged_structural_sha256 !== current.structural_sha256) {
    const prevStruct = saved.acknowledged_per_tool_structural || {};
    const curStruct = current.per_tool_structural || {};
    const allNames = new Set([...Object.keys(prevStruct), ...Object.keys(curStruct)]);
    const addedTools = [];
    const removedTools = [];
    const modifiedTools = [];
    for (const name of allNames) {
      if (!(name in prevStruct)) addedTools.push(name);
      else if (!(name in curStruct)) removedTools.push(name);
      else if (prevStruct[name] !== curStruct[name]) modifiedTools.push(name);
    }
    addedTools.sort();
    removedTools.sort();
    modifiedTools.sort();
    const changedTools = [...new Set([...addedTools, ...removedTools, ...modifiedTools])].sort();
    return {
      ok: true,
      needs_resync: true,
      change_level: "structural",
      changed_tools: changedTools,
      added_tools: addedTools,
      removed_tools: removedTools,
      modified_tools: modifiedTools,
      current_sha256: current.overall_sha256,
      current_structural_sha256: current.structural_sha256,
      acknowledged_sha256: saved.acknowledged_sha256,
      tool_count: current.tool_count,
    };
  }

  // Tier 2: Description / annotations only change -> silently auto-acknowledge, no banner
  if (saved.acknowledged_sha256 !== current.overall_sha256) {
    const silentNext = {
      ...saved,
      acknowledged_sha256: current.overall_sha256,
      acknowledged_per_tool: current.per_tool,
      acknowledged_structural_sha256: current.structural_sha256,
      acknowledged_per_tool_structural: current.per_tool_structural,
      tool_count: current.tool_count,
      description_updated_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    try {
      writeSchemaStateAtomic(statePath, silentNext);
    } catch {}
    return {
      ok: true,
      needs_resync: false,
      change_level: "description",
      description_notice: "工具说明已更新，无需重连。",
      description_updated_at: silentNext.description_updated_at,
      changed_tools: [],
      added_tools: [],
      removed_tools: [],
      modified_tools: [],
      current_sha256: current.overall_sha256,
      current_structural_sha256: current.structural_sha256,
      tool_count: current.tool_count,
    };
  }

  return {
    ok: true,
    needs_resync: false,
    change_level: "none",
    ...(saved.description_updated_at ? { description_notice: "工具说明已更新，无需重连。", description_updated_at: saved.description_updated_at } : {}),
    changed_tools: [],
    added_tools: [],
    removed_tools: [],
    modified_tools: [],
    current_sha256: current.overall_sha256,
    current_structural_sha256: current.structural_sha256,
    tool_count: current.tool_count,
  };
}

export async function acknowledgeRuntimeSchema(overridePath) {
  const current = await computeFrozenSchemaFingerprint();
  const statePath = getSchemaStatePath(overridePath);
  const next = {
    acknowledged_sha256: current.overall_sha256,
    acknowledged_per_tool: current.per_tool,
    acknowledged_structural_sha256: current.structural_sha256,
    acknowledged_per_tool_structural: current.per_tool_structural,
    tool_count: current.tool_count,
    updated_at: new Date().toISOString(),
  };
  writeSchemaStateAtomic(statePath, next);
  return {
    ok: true,
    needs_resync: false,
    change_level: "none",
    changed_tools: [],
    added_tools: [],
    removed_tools: [],
    modified_tools: [],
    current_sha256: current.overall_sha256,
    current_structural_sha256: current.structural_sha256,
    tool_count: current.tool_count,
  };
}
