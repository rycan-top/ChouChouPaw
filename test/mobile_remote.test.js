import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
const { buildQrMatrix, renderQrSvg } = await import("../src/cooperation/qr_svg.js");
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

// Pure-JS ISO/IEC 18004 QR SVG parser & decoder for cross-platform verification
function parseQrSvgToGrid(svg) {
  const vb = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
  assert.ok(vb, "SVG must have integer viewBox");
  const full = Number(vb[1]);
  assert.equal(full, Number(vb[2]), "SVG viewBox must be square");
  const grid = Array.from({ length: full }, () => new Uint8Array(full));
  const re = /M(\d+),(\d+)h(\d+)v1h-\d+z/g;
  let m;
  while ((m = re.exec(svg)) !== null) {
    const x = Number(m[1]);
    const y = Number(m[2]);
    const w = Number(m[3]);
    for (let dx = 0; dx < w; dx += 1) {
      grid[y][x + dx] = 1;
    }
  }
  return { full, grid };
}

function decodeQrSvgIndependent(svg) {
  const { full, grid } = parseQrSvgToGrid(svg);
  // Find bounding box of dark modules to verify quiet zone >= 4 on all sides
  let minR = full, maxR = -1, minC = full, maxC = -1;
  for (let r = 0; r < full; r += 1) {
    for (let c = 0; c < full; c += 1) {
      if (grid[r][c]) {
        if (r < minR) minR = r;
        if (r > maxR) maxR = r;
        if (c < minC) minC = c;
        if (c > maxC) maxC = c;
      }
    }
  }
  const qzTop = minR;
  const qzLeft = minC;
  const qzBottom = full - 1 - maxR;
  const qzRight = full - 1 - maxC;
  assert.ok(qzTop >= 4 && qzLeft >= 4 && qzBottom >= 4 && qzRight >= 4, `Quiet zone must be >= 4, got (${qzTop},${qzRight},${qzBottom},${qzLeft})`);

  const size = maxR - minR + 1;
  assert.equal(size, maxC - minC + 1, "QR matrix must be square");
  assert.equal((size - 17) % 4, 0, "QR size must be 4*v + 17");
  const version = (size - 17) / 4;
  const mod = (r, c) => grid[minR + r][minC + c];

  // Dark module at (size - 8, 8)
  assert.equal(mod(size - 8, 8), 1, "Fixed dark module at (size-8, 8) must be 1");

  // Read both 15-bit format info copies (MSB bit 14 -> LSB bit 0)
  let fmt1 = 0;
  for (let i = 0; i <= 5; i += 1) fmt1 = (fmt1 << 1) | mod(8, i);
  fmt1 = (fmt1 << 1) | mod(8, 7);
  fmt1 = (fmt1 << 1) | mod(8, 8);
  fmt1 = (fmt1 << 1) | mod(7, 8);
  for (let i = 5; i >= 0; i -= 1) fmt1 = (fmt1 << 1) | mod(i, 8);

  let fmt2 = 0;
  for (let i = 0; i < 7; i += 1) fmt2 = (fmt2 << 1) | mod(size - 1 - i, 8);
  for (let i = 0; i < 8; i += 1) fmt2 = (fmt2 << 1) | mod(8, size - 8 + i);

  assert.equal(fmt1, fmt2, "Both format info copies must match identically");

  // Validate BCH(15, 5) remainder after unmasking 0x5412
  const unmaskedFmt = fmt1 ^ 0x5412;
  let rem = unmaskedFmt;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  assert.equal(rem, 0, "Format info BCH(15,5) check must have zero remainder");

  const ecBits = (unmaskedFmt >>> 13) & 0b11;
  const maskId = (unmaskedFmt >>> 10) & 0b111;
  assert.equal(ecBits, 0b00, "ECC level indicator must be M (00)");

  // Build function-module mask independently
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));
  const markRect = (r0, c0, h, w) => {
    for (let r = Math.max(0, r0); r < Math.min(size, r0 + h); r += 1) {
      for (let c = Math.max(0, c0); c < Math.min(size, c0 + w); c += 1) {
        isFunc[r][c] = 1;
      }
    }
  };
  markRect(0, 0, 9, 9);
  markRect(0, size - 8, 9, 8);
  markRect(size - 8, 0, 8, 9);
  for (let i = 0; i < size; i += 1) { isFunc[6][i] = 1; isFunc[i][6] = 1; }
  const alignTable = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
  for (const r of alignTable[version]) {
    for (const c of alignTable[version]) {
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
      markRect(r - 2, c - 2, 5, 5);
    }
  }
  if (version >= 7) {
    markRect(0, size - 11, 6, 3);
    markRect(size - 11, 0, 3, 6);
  }

  const maskFns = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];
  const maskFn = maskFns[maskId];

  // Read unmasked bitstream in zig-zag order
  const bits = [];
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const c = right - dx;
        if (isFunc[r][c]) continue;
        bits.push(mod(r, c) ^ (maskFn(r, c) ? 1 : 0));
      }
    }
    upward = !upward;
  }

  // Convert to codewords and de-interleave per ECC M table
  const specs = [
    null,
    { total: 26, data: 16, ec: 10, g1: 1, g1d: 16, g2: 0, g2d: 0 },
    { total: 44, data: 28, ec: 16, g1: 1, g1d: 28, g2: 0, g2d: 0 },
    { total: 70, data: 44, ec: 26, g1: 1, g1d: 44, g2: 0, g2d: 0 },
    { total: 100, data: 64, ec: 18, g1: 2, g1d: 32, g2: 0, g2d: 0 },
    { total: 134, data: 86, ec: 24, g1: 2, g1d: 43, g2: 0, g2d: 0 },
    { total: 172, data: 108, ec: 16, g1: 4, g1d: 27, g2: 0, g2d: 0 },
    { total: 196, data: 124, ec: 18, g1: 4, g1d: 31, g2: 0, g2d: 0 },
    { total: 242, data: 154, ec: 22, g1: 2, g1d: 38, g2: 2, g2d: 39 },
    { total: 292, data: 182, ec: 22, g1: 3, g1d: 36, g2: 2, g2d: 37 },
    { total: 346, data: 216, ec: 26, g1: 4, g1d: 43, g2: 1, g2d: 44 },
  ];
  const sp = specs[version];
  const codewords = [];
  for (let i = 0; i < sp.total; i += 1) {
    let b = 0;
    for (let j = 0; j < 8; j += 1) b = (b << 1) | bits[i * 8 + j];
    codewords.push(b);
  }

  const blockLens = [...Array(sp.g1).fill(sp.g1d), ...Array(sp.g2).fill(sp.g2d)];
  const blocks = blockLens.map(() => []);
  let idx = 0;
  const maxD = Math.max(...blockLens);
  for (let i = 0; i < maxD; i += 1) {
    for (let b = 0; b < blocks.length; b += 1) {
      if (i < blockLens[b]) blocks[b].push(codewords[idx++]);
    }
  }
  const ecBlocks = blockLens.map(() => []);
  for (let i = 0; i < sp.ec; i += 1) {
    for (let b = 0; b < ecBlocks.length; b += 1) {
      ecBlocks[b].push(codewords[idx++]);
    }
  }

  // Verify Reed-Solomon syndromes == 0 in GF(256) (poly 0x11d) for every block
  const exp = new Uint8Array(512);
  const log = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    exp[i] = x;
    log[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) exp[i] = exp[i - 255];
  const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : exp[log[a] + log[b]]);
  for (let b = 0; b < blocks.length; b += 1) {
    const fullBlock = [...blocks[b], ...ecBlocks[b]];
    for (let s = 0; s < sp.ec; s += 1) {
      let acc = 0;
      const root = exp[s];
      for (const cw of fullBlock) acc = gfMul(acc, root) ^ cw;
      assert.equal(acc, 0, `RS syndrome ${s} for block ${b} must be 0`);
    }
  }

  // Decode byte-mode payload from concatenated data blocks
  const dataBytes = blocks.flat();
  const dataBits = [];
  for (const b of dataBytes) {
    for (let i = 7; i >= 0; i -= 1) dataBits.push((b >>> i) & 1);
  }
  const readBits = (pos, len) => {
    let v = 0;
    for (let i = 0; i < len; i += 1) v = (v << 1) | dataBits[pos + i];
    return v;
  };
  let pos = 0;
  const mode = readBits(pos, 4); pos += 4;
  assert.equal(mode, 0b0100, "Payload mode must be Byte (0100)");
  const countBits = version <= 9 ? 8 : 16;
  const byteLen = readBits(pos, countBits); pos += countBits;
  const payload = Buffer.alloc(byteLen);
  for (let i = 0; i < byteLen; i += 1) {
    payload[i] = readBits(pos, 8);
    pos += 8;
  }
  return { version, maskId, text: payload.toString("utf8") };
}

