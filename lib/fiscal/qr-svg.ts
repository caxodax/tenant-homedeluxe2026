/**
 * Generador QR Code (ISO/IEC 18004, Modelo 2, ECC M) en TypeScript puro sin dependencias npm.
 * Client-safe & Server-safe. Renderiza SVG nítido con un único `<path>` para facturas fiscales.
 */

// [totalDataCw, ecCwPerBlock, g1Blocks, g1DataCw, g2Blocks, g2DataCw] para ECC Level M (Versiones 1..15)
const EC_M_BLOCKS: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [16, 10, 1, 16, 0, 0], // V1
  [28, 16, 1, 28, 0, 0], // V2
  [44, 26, 1, 44, 0, 0], // V3
  [64, 18, 2, 32, 0, 0], // V4
  [86, 24, 2, 43, 0, 0], // V5
  [108, 16, 4, 27, 0, 0], // V6
  [124, 18, 4, 31, 0, 0], // V7
  [154, 22, 2, 38, 2, 39], // V8
  [182, 22, 3, 36, 2, 37], // V9
  [216, 26, 4, 43, 1, 44], // V10
  [254, 30, 1, 50, 4, 51], // V11
  [290, 22, 6, 36, 2, 37], // V12
  [334, 22, 8, 37, 1, 38], // V13
  [365, 24, 4, 40, 5, 41], // V14
  [415, 24, 5, 41, 5, 42], // V15
];

const ALIGNMENT_POSITIONS: ReadonlyArray<readonly number[]> = [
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
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66],
  [6, 26, 48, 70],
];

// Tablas GF(256) con polinomio primitivo 0x11D
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function buildRsGenerator(ecLen: number): Uint8Array {
  let poly: Uint8Array = new Uint8Array([1]);
  for (let i = 0; i < ecLen; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function computeRsEcc(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = buildRsGenerator(ecLen);
  const res = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return res;
}

function bchRemainder(val: number, gen: number, genBits: number): number {
  let v = val;
  for (let i = 17; i >= genBits - 1; i--) {
    if ((v >>> i) & 1) {
      v ^= gen << (i - (genBits - 1));
    }
  }
  return v;
}

function encodeDataBits(bytes: Uint8Array): { version: number; codewords: Uint8Array } {
  let version = 0;
  for (let v = 1; v <= EC_M_BLOCKS.length; v++) {
    const [totalDataCw] = EC_M_BLOCKS[v - 1];
    const ccBits = v <= 9 ? 8 : 16;
    const totalBitsNeeded = 4 + ccBits + bytes.length * 8;
    if (totalBitsNeeded <= totalDataCw * 8) {
      version = v;
      break;
    }
  }
  if (version === 0) {
    throw new Error('Texto demasiado largo para código QR (máx. 412 bytes).');
  }

  const [totalDataCw, ecCw, g1Count, g1Data, g2Count, g2Data] = EC_M_BLOCKS[version - 1];
  const ccBits = version <= 9 ? 8 : 16;
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  pushBits(0b0100, 4); // Modo Byte
  pushBits(bytes.length, ccBits);
  for (const b of bytes) pushBits(b, 8);

  const maxBits = totalDataCw * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < termLen; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCw = new Uint8Array(totalDataCw);
  for (let i = 0; i < bits.length / 8; i++) {
    let byte = 0;
    for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i * 8 + b];
    dataCw[i] = byte;
  }
  const padBytes = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < totalDataCw; i++, p++) {
    dataCw[i] = padBytes[p & 1];
  }

  // Dividir en bloques y calcular Reed-Solomon
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < g1Count; i++) {
    const blk = dataCw.subarray(offset, offset + g1Data);
    dataBlocks.push(blk);
    ecBlocks.push(computeRsEcc(blk, ecCw));
    offset += g1Data;
  }
  for (let i = 0; i < g2Count; i++) {
    const blk = dataCw.subarray(offset, offset + g2Data);
    dataBlocks.push(blk);
    ecBlocks.push(computeRsEcc(blk, ecCw));
    offset += g2Data;
  }

  const totalOut = totalDataCw + ecCw * (g1Count + g2Count);
  const out = new Uint8Array(totalOut);
  let idx = 0;
  const maxDataLen = Math.max(g1Data, g2Data);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) out[idx++] = blk[i];
    }
  }
  for (let i = 0; i < ecCw; i++) {
    for (const blk of ecBlocks) {
      out[idx++] = blk[i];
    }
  }
  return { version, codewords: out };
}

