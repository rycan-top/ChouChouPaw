import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import {
  EmbeddedTailscaleManager,
  SUPPORTED_HELPER_PROTOCOL,
  getPlatformArchKey,
  mapErrorCodeToMessage,
  sanitizeDeviceHostname,
  validateManifest,
  verifyManifestSignature,
} from "../src/component_manager.js";
import { getPublicOrigin, setTrustedForwardSecret } from "../src/oauth.js";

function makeEd25519Keypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const pubRawB64 = publicKey.export({ type: "spki", format: "der" }).subarray(-32).toString("base64");
  return { publicKey, privateKey, pubRawB64 };
}

function signBytes(bytes, privateKey) {
  return crypto.sign(null, Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes, "utf8"), privateKey).toString("base64");
}

function makeMockHelperScript(probeBaseUrl, { crashOnce = false, emitLogin = true, emitFunnel = true } = {}) {
  return `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, "").split("=");
  return [k, v || ""];
}));
const stateDir = args["state-dir"] || process.env.GC_STATE_DIR;
const marker = path.join(stateDir, "logged-in.flag");
const crashMarker = path.join(stateDir, "crashed-once.flag");

function emit(obj) {
  process.stdout.write(JSON.stringify(obj) + "\\n");
}

emit({ type: "starting", version: "1.0.0", protocol: 1 });

${crashOnce ? `
if (!fs.existsSync(crashMarker)) {
  fs.writeFileSync(crashMarker, "1");
  setTimeout(() => process.exit(1), 60);
  return;
}
` : ""}

const alreadyLoggedIn = fs.existsSync(marker);
setTimeout(() => {
  if (!alreadyLoggedIn && ${emitLogin}) {
    emit({ type: "waiting_login", auth_url: "https://login.tailscale.com/a/mock123" });
  }
  setTimeout(() => {
    if (!alreadyLoggedIn && ${emitFunnel}) {
      emit({ type: "waiting_funnel_enable", enable_url: "https://login.tailscale.com/f/funnel?node=mock123" });
    }
    setTimeout(() => {
      fs.writeFileSync(marker, "1");
      emit({
        type: "ready",
        url: ${JSON.stringify(probeBaseUrl)},
        hostname: args.hostname || "cooperation-mac",
        tailnet: "tail3732c1.ts.net",
        account: "alice@example.com",
      });
    }, 40);
  }, 40);
}, 30);

process.on("SIGTERM", () => {
  emit({ type: "stopped" });
  process.exit(0);
});
setInterval(() => {}, 10_000);
`;
}


// The mock helper is a Node script downloaded as the component binary.
// Windows cannot execute a shebang script (it is installed as .exe), so
// run it through the Node interpreter on every platform.
function spawnMockHelper(binaryPath, args, options) {
  return spawn(process.execPath, [binaryPath, ...args], options);
}

async function startMockServer({ binaryBytes, privateKey, manifestOverrides = {}, failFirstProbes = 0 }) {
  let probeHits = 0;
  let rangeRequests = 0;
  let downloadRequests = 0;
  const platformKey = getPlatformArchKey();
  const sha256 = crypto.createHash("sha256").update(binaryBytes).digest("hex");

  let baseUrl = "";
  const server = http.createServer((req, res) => {
    const u = new URL(req.url || "/", "http://127.0.0.1");
    if (u.pathname === "/health") {
      probeHits += 1;
      if (probeHits <= failFirstProbes) {
        res.writeHead(503, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, warmup: true }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, server: "test-mcp" }));
      return;
    }

    const manifestObj = {
      component: "tailscale-helper",
      version: "1.0.0",
      protocol: SUPPORTED_HELPER_PROTOCOL,
      min_app_version: "1.6.0",
      released_at: "2026-12-30",
      expires_at: new Date(Date.now() + 86400_000).toISOString(),
      files: {
        [platformKey]: {
          size: binaryBytes.length,
          sha256,
          urls: [`${baseUrl}/mirror-dead/bin`, `${baseUrl}/bin/tailscale-helper`],
        },
      },
      notes: "Test helper release",
      ...manifestOverrides,
    };
    const manifestRaw = Buffer.from(JSON.stringify(manifestObj, null, 2), "utf8");
    const sig = signBytes(manifestRaw, privateKey);

    if (u.pathname === "/manifest.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(manifestRaw);
      return;
    }
    if (u.pathname === "/manifest.json.sig") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(sig);
      return;
    }
    if (u.pathname === "/mirror-dead/bin") {
      res.writeHead(502);
      res.end("mirror down");
      return;
    }
    if (u.pathname === "/bin/tailscale-helper") {
      downloadRequests += 1;
      const rangeHeader = req.headers.range;
      if (rangeHeader && rangeHeader.startsWith("bytes=")) {
        rangeRequests += 1;
        const start = Number(rangeHeader.replace("bytes=", "").split("-")[0]) || 0;
        const slice = binaryBytes.subarray(start);
        res.writeHead(206, {
          "Content-Type": "application/octet-stream",
          "Content-Length": String(slice.length),
          "Content-Range": `bytes ${start}-${binaryBytes.length - 1}/${binaryBytes.length}`,
        });
        res.end(slice);
        return;
      }
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(binaryBytes.length),
      });
      res.end(binaryBytes);
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    getStats: () => ({ probeHits, rangeRequests, downloadRequests }),
    close: () => new Promise((r) => server.close(r)),
  };
}

