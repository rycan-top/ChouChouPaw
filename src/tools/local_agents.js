// Multi-agent dispatch: fact-based detection (only installed agents are
// surfaced), recognition dictionary (CLI + desktop) + optional user custom
// CLI registry, per-agent enable switches (dispatchable channels only),
// current-model parsing from each CLI's config (names only, never secrets),
// quota summary mounted from the providers panel, and unified async job
// lifecycle (spawn -> taskId -> status/wait) covering both CLI process
// groups and Antigravity Desktop CDP tasks.
//
// Internal tool only: registered in the internal registry and reached via
// invoke_tool, so it does not occupy the frozen outer Schema.
import { spawn, execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { distillAndPersistLog } from "../harness.js";
import { getControlState } from "../control.js";
import { requestPinApproval } from "../pin_gate.js";
import { homeDir, resolveGit } from "../platform.js";
import {
  platformBinNames as sharedPlatformBinNames,
  findCliBinary,
  findDesktopBundle,
  scanLocalCliExecutables,
} from "../local_tools_scanner.js";
import { assertPathAllowed, resolvePath, textResult } from "../utils.js";
import { getEffectiveWorkspaceDir } from "./workspace.js";
import { isDesktopCdpEnabled, runStartDesktopTask, runGetDesktopTaskStatus } from "./desktop.js";
import {
  TASK_IMAGES_SCHEMA,
  USER_VERBATIM_SCHEMA,
  stageTaskImages,
  composeTaskPrompt,
} from "./task_attachments.js";

const execFileAsync = promisify(execFile);

// ------------------------------------------------------ recognition dict
// Curated Top-20+ mainstream AI Agents catalog (CLI + Desktop).
// Fact-based detection: only tools actually installed on the machine are
// surfaced in the UI or agent list. Every CLI entry declares how it receives
// prompts and (optionally) native image flags; CLIs without native image flags
// automatically receive staged absolute image paths in the prompt.
// channel: "cli" spawn a CLI subprocess | "cdp" Antigravity Desktop CDP |
// "queue" cooperation queue (Gemini.app) | "none" detect-only, no dispatch.
export const AGENT_DICTIONARY = [
  // ---- Top mainstream CLI agents (20) ----
  {
    id: "agy", label: "Antigravity CLI", kind: "cli", channel: "cli",
    binNames: ["agy"], providerId: "gemini", timeoutMs: 600_000,
    loginCheck: {
      authFiles: [
        ".gemini/antigravity/antigravity_state.pbtxt",
        ".gemini/antigravity/oauth_creds.json",
        ".gemini/antigravity/credentials.json",
        "Library/Application Support/Antigravity/User/globalStorage/state.vscdb",
      ],
      loginCmd: "agy login",
    },
    buildArgs: (prompt) => ["-p", prompt],
  },
  {
    id: "gemini", label: "Gemini CLI", kind: "cli", channel: "cli",
    binNames: ["gemini"], providerId: "gemini", timeoutMs: 180_000,
    modelConfig: { file: ".gemini/settings.json", format: "json" },
    loginCheck: {
      envKeys: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
      authFiles: [".gemini/oauth_creds.json"],
      loginCmd: 'export GEMINI_API_KEY="your-api-key"',
    },
    buildArgs: (prompt, model) => ["-p", prompt, ...(model ? ["-m", model] : [])],
  },
  {
    id: "claude", label: "Claude Code CLI", kind: "cli", channel: "cli",
    binNames: ["claude"], providerId: "anthropic", timeoutMs: 300_000,
    modelConfig: { file: ".claude/settings.json", format: "claude-json" },
    loginCheck: {
      envKeys: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"],
      authFiles: [".claude/.credentials.json", ".config/claude/.credentials.json"],
      loginCmd: "claude login",
    },
    buildArgs: (prompt, model) => ["-p", prompt, ...(model ? ["--model", model] : [])],
  },
  {
    id: "codex", label: "OpenAI Codex CLI", kind: "cli", channel: "cli",
    binNames: ["codex"], providerId: "openai", timeoutMs: 300_000,
    modelConfig: { file: ".codex/config.toml", format: "codex-toml" },
    loginCheck: {
      statusArgs: ["login", "status"],
      envKeys: ["OPENAI_API_KEY"],
      authFiles: [".codex/auth.json"],
      authFilesConclusive: true,
      loginCmd: "codex login",
    },
    buildImageArgs: (imagePaths) => imagePaths.flatMap((p) => ["-i", p]),
    buildArgs: (prompt, model, imagePaths = []) => [
      "exec",
      ...(model ? ["--model", model] : []),
      ...imagePaths.flatMap((p) => ["-i", p]),
      prompt,
    ],
  },
  {
    id: "opencode", label: "OpenCode CLI", kind: "cli", channel: "cli",
    binNames: ["opencode"], providerId: "opencode", timeoutMs: 300_000,
    loginCheck: {
      statusArgs: ["auth", "list"],
      authFiles: [".local/share/opencode/auth.json", ".config/opencode/auth.json", ".opencode/auth.json"],
      authFilesConclusive: true,
      loginCmd: "opencode auth login",
    },
    buildImageArgs: (imagePaths) => imagePaths.flatMap((p) => ["-f", p]),
    buildArgs: (prompt, model, imagePaths = []) => [
      "run",
      ...(model ? ["-m", model] : []),
      ...imagePaths.flatMap((p) => ["-f", p]),
      prompt,
    ],
  },
  {
    id: "command-code", label: "Command Code CLI", kind: "cli", channel: "cli",
    binNames: ["command-code", "commandCode"], unixOnlyBinNames: ["cmd"],
    providerId: "command-code", timeoutMs: 300_000,
    loginCheck: {
      envKeys: ["COMMAND_CODE_API_KEY"],
      authFiles: [".command-code/auth.json", ".command-code/credentials.json", ".config/command-code/auth.json"],
      loginCmd: "command-code login",
    },
    buildArgs: (prompt, model) => ["-p", prompt, ...(model ? ["--model", model] : [])],
  },
  {
    id: "cursor-agent", label: "Cursor CLI", kind: "cli", channel: "cli",
    binNames: ["cursor-agent"], providerId: "cursor", timeoutMs: 300_000,
    loginCheck: {
      statusArgs: ["status"],
      envKeys: ["CURSOR_API_KEY"],
      authFiles: [".cursor/auth.json"],
      loginCmd: "cursor-agent login",
    },
    buildArgs: (prompt, model) => ["-p", prompt, ...(model ? ["--model", model] : [])],
  },
  {
    id: "cline", label: "Cline CLI", kind: "cli", channel: "cli",
    binNames: ["cline"], providerId: null, timeoutMs: 300_000,
    loginCheck: {
      authFiles: [".cline/data/secrets.json", ".cline/auth.json"],
      loginCmd: "cline auth",
    },
    buildArgs: (prompt) => [prompt],
  },
  {
    id: "aider", label: "Aider CLI", kind: "cli", channel: "cli",
    binNames: ["aider"], providerId: null, timeoutMs: 300_000,
    loginCheck: {
      envKeys: ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "DEEPSEEK_API_KEY", "OPENROUTER_API_KEY"],
      authFiles: [".aider.conf.yml"],
    },
    buildImageArgs: (imagePaths) => imagePaths.flatMap((p) => ["--read", p]),
    buildArgs: (prompt, model, imagePaths = []) => [
      "--message", prompt, "--no-auto-commits",
      ...(model ? ["--model", model] : []),
      ...imagePaths.flatMap((p) => ["--read", p]),
    ],
  },
  {
    id: "kimi", label: "Kimi Code CLI", kind: "cli", channel: "cli",
    binNames: ["kimi"], providerId: "kimi-code", timeoutMs: 300_000,
    loginCheck: {
      envKeys: ["KIMI_API_KEY", "KIMI_CODE_API_KEY", "MOONSHOT_API_KEY"],
      authFiles: [".kimi/credentials.json", ".kimi/auth.json", ".config/kimi/credentials.json"],
      loginCmd: "kimi login",
    },
    buildArgs: (prompt, model) => ["-p", prompt, ...(model ? ["--model", model] : [])],
  },
  {
    id: "qwen", label: "Qwen Code CLI", kind: "cli", channel: "cli",
    binNames: ["qwen"], providerId: null, timeoutMs: 300_000,
    loginCheck: {
      envKeys: ["DASHSCOPE_API_KEY", "QWEN_API_KEY", "OPENAI_API_KEY"],
      authFiles: [".qwen/oauth_creds.json", ".qwen/auth.json"],
      loginCmd: "qwen auth login",
    },
    buildArgs: (prompt, model) => ["-p", prompt, ...(model ? ["-m", model] : [])],
  },
  {
    id: "grok", label: "Grok CLI", kind: "cli", channel: "cli",
    binNames: ["grok"], providerId: "xai", timeoutMs: 300_000,
    loginCheck: {
      envKeys: ["XAI_API_KEY", "GROK_API_KEY"],
      authFiles: [".grok/auth.json", ".grok/credentials.json", ".xai/auth.json"],
      loginCmd: "grok login",
    },
    buildArgs: (prompt, model) => ["-p", prompt, ...(model ? ["--model", model] : [])],
  },
  {
    id: "copilot", label: "GitHub Copilot CLI", kind: "cli", channel: "cli",
    binNames: ["copilot"], providerId: "github-copilot", timeoutMs: 300_000,
    loginCheck: {
      authFiles: [".config/github-copilot/hosts.json", ".config/github-copilot/apps.json"],
      loginCmd: "copilot login",
    },
    buildArgs: (prompt) => ["-p", prompt],
  },
  {
    id: "goose", label: "Goose CLI", kind: "cli", channel: "cli",
    binNames: ["goose"], providerId: null, timeoutMs: 300_000,
    loginCheck: {
      authFiles: [".config/goose/config.yaml", ".config/goose/profiles.yaml"],
      loginCmd: "goose configure",
    },
    buildArgs: (prompt) => ["run", "-t", prompt],
  },
  {
    id: "amp", label: "Amp CLI", kind: "cli", channel: "cli",
    binNames: ["amp"], providerId: null, timeoutMs: 300_000,
    loginCheck: {
      envKeys: ["AMP_API_KEY"],
      authFiles: [".local/share/amp/secrets.json", ".config/amp/secrets.json"],
      loginCmd: "amp login",
    },
    buildArgs: (prompt) => ["-x", prompt],
  },
  {
    id: "kiro-cli", label: "Kiro CLI", kind: "cli", channel: "cli",
    binNames: ["kiro-cli"], providerId: "kiro", timeoutMs: 300_000,
    loginCheck: {
      statusArgs: ["whoami"],
      authFiles: [".kiro/auth.json"],
      loginCmd: "kiro-cli login",
    },
    buildArgs: (prompt) => ["chat", "--no-interactive", prompt],
  },
  {
    id: "droid", label: "Factory Droid CLI", kind: "cli", channel: "cli",
    binNames: ["droid"], providerId: null, timeoutMs: 300_000,
    loginCheck: {
      envKeys: ["FACTORY_API_KEY"],
      authFiles: [".factory/auth.json", ".droid/auth.json"],
      loginCmd: "droid login",
    },
    buildArgs: (prompt) => ["exec", prompt],
  },
  {
    id: "dsh", label: "DSH Headless CLI", kind: "cli", channel: "cli",
    binNames: ["dsh"], providerId: "deepseek", timeoutMs: 300_000,
    loginCheck: {
      envKeys: ["DEEPSEEK_API_KEY"],
      authFiles: [".deepseek/auth.json"],
    },
    buildArgs: (prompt) => [prompt],
  },
  {
    id: "zcode-cli", label: "ZCode CLI", kind: "cli", channel: "cli",
    binNames: ["zcode"], providerId: "zhipu", timeoutMs: 300_000,
    loginCheck: {
      authFiles: [".zcode/v2/credentials.json"],
      loginCmd: "zcode login",
    },
    buildArgs: (prompt, model) => ["-p", prompt, ...(model ? ["-m", model] : [])],
  },
  {
    id: "trae-cli", label: "Trae CLI", kind: "cli", channel: "cli",
    binNames: ["traecli"], providerId: null, timeoutMs: 300_000,
    loginCheck: {
      statusArgs: ["login", "status"],
      authFiles: [".trae/cli/secrets/traecli_auth.age", ".trae/cli/auth.json"],
      authFilesConclusive: true,
      loginCmd: "traecli login",
    },
    buildArgs: (prompt) => ["-p", prompt],
  },
  // ---- Top mainstream Desktop agents (20) ----
  {
    id: "antigravity-desktop", label: "Antigravity 桌面版", kind: "desktop", channel: "cdp",
    bundleNames: ["Antigravity.app"], winExePaths: ["Antigravity/Antigravity.exe", "antigravity/Antigravity.exe"],
    providerId: "gemini", timeoutMs: 600_000,
  },
  {
    id: "gemini-app", label: "Gemini 桌面版", kind: "desktop", channel: "queue",
    bundleNames: ["Gemini.app"], providerId: "gemini", timeoutMs: 300_000,
    channelNote: "走合作队列派单",
  },
  {
    id: "claude-desktop", label: "Claude 桌面版", kind: "desktop", channel: "none",
    bundleNames: ["Claude.app"], winExePaths: ["AnthropicClaude/claude.exe", "Claude/Claude.exe"],
    providerId: "anthropic", timeoutMs: 300_000,
    channelNote: "无公开派单通道，仅检测安装",
  },
  {
    id: "chatgpt-desktop", label: "ChatGPT 桌面版", kind: "desktop", channel: "none",
    bundleNames: ["ChatGPT.app"], winExePaths: ["ChatGPT/ChatGPT.exe"],
    providerId: "openai", timeoutMs: 300_000,
    channelNote: "无公开派单通道，仅检测安装",
  },
  {
    id: "codex-desktop", label: "Codex 桌面版", kind: "desktop", channel: "none",
    bundleNames: ["Codex.app"], winExePaths: ["Codex/Codex.exe"],
    providerId: "openai", timeoutMs: 300_000,
    channelNote: "无公开派单通道，仅检测安装",
  },
  {
    id: "cursor", label: "Cursor", kind: "desktop", channel: "none",
    bundleNames: ["Cursor.app"], winExePaths: ["cursor/Cursor.exe", "Cursor/Cursor.exe"],
    providerId: "cursor", timeoutMs: 300_000,
    channelNote: "无公开派单通道，仅检测安装",
  },
  {
    id: "windsurf", label: "Windsurf", kind: "desktop", channel: "none",
    bundleNames: ["Windsurf.app"], winExePaths: ["Windsurf/Windsurf.exe"],
    providerId: "windsurf", timeoutMs: 300_000,
    channelNote: "无公开派单通道，仅检测安装",
  },
  {
    id: "trae", label: "Trae", kind: "desktop", channel: "none",
    bundleNames: ["Trae.app"], winExePaths: ["Trae/Trae.exe"],
    providerId: null, timeoutMs: 300_000,
    channelNote: "无公开派单通道，仅检测安装",
  },
  {
    id: "kiro", label: "Kiro", kind: "desktop", channel: "none",
    bundleNames: ["Kiro.app"], winExePaths: ["Kiro/Kiro.exe"],
    providerId: "kiro", timeoutMs: 300_000,
    channelNote: "无公开派单通道，仅检测安装",
  },
  {
    id: "zed", label: "Zed", kind: "desktop", channel: "none",
    bundleNames: ["Zed.app"], winExePaths: ["Zed/Zed.exe"],
    providerId: null, timeoutMs: 300_000,
    channelNote: "无公开派单通道，仅检测安装",
  },
  {
    id: "muse", label: "Muse", kind: "desktop", channel: "none",
    bundleNames: ["Muse.app"], winExePaths: ["Muse/Muse.exe"],
    providerId: null, timeoutMs: 300_000,
    channelNote: "云端发起入口，非派单目标",
  },
  {
    id: "deepseek-desktop", label: "DeepSeek 桌面版", kind: "desktop", channel: "none",
    bundleNames: ["DeepSeek.app", "DeepSeek Harness.app"], winExePaths: ["DeepSeek/DeepSeek.exe"],
    providerId: "deepseek", timeoutMs: 300_000,
    channelNote: "无公开派单通道，仅检测安装",
  },
  {
    id: "kimi-desktop", label: "Kimi 桌面版", kind: "desktop", channel: "none",
    bundleNames: ["Kimi.app"], winExePaths: ["Kimi/Kimi.exe"],
    providerId: "moonshot", timeoutMs: 300_000,
    channelNote: "无公开派单通道，仅检测安装",
  },
  {
    id: "workbuddy", label: "WorkBuddy AI", kind: "desktop", channel: "none",
    bundleNames: ["WorkBuddy AI.app", "WorkBuddy.app"], winExePaths: ["WorkBuddy AI/WorkBuddy AI.exe", "WorkBuddy/WorkBuddy.exe"],
    providerId: "workbuddy", timeoutMs: 300_000,
    channelNote: "无公开派单通道，仅检测安装",
  },
  {
    id: "zcode", label: "ZCode", kind: "desktop", channel: "none",
    bundleNames: ["ZCode.app"], winExePaths: ["ZCode/ZCode.exe"],
    providerId: "zhipu", timeoutMs: 300_000,
    channelNote: "无公开派单通道，仅检测安装",
  },
  {
    id: "klaus", label: "Klaus", kind: "desktop", channel: "none",
    bundleNames: ["Klaus.app"], winExePaths: ["Klaus/Klaus.exe"],
    providerId: null, timeoutMs: 300_000,
    channelNote: "无公开派单通道，仅检测安装",
  },
  {
    id: "qoder", label: "Qoder", kind: "desktop", channel: "none",
    bundleNames: ["Qoder.app"], winExePaths: ["Qoder/Qoder.exe"],
    providerId: "qoder", timeoutMs: 300_000,
    channelNote: "无公开派单通道，仅检测安装",
  },
  {
    id: "codebuddy", label: "CodeBuddy", kind: "desktop", channel: "none",
    bundleNames: ["CodeBuddy.app"], winExePaths: ["CodeBuddy/CodeBuddy.exe"],
    providerId: null, timeoutMs: 300_000,
    channelNote: "无公开派单通道，仅检测安装",
  },
  {
    id: "cherry-studio", label: "Cherry Studio", kind: "desktop", channel: "none",
    bundleNames: ["Cherry Studio.app"], winExePaths: ["Cherry Studio/Cherry Studio.exe"],
    providerId: null, timeoutMs: 300_000,
    channelNote: "无公开派单通道，仅检测安装",
  },
  {
    id: "lm-studio", label: "LM Studio", kind: "desktop", channel: "none",
    bundleNames: ["LM Studio.app"], winExePaths: ["LM Studio/LM Studio.exe"],
    providerId: null, timeoutMs: 300_000,
    channelNote: "无公开派单通道，仅检测安装",
  },
  {
    id: "ollama-app", label: "Ollama", kind: "desktop", channel: "none",
    bundleNames: ["Ollama.app"], winExePaths: ["Ollama/Ollama.exe"],
    providerId: null, timeoutMs: 300_000,
    channelNote: "无公开派单通道，仅检测安装",
  },
];

