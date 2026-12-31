import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// Isolate DB + config in a temp directory BEFORE importing cooperation modules
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-mobile-remote-test-"));
process.env.CHOUCHOUPAW_DB_PATH = path.join(tmpDir, "cooperation.db");
process.env.GC_DISABLE_AUTO_DELIVER = "1";
process.env.GC_DISABLE_HOST_KEYCHAIN = "1";

const {
  closeDb,
  getCooperationDbPath,
  getDbDataVersion,
  listMobileDevicesDb,
  listQueueItems,
  setSetting,
  upsertIntelItems,
} = await import("../src/cooperation/db.js");
const { renderQrSvg } = await import("../src/cooperation/qr_svg.js");
const {
  createPairingCode,
  exchangePairingCode,
  isMobileRemoteEnabled,
  listMobileAuditLogs,
  resetMobileAuthRuntimeState,
  revokePairedDevice,
  setMobileRemoteEnabled,
  sha256Hex,
} = await import("../src/cooperation/mobile_auth.js");
const { handleMobileRemoteRequest } = await import("../src/cooperation/mobile_routes.js");
const { handleMobileAdminRoutes } = await import("../src/cooperation/routes/mobile.js");

// Spin up a lightweight test HTTP server hosting both 3847 (/m*) and 3848 (/api/cooperation/mobile/*)
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const pathname = url.pathname;
  if (await handleMobileRemoteRequest(req, res, pathname, url, { triggerAutoDelivery: () => {}, broadcastSse: () => {} })) {
    return;
  }
  if (await handleMobileAdminRoutes(req, res, pathname, url, { verifyMutationAuth: () => true, broadcastSse: () => {} })) {
    return;
  }
  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ ok: false, error: "not found" }));
});

let baseUrl = "";
await new Promise((resolve) => {
  server.listen(0, "127.0.0.1", () => {
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
    resolve();
  });
});

test.after(async () => {
  await new Promise((resolve) => server.close(() => resolve()));
  closeDb();
  try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
});

