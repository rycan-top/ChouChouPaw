// Gemini App Auto-Delivery Layer (Item 4):
// Enqueue -> detect Gemini.app -> launch if closed -> defer if user is actively typing ->
// open a new chat session (never pollutes active conversation) -> fill & send via AX/osascript.
// Long tasks send a concise pickup directive asking Gemini to call `queue_next` for full text.
// Failures ALWAYS leave the item pending in the queue with a plain Chinese reason and manual retry
// (no silent drop, no infinite retry). Controlled by setting `auto_deliver_gemini_app` (default ON).
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pasteToGeminiApp } from "./launcher.js";
import { runOsascript } from "../platform.js";

const execFileAsync = promisify(execFile);

export const AUTO_DELIVER_SETTING_KEY = "auto_deliver_gemini_app";
export const LONG_TASK_CHAR_THRESHOLD = 600;
export const LONG_TASK_LINE_THRESHOLD = 12;
export const DEFAULT_TYPING_DEFER_MS = 12_000;
export const MAX_TYPING_DEFERS = 3;

const GEMINI_BUNDLE_ID = "com.google.GeminiMacOS";

/**
 * Test isolation guard (prevents smoke tests / A-step-* test entries from being
 * accidentally auto-delivered into the user's live Gemini.app window).
 */
export function isTestQueueItem(item, { env = process.env } = {}) {
  if (env?.GEMINI_COOP_DISABLE_AUTO_DELIVER === "1" || env?.NODE_ENV === "test") {
    return true;
  }
  if (!item || typeof item !== "object") return false;
  if (item.is_test === true || item.meta?.test === true || item.meta?.is_test === true) {
    return true;
  }
  const src = String(item.source || item.meta?.source || "").toLowerCase();
  if (src === "test" || src === "smoke_test" || src === "e2e_test") return true;
  const content = String(item.content || "").trim();
  if (/^(\[test\]|\[smoke\]|a-step-\d+\b|__test__|smoke[-_ ]?test\b)/i.test(content)) {
    return true;
  }
  return false;
}

/**
 * Decide whether to deliver the full text directly or send a short pickup directive
 * so Gemini calls MCP `queue_next` for long prompts (avoids AX/input overflow).
 */
export function buildGeminiDeliveryPayload(item, composedText = "") {
  const full = String(composedText || item?.content || "").trim();
  const lines = full ? full.split(/\r?\n/).length : 0;
  const isLong = full.length > LONG_TASK_CHAR_THRESHOLD || lines > LONG_TASK_LINE_THRESHOLD;
  if (!isLong) {
    return {
      mode: "direct",
      text: full,
      fullLength: full.length,
    };
  }
  const idHint = item?.id ? `（任务 ID：${item.id}）` : "";
  const firstLine = full.split(/\r?\n/).map((s) => s.trim()).find(Boolean) || "";
  const preview = firstLine.length > 48 ? `${firstLine.slice(0, 48)}…` : firstLine;
  return {
    mode: "pointer",
    text: `请调用 MCP 工具 queue_next 领取队列中的完整任务${idHint}${preview ? `「${preview}」` : ""}并按要求执行。`,
    fullLength: full.length,
  };
}

export async function isGeminiAppRunning({ execFileImpl = execFileAsync, platform = process.platform } = {}) {
  if (platform !== "darwin") return false;
  try {
    const { stdout } = await execFileImpl("/usr/bin/pgrep", ["-f", "/Applications/Gemini.app/Contents/MacOS/Gemini"], { timeout: 2500 });
    return Boolean(String(stdout || "").trim());
  } catch {
    return false;
  }
}