async function waitForState(mgr, predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const st = mgr.getStatus();
    if (predicate(st)) return st;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`Timed out waiting for state; last=${JSON.stringify(mgr.getStatus())}`);
}

test("manifest signature verification & validation rules", () => {
  const { privateKey, pubRawB64 } = makeEd25519Keypair();
  const payload = Buffer.from(JSON.stringify({ component: "tailscale-helper", version: "1.0.0" }), "utf8");
  const sig = signBytes(payload, privateKey);

  assert.equal(verifyManifestSignature(payload, sig, pubRawB64), true);
  assert.equal(verifyManifestSignature(Buffer.from("tampered"), sig, pubRawB64), false);
  assert.equal(verifyManifestSignature(payload, "invalid-sig", pubRawB64), false);

  const platformKey = getPlatformArchKey();
  const baseManifest = {
    component: "tailscale-helper",
    version: "1.0.0",
    protocol: 1,
    min_app_version: "1.6.0",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    files: { [platformKey]: { size: 100, sha256: "abc", urls: ["https://example.com/a"] } },
  };
  assert.equal(validateManifest(baseManifest, { appVersion: "1.6.7" }).ok, true);
  assert.equal(validateManifest({ ...baseManifest, protocol: 2 }, { appVersion: "1.6.7" }).code, "protocol_incompatible");
  assert.equal(validateManifest({ ...baseManifest, min_app_version: "2.0.0" }, { appVersion: "1.6.7" }).code, "protocol_incompatible");
  assert.equal(
    validateManifest({ ...baseManifest, expires_at: "2020-01-01T00:00:00Z" }, { appVersion: "1.6.7", forNewDownload: true }).code,
    "manifest_expired",
  );
  assert.equal(
    validateManifest({ ...baseManifest, expires_at: "2020-01-01T00:00:00Z" }, { appVersion: "1.6.7", forNewDownload: false }).ok,
    true,
  );
  assert.match(sanitizeDeviceHostname("Can's MacBook Pro.local"), /^cooperation-can-s-macbook-pro$/);
  assert.equal(mapErrorCodeToMessage("control_unreachable"), "连不上 Tailscale 服务器，检查网络或代理设置");
});

test("OAuth getPublicOrigin enforces X-GC-Forward-Secret when embedded helper is active", () => {
  try {
    setTrustedForwardSecret("secret-xyz-123");

    // Valid forwarded request from embedded helper
    const trustedReq = {
      headers: {
        host: "127.0.0.1:3847",
        "x-forwarded-host": "cooperation-mac.tail3732c1.ts.net",
        "x-forwarded-proto": "https",
        "x-gc-forward-secret": "secret-xyz-123",
      },
    };
    assert.equal(getPublicOrigin(trustedReq, "127.0.0.1", 3847), "https://cooperation-mac.tail3732c1.ts.net");

    // Spoofed local request without valid secret must NOT hijack OAuth origin
    const spoofedReq = {
      headers: {
        host: "127.0.0.1:3847",
        "x-forwarded-host": "evil.attacker.example",
        "x-forwarded-proto": "https",
      },
    };
    assert.equal(getPublicOrigin(spoofedReq, "127.0.0.1", 3847), "http://127.0.0.1:3847");

    // Wrong secret must also be rejected
    const wrongSecretReq = {
      headers: {
        host: "127.0.0.1:3847",
        "x-forwarded-host": "evil.attacker.example",
        "x-forwarded-proto": "https",
        "x-gc-forward-secret": "wrong-secret",
      },
    };
    assert.equal(getPublicOrigin(wrongSecretReq, "127.0.0.1", 3847), "http://127.0.0.1:3847");
  } finally {
    setTrustedForwardSecret(null);
  }
});