async function reqJson(p, { method = "GET", token = "", body = undefined } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const resp = await fetch(`${baseUrl}${p}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await resp.json().catch(() => ({}));
  return { status: resp.status, json };
}

test("QR SVG generator renders valid crisp SVG for pairing URL", () => {
  const svg = renderQrSvg("https://my-mac.tail12345.ts.net/m?pair=AbCdEfGhIjKlMnOpQrStUvWxYz012345");
  assert.ok(svg.startsWith("<svg "));
  assert.ok(svg.includes("</svg>"));
  assert.ok(svg.includes("<path d=\"M"));
});

test("PWA shell, manifest, sw.js and icon are served cleanly", async () => {
  const [htmlRes, mfRes, swRes, icoRes] = await Promise.all([
    fetch(`${baseUrl}/m`),
    fetch(`${baseUrl}/m/manifest.webmanifest`),
    fetch(`${baseUrl}/m/sw.js`),
    fetch(`${baseUrl}/m/icon.svg`),
  ]);
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  assert.ok(html.includes('data-tab="queue"'));
  assert.ok(html.includes('data-tab="quota"'));
  assert.ok(html.includes('data-tab="news"'));
  assert.equal((html.match(/class="tab-item/g) || []).length, 3, "Strictly 3 bottom tabs");

  assert.equal(mfRes.status, 200);
  const mf = await mfRes.json();
  assert.equal(mf.display, "standalone");
  assert.equal(mf.start_url, "/m");

  assert.equal(swRes.status, 200);
  assert.equal(icoRes.status, 200);
});

test("Master switch defaults to OFF and blocks all /m/api/* calls", async () => {
  assert.equal(isMobileRemoteEnabled(), false);
  const r1 = await reqJson("/m/api/status");
  assert.equal(r1.status, 403);
  assert.equal(r1.json.code, "MOBILE_DISABLED");

  const r2 = await reqJson("/m/api/pair/exchange", { method: "POST", body: { pair_token: "12345678901234567890" } });
  assert.equal(r2.status, 403);
  assert.equal(r2.json.code, "MOBILE_DISABLED");
});

test("One-time 5-min pairing, hash-only storage, rate limiting, switch OFF vs single-device revoke", async () => {
  resetMobileAuthRuntimeState();
  setMobileRemoteEnabled(true);

  // 1. Expired token rejected
  const now = Date.now();
  const expiredCode = createPairingCode({ ttlMs: 10_000, now: now - 20_000 });
  const expRes = exchangePairingCode({ pairToken: expiredCode.token, ipKey: "10.0.0.1", now });
  assert.equal(expRes.ok, false);

  // 2. Valid single-use pairing succeeds via HTTP
  const code1 = createPairingCode();
  const pair1 = await reqJson("/m/api/pair/exchange", {
    method: "POST",
    body: { pair_token: code1.token, device_name: "Can 的 iPhone" },
  });
  assert.equal(pair1.status, 200);
  assert.equal(pair1.json.ok, true);
  assert.ok(pair1.json.token.startsWith("gcm_"));
  const token1 = pair1.json.token;
  const dev1Id = pair1.json.device.id;

  // 3. Replaying same pairing token fails
  const replay = await reqJson("/m/api/pair/exchange", {
    method: "POST",
    body: { pair_token: code1.token },
  });
  assert.equal(replay.status, 401);

  // 4. Plaintext token is NOT stored in DB; only SHA-256 hash is stored
  const dbRows = listMobileDevicesDb({ includeRevoked: true });
  const row1 = dbRows.find((r) => r.id === dev1Id);
  assert.ok(row1);
  assert.equal(row1.token_hash, sha256Hex(token1));
  assert.notEqual(row1.token_hash, token1);

  // 5. Pair a second device
  const code2 = createPairingCode();
  const pair2 = await reqJson("/m/api/pair/exchange", {
    method: "POST",
    body: { pair_token: code2.token, device_name: "备用 iPhone" },
  });
  assert.equal(pair2.status, 200);
  const token2 = pair2.json.token;

  // 6. Turning master switch OFF disconnects both devices, preserves records; turning ON restores without re-pairing
  setMobileRemoteEnabled(false);
  const offCheck = await reqJson("/m/api/status", { token: token1 });
  assert.equal(offCheck.status, 403);
  assert.equal(offCheck.json.code, "MOBILE_DISABLED");

  setMobileRemoteEnabled(true);
  const backOn = await reqJson("/m/api/status", { token: token1 });
  assert.equal(backOn.status, 200);
  assert.equal(backOn.json.online, true);

  // 7. Revoking device 1 blocks device 1 immediately while device 2 stays active
  const rev = revokePairedDevice(dev1Id);
  assert.equal(rev.ok, true);
  const dev1After = await reqJson("/m/api/status", { token: token1 });
  assert.equal(dev1After.status, 401);
  assert.equal(dev1After.json.code, "DEVICE_REVOKED");

  const dev2After = await reqJson("/m/api/status", { token: token2 });
  assert.equal(dev2After.status, 200);

  // 8. Rate limiting on pairing attempts from one IP
  let limited = false;
  for (let i = 0; i < 15; i += 1) {
    const attempt = exchangePairingCode({ pairToken: "wrong-token-1234567890", ipKey: "192.0.2.99" });
    if (attempt.code === "RATE_LIMITED") {
      limited = true;
      break;
    }
  }
  assert.equal(limited, true, "Pairing brute-force attempts must be rate-limited");
});

test("Queue dispatch (default target only, multi-image, client_msg_id dedup, actions, one-shot schedule, audit)", async () => {
  resetMobileAuthRuntimeState();
  setMobileRemoteEnabled(true);
  setSetting("research_default_target", "gemini_web");

  const code = createPairingCode();
  const pair = await reqJson("/m/api/pair/exchange", {
    method: "POST",
    body: { pair_token: code.token, device_name: "测试 iPhone" },
  });
  const token = pair.json.token;

  // 1x1 tiny PNG base64
  const tinyPngB64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const msgId = "msg-dedup-001";

  // Send text + 2 images, attempt to pass target_channel="app" which MUST be ignored in favor of default "web"
  const send1 = await reqJson("/m/api/queue", {
    method: "POST",
    token,
    body: {
      content: "帮我检查今天的数据",
      images: [
        { name: "shot1.png", base64: tinyPngB64 },
        { name: "shot2.png", base64: tinyPngB64 },
      ],
      target_channel: "app",
      client_msg_id: msgId,
      mode: "enqueue",
    },
  });
  assert.equal(send1.status, 200);
  assert.equal(send1.json.ok, true);
  assert.equal(send1.json.duplicate, false);
  assert.equal(send1.json.item.image_count, 2);
  assert.equal(send1.json.item.target_channel, "web", "Must enforce desktop default target");
  assert.equal(send1.json.item.updated_by, "手机 · 测试 iPhone");

  // Re-send same client_msg_id -> idempotent dedup
  const sendDup = await reqJson("/m/api/queue", {
    method: "POST",
    token,
    body: {
      content: "帮我检查今天的数据",
      client_msg_id: msgId,
      mode: "enqueue",
    },
  });
  assert.equal(sendDup.status, 200);
  assert.equal(sendDup.json.duplicate, true);
  assert.equal(sendDup.json.item.id, send1.json.item.id);

  // Image retrieval works with bearer token
  const imgResp = await fetch(`${baseUrl}/m/api/queue/${encodeURIComponent(send1.json.item.id)}/images/0`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(imgResp.status, 200);
  assert.ok((await imgResp.arrayBuffer()).byteLength > 20);

  // Pause, resume, cancel actions
  const pauseRes = await reqJson(`/m/api/queue/${encodeURIComponent(send1.json.item.id)}/action`, {
    method: "POST",
    token,
    body: { action: "pause" },
  });
  assert.equal(pauseRes.status, 200);
  assert.equal(pauseRes.json.item.is_paused, true);

  const resumeRes = await reqJson(`/m/api/queue/${encodeURIComponent(send1.json.item.id)}/action`, {
    method: "POST",
    token,
    body: { action: "resume" },
  });
  assert.equal(resumeRes.status, 200);
  assert.equal(resumeRes.json.item.is_paused, false);

  const cancelRes = await reqJson(`/m/api/queue/${encodeURIComponent(send1.json.item.id)}/action`, {
    method: "POST",
    token,
    body: { action: "cancel" },
  });
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.json.item.status, "cancelled");

  // One-shot schedule requires risk acknowledgement first
  const futureIso = new Date(Date.now() + 30 * 60_000).toISOString();
  const schedBlocked = await reqJson("/m/api/queue", {
    method: "POST",
    token,
    body: { content: "定时任务", mode: "schedule", scheduled_at: futureIso },
  });
  assert.equal(schedBlocked.status, 400);
  assert.equal(schedBlocked.json.code, "SCHEDULE_ACK_REQUIRED");

  const schedOk = await reqJson("/m/api/queue", {
    method: "POST",
    token,
    body: {
      content: "定时任务",
      mode: "schedule",
      scheduled_at: futureIso,
      acknowledge_schedule_risk: true,
    },
  });
  assert.equal(schedOk.status, 200);
  assert.equal(schedOk.json.item.schedule_status, "scheduled");

  // Audit log captured all actions with device name
  const audits = listMobileAuditLogs(20);
  assert.ok(audits.some((a) => a.device_name === "测试 iPhone" && a.action === "enqueue"));
  assert.ok(audits.some((a) => a.device_name === "测试 iPhone" && a.action === "pause"));
  assert.ok(audits.some((a) => a.device_name === "测试 iPhone" && a.action === "cancel"));
  assert.ok(audits.some((a) => a.device_name === "测试 iPhone" && a.action === "schedule"));
});

test("Quota is strictly read-only & secret-free; News syncs read state; unpermitted endpoints return 404", async () => {
  resetMobileAuthRuntimeState();
  setMobileRemoteEnabled(true);
  const code = createPairingCode();
  const pair = await reqJson("/m/api/pair/exchange", {
    method: "POST",
    body: { pair_token: code.token, device_name: "审计 iPhone" },
  });
  const token = pair.json.token;

  // Quota read-only
  const qGet = await reqJson("/m/api/quota", { token });
  assert.equal(qGet.status, 200);
  assert.equal(qGet.json.ok, true);
  assert.ok(Array.isArray(qGet.json.groups));
  const rawQuotaStr = JSON.stringify(qGet.json);
  assert.equal(rawQuotaStr.includes("authRef"), false, "Must never leak authRef");
  assert.equal(rawQuotaStr.includes("apiKey"), false, "Must never leak apiKey");

  const qPost = await reqJson("/m/api/quota", { method: "POST", token, body: {} });
  assert.equal(qPost.status, 405);

  // News read + read-state writeback
  upsertIntelItems([{
    canonical_url: "https://example.com/freebie-1",
    url: "https://example.com/freebie-1",
    tab_group: "freebies",
    sub_group: "deals",
    origin_channel: "freebies",
    source_label: "测试羊毛",
    source_kind: "freebie",
    title: "Free API Credits",
    summary: "领取 10 万免费额度",
    published_at: new Date().toISOString(),
  }]);
  const nGet = await reqJson("/m/api/news?tab=freebies", { token });
  assert.equal(nGet.status, 200);
  assert.ok(nGet.json.items.length >= 1);
  const itemId = nGet.json.items[0].id;

  const nRead = await reqJson(`/m/api/news/${itemId}/read`, { method: "POST", token, body: {} });
  assert.equal(nRead.status, 200);
  assert.equal(nRead.json.state, "read");

  // Minimum privilege: settings / accounts / files endpoints do NOT exist on /m/api/*
  for (const forbidden of ["/m/api/settings", "/m/api/providers", "/m/api/files", "/m/api/accounts"]) {
    const r = await reqJson(forbidden, { token });
    assert.equal(r.status, 404, `${forbidden} must not exist on mobile API`);
  }

  // Admin status endpoint on 3848 works
  const adm = await reqJson("/api/cooperation/mobile/status");
  assert.equal(adm.status, 200);
  assert.equal(adm.json.enabled, true);
  assert.ok(adm.json.device_count >= 1);
});
