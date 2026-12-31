import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { resolveGit, homeDir } from "../platform.js";
import { promisify } from "node:util";
import { z } from "zod";
import { assertPathAllowed, resolvePath, textResult, truncateText } from "../utils.js";
import { getEffectiveBudgetTier } from "../control.js";
import {
  clearClientLedger,
  getExplorationBudgetState,
  lookupBootstrapLedger,
  recordBootstrapLedger,
  resolveGovernanceClientKey,
  setCallGovernanceMeta,
} from "../exploration_governance.js";
import { spillOversizedOutput } from "../response_guard.js";
import { findTaskMetaByWorktreePath, isRecordedWorktreePath } from "../worktree.js";

const execFileAsync = promisify(execFile);
function getWorkspaceStatePath() {
  const custom = process.env.MAC_MCP_WORKSPACE_STATE_PATH?.trim();
  if (custom) return resolvePath(custom);
  return path.join(homeDir(), ".gemini", "mac-mcp-run", "workspace.json");
}

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export const HANDOFF_ROTATE_MAX_BYTES = 6_000;
const HANDOFF_MAX_ARCHIVES = 20;

/**
 * Compress an oversized HANDOFF.md into a bounded recent view while preserving
 * the header, Goal, Next Steps, and latest sections.
 */
export function compressHandoffText(rawText, maxChars = HANDOFF_ROTATE_MAX_BYTES) {
  const text = String(rawText || "");
  if (text.length <= maxChars) return text;
  const sections = text.split(/(?=^##\s+)/m);
  const header = sections[0] || "";
  const rest = sections.slice(1);
  const priorityRe = /^##\s+(?:Goal|In Progress|Next Steps|Verification)/i;
  const kept = [header.slice(0, 600)];
  let budget = Math.max(800, maxChars - kept[0].length - 160);
  const selected = [];
  for (const sec of rest) {
    if (priorityRe.test(sec)) selected.push(sec);
  }
  const others = rest.filter((s) => !priorityRe.test(s));
  for (const sec of [...selected, ...others.slice(-2)]) {
    if (budget <= 120) break;
    const chunk = sec.length > budget ? `${sec.slice(0, budget - 24)}\n...[trimmed]\n` : sec;
    kept.push(chunk);
    budget -= chunk.length;
  }
  return `${kept.join("\n").trim()}\n\n> [HANDOFF rotated/compressed from ${text.length} chars; full history archived in .handoff-archive/]\n`;
}

/**
 * Archive existing HANDOFF.md into <ws>/.handoff-archive/ when it exceeds maxBytes
 * (or when force=true) so old context is never lost while active HANDOFF stays compact.
 */
export async function rotateHandoffFile(
  workspaceDir,
  { maxBytes = HANDOFF_ROTATE_MAX_BYTES, maxArchives = HANDOFF_MAX_ARCHIVES, force = false } = {},
) {
  const ws = path.resolve(workspaceDir);
  const handoffPath = path.join(ws, "HANDOFF.md");
  if (!(await fileExists(handoffPath))) return { rotated: false, archivePath: null };
  const existing = await fsp.readFile(handoffPath, "utf8");
  const bytes = Buffer.byteLength(existing, "utf8");
  if (!force && bytes <= maxBytes) return { rotated: false, archivePath: null, bytes };

  const archiveDir = path.join(ws, ".handoff-archive");
  await fsp.mkdir(archiveDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const rand = crypto.randomBytes(2).toString("hex");
  const archiveName = `HANDOFF-${stamp}-${rand}.md`;
  const archivePath = path.join(archiveDir, archiveName);
  await fsp.writeFile(archivePath, existing, "utf8");

  try {
    const files = (await fsp.readdir(archiveDir))
      .filter((f) => f.startsWith("HANDOFF-") && f.endsWith(".md"))
      .sort();
    if (files.length > maxArchives) {
      for (const old of files.slice(0, files.length - maxArchives)) {
        await fsp.unlink(path.join(archiveDir, old)).catch(() => {});
      }
    }
  } catch {}

  const compressed = compressHandoffText(existing, maxBytes);
  await fsp.writeFile(handoffPath, compressed, "utf8");
  return {
    rotated: true,
    archivePath,
    previousBytes: bytes,
    newBytes: Buffer.byteLength(compressed, "utf8"),
  };
}

const WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

export function readWorkspaceStateSync() {
  try {
    return JSON.parse(fs.readFileSync(getWorkspaceStatePath(), "utf8"));
  } catch {
    return { activeWorkspace: null, recentWorkspaces: [] };
  }
}

export async function setActiveWorkspaceDirect(workspace_dir, label) {
  const resolved = resolvePath(workspace_dir);
  assertPathAllowed(resolved);
  const st = await fsp.stat(resolved).catch(() => null);
  if (!st || !st.isDirectory()) {
    throw new Error(`Directory does not exist: ${resolved}`);
  }

  const state = readWorkspaceStateSync();
  const recent = Array.isArray(state.recentWorkspaces) ? state.recentWorkspaces : [];
  const filtered = recent.filter((item) => item.path !== resolved);
  filtered.unshift({
    path: resolved,
    label: label || path.basename(resolved),
    updatedAt: new Date().toISOString(),
  });

  const nextState = {
    activeWorkspace: resolved,
    activeLabel: label || path.basename(resolved),
    updatedAt: new Date().toISOString(),
    recentWorkspaces: filtered.slice(0, 15),
  };
  await writeWorkspaceState(nextState);

  const [hasPlan, hasHandoff] = await Promise.all([
    fileExists(path.join(resolved, "PLAN.md")),
    fileExists(path.join(resolved, "HANDOFF.md")),
  ]);

  return {
    active_workspace: resolved,
    label: nextState.activeLabel,
    has_plan_md: hasPlan,
    has_handoff_md: hasHandoff,
    recent_workspaces: nextState.recentWorkspaces,
  };
}

export async function getActiveWorkspaceInfo() {
  const state = readWorkspaceStateSync();
  if (!state.activeWorkspace) {
    return {
      active_workspace: null,
      label: "",
      git_branch: null,
      is_git_repo: false,
      dirty_count: 0,
      has_plan_md: false,
      has_handoff_md: false,
      recent_workspaces: state.recentWorkspaces || [],
    };
  }

  const ws = state.activeWorkspace;
  const [hasPlan, hasHandoff] = await Promise.all([
    fileExists(path.join(ws, "PLAN.md")),
    fileExists(path.join(ws, "HANDOFF.md")),
  ]);

  let gitBranch = null;
  let dirtyCount = 0;
  let isGitRepo = false;
  try {
    const { stdout: brOut } = await execFileAsync(resolveGit(), ["-C", ws, "rev-parse", "--abbrev-ref", "HEAD"], {
      timeout: 4000,
    });
    gitBranch = brOut.trim();
    isGitRepo = true;
    const { stdout: stOut } = await execFileAsync(resolveGit(), ["-C", ws, "status", "--short"], {
      timeout: 4000,
    });
    dirtyCount = stOut.split("\n").filter((l) => l.trim()).length;
  } catch {
    // not a git repo
  }

  return {
    active_workspace: ws,
    label: state.activeLabel || path.basename(ws),
    git_branch: gitBranch,
    is_git_repo: isGitRepo,
    dirty_count: dirtyCount,
    has_plan_md: hasPlan,
    has_handoff_md: hasHandoff,
    plan_path: path.join(ws, "PLAN.md"),
    handoff_path: path.join(ws, "HANDOFF.md"),
    recent_workspaces: state.recentWorkspaces || [],
  };
}

async function writeWorkspaceState(state) {
  const target = getWorkspaceStatePath();
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp.${process.pid}`;
  await fsp.writeFile(tmp, JSON.stringify(state, null, 2), "utf8");
  await fsp.rename(tmp, target);
}

/**
 * Resolve an explicit workspace_dir or fall back to the saved active workspace.
 */
export function getEffectiveWorkspaceDir(workspaceDirInput) {
  if (workspaceDirInput && workspaceDirInput.trim()) {
    const resolved = resolvePath(workspaceDirInput.trim());
    assertPathAllowed(resolved);
    return resolved;
  }
  const state = readWorkspaceStateSync();
  if (state.activeWorkspace) {
    const resolved = resolvePath(state.activeWorkspace);
    assertPathAllowed(resolved);
    return resolved;
  }
  throw new Error(
    "No workspace_dir provided and no active workspace is set. Call set_active_workspace first or pass workspace_dir explicitly.",
  );
}

async function fileExists(filePath) {
  try {
    const st = await fsp.stat(filePath);
    return st.isFile();
  } catch {
    return false;
  }
}

export function registerWorkspaceTools(server) {
  server.tool(
    "set_active_workspace",
    "Set the active shared project workspace directory.",
    {
      workspace_dir: z.string().min(1).describe("Project directory path"),
      label: z.string().optional(),
    },
    WRITE_ANNOTATIONS,
    async ({ workspace_dir, label }) => {
      try {
        const resolved = resolvePath(workspace_dir);
        assertPathAllowed(resolved);
        const st = await fsp.stat(resolved).catch(() => null);
        if (!st || !st.isDirectory()) {
          return textResult(`Directory does not exist: ${resolved}`, true);
        }

        const state = readWorkspaceStateSync();
        const recent = Array.isArray(state.recentWorkspaces) ? state.recentWorkspaces : [];
        const filtered = recent.filter((item) => item.path !== resolved);
        filtered.unshift({
          path: resolved,
          label: label || path.basename(resolved),
          updatedAt: new Date().toISOString(),
        });

        const nextState = {
          activeWorkspace: resolved,
          activeLabel: label || path.basename(resolved),
          updatedAt: new Date().toISOString(),
          recentWorkspaces: filtered.slice(0, 15),
        };
        await writeWorkspaceState(nextState);

        const [hasPlan, hasHandoff] = await Promise.all([
          fileExists(path.join(resolved, "PLAN.md")),
          fileExists(path.join(resolved, "HANDOFF.md")),
        ]);

        return textResult(
          JSON.stringify({
            active_workspace: resolved,
            label: nextState.activeLabel,
            has_plan_md: hasPlan,
            has_handoff_md: hasHandoff,
          }),
        );
      } catch (err) {
        return textResult(`Error setting active workspace: ${err.message}`, true);
      }
    },
  );

  server.tool(
    "get_active_workspace",
    "Get the active workspace directory, git branch, and PLAN.md / HANDOFF.md presence.",
    {},
    READ_ONLY_ANNOTATIONS,
    async () => {
      try {
        const state = readWorkspaceStateSync();
        if (!state.activeWorkspace) {
          return textResult(
            JSON.stringify({
              active_workspace: null,
              hint: "Call set_active_workspace(workspace_dir) to bind your current project folder.",
              recent_workspaces: state.recentWorkspaces || [],
            }),
          );
        }

        const ws = state.activeWorkspace;
        const [hasPlan, hasHandoff] = await Promise.all([
          fileExists(path.join(ws, "PLAN.md")),
          fileExists(path.join(ws, "HANDOFF.md")),
        ]);

        let gitBranch = null;
        try {
          const { stdout } = await execFileAsync(resolveGit(), ["-C", ws, "rev-parse", "--abbrev-ref", "HEAD"], {
            timeout: 5000,
          });
          gitBranch = stdout.trim();
        } catch {
          // not a git repo
        }

        return textResult(
          JSON.stringify({
            active_workspace: ws,
            label: state.activeLabel || path.basename(ws),
            git_branch: gitBranch,
            has_plan_md: hasPlan,
            has_handoff_md: hasHandoff,
            plan_path: path.join(ws, "PLAN.md"),
            handoff_path: path.join(ws, "HANDOFF.md"),
            recent_workspaces: state.recentWorkspaces || [],
          }),
        );
      } catch (err) {
        return textResult(`Error reading active workspace: ${err.message}`, true);
      }
    },
  );

  server.tool(
    "read_handoff",
    "Read HANDOFF.md (and optionally PLAN.md) from the workspace with character budget and offset pagination.",
    {
      workspace_dir: z.string().optional(),
      include_plan: z.boolean().optional().default(true),
      max_chars: z.number().int().min(500).max(16_000).optional().default(8_000).describe("Max chars to return (default 8000, max 16000)"),
      offset: z.number().int().min(0).optional().default(0).describe("Character offset for pagination"),
    },
    READ_ONLY_ANNOTATIONS,
    async ({ workspace_dir, include_plan, max_chars = 8_000, offset = 0 }) => {
      try {
        const ws = getEffectiveWorkspaceDir(workspace_dir);
        const handoffPath = path.join(ws, "HANDOFF.md");
        const planPath = path.join(ws, "PLAN.md");

        const sections = [`Workspace: ${ws}`];

        if (await fileExists(handoffPath)) {
          const rawContent = await fsp.readFile(handoffPath, "utf8");
          const content =
            offset === 0 && Buffer.byteLength(rawContent, "utf8") > HANDOFF_ROTATE_MAX_BYTES
              ? compressHandoffText(rawContent, Math.min(cap, HANDOFF_ROTATE_MAX_BYTES))
              : rawContent;
          sections.push(`=== HANDOFF.md (${handoffPath}) ===\n${content}`);
        } else {
          sections.push(`=== HANDOFF.md ===\n(not found)`);
        }

        if (include_plan) {
          if (await fileExists(planPath)) {
            const plan = await fsp.readFile(planPath, "utf8");
            sections.push(`=== PLAN.md (${planPath}) ===\n${plan}`);
          } else {
            sections.push(`=== PLAN.md ===\n(not found)`);
          }
        }

        const full = sections.join("\n\n");
        const safeOffset = Math.min(Math.max(0, Number(offset) || 0), full.length);
        const cap = Math.min(Math.max(500, Number(max_chars) || 8_000), 16_000);
        const slice = full.slice(safeOffset, safeOffset + cap);
        const remaining = full.length - (safeOffset + slice.length);
        if (remaining > 0) {
          const nextOffset = safeOffset + slice.length;
          return textResult(
            `${slice}\n\n...[truncated: ${remaining} more chars (total ${full.length}); call read_handoff(offset=${nextOffset}, max_chars=${cap}) or read_file(path="${handoffPath}", start_line=...) to continue]`,
          );
        }
        return textResult(slice);
      } catch (err) {
        return textResult(`Error reading handoff files: ${err.message}`, true);
      }
    },
  );

  server.tool(
    "write_handoff",
    "Write/update HANDOFF.md in the workspace with structured progress.",
    {
      workspace_dir: z.string().optional(),
      updated_by: z.enum(["Gemini.app", "Antigravity", "User"]).optional().default("Gemini.app"),
      goal: z.string().min(1),
      completed: z.array(z.string()).optional().default([]),
      in_progress: z.array(z.string()).optional().default([]),
      next_steps: z.array(z.string()).optional().default([]),
      verification: z.string().optional().default(""),
      notes: z.string().optional().default(""),
    },
    WRITE_ANNOTATIONS,
    async ({ workspace_dir, updated_by, goal, completed, in_progress, next_steps, verification, notes }) => {
      try {
        const ws = getEffectiveWorkspaceDir(workspace_dir);
        const handoffPath = path.join(ws, "HANDOFF.md");
        const formatList = (arr) => (arr && arr.length ? arr.map((x) => `- ${x}`).join("\n") : "- (none)");

        const prevRot = await rotateHandoffFile(ws, { maxBytes: 1_000, force: false }).catch(() => ({ rotated: false, archivePath: null }));
        const archiveNote = prevRot.rotated && prevRot.archivePath
          ? `\n- **Previous Archive**: \`.handoff-archive/${path.basename(prevRot.archivePath)}\``
          : "";
        let md = [
          `# HANDOFF`,
          ``,
          `- **Updated At**: ${new Date().toISOString()}`,
          `- **Updated By**: ${updated_by}`,
          `- **Workspace**: \`${ws}\`${archiveNote}`,
          ``,
          `## Goal`,
          goal,
          ``,
          `## Completed`,
          formatList(completed),
          ``,
          `## In Progress`,
          formatList(in_progress),
          ``,
          `## Next Steps`,
          formatList(next_steps),
          ``,
          `## Verification`,
          verification || "(not run yet)",
          ``,
          `## Notes / Context`,
          notes || "(none)",
          ``,
        ].join("\n");

        if (Buffer.byteLength(md, "utf8") > HANDOFF_ROTATE_MAX_BYTES) {
          md = compressHandoffText(md, HANDOFF_ROTATE_MAX_BYTES);
        }

        await fsp.writeFile(handoffPath, md, "utf8");
        clearClientLedger(resolveGovernanceClientKey());
        return textResult(
          `Updated ${handoffPath} (${Buffer.byteLength(md, "utf8")} bytes${prevRot.rotated ? `; archived previous to .handoff-archive/${path.basename(prevRot.archivePath)}` : ""}).`,
        );
      } catch (err) {
        return textResult(`Error writing HANDOFF.md: ${err.message}`, true);
      }
    },
  );

  server.tool(
    "get_git_review_summary",
    "Git status/diff/history review (compact stats by default; pass include_diff=true + files for patch).",
    {
      workspace_dir: z.string().optional(),
      worktree_path: z.string().optional(),
      include_diff: z.boolean().optional().default(false),
      files: z.array(z.string()).max(50).optional(),
      exclude_noisy: z.boolean().optional().default(true),
      recent_commits: z.number().int().min(0).max(20).optional().default(0),
      commit_ref: z.string().optional(),
      max_diff_chars: z.number().int().min(1000).max(80_000).optional().default(12_000),
    },
    READ_ONLY_ANNOTATIONS,
    async ({ workspace_dir, worktree_path, include_diff, files, exclude_noisy, recent_commits, commit_ref, max_diff_chars }) => {
      try {
        return textResult(
          await getGitReviewSummary({
            workspace_dir,
            worktree_path,
            include_diff,
            files,
            exclude_noisy,
            recent_commits,
            commit_ref,
            max_diff_chars,
          }),
        );
      } catch (err) {
        return textResult(`Error reading git review summary: ${err.message}`, true);
      }
    },
  );

  server.tool(
    "project_bootstrap",
    "One-shot workspace orientation: git branch/status/commits, top entries, scripts, HANDOFF/PLAN summary.",
    {
      workspace_dir: z.string().optional(),
      include_plan: z.boolean().optional().default(true),
      max_doc_chars: z.number().int().min(400).max(8000).optional().default(1800),
      force_reread: z.boolean().optional(),
    },
    READ_ONLY_ANNOTATIONS,
    async ({ workspace_dir, include_plan = true, max_doc_chars = 1800, force_reread = false }) => {
      try {
        const ws = getEffectiveWorkspaceDir(workspace_dir);
        const gitBin = resolveGit();
        const runGit = async (args) => {
          try {
            const { stdout } = await execFileAsync(gitBin, args, { cwd: ws, timeout: 5000, maxBuffer: 512 * 1024 });
            return String(stdout || "").trimEnd();
          } catch {
            return "";
          }
        };
        const sliceHeadTail = (raw, limit) => {
          const text = String(raw || "").trim();
          if (!text || text.length <= limit) return text;
          const headLen = Math.floor(limit * 0.6);
          const tailLen = Math.max(80, limit - headLen - 40);
          return `${text.slice(0, headLen).trimEnd()}\n... [omitted ${text.length - headLen - tailLen} chars] ...\n${text.slice(-tailLen).trimStart()}`;
        };

        const [branch, statusShort, recentCommits, entries, pkgRaw, handoffRaw, planRaw] = await Promise.all([
          runGit(["rev-parse", "--abbrev-ref", "HEAD"]),
          runGit(["status", "--short"]),
          runGit(["log", "-n5", "--oneline"]),
          fsp.readdir(ws, { withFileTypes: true }).catch(() => []),
          fsp.readFile(path.join(ws, "package.json"), "utf8").catch(() => ""),
          fsp.readFile(path.join(ws, "HANDOFF.md"), "utf8").catch(() => ""),
          include_plan ? fsp.readFile(path.join(ws, "PLAN.md"), "utf8").catch(() => "") : Promise.resolve(""),
        ]);

        const effectiveDocChars = Math.min(max_doc_chars ?? 1800, 2400);
        const filteredEntries = entries
          .filter((e) => !e.name.startsWith(".") || e.name === ".env.example")
          .filter((e) => !["node_modules", "dist", "build", ".git"].includes(e.name));
        const topEntries = filteredEntries
          .slice(0, 30)
          .map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
        const statusLines = statusShort ? statusShort.split("\n") : [];

        let pkgSummary = null;
        if (pkgRaw) {
          try {
            const pkg = JSON.parse(pkgRaw);
            pkgSummary = {
              name: pkg.name || "",
              version: pkg.version || "",
              scripts: pkg.scripts ? Object.keys(pkg.scripts).slice(0, 20) : [],
            };
          } catch {
            pkgSummary = null;
          }
        }

        const payload = {
          ok: true,
          workspace: ws,
          branch: branch || "(not a git repo)",
          git_status_short: statusLines.slice(0, 20),
          ...(statusLines.length > 20 ? { git_status_total: statusLines.length, git_status_truncated: true } : {}),
          recent_commits: recentCommits ? recentCommits.split("\n") : [],
          top_level_entries: topEntries,
          ...(filteredEntries.length > 30 ? { top_level_total: filteredEntries.length, top_level_truncated: true } : {}),
          package: pkgSummary,
          handoff_summary: handoffRaw ? sliceHeadTail(handoffRaw, effectiveDocChars) : "",
          plan_summary: planRaw ? sliceHeadTail(planRaw, effectiveDocChars) : "",
        };
        payload.context_version = crypto
          .createHash("sha256")
          .update(JSON.stringify({ w: payload.workspace, b: payload.branch, s: payload.git_status_short, h: payload.handoff_summary }))
          .digest("hex")
          .slice(0, 12);
        const serialized = JSON.stringify(payload);
        const callerKey = resolveGovernanceClientKey();
        const nowMs = Date.now();
        const bState = getExplorationBudgetState(callerKey, { nowMs });
        const bootHit = lookupBootstrapLedger({
          clientKey: callerKey,
          workspaceDir: ws,
          contextVersion: payload.context_version,
          forceReread: Boolean(force_reread),
          nowMs,
        });
        if (bootHit.hit === "stub") {
          setCallGovernanceMeta(callerKey, {
            stub_reason: bootHit.reason,
            dedup_saved_chars: bootHit.savedChars,
            budget_stage: bState.stage,
          });
          return textResult(bootHit.stub);
        }
        if (force_reread) {
          setCallGovernanceMeta(callerKey, { force_reread: true, budget_stage: bState.stage });
        }
        recordBootstrapLedger({
          clientKey: callerKey,
          workspaceDir: ws,
          contextVersion: payload.context_version,
          branch: payload.branch,
          dirtyCount: statusLines.length,
          rawChars: serialized.length,
          nowMs,
        });
        return textResult(serialized);
      } catch (err) {
        return textResult(JSON.stringify({ ok: false, error: err.message }), true);
      }
    },
  );
}