function buildMatrix(version: number, codewords: Uint8Array): { size: number; modules: Uint8Array } {
  const size = 17 + 4 * version;
  const modules = new Uint8Array(size * size);
  const isFunction = new Uint8Array(size * size);

  const setFn = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    modules[r * size + c] = dark ? 1 : 0;
    isFunction[r * size + c] = 1;
  };

  // Patrones de búsqueda (Finder + separador)
  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark =
          inOuter &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFn(r, c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Patrones de alineación
  const align = ALIGNMENT_POSITIONS[version - 1];
  for (const r of align) {
    for (const c of align) {
      const overlapsFinder =
        (r <= 8 && c <= 8) || (r <= 8 && c >= size - 9) || (r >= size - 9 && c <= 8);
      if (overlapsFinder) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
          setFn(r + dr, c + dc, dark);
        }
      }
    }
  }

  // Patrones de sincronización (Timing)
  for (let i = 8; i < size - 8; i++) {
    const dark = (i & 1) === 0;
    if (!isFunction[6 * size + i]) setFn(6, i, dark);
    if (!isFunction[i * size + 6]) setFn(i, 6, dark);
  }

  // Módulo oscuro fijo y reserva de formato
  setFn(size - 8, 8, true);
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      isFunction[8 * size + i] = 1;
      isFunction[i * size + 8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) {
    isFunction[8 * size + (size - 1 - i)] = 1;
    if (i < 7) isFunction[(size - 1 - i) * size + 8] = 1;
  }

  // Reserva + escritura de versión (>= 7)
  if (version >= 7) {
    const rem = bchRemainder(version << 12, 0x1f25, 13);
    const vBits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFn(a, b, bit);
      setFn(b, a, bit);
    }
  }

  // Colocación zig-zag de bits de datos + ECC
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = right - dc;
        if (isFunction[r * size + c]) continue;
        let dark = false;
        if (bitIdx < totalBits) {
          dark = ((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx++;
        }
        modules[r * size + c] = dark ? 1 : 0;
      }
    }
    upward = !upward;
  }

  // Evaluar las 8 máscaras y elegir la de menor penalización ISO
  const applyMask = (mask: number, target: Uint8Array) => {
    target.set(modules);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (isFunction[r * size + c]) continue;
        let invert = false;
        switch (mask) {
          case 0: invert = ((r + c) & 1) === 0; break;
          case 1: invert = (r & 1) === 0; break;
          case 2: invert = c % 3 === 0; break;
          case 3: invert = (r + c) % 3 === 0; break;
          case 4: invert = ((Math.floor(r / 2) + Math.floor(c / 3)) & 1) === 0; break;
          case 5: invert = ((r * c) % 2) + ((r * c) % 3) === 0; break;
          case 6: invert = ((((r * c) % 2) + ((r * c) % 3)) & 1) === 0; break;
          case 7: invert = ((((r + c) % 2) + ((r * c) % 3)) & 1) === 0; break;
        }
        if (invert) target[r * size + c] ^= 1;
      }
    }
    // Escribir bits de formato (ECC M = 00)
    const fmtData = (0b00 << 3) | mask;
    const fmtBits = ((fmtData << 10) | bchRemainder(fmtData << 10, 0x537, 11)) ^ 0x5412;
    for (let i = 0; i <= 5; i++) {
      const bit = (fmtBits >>> (14 - i)) & 1;
      target[8 * size + i] = bit;
      target[(5 - i) * size + 8] = (fmtBits >>> (5 - i)) & 1;
    }
    target[8 * size + 7] = (fmtBits >>> 8) & 1;
    target[8 * size + 8] = (fmtBits >>> 7) & 1;
    target[7 * size + 8] = (fmtBits >>> 6) & 1;
    for (let i = 0; i < 7; i++) {
      target[(size - 1 - i) * size + 8] = (fmtBits >>> (14 - i)) & 1;
    }
    for (let i = 0; i < 8; i++) {
      target[8 * size + (size - 8 + i)] = (fmtBits >>> (7 - i)) & 1;
    }
  };

  let bestMask = 0;
  let bestPenalty = Number.POSITIVE_INFINITY;
  const candidate = new Uint8Array(size * size);
  const bestModules = new Uint8Array(size * size);

  for (let m = 0; m < 8; m++) {
    applyMask(m, candidate);
    const penalty = scorePenalty(candidate, size);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = m;
      bestModules.set(candidate);
    }
  }
  void bestMask;

  return { size, modules: bestModules };
}