test("P0 end-to-end: off=zero files, on=download+mirror+verify+login+funnel+warmup-probe+ready, off/on reuse, switch-account, remove", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-embedded-ts-"));
  const { privateKey, pubRawB64 } = makeEd25519Keypair();

  // Start mock server first so we know its probeBaseUrl
  let helperBytes = Buffer.from("#!/usr/bin/env node\n", "utf8");
  const placeholderSrv = await startMockServer({ binaryBytes: helperBytes, privateKey, failFirstProbes: 1 });
  await placeholderSrv.close();

  // Build real mock helper script pointing to a fresh mock server
  let srv;
  const dummyPortSrv = http.createServer();
  await new Promise((r) => dummyPortSrv.listen(0, "127.0.0.1", r));
  await new Promise((r) => dummyPortSrv.close(r));

  // Create server with a small wrapper that reads helperBytes dynamically
  const probeEvents = [];
  const openedUrls = [];
  // Build mock server whose /health fails once (simulating warmup) then succeeds
  const tempScript = makeMockHelperScript("http://127.0.0.1:1", { emitLogin: true, emitFunnel: true });
  // We'll bind server first, then finalize script bytes!
  const platformKey = getPlatformArchKey();
  let finalScriptBytes = Buffer.from(tempScript, "utf8");
  let probeHits = 0;
  let downloadHits = 0;
  let rangeHits = 0;
  let baseUrl = "";
  const fixedExpiresAt = new Date(Date.now() + 86400_000).toISOString();
  srv = http.createServer((req, res) => {
    const u = new URL(req.url || "/", "http://127.0.0.1");
    if (u.pathname === "/health") {
      probeHits += 1;
      if (probeHits === 1) {
        res.writeHead(503, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    const sha256 = crypto.createHash("sha256").update(finalScriptBytes).digest("hex");
    const manifest = {
      component: "tailscale-helper",
      version: "1.0.0",
      protocol: 1,
      min_app_version: "1.6.0",
      released_at: "2026-12-30",
      expires_at: fixedExpiresAt,
      files: {
        [platformKey]: {
          size: finalScriptBytes.length,
          sha256,
          urls: [`${baseUrl}/mirror-dead/bin`, `${baseUrl}/bin/helper`],
        },
      },
      notes: "v1.0.0",
    };
    const manifestRaw = Buffer.from(JSON.stringify(manifest), "utf8");
    if (u.pathname === "/manifest.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(manifestRaw);
      return;
    }
    if (u.pathname === "/manifest.json.sig") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(signBytes(manifestRaw, privateKey));
      return;
    }
    if (u.pathname === "/mirror-dead/bin") {
      res.writeHead(502);
      res.end("dead mirror");
      return;
    }
    if (u.pathname === "/bin/helper") {
      downloadHits += 1;
      const range = req.headers.range;
      if (range && range.startsWith("bytes=")) {
        rangeHits += 1;
        const start = Number(range.replace("bytes=", "").split("-")[0]) || 0;
        const slice = finalScriptBytes.subarray(start);
        res.writeHead(206, { "Content-Length": String(slice.length) });
        res.end(slice);
        return;
      }
      res.writeHead(200, { "Content-Length": String(finalScriptBytes.length) });
      res.end(finalScriptBytes);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  baseUrl = `http://127.0.0.1:${srv.address().port}`;
  finalScriptBytes = Buffer.from(makeMockHelperScript(baseUrl, { emitLogin: true, emitFunnel: true }), "utf8");

  const mgr = new EmbeddedTailscaleManager({
    componentsDir: tmpDir,
    manifestUrls: [`${baseUrl}/manifest.json`],
    publicKeyB64: pubRawB64,
    openExternalImpl: async (url) => { openedUrls.push(url); },
    probeBackoffMs: [0, 50, 100],
    healthCheckIntervalMs: 0,
    crashBackoffMs: [50, 100],
    spawnImpl: spawnMockHelper,
    appVersion: "1.6.7",
  });

  try {
    // 1. Fresh state OFF: zero files, zero process, zero download traffic
    assert.equal(mgr.getStatus().enabled, false);
    assert.equal(mgr.getStatus().installed, false);
    assert.equal(mgr.getStatus().state, "off_not_installed");
    assert.equal(fs.existsSync(mgr.componentDir), false);
    assert.equal(downloadHits, 0);

    // 2. Seed partial file to verify Range resume works cleanly!
    fs.mkdirSync(mgr.componentDir, { recursive: true });
    fs.writeFileSync(mgr.partPath, finalScriptBytes.subarray(0, 64));

    const seenStates = [];
    mgr.on("status", (s) => seenStates.push(s.state));

    // 3. Turn ON: resumes download (via mirror fallback), verifies SHA-256, runs login -> funnel -> probing (warmup retry) -> ready
    await mgr.turnOn({ targetPort: 3847 });
    const readySt = await waitForState(mgr, (s) => s.state === "ready", 5000);

    assert.equal(rangeHits, 1, "should resume partial download via HTTP Range");
    assert.equal(downloadHits, 1, "should download binary once");
    assert.equal(probeHits, 2, "should retry warmup probe until 200 OK");
    assert.equal(readySt.public_url, baseUrl);
    assert.equal(readySt.mcp_url, `${baseUrl}/mcp`);
    assert.equal(readySt.account, "alice@example.com");
    assert.equal(readySt.tailnet, "tail3732c1.ts.net");
    assert.equal(openedUrls.length, 1, "should open login browser URL exactly once");
    assert.ok(seenStates.includes("verifying"));
    assert.ok(seenStates.includes("waiting_login"));
    assert.ok(seenStates.includes("waiting_funnel_enable"));
    assert.ok(seenStates.includes("probing"));
    assert.ok(seenStates.includes("ready"));

    // 4. Turn OFF: stops helper, keeps binary & state
    const offSt = await mgr.turnOff();
    assert.equal(offSt.enabled, false);
    assert.equal(offSt.installed, true);
    assert.equal(offSt.state, "off_installed");
    assert.equal(offSt.running, false);

    // 5. Turn ON again: NO re-download, NO re-login, same URL
    openedUrls.length = 0;
    await mgr.turnOn({ targetPort: 3847 });
    const readyAgain = await waitForState(mgr, (s) => s.state === "ready", 5000);
    assert.equal(downloadHits, 1, "must not re-download installed binary");
    assert.equal(openedUrls.length, 0, "must not prompt login again");
    assert.equal(readyAgain.public_url, baseUrl);

    // 6. Switch account: wipes state/, keeps binary, clears account
    const swSt = await mgr.switchAccount();
    assert.equal(swSt.installed, true);
    assert.ok(swSt.admin_machines_url.includes("tailscale.com/admin/machines"));
    await waitForState(mgr, (s) => s.state === "ready", 5000);
    assert.equal(openedUrls.length, 1, "switch account should trigger fresh login");

    // 7. Logout & remove: deletes entire component directory
    const rmSt = await mgr.logoutAndRemove();
    assert.equal(rmSt.enabled, false);
    assert.equal(rmSt.installed, false);
    assert.equal(rmSt.state, "off_not_installed");
    assert.equal(fs.existsSync(mgr.componentDir), false);
  } finally {
    await mgr.shutdown();
    await new Promise((r) => srv.close(r));
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
  }
});

test("checksum mismatch deletes bad file and refuses to run", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-embedded-ts-badsha-"));
  const { privateKey, pubRawB64 } = makeEd25519Keypair();
  const binaryBytes = Buffer.from("corrupted-binary-content", "utf8");
  const platformKey = getPlatformArchKey();

  const srv = await startMockServer({
    binaryBytes,
    privateKey,
    manifestOverrides: {
      files: {
        [platformKey]: {
          size: binaryBytes.length,
          sha256: "0".repeat(64), // intentionally wrong SHA-256
          urls: [], // filled below
        },
      },
    },
  });
  await srv.close();

  // Start custom server with mismatched sha256
  let baseUrl = "";
  const badSrv = http.createServer((req, res) => {
    const u = new URL(req.url || "/", "http://127.0.0.1");
    const manifest = {
      component: "tailscale-helper",
      version: "1.0.0",
      protocol: 1,
      min_app_version: "1.6.0",
      released_at: "2026-12-30",
      files: {
        [platformKey]: {
          size: binaryBytes.length,
          sha256: "0".repeat(64),
          urls: [`${baseUrl}/bin`],
        },
      },
    };
    const raw = Buffer.from(JSON.stringify(manifest), "utf8");
    if (u.pathname === "/manifest.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(raw);
      return;
    }
    if (u.pathname === "/manifest.json.sig") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(signBytes(raw, privateKey));
      return;
    }
    if (u.pathname === "/bin") {
      res.writeHead(200, { "Content-Length": String(binaryBytes.length) });
      res.end(binaryBytes);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => badSrv.listen(0, "127.0.0.1", r));
  baseUrl = `http://127.0.0.1:${badSrv.address().port}`;

  const mgr = new EmbeddedTailscaleManager({
    componentsDir: tmpDir,
    manifestUrls: [`${baseUrl}/manifest.json`],
    publicKeyB64: pubRawB64,
    appVersion: "1.6.7",
  });

  try {
    const st = await mgr.turnOn({ targetPort: 3847 });
    assert.equal(st.state, "error");
    assert.equal(st.error_code, "checksum_mismatch");
    assert.equal(st.installed, false);
    assert.equal(fs.existsSync(mgr.partPath), false, "bad downloaded file must be deleted");
    assert.equal(fs.existsSync(mgr.binaryPath), false, "bad binary must never be promoted");
  } finally {
    await mgr.shutdown();
    await new Promise((r) => badSrv.close(r));
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
  }
});

test("safety invariant: forbids forwarding panel port 3848 & recovers from helper crash", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-embedded-ts-crash-"));
  const { privateKey, pubRawB64 } = makeEd25519Keypair();

  let baseUrl = "";
  let scriptBytes = Buffer.from("", "utf8");
  const platformKey = getPlatformArchKey();
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url || "/", "http://127.0.0.1");
    if (u.pathname === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    const sha256 = crypto.createHash("sha256").update(scriptBytes).digest("hex");
    const manifest = {
      component: "tailscale-helper",
      version: "1.0.0",
      protocol: 1,
      min_app_version: "1.6.0",
      files: { [platformKey]: { size: scriptBytes.length, sha256, urls: [`${baseUrl}/bin`] } },
    };
    const raw = Buffer.from(JSON.stringify(manifest), "utf8");
    if (u.pathname === "/manifest.json") { res.writeHead(200); res.end(raw); return; }
    if (u.pathname === "/manifest.json.sig") { res.writeHead(200); res.end(signBytes(raw, privateKey)); return; }
    if (u.pathname === "/bin") { res.writeHead(200); res.end(scriptBytes); return; }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  baseUrl = `http://127.0.0.1:${srv.address().port}`;
  scriptBytes = Buffer.from(makeMockHelperScript(baseUrl, { crashOnce: true, emitLogin: false, emitFunnel: false }), "utf8");

  const mgr = new EmbeddedTailscaleManager({
    componentsDir: tmpDir,
    manifestUrls: [`${baseUrl}/manifest.json`],
    publicKeyB64: pubRawB64,
    probeBackoffMs: [0],
    crashBackoffMs: [40, 80],
    healthCheckIntervalMs: 0,
    spawnImpl: spawnMockHelper,
    appVersion: "1.6.7",
  });

  try {
    await assert.rejects(() => mgr.turnOn({ targetPort: 3848 }), /3848/);

    const states = [];
    mgr.on("status", (s) => states.push(s.state));
    await mgr.turnOn({ targetPort: 3847 });
    const recovered = await waitForState(mgr, (s) => s.state === "ready", 5000);
    assert.equal(recovered.public_url, baseUrl);
    assert.ok(states.includes("recovering"), "should transition through recovering after crash");
  } finally {
    await mgr.shutdown();
    await new Promise((r) => srv.close(r));
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
  }
});
