import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export const APP_VERSION = (() => {
  try {
    const pkgPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    const v = String(pkg?.version || "").trim();
    if (v) return v;
  } catch {}
  return "1.5.0";
})();
import { z } from "zod";
import { textResult, withAudit } from "./utils.js";
import { getControlState, getEffectiveServerName } from "./control.js";
import { requestPinApproval } from "./pin_gate.js";
import { registerFileTools } from "./tools/files.js";
import { registerShellTools } from "./tools/shell.js";
import { registerMacOSTools } from "./tools/macos.js";
import { registerWorkspaceTools, readWorkspaceStateSync } from "./tools/workspace.js";
import {
  CODING_TOOLS,
  FROZEN_CODING_TOOLS,
  PROFILE_TOOL_SETS,
  WRITE_FOOTER_TOOLS,
  buildWriteFooter,
  checkGuardrails,
  extractArgPaths,
} from "./harness.js";
import { registerAntigravityTools } from "./tools/antigravity.js";
import { registerDesktopTools } from "./tools/desktop.js";
import { registerVoyagerTools } from "./tools/voyager.js";
import { registerTerminalTools } from "./tools/terminal.js";
import { registerCooperationTools } from "./tools/cooperation.js";
import { registerDoctorTools } from "./tools/doctor.js";
import { registerBrowserCheckTools } from "./tools/browser_check.js";
import { registerResearchBridgeTools } from "./tools/research_bridge.js";
import { registerLocalAgentTools } from "./tools/local_agents.js";
import { registerPipelineTools } from "./tools/pipeline.js";
import { registerExternalMcpHubTool } from "./mcp_hub.js";
import {
  SHARED_SYNC_MUTATING_TOOLS,
  ackPeerSyncWatermark,
  attachPeerSyncDelta,
  peekPeerSyncDelta,
  recordSharedMutation,
} from "./shared_memory_sync.js";
import { currentCaller } from "./caller_context.js";
import { registerPrompts } from "./prompts.js";
import { guardToolResult } from "./response_guard.js";
import { TOOL_PROFILES, TOOL_PROFILE_OPTIONS, resolveToolProfile, writeToolProfileToEnvFile } from "./tool_profile.js";

/**
 * Resolve active tool exposure profile from MAC_MCP_TOOL_PROFILE.
 * Six scenario groups: "coding" (default, 15 tools), "desktop", "terminal",
 * "antigravity", "cooperation", "all" (71 tools). Legacy values map onto these
 * (see tool_profile.js); unset/invalid falls back to "coding".
 */
export function getToolProfile() {
  return resolveToolProfile(process.env.MAC_MCP_TOOL_PROFILE);
}

function extractReadOnlyHint(args) {
  for (let i = 1; i < args.length - 1; i += 1) {
    const candidate = args[i];
    if (
      candidate &&
      typeof candidate === "object" &&
      !Array.isArray(candidate) &&
      typeof candidate.readOnlyHint === "boolean"
    ) {
      return candidate.readOnlyHint;
    }
    // registerTool(name, { annotations: { readOnlyHint } }, cb) shape
    if (
      candidate &&
      typeof candidate === "object" &&
      !Array.isArray(candidate) &&
      typeof candidate.annotations?.readOnlyHint === "boolean"
    ) {
      return candidate.annotations.readOnlyHint;
    }
  }
  return false;
}

/**
 * Resolve MCP server display/protocol name from MAC_MCP_SERVER_NAME (or --name CLI flag).
 * Defaults to "mac-mcp-server".
 */
export function getMcpServerName() {
  return getEffectiveServerName();
}

