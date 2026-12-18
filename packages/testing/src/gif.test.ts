import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { encodeGif, readPng } from './gif.ts';

// A PNG of RGBA rows, each row stored with the filter given for it, as an encoder would write it.
function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, Buffer.from(type), data, Buffer.alloc(4)]);
}

// The red, green and blue of RGBA pixels, as a GIF's color table gives them.
const rgb = (rgba: Buffer) => [...rgba].filter((_, i) => i % 4 !== 3);

function png(width: number, rows: number[][], filters: number[]): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(rows.length, 4);
  header[8] = 8;
  header[9] = 6;
  const bpp = 4;
  const raw: number[] = [];
  rows.forEach((row, y) => {
    const above = rows[y - 1] ?? row.map(() => 0);
    const filter = filters[y]!;
    raw.push(filter);
    row.forEach((value, i) => {
      const a = i >= bpp ? row[i - bpp]! : 0;
      const b = above[i]!;
      const c = i >= bpp ? above[i - bpp]! : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      const predicted = [0, a, b, (a + b) >> 1, paeth][filter]!;
      raw.push((value - predicted) & 0xff);
    });
  });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.from(raw))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Reads a GIF back: each frame's delay and its pixels as color-table rgb, by the GIF spec, not by
// the encoder's own steps.
function readGif(gif: Buffer): { width: number; height: number; frames: { delay: number; rgb: number[] }[] } {
  expect(gif.subarray(0, 6).toString()).toBe('GIF89a');
  const width = gif.readUInt16LE(6);
  const height = gif.readUInt16LE(8);
  let at = 13 + (gif[10]! & 0x80 ? 3 * 2 ** ((gif[10]! & 7) + 1) : 0);
  const frames: { delay: number; rgb: number[] }[] = [];
  let delay = 0;
  const blocks = () => {
    const parts: Buffer[] = [];
    while (gif[at]! > 0) {
      parts.push(gif.subarray(at + 1, at + 1 + gif[at]!));
      at += gif[at]! + 1;
    }
    at++;
    return Buffer.concat(parts);
  };
  for (;;) {
    const kind = gif[at++];
    if (kind === 0x3b) return { width, height, frames };
    if (kind === 0x21) {
      const label = gif[at++];
      const data = blocks();
      if (label === 0xf9) delay = data.readUInt16LE(1) * 10;
      continue;
    }
    expect(kind).toBe(0x2c);
    const packed = gif[at + 8]!;
    at += 9;
    const size = 2 ** ((packed & 7) + 1);
    const table = gif.subarray(at, at + 3 * size);
    at += 3 * size;
    const minimum = gif[at++]!;
    const data = blocks();
    const clear = 1 << minimum;
    let codeSize = minimum + 1;
    let dict: number[][] = [];
    const reset = () => {
      dict = Array.from({ length: clear + 2 }, (_, i) => [i]);
      codeSize = minimum + 1;
    };
    reset();
    const indices: number[] = [];
    let previous: number[] | null = null;
    let bit = 0;
    while (bit + codeSize <= data.length * 8) {
      let code = 0;
      for (let i = 0; i < codeSize; i++, bit++) code |= ((data[bit >> 3]! >> (bit & 7)) & 1) << i;
      if (code === clear) {
        reset();
        previous = null;
        continue;
      }
      if (code === clear + 1) break;
      const entry: number[] = code < dict.length ? dict[code]! : [...previous!, previous![0]!];
      indices.push(...entry);
      if (previous) dict.push([...previous, entry[0]!]);
      previous = entry;
      if (dict.length === 1 << codeSize && codeSize < 12) codeSize++;
    }
    frames.push({ delay, rgb: indices.flatMap((i) => [table[3 * i]!, table[3 * i + 1]!, table[3 * i + 2]!]) });
  }
}

describe('readPng', () => {
  it('reads the RGBA pixels of rows stored with each of the five filters', () => {
    const rows = Array.from({ length: 5 }, (_, y) => Array.from({ length: 3 * 4 }, (__, i) => (y * 53 + i * 31) % 256));
    const picture = readPng(png(3, rows, [0, 1, 2, 3, 4]));
    expect([picture.width, picture.height]).toEqual([3, 5]);
    expect([...picture.rgba]).toEqual(rows.flat());
  });
});

describe('encodeGif', () => {
  it('keeps each frame’s pixels and how long it shows', () => {
    // Enough pixels and colors that the codes grow past their first size.
    const width = 40;
    const height = 30;
    const frame = (seed: number) => {
      const rgba = Buffer.alloc(width * height * 4);
      for (let i = 0; i < width * height; i++) rgba.set([((i * seed) % 7) * 30, ((i >> 3) % 5) * 50, seed * 40, 255], i * 4);
      return rgba;
    };
    const first = frame(1);
    const second = frame(3);
    const gif = readGif(
      encodeGif([
        { rgba: first, width, height, delay: 200 },
        { rgba: second, width, height, delay: 1000 },
      ]),
    );
    expect([gif.width, gif.height]).toEqual([width, height]);
    expect(gif.frames.map((f) => f.delay)).toEqual([200, 1000]);
    expect(gif.frames[0]!.rgb).toEqual(rgb(first));
    expect(gif.frames[1]!.rgb).toEqual(rgb(second));
  });

  it('keeps a noisy frame whole after its code table fills and starts again', () => {
    const width = 200;
    const height = 150;
    const rgba = Buffer.alloc(width * height * 4);
    let seed = 7;
    for (let i = 0; i < width * height; i++) {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      rgba.set([seed % 200, 0, 0, 255], i * 4);
    }
    const gif = readGif(encodeGif([{ rgba, width, height, delay: 100 }]));
    expect(gif.frames[0]!.rgb).toEqual(rgb(rgba));
  });

  it('draws a frame of many colors close to the original', () => {
    const width = 64;
    const height = 64;
    const rgba = Buffer.alloc(width * height * 4);
    for (let i = 0; i < width * height; i++) rgba.set([(i % 64) * 4, Math.floor(i / 64) * 4, 128, 255], i * 4);
    const gif = readGif(encodeGif([{ rgba, width, height, delay: 100 }]));
    const off = gif.frames[0]!.rgb.map((value, i) => Math.abs(value - rgba[Math.floor(i / 3) * 4 + (i % 3)]!));
    expect(Math.max(...off)).toBeLessThanOrEqual(64);
  });
});
