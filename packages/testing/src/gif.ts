import { inflateSync } from 'node:zlib';

// Turns window pictures into an animated GIF for a PR's evidence: a GIF shows inline from a gist by
// its raw address, where a video needs a person to upload it.

interface Picture {
  width: number;
  height: number;
  /** Four bytes a pixel, red, green, blue, alpha. */
  rgba: Buffer;
}

/** Reads an 8-bit RGB or RGBA PNG, as window.screenshot answers. */
export function readPng(png: Buffer): Picture {
  let at = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const data: Buffer[] = [];
  while (at < png.length) {
    const length = png.readUInt32BE(at);
    const type = png.toString('latin1', at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      channels = body[9] === 6 ? 4 : body[9] === 2 ? 3 : 0;
      if (body[8] !== 8 || !channels || body[12] !== 0) throw new Error('Only 8-bit, uninterlaced RGB and RGBA PNGs are read.');
    } else if (type === 'IDAT') data.push(body);
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = y * stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? rows[row + i - channels]! : 0;
      const b = y > 0 ? rows[row - stride + i]! : 0;
      const c = i >= channels && y > 0 ? rows[row - stride + i - channels]! : 0;
      let predicted = 0;
      if (filter === 1) predicted = a;
      else if (filter === 2) predicted = b;
      else if (filter === 3) predicted = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        predicted = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      rows[row + i] = (line[i]! + predicted) & 0xff;
    }
  }
  if (channels === 4) return { width, height, rgba: rows };
  const rgba = Buffer.alloc(width * height * 4, 255);
  for (let i = 0; i < width * height; i++) rows.copy(rgba, i * 4, i * 3, i * 3 + 3);
  return { width, height, rgba };
}

// A colour's bucket, to five bits a channel.
const bucket = (colour: number) => ((colour >> 19) << 10) | (((colour >> 11) & 31) << 5) | ((colour >> 3) & 31);
const word = (n: number) => [n & 255, n >> 8];

/**
 * The 256 colours a frame is drawn in, and each pixel's index into them. A frame of 256 colours
 * or fewer keeps them exactly. Otherwise the 208 most used, to five bits a channel, keep a
 * window's flat colours close, and 48 spread evenly keep a gradient or a photo from going far wrong.
 */
function palette(rgba: Buffer): { table: Buffer; indices: Uint8Array } {
  const pixels = rgba.length / 4;
  const rgb = (i: number) => (rgba[i * 4]! << 16) | (rgba[i * 4 + 1]! << 8) | rgba[i * 4 + 2]!;
  const exact = new Map<number, number>();
  for (let i = 0; i < pixels && exact.size <= 256; i++) if (!exact.has(rgb(i))) exact.set(rgb(i), exact.size);
  const table = Buffer.alloc(256 * 3);
  const indices = new Uint8Array(pixels);
  if (exact.size <= 256) {
    for (const [colour, index] of exact) table.writeUIntBE(colour, index * 3, 3);
    for (let i = 0; i < pixels; i++) indices[i] = exact.get(rgb(i))!;
    return { table, indices };
  }
  const counts = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i < pixels; i++) {
    const colour = rgb(i);
    const key = bucket(colour);
    const sum = counts.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    sum.n++;
    sum.r += colour >> 16;
    sum.g += (colour >> 8) & 255;
    sum.b += colour & 255;
    counts.set(key, sum);
  }
  const chosen: number[][] = [...counts.values()]
    .toSorted((x, y) => y.n - x.n)
    .slice(0, 208)
    .map((sum) => [Math.round(sum.r / sum.n), Math.round(sum.g / sum.n), Math.round(sum.b / sum.n)]);
  for (const r of [0, 85, 170, 255]) for (const g of [0, 85, 170, 255]) for (const b of [0, 127, 255]) chosen.push([r, g, b]);
  chosen.forEach((colour, index) => table.set(colour, index * 3));
  const nearest = new Map<number, number>();
  for (let i = 0; i < pixels; i++) {
    const colour = rgb(i);
    const key = bucket(colour);
    let index = nearest.get(key);
    if (index === undefined) {
      let best = Infinity;
      for (let j = 0; j < chosen.length; j++) {
        const d = (table[j * 3]! - (colour >> 16)) ** 2 + (table[j * 3 + 1]! - ((colour >> 8) & 255)) ** 2 + (table[j * 3 + 2]! - (colour & 255)) ** 2;
        if (d < best) [best, index] = [d, j];
      }
      nearest.set(key, index!);
    }
    indices[i] = index!;
  }
  return { table, indices };
}

/** The GIF's LZW codes for a frame's indices, eight bits to an index, in sub-blocks. */
function compress(indices: Uint8Array): Buffer {
  const clear = 256;
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  let size = 9;
  const emit = (code: number) => {
    buffer |= code << bits;
    bits += size;
    while (bits >= 8) {
      bytes.push(buffer & 255);
      buffer >>>= 8;
      bits -= 8;
    }
  };
  let codes = new Map<number, number>();
  let next = clear + 2;
  emit(clear);
  let prefix = indices[0]!;
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i]!;
    const known = codes.get(prefix * 256 + k);
    if (known !== undefined) {
      prefix = known;
      continue;
    }
    emit(prefix);
    codes.set(prefix * 256 + k, next++);
    // The reader adds each code one step behind, so it widens one code later than this does.
    if (next === (1 << size) + 1) size++;
    if (next === 4096) {
      emit(clear);
      codes = new Map();
      next = clear + 2;
      size = 9;
    }
    prefix = k;
  }
  emit(prefix);
  emit(clear + 1);
  if (bits > 0) bytes.push(buffer & 255);
  const blocks: number[] = [8];
  for (let i = 0; i < bytes.length; i += 255) {
    const block = bytes.slice(i, i + 255);
    blocks.push(block.length, ...block);
  }
  blocks.push(0);
  return Buffer.from(blocks);
}

/** An animated GIF that loops, each frame shown for its `delay` in milliseconds. Frames share the first one's size. */
export function encodeGif(frames: (Picture & { delay: number })[]): Buffer {
  const { width, height } = frames[0]!;
  const parts: Buffer[] = [
    Buffer.from('GIF89a'),
    Buffer.from([...word(width), ...word(height), 0, 0, 0]),
    // Loops forever.
    Buffer.from([0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0]),
  ];
  for (const frame of frames) {
    if (frame.width !== width || frame.height !== height) throw new Error('Every frame of a GIF here is the same size.');
    const { table, indices } = palette(frame.rgba);
    parts.push(
      Buffer.from([0x21, 0xf9, 4, 0, ...word(Math.round(frame.delay / 10)), 0, 0]),
      Buffer.from([0x2c, 0, 0, 0, 0, ...word(width), ...word(height), 0x87]),
      table,
      compress(indices),
    );
  }
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}
