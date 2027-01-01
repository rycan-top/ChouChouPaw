// Mobile Remote Pairing, Device Token Vault (SHA-256 hash only) & Audit Log.
// Security invariants:
//   - Master switch defaults to OFF ("0"); when OFF, all mobile API calls are rejected
//     while existing paired device records are preserved for seamless re-enabling.
//   - Pairing tokens are single-use, 5-minute TTL, rate-limited per client IP.
//   - Device bearer tokens are NEVER stored in plaintext on the computer; only SHA-256 hex hashes.
//   - Each paired device can be individually revoked ("停止授权") without affecting others.

import crypto from "node:crypto";
import {
  getSetting,
  setSetting,
  listMobileDevicesDb,
  upsertMobileDeviceDb,
  findMobileDeviceByHashDb,
  touchMobileDeviceDb,
  revokeMobileDeviceDb,
  appendMobileAuditLogDb,
  listMobileAuditLogsDb,
} from "./db.js";

export const PAIRING_TTL_MS = 5 * 60 * 1000;
const PAIR_RATE_WINDOW_MS = 5 * 60 * 1000;
const PAIR_RATE_MAX_ATTEMPTS = 10;
const SHORT_CODE_MAX_FAILS = 5;

// In-memory ephemeral pairing codes (never persisted to disk; cleared on restart)
const activePairTokens = new Map(); // tokenHash -> { createdAt, expiresAt, used, shortCodeHash }
const activeShortCodes = new Map(); // shortCodeHash -> { tokenHash, createdAt, expiresAt, used, failedAttempts }
const pairAttemptBuckets = new Map(); // ipKey -> [timestamps]

export function sha256Hex(raw) {
  return crypto.createHash("sha256").update(String(raw || ""), "utf8").digest("hex");
}

export function isMobileRemoteEnabled() {
  return getSetting("mobile_remote_enabled", "0") === "1";
}

export function setMobileRemoteEnabled(enabled) {
  const next = enabled ? "1" : "0";
  setSetting("mobile_remote_enabled", next);
  if (!enabled) {
    // Immediately invalidate any outstanding one-time pairing codes
    activePairTokens.clear();
    activeShortCodes.clear();
  }
  return next === "1";
}

function pruneExpiredPairTokens(now = Date.now()) {
  for (const [k, v] of activePairTokens.entries()) {
    if (!v || v.used || now >= v.expiresAt) {
      activePairTokens.delete(k);
    }
  }
  for (const [k, v] of activeShortCodes.entries()) {
    if (!v || v.used || now >= v.expiresAt || v.failedAttempts >= SHORT_CODE_MAX_FAILS) {
      if (v?.tokenHash) activePairTokens.delete(v.tokenHash);
      activeShortCodes.delete(k);
    }
  }
}

export function createPairingCode({ ttlMs = PAIRING_TTL_MS, now = Date.now() } = {}) {
  pruneExpiredPairTokens(now);
  const rawToken = crypto.randomBytes(24).toString("base64url");
  const tokenHash = sha256Hex(rawToken);
  let shortCode = "";
  let shortCodeHash = "";
  for (let i = 0; i < 8; i++) {
    const candidate = String(crypto.randomInt(100000, 1000000));
    const h = sha256Hex(`short:${candidate}`);
    if (!activeShortCodes.has(h)) {
      shortCode = candidate;
      shortCodeHash = h;
      break;
    }
  }
  if (!shortCode) {
    shortCode = String(crypto.randomInt(100000, 1000000));
    shortCodeHash = sha256Hex(`short:${shortCode}`);
  }
  const expiresAt = now + Math.max(10_000, Number(ttlMs) || PAIRING_TTL_MS);
  activePairTokens.set(tokenHash, {
    createdAt: now,
    expiresAt,
    used: false,
    shortCodeHash,
  });
  activeShortCodes.set(shortCodeHash, {
    tokenHash,
    createdAt: now,
    expiresAt,
    used: false,
    failedAttempts: 0,
  });
  return {
    token: rawToken,
    short_code: shortCode,
    created_at: new Date(now).toISOString(),
    expires_at: new Date(expiresAt).toISOString(),
    ttl_ms: expiresAt - now,
  };
}

