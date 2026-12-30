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

// In-memory ephemeral pairing codes (never persisted to disk; cleared on restart)
const activePairTokens = new Map(); // tokenHash -> { createdAt, expiresAt, used }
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
  }
  return next === "1";
}

function pruneExpiredPairTokens(now = Date.now()) {
  for (const [k, v] of activePairTokens.entries()) {
    if (!v || v.used || now >= v.expiresAt) {
      activePairTokens.delete(k);
    }
  }
}

export function createPairingCode({ ttlMs = PAIRING_TTL_MS, now = Date.now() } = {}) {
  pruneExpiredPairTokens(now);
  const rawToken = crypto.randomBytes(24).toString("base64url");
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = now + Math.max(10_000, Number(ttlMs) || PAIRING_TTL_MS);
  activePairTokens.set(tokenHash, {
    createdAt: now,
    expiresAt,
    used: false,
  });
  return {
    token: rawToken,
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
  const raw = String(pairToken || "").trim();
  if (!raw || raw.length < 16) {
    return { ok: false, status: 400, code: "PAIR_INVALID", error: "配对码无效，请重新扫码" };
  }
  pruneExpiredPairTokens(now);
  const hash = sha256Hex(raw);
  const entry = activePairTokens.get(hash);
  if (!entry || entry.used) {
    return { ok: false, status: 401, code: "PAIR_INVALID_OR_USED", error: "二维码已使用或已失效，请在电脑端重新扫码" };
  }
  if (now >= entry.expiresAt) {
    activePairTokens.delete(hash);
    return { ok: false, status: 401, code: "PAIR_EXPIRED", error: "二维码已过期（超过 5 分钟），请在电脑端刷新后重新扫码" };
  }
  // Single-use consumption
  entry.used = true;
  activePairTokens.delete(hash);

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
    summary: "完成扫码配对",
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
    return { ok: false, status: 401, code: "TOKEN_REVOKED", error: "该设备授权已失效，请在电脑端重新扫码配对" };
  }
  if (dev.revoked_at) {
    return { ok: false, status: 401, code: "DEVICE_REVOKED", error: "该设备已停止授权，请在电脑端重新扫码配对" };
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
