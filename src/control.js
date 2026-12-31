import { homeDir } from "./platform.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolvePath } from "./utils.js";

export function getControlStatePath(overridePath) {
  if (overridePath) return resolvePath(overridePath);
  const envVal = process.env.MAC_MCP_CONTROL_STATE_PATH?.trim();
  if (envVal) return resolvePath(envVal);
  return path.join(homeDir(), ".gemini", "mac-mcp-run", "control-state.json");
}

function sanitizeServerName(name) {
  return String(name || "").trim().slice(0, 80);
}

function clampInt(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

const VALID_BUDGET_TIERS = new Set(["saver", "balanced", "full"]);
const VALID_HANDOFF_MODES = new Set(["remind", "auto", "off"]);
const VALID_HANDOFF_REMIND_LEVELS = new Set(["standard", "quiet"]);

export const HANDOFF_REMIND_THRESHOLDS = Object.freeze({
  standard: 250_000,
  quiet: 500_000,
});

function normalizeBudgetTier(raw, fallback = "saver") {
  const v = String(raw ?? "").trim().toLowerCase();
  return VALID_BUDGET_TIERS.has(v) ? v : fallback;
}

function normalizeHandoffMode(raw, fallback = "remind") {
  const v = String(raw ?? "").trim().toLowerCase();
  return VALID_HANDOFF_MODES.has(v) ? v : fallback;
}

function normalizeHandoffRemindLevel(raw, fallback = "standard") {
  const v = String(raw ?? "").trim().toLowerCase();
  return VALID_HANDOFF_REMIND_LEVELS.has(v) ? v : fallback;
}

export function getSegmentThresholdForLevel(level = "standard") {
  const envOverride = Number(process.env.MAC_MCP_SEGMENT_THRESHOLD_CHARS);
  if (Number.isFinite(envOverride) && envOverride >= 1_000 && envOverride <= 5_000_000) {
    return Math.round(envOverride);
  }
  const norm = normalizeHandoffRemindLevel(level, "standard");
  return HANDOFF_REMIND_THRESHOLDS[norm] || HANDOFF_REMIND_THRESHOLDS.standard;
}

/**
 * Read current local pause/emergency-stop control state and custom MCP server name.
 * Legacy numeric handoff thresholds (contextWeightCharThreshold / contextWeightCallThreshold)
 * are intentionally dropped on load/migration so small legacy thresholds never carry over.
 */
export function getControlState(overridePath) {
  const filePath = getControlStatePath(overridePath);
  const envName = sanitizeServerName(process.env.MAC_MCP_SERVER_NAME);
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const savedName = typeof raw?.serverName === "string" ? sanitizeServerName(raw.serverName) : "";
    const quotaSaverEnabled = raw?.quotaSaverEnabled !== undefined ? Boolean(raw.quotaSaverEnabled) : true;
    const explorationGuardEnabled = raw?.explorationGuardEnabled !== undefined ? Boolean(raw.explorationGuardEnabled) : true;
    const budgetTier = normalizeBudgetTier(raw?.budgetTier, "saver");
    const handoffMode = normalizeHandoffMode(raw?.handoffMode, "remind");
    const handoffRemindLevel = normalizeHandoffRemindLevel(raw?.handoffRemindLevel, "standard");
    const heavyTaskHintEnabled = raw?.heavyTaskHintEnabled !== undefined ? Boolean(raw.heavyTaskHintEnabled) : true;
    const segmentCharThreshold = getSegmentThresholdForLevel(handoffRemindLevel);
    return {
      paused: Boolean(raw?.paused),
      reason: typeof raw?.reason === "string" ? raw.reason : "",
      serverName: savedName,
      effectiveServerName: savedName || envName || "mac-mcp-server",
      replyNotifyEnabled: raw?.replyNotifyEnabled !== undefined ? Boolean(raw.replyNotifyEnabled) : true,
      replyNotifySkipFrontmost: raw?.replyNotifySkipFrontmost !== undefined ? Boolean(raw.replyNotifySkipFrontmost) : true,
      longSessionRemindEnabled: false,
      longSessionTurnThreshold: clampInt(raw?.longSessionTurnThreshold, 5, 200, 20),
      longSessionCharThreshold: clampInt(raw?.longSessionCharThreshold, 20_000, 500_000, 70_000),
      quotaSaverEnabled,
      explorationGuardEnabled,
      budgetTier,
      effectiveBudgetTier: quotaSaverEnabled ? budgetTier : "full",
      handoffMode,
      handoffRemindLevel,
      segmentCharThreshold,
      heavyTaskHintEnabled,
      transportTraceEnabled: typeof raw?.transportTraceEnabled === "boolean" ? raw.transportTraceEnabled : null,
      updatedAt: typeof raw?.updatedAt === "string" ? raw.updatedAt : null,
      statePath: filePath,
    };
  } catch {
    const segmentCharThreshold = getSegmentThresholdForLevel("standard");
    return {
      paused: false,
      reason: "",
      serverName: "",
      effectiveServerName: envName || "mac-mcp-server",
      replyNotifyEnabled: true,
      replyNotifySkipFrontmost: true,
      longSessionRemindEnabled: false,
      longSessionTurnThreshold: 20,
      longSessionCharThreshold: 70_000,
      quotaSaverEnabled: true,
      explorationGuardEnabled: true,
      budgetTier: "saver",
      effectiveBudgetTier: "saver",
      handoffMode: "remind",
      handoffRemindLevel: "standard",
      segmentCharThreshold,
      heavyTaskHintEnabled: true,
      transportTraceEnabled: null,
      updatedAt: null,
      statePath: filePath,
    };
  }
}