export async function launchGeminiApp({ execFileImpl = execFileAsync, platform = process.platform, waitMs = 3500 } = {}) {
  if (platform !== "darwin") {
    return { ok: false, reason: "unsupported_platform", hint: "当前系统不支持自动拉起 Gemini.app" };
  }
  try {
    await execFileImpl("/usr/bin/open", ["-b", GEMINI_BUNDLE_ID], { timeout: 5000 });
  } catch {
    try {
      await execFileImpl("/usr/bin/open", ["-a", "Gemini"], { timeout: 5000 });
    } catch (err) {
      return {
        ok: false,
        reason: "launch_failed",
        hint: `未找到或无法启动 Gemini.app：${String(err?.message || err).slice(0, 80)}`,
      };
    }
  }
  const deadline = Date.now() + Math.max(500, waitMs);
  while (Date.now() < deadline) {
    if (await isGeminiAppRunning({ execFileImpl, platform })) {
      return { ok: true, launched: true };
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return { ok: false, reason: "launch_timeout", hint: "已尝试启动 Gemini.app，但等待窗口就绪超时，请确认 Gemini.app 正常打开后点重试" };
}

/**
 * Best-effort focus/typing guard: returns true when Gemini.app is currently frontmost
 * AND the user is actively focused inside an editable text field (so we never steal focus mid-sentence).
 */
export async function isUserTypingInGemini({ runOsascriptImpl = runOsascript, platform = process.platform } = {}) {
  if (platform !== "darwin") return false;
  const script = [
    'tell application "System Events"',
    '  set frontProc to first application process whose frontmost is true',
    '  if bundle identifier of frontProc is not "com.google.GeminiMacOS" then return "NO"',
    '  try',
    '    set fEl to value of attribute "AXFocusedUIElement" of frontProc',
    '    set r to value of attribute "AXRole" of fEl',
    '    if r is "AXTextArea" or r is "AXTextField" or r is "AXWebArea" then',
    '      set v to ""',
    '      try',
    '        set v to (value of attribute "AXValue" of fEl) as text',
    '      end try',
    '      if length of v > 0 then return "TYPING"',
    '    end if',
    '  end try',
    '  return "FRONT_IDLE"',
    'end tell',
  ].join("\n");
  try {
    const out = String(await runOsascriptImpl(["-e", script], { timeout: 2000 }) || "").trim();
    return out === "TYPING";
  } catch {
    return false;
  }
}

/**
 * Deliver a single pending queue item to Gemini.app:
 * - Checks auto_deliver_gemini_app toggle (unless manualRetry=true)
 * - Detects/launches Gemini.app if closed
 * - Defers if user is actively typing in Gemini.app (no focus steal)
 * - Claims item (for direct mode) or keeps pending for queue_next pickup (pointer mode)
 * - Opens a new chat session (createNewChat: true) + pastes + auto-sends
 * - On failure: releases claim, leaves item pending in queue, records clear delivery_error (no infinite retry)
 */
/**
 * Returns true when a queue item explicitly targets an existing Gemini conversation
 * (e.g. user selected 目标会话 = "项目重启协助" in the Queue panel).
 * Those items belong to the session-aware queue dispatcher and must NEVER be hijacked
 * by auto-delivery with createNewChat: true.
 */
export function hasTargetedExistingSession(item) {
  if (!item || typeof item !== "object") return false;
  const convId = String(item.gemini_conv_id || "").trim();
  if (convId) return true;
  const sKey = String(item.session_key || "").trim();
  if (sKey && sKey !== "sess_default" && sKey !== "sess_new" && sKey !== "web_new" && sKey !== "sess_gemini_web") {
    return true;
  }
  const sTitle = String(item.session_title || "").trim();
  if (sTitle && sTitle !== "默认会话" && sTitle !== "新会话" && sTitle !== "New chat") {
    return true;
  }
  return false;
}

export async function deliverQueueItemToGeminiApp(item, {
  composedText = "",
  manualRetry = false,
  autoDeliverEnabled = true,
  deferCount = 0,
  platform = process.platform,
  isRunningFn = isGeminiAppRunning,
  launchFn = launchGeminiApp,
  isTypingFn = isUserTypingInGemini,
  pasteFn = pasteToGeminiApp,
  claimFn = null,
  settleFn = null,
  updateDeliveryStateFn = null,
  scheduleRetryFn = null,
} = {}) {
  if (!item || !item.id) {
    return { ok: false, delivered: false, reason: "missing_item", error: "任务不存在" };
  }
  if (!manualRetry && !autoDeliverEnabled) {
    return { ok: true, delivered: false, skipped: true, reason: "disabled" };
  }
  if (!manualRetry && isTestQueueItem(item)) {
    return { ok: true, delivered: false, skipped: true, reason: "test_item_isolated" };
  }
  if (!manualRetry && hasTargetedExistingSession(item)) {
    return { ok: true, delivered: false, skipped: true, reason: "targeted_session_queue" };
  }
  if (item.target_channel === "web" || item.target_channel === "gemini_web") {
    return { ok: true, delivered: false, skipped: true, reason: "web_channel" };
  }
  if (item.is_paused) {
    return { ok: true, delivered: false, skipped: true, reason: "paused" };
  }

  const setState = (delivery_status, delivery_error = "") => {
    if (typeof updateDeliveryStateFn === "function") {
      try { updateDeliveryStateFn(item.id, { delivery_status, delivery_error }); } catch {}
    }
  };

  if (platform !== "darwin") {
    const msg = "当前系统不支持自动投递到 Gemini.app，任务已保留在队列中。";
    setState("failed", msg);
    return { ok: false, delivered: false, reason: "unsupported_platform", error: msg };
  }

  // 1) Detect Gemini.app; launch automatically if closed
  let running = await isRunningFn({ platform });
  let launchedNow = false;
  if (!running) {
    const launchRes = await launchFn({ platform });
    if (!launchRes?.ok) {
      const msg = launchRes?.hint || "无法自动启动 Gemini.app，任务已保留在队列中，请打开 Gemini.app 后点重试。";
      setState("failed", msg);
      return { ok: false, delivered: false, reason: launchRes?.reason || "launch_failed", error: msg };
    }
    running = true;
    launchedNow = true;
  }

  // 2) Focus / typing guard (only when Gemini.app was already open & not a manual retry)
  if (!launchedNow && !manualRetry) {
    const typing = await isTypingFn({ platform });
    if (typing) {
      if (deferCount < MAX_TYPING_DEFERS) {
        const msg = "检测到你正在 Gemini.app 输入，已延迟投递（不抢焦点）";
        setState("delayed", msg);
        if (typeof scheduleRetryFn === "function") {
          scheduleRetryFn(item.id, deferCount + 1, DEFAULT_TYPING_DEFER_MS);
        }
        return { ok: true, delivered: false, delayed: true, reason: "user_typing", error: msg };
      }
      const msg = "你在 Gemini.app 持续输入，已暂停自动投递并保留在队列中，空闲后可点「重新投递」。";
      setState("failed", msg);
      return { ok: false, delivered: false, reason: "typing_timeout", error: msg };
    }
  }

  // 3) Build delivery payload (short direct vs long pointer via queue_next)
  const payload = buildGeminiDeliveryPayload(item, composedText);

  // For direct delivery, atomically claim before pasting so nothing can double-send.
  // For pointer delivery, keep item pending so Gemini's MCP `queue_next` call can pop the full text!
  let claimToken = "";
  if (payload.mode === "direct" && typeof claimFn === "function") {
    claimToken = "ad_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const claimed = claimFn(item.id, claimToken);
    if (!claimed) {
      return { ok: true, delivered: false, skipped: true, reason: "already_claimed" };
    }
  }

  // 4) Always open a new chat session (createNewChat: true) + paste + auto-send
  let pasteRes;
  try {
    pasteRes = await pasteFn(payload.text, {
      autoSend: true,
      createNewChat: true,
      appName: "Gemini",
    });
  } catch (err) {
    pasteRes = {
      ok: false,
      pasted: false,
      auto_sent: false,
      error: String(err?.message || err),
      hint: `自动投递失败：${String(err?.message || err).slice(0, 100)}`,
    };
  }

  if (pasteRes?.pasted) {
    if (payload.mode === "direct" && claimToken && typeof settleFn === "function") {
      settleFn(item.id, claimToken, "sent");
    }
    setState("delivered", "");
    return {
      ok: true,
      delivered: true,
      mode: payload.mode,
      launched: launchedNow,
      createNewChat: true,
    };
  }

  // Failure path: ALWAYS release claim so item stays pending in queue with clear reason
  if (payload.mode === "direct" && claimToken && typeof settleFn === "function") {
    settleFn(item.id, claimToken, "release");
  }
  const reasonMsg = pasteRes?.needs_accessibility
    ? "自动投递失败：缺少 macOS 辅助功能权限（系统设置 → 隐私与安全性 → 辅助功能），任务已保留在队列中。"
    : (pasteRes?.hint || pasteRes?.error || "自动投递到 Gemini.app 失败，任务已保留在队列中，请点击重试。");
  setState("failed", reasonMsg);
  return {
    ok: false,
    delivered: false,
    reason: pasteRes?.needs_accessibility ? "ax_denied" : "paste_failed",
    error: reasonMsg,
  };
}