function scorePenalty(m: Uint8Array, size: number): number {
  let penalty = 0;
  // N1: 5+ módulos iguales consecutivos por fila y columna
  for (let r = 0; r < size; r++) {
    let runColor = m[r * size];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      const v = m[r * size + c];
      if (v === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = v;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c++) {
    let runColor = m[c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      const v = m[r * size + c];
      if (v === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = v;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  // N2: bloques 2x2
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = m[r * size + c];
      if (v === m[r * size + c + 1] && v === m[(r + 1) * size + c] && v === m[(r + 1) * size + c + 1]) {
        penalty += 3;
      }
    }
  }
  // N3: patrón 1011101 con 4 blancos antes o después
  const matchesFinder = (get: (i: number) => number, len: number) => {
    let count = 0;
    for (let i = 0; i <= len - 11; i++) {
      if (
        get(i) === 0 && get(i + 1) === 0 && get(i + 2) === 0 && get(i + 3) === 0 &&
        get(i + 4) === 1 && get(i + 5) === 0 && get(i + 6) === 1 && get(i + 7) === 1 &&
        get(i + 8) === 1 && get(i + 9) === 0 && get(i + 10) === 1
      ) count++;
      if (
        get(i) === 1 && get(i + 1) === 0 && get(i + 2) === 1 && get(i + 3) === 1 &&
        get(i + 4) === 1 && get(i + 5) === 0 && get(i + 6) === 1 &&
        get(i + 7) === 0 && get(i + 8) === 0 && get(i + 9) === 0 && get(i + 10) === 0
      ) count++;
    }
    return count * 40;
  };
  for (let r = 0; r < size; r++) penalty += matchesFinder((c) => m[r * size + c], size);
  for (let c = 0; c < size; c++) penalty += matchesFinder((r) => m[r * size + c], size);
  // N4: balance claro/oscuro
  let darkCount = 0;
  for (let i = 0; i < m.length; i++) darkCount += m[i];
  const pctDiff = Math.abs((darkCount * 100) / m.length - 50);
  penalty += Math.floor(pctDiff / 5) * 10;
  return penalty;
}

export interface QrSvgData {
  viewBox: string;
  pathD: string;
  size: number;
  quietZone: number;
  svgString: string;
}

export function generateQrSvgData(text: string, opts?: { quietZone?: number; pxSize?: number }): QrSvgData {
  const quietZone = Math.max(2, opts?.quietZone ?? 4);
  const pxSize = Math.max(64, opts?.pxSize ?? 128);
  const bytes = new TextEncoder().encode(text);
  const { version, codewords } = encodeDataBits(bytes);
  const { size, modules } = buildMatrix(version, codewords);

  const parts: string[] = [];
  for (let r = 0; r < size; r++) {
    let c = 0;
    while (c < size) {
      if (modules[r * size + c] === 1) {
        const start = c;
        while (c < size && modules[r * size + c] === 1) c++;
        parts.push(`M${start + quietZone},${r + quietZone}h${c - start}v1h-${c - start}z`);
      } else {
        c++;
      }
    }
  }

  const total = size + quietZone * 2;
  const viewBox = `0 0 ${total} ${total}`;
  const pathD = parts.join('');
  const svgString = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${pxSize}" height="${pxSize}" shape-rendering="crispEdges" role="img" aria-label="Código QR de verificación fiscal"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${pathD}" fill="#000000"/></svg>`;

  return { viewBox, pathD, size: total, quietZone, svgString };
}

export function generateQrSvg(text: string, pxSize = 128): string {
  return generateQrSvgData(text, { pxSize }).svgString;
}