test("QR SVG generator produces ISO/IEC 18004 decodable QR codes with quiet zone 4 across short/medium/long pairing URLs", () => {
  const urls = [
    // Short pairing URL (V3)
    "https://a.ts.net/m?pair=AbCdEfGh1234",
    // Typical Tailscale Funnel pairing URL (70 chars, V5 — exact length that previously failed)
    "https://macbook-pro.tail77b83c.ts.net/m?pair=AbCdEfGhIjKlMnOpQrStUvWxYz012345",
    // Long custom/Cloudflare pairing URL (V7, exercises version info BCH bits)
    "https://very-long-tunnel-host.example-domain.cloudflare.com/m?pair=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789ABCDEF",
    // Very long pairing URL (V10, exercises 16-bit byte length + 2-group RS interleaving)
    `https://very-long-tunnel-host.example-domain.cloudflare.com/m?pair=${"XyZ9".repeat(30)}`,
  ];

  for (const url of urls) {
    const svg = renderQrSvg(url);
    assert.ok(svg.startsWith("<svg "));
    assert.ok(svg.includes("</svg>"));
    assert.ok(svg.includes('shape-rendering="crispEdges"'));
    assert.ok(svg.includes("<path d=\"M"));
    const decoded = decodeQrSvgIndependent(svg);
    assert.equal(decoded.text, url, `Decoded QR text must match input for length ${url.length} (v${decoded.version}, mask ${decoded.maskId})`);
  }

  // Also verify all 8 masks explicitly on the 70-char pairing URL
  const sampleUrl = urls[1];
  for (let mask = 0; mask < 8; mask += 1) {
    const meta = buildQrMatrix(sampleUrl, { mask });
    assert.equal(meta.mask, mask);
    const svg = renderQrSvg(sampleUrl, { mask });
    const decoded = decodeQrSvgIndependent(svg);
    assert.equal(decoded.maskId, mask);
    assert.equal(decoded.text, sampleUrl);
  }
});

