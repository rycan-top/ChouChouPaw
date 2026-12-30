/**
 * Trae CN Credits Unofficial Channel Unit Tests:
 * 1. tc envelope encryption/decryption round-trip (header, SHA-512 verification, PKCS7 unpad, invalid header/hash rejection).
 * 2. Default OFF per-account unofficial switch -> 0 network requests, status=disabled.
 * 3. Switch ON -> POST https://api.trae.cn/trae/api/v2/pay/web_user_ent_usage with Cloud-IDE-JWT header & {} body; parses total_balance/total_quota/earliest_expire_time_ms/expiring_soon_credits.
 * 4. Expired token / decrypt failure / HTTP 401 / JSON code 1001 -> preserves last-good numbers (stale=true), prompts re-login in Trae, never touches refreshToken, never leaks JWT.
 * 5. Trae International stays unavailable (0 requests) and SG/trae.ai storage auth is ignored by Trae CN reader.
 * 6. Auto-discovery (scanInstalledProviders + discoverLocalAccounts) detects Trae CN without leaking token.
 */
import assert from "node:assert/strict";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-trae-cn-test-"));
const fakeHome = path.join(tmpDir, "home");
fs.mkdirSync(fakeHome, { recursive: true });
process.env.GC_PROVIDERS_DIR = path.join(tmpDir, "providers");
process.env.GC_DISABLE_HOST_KEYCHAIN = "1";

const {
  decryptTraeStorageValue,
  readTraeCnLocalAuth,
  readTraeCnLocalMeta,
  parseTraeCnUsage,
  fetchQuota,
  scanInstalledProviders,
} = await import("../src/cooperation/providers.js");
const { discoverLocalAccounts } = await import("../src/cooperation/account_discovery.js");
const {
  defaultQuotaEngine,
  PROVIDER_CHANNEL_META,
  redactSensitiveText,
} = await import("../src/cooperation/quota_model.js");
const { CLIENT_SCRIPT_PART: PROV_JS } = await import("../src/cooperation/web_client_providers.js");

const SALT_A = Buffer.from([
  82, 9, 106, 213, 48, 54, 165, 56, 191, 64, 163, 158, 129, 243, 215, 251,
  124, 227, 57, 130, 155, 47, 255, 135, 52, 142, 67, 68, 196, 222, 233, 203,
  84, 123, 148, 50, 166, 194, 35, 61, 238, 76, 149, 11, 66, 250, 195, 78,
  8, 46, 161, 102, 40, 217, 36, 178, 118, 91, 162, 73, 109, 139, 209, 37,
]);
const SALT_B = Buffer.from([
  31, 221, 168, 51, 136, 7, 199, 49, 177, 18, 16, 89, 39, 128, 236, 95,
  96, 81, 127, 169, 25, 181, 74, 13, 45, 229, 122, 159, 147, 201, 156, 239,
  160, 224, 59, 77, 174, 42, 245, 176, 200, 235, 187, 60, 131, 83, 153, 97,
  23, 43, 4, 126, 186, 119, 214, 38, 225, 105, 20, 99, 85, 33, 12, 125,
]);

function encryptTcEnvelope(plainJsonObj) {
  const header = Buffer.from([0x74, 0x63, 0x05, 0x10, 0x00, 0x00]);
  const random = randomBytes(32);
  const salt = Buffer.alloc(SALT_A.length);
  for (let i = 0; i < SALT_A.length; i += 1) salt[i] = SALT_A[i] ^ SALT_B[i];
  const hashOfRandom = createHash("sha512").update(random).digest();
  const finalHash = createHash("sha512").update(Buffer.concat([hashOfRandom, salt])).digest();
  const key = finalHash.subarray(0, 16);
  const iv = finalHash.subarray(16, 32);
  const body = Buffer.from(JSON.stringify(plainJsonObj), "utf8");
  const bodyHash = createHash("sha512").update(body).digest();
  const padLen = 16 - (body.length % 16);
  const paddedBody = Buffer.concat([body, Buffer.alloc(padLen, padLen)]);
  const cipher = createCipheriv("aes-128-cbc", key, iv);
  cipher.setAutoPadding(false);
  const ciphertext = Buffer.concat([cipher.update(Buffer.concat([bodyHash, paddedBody])), cipher.final()]);
  return Buffer.concat([header, random, ciphertext]).toString("base64");
}

