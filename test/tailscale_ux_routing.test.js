import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { EmbeddedTailscaleManager, ERROR_CODE_MESSAGES } from "../src/component_manager.js";

const ROOT = path.resolve(import.meta.dirname, "..");

test("component_manager maps manifest HTTP 404 to manifest_not_published instead of download_failed", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ts-helper-404-"));
  try {
    const mgr = new EmbeddedTailscaleManager({
      baseDir: tmpDir,
      manifestUrls: ["https://example.invalid/tailscale-helper-manifest.json"],
      fetchImpl: async () => ({ ok: false, status: 404 }),
    });
    const res = await mgr.fetchVerifiedManifest();
    assert.equal(res.ok, false);
    assert.equal(res.code, "manifest_not_published");
    assert.equal(res.message, ERROR_CODE_MESSAGES.manifest_not_published);
    assert.match(res.message, /暂未发布/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("component_manager still maps manifest HTTP 500 to download_failed", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ts-helper-500-"));
  try {
    const mgr = new EmbeddedTailscaleManager({
      baseDir: tmpDir,
      manifestUrls: ["https://example.invalid/tailscale-helper-manifest.json"],
      fetchImpl: async () => ({ ok: false, status: 500 }),
    });
    const res = await mgr.fetchVerifiedManifest();
    assert.equal(res.ok, false);
    assert.equal(res.code, "download_failed");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("mobile_connect openNetworkSettingsWithGuide routes directly to network settings tab", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/cooperation/hud/mobile_connect.js"), "utf8");
  assert.match(src, /window\.__gcOpenSettingsPage\("network"\)/);
});

test("ops.js places local Tailscale above collapsed embedded card when local Tailscale is installed", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/cooperation/hud/ops.js"), "utf8");
  assert.match(src, /const showEmbeddedAbove = selectedTab === "tailscale" && !isSelectedToolInstalled;/);
  assert.match(src, /class="ops-net-embedded-fold"/);
  assert.match(src, /const badgeHtml = isSelectedToolInstalled\s*\?\s*""\s*:\s*'<span class="ops-net-embedded-badge">推荐<\/span>'/);
});