export function getEffectiveBudgetTier(overridePath) {
  const envTier = String(process.env.MAC_MCP_BUDGET_TIER || "").trim().toLowerCase();
  if (VALID_BUDGET_TIERS.has(envTier)) return envTier;
  return getControlState(overridePath).effectiveBudgetTier;
}

export function getEffectiveServerName(overridePath) {
  return getControlState(overridePath).effectiveServerName;
}

function writeControlStateAtomic(filePath, next) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.chmodSync(tmpPath, 0o600);
  fs.renameSync(tmpPath, filePath);
}

function basePersistedState(prev) {
  return {
    paused: Boolean(prev.paused),
    reason: prev.reason || "",
    serverName: prev.serverName || "",
    replyNotifyEnabled: prev.replyNotifyEnabled,
    replyNotifySkipFrontmost: prev.replyNotifySkipFrontmost,
    longSessionRemindEnabled: prev.longSessionRemindEnabled,
    longSessionTurnThreshold: prev.longSessionTurnThreshold,
    longSessionCharThreshold: prev.longSessionCharThreshold,
    quotaSaverEnabled: prev.quotaSaverEnabled !== undefined ? Boolean(prev.quotaSaverEnabled) : true,
    explorationGuardEnabled: prev.explorationGuardEnabled !== undefined ? Boolean(prev.explorationGuardEnabled) : true,
    budgetTier: normalizeBudgetTier(prev.budgetTier, "saver"),
    handoffMode: normalizeHandoffMode(prev.handoffMode, "remind"),
    handoffRemindLevel: normalizeHandoffRemindLevel(prev.handoffRemindLevel, "standard"),
    heavyTaskHintEnabled: prev.heavyTaskHintEnabled !== undefined ? Boolean(prev.heavyTaskHintEnabled) : true,
    ...(typeof prev.transportTraceEnabled === "boolean" ? { transportTraceEnabled: prev.transportTraceEnabled } : {}),
  };
}

/**
 * Update local pause/emergency-stop control state atomically.
 */
export function setControlPaused(paused, reason = "", overridePath) {
  const prev = getControlState(overridePath);
  const filePath = prev.statePath;
  const next = {
    ...basePersistedState(prev),
    paused: Boolean(paused),
    reason: String(reason || "").trim(),
    updatedAt: new Date().toISOString(),
  };
  writeControlStateAtomic(filePath, next);
  return getControlState(overridePath);
}