try {
  // 1. tc envelope round-trip & integrity checks
  const sampleAuth = {
    token: "eyJhbGciOiJIUzI1NiJ9.eyJ1aWQiOiIxMjM0NSJ9.traeSecretSig987654",
    refreshToken: "rt_must_never_be_used_or_returned",
    expiredAt: new Date(Date.now() + 3600_000).toISOString(),
    userId: "u_99887766",
    host: "https://api.trae.cn",
    userRegion: "CN",
    account: { username: "can_dev" },
  };
  const b64 = encryptTcEnvelope(sampleAuth);
  const decrypted = JSON.parse(decryptTraeStorageValue(b64));
  assert.equal(decrypted.token, sampleAuth.token);
  assert.equal(decrypted.userId, "u_99887766");

  // Bad header rejected
  const badBuf = Buffer.from(b64, "base64");
  badBuf[0] = 0x00;
  assert.throws(() => decryptTraeStorageValue(badBuf.toString("base64")), /unknown encryption header/i);

  // Tampered ciphertext fails SHA-512 verification
  const tamperedBuf = Buffer.from(b64, "base64");
  tamperedBuf[tamperedBuf.length - 1] ^= 0xff;
  assert.throws(() => decryptTraeStorageValue(tamperedBuf.toString("base64")), /hash verification failed/i);

  // Write macOS-layout Trae CN storage.json
  const storageDir = path.join(fakeHome, "Library", "Application Support", "Trae CN", "User", "globalStorage");
  fs.mkdirSync(storageDir, { recursive: true });
  const storagePath = path.join(storageDir, "storage.json");
  fs.writeFileSync(storagePath, JSON.stringify({
    "iCubeAuthInfo://icube.cloudide": b64,
  }), "utf8");

  // readTraeCnLocalAuth never returns refreshToken; readTraeCnLocalMeta never returns token
  const authRead = readTraeCnLocalAuth({ storagePath });
  assert.equal(authRead.found, true);
  assert.equal(authRead.decryptFailed, false);
  assert.equal(authRead.expired, false);
  assert.equal(authRead.token, sampleAuth.token);
  assert.equal(authRead.accountLabel, "can_dev");
  assert.equal("refreshToken" in authRead, false, "must never read/expose refreshToken");

  const metaRead = readTraeCnLocalMeta({ storagePath });
  assert.equal(metaRead.found, true);
  assert.equal("token" in metaRead, false, "meta reader must never expose token");

  // 2. Default OFF switch -> 0 network requests
  assert.equal(PROVIDER_CHANNEL_META.trae.source, "unofficial");
  assert.equal(PROVIDER_CHANNEL_META.trae.toggleable, true);
  assert.equal(PROVIDER_CHANNEL_META.trae.defaultEnabled, false);
  assert.equal(PROVIDER_CHANNEL_META["trae-intl"].source, "unavailable");
  assert.equal(PROVIDER_CHANNEL_META["trae-intl"].toggleable, false);
  assert.equal(defaultQuotaEngine.isChannelEnabled("trae", "trae-1"), false);

  let reqCount = 0;
  const offSnap = await fetchQuota(
    { id: "trae", name: "Trae", adapter: "local_auto", baseUrl: "https://api.trae.cn" },
    { id: "trae-1", label: "主账号", authRef: "keychain:quota:trae-1" },
    async () => { reqCount += 1; return { ok: true, status: 200, json: async () => ({}) }; },
    { traeStoragePath: storagePath },
  );
  assert.equal(reqCount, 0, "Trae CN must make 0 requests when switch is OFF");
  assert.equal(offSnap.status, "disabled");
  assert.equal(offSnap.errorCode, "channel_disabled");

  // 3. Switch ON -> Cloud-IDE-JWT header, POST {}, parses credits + expiry + percentage
  defaultQuotaEngine.setChannelEnabled("trae", true, "trae-1");
  const expireMs = Date.now() + 12 * 86400_000;
  const mockUsageResp = {
    total_balance: 1747.83,
    total_quota: 1750,
    is_credits_billing: true,
    expiring_soon_credits: 250,
    balance_summary: [{ balance: 1747.83 }],
    credit_category_summaries: [
      {
        category_name: "月度套餐积分",
        remaining_credits: 1747.83,
        quota_credits: 1750,
        earliest_expire_time_ms: expireMs,
        earliest_expiring_credits: 250,
      },
    ],
  };

  let seenUrl = "";
  let seenMethod = "";
  let seenHeaders = null;
  let seenBody = "";
  const okSnap = await fetchQuota(
    { id: "trae", name: "Trae", adapter: "local_auto", baseUrl: "https://api.trae.cn" },
    { id: "trae-1", label: "主账号", authRef: "keychain:quota:trae-1" },
    async (u, opts) => {
      seenUrl = String(u);
      seenMethod = opts.method;
      seenHeaders = opts.headers;
      seenBody = opts.body;
      return { ok: true, status: 200, json: async () => mockUsageResp };
    },
    { traeStoragePath: storagePath },
  );

  assert.equal(seenUrl, "https://api.trae.cn/trae/api/v2/pay/web_user_ent_usage");
  assert.equal(seenMethod, "POST");
  assert.equal(seenHeaders.Authorization, `Cloud-IDE-JWT ${sampleAuth.token}`);
  assert.equal(seenHeaders["Content-Type"], "application/json");
  assert.equal(seenBody, "{}");
  assert.equal(okSnap.source, "unofficial");
  assert.equal(okSnap.credits.remaining, 1747.83);
  assert.equal(okSnap.credits.total, 1750);
  assert.equal(okSnap.credits.expiringSoonCredits, 250);
  assert.equal(okSnap.credits.expiresAt, new Date(expireMs).toISOString());
  assert.equal(okSnap.windows.length, 1);
  assert.equal(okSnap.windows[0].remaining, 1747.83);
  assert.equal(okSnap.windows[0].total, 1750);
  assert.equal(okSnap.unifiedRecord?.status, "ok");
  assert.equal(okSnap.unifiedRecord?.source, "unofficial");
  assert.equal(JSON.stringify(okSnap).includes(sampleAuth.token), false, "JWT must never appear in snapshot");

  // 4. Token expiry / HTTP 401 / JSON code 1001 / decrypt failure -> preserve last-good numbers, prompt re-login, zero refresh calls
  const err401Snap = await fetchQuota(
    { id: "trae", name: "Trae", adapter: "local_auto", baseUrl: "https://api.trae.cn" },
    { id: "trae-1", label: "主账号", authRef: "keychain:quota:trae-1" },
    async () => ({ ok: false, status: 401, json: async () => ({ code: 1001, message: `bad Cloud-IDE-JWT ${sampleAuth.token}` }) }),
    { traeStoragePath: storagePath },
    { force: true },
  );
  assert.equal(err401Snap.unifiedRecord?.status, "login_expired");
  assert.equal(err401Snap.stale, true);
  assert.equal(err401Snap.credits?.remaining, 1747.83, "401 must preserve last-good credits");
  assert.equal(err401Snap.windows?.[0]?.remaining, 1747.83, "401 must preserve last-good window");
  assert.ok(String(err401Snap.unifiedRecord?.statusMessage || "").includes("Trae"), "prompt user to re-login in Trae");
  assert.equal(JSON.stringify(err401Snap).includes(sampleAuth.token), false, "token must never leak on 401");

  // JSON 200 with code 1001
  const code1001Snap = await fetchQuota(
    { id: "trae", name: "Trae", adapter: "local_auto", baseUrl: "https://api.trae.cn" },
    { id: "trae-1", label: "主账号", authRef: "keychain:quota:trae-1" },
    async () => ({ ok: true, status: 200, json: async () => ({ code: 1001 }) }),
    { traeStoragePath: storagePath },
    { force: true },
  );
  assert.equal(code1001Snap.unifiedRecord?.status, "login_expired");
  assert.equal(code1001Snap.stale, true);
  assert.equal(code1001Snap.credits?.remaining, 1747.83);

  // Decrypt failure preserves last-good numbers and makes 0 HTTP calls
  const corruptPath = path.join(tmpDir, "corrupt-storage.json");
  fs.writeFileSync(corruptPath, JSON.stringify({ "iCubeAuthInfo://icube.cloudide": "bm90LWEtdmFsaWQtdGMtZW52ZWxvcGUtMTIzNDU2Nzg5MA==" }), "utf8");
  const decFailSnap = await fetchQuota(
    { id: "trae", name: "Trae", adapter: "local_auto", baseUrl: "https://api.trae.cn" },
    { id: "trae-1", label: "主账号", authRef: "keychain:quota:trae-1" },
    async () => { throw new Error("Must not call network on decrypt failure"); },
    { traeStoragePath: corruptPath },
    { force: true },
  );
  assert.equal(decFailSnap.unifiedRecord?.status, "login_expired");
  assert.equal(decFailSnap.stale, true);
  assert.equal(decFailSnap.credits?.remaining, 1747.83, "decrypt failure must preserve last-good credits");

  // Expired local token makes 0 HTTP calls & preserves last-good numbers
  const expiredPath = path.join(tmpDir, "expired-storage.json");
  fs.writeFileSync(expiredPath, JSON.stringify({
    "iCubeAuthInfo://icube.cloudide": encryptTcEnvelope({
      ...sampleAuth,
      expiredAt: new Date(Date.now() - 60_000).toISOString(),
    }),
  }), "utf8");
  const expSnap = await fetchQuota(
    { id: "trae", name: "Trae", adapter: "local_auto", baseUrl: "https://api.trae.cn" },
    { id: "trae-1", label: "主账号", authRef: "keychain:quota:trae-1" },
    async () => { throw new Error("Must not call network when local token is already expired"); },
    { traeStoragePath: expiredPath },
    { force: true },
  );
  assert.equal(expSnap.unifiedRecord?.status, "login_expired");
  assert.equal(expSnap.stale, true);
  assert.equal(expSnap.credits?.remaining, 1747.83);

  // Redaction of Cloud-IDE-JWT header
  assert.equal(
    redactSensitiveText("Authorization: Cloud-IDE-JWT abcdef1234567890"),
    "Authorization: Cloud-IDE-JWT [REDACTED]",
  );

  // 5. SG / International auth ignored by Trae CN reader, and trae-intl stays unavailable
  const sgPath = path.join(tmpDir, "sg-storage.json");
  fs.writeFileSync(sgPath, JSON.stringify({
    "iCubeAuthInfo://icube.cloudide": encryptTcEnvelope({
      ...sampleAuth,
      host: "https://api-sg.trae.ai",
      userRegion: "SG",
    }),
  }), "utf8");
  assert.equal(readTraeCnLocalAuth({ storagePath: sgPath }).found, false, "SG/trae.ai auth must not be read as Trae CN");

  const intlSnap = await fetchQuota(
    { id: "trae-intl", name: "Trae（国际版）", adapter: "unavailable", baseUrl: "" },
    { id: "trae-intl-1", label: "intl", authRef: "keychain:quota:trae-intl-1" },
    async () => { throw new Error("trae-intl must make 0 requests"); },
  );
  assert.equal(intlSnap.source, "unavailable");

  // 6. Auto-discovery & UI wiring
  const installed = scanInstalledProviders({ homeOverride: fakeHome, platformOverride: "darwin", skipEnv: true });
  const traeInstalled = installed.find((x) => x.id === "trae");
  assert.ok(traeInstalled?.detected, "scanInstalledProviders must detect Trae CN storage");
  assert.equal(traeInstalled?.adapter, "local_auto");

  const disc = discoverLocalAccounts({ homeOverride: fakeHome, envOverride: {} });
  const traeCand = (disc.candidates || []).find((c) => c.providerId === "trae");
  assert.ok(traeCand, "discoverLocalAccounts must emit Trae CN candidate");
  assert.equal(traeCand.region, "cn");
  assert.equal(JSON.stringify(traeCand).includes(sampleAuth.token), false, "discovery candidate must never include token");

  // UI includes trae in PROV_UNOFFICIAL_IDS (and NOT trae-intl)
  const unoffSetMatch = PROV_JS.match(/const PROV_UNOFFICIAL_IDS = new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(unoffSetMatch && unoffSetMatch[1].includes('"trae"'), "trae must be in PROV_UNOFFICIAL_IDS");
  assert.equal(unoffSetMatch[1].includes('"trae-intl"'), false, "trae-intl must NOT be in PROV_UNOFFICIAL_IDS");

  // parseTraeCnUsage returns null on empty/unrelated payload
  assert.equal(parseTraeCnUsage({}), null);

  console.log("PASS: trae_cn_credits.test.js (tc decrypt, default-OFF 0-req, Cloud-IDE-JWT, credits+expiry parse, 401/1001/decrypt/expired stale-preserve, no token leak, trae-intl unavailable, discovery)");
} finally {
  try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
}
