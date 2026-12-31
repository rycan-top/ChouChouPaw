// Zero-dependency pure-JS QR Code SVG generator (Byte mode, ECC Level M, Versions 1..10).
// Supports UTF-8 payloads up to 213 bytes — more than enough for pairing URLs.

const ECC_M_SPEC = [
  null,
  { v: 1, total: 26, data: 16, ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0 },
  { v: 2, total: 44, data: 28, ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0 },
  { v: 3, total: 70, data: 44, ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0 },
  { v: 4, total: 100, data: 64, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0 },
  { v: 5, total: 134, data: 86, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0 },
  { v: 6, total: 172, data: 108, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0 },
  { v: 7, total: 196, data: 124, ecPerBlock: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0 },
  { v: 8, total: 242, data: 154, ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39 },
  { v: 9, total: 292, data: 182, ecPerBlock: 22, g1Blocks: 3, g1Data: 36, g2Blocks: 2, g2Data: 37 },
  { v: 10, total: 346, data: 216, ecPerBlock: 26, g1Blocks: 4, g1Data: 43, g2Blocks: 1, g2Data: 44 },
];

const ALIGN_POSITIONS = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

// GF(256) with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j += 1) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return res;
}

function chooseVersion(byteLen) {
  for (let v = 1; v < ECC_M_SPEC.length; v += 1) {
    const spec = ECC_M_SPEC[v];
    // Mode (4 bits) + count (8 bits for v1..9, 16 bits for v10) + data bytes
    const headerBits = v <= 9 ? 12 : 20;
    const maxBytes = Math.floor((spec.data * 8 - headerBits) / 8);
    if (byteLen <= maxBytes) return spec;
  }
  throw new Error(`QR payload too long (${byteLen} bytes, max 213)`);
}

