// @story 17.5
// @implements AC-01 (Browser-Safe Zero-Node-Buffer Uncompressed RGBA -> PNG Base64 Encoder)

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const COLOR_TYPE_RGBA = 6;
const BIT_DEPTH_8 = 8;
const IHDR_DATA_LEN = 13;
const CHUNK_HEADER_BYTES = 12;
const ZLIB_HEADER_LEN = 2;
const ZLIB_TRAILER_LEN = 4;
const DEFLATE_BLOCK_HEADER_LEN = 5;
const MAX_DEFLATE_BLOCK = 65535;
const ADLER_MOD = 65521;
const RGBA_CHANNELS = 4;
const BYTE_MASK = 0xff;
const CRC_POLY = 0xedb88320;
const CRC_BITS_PER_BYTE = 8;
const B64_SLICE_SIZE = 0x8000;

function writeUint32Be(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = (val >>> 24) & BYTE_MASK;
  buf[offset + 1] = (val >>> 16) & BYTE_MASK;
  buf[offset + 2] = (val >>> 8) & BYTE_MASK;
  buf[offset + 3] = val & BYTE_MASK;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < CRC_BITS_PER_BYTE; k += 1) {
      c = (c & 1) !== 0 ? (c >>> 1) ^ CRC_POLY : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32Bytes(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ data[i]) & BYTE_MASK] ^ (crc >>> CRC_BITS_PER_BYTE);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32Bytes(data: Uint8Array): number {
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < data.length; i += 1) {
    s1 = (s1 + data[i]) % ADLER_MOD;
    s2 = (s2 + s1) % ADLER_MOD;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function makePngChunk(typeTag: string, payload: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(CHUNK_HEADER_BYTES + payload.length);
  writeUint32Be(chunk, 0, payload.length);
  for (let i = 0; i < RGBA_CHANNELS; i += 1) chunk[4 + i] = typeTag.charCodeAt(i);
  chunk.set(payload, 8);
  writeUint32Be(chunk, 8 + payload.length, crc32Bytes(chunk.subarray(4, 8 + payload.length)));
  return chunk;
}

function buildZlibStoredStream(rawScanlines: Uint8Array): Uint8Array {
  const blockCount = Math.max(1, Math.ceil(rawScanlines.length / MAX_DEFLATE_BLOCK));
  const out = new Uint8Array(ZLIB_HEADER_LEN + blockCount * DEFLATE_BLOCK_HEADER_LEN + rawScanlines.length + ZLIB_TRAILER_LEN);
  out[0] = 0x78;
  out[1] = 0x01;
  let srcOff = 0;
  let dstOff = ZLIB_HEADER_LEN;
  while (srcOff < rawScanlines.length || dstOff === ZLIB_HEADER_LEN) {
    const chunkLen = Math.min(MAX_DEFLATE_BLOCK, rawScanlines.length - srcOff);
    const isFinal = srcOff + chunkLen >= rawScanlines.length ? 1 : 0;
    out[dstOff] = isFinal;
    out[dstOff + 1] = chunkLen & BYTE_MASK;
    out[dstOff + 2] = (chunkLen >>> 8) & BYTE_MASK;
    const nlen = (~chunkLen) & 0xffff;
    out[dstOff + 3] = nlen & BYTE_MASK;
    out[dstOff + 4] = (nlen >>> 8) & BYTE_MASK;
    dstOff += DEFLATE_BLOCK_HEADER_LEN;
    out.set(rawScanlines.subarray(srcOff, srcOff + chunkLen), dstOff);
    dstOff += chunkLen;
    srcOff += chunkLen;
  }
  writeUint32Be(out, dstOff, adler32Bytes(rawScanlines));
  return out;
}

function uint8ToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += B64_SLICE_SIZE) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + B64_SLICE_SIZE)));
  }
  return btoa(parts.join(""));
}

/** Encodes raw RGBA pixels into a valid PNG base64 string without Node Buffer APIs. */
export function encodeRgbaPixelsToPngBase64(pixels: Uint8ClampedArray, width: number, height: number): string {
  const ihdr = new Uint8Array(IHDR_DATA_LEN);
  writeUint32Be(ihdr, 0, width);
  writeUint32Be(ihdr, 4, height);
  ihdr[8] = BIT_DEPTH_8;
  ihdr[9] = COLOR_TYPE_RGBA;

  const rowStride = width * RGBA_CHANNELS;
  const raw = new Uint8Array((rowStride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * (rowStride + 1);
    raw[rowOff] = 0;
    raw.set(pixels.subarray(y * rowStride, (y + 1) * rowStride), rowOff + 1);
  }
  const chunks = [
    new Uint8Array(PNG_SIGNATURE),
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", buildZlibStoredStream(raw)),
    makePngChunk("IEND", new Uint8Array(0)),
  ];
  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const png = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    png.set(c, pos);
    pos += c.length;
  }
  return uint8ToBase64(png);
}
