#!/usr/bin/env node
// Renders src/cooperation/hud/assets/chouchoupaw-icon.svg into static PNG icons
// for iOS apple-touch-icon (180x180) and PWA manifest (192/512 + maskable).
// Uses macOS QuickLook (qlmanage) + Swift CoreGraphics for crisp rasterization.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const assetsDir = path.join(rootDir, "src", "cooperation", "hud", "assets");
const svgPath = path.join(assetsDir, "chouchoupaw-icon.svg");

if (!fs.existsSync(svgPath)) {
  console.error(`Missing source SVG: ${svgPath}`);
  process.exit(1);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ccp-mobile-icons-"));
try {
  execFileSync("qlmanage", ["-t", "-s", "1024", "-o", tmpDir, svgPath], {
    stdio: "pipe",
  });
  const renderedPng = path.join(tmpDir, `${path.basename(svgPath)}.png`);
  if (!fs.existsSync(renderedPng)) {
    throw new Error(`qlmanage did not produce ${renderedPng}`);
  }

  const swiftCode = `
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let srcPath = CommandLine.arguments[1]
let outDir = CommandLine.arguments[2]

guard let srcProvider = CGDataProvider(filename: srcPath),
      let srcImage = CGImage(pngDataProviderSource: srcProvider, decode: nil, shouldInterpolate: true, intent: .defaultIntent) else {
  fputs("Failed to load source PNG\\n", stderr)
  exit(1)
}

func render(size: Int, scale: CGFloat, opaqueWhite: Bool, outName: String) {
  let colorSpace = CGColorSpaceCreateDeviceRGB()
  let bitmapInfo = opaqueWhite
    ? CGImageAlphaInfo.noneSkipLast.rawValue
    : CGImageAlphaInfo.premultipliedLast.rawValue
  guard let ctx = CGContext(
    data: nil,
    width: size,
    height: size,
    bitsPerComponent: 8,
    bytesPerRow: 0,
    space: colorSpace,
    bitmapInfo: bitmapInfo
  ) else {
    fputs("Failed to create CGContext for \\(outName)\\n", stderr)
    exit(1)
  }
  ctx.interpolationQuality = .high
  if opaqueWhite {
    ctx.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
    ctx.fill(CGRect(x: 0, y: 0, width: size, height: size))
  }
  let drawSize = CGFloat(size) * scale
  let offset = (CGFloat(size) - drawSize) / 2.0
  ctx.draw(srcImage, in: CGRect(x: offset, y: offset, width: drawSize, height: drawSize))

  guard let outImg = ctx.makeImage() else {
    fputs("Failed to makeImage for \\(outName)\\n", stderr)
    exit(1)
  }
  let outUrl = URL(fileURLWithPath: outDir).appendingPathComponent(outName)
  guard let dest = CGImageDestinationCreateWithURL(outUrl as CFURL, UTType.png.identifier as CFString, 1, nil) else {
    fputs("Failed to create destination for \\(outName)\\n", stderr)
    exit(1)
  }
  CGImageDestinationAddImage(dest, outImg, nil)
  if !CGImageDestinationFinalize(dest) {
    fputs("Failed to write \\(outName)\\n", stderr)
    exit(1)
  }
}

// apple-touch-icon: iOS applies squircle mask, opaque white prevents black borders
render(size: 180, scale: 0.92, opaqueWhite: true, outName: "mobile-icon-180.png")
// standard PWA icons
render(size: 192, scale: 1.0, opaqueWhite: false, outName: "mobile-icon-192.png")
render(size: 512, scale: 1.0, opaqueWhite: false, outName: "mobile-icon-512.png")
// maskable PWA icons: 76% icon centered on opaque white (~12% safe margin each side)
render(size: 192, scale: 0.76, opaqueWhite: true, outName: "mobile-icon-maskable-192.png")
render(size: 512, scale: 0.76, opaqueWhite: true, outName: "mobile-icon-maskable-512.png")
`;

  const swiftFile = path.join(tmpDir, "render_icons.swift");
  fs.writeFileSync(swiftFile, swiftCode, "utf8");
  execFileSync("swift", [swiftFile, renderedPng, assetsDir], { stdio: "inherit" });
  console.log("Generated mobile PNG icons in", assetsDir);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