function encodeCodewords(bytes, spec) {
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bits.push((val >>> i) & 1);
    }
  };

  // Byte mode indicator: 0100
  pushBits(0b0100, 4);
  pushBits(bytes.length, spec.v <= 9 ? 8 : 16);
  for (let i = 0; i < bytes.length; i += 1) {
    pushBits(bytes[i], 8);
  }

  const targetBits = spec.data * 8;
  const termLen = Math.min(4, targetBits - bits.length);
  pushBits(0, termLen);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j += 1) b = (b << 1) | bits[i + j];
    dataBytes.push(b);
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (dataBytes.length < spec.data) {
    dataBytes.push(padBytes[padIdx % 2]);
    padIdx += 1;
  }

  // Split into blocks and compute RS ECC
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < spec.g1Blocks; i += 1) {
    const block = dataBytes.slice(offset, offset + spec.g1Data);
    offset += spec.g1Data;
    dataBlocks.push(block);
    ecBlocks.push(rsEncode(block, spec.ecPerBlock));
  }
  for (let i = 0; i < spec.g2Blocks; i += 1) {
    const block = dataBytes.slice(offset, offset + spec.g2Data);
    offset += spec.g2Data;
    dataBlocks.push(block);
    ecBlocks.push(rsEncode(block, spec.ecPerBlock));
  }

  // Interleave data codewords, then EC codewords
  const out = [];
  const maxDataLen = Math.max(spec.g1Data, spec.g2Data);
  for (let i = 0; i < maxDataLen; i += 1) {
    for (const block of dataBlocks) {
      if (i < block.length) out.push(block[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (const block of ecBlocks) {
      out.push(block[i]);
    }
  }
  return out;
}

function bchFormatBits(ecBits, maskPattern) {
  const data = (ecBits << 3) | maskPattern;
  let rem = data << 10;
  const poly = 0x537;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) rem ^= poly << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function bchVersionBits(version) {
  let rem = version << 12;
  const poly = 0x1f25;
  for (let i = 17; i >= 12; i -= 1) {
    if ((rem >>> i) & 1) rem ^= poly << (i - 12);
  }
  return (version << 12) | rem;
}

const MASK_FNS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function writeFormatBits(modules, size, ecBits, maskId) {
  // ISO/IEC 18004 Figure 25: bit 14 (MSB) -> bit 0 (LSB).
  // Copy 1 (top-left): (8,0..5) = bits 14..9, (8,7)=bit 8, (8,8)=bit 7, (7,8)=bit 6, (5..0,8)=bits 5..0
  // Copy 2 (bottom-left & top-right): (size-1..size-7, 8) = bits 14..8 (leaving dark module at (size-8, 8) untouched),
  //                                   (8, size-8..size-1) = bits 7..0
  const fmt = bchFormatBits(ecBits, maskId);
  const bit = (k) => (fmt >>> k) & 1;

  for (let i = 0; i <= 5; i += 1) modules[8][i] = bit(14 - i);
  modules[8][7] = bit(8);
  modules[8][8] = bit(7);
  modules[7][8] = bit(6);
  for (let i = 0; i <= 5; i += 1) modules[5 - i][8] = bit(5 - i);

  for (let i = 0; i < 7; i += 1) modules[size - 1 - i][8] = bit(14 - i);
  modules[size - 8][8] = 1; // Dark module (ISO/IEC 18004)
  for (let i = 0; i < 8; i += 1) modules[8][size - 8 + i] = bit(7 - i);
}

function penaltyScore(modules, size) {
  let score = 0;

  // N1: Adjacent modules in row/column of same color (5+ in a row)
  for (let r = 0; r < size; r += 1) {
    let runColor = modules[r][0];
    let runLen = 1;
    for (let c = 1; c < size; c += 1) {
      if (modules[r][c] === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c += 1) {
    let runColor = modules[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r += 1) {
      if (modules[r][c] === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }

  // N2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
        score += 3;
      }
    }
  }

  // N3: Finder-like 1:1:3:1:1 patterns with 4 light modules on either side
  const isPatA = (get, i) => (
    get(i) === 1 && get(i + 1) === 0 && get(i + 2) === 1 && get(i + 3) === 1 &&
    get(i + 4) === 1 && get(i + 5) === 0 && get(i + 6) === 1 &&
    get(i + 7) === 0 && get(i + 8) === 0 && get(i + 9) === 0 && get(i + 10) === 0
  );
  const isPatB = (get, i) => (
    get(i) === 0 && get(i + 1) === 0 && get(i + 2) === 0 && get(i + 3) === 0 &&
    get(i + 4) === 1 && get(i + 5) === 0 && get(i + 6) === 1 && get(i + 7) === 1 &&
    get(i + 8) === 1 && get(i + 9) === 0 && get(i + 10) === 1
  );
  for (let r = 0; r < size; r += 1) {
    const row = modules[r];
    const get = (idx) => row[idx];
    for (let c = 0; c <= size - 11; c += 1) {
      if (isPatA(get, c) || isPatB(get, c)) score += 40;
    }
  }
  for (let c = 0; c < size; c += 1) {
    const get = (idx) => modules[idx][c];
    for (let r = 0; r <= size - 11; r += 1) {
      if (isPatA(get, r) || isPatB(get, r)) score += 40;
    }
  }

  // N4: Proportion of dark modules vs 50%
  let dark = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      dark += modules[r][c];
    }
  }
  const total = size * size;
  const k = Math.floor(Math.abs(dark * 20 - total * 10) / total);
  score += k * 10;

  return score;
}

export function buildQrMatrix(text, { mask = -1 } = {}) {
  const bytes = Buffer.from(String(text || ""), "utf8");
  const spec = chooseVersion(bytes.length);
  const size = spec.v * 4 + 17;
  const base = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    base[r][c] = dark ? 1 : 0;
    isFunc[r][c] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (top, left) => {
    for (let r = -1; r <= 7; r += 1) {
      for (let c = -1; c <= 7; c += 1) {
        const rr = top + r;
        const cc = left + c;
        if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
        const inBorder = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const dark = inBorder && (
          r === 0 || r === 6 || c === 0 || c === 6 ||
          (r >= 2 && r <= 4 && c >= 2 && c <= 4)
        );
        setFunc(rr, cc, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const align = ALIGN_POSITIONS[spec.v];
  for (const r of align) {
    for (const c of align) {
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(r + dr, c + dc, dist !== 1);
        }
      }
    }
  }

  // Reserve format info areas + dark module
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = size - 8; i < size; i += 1) {
    setFunc(8, i, false);
    setFunc(i, 8, false);
  }
  setFunc(size - 8, 8, true);

  // Version info for v >= 7
  if (spec.v >= 7) {
    const vBits = bchVersionBits(spec.v);
    for (let i = 0; i < 18; i += 1) {
      const bit = Boolean((vBits >>> i) & 1);
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // Place data bits in zig-zag columns
  const codewords = encodeCodewords(bytes, spec);
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const c = right - dx;
        if (isFunc[r][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          bitIdx += 1;
        }
        base[r][c] = bit;
      }
    }
    upward = !upward;
  }

  // Evaluate candidate mask(s) and pick the lowest penalty (ISO/IEC 18004)
  // ECC Level M has format indicator 00 (binary)
  const candidates = mask >= 0 && mask <= 7 ? [mask] : [0, 1, 2, 3, 4, 5, 6, 7];
  let bestMask = candidates[0];
  let bestModules = null;
  let bestScore = Infinity;

  for (const mId of candidates) {
    const maskFn = MASK_FNS[mId];
    const mat = base.map((row) => Uint8Array.from(row));
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (!isFunc[r][c] && maskFn(r, c)) {
          mat[r][c] ^= 1;
        }
      }
    }
    writeFormatBits(mat, size, 0b00, mId);
    const sc = candidates.length === 1 ? 0 : penaltyScore(mat, size);
    if (sc < bestScore) {
      bestScore = sc;
      bestMask = mId;
      bestModules = mat;
    }
  }

  return { version: spec.v, mask: bestMask, size, modules: bestModules };
}

export function renderQrSvg(text, { quietZone = 4, fg = "#141414", bg = "#FFFFFF", sizePx = 220, mask = -1 } = {}) {
  const qz = Math.max(4, Number.isFinite(Number(quietZone)) ? Math.floor(Number(quietZone)) : 4);
  const { size, modules } = buildQrMatrix(text, { mask });
  const full = size + qz * 2;
  const parts = [];
  for (let r = 0; r < size; r += 1) {
    let runStart = -1;
    for (let c = 0; c <= size; c += 1) {
      const dark = c < size && modules[r][c] === 1;
      if (dark && runStart < 0) {
        runStart = c;
      } else if (!dark && runStart >= 0) {
        parts.push(`M${runStart + qz},${r + qz}h${c - runStart}v1h-${c - runStart}z`);
        runStart = -1;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges" role="img" aria-label="手机配对二维码"><rect width="${full}" height="${full}" fill="${bg}"/><path d="${parts.join("")}" fill="${fg}" shape-rendering="crispEdges"/></svg>`;
}
