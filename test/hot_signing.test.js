import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { checkForHotUpdate, checkForUpdates, getCurrentAppVersion } from "../src/cooperation/updater.js";

test("hot-bundle manifest Ed25519 signing and verification (valid & tampered)", () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const privatePem = privateKey.export({ format: "pem", type: "pkcs8" });
  const publicDer = publicKey.export({ format: "der", type: "spki" });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hot-sign-test-"));
  try {
    const repoRoot = path.resolve(import.meta.dirname, "..");
    const script = path.join(repoRoot, "scripts", "build-hot-bundle.mjs");

    // Run build-hot-bundle in a temporary cwd copy or check dist output via env
    execFileSync(process.execPath, [script], {
      cwd: repoRoot,
      env: {
        ...process.env,
        HOT_VERSION: "1.5.1-test",
        HOT_BUILD: "test-build-001",
        HOT_BUNDLE_SIGNING_KEY: privatePem,
      },
      stdio: "pipe",
    });

    const manifestPath = path.join(repoRoot, "dist", "hot-manifest.json");
    const bundlePath = path.join(repoRoot, "dist", "hot-bundle.tar.gz");
    assert.ok(fs.existsSync(manifestPath));
    assert.ok(fs.existsSync(bundlePath));

    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const bundleSize = fs.statSync(bundlePath).size;
    assert.ok(bundleSize < 1500 * 1024, `hot-bundle should stay slim (<1500 KB), got ${(bundleSize / 1024).toFixed(1)} KB`);
    const actualSha = crypto.createHash("sha256").update(fs.readFileSync(bundlePath)).digest("hex");
    assert.equal(manifest.sha256, actualSha);
    assert.equal(manifest.signature_algorithm, "ed25519");
    assert.ok(typeof manifest.signature === "string" && manifest.signature.length > 0);

    const payload = Buffer.from(`${manifest.version}\n${manifest.build}\n${manifest.sha256}`, "utf8");
    const sigBuf = Buffer.from(manifest.signature, "base64");
    const pubKeyObj = crypto.createPublicKey({ key: publicDer, format: "der", type: "spki" });

    // Valid signature passes
    assert.equal(crypto.verify(null, payload, pubKeyObj, sigBuf), true);

    // Tampered sha256 fails verification
    const tamperedPayload = Buffer.from(`${manifest.version}\n${manifest.build}\n${"0".repeat(64)}`, "utf8");
    assert.equal(crypto.verify(null, tamperedPayload, pubKeyObj, sigBuf), false);
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
  }
});

