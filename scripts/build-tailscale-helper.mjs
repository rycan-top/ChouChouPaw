#!/usr/bin/env node
/**
 * Cross-compile helpers/tailscale-helper for darwin-arm64, darwin-amd64, and win32-x64,
 * compute SHA-256 + byte sizes, generate tailscale-helper-manifest.json,
 * and sign it with Ed25519 if COMPONENT_MANIFEST_SIGNING_KEY is provided.
 *
 * Usage:
 *   node scripts/build-tailscale-helper.mjs --version 1.0.0 --base-url https://github.com/rycan-top/ChouChouPaw/releases/download/tailscale-helper-v1.0.0
 */
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const HELPER_DIR = path.join(ROOT, "helpers", "tailscale-helper");
const OUT_DIR = path.join(ROOT, "dist", "tailscale-helper");

function parseArgs(argv) {
  const out = {
    version: "1.0.0",
    minAppVersion: "1.7.0",
    baseUrl: "https://github.com/rycan-top/ChouChouPaw/releases/latest/download",
    mirrorBaseUrls: [],
    notes: "内嵌 Tailscale 公网直连助手（支持自动登录、Funnel 开启与断线重连）",
    expiresDays: 365,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--version" && argv[i + 1]) out.version = argv[++i].replace(/^v/, "");
    else if (a === "--min-app-version" && argv[i + 1]) out.minAppVersion = argv[++i].replace(/^v/, "");
    else if (a === "--base-url" && argv[i + 1]) out.baseUrl = argv[++i].replace(/\/+$/, "");
    else if (a === "--mirror-base-url" && argv[i + 1]) out.mirrorBaseUrls.push(argv[++i].replace(/\/+$/, ""));
    else if (a === "--notes" && argv[i + 1]) out.notes = argv[++i];
    else if (a === "--expires-days" && argv[i + 1]) out.expiresDays = Number(argv[++i]) || 365;
  }
  return out;
}

const TARGETS = [
  { key: "darwin-arm64", goos: "darwin", goarch: "arm64", filename: "tailscale-helper-darwin-arm64" },
  { key: "darwin-amd64", goos: "darwin", goarch: "amd64", filename: "tailscale-helper-darwin-amd64" },
  { key: "win32-x64", goos: "windows", goarch: "amd64", filename: "tailscale-helper-win32-x64.exe" },
];

function sha256Of(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const files = {};
  for (const t of TARGETS) {
    const outPath = path.join(OUT_DIR, t.filename);
    console.log(`[build-tailscale-helper] Building ${t.key} -> ${t.filename}...`);
    execFileSync(
      "go",
      [
        "build",
        "-trimpath",
        `-ldflags=-s -w -X main.helperVersion=${args.version}`,
        "-o",
        outPath,
        ".",
      ],
      {
        cwd: HELPER_DIR,
        stdio: "inherit",
        env: {
          ...process.env,
          CGO_ENABLED: "0",
          GOOS: t.goos,
          GOARCH: t.goarch,
        },
      },
    );
    const size = fs.statSync(outPath).size;
    const sha256 = sha256Of(outPath);
    const urls = [
      `${args.baseUrl}/${t.filename}`,
      ...args.mirrorBaseUrls.map((m) => `${m}/${t.filename}`),
    ];
    files[t.key] = { size, sha256, urls };
    console.log(`  size=${(size / 1024 / 1024).toFixed(2)}MB sha256=${sha256.slice(0, 16)}...`);
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + args.expiresDays * 86400_000).toISOString();
  const manifest = {
    component: "tailscale-helper",
    version: args.version,
    protocol: 1,
    min_app_version: args.minAppVersion,
    released_at: now.toISOString().slice(0, 10),
    expires_at: expiresAt,
    files,
    notes: args.notes,
  };

  const manifestPath = path.join(OUT_DIR, "tailscale-helper-manifest.json");
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + "\n", "utf8");
  fs.writeFileSync(manifestPath, manifestBytes);
  console.log(`[build-tailscale-helper] Wrote ${manifestPath}`);

  const privKeyPem = String(process.env.COMPONENT_MANIFEST_SIGNING_KEY || "").trim();
  if (privKeyPem) {
    const keyObj = crypto.createPrivateKey(privKeyPem);
    const sig = crypto.sign(null, manifestBytes, keyObj).toString("base64");
    const sigPath = `${manifestPath}.sig`;
    fs.writeFileSync(sigPath, sig + "\n", "utf8");
    console.log(`[build-tailscale-helper] Signed manifest -> ${sigPath}`);
  } else {
    console.warn("[build-tailscale-helper] COMPONENT_MANIFEST_SIGNING_KEY not set; skipped .sig generation.");
  }
}

main();