/**
 * Persist custom MCP server name atomically (empty string clears override and falls back to env/default).
 */
export function setControlServerName(serverName = "", overridePath) {
  const prev = getControlState(overridePath);
  const filePath = prev.statePath;
  const next = {
    ...basePersistedState(prev),
    serverName: sanitizeServerName(serverName),
    updatedAt: new Date().toISOString(),
  };
  writeControlStateAtomic(filePath, next);
  return getControlState(overridePath);
}

/**
 * Persist opt-in HTTP / JSON-RPC transport trace switch atomically (takes effect immediately without restart).
 */
export function setControlTransportTrace(enabled, overridePath) {
  const prev = getControlState(overridePath);
  const filePath = prev.statePath;
  const next = {
    ...basePersistedState(prev),
    transportTraceEnabled: Boolean(enabled),
    updatedAt: new Date().toISOString(),
  };
  writeControlStateAtomic(filePath, next);
  return getControlState(overridePath);
}

/**
 * Persist reply-completion desktop notification settings atomically.
 */
export function setControlReplyNotify({
  enabled,
  skipFrontmost,
  longSessionRemindEnabled,
  longSessionTurnThreshold,
  longSessionCharThreshold,
} = {}, overridePath) {
  const prev = getControlState(overridePath);
  const filePath = prev.statePath;
  const next = {
    ...basePersistedState(prev),
    replyNotifyEnabled: enabled !== undefined ? Boolean(enabled) : prev.replyNotifyEnabled,
    replyNotifySkipFrontmost: skipFrontmost !== undefined ? Boolean(skipFrontmost) : prev.replyNotifySkipFrontmost,
    longSessionRemindEnabled:
      longSessionRemindEnabled !== undefined ? Boolean(longSessionRemindEnabled) : prev.longSessionRemindEnabled,
    longSessionTurnThreshold:
      longSessionTurnThreshold !== undefined
        ? clampInt(longSessionTurnThreshold, 5, 200, prev.longSessionTurnThreshold)
        : prev.longSessionTurnThreshold,
    longSessionCharThreshold:
      longSessionCharThreshold !== undefined
        ? clampInt(longSessionCharThreshold, 20_000, 500_000, prev.longSessionCharThreshold)
        : prev.longSessionCharThreshold,
    updatedAt: new Date().toISOString(),
  };
  writeControlStateAtomic(filePath, next);
  return getControlState(overridePath);
}

/**
 * Persist quota-saver mode, response budget tier, and boundary continuation settings.
 */
export function setControlQuotaSaver({
  quotaSaverEnabled,
  explorationGuardEnabled,
  budgetTier,
  handoffMode,
  handoffRemindLevel,
  heavyTaskHintEnabled,
} = {}, overridePath) {
  const prev = getControlState(overridePath);
  const filePath = prev.statePath;
  const next = {
    ...basePersistedState(prev),
    ...(quotaSaverEnabled !== undefined ? { quotaSaverEnabled: Boolean(quotaSaverEnabled) } : {}),
    ...(explorationGuardEnabled !== undefined ? { explorationGuardEnabled: Boolean(explorationGuardEnabled) } : {}),
    ...(budgetTier !== undefined ? { budgetTier: normalizeBudgetTier(budgetTier, prev.budgetTier) } : {}),
    ...(handoffMode !== undefined ? { handoffMode: normalizeHandoffMode(handoffMode, prev.handoffMode) } : {}),
    ...(handoffRemindLevel !== undefined ? { handoffRemindLevel: normalizeHandoffRemindLevel(handoffRemindLevel, prev.handoffRemindLevel) } : {}),
    ...(heavyTaskHintEnabled !== undefined ? { heavyTaskHintEnabled: Boolean(heavyTaskHintEnabled) } : {}),
    updatedAt: new Date().toISOString(),
  };
  writeControlStateAtomic(filePath, next);
  return getControlState(overridePath);
}