// Alias kept for backwards compatibility with existing imports/tests.
export const AGENT_PRESETS = AGENT_DICTIONARY;

// Non-coding CLIs (e.g. Alibaba Bailian `bl`, `gemini-api`): scanned & recognized
// on the quota side, NEVER entered into the coding dispatch list.
export const NON_CODING_QUOTA_CLIS = Object.freeze([
  {
    id: "bl",
    label: "阿里云百炼 CLI (bl)",
    kind: "quota_cli",
    category: "quota",
    binNames: ["bl"],
    providerId: "bailian-plan",
    loginCheck: {
      statusArgs: ["auth", "status"],
      authFiles: [
        ".bailian/auth.json",
        ".bailian/config.json",
        ".bl/auth.json",
        ".bl/config.json",
        ".config/bailian/auth.json",
        ".config/bl/auth.json",
      ],
      authFilesConclusive: true,
      loginCmd: "bl auth login --console",
    },
    note: "非编程 CLI，归额度页识别，不进派单名单",
  },
  {
    id: "gemini-api",
    label: "Gemini API CLI",
    kind: "quota_cli",
    category: "quota",
    binNames: ["gemini-api"],
    providerId: "gemini-api",
    loginCheck: {
      envKeys: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
      authFiles: [
        ".config/gemini-api/config.yaml",
        ".config/gemini-api/config.yml",
        ".config/gemini-api/config.json",
      ],
    },
    note: "API 调用工具，归额度页识别，不进派单名单",
  },
]);

const DICT_BY_ID = new Map(AGENT_DICTIONARY.map((p) => [p.id, p]));
const CUSTOM_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

// Executables that are definitely NOT standalone AI coding CLIs (helpers, shells, build tools).
const NON_AI_CLI_EXCLUDE = new Set([
  "agent", "agent-host", "gork", "gplan", "ssh-agent", "gpg-agent", "git", "gh",
  "node", "npm", "npx", "corepack", "yarn", "pnpm", "bun", "bunx", "deno",
  "python", "python3", "pip", "pip3", "uv", "uvx", "poetry", "conda",
  "ruby", "gem", "go", "cargo", "rustc", "rustup", "java", "javac", "mvn", "gradle",
  "docker", "docker-compose", "kubectl", "helm", "terraform", "aws", "gcloud", "az",
  "brew", "curl", "wget", "jq", "yq", "rg", "fd", "fzf", "bat", "eza", "tree", "htop",
  "vim", "nvim", "nano", "emacs", "code", "subl", "zed", "cursor", "windsurf", "trae",
  "redis-cli", "redis-server", "mysql", "psql", "sqlite3", "mongosh",
  "ffmpeg", "ffprobe", "pandoc", "ngrok", "tailscale", "vue", "vite", "tsc", "eslint",
  "prettier", "webpack", "esbuild", "tsx", "ts-node", "nodemon", "pm2", "serve",
  "uuyc-cli", "picgo", "prlctl", "vboxmanage", "opencode2",
]);