export function checkPairingRateLimit(ipKey = "unknown", now = Date.now()) {
  const key = String(ipKey || "unknown").slice(0, 80);
  const prev = pairAttemptBuckets.get(key) || [];
  const recent = prev.filter((ts) => now - ts < PAIR_RATE_WINDOW_MS);
  if (recent.length >= PAIR_RATE_MAX_ATTEMPTS) {
    pairAttemptBuckets.set(key, recent);
    const retryAfterSec = Math.max(1, Math.ceil((PAIR_RATE_WINDOW_MS - (now - recent[0])) / 1000));
    return { allowed: false, retryAfterSec };
  }
  recent.push(now);
  pairAttemptBuckets.set(key, recent);
  if (pairAttemptBuckets.size > 500) {
    const firstKey = pairAttemptBuckets.keys().next().value;
    if (firstKey) pairAttemptBuckets.delete(firstKey);
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function resetMobileAuthRuntimeState() {
  activePairTokens.clear();
  activeShortCodes.clear();
  pairAttemptBuckets.clear();
}

export function parseDeviceLabelFromUserAgent(ua = "", explicitName = "") {
  const cleanExplicit = String(explicitName || "").trim().slice(0, 48);
  if (cleanExplicit) return cleanExplicit;
  const s = String(ua || "");
  if (/iPhone/i.test(s)) {
    if (/CriOS/i.test(s)) return "iPhone · Chrome";
    if (/EdgiOS/i.test(s)) return "iPhone · Edge";
    return "iPhone · Safari";
  }
  if (/iPad/i.test(s)) return "iPad · Safari";
  if (/Android/i.test(s)) {
    if (/MicroMessenger/i.test(s)) return "Android · 微信";
    if (/Chrome/i.test(s)) return "Android · Chrome";
    return "Android 手机";
  }
  return "移动设备";
}

export function exchangePairingCode({
  pairToken,
  pairCode,
  deviceName = "",
  userAgent = "",
  ipKey = "unknown",
  now = Date.now(),
} = {}) {
  if (!isMobileRemoteEnabled()) {
    return { ok: false, status: 403, code: "MOBILE_DISABLED", error: "电脑已关闭移动连接" };
  }
  const rl = checkPairingRateLimit(ipKey, now);
  if (!rl.allowed) {
    return {
      ok: false,
      status: 429,
      code: "RATE_LIMITED",
      error: `配对尝试过于频繁，请 ${rl.retryAfterSec} 秒后再试`,
      retry_after: rl.retryAfterSec,
    };
  }
  pruneExpiredPairTokens(now);

  const rawCode = String(pairCode || "").replace(/[\s-]+/g, "").trim();
  const rawToken = String(pairToken || "").trim();
  const compactToken = rawToken.replace(/[\s-]+/g, "");
  const isSixDigitCode = /^\d{6}$/.test(rawCode) || (!rawCode && /^\d{6}$/.test(compactToken));
  let pairedViaCode = false;

  if (isSixDigitCode) {
    const digits = /^\d{6}$/.test(rawCode) ? rawCode : compactToken;
    const scHash = sha256Hex(`short:${digits}`);
    const scEntry = activeShortCodes.get(scHash);
    if (!scEntry || scEntry.used) {
      // Increment failedAttempts on all active short codes to prevent brute-force guessing
      let invalidated = false;
      for (const [k, v] of activeShortCodes.entries()) {
        v.failedAttempts = (v.failedAttempts || 0) + 1;
        if (v.failedAttempts >= SHORT_CODE_MAX_FAILS) {
          if (v.tokenHash) activePairTokens.delete(v.tokenHash);
          activeShortCodes.delete(k);
          invalidated = true;
        }
      }
      return {
        ok: false,
        status: 401,
        code: invalidated ? "PAIR_CODE_LOCKED" : "PAIR_INVALID_OR_USED",
        error: invalidated
          ? "配对码连续输错次数过多，当前配对码已作废，请在电脑端刷新后重试"
          : "配对码错误或已失效，请核对电脑上的 6 位数字配对码",
      };
    }
    if (now >= scEntry.expiresAt) {
      if (scEntry.tokenHash) activePairTokens.delete(scEntry.tokenHash);
      activeShortCodes.delete(scHash);
      return { ok: false, status: 401, code: "PAIR_EXPIRED", error: "配对码已过期（超过 5 分钟），请在电脑端刷新后重试" };
    }
    scEntry.used = true;
    activeShortCodes.delete(scHash);
    if (scEntry.tokenHash) activePairTokens.delete(scEntry.tokenHash);
    pairedViaCode = true;
  } else {
    if (!rawToken || rawToken.length < 16) {
      return { ok: false, status: 400, code: "PAIR_INVALID", error: "配对码无效，请重新扫码或输入 6 位配对码" };
    }
    const hash = sha256Hex(rawToken);
    const entry = activePairTokens.get(hash);
    if (!entry || entry.used) {
      return { ok: false, status: 401, code: "PAIR_INVALID_OR_USED", error: "二维码已使用或已失效，请在电脑端重新扫码" };
    }
    if (now >= entry.expiresAt) {
      if (entry.shortCodeHash) activeShortCodes.delete(entry.shortCodeHash);
      activePairTokens.delete(hash);
      return { ok: false, status: 401, code: "PAIR_EXPIRED", error: "二维码已过期（超过 5 分钟），请在电脑端刷新后重新扫码" };
    }
    // Single-use consumption
    entry.used = true;
    activePairTokens.delete(hash);
    if (entry.shortCodeHash) activeShortCodes.delete(entry.shortCodeHash);
  }

  const deviceId = `mob_${crypto.randomBytes(6).toString("hex")}`;
  const bearerToken = `gcm_${crypto.randomBytes(32).toString("base64url")}`;
  const bearerHash = sha256Hex(bearerToken);
  const label = parseDeviceLabelFromUserAgent(userAgent, deviceName);
  const device = upsertMobileDeviceDb({
    id: deviceId,
    name: label,
    token_hash: bearerHash,
    user_agent: String(userAgent || "").slice(0, 180),
  });
  appendMobileAuditLogDb({
    device_id: device.id,
    device_name: device.name,
    action: "pair",
    target_id: device.id,
    summary: pairedViaCode ? "完成 6 位配对码配对" : "完成扫码配对",
  });
  return {
    ok: true,
    status: 200,
    token: bearerToken,
    device: sanitizeDeviceForView(device),
  };
}

export function verifyMobileBearerToken(bearerToken) {
  if (!isMobileRemoteEnabled()) {
    return { ok: false, status: 403, code: "MOBILE_DISABLED", error: "电脑已关闭移动连接" };
  }
  const raw = String(bearerToken || "").trim();
  if (!raw) {
    return { ok: false, status: 401, code: "UNAUTHORIZED", error: "尚未配对，请用手机扫描电脑上的配对二维码" };
  }
  const hash = sha256Hex(raw);
  const dev = findMobileDeviceByHashDb(hash);
  if (!dev) {
    return { ok: false, status: 401, code: "TOKEN_REVOKED", error: "这台手机的授权已被电脑停止。如需继续使用，请在电脑上重新配对。" };
  }
  if (dev.revoked_at) {
    return { ok: false, status: 401, code: "DEVICE_REVOKED", error: "这台手机的授权已被电脑停止。如需继续使用，请在电脑上重新配对。" };
  }
  touchMobileDeviceDb(dev.id);
  return { ok: true, status: 200, device: sanitizeDeviceForView(dev) };
}

export function sanitizeDeviceForView(dev) {
  if (!dev) return null;
  return {
    id: dev.id,
    name: dev.name,
    paired_at: dev.paired_at,
    last_seen_at: dev.last_seen_at,
    revoked_at: dev.revoked_at || "",
    active: !dev.revoked_at,
  };
}

export function listPairedDevices({ includeRevoked = false } = {}) {
  return listMobileDevicesDb({ includeRevoked }).map(sanitizeDeviceForView);
}

export function revokePairedDevice(deviceId) {
  const id = String(deviceId || "").trim();
  if (!id) return { ok: false, error: "缺少设备 ID" };
  const dev = revokeMobileDeviceDb(id);
  if (!dev) return { ok: false, error: "未找到该设备" };
  appendMobileAuditLogDb({
    device_id: dev.id,
    device_name: dev.name,
    action: "revoke",
    target_id: dev.id,
    summary: "电脑端停止授权",
  });
  return { ok: true, device: sanitizeDeviceForView(dev) };
}

export function recordMobileAudit({ device, action, target_id = "", summary = "" } = {}) {
  return appendMobileAuditLogDb({
    device_id: device?.id || "",
    device_name: device?.name || "移动设备",
    action: String(action || "unknown").slice(0, 48),
    target_id: String(target_id || "").slice(0, 80),
    summary: String(summary || "").slice(0, 240),
  });
}

export function listMobileAuditLogs(limit = 50) {
  return listMobileAuditLogsDb(limit);
}