const NOISY_DIFF_PATHSPECS = [
  ":(exclude)package-lock.json",
  ":(exclude)yarn.lock",
  ":(exclude)pnpm-lock.yaml",
  ":(exclude)*.lock",
  ":(exclude)*.min.js",
  ":(exclude)*.min.css",
  ":(exclude)*.map",
  ":(exclude)*.svg",
];

function buildDiffPathspecArgs(files, excludeNoisy) {
  const specs = [];
  if (Array.isArray(files) && files.length > 0) {
    for (const f of files) {
      const clean = String(f || "").trim();
      if (clean && !clean.startsWith("-")) specs.push(clean);
    }
  }
  if (excludeNoisy !== false) {
    specs.push(...NOISY_DIFF_PATHSPECS);
  }
  return specs.length ? ["--", ...specs] : [];
}

/**
 * Git review summary for the main workspace or an isolated task worktree.
 * A managed/recorded worktree path is explicitly allowed past the
 * MAC_MCP_ALLOWED_DIRS guard (it lives outside the repo by design); any
 * other path still goes through assertPathAllowed. Only worktrees this
 * tool created get the exemption.
 */
export async function getGitReviewSummary({
  workspace_dir,
  worktree_path,
  include_diff = true,
  files = null,
  exclude_noisy = true,
  recent_commits = 0,
  commit_ref = "",
  max_diff_chars = 12_000,
} = {}) {
  let ws;
  let baseSha = null;
  let isWorktree = false;
  if (worktree_path && worktree_path.trim()) {
    ws = resolvePath(worktree_path.trim());
    if (!(await isRecordedWorktreePath(ws))) assertPathAllowed(ws);
    const found = await findTaskMetaByWorktreePath(ws);
    baseSha = found?.meta?.worktree_base_sha || null;
    isWorktree = true;
  } else {
    ws = getEffectiveWorkspaceDir(workspace_dir);
  }
  const runGit = async (args) => {
    const { stdout } = await execFileAsync(resolveGit(), ["-C", ws, ...args], {
      timeout: 15_000,
      maxBuffer: 8 * 1024 * 1024,
    });
    return stdout.trimEnd();
  };

  const pathspecArgs = buildDiffPathspecArgs(files, exclude_noisy);
  const [branch, status, stat, stagedStat] = await Promise.all([
    runGit(["rev-parse", "--abbrev-ref", "HEAD"]),
    runGit(["status", "--short"]),
    runGit(["diff", "--stat", ...pathspecArgs]),
    runGit(["diff", "--cached", "--stat", ...pathspecArgs]),
  ]);

  const parts = [
    isWorktree ? `Worktree: ${ws}` : `Repository: ${ws}`,
    `Branch: ${branch}`,
    ...(baseSha ? [`Base commit: ${baseSha}`] : []),
    `\n--- git status --short ---\n${status || "(clean)"}`,
    `\n--- git diff --stat (unstaged) ---\n${stat || "(none)"}`,
  ];
  if (stagedStat) {
    parts.push(`\n--- git diff --cached --stat (staged) ---\n${stagedStat}`);
  }

  if (recent_commits > 0) {
    const logOut = await runGit(["log", `-n${Math.min(20, Math.max(1, recent_commits))}`, "--oneline", "--decorate"]).catch(() => "");
    if (logOut) parts.push(`\n--- recent commits ---\n${logOut}`);
  }

  const GIT_REVIEW_CAPS_BY_TIER = {
    saver: { diffDef: 4_500, diffMax: 5_000, totalWithDiff: 6_000, totalNoDiff: 5_000 },
    balanced: { diffDef: 7_000, diffMax: 8_000, totalWithDiff: 9_000, totalNoDiff: 7_000 },
    full: { diffDef: 10_000, diffMax: 12_000, totalWithDiff: 14_000, totalNoDiff: 10_000 },
  };
  const tierCaps = GIT_REVIEW_CAPS_BY_TIER[getEffectiveBudgetTier()] || GIT_REVIEW_CAPS_BY_TIER.saver;
  const effectiveDiffCap = Math.min(max_diff_chars ?? tierCaps.diffDef, tierCaps.diffMax);
  const cleanRef = String(commit_ref || "").trim();
  if (cleanRef) {
    if (cleanRef.startsWith("-") || /[\s;&|`]/.test(cleanRef)) {
      throw new Error(`Invalid commit_ref "${cleanRef}"`);
    }
    const showArgs = include_diff
      ? ["show", "--stat", "--patch", cleanRef, ...pathspecArgs]
      : ["show", "--stat", "--format=medium", cleanRef, ...pathspecArgs];
    const showOut = await runGit(showArgs);
    if (showOut) parts.push(`\n--- git show ${cleanRef} ---\n${truncateText(showOut, effectiveDiffCap)}`);
  }

  if (include_diff) {
    if (baseSha) {
      // Committed + staged + unstaged tracked changes vs the base the
      // worktree was cut from (untracked files show in status above).
      const baseDiff = await runGit(["diff", baseSha, ...pathspecArgs]).catch(() => "");
      if (baseDiff) {
        parts.push(`\n--- git diff vs base ${String(baseSha).slice(0, 12)} ---\n${truncateText(baseDiff, effectiveDiffCap)}`);
      }
    }
    const diff = await runGit(["diff", ...pathspecArgs]);
    const stagedDiff = await runGit(["diff", "--cached", ...pathspecArgs]);
    if (diff) {
      parts.push(`\n--- git diff (unstaged) ---\n${truncateText(diff, effectiveDiffCap)}`);
    }
    if (stagedDiff) {
      parts.push(`\n--- git diff --cached (staged) ---\n${truncateText(stagedDiff, effectiveDiffCap)}`);
    }
  }

  const combined = parts.join("\n");
  const totalCap = include_diff ? tierCaps.totalWithDiff : tierCaps.totalNoDiff;
  if (combined.length > totalCap) {
    const spillPath = spillOversizedOutput("git_review_summary", combined);
    const spillNote = spillPath ? ` Full summary saved: ${spillPath} (inspect via read_file).` : "";
    const footerTemplate = `\n\n...[truncated ${combined.length} chars; pass files=[...] to inspect specific files.${spillNote}]`;
    const bodyCap = Math.max(400, totalCap - footerTemplate.length - 4);
    const omitted = Math.max(0, combined.length - bodyCap);
    return `${combined.slice(0, bodyCap)}\n\n...[truncated ${omitted} chars; pass files=[...] to inspect specific files.${spillNote}]`;
  }
  return combined;
}