const SUSPECTED_AI_CLI_NAME_RE = /^(?:(?:trae|qoder|codebuddy|workbuddy|lingma|marscode|comate|fitten|doubao|yuanbao|kimi|qwen|minimax|zhipu|glm|deepseek|claude|codex|gemini|opencode|cursor|windsurf|kiro|aider|cline|roo|goose|amp|droid|devin|cody|copilot|tabnine|codeium|augment|supermaven|plandex|mentat|openhands|openclaw|claw|bailian|dashscope|ollama|aichat|sgpt|kilo|kilocode|crush|forge|vibe|pi)(?:[-_]?(?:cli|code|agent|ai|chat|coder|dev))?|[a-z0-9]+[-_](?:ai|agent|coder|llm)[-_]?cli|(?:ai|agent|coder|llm)[-_][a-z0-9]+)$/i;

const KNOWN_AI_CONFIG_STEMS = new Set([
  "trae", "qoder", "codebuddy", "workbuddy", "lingma", "marscode", "comate",
  "kimi", "qwen", "minimax", "zhipu", "glm", "deepseek", "claude", "codex",
  "gemini", "opencode", "cursor", "windsurf", "kiro", "aider", "cline", "roo",
  "goose", "amp", "droid", "factory", "devin", "cody", "copilot", "kilo",
  "kilocode", "openhands", "openclaw", "bailian", "bl", "grok", "xai", "zcode",
]);

function stemCliName(binName) {
  return String(binName || "")
    .trim()
    .toLowerCase()
    .replace(/\.(cmd|exe|bat|sh)$/i, "")
    .replace(/[-_]?(?:cli|agent|code)$/i, "");
}

export function isSuspectedAiCli(binName, configDirs = new Set()) {
  const lower = String(binName || "").trim().toLowerCase();
  if (!lower || lower.length < 2 || lower.length > 48) return false;
  if (NON_AI_CLI_EXCLUDE.has(lower)) return false;
  if (/^(?:com\.|docker-|redis-|pandoc-|prl|vbox|fc-|python\d|node\d|ruby\d)/i.test(lower)) return false;
  if (SUSPECTED_AI_CLI_NAME_RE.test(lower)) return true;
  const stem = stemCliName(lower);
  if (stem && KNOWN_AI_CONFIG_STEMS.has(stem) && configDirs.has(stem)) return true;
  return false;
}

function stripAnsiSimple(s) {
  return String(s || "").replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "");
}

function fileOrNonEmptyDirExists(fullPath) {
  try {
    const st = fs.statSync(fullPath);
    if (st.isFile()) return st.size > 0;
    if (st.isDirectory()) return fs.readdirSync(fullPath).length > 0;
    return false;
  } catch {
    return false;
  }
}

export function parseStatusCommandOutput(rawOut, exitCode) {
  const clean = stripAnsiSimple(rawOut).trim();
  if (!clean && exitCode !== 0) return null;
  if (/token.?expired|session.?expired|expired\s+token|401\s+unauthorized|invalid.?token/i.test(clean)) {
    return {
      status: "expired",
      loggedIn: false,
      badge: "登录已过期",
      method: "status_cmd",
      note: "status 命令提示登录已过期，请重新登录",
    };
  }
  if (/not\s+logged\s+in|not\s+signed\s+in|unauthenticated|no\s+authenticated|logged\s+out|please\s+(?:run\s+.*)?login|未登录|尚未登录|未授权|请先登录/i.test(clean)) {
    return {
      status: "not_logged_in",
      loggedIn: false,
      badge: "未登录",
      method: "status_cmd",
      note: "status 命令提示尚未登录",
    };
  }
  if (exitCode === 0) {
    // Try JSON payload if status outputs JSON
    if (clean.startsWith("{")) {
      try {
        const j = JSON.parse(clean);
        if (j.loggedIn === false || j.authenticated === false || j.logged_in === false) {
          return { status: "not_logged_in", loggedIn: false, badge: "未登录", method: "status_cmd", note: "status 命令返回未登录" };
        }
        if (j.loggedIn === true || j.authenticated === true || j.logged_in === true) {
          return { status: "ok", loggedIn: true, badge: "已登录", method: "status_cmd", note: "已通过 status 命令确认登录" };
        }
      } catch {}
    }
    if (/\b(?:logged\s+in|signed\s+in|authenticated|active\s+account)\b|已登录|登录成功|@[^\s]+\.[a-z]{2,}/i.test(clean)) {
      return {
        status: "ok",
        loggedIn: true,
        badge: "已登录",
        method: "status_cmd",
        note: "已通过 status 命令确认登录",
      };
    }
  }
  return null;
}

/**
 * Check login status for any scanned CLI without ever reading secret contents:
 * 1. If `loginCheck.statusArgs` is defined -> run status command (bounded timeout).
 * 2. Else / if inconclusive -> check `loginCheck.authFiles` existence only + `envKeys`.
 * 3. For unregistered/custom CLIs -> check standard `~/.<stem>/(auth|credentials|token|secrets)` existence only.
 * 4. If still indeterminate -> return `status: "unknown", loggedIn: null, badge: "登录状态未知", canProbe: true`
 *    (NEVER default to logged in or not logged in).
 */
export async function checkCliAuthStatus(
  agentOrSpec,
  {
    home = homeDir(),
    env = process.env,
    runStatusCmd = true,
    execStatusFn = null,
    statusTimeoutMs = 2500,
  } = {},
) {
  const loginCheck = agentOrSpec?.loginCheck
    || DICT_BY_ID.get(agentOrSpec?.id)?.loginCheck
    || NON_CODING_QUOTA_CLIS.find((q) => q.id === agentOrSpec?.id)?.loginCheck
    || null;
  const binary = agentOrSpec?.binary || "";

  // 1. Status command (when available and binary exists)
  if (runStatusCmd && loginCheck?.statusArgs?.length && binary) {
    try {
      let stdout = "";
      let stderr = "";
      let exitCode = 0;
      if (typeof execStatusFn === "function") {
        const res = await execStatusFn(binary, loginCheck.statusArgs, { timeout: statusTimeoutMs });
        stdout = String(res?.stdout || "");
        stderr = String(res?.stderr || "");
        exitCode = Number(res?.exitCode ?? 0);
      } else {
        const isWinShim = process.platform === "win32" && /\.(cmd|bat)$/i.test(binary);
        const cmd = isWinShim ? (process.env.ComSpec || "cmd.exe") : binary;
        const args = isWinShim ? ["/d", "/s", "/c", binary, ...loginCheck.statusArgs] : loginCheck.statusArgs;
        try {
          const r = await execFileAsync(cmd, args, {
            timeout: statusTimeoutMs,
            env: buildChildEnvForBinary(binary, env),
            maxBuffer: 64 * 1024,
          });
          stdout = String(r?.stdout || "");
          stderr = String(r?.stderr || "");
          exitCode = 0;
        } catch (err) {
          stdout = String(err?.stdout || "");
          stderr = String(err?.stderr || "");
          exitCode = Number.isInteger(err?.code) ? err.code : 1;
        }
      }
      const parsed = parseStatusCommandOutput(`${stdout}\n${stderr}`, exitCode);
      if (parsed) return parsed;
    } catch {}
  }

  // 2. Known auth files existence-only check (NEVER reads secret file contents!)
  if (Array.isArray(loginCheck?.authFiles) && loginCheck.authFiles.length) {
    for (const rel of loginCheck.authFiles) {
      const full = path.isAbsolute(rel) ? rel : path.join(home, rel);
      if (fileOrNonEmptyDirExists(full)) {
        return {
          status: "ok",
          loggedIn: true,
          badge: "已登录",
          method: "auth_file",
          note: `检测到本机登录态文件（~/${rel}）`,
        };
      }
    }
  }

  // 3. Environment variable API key check (existence only, never returns value)
  if (Array.isArray(loginCheck?.envKeys) && loginCheck.envKeys.length) {
    for (const key of loginCheck.envKeys) {
      if (env && String(env[key] || "").trim()) {
        return {
          status: "ok",
          loggedIn: true,
          badge: "已配置 Key",
          method: "env_key",
          note: `已检测到环境变量 ${key}`,
        };
      }
    }
  }

  // 4. If dictionary declares authFilesConclusive and none exist -> clearly not logged in
  if (loginCheck?.authFilesConclusive) {
    return {
      status: "not_logged_in",
      loggedIn: false,
      badge: "未登录",
      method: "auth_file_missing",
      note: loginCheck.loginCmd ? `请在终端运行 ${loginCheck.loginCmd} 完成登录` : "未检测到本机登录态文件",
    };
  }

  // 5. Generic existence-only heuristic for custom / unregistered CLIs
  const stem = stemCliName(agentOrSpec?.id || path.basename(binary || ""));
  if (stem && stem.length >= 2) {
    const heuristicFiles = [
      path.join(home, `.${stem}`, "auth.json"),
      path.join(home, `.${stem}`, "credentials.json"),
      path.join(home, `.${stem}`, "token.json"),
      path.join(home, `.${stem}`, "secrets"),
      path.join(home, `.${stem}`, "cli", "secrets"),
      path.join(home, ".config", stem, "auth.json"),
      path.join(home, ".config", stem, "credentials.json"),
    ];
    for (const f of heuristicFiles) {
      if (fileOrNonEmptyDirExists(f)) {
        return {
          status: "ok",
          loggedIn: true,
          badge: "已登录",
          method: "auth_file_heuristic",
          note: `检测到本机登录态文件（${f.replace(home, "~")}）`,
        };
      }
    }
  }

  // 6. Indeterminate -> NEVER default to logged in or not logged in!
  return {
    status: "unknown",
    loggedIn: null,
    badge: "登录状态未知",
    method: "unknown",
    canProbe: true,
    note: "无法自动判断是否已登录，可点击「探活」验证连通性",
  };
}

export function isDispatchableChannel(channel) {
  return channel === "cli" || channel === "cdp";
}

// Existence-only check for Trae CLI auth file (never reads file contents).
export function detectTraeCliAuthStatus({ home = homeDir() } = {}) {
  const authPath = path.join(home, ".trae", "cli", "secrets", "traecli_auth.age");
  let exists = false;
  try {
    exists = fs.existsSync(authPath);
  } catch {
    exists = false;
  }
  if (exists) {
    return {
      status: "ok",
      loggedIn: true,
      badge: "已登录",
      plan: "",
      note: "已检测到本机 Trae CLI 登录态",
    };
  }
  return {
    status: "not_logged_in",
    loggedIn: false,
    badge: "未登录",
    plan: "",
    note: "请在终端运行 traecli login 完成登录",
  };
}

// Candidate binary names filtered by platform: never surface Windows
// .cmd/.exe names on macOS, and vice versa.
export function platformBinNames(preset, platform = process.platform) {
  return sharedPlatformBinNames(preset, platform);
}

function findBinaryWithSource(preset, home, platform, scanOpts) {
  return findCliBinary(preset, { ...(scanOpts || {}), home, platform });
}