test("hot-update skips older/equal remote build when GCBundledBuild is newer (no reload loop)", async () => {
  const curVer = getCurrentAppVersion();
  let servedBuild = "20261219155953-4516fda8";
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      version: curVer,
      build: servedBuild,
      min_shell_version: "1.5.1",
      bundle_url: "https://example.com/hot-bundle.tar.gz",
      sha256: "a".repeat(64),
      size_bytes: 123456,
    }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const manifestUrl = `http://127.0.0.1:${port}/hot-manifest.json`;

  const prevEnv = {
    CHOUCHOUPAW_SHELL_VERSION: process.env.CHOUCHOUPAW_SHELL_VERSION,
    CHOUCHOUPAW_BUNDLED_BUILD: process.env.CHOUCHOUPAW_BUNDLED_BUILD,
    CHOUCHOUPAW_HOT_ACTIVE: process.env.CHOUCHOUPAW_HOT_ACTIVE,
    CHOUCHOUPAW_HOT_BUILD: process.env.CHOUCHOUPAW_HOT_BUILD,
    CHOUCHOUPAW_HOT_META_PATH: process.env.CHOUCHOUPAW_HOT_META_PATH,
  };
  try {
    process.env.CHOUCHOUPAW_SHELL_VERSION = curVer;
    process.env.CHOUCHOUPAW_BUNDLED_BUILD = "20261219163919-b12f7bac";
    process.env.CHOUCHOUPAW_HOT_ACTIVE = "0";
    process.env.CHOUCHOUPAW_HOT_BUILD = "";
    process.env.CHOUCHOUPAW_HOT_META_PATH = "";

    // Older remote build than bundled build -> MUST NOT trigger hot update
    const older = await checkForHotUpdate({ manifestUrl });
    assert.equal(older.has_hot_update, false);
    assert.equal(older.status, "up_to_date");

    // Equal remote build -> MUST NOT trigger hot update
    servedBuild = "20261219163919-b12f7bac";
    const equal = await checkForHotUpdate({ manifestUrl });
    assert.equal(equal.has_hot_update, false);

    // Strictly newer remote build -> triggers hot update
    servedBuild = "20261219180000-deadbeef";
    const newer = await checkForHotUpdate({ manifestUrl });
    assert.equal(newer.has_hot_update, true);
    assert.equal(newer.status, "hot_update_available");

    // Shell guards also present in Swift sources
    const repoRoot = path.resolve(import.meta.dirname, "..");
    const engineSwift = fs.readFileSync(path.join(repoRoot, "apps/chouchoupaw-menubar/engine_process.swift"), "utf8");
    const updaterSwift = fs.readFileSync(path.join(repoRoot, "apps/chouchoupaw-menubar/updater_shell.swift"), "utf8");
    assert.ok(engineSwift.includes("CHOUCHOUPAW_BUNDLED_BUILD"), "engine passes bundled build to Node");
    assert.ok(updaterSwift.includes("build <= bundledBuild"), "shell refuses applying stale hot bundle");
    assert.ok(updaterSwift.includes("activeResolved.hotBuild"), "shell deduplicates hot update against active hotBuild (decoupled from semver)");
    assert.ok(updaterSwift.includes("/api/cooperation/updates/hot"), "menu bar fallback update check also queries hot updates");
  } finally {
    server.close();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("checkForUpdates strictly compares 3-segment shell version (hot update never suppresses shell upgrade)", async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/xml" });
    res.end(`<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel><item>
    <title>v1.5.6</title>
    <sparkle:shortVersionString>1.5.6</sparkle:shortVersionString>
    <sparkle:version>1.5.6</sparkle:version>
    <enclosure url="https://example.com/app-1.5.6.dmg" length="1000" type="application/octet-stream" />
  </item></channel>
</rss>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const appcastUrl = `http://127.0.0.1:${port}/appcast.xml`;

  const prevEnv = {
    CHOUCHOUPAW_APP_VERSION: process.env.CHOUCHOUPAW_APP_VERSION,
    CHOUCHOUPAW_SHELL_VERSION: process.env.CHOUCHOUPAW_SHELL_VERSION,
    CHOUCHOUPAW_HOT_ACTIVE: process.env.CHOUCHOUPAW_HOT_ACTIVE,
    CHOUCHOUPAW_HOT_BUILD: process.env.CHOUCHOUPAW_HOT_BUILD,
    CHOUCHOUPAW_HOT_META_PATH: process.env.CHOUCHOUPAW_HOT_META_PATH,
  };
  try {
    // Shell is 1.5.5 while remote release is 1.5.6: 3-segment comparison MUST report a shell update
    // even if a hot bundle was previously active, so shell upgrades are never silently swallowed.
    process.env.CHOUCHOUPAW_APP_VERSION = "1.5.5.2";
    process.env.CHOUCHOUPAW_SHELL_VERSION = "1.5.5";
    process.env.CHOUCHOUPAW_HOT_ACTIVE = "1";
    process.env.CHOUCHOUPAW_HOT_BUILD = "20261220120000-abc";
    process.env.CHOUCHOUPAW_HOT_META_PATH = "";

    const res = await checkForUpdates({ appcastUrl, currentVersion: "1.5.5.2" });
    assert.equal(res.has_update, true);
    assert.equal(res.shell_behind, true);
    assert.equal(res.status, "update_available");
    assert.equal(res.shell_version, "1.5.5");
    assert.equal(res.effective_version, "1.5.5.2");
    assert.ok(res.message.includes("发现新版本 v1.5.6"));

    // Shell is 1.5.6 with hot bundle 1.5.6.1 -> 3-segment shell matches 1.5.6, so no shell update needed
    process.env.CHOUCHOUPAW_APP_VERSION = "1.5.6.1";
    process.env.CHOUCHOUPAW_SHELL_VERSION = "1.5.6";
    process.env.CHOUCHOUPAW_HOT_ACTIVE = "1";
    const upToDate = await checkForUpdates({ appcastUrl, currentVersion: "1.5.6.1" });
    assert.equal(upToDate.has_update, false);
    assert.equal(upToDate.shell_behind, false);
    assert.equal(upToDate.status, "up_to_date");
    assert.ok(upToDate.message.includes("当前已是最新版本"));
  } finally {
    server.close();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("checkForHotUpdate respects on-disk .hot-meta.json to prevent duplicate hot updates", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hot-meta-idempotent-"));
  const metaPath = path.join(tmpDir, ".hot-meta.json");
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      version: "1.5.6.1",
      build: "20261221120000-abcdef12",
      min_shell_version: "1.5.1",
      bundle_url: "https://example.com/hot-bundle.tar.gz",
      sha256: "b".repeat(64),
      size_bytes: 204800,
    }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const manifestUrl = `http://127.0.0.1:${port}/hot-manifest.json`;

  const prevEnv = {
    CHOUCHOUPAW_APP_VERSION: process.env.CHOUCHOUPAW_APP_VERSION,
    CHOUCHOUPAW_SHELL_VERSION: process.env.CHOUCHOUPAW_SHELL_VERSION,
    CHOUCHOUPAW_HOT_ACTIVE: process.env.CHOUCHOUPAW_HOT_ACTIVE,
    CHOUCHOUPAW_HOT_BUILD: process.env.CHOUCHOUPAW_HOT_BUILD,
    CHOUCHOUPAW_BUNDLED_BUILD: process.env.CHOUCHOUPAW_BUNDLED_BUILD,
  };
  try {
    // Simulate shell 1.5.6 whose env hasn't restarted yet, but disk already has 1.5.6.1 applied
    process.env.CHOUCHOUPAW_APP_VERSION = "1.5.6";
    process.env.CHOUCHOUPAW_SHELL_VERSION = "1.5.6";
    process.env.CHOUCHOUPAW_HOT_ACTIVE = "0";
    process.env.CHOUCHOUPAW_HOT_BUILD = "";
    process.env.CHOUCHOUPAW_BUNDLED_BUILD = "20261219100000-old11111";

    fs.writeFileSync(metaPath, JSON.stringify({
      version: "1.5.6.1",
      build: "20261221120000-abcdef12",
      sha256: "b".repeat(64),
    }));

    const res = await checkForHotUpdate({ manifestUrl, hotMetaPath: metaPath });
    assert.equal(res.has_hot_update, false, "must not re-trigger hot update when disk .hot-meta.json already matches");
    assert.equal(res.status, "up_to_date");

    // If .boot-failed exists, disk meta must be ignored so recovery update can proceed
    fs.writeFileSync(path.join(tmpDir, ".boot-failed"), "exit=1\n");
    const retryRes = await checkForHotUpdate({ manifestUrl, hotMetaPath: metaPath });
    assert.equal(retryRes.has_hot_update, true, "broken hot-server (.boot-failed) should allow re-applying");
  } finally {
    server.close();
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