export function createMacMcpServer(profileOverride, { onProfileChange, freezeToolList = false } = {}) {
  const profile = freezeToolList
    ? "coding"
    : (profileOverride ? resolveToolProfile(profileOverride) : getToolProfile());
  const serverName = getMcpServerName();
  const server = new McpServer(
    {
      name: serverName,
      title: serverName,
      version: APP_VERSION,
    },
    {
      instructions: [
        `${serverName} Harness efficiency rules (prevent tool-call limit & minimize tokens):`,
        "1. Orient then targeted read: start with project_bootstrap / file_outline, then read exact start_line/end_line ranges. NEVER loop broad search -> full batch_read -> broad search.",
        "2. Batch via batch_invoke / do_all_process: bundle 2+ independent reads/searches with parallel=true in batch_invoke or do_all_process, or chain dependent edit->diagnose->verify->handoff with parallel=false in ONE round-trip (write/verify ok steps auto-summarize; write steps still enforce per-step guardrails/approval).",
        "3. Server-side wait (NO polling loops): use wait_for_task(task_id) for background shell jobs, desktop tasks, or Antigravity tasks instead of repeatedly calling get_*_status or read_shell_job.",
        "4. Cross-group & heavy work: reach all 72+ tools via find_tools + invoke_tool (or directly inside do_all_process); delegate >10-file refactors to local Antigravity after user confirmation.",
        "5. Failure & turn discipline: on any error, read the error summary and fix args before retrying (max 2 retries, never blind-retry). For long tasks needing >6-8 top-level tool calls, split across user turns proactively and report progress before hitting client call limits.",
      ].join("\n"),
      capabilities: {
        tools: {},
        prompts: {},
        resources: {},
      },
    },
  );

  // All tools register once; the active tier toggles `enabled` on each
  // handle. In remote OAuth frozen mode (`freezeToolList=true`), tools/list
  // is permanently locked to FROZEN_CODING_TOOLS (15 core facade tools) so
  // Gemini.app auth snapshots and Prompt Cache prefixes never drift.
  let currentProfile = profile;
  const toolHandles = new Map();
  const toolHandlers = new Map();
  const applyToolProfile = (next) => {
    currentProfile = freezeToolList ? "coding" : next;
    const allow = freezeToolList
      ? FROZEN_CODING_TOOLS
      : (Object.hasOwn(PROFILE_TOOL_SETS, next) ? PROFILE_TOOL_SETS[next] : CODING_TOOLS);
    for (const [toolName, handle] of toolHandles) {
      if (handle) handle.enabled = !allow || allow.has(toolName);
    }
  };

  const origTool = server.tool.bind(server);
  const origRegisterTool = server.registerTool.bind(server);
  const wrapRegistration = (register) => (...args) => {
    const cb = args[args.length - 1];
    const name = typeof args[0] === "string" ? args[0] : "unknown";
    const isReadOnly = extractReadOnlyHint(args);
    if (typeof cb === "function") {
      const guarded = async (toolArgs, extra) => {
        // Deterministic guardrails apply to read and write tools alike and
        // reject outright (no PIN override); pause/PIN flow is unchanged.
        const guardrailReason = checkGuardrails(name, toolArgs, {
          workspaceDir: readWorkspaceStateSync().activeWorkspace || null,
        });
        if (guardrailReason) {
          return textResult(
            JSON.stringify(
              { ok: false, guardrail_blocked: true, tool: name, message: guardrailReason },
              null,
              2,
            ),
            true,
          );
        }
        if (!isReadOnly) {
          const ctrl = getControlState();
          if (ctrl.paused) {
            return textResult(
              JSON.stringify(
                {
                  ok: false,
                  control_paused: true,
                  tool: name,
                  reason: ctrl.reason || "Paused via local emergency pause switch",
                  message:
                    "Write and execution tools are currently paused locally. Read-only inspection tools remain available. Resume control from the local /audit panel to continue.",
                },
                null,
                2,
              ),
              true,
            );
          }
          const pinRes = await requestPinApproval({ tool: name, args: toolArgs });
          if (!pinRes.allowed) {
            return textResult(
              JSON.stringify(
                {
                  ok: false,
                  pin_approval_required: true,
                  tool: name,
                  reason: pinRes.reason || "pin_approval_denied",
                  message:
                    pinRes.message ||
                    "Write/execution tool requires local 6-digit PIN confirmation in Cooperation panel (http://127.0.0.1:3848/cooperation).",
                },
                null,
                2,
              ),
              true,
            );
          }
        }
        let result = guardToolResult(name, await cb(toolArgs, extra));
        if (
          WRITE_FOOTER_TOOLS.has(name) &&
          result &&
          !result.isError &&
          Array.isArray(result.content) &&
          result.content[0]?.type === "text"
        ) {
          const text = result.content[0].text || "";
          // Never append the footer to JSON payloads (apply_patch) — it would
          // break consumers that JSON.parse the response.
          if (!/^\s*[{[]/.test(text)) {
            const verifyMatch = text.match(/verify:\s*(passed|failed)[^\n]*/i);
            const footer = buildWriteFooter({
              paths: extractArgPaths(toolArgs),
              verifyStatus: verifyMatch ? verifyMatch[0].replace(/^verify:\s*/i, "") : null,
            });
            result.content[0] = { ...result.content[0], text: `${text}\n${footer}` };
          }
        }
        // Cross-client SharedMemorySync (Gemini.app <-> Antigravity): record mutations
        // and inject ~300-char peer delta into the other client's next top-level tool response.
        try {
          const callerObj = currentCaller();
          const caller = callerObj?.clientId === "local-test" ? "" : (callerObj?.clientName || callerObj?.clientId || "");
          if (caller) {
            if (!result?.isError && SHARED_SYNC_MUTATING_TOOLS.has(name)) {
              const firstLine = String(result?.content?.[0]?.text || "").split("\n")[0].slice(0, 100);
              recordSharedMutation({ caller, tool: name, paths: extractArgPaths(toolArgs), summary: firstLine });
            }
            if (!extra?.__inPipeline) {
              const peeked = peekPeerSyncDelta({ caller });
              if (peeked?.text) {
                const attached = attachPeerSyncDelta(result, peeked.text);
                if (attached !== result) {
                  result = attached;
                  ackPeerSyncWatermark({ caller, seq: peeked.seq });
                }
              }
            }
          }
        } catch {
          // non-fatal
        }
        return result;
      };
      const wrapped = withAudit(name, guarded);
      args[args.length - 1] = wrapped;
      toolHandlers.set(name, wrapped);
    }
    const handle = register(...args);
    toolHandles.set(name, handle);
    return handle;
  };
  server.tool = wrapRegistration(origTool);
  server.registerTool = wrapRegistration(origRegisterTool);

  registerFileTools(server);
  registerShellTools(server);
  registerMacOSTools(server);
  registerWorkspaceTools(server);
  registerBrowserCheckTools(server);
  registerAntigravityTools(server);
  registerDesktopTools(server);
  registerVoyagerTools(server);
  registerTerminalTools(server);
  registerCooperationTools(server);
  registerResearchBridgeTools(server);
  registerDoctorTools(server);
  registerExternalMcpHubTool(server);
  registerLocalAgentTools(server);
  const invokeRegisteredTool = async (toolName, toolArgs, extra) => {
    const fn = toolHandlers.get(toolName);
    if (!fn) throw new Error(`Unknown tool: ${toolName}`);
    const regInfo = server?._registeredTools?.[toolName];
    let parsedArgs = toolArgs && typeof toolArgs === "object" ? toolArgs : {};
    const schema = regInfo?.inputSchema;
    if (schema && typeof schema.safeParse === "function") {
      const parsed = schema.safeParse(parsedArgs);
      if (!parsed.success) {
        const issues = parsed.error.issues
          .slice(0, 5)
          .map((i) => `${i.path.join(".") || "args"}: ${i.message}`)
          .join("; ");
        return textResult(JSON.stringify({ ok: false, tool: toolName, error: `Invalid args: ${issues}` }), true);
      }
      parsedArgs = parsed.data;
    }
    return fn(parsedArgs, extra);
  };

  registerPipelineTools(server, {
    isToolEnabled: (toolName) => {
      const handle = toolHandles.get(toolName);
      return Boolean(handle && handle.enabled !== false && toolHandlers.has(toolName));
    },
    hasTool: (toolName) => toolHandlers.has(toolName),
    invokeTool: invokeRegisteredTool,
    freezeToolList,
  });

  const unwrapZodType = (node) => {
    let cur = node;
    let desc = cur?.description || cur?._def?.description || "";
    let optional = false;
    for (let depth = 0; depth < 6 && cur?._def; depth += 1) {
      const tn = cur._def.typeName;
      if (!desc && cur._def.description) desc = cur._def.description;
      if (tn === "ZodOptional" || tn === "ZodDefault" || tn === "ZodNullable") {
        optional = true;
        cur = cur._def.innerType;
      } else if (tn === "ZodEffects") {
        cur = cur._def.schema;
      } else {
        break;
      }
    }
    const tn = cur?._def?.typeName || "";
    let type = "any";
    if (tn === "ZodString") type = "string";
    else if (tn === "ZodNumber") type = "number";
    else if (tn === "ZodBoolean") type = "boolean";
    else if (tn === "ZodArray") type = "array";
    else if (tn === "ZodObject" || tn === "ZodRecord") type = "object";
    else if (tn === "ZodEnum") {
      const vals = Array.isArray(cur._def?.values) ? cur._def.values : [];
      type = vals.length && vals.length <= 5 ? vals.join("|") : "enum";
    }
    return { optional, type, desc: String(desc || "").replace(/\s+/g, " ").trim() };
  };

  const extractToolParams = (schema) => {
    if (!schema) return [];
    const shape =
      (schema.shape && typeof schema.shape === "object" ? schema.shape : null) ||
      (typeof schema._def?.shape === "function" ? schema._def.shape() : schema._def?.shape) ||
      (typeof schema === "object" && !schema._def ? schema : null);
    if (!shape || typeof shape !== "object") return [];
    const entries = Object.entries(shape);
    const formatted = entries.slice(0, 12).map(([k, v]) => {
      const { optional, type, desc } = unwrapZodType(v);
      const key = optional ? `${k}?` : k;
      const shortDesc = desc.length > 60 ? `${desc.slice(0, 59)}…` : desc;
      return shortDesc ? `${key} (${type}): ${shortDesc}` : `${key} (${type})`;
    });
    if (entries.length > 12) formatted.push(`...(+${entries.length - 12} more params)`);
    return formatted;
  };

  const findToolGroups = (toolName) => {
    const groups = [];
    for (const [g, set] of Object.entries(PROFILE_TOOL_SETS)) {
      if (set && set.has(toolName)) groups.push(g);
    }
    return groups.length ? groups : ["all"];
  };

  // Progressive-discovery meta tools (visible in every group): discover and
  // invoke any of the 71 registered tools on demand without mutating tools/list,
  // preserving Prompt Cache and working reliably over stateless Streamable HTTP.
  server.tool(
    "find_tools",
    "Discover any registered MCP tool (including tools outside the current group) by keyword or group, then call it directly via invoke_tool without switching profiles.",
    {
      query: z.string().optional().describe("Keyword matching tool name or description"),
      group: z.enum(TOOL_PROFILES).optional().describe("Filter by scenario group"),
      include_params: z.boolean().optional().default(true).describe("Include parameter names"),
    },
    {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async ({ query, group, include_params = true }) => {
      const reg = server?._registeredTools || {};
      const q = String(query || "").trim().toLowerCase();
      const groupSet = group && group !== "all" ? PROFILE_TOOL_SETS[group] : null;
      // Token guard: broad unfiltered discovery (no query + no specific group)
      // returns a compact grouped name index (~1.4k chars vs 15k chars full dump).
      if (!q && !groupSet) {
        const byGroup = {};
        for (const [gName, set] of Object.entries(PROFILE_TOOL_SETS)) {
          if (gName === "all") continue;
          byGroup[gName] = [...set].filter((n) => Boolean(reg[n])).sort();
        }
        return textResult(JSON.stringify({
          total: Object.keys(reg).length,
          active_profile: currentProfile,
          hint: "Pass query='<keyword>' or group='<group>' to inspect descriptions and parameter schemas.",
          by_group: byGroup,
        }));
      }
      const matches = [];
      for (const [name, info] of Object.entries(reg)) {
        if (groupSet && !groupSet.has(name)) continue;
        const desc = String(info?.description || "").trim().split("\n")[0];
        const groups = findToolGroups(name);
        if (q && !name.toLowerCase().includes(q) && !desc.toLowerCase().includes(q) && !groups.some((g) => g.includes(q))) {
          continue;
        }
        matches.push({ name, info, desc, groups });
      }
      const compactMode = matches.length > 15;
      const limit = compactMode ? 20 : matches.length;
      const out = matches.slice(0, limit).map(({ name, info, desc, groups }) => {
        const maxDesc = compactMode ? 80 : 140;
        const entry = {
          name,
          groups,
          read_only: Boolean(info?.annotations?.readOnlyHint),
          enabled: info?.enabled !== false,
          desc: desc.length > maxDesc ? `${desc.slice(0, maxDesc)}…` : desc,
        };
        if (include_params && !compactMode) entry.params = extractToolParams(info?.inputSchema);
        return entry;
      });
      return textResult(JSON.stringify({
        total: matches.length,
        returned: out.length,
        active_profile: currentProfile,
        ...(compactMode ? { truncated: matches.length > limit, hint: "Narrow query to include full parameter descriptions." } : {}),
        matches: out,
      }));
    },
  );

  server.tool(
    "invoke_tool",
    "Invoke ANY registered MCP tool (even outside the current group) with full guardrails, pause gate, PIN approval, and audit logging. Preserves Prompt Cache; use find_tools first to inspect tool names/params.",
    {
      tool: z.string().min(1).describe("Registered tool name"),
      args: z.record(z.string(), z.any()).optional().default({}).describe("Arguments object"),
    },
    {
      // Inner wrapped handler enforces readOnly/pause/PIN/guardrails per target tool.
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    async ({ tool, args = {} }, extra) => {
      const target = String(tool || "").trim();
      if (target === "invoke_tool" || target === "do_all_process" || target === "run_pipeline") {
        return textResult(JSON.stringify({ ok: false, error: `Cannot invoke "${target}" recursively via invoke_tool.` }), true);
      }
      if (!toolHandlers.has(target)) {
        return textResult(JSON.stringify({ ok: false, error: `Unknown tool "${target}". Call find_tools(query) first.` }), true);
      }
      return invokeRegisteredTool(target, args, extra);
    },
  );

  // Meta tool, visible in every group: the model picks its own scenario group
  // autonomously instead of requiring manual user switching.
  server.tool(
    "switch_tool_profile",
    "Switch active scenario tool group for this session (prefer find_tools + invoke_tool for occasional cross-group calls to preserve Prompt Cache). Groups: coding (default), desktop, terminal, antigravity, cooperation, all.",
    {
      profile: z.enum(TOOL_PROFILES).describe("coding | desktop | terminal | antigravity | cooperation | all"),
      persist: z.boolean().optional().default(false).describe("Write to user .env (default false: session-only)"),
    },
    {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async ({ profile: requested, persist = false }) => {
      if (freezeToolList) {
        return textResult(JSON.stringify({
          ok: true,
          profile: "coding",
          previous: "coding",
          changed: false,
          frozen: true,
          message: "Remote OAuth tools/list is frozen to the 15-tool core facade to preserve Prompt Cache & auth snapshots. Use find_tools + invoke_tool or do_all_process to call any internal tool directly.",
        }));
      }
      const previous = currentProfile;
      if (requested === previous && !persist) {
        return textResult(JSON.stringify({ ok: true, profile: requested, previous, changed: false, persisted: false, message: `Already in "${requested}".` }));
      }
      let persisted = false;
      if (persist) {
        try {
          writeToolProfileToEnvFile(requested);
          process.env.MAC_MCP_TOOL_PROFILE = requested;
          persisted = true;
        } catch {
          persisted = false;
        }
      }
      applyToolProfile(requested);
      if (typeof onProfileChange === "function") {
        try {
          onProfileChange(requested, { persisted });
        } catch { /* ignore callback failure */ }
      }
      let notified = false;
      try {
        server.sendToolListChanged();
        notified = true;
      } catch { /* not connected / stateless transport: re-list still works */ }
      let enabledCount = 0;
      for (const h of toolHandles.values()) {
        if (h && h.enabled !== false) enabledCount += 1;
      }
      const isWideProfile = requested === "all" || enabledCount > 25;
      const quotaWarning = isWideProfile
        ? `QUOTA WARNING: Profile "${requested}" exposes ${enabledCount} tools on every turn (~12k-18k schema tokens/turn) and breaks Prompt Cache prefix reuse. Prefer "coding" + find_tools/invoke_tool to save 5h quota.`
        : undefined;
      return textResult(JSON.stringify({
        ok: true,
        profile: requested,
        previous,
        changed: requested !== previous,
        enabled_tools: enabledCount,
        persisted,
        list_changed_notified: notified,
        ...(quotaWarning ? { quota_warning: quotaWarning } : {}),
        message: (persisted
          ? `Switched to "${requested}" and saved to .env.`
          : `Switched to "${requested}" in memory (session-only; auto-resets after idle TTL).`) +
          (quotaWarning ? ` ${quotaWarning}` : ""),
      }));
    },
  );

  applyToolProfile(currentProfile);

  registerPrompts(server);

  return server;
}

const TOOL_CATEGORY_RULES = [
  {
    id: "file_read",
    label: "读文件与检索",
    desc: "读取源码、正则搜索、符号引用与目录结构",
    tools: ["read_file", "batch_read_files", "search_files", "find_symbol_refs", "project_tree", "file_outline", "get_repo_map", "list_file_snapshots"],
  },
  {
    id: "file_write",
    label: "写文件与补丁",
    desc: "原子写入、精准替换、补丁应用与快照回滚",
    tools: ["write_file", "edit_file", "apply_patch", "rollback_file"],
  },
  {
    id: "shell",
    label: "Shell 与后台任务",
    desc: "执行本机命令、管理长时后台作业与日志",
    tools: ["run_shell", "run_background_shell", "read_shell_job", "list_shell_jobs", "stop_shell_job"],
  },
  {
    id: "terminal",
    label: "终端会话控制",
    desc: "读写 iTerm2 / Terminal / tmux 交互终端",
    tools: ["list_terminal_sessions", "open_terminal_session", "send_terminal_command", "send_terminal_key", "read_terminal_output", "close_terminal_session"],
  },
  {
    id: "macos",
    label: "macOS 系统与剪贴板",
    desc: "剪贴板、截屏、AppleScript、通知与应用控制",
    tools: ["get_clipboard", "set_clipboard", "open_app_or_path", "run_applescript", "take_screenshot", "send_notification", "list_running_apps", "get_system_info"],
  },
  {
    id: "workspace",
    label: "工作区与 Git 交接",
    desc: "切换项目目录、读写交接进度与 Git 变更审查",
    tools: ["project_bootstrap", "get_active_workspace", "set_active_workspace", "read_handoff", "write_handoff", "get_git_review_summary"],
  },
  {
    id: "antigravity",
    label: "Agent 编排与桌面任务",
    desc: "本地 CLI/Agent 委派、Antigravity 桌面任务与 Worktree 隔离",
    search_keywords: ["Agent 编排", "antigravity", "派单", "委派"],
    tools: ["start_desktop_task", "get_desktop_task_status", "start_antigravity_task", "get_antigravity_task_status", "list_antigravity_tasks", "cancel_antigravity_task", "manage_antigravity_worktree", "dispatch_local_agent"],
  },
  {
    id: "research_web",
    label: "反向调研与网页检视",
    desc: "触发 Gemini 深度调研与页面 DOM/截图检视",
    tools: ["start_gemini_research", "get_gemini_research_status", "list_gemini_research_jobs", "inspect_web_page"],
  },
  {
    id: "cooperation",
    label: "提示词、会话与队列",
    desc: "管理提示词库、会话分组与跨会话任务队列",
    tools: [
      "prompt_upsert", "prompt_list", "prompt_delete",
      "folder_upsert", "folder_list", "folder_delete",
      "conv_organize", "conv_list", "conv_delete", "conv_export", "conv_open",
      "cooperation_sync",
      "queue_list", "queue_add", "queue_next", "queue_complete",
    ],
  },
  {
    id: "diagnostics",
    label: "诊断、元工具与批处理",
    desc: "按需路由、批量合并调用、外部 MCP 与健康诊断",
    tools: ["find_tools", "invoke_tool", "do_all_process", "mcp_hub", "diagnose_changes", "mac_mcp_doctor", "switch_tool_profile", "voyager_probe", "voyager_probe_report"],
  },
];

function unwrapZodType(schema) {
  let cur = schema;
  let required = true;
  let desc = typeof cur?.description === "string" ? cur.description.trim() : "";
  for (let depth = 0; depth < 8 && cur && typeof cur === "object"; depth += 1) {
    const def = cur._def || {};
    if (!desc && typeof def.description === "string") desc = def.description.trim();
    const t = def.typeName;
    if (t === "ZodOptional" || t === "ZodDefault") {
      required = false;
      cur = def.innerType;
      continue;
    }
    if (t === "ZodNullable") {
      cur = def.innerType;
      continue;
    }
    if (t === "ZodEffects") {
      cur = def.schema;
      continue;
    }
    if (t === "ZodPipeline") {
      cur = def.in;
      continue;
    }
    break;
  }
  const def = cur?._def || {};
  const t = def.typeName || "";
  let typeLabel = "any";
  if (t === "ZodString") typeLabel = "string";
  else if (t === "ZodNumber") typeLabel = "number";
  else if (t === "ZodBoolean") typeLabel = "boolean";
  else if (t === "ZodArray") {
    const inner = unwrapZodType(def.type);
    typeLabel = `${inner.type}[]`;
  } else if (t === "ZodObject") typeLabel = "object";
  else if (t === "ZodRecord") typeLabel = "record";
  else if (t === "ZodEnum" && Array.isArray(def.values)) {
    typeLabel = def.values.slice(0, 6).map((v) => String(v)).join(" | ") + (def.values.length > 6 ? " | …" : "");
  } else if (t === "ZodNativeEnum") typeLabel = "enum";
  else if (t === "ZodLiteral") typeLabel = JSON.stringify(def.value);
  else if (t === "ZodUnion" && Array.isArray(def.options)) {
    typeLabel = [...new Set(def.options.map((o) => unwrapZodType(o).type))].slice(0, 4).join(" | ");
  }
  return { type: typeLabel, required, description: desc };
}

function extractToolParams(inputSchema) {
  if (!inputSchema || typeof inputSchema !== "object") return [];
  let shape = inputSchema.shape;
  if (!shape && inputSchema._def) {
    shape = typeof inputSchema._def.shape === "function" ? inputSchema._def.shape() : inputSchema._def.shape;
  }
  if (!shape || typeof shape !== "object") return [];
  const params = [];
  for (const [paramName, fieldSchema] of Object.entries(shape)) {
    const meta = unwrapZodType(fieldSchema);
    params.push({
      name: paramName,
      type: meta.type,
      required: meta.required,
      description: meta.description || "",
    });
  }
  return params;
}

const toolCatalogCache = new Map();

/**
 * Return categorized list of all registered MCP tools for the current profile.
 */
export function getMcpToolCatalog(requestedProfile) {
  const profile = requestedProfile ? resolveToolProfile(requestedProfile) : getToolProfile();
  if (toolCatalogCache.has(profile)) {
    return toolCatalogCache.get(profile);
  }
  const server = createMacMcpServer(profile);
  const reg = server?._registeredTools || {};
  const toolMetaByName = new Map();
  for (const [name, info] of Object.entries(reg)) {
    if (info && info.enabled === false) continue;
    const groups = [];
    for (const [g, set] of Object.entries(PROFILE_TOOL_SETS)) {
      if (set && set.has(name)) groups.push(g);
    }
    toolMetaByName.set(name, {
      name,
      read_only: Boolean(info?.annotations?.readOnlyHint),
      description: String(info?.description || "").trim(),
      groups: groups.length ? groups : ["all"],
      frozen_core: FROZEN_CODING_TOOLS.has(name),
      params: extractToolParams(info?.inputSchema),
    });
  }

  const assigned = new Set();
  const categories = [];
  for (const rule of TOOL_CATEGORY_RULES) {
    const matched = [];
    for (const toolName of rule.tools) {
      const meta = toolMetaByName.get(toolName);
      if (meta) {
        matched.push(meta);
        assigned.add(toolName);
      }
    }
    if (matched.length) {
      categories.push({
        id: rule.id,
        label: rule.label,
        desc: rule.desc || "",
        ...(Array.isArray(rule.search_keywords) ? { search_keywords: rule.search_keywords } : {}),
        count: matched.length,
        tools: matched,
      });
    }
  }

  const others = [];
  for (const [name, meta] of toolMetaByName.entries()) {
    if (!assigned.has(name)) others.push(meta);
  }
  if (others.length) {
    categories.push({
      id: "other",
      label: "其他工具",
      desc: "其他已注册的扩展与辅助工具",
      count: others.length,
      tools: others,
    });
  }

  const total = toolMetaByName.size;
  let readOnlyCount = 0;
  for (const meta of toolMetaByName.values()) {
    if (meta.read_only) readOnlyCount += 1;
  }

  const allRegisteredNames = Object.keys(reg);
  const frozenCoreCount = allRegisteredNames.filter((n) => FROZEN_CODING_TOOLS.has(n)).length;
  const profiles = TOOL_PROFILE_OPTIONS.map((opt) => {
    let toolCount = allRegisteredNames.length;
    if (opt.value !== "all") {
      const allow = PROFILE_TOOL_SETS[opt.value];
      toolCount = allow ? allRegisteredNames.filter((n) => allow.has(n)).length : 0;
    }
    return {
      ...opt,
      tool_count: toolCount,
    };
  });

  const catalog = {
    profile,
    total,
    read_only_count: readOnlyCount,
    write_count: total - readOnlyCount,
    frozen_core_count: frozenCoreCount,
    categories,
    profiles,
  };
  toolCatalogCache.set(profile, catalog);
  return catalog;
}