function findBundle(preset, home, appRoots = null, platform = process.platform) {
  return findDesktopBundle(preset, { home, appRoots, platform });
}

// ------------------------------------------------- current model parsing
// Read-only, model/provider names only. Secret-bearing fields (auth token,
// api key, base url path/query) are never returned; a base URL contributes
// only its hostname as the routing provider label.
function safeModelName(v) {
  const s = String(v || "").trim();
  if (!s || s.length > 80) return null;
  if (/key|token|secret|password/i.test(s)) return null;
  return s;
}
function providerFromBaseUrl(v) {
  try {
    const host = new URL(String(v)).hostname;
    return host || null;
  } catch {
    return null;
  }
}

export function parseModelConfig(preset, home) {
  const cfg = preset?.modelConfig;
  if (!cfg) return null;
  const file = path.join(home, cfg.file);
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
  try {
    if (cfg.format === "claude-json" || cfg.format === "json") {
      const data = JSON.parse(raw);
      const env = (data && typeof data.env === "object" && data.env) || {};
      const model = safeModelName(data?.model) || safeModelName(env.ANTHROPIC_MODEL)
        || safeModelName(env.ANTHROPIC_DEFAULT_SONNET_MODEL_NAME)
        || safeModelName(env.ANTHROPIC_DEFAULT_SONNET_MODEL);
      const provider = providerFromBaseUrl(env.ANTHROPIC_BASE_URL);
      if (!model && !provider) return null;
      return { model: model || null, provider: provider || null };
    }
    if (cfg.format === "codex-toml") {
      // Only top-level keys (before the first [section]); section bodies
      // can carry env tables with secrets and are never inspected.
      const head = raw.split(/^\s*\[/m)[0];
      const grab = (key) => {
        const m = head.match(new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`, "m"));
        return m ? safeModelName(m[1]) : null;
      };
      const model = grab("model");
      const provider = grab("model_provider");
      if (!model && !provider) return null;
      return { model: model || null, provider: provider || null };
    }
  } catch {
    return null;
  }
  return null;
}

// ------------------------------------------------------------ quota mount
// Reuses the providers panel data (providers.json calibration windows +
// plan). No network calls here; agents without provider data get null.
let quotaLoaderOverride = null;
export function _setQuotaLoaderForTest(fn) { quotaLoaderOverride = fn; }

let desktopRunnerOverride = null;
export function _setDesktopRunnerForTest(runner) { desktopRunnerOverride = runner; }

async function loadQuotaByProvider() {
  if (quotaLoaderOverride) return quotaLoaderOverride();
  try {
    const [{ loadProvidersConfig }, { defaultQuotaEngine, isUnifiedQuotaEngineEnabled }] = await Promise.all([
      import("../cooperation/providers.js"),
      import("../cooperation/quota_model.js"),
    ]);
    const cfg = loadProvidersConfig();
    const out = {};

    // B2 single source of truth: read unified quota records first
    if (isUnifiedQuotaEngineEnabled()) {
      for (const rec of defaultQuotaEngine.getAllCachedRecords()) {
        if (!rec || !rec.providerId) continue;
        // Prefer active account if configured, otherwise first cached record for that provider
        const pCfg = (cfg.providers || []).find((x) => x.id === rec.providerId);
        if (pCfg?.activeAccountId && rec.accountId !== pCfg.activeAccountId && out[rec.providerId]) continue;
        out[rec.providerId] = {
          plan: rec.plan || null,
          windows: Array.isArray(rec.windows) ? rec.windows : [],
          packages: rec.packages || null,
          source: rec.source,
          sourceLabel: rec.sourceLabel,
          status: rec.status,
          updatedAt: rec.updatedAt,
          stale: Boolean(rec.stale),
        };
      }
    }

    // B3: Removed calibration-based & log-estimate fallback; dispatch reads unified records only.
    return out;
  } catch {
    return {};
  }
}

function quotaSummary(preset, quotaByProvider) {
  const effectivePid = preset.id === "gemini-app" ? "gemini-app" : preset.providerId;
  if (!effectivePid) return null;
  const q = quotaByProvider?.[effectivePid];
  if (!q) return null;
  if (q.status === "unavailable" || q.status === "disabled" || q.status === "not_installed" || q.status === "not_logged_in") {
    return { provider: effectivePid, plan: null, windows: [], source: q.source || "unavailable", status: q.status };
  }
  if (!q.plan && !(q.windows || []).length) return null;
  return {
    provider: effectivePid,
    plan: q.plan || null,
    windows: q.windows || [],
    ...(q.source ? { source: q.source } : {}),
    ...(q.status ? { status: q.status } : {}),
    ...(q.updatedAt ? { updatedAt: q.updatedAt } : {}),
  };
}

/**
 * Advisory pre-dispatch quota check (B2 §2.5).
 * - Reads the working agent's unified ledger.
 * - Never blocks dispatch silently and NEVER injects quota into the dispatch prompt.
 * - Unavailable / disabled / missing ledgers return null (no guessing, no blocking).
 */
export function evaluateDispatchQuotaPrecheck(agentId, agents = [], {
  lowRemainingPct = 15,
  lowBalanceThreshold = 1,
} = {}) {
  const target = (agents || []).find((a) => a.id === agentId);
  const q = target?.quota;
  if (!q || !Array.isArray(q.windows) || !q.windows.length) return null;
  if (q.status === "unavailable" || q.status === "disabled" || q.status === "not_installed" || q.status === "not_logged_in") {
    return null;
  }

  let lowReason = "";
  let resetAt = null;
  for (const w of q.windows) {
    if (!w) continue;
    if (w.kind === "balance" && w.remaining !== null && w.remaining !== undefined && Number.isFinite(Number(w.remaining))) {
      if (Number(w.remaining) <= lowBalanceThreshold) {
        lowReason = `${w.label || "余额"}偏低（剩余 ${w.remaining} ${String(w.unit || "").toUpperCase()}）`;
        break;
      }
      continue;
    }
    if (w.usedPercent !== null && w.usedPercent !== undefined && Number.isFinite(Number(w.usedPercent))) {
      const remPct = Math.max(0, Math.round((100 - Number(w.usedPercent)) * 10) / 10);
      if (remPct <= lowRemainingPct) {
        lowReason = `${w.label || "窗口"}仅剩 ${remPct}%`;
        resetAt = w.resetAt || null;
        break;
      }
    }
  }
  if (!lowReason) return null;

  const alternatives = (agents || [])
    .filter((a) => a.id !== agentId && a.dispatchable && a.installed)
    .filter((a) => {
      const aq = a.quota;
      if (!aq || !Array.isArray(aq.windows) || !aq.windows.length) return true;
      return !aq.windows.some((w) => w?.usedPercent !== null && w?.usedPercent !== undefined && (100 - Number(w.usedPercent)) <= lowRemainingPct);
    })
    .map((a) => a.id)
    .slice(0, 3);

  const altHint = alternatives.length ? `，可考虑换用 ${alternatives.join(" / ")}` : "";
  const resetHint = resetAt ? `或等待 ${resetAt} 重置` : "";
  return {
    level: "low",
    provider: q.provider || null,
    reason: lowReason,
    reset_at: resetAt,
    suggested_alternatives: alternatives,
    message: `${target.label || agentId} 当前${lowReason}${altHint}${resetHint}（未拦截，仍按要求派发）。`,
  };
}

// --------------------------------------------------- config & custom CLIs
export function agentsConfigPath() {
  return process.env.GC_LOCAL_AGENTS_CONFIG
    || path.join(homeDir(), ".chouchoupaw", "local-agents.json");
}

export function loadAgentsConfig() {
  try {
    const data = JSON.parse(fs.readFileSync(agentsConfigPath(), "utf8"));
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

function saveAgentsConfig(cfg) {
  const file = agentsConfigPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(cfg, null, 2)}\n`, "utf8");
  fs.renameSync(tmp, file);
  detectCache = null;
}

function normalizeArgsTemplate(input) {
  if (Array.isArray(input) && input.length > 0) {
    const arr = input.map((s) => String(s).trim()).filter(Boolean);
    if (arr.length > 0) return arr;
  }
  if (typeof input === "string" && input.trim()) {
    const arr = input.trim().split(/\s+/).filter(Boolean);
    if (arr.length > 0) return arr;
  }
  return ["{prompt}"];
}

function buildCustomPreset(entry) {
  const tpl = normalizeArgsTemplate(entry.args_template);
  return {
    id: entry.id,
    label: entry.label || entry.id,
    kind: "cli",
    channel: "cli",
    providerId: null,
    timeoutMs: Number(entry.timeout_ms) || 300_000,
    customBinary: entry.binary,
    args_template: tpl,
    buildArgs: (prompt, model) => {
      let replaced = false;
      const out = [];
      for (let i = 0; i < tpl.length; i += 1) {
        const token = tpl[i];
        // Drop paired flag + {model} when model is omitted (e.g. ["--model", "{model}"])
        if (!model && token.startsWith("-") && tpl[i + 1] === "{model}") {
          i += 1;
          continue;
        }
        if (token === "{model}") {
          if (model) out.push(model);
          continue;
        }
        if (token.includes("{prompt}")) {
          replaced = true;
          out.push(token.replaceAll("{prompt}", prompt));
        } else {
          out.push(token);
        }
      }
      if (!replaced) out.push(prompt);
      return out;
    },
  };
}

function getAllEntries(cfg) {
  const map = new Map(DICT_BY_ID);
  const custom = cfg?.customAgents && typeof cfg.customAgents === "object" ? cfg.customAgents : {};
  for (const [id, raw] of Object.entries(custom)) {
    if (!raw || typeof raw !== "object" || !raw.binary) continue;
    if (map.has(id)) continue; // dictionary ids take precedence
    map.set(id, buildCustomPreset({ ...raw, id }));
  }
  return map;
}

function parseCommandTokens(raw) {
  const s = String(raw || "").trim();
  if (!s) return [];
  const out = [];
  let cur = "";
  let quote = "";
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quote) {
      if (ch === quote) quote = "";
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) { out.push(cur); cur = ""; }
    } else {
      cur += ch;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export function upsertCustomAgent({ id, label, command, binary, args_template, timeout_ms } = {}, scanOpts) {
  const rawInput = String(binary || command || "").trim();
  if (!rawInput) throw new Error("请输入命令名或可执行路径，例如 kimi 或 my-cli -p");

  let binToken = rawInput;
  let inlineArgs = [];
  let isDirectExec = false;
  if (rawInput.includes("/") || rawInput.includes("\\") || rawInput.startsWith("~")) {
    try {
      fs.accessSync(resolvePath(rawInput), fs.constants.X_OK);
      isDirectExec = true;
    } catch {}
  }
  if (!isDirectExec) {
    const tokens = parseCommandTokens(rawInput);
    binToken = tokens[0] || "";
    inlineArgs = tokens.slice(1);
  }
  if (!binToken) throw new Error("请输入命令名或可执行路径");

  let cleanBin = "";
  if (binToken.includes("/") || binToken.includes("\\") || binToken.startsWith("~")) {
    cleanBin = resolvePath(binToken);
    try {
      fs.accessSync(cleanBin, fs.constants.X_OK);
    } catch {
      throw new Error(`可执行文件不存在或无执行权限：${cleanBin}`);
    }
  } else {
    const found = findBinaryWithSource({ binNames: [binToken] }, scanOpts?.home || homeDir(), scanOpts?.platform || process.platform, scanOpts);
    if (!found?.binary) {
      throw new Error(`未在 PATH 或常用目录中找到命令「${binToken}」，请确认已安装或填完整路径`);
    }
    cleanBin = found.binary;
  }

  let cleanId = String(id || "").trim().toLowerCase();
  if (!cleanId) {
    const base = path.basename(cleanBin).replace(/\.(cmd|exe|bat|sh)$/i, "").toLowerCase();
    cleanId = base.replace(/[^a-z0-9_-]+/g, "-").replace(/^[^a-z0-9]+|-+$/g, "").slice(0, 32) || "custom-cli";
    if (DICT_BY_ID.has(cleanId)) cleanId = `${cleanId}-custom`;
  }
  if (!CUSTOM_ID_RE.test(cleanId)) {
    throw new Error("id 格式无效：仅允许小写字母、数字、- 和 _，且以字母或数字开头");
  }
  if (DICT_BY_ID.has(cleanId)) {
    throw new Error(`id '${cleanId}' 与内置识别词典重名，请换一个自定义名称`);
  }

  const hasExplicitArgs = Array.isArray(args_template)
    ? args_template.length > 0
    : Boolean(String(args_template || "").trim());
  const tpl = normalizeArgsTemplate(hasExplicitArgs ? args_template : (inlineArgs.length ? inlineArgs : undefined));
  const cfg = loadAgentsConfig();
  cfg.customAgents = cfg.customAgents || {};
  cfg.customAgents[cleanId] = {
    id: cleanId,
    label: String(label || cleanId).trim().slice(0, 48) || cleanId,
    binary: cleanBin,
    args_template: tpl,
    timeout_ms: Number.isFinite(Number(timeout_ms)) ? Math.min(Math.max(Number(timeout_ms), 5_000), 900_000) : 300_000,
  };
  cfg.agents = cfg.agents || {};
  if (typeof cfg.agents[cleanId]?.enabled !== "boolean") {
    cfg.agents[cleanId] = { ...(cfg.agents[cleanId] || {}), enabled: true };
  }
  saveAgentsConfig(cfg);
  return cfg.customAgents[cleanId];
}

export function removeCustomAgent(id) {
  const cleanId = String(id || "").trim();
  const cfg = loadAgentsConfig();
  if (!cfg.customAgents || !cfg.customAgents[cleanId]) {
    throw new Error(`未找到自定义智能体：${cleanId}`);
  }
  delete cfg.customAgents[cleanId];
  if (cfg.agents && cfg.agents[cleanId]) delete cfg.agents[cleanId];
  saveAgentsConfig(cfg);
  return true;
}

export function setAgentEnabled(id, enabled) {
  const cfg = loadAgentsConfig();
  const entry = getAllEntries(cfg).get(id);
  if (!entry) throw new Error(`unknown agent: ${id}`);
  if (!isDispatchableChannel(entry.channel)) {
    throw new Error(`${entry.label} 暂不支持直接派单（channel=${entry.channel}），无需开关`);
  }
  cfg.agents = cfg.agents || {};
  cfg.agents[id] = { ...(cfg.agents[id] || {}), enabled: Boolean(enabled) };
  saveAgentsConfig(cfg);
  if (detectCache && Array.isArray(detectCache.agents)) {
    const hit = detectCache.agents.find((a) => a.id === id);
    if (hit) hit.enabled = cfg.agents[id].enabled;
  }
  return cfg.agents[id].enabled;
}

function defaultEnabled(channel) {
  // Way A: every detected dispatchable CLI/desktop channel (including nvm_fallback)
  // defaults ON so users do not have to toggle them manually; dispatch still
  // requires explicit user_confirmed=true before running any task.
  return isDispatchableChannel(channel);
}

function isEnabled(entry, source, cfg) {
  if (!isDispatchableChannel(entry.channel)) return false;
  const explicit = cfg?.agents?.[entry.id]?.enabled;
  if (typeof explicit === "boolean") return explicit;
  return defaultEnabled(entry.channel, source);
}

// --------------------------------------------------------------- detection
const DETECT_TTL_MS = 5 * 60 * 1000;
let detectCache = null; // { at, agents, quotaOnlyClis }

export function clearDetectAgentsCache() {
  detectCache = null;
}

export async function detectQuotaOnlyClis({
  home = homeDir(),
  platform = process.platform,
  envPath = process.env.PATH,
  systemDirs = null,
  env = process.env,
  runStatusCmd = true,
  execStatusFn = null,
} = {}) {
  const scanOpts = { envPath, systemDirs, env };
  const found = [];
  for (const spec of NON_CODING_QUOTA_CLIS) {
    const hit = findBinaryWithSource(spec, home, platform, scanOpts);
    if (!hit?.binary) continue;
    const authStatus = await checkCliAuthStatus({ ...spec, binary: hit.binary }, {
      home,
      env,
      runStatusCmd,
      execStatusFn,
    });
    found.push({
      id: spec.id,
      label: spec.label,
      kind: spec.kind,
      category: spec.category,
      provider_id: spec.providerId || null,
      installed: true,
      binary: hit.binary,
      source: hit.source,
      note: spec.note,
      auth_status: authStatus,
    });
  }
  return found;
}

export async function detectAgents({
  force = false,
  home = homeDir(),
  platform = process.platform,
  envPath = process.env.PATH,
  systemDirs = null,
  appRoots = null,
  env = process.env,
  runStatusCmd = false,
  execStatusFn = null,
} = {}) {
  if (!force && detectCache && Date.now() - detectCache.at < DETECT_TTL_MS) {
    return detectCache.agents;
  }
  const scanOpts = { envPath, systemDirs, env };
  const effectiveAppRoots = appRoots || (platform === "win32" ? null : ["/Applications", path.join(home, "Applications")]);
  const cfg = loadAgentsConfig();
  const quotaByProvider = await loadQuotaByProvider();
  const discovered = [];
  const claimedBinNames = new Set();
  const claimedRealpaths = new Set();

  const claimBinary = (binPath, names = []) => {
    for (const n of names) {
      if (n) claimedBinNames.add(String(n).toLowerCase());
    }
    if (binPath) {
      claimedBinNames.add(path.basename(binPath).replace(/\.(cmd|exe|bat)$/i, "").toLowerCase());
      try { claimedRealpaths.add(fs.realpathSync(binPath)); } catch { claimedRealpaths.add(binPath); }
    }
  };

  // Claim non-coding quota CLI names/paths so they are NEVER misclassified as unregistered coding CLIs
  for (const qSpec of NON_CODING_QUOTA_CLIS) {
    for (const n of platformBinNames(qSpec, platform)) {
      claimedBinNames.add(n.replace(/\.(cmd|exe|bat)$/i, "").toLowerCase());
    }
    const qHit = findBinaryWithSource(qSpec, home, platform, scanOpts);
    if (qHit?.binary) claimBinary(qHit.binary, qSpec.binNames);
  }

  AGENT_DICTIONARY.forEach((preset, index) => {
    let binary = null;
    let bundle = null;
    let source = null;
    if (preset.kind === "cli") {
      const hit = findBinaryWithSource(preset, home, platform, scanOpts);
      if (hit) {
        binary = hit.binary;
        source = hit.source;
        claimBinary(binary, [...(preset.binNames || []), ...(preset.unixOnlyBinNames || [])]);
      }
    } else {
      bundle = findBundle(preset, home, effectiveAppRoots, platform);
      if (bundle) source = "app_bundle";
    }
    if (!binary && !bundle) return; // fact-only: never emit uninstalled entries

    const modelInfo = parseModelConfig(preset, home);
    const dispatchable = isDispatchableChannel(preset.channel);
    discovered.push({
      id: preset.id,
      label: preset.label,
      kind: preset.kind,
      channel: preset.channel,
      dispatchable,
      registered: true,
      registration_status: "registered",
      channel_note: preset.channelNote || null,
      source,
      installed: true,
      binary,
      bundle,
      enabled: isEnabled(preset, source, cfg),
      model: modelInfo?.model || null,
      model_provider: modelInfo?.provider || null,
      quota: quotaSummary(preset, quotaByProvider),
      _tier: dispatchable ? (source === "nvm_fallback" ? 1 : 0) : 2,
      _order: index,
    });
  });

  // Append user-registered custom CLIs that still exist on disk
  const custom = cfg?.customAgents && typeof cfg.customAgents === "object" ? cfg.customAgents : {};
  const customAccessMode = platform === "win32" ? fs.constants.F_OK : fs.constants.X_OK;
  let customIdx = 0;
  for (const [id, raw] of Object.entries(custom)) {
    if (!raw || !raw.binary || DICT_BY_ID.has(id)) continue;
    try {
      fs.accessSync(raw.binary, customAccessMode);
    } catch {
      continue;
    }
    claimBinary(raw.binary, [id]);
    const preset = buildCustomPreset({ ...raw, id });
    discovered.push({
      id: preset.id,
      label: preset.label,
      kind: "cli",
      channel: "cli",
      dispatchable: true,
      registered: true,
      registration_status: "custom",
      channel_note: null,
      source: "custom",
      installed: true,
      binary: raw.binary,
      bundle: null,
      args_template: preset.args_template,
      enabled: isEnabled(preset, "custom", cfg),
      model: null,
      model_provider: null,
      quota: null,
      _tier: 0,
      _order: 1000 + customIdx++,
    });
  }

  // Fact-based directory scan: surface suspected AI CLIs outside the dictionary as "已发现·未登记"
  const scanned = scanLocalCliExecutables({ home, platform, envPath, systemDirs, env });
  let unregIdx = 0;
  for (const exe of scanned.executables) {
    const lowerName = exe.name.toLowerCase();
    if (claimedBinNames.has(lowerName) || claimedRealpaths.has(exe.realpath)) continue;
    if (!isSuspectedAiCli(lowerName, scanned.configDirs)) continue;
    claimBinary(exe.binary, [lowerName]);
    const cleanId = lowerName.replace(/[^a-z0-9_-]+/g, "-").replace(/^[^a-z0-9]+|-+$/g, "").slice(0, 32) || `cli-${unregIdx}`;
    if (discovered.some((d) => d.id === cleanId)) continue;
    const stem = stemCliName(lowerName);
    const hasConfigTrace = Boolean(stem && scanned.configDirs.has(stem));
    discovered.push({
      id: cleanId,
      label: exe.name,
      kind: "cli",
      channel: "unregistered",
      dispatchable: false,
      registered: false,
      registration_status: "unregistered",
      channel_note: "已发现·未登记，登记后可派单",
      source: "discovered_unregistered",
      installed: true,
      binary: exe.binary,
      bundle: null,
      config_trace: hasConfigTrace ? `~/.${stem}` : null,
      enabled: false,
      model: null,
      model_provider: null,
      quota: null,
      _tier: 1,
      _order: 2000 + unregIdx++,
    });
  }

  // Check login status for every scanned CLI (parallel, bounded timeout)
  const cliItems = discovered.filter((a) => a.kind === "cli" && a.binary);
  await Promise.all(cliItems.map(async (item) => {
    item.auth_status = await checkCliAuthStatus(item, {
      home,
      env,
      runStatusCmd,
      execStatusFn,
    });
  }));

  // Primary dispatchable first -> nvm_fallback / unregistered -> detect-only/queue desktop apps
  discovered.sort((a, b) => (a._tier - b._tier) || (a._order - b._order));
  for (const a of discovered) {
    delete a._tier;
    delete a._order;
  }
  detectCache = { at: Date.now(), agents: discovered };
  return discovered;
}

const CLI_INSTALL_GUIDES = Object.freeze({
  "chatgpt-desktop": {
    cliName: "Codex CLI",
    note: "建议安装 Codex CLI，装好才能派单",
    prompt: "请帮我在本机安装并配置 OpenAI Codex CLI：\n1. 安装命令：npm install -g @openai/codex\n2. 登录步骤：运行 codex login 完成浏览器授权\n3. 验证命令：运行 codex --version 并确认返回版本号",
  },
  "codex-desktop": {
    cliName: "Codex CLI",
    note: "建议安装 Codex CLI，装好才能派单",
    prompt: "请帮我在本机安装并配置 OpenAI Codex CLI：\n1. 安装命令：npm install -g @openai/codex\n2. 登录步骤：运行 codex login 完成浏览器授权\n3. 验证命令：运行 codex --version 并确认返回版本号",
  },
  "claude-desktop": {
    cliName: "Claude Code CLI",
    note: "建议安装 CLI，装好才能派单",
    prompt: "请帮我在本机安装并配置 Claude Code CLI：\n1. 安装命令：npm install -g @anthropic-ai/claude-code\n2. 登录步骤：运行 claude login 完成账号登录\n3. 验证命令：运行 claude --version 确认安装成功",
  },
  cursor: {
    cliName: "Cursor CLI",
    note: "建议安装 CLI，装好才能派单",
    prompt: "请帮我在本机安装并配置 Cursor CLI：\n1. 安装命令：curl https://cursor.com/install -fsS | bash\n2. 登录步骤：运行 cursor-agent login 完成登录\n3. 验证命令：运行 cursor-agent --version 确认可用",
  },
  zcode: {
    cliName: "ZCode CLI",
    note: "建议安装 CLI，装好才能派单",
    prompt: "请帮我在本机安装并配置 ZCode CLI（智谱）：\n1. 在 ZCode 桌面版设置中开启「安装命令行工具 (zcode)」或按官方文档安装 zcode CLI\n2. 登录步骤：确认 ZCode 已登录智谱账号或运行 zcode login\n3. 验证命令：运行 which zcode && zcode --version 确认命令可用",
  },
  "kimi-desktop": {
    cliName: "Kimi Code CLI",
    note: "建议安装 CLI，装好才能派单",
    prompt: "请帮我在本机安装并配置 Kimi Code CLI：\n1. 安装命令：按官方文档安装 kimi CLI（pip/uv tool install kimi-cli）\n2. 登录步骤：运行 kimi login 完成登录\n3. 验证命令：运行 kimi --version 确认可用",
  },
  kiro: {
    cliName: "Kiro CLI",
    note: "建议安装 CLI，装好才能派单",
    prompt: "请帮我在本机安装并配置 Kiro CLI：\n1. 安装命令：brew install kiro-cli（或按 Kiro 官网安装）\n2. 登录步骤：运行 kiro-cli login 完成登录\n3. 验证命令：运行 kiro-cli --version 确认可用",
  },
  trae: {
    cliName: "Trae CLI",
    note: "建议安装 Trae CLI（traecli），装好才能派单",
    prompt: "请帮我在本机安装并配置 Trae CLI（traecli）：\n1. 按 Trae 官方文档安装 traecli 命令行工具\n2. 登录步骤：运行 traecli login 完成登录\n3. 验证命令：运行 which traecli && traecli --version 确认可用",
  },
  workbuddy: {
    cliName: "",
    note: "只能看额度，暂不支持派单",
    prompt: "",
  },
});

export function buildInstallGuideForAgent(agent) {
  if (!agent) return { note: "建议安装 CLI，装好才能派单", prompt: "" };
  if (agent.id === "workbuddy" || agent.provider_id === "workbuddy") {
    return CLI_INSTALL_GUIDES.workbuddy;
  }
  const preset = CLI_INSTALL_GUIDES[agent.id];
  if (preset) return preset;
  const name = agent.label || agent.id;
  return {
    cliName: `${name} CLI`,
    note: "建议安装 CLI，装好才能派单",
    prompt: `请帮我查一下 ${name} 是否有官方命令行工具（CLI）：\n1. 给出官方安装命令并帮我安装\n2. 引导我完成本机登录\n3. 运行 --version 或 which 命令验证安装成功`,
  };
}

// Display grouping (magpie-style, fact-only):
// Preserves legacy `pinned`/`folded` arrays AND adds 2 semantic groups:
//   - dispatchable (已就绪): installed CLI/CDP/Queue agents ready to dispatch
//   - install_cli (待补齐): desktop Apps without CLI or CLI not logged in
//   模型 API 不进派单清单；可派单通道（cli/cdp/queue）全部保留，仅对同厂商已有 CLI 的纯检测桌面壳（channel==="none"）去重。
export function displayGroups(agents, modelApiItems = []) {
  const allInstalled = agents.filter((a) => a.installed);
  const isCallableChannel = (x) => x.channel === "cli" || x.channel === "cdp" || x.channel === "queue" || x.channel === "unregistered";
  const providersWithCli = new Set(
    allInstalled
      .filter((a) => a.channel === "cli" || a.kind === "cli")
      .flatMap((a) => {
        const k = String(a.provider_id || a.providerId || a.id || "");
        return a.id === "trae-cli" ? [k, "trae"] : [k];
      })
  );
  const seenNonCallableProvider = new Set();
  const installed = [];
  for (const a of allInstalled) {
    if (isCallableChannel(a)) {
      installed.push(a);
      continue;
    }
    const key = String(a.provider_id || a.providerId || a.id || "");
    if (providersWithCli.has(key)) continue;
    if (seenNonCallableProvider.has(key)) continue;
    seenNonCallableProvider.add(key);
    installed.push(a);
  }
  const dispatchable = [];
  const unregistered = [];
  const install_cli = [];
  for (const a of installed) {
    if (a.channel === "unregistered" || a.registration_status === "unregistered") {
      unregistered.push({
        ...a,
        group: "unregistered",
        next_step: "已发现·未登记，登记后可派单",
      });
      continue;
    }
    const isQueue = a.channel === "queue";
    const isDisp = a.dispatchable !== undefined ? Boolean(a.dispatchable) : (a.channel === "cli" || a.channel === "cdp");
    const loggedInExplicitFalse = a.auth_status && a.auth_status.loggedIn === false;
    if (isQueue) {
      dispatchable.push({
        ...a,
        group: "dispatchable",
        next_step: a.channel_note || "走合作队列派单",
      });
    } else if (isDisp && !loggedInExplicitFalse) {
      dispatchable.push({
        ...a,
        group: "dispatchable",
        next_step: a.enabled ? "已开启，可直接派单" : "可直接派单",
      });
    } else if (isDisp && loggedInExplicitFalse) {
      // Keep installed CLI visible in dispatchable (with login CTA) rather than hiding as "need to install CLI"
      dispatchable.push({
        ...a,
        group: "dispatchable",
        next_step: "去原工具登录后自动可用",
      });
    } else {
      const guide = buildInstallGuideForAgent(a);
      install_cli.push({
        ...a,
        group: "install_cli",
        next_step: guide.note,
        install_prompt: guide.prompt || "",
      });
    }
  }
  // 模型 API 不进派单清单（只在额度管理出现），此处不再生成 model_api 组。
  return {
    pinned: installed.slice(0, 2).map((a) => a.id),
    folded: installed.slice(2).map((a) => a.id),
    groups: {
      dispatchable,
      unregistered,
      install_cli,
    },
  };
}

export async function listAgentsView({ force = false, runStatusCmd = true } = {}) {
  const [agents, quotaOnlyClis] = await Promise.all([
    detectAgents({ force, runStatusCmd }),
    detectQuotaOnlyClis({ runStatusCmd }),
  ]);
  return {
    ok: true,
    agents,
    quota_only_clis: quotaOnlyClis,
    display: displayGroups(agents),
    detected_at: new Date(detectCache?.at || Date.now()).toISOString(),
    cache_ttl_ms: DETECT_TTL_MS,
  };
}

// ------------------------------------------------------------ async jobs
export function agentTasksDir() {
  return process.env.GC_LOCAL_AGENT_TASKS_DIR
    || path.join(homeDir(), ".chouchoupaw", "agent-tasks");
}

const jobs = new Map(); // taskId -> job (in-memory; meta persisted to disk)

function persistJob(job) {
  try {
    const dir = path.join(agentTasksDir(), job.task_id);
    fs.mkdirSync(dir, { recursive: true });
    const { child, waiters, ...meta } = job;
    fs.writeFileSync(path.join(dir, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`, "utf8");
  } catch {}
}

function publicJob(job) {
  if (!job) return null;
  const { child, waiters, ...rest } = job;
  return rest;
}

function readPersistedMeta(taskId) {
  try {
    return JSON.parse(fs.readFileSync(path.join(agentTasksDir(), taskId, "meta.json"), "utf8"));
  } catch {
    return null;
  }
}

export function getAgentTask(taskId) {
  const job = jobs.get(taskId);
  if (job) return publicJob(job);
  const meta = readPersistedMeta(taskId);
  if (!meta) return null;
  if (meta.channel === "cli" && meta.status === "running") {
    return { ...meta, status: "stale", note: "App 重启后进程已不在，任务结果不可查" };
  }
  return meta;
}

async function resolveCdpTaskStatus(meta) {
  const getStatus = desktopRunnerOverride?.getStatus || runGetDesktopTaskStatus;
  const desktop = await getStatus({
    task_id: meta.desktop_task_id || meta.task_id,
    conversation_id: meta.conversation_id || null,
  });
  const rawStatus = String(desktop?.status || "").toLowerCase();
  const isRunning = Boolean(desktop?.is_generating) || rawStatus === "running" || rawStatus === "in_progress" || rawStatus === "pending";
  let status;
  if (isRunning) {
    status = "running";
  } else if (rawStatus === "cancelled" || rawStatus === "canceled" || rawStatus === "stopped") {
    status = "cancelled";
  } else if (rawStatus === "failed" || rawStatus === "error" || desktop?.error) {
    status = "failed";
  } else if (rawStatus === "unknown") {
    status = "unknown";
  } else {
    status = "completed";
  }
  const updated = {
    ...meta,
    status,
    conversation_id: desktop?.conversation_id || meta.conversation_id || null,
    output: desktop?.response || meta.output || "",
    error: desktop?.error || null,
    finished_at: status === "running" ? null : (meta.finished_at || new Date().toISOString()),
    desktop,
  };
  const live = jobs.get(meta.task_id);
  if (live) Object.assign(live, updated);
  persistJob(updated);
  return publicJob(updated);
}

export async function getAgentTaskStatus(taskId) {
  const current = getAgentTask(taskId);
  if (current && current.channel === "cdp") {
    return resolveCdpTaskStatus(current);
  }
  if (current) return current;
  // Allow querying a raw Antigravity Desktop task_id directly if passed
  try {
    const getStatus = desktopRunnerOverride?.getStatus || runGetDesktopTaskStatus;
    const desktop = await getStatus({ task_id: taskId });
    if (desktop) {
      const isRunning = Boolean(desktop.is_generating) || String(desktop.status || "").toLowerCase() === "running";
      return {
        task_id: desktop.task_id || taskId,
        agent: "antigravity-desktop",
        channel: "cdp",
        status: isRunning ? "running" : (desktop.error ? "failed" : "completed"),
        output: desktop.response || "",
        error: desktop.error || null,
        desktop,
      };
    }
  } catch {}
  return null;
}

export async function waitAgentTask(taskId, timeoutMs = 120_000) {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  for (;;) {
    const job = jobs.get(taskId);
    const meta = job || readPersistedMeta(taskId);
    if (meta?.channel === "cdp") {
      const snap = await resolveCdpTaskStatus(meta);
      if (snap.status !== "running") return snap;
      const remain = deadline - Date.now();
      if (remain <= 0) return snap;
      await new Promise((r) => setTimeout(r, Math.min(remain, 1500)));
      continue;
    }
    if (!job) return getAgentTaskStatus(taskId);
    if (job.status !== "running") return publicJob(job);
    const remain = deadline - Date.now();
    if (remain <= 0) return publicJob(job);
    await new Promise((resolve) => {
      const wake = () => { clearTimeout(timer); resolve(); };
      const timer = setTimeout(() => {
        const idx = job.waiters.indexOf(wake);
        if (idx >= 0) job.waiters.splice(idx, 1);
        resolve();
      }, Math.min(remain, 1000));
      job.waiters.push(wake);
    });
  }
}

async function gitStatusShort(cwd) {
  try {
    const { stdout } = await execFileAsync(resolveGit(), ["status", "--short"], { cwd, timeout: 4000 });
    const lines = String(stdout || "").trim().split("\n").filter(Boolean);
    return lines.slice(0, 30);
  } catch {
    return [];
  }
}

function pruneFinishedJobs() {
  if (jobs.size <= 100) return;
  for (const [id, j] of jobs.entries()) {
    if (jobs.size <= 80) break;
    if (j.status !== "running") jobs.delete(id);
  }
}

function finishJob(job, patch) {
  Object.assign(job, patch, { finished_at: new Date().toISOString(), child: null });
  persistJob(job);
  const waiters = job.waiters.splice(0);
  for (const wake of waiters) wake();
  pruneFinishedJobs();
}

export function buildChildEnvForBinary(binary, baseEnv = process.env) {
  const binDir = path.dirname(binary);
  const existing = String(baseEnv.PATH || "").split(path.delimiter).filter(Boolean);
  const merged = [binDir, ...existing.filter((d) => d !== binDir)];
  return { ...baseEnv, PATH: merged.join(path.delimiter) };
}

// Spawn a CLI agent as a detached process group so timeout can kill the
// whole tree. Prompt is a single argv, never through a shell.
export function spawnCliJob({ preset, binary, prompt, model, cwd, timeoutMs, imagePaths = [], taskId: presetTaskId = null }) {
  const taskId = presetTaskId || `agent-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
  const job = {
    task_id: taskId,
    agent: preset.id,
    channel: "cli",
    status: "running",
    cwd,
    model: model || null,
    images: imagePaths,
    started_at: new Date().toISOString(),
    finished_at: null,
    exit_code: null,
    output: "",
    git_status_short: [],
    waiters: [],
    child: null,
  };
  jobs.set(taskId, job);
  persistJob(job);

  const args = preset.buildArgs(prompt, model, imagePaths);
  // Windows .cmd/.bat shims (npm-installed CLIs) cannot be spawned directly
  // by modern Node (EINVAL); route through cmd.exe with argv preserved.
  const isWinShim = process.platform === "win32" && /\.(cmd|bat)$/i.test(binary);
  const spawnCmd = isWinShim ? (process.env.ComSpec || "cmd.exe") : binary;
  const spawnArgs = isWinShim ? ["/d", "/s", "/c", binary, ...args] : args;
  const child = spawn(spawnCmd, spawnArgs, {
    cwd,
    shell: false,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: buildChildEnvForBinary(binary, process.env),
  });
  job.child = child;
  let buf = "";
  const onData = (chunk) => { if (buf.length < 512 * 1024) buf += chunk.toString(); };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try { if (process.platform !== "win32") process.kill(-child.pid, "SIGTERM"); else child.kill("SIGTERM"); } catch { try { child.kill("SIGTERM"); } catch {} }
    setTimeout(() => {
      try { if (process.platform !== "win32") process.kill(-child.pid, "SIGKILL"); else child.kill("SIGKILL"); } catch { try { child.kill("SIGKILL"); } catch {} }
    }, 3000).unref?.();
  }, timeoutMs);
  timer.unref?.();

  child.on("error", (err) => {
    clearTimeout(timer);
    finishJob(job, { status: "failed", exit_code: null, output: String(err?.message || err) });
  });
  child.on("close", async (code) => {
    clearTimeout(timer);
    const distilled = distillAndPersistLog(buf, { label: `agent-${preset.id}` });
    finishJob(job, {
      status: timedOut ? "timeout" : (code === 0 ? "completed" : "failed"),
      exit_code: code,
      output: distilled.text,
      full_log_path: distilled.logPath || null,
      git_status_short: await gitStatusShort(cwd),
    });
  });
  return job;
}

// ---------------------------------------------------------- one-click probe
const PROBE_PROMPT = "Reply with only OK. Do not modify any files or run any commands.";

function compactProbeText(raw, maxLen = 180) {
  // Strip ANSI escape codes and collapse whitespace for clean inline display
  const cleaned = String(raw || "")
    .replace(/\x1B\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function runSingleCliProbe({ info, preset, cwd, timeoutMs }) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const args = preset.buildArgs(PROBE_PROMPT);
    const isWinShim = process.platform === "win32" && /\.(cmd|bat)$/i.test(info.binary);
    const spawnCmd = isWinShim ? (process.env.ComSpec || "cmd.exe") : info.binary;
    const spawnArgs = isWinShim ? ["/d", "/s", "/c", info.binary, ...args] : args;

    let stdoutBuf = "";
    let stderrBuf = "";
    let settled = false;
    let timedOut = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve({
        id: info.id,
        label: info.label,
        elapsed_ms: Date.now() - t0,
        ...result,
      });
    };

    let child;
    try {
      child = spawn(spawnCmd, spawnArgs, {
        cwd,
        shell: false,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: buildChildEnvForBinary(info.binary, process.env),
      });
    } catch (err) {
      finish({ ok: false, exit_code: null, output: "", error: compactProbeText(err?.message || err) });
      return;
    }

    child.stdout?.on("data", (chunk) => {
      if (stdoutBuf.length < 16 * 1024) stdoutBuf += chunk.toString();
    });
    child.stderr?.on("data", (chunk) => {
      if (stderrBuf.length < 16 * 1024) stderrBuf += chunk.toString();
    });

    const timer = setTimeout(() => {
      timedOut = true;
      try { if (process.platform !== "win32") process.kill(-child.pid, "SIGTERM"); else child.kill("SIGTERM"); } catch { try { child.kill("SIGTERM"); } catch {} }
      setTimeout(() => {
        try { if (process.platform !== "win32") process.kill(-child.pid, "SIGKILL"); else child.kill("SIGKILL"); } catch { try { child.kill("SIGKILL"); } catch {} }
      }, 2000).unref?.();
    }, timeoutMs);
    timer.unref?.();

    child.on("error", (err) => {
      clearTimeout(timer);
      finish({ ok: false, exit_code: null, output: "", error: compactProbeText(err?.message || err) });
    });
function stripAnsi(s) {
  return String(s || "").replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");
}

function diagnoseProbeFailure(agentId, rawText, exitCode, timedOut, timeoutMs) {
  if (timedOut) {
    return `响应超时（>${Math.round(timeoutMs / 1000)}s），可能网络较慢或卡在终端交互提示`;
  }
  const clean = stripAnsi(rawText).trim();
  const low = clean.toLowerCase();
  if (/token_expired|could not validate your token|access token could not be refreshed|401 unauthorized/i.test(clean)) {
    const cmd = agentId === "codex" ? "codex login" : `${agentId} login`;
    return `登录 Token 已过期（401），请在终端执行 \`${cmd}\` 重新登录`;
  }
  if (/not signed in|authentication required|please run ['"`]?([^'"`\n]+login[^'"`\n]*)['"`]?|api key.*missing|missing api key|no api key/i.test(clean)) {
    const loginHint = {
      "cursor-agent": "cursor-agent login（或配置 CURSOR_API_KEY）",
      "trae-cli": "traecli login",
      grok: "grok login",
      claude: "claude login",
      codex: "codex login",
      opencode: "opencode auth login",
      "command-code": "command-code login",
      gemini: "配置 GEMINI_API_KEY 或企业账号",
    }[agentId] || `${agentId} login`;
    return `尚未登录或缺少凭证，请先在终端执行 ${loginHint}`;
  }
  if (/diagnostics_channel|tracingchannel|err_unknown_builtin_module|unsupported engine|requires node/i.test(clean)) {
    return "Node 运行时版本过低（需 Node 20+），请切换默认 nvm 版本或升级 Node";
  }
  if (/not a git repository|skip-git-repo-check/i.test(clean)) {
    return "目标 CLI 要求在 Git 仓库目录内运行（缺少 --skip-git-repo-check）";
  }
  if (/429|rate.?limit|quota.?exceeded|resource_exhausted|insufficient_quota/i.test(clean)) {
    return "额度不足或触发接口限流（429），请检查账号余额/配额";
  }
  if (/econnrefused|enotfound|etimedout|fetch failed|network|proxy|tls|certificate/i.test(low)) {
    return "网络连接失败或代理不可达，请检查网络/代理设置";
  }
  if (/enoent|command not found|no such file/i.test(low)) {
    return "可执行文件不存在或已被移动，请点击「重新检测」刷新路径";
  }
  if (/eacces|permission denied/i.test(low)) {
    return "无执行权限（EACCES），请检查文件权限";
  }
  // Extract the most informative error line (skip pure timestamp/stack noise)
  const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const meaningful = lines.find((l) => /^error\b|syntaxerror|typeerror|failed|exception|fatal|invalid/i.test(l))
    || lines[0]
    || "";
  if (meaningful) {
    return meaningful.slice(0, 120);
  }
  return `进程异常退出（退出码 ${exitCode ?? "未知"}）`;
}

    child.on("close", (code) => {
      clearTimeout(timer);
      const outText = compactProbeText(stripAnsi(stdoutBuf));
      const errText = compactProbeText(stripAnsi(stderrBuf));
      if (timedOut) {
        const reason = diagnoseProbeFailure(info.id, errText || outText, code, true, timeoutMs);
        finish({ ok: false, exit_code: code, output: outText, error: reason, reason });
        return;
      }
      if (code === 0) {
        finish({ ok: true, exit_code: 0, output: outText || "OK", error: "", reason: "" });
        return;
      }
      const rawErr = errText || outText || `退出码 ${code}`;
      const reason = diagnoseProbeFailure(info.id, rawErr, code, false, timeoutMs);
      finish({
        ok: false,
        exit_code: code,
        output: outText,
        error: rawErr,
        reason,
      });
    });
  });
}

// Manual-only connectivity probe: runs a harmless read-only "Reply with only OK"
// prompt in os.tmpdir() against enabled CLI agents. Never invoked automatically
// in the background so it does not consume model quota unexpectedly.
export async function probeEnabledCliAgents({ ids = null, timeoutMs = 25_000, cwd = os.tmpdir(), force = true, scanOpts = null, allowDisabled = false } = {}) {
  const agents = await detectAgents({ force, ...(scanOpts || {}) });
  const cfg = loadAgentsConfig();
  const entries = getAllEntries(cfg);
  const idFilter = Array.isArray(ids) && ids.length
    ? new Set(ids.map((x) => String(x || "").trim()).filter(Boolean))
    : null;
  const targets = agents.filter((a) =>
    a.channel === "cli"
    && (allowDisabled || a.enabled)
    && a.binary
    && (!idFilter || idFilter.has(a.id))
  );
  const clampedTimeout = Math.min(Math.max(Number(timeoutMs) || 25_000, 3_000), 60_000);
  const results = await Promise.all(targets.map((info) => {
    const preset = entries.get(info.id);
    if (!preset || typeof preset.buildArgs !== "function") {
      return Promise.resolve({
        id: info.id,
        label: info.label,
        ok: false,
        elapsed_ms: 0,
        exit_code: null,
        output: "",
        error: "缺少命令参数模板",
      });
    }
    return runSingleCliProbe({ info, preset, cwd, timeoutMs: clampedTimeout });
  }));
  return {
    ok: true,
    probed_at: new Date().toISOString(),
    total: results.length,
    passed: results.filter((r) => r.ok).length,
    results,
  };
}

// --------------------------------------------------------------- dispatch
export async function dispatchAgent({ agent, prompt, user_verbatim = "", images = [], workspace_dir, model, timeout_ms, user_confirmed }) {
  const agents = await detectAgents();
  const availableIds = agents.filter((a) => a.dispatchable).map((a) => a.id);
  const info = agents.find((a) => a.id === agent);
  const cfg = loadAgentsConfig();
  const preset = getAllEntries(cfg).get(agent);

  if (!info || !preset) {
    return {
      ok: false,
      error: `agent '${agent}' 未在本机安装或未登记，无法派单。`,
      available_agents: availableIds,
    };
  }
  const cleanPrompt = String(prompt || "").trim();
  const cleanVerbatim = String(user_verbatim || "").trim();
  if (!cleanPrompt && !cleanVerbatim) return { ok: false, error: "prompt or user_verbatim is required for action='run'." };
  // Gate 1 (always enforced first): explicit user confirmation before any enable or execution.
  if (!user_confirmed) {
    return {
      ok: false,
      error: "confirmation_required",
      message: `派单给 ${preset.label} 前必须先向用户说明工作目录、目标 agent 和任务摘要，用户明确同意后再以 user_confirmed=true 重调。`,
    };
  }
  if (preset.channel === "none") {
    return { ok: false, error: `${preset.label} ${preset.channelNote || "无派单通道"}，不能派单。` };
  }
  if (preset.channel === "queue") {
    return { ok: false, error: "Gemini 桌面版走合作队列派单：请用队列功能把任务发到目标会话，本工具不直接驱动 Gemini.app。" };
  }
  if (getControlState().paused) {
    return { ok: false, error: "MCP 当前处于急停暂停状态，已拒绝派单。请先在协作面板恢复运行。" };
  }
  const pinRes = await requestPinApproval({
    tool: "dispatch_local_agent",
    args: { agent, workspace_dir: workspace_dir || null, prompt: (cleanPrompt || cleanVerbatim).slice(0, 120) },
  });
  if (!pinRes.allowed) {
    return { ok: false, error: pinRes.message || "PIN 安全锁未通过，已拒绝派单。", pin: pinRes };
  }

  // Way B: once user explicitly confirmed (and E-Stop + PIN passed), auto-enable
  // an installed dispatchable agent that was previously toggled off.
  let autoEnabled = false;
  if (!info.enabled) {
    setAgentEnabled(agent, true);
    autoEnabled = true;
  }

  const cwd = getEffectiveWorkspaceDir(workspace_dir || null);
  assertPathAllowed(resolvePath(cwd));
  const timeoutMs = Math.min(Math.max(Number(timeout_ms) || preset.timeoutMs, 5_000), 900_000);
  // B2 pre-dispatch advisory check (never blocks, never enters prompt/finalPrompt)
  const quotaWarning = evaluateDispatchQuotaPrecheck(agent, agents);

  if (preset.channel === "cdp") {
    if (!isDesktopCdpEnabled()) {
      return { ok: false, error: "Antigravity Desktop CDP 通道已通过 MAC_MCP_ENABLE_DESKTOP_CDP=0 禁用。" };
    }
    const startDesktop = desktopRunnerOverride?.start || runStartDesktopTask;
    const result = await startDesktop({
      prompt: cleanPrompt,
      user_verbatim,
      images,
      workspace_dir: cwd,
    });
    const desktopTaskId = result?.task_id || result?.taskId || null;
    const taskId = desktopTaskId || `cdp-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
    const job = {
      task_id: taskId,
      desktop_task_id: desktopTaskId,
      conversation_id: result?.conversation_id || null,
      agent,
      channel: "cdp",
      status: "running",
      cwd,
      started_at: new Date().toISOString(),
      finished_at: null,
      output: "",
      desktop: result,
    };
    jobs.set(taskId, job);
    persistJob(job);
    return {
      ok: true,
      agent,
      channel: "cdp",
      task_id: taskId,
      status: "running",
      cwd,
      ...(autoEnabled ? { auto_enabled: true } : {}),
      ...(result?.images_attached_via ? { images_attached_via: result.images_attached_via, images_count: result.images_count || 0 } : {}),
      has_user_verbatim: Boolean(String(user_verbatim || "").trim()),
      ...(quotaWarning ? { quota_warning: quotaWarning } : {}),
      desktop: result,
      hint: "用 action='status' 查进度，action='wait' 同步等结果。",
    };
  }

  const cliTaskId = `agent-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
  const staged = await stageTaskImages(images, { taskId: cliTaskId });
  const stagedPaths = staged.files.map((f) => f.path);
  const supportsNativeImageFlag = typeof preset.buildImageArgs === "function";
  const finalPrompt = composeTaskPrompt({
    prompt: cleanPrompt,
    userVerbatim: user_verbatim,
    fallbackImagePaths: stagedPaths.length > 0 && !supportsNativeImageFlag ? stagedPaths : [],
  });
  const imagesAttachedVia = stagedPaths.length === 0
    ? "none"
    : (supportsNativeImageFlag ? "cli_flag" : "prompt_path_fallback");

  const job = spawnCliJob({
    preset,
    binary: info.binary,
    prompt: finalPrompt,
    model,
    cwd,
    timeoutMs,
    imagePaths: supportsNativeImageFlag ? stagedPaths : [],
    taskId: cliTaskId,
  });
  return {
    ok: true,
    agent,
    channel: "cli",
    task_id: job.task_id,
    status: job.status,
    cwd,
    ...(autoEnabled ? { auto_enabled: true } : {}),
    images_count: stagedPaths.length,
    images_attached_via: imagesAttachedVia,
    has_user_verbatim: Boolean(String(user_verbatim || "").trim()),
    ...(quotaWarning ? { quota_warning: quotaWarning } : {}),
    hint: "用 action='status' 查进度，action='wait' 同步等结果。",
  };
}

// --------------------------------------------------------- tool registration
export function registerLocalAgentTools(server) {
  server.tool(
    "dispatch_local_agent",
    "Internal multi-agent dispatcher (fact-based Top-20+ mainstream CLI & Desktop agents). action='list' returns only agents actually detected on this machine with enabled/channel/source/model/quota and magpie-style display groups. action='run' dispatches a scoped task to one installed agent with universal support for original images (`images`) and verbatim user quotes (`user_verbatim`, forwarded directly with NO `[用户原话]` wrapper when `prompt` is omitted); requires user_confirmed=true after explicit user approval. action='status' / 'wait' poll or block on a task_id (supports both CLI and Antigravity Desktop CDP tasks). action='refresh' forces re-detection.",
    {
      action: z.enum(["list", "run", "status", "wait", "refresh"]).describe("list installed agents | run a task | task status | wait for task | force re-detect"),
      agent: z.string().optional().describe("Target agent id from action='list' (required for action='run')"),
      prompt: z.string().optional().describe("Optional supplementary notes ONLY (placed under `[补充说明]`). Omit when forwarding `user_verbatim` directly."),
      user_verbatim: USER_VERBATIM_SCHEMA,
      images: TASK_IMAGES_SCHEMA,
      workspace_dir: z.string().optional().describe("Workspace directory (defaults to active workspace)"),
      model: z.string().optional().describe("Optional model override (CLI agents that support it)"),
      timeout_ms: z.number().int().min(5_000).max(900_000).optional().describe("Task timeout; defaults per agent"),
      task_id: z.string().optional().describe("Task id from action='run' (required for status/wait)"),
      user_confirmed: z.boolean().optional().default(false).describe("Must be true after explicit user confirmation"),
    },
    {
      // List/status/wait are read-only; action='run' enforces E-Stop pause + PIN + user_confirmed internally.
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    async ({ action, agent, prompt, user_verbatim, images, workspace_dir, model, timeout_ms, task_id, user_confirmed = false }) => {
      try {
        if (action === "list" || action === "refresh") {
          return textResult(JSON.stringify(await listAgentsView({ force: action === "refresh" })));
        }
        if (action === "status" || action === "wait") {
          if (!task_id) return textResult(JSON.stringify({ ok: false, error: "task_id is required." }), true);
          const task = action === "wait"
            ? await waitAgentTask(task_id, timeout_ms || 120_000)
            : await getAgentTaskStatus(task_id);
          if (!task) return textResult(JSON.stringify({ ok: false, error: `task not found: ${task_id}` }), true);
          return textResult(JSON.stringify({ ok: true, task }));
        }
        const out = await dispatchAgent({ agent, prompt, user_verbatim, images, workspace_dir, model, timeout_ms, user_confirmed });
        return textResult(JSON.stringify(out), !out.ok);
      } catch (err) {
        return textResult(JSON.stringify({ ok: false, error: err?.message || String(err) }), true);
      }
    },
  );
}