test("macOS native Vision & CoreImage decoders decode rendered short and long pairing QR codes", { skip: process.platform !== "darwin" }, () => {
  const urls = [
    "https://a.ts.net/m?pair=AbCdEfGh1234",
    "https://macbook-pro.tail77b83c.ts.net/m?pair=AbCdEfGhIjKlMnOpQrStUvWxYz012345",
    "https://very-long-tunnel-host.example-domain.cloudflare.com/m?pair=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789ABCDEF",
  ];
  const payload = urls.map((text) => {
    const svg = renderQrSvg(text);
    const { full, grid } = parseQrSvgToGrid(svg);
    return { text, full, grid: grid.map((row) => Array.from(row)) };
  });
  const tmpJson = path.join(tmpDir, "qr_vision_check.json");
  fs.writeFileSync(tmpJson, JSON.stringify(payload), "utf8");

  const swiftCode = `
import Foundation
import CoreGraphics
import CoreImage
import Vision

let path = CommandLine.arguments[1]
let data = try Data(contentsOf: URL(fileURLWithPath: path))
let items = try JSONSerialization.jsonObject(with: data) as! [[String: Any]]
let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])!
var out: [[String: String]] = []

for item in items {
  let expected = item["text"] as! String
  let full = item["full"] as! Int
  let grid = item["grid"] as! [[Int]]
  let scale = 8
  let imgSize = full * scale
  var pixels = [UInt8](repeating: 255, count: imgSize * imgSize)
  for r in 0..<full {
    for c in 0..<full {
      if grid[r][c] == 1 {
        for dr in 0..<scale {
          for dc in 0..<scale {
            pixels[(r * scale + dr) * imgSize + (c * scale + dc)] = 0
          }
        }
      }
    }
  }
  let cs = CGColorSpaceCreateDeviceGray()
  let ctx = CGContext(data: &pixels, width: imgSize, height: imgSize, bitsPerComponent: 8, bytesPerRow: imgSize, space: cs, bitmapInfo: 0)!
  let cgImg = ctx.makeImage()!

  let req = VNDetectBarcodesRequest()
  let handler = VNImageRequestHandler(cgImage: cgImg, options: [:])
  try handler.perform([req])
  let visionRes = (req.results ?? []).compactMap { $0.payloadStringValue }.first ?? ""
  let ciRes = (detector.features(in: CIImage(cgImage: cgImg)) as? [CIQRCodeFeature])?.first?.messageString ?? ""
  out.append(["expected": expected, "vision": visionRes, "ci": ciRes])
}
let outData = try JSONSerialization.data(withJSONObject: out)
print(String(data: outData, encoding: .utf8)!)
`;
  const stdout = execFileSync("swift", ["-e", swiftCode, tmpJson], { encoding: "utf8", timeout: 30_000 });
  const results = JSON.parse(stdout.trim());
  assert.equal(results.length, urls.length);
  for (const r of results) {
    assert.equal(r.vision, r.expected, "Apple Vision must decode QR payload verbatim");
    assert.equal(r.ci, r.expected, "Apple CoreImage CIDetector must decode QR payload verbatim");
  }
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

test("6-digit short pairing code, brute-force lockout, PNG icons, and 5 news tabs", async () => {
  resetMobileAuthRuntimeState();
  setMobileRemoteEnabled(true);

  // 1. PNG icons served cleanly (same source as Mac chouchoupaw-icon.svg)
  for (const p of ["/m/icon-180.png", "/m/icon-192.png", "/m/icon-512.png", "/m/icon-maskable-192.png", "/m/icon-maskable-512.png"]) {
    const r = await fetch(`${baseUrl}${p}`);
    assert.equal(r.status, 200, `${p} must return 200`);
    assert.equal(r.headers.get("content-type"), "image/png");
    const buf = Buffer.from(await r.arrayBuffer());
    assert.ok(buf.length > 500, `${p} must be a non-empty PNG`);
  }

  // 2. HTML includes 5 news tabs, 6-digit code input & event delegation
  const html = await (await fetch(`${baseUrl}/m`)).text();
  for (const ntab of ["hot", "freebies", "official", "github", "forum"]) {
    assert.ok(html.includes(`data-ntab="${ntab}"`), `Missing news tab ${ntab}`);
  }
  assert.ok(html.includes("apple-touch-icon") && html.includes("/m/icon-180.png"));

  // 3. 6-digit pairing code succeeds once and cannot be reused
  const c1 = createPairingCode();
  assert.match(c1.short_code, /^\d{6}$/);
  const exOk = await reqJson("/m/api/pair/exchange", {
    method: "POST",
    body: { pair_code: c1.short_code },
  });
  assert.equal(exOk.status, 200);
  assert.equal(exOk.json.ok, true);
  assert.ok(exOk.json.token);

  const exReuse = await reqJson("/m/api/pair/exchange", {
    method: "POST",
    body: { pair_code: c1.short_code },
  });
  assert.equal(exReuse.status, 401);

  // 4. 5 wrong guesses lock out the active 6-digit code
  resetMobileAuthRuntimeState();
  const c2 = createPairingCode();
  const wrongCode = c2.short_code === "000000" ? "999999" : "000000";
  let lastRes = null;
  for (let i = 0; i < 5; i++) {
    lastRes = await reqJson("/m/api/pair/exchange", {
      method: "POST",
      body: { pair_code: wrongCode },
    });
    assert.equal(lastRes.status, 401);
  }
  assert.equal(lastRes.json.code, "PAIR_CODE_LOCKED");
  const afterLock = await reqJson("/m/api/pair/exchange", {
    method: "POST",
    body: { pair_code: c2.short_code },
  });
  assert.equal(afterLock.status, 401, "Locked code must be invalidated even if guessed later");

  // 5. Client error reporting endpoint responds 200
  const errRep = await reqJson("/m/api/client-error", {
    method: "POST",
    body: { version: "1.7.3", message: "test error" },
  });
  assert.equal(errRep.status, 200);
});
