// Draws the Mac app's icon, AppIcon.png (1024 px, transparent around), from the iOS app's (apps/ios/assets/icon.svg):
// the same Void square and indigo mark, on macOS's icon grid (an 824 px rounded square, 100 px of margin). No dependency:
// shapes sampled 4×4 per pixel, written as a PNG by hand.   node apps/mac/assets/render-icon.mjs apps/mac/assets/AppIcon.png
import fs from 'node:fs';
import zlib from 'node:zlib';

const SIZE = 1024, MARGIN = 100, BODY = 824, BODY_RADIUS = 185, SAMPLES = 4;
const scale = BODY / 512;
const unit = (value) => MARGIN + value * scale;
const tile = { left: unit(103), top: unit(103), right: unit(410), bottom: unit(410), radius: 94.5 * scale };
const ring = { x: unit(410), y: unit(410), inner: (160.6 - 26) * scale, outer: (160.6 + 26) * scale };
const VOID = [0x0b, 0x0c, 0x0e], FROM = [0xd3, 0xda, 0xfa], TO = [0xa4, 0xb2, 0xf8];

const inRounded = (x, y, left, top, right, bottom, radius) => {
  const cx = Math.min(Math.max(x, left + radius), right - radius);
  const cy = Math.min(Math.max(y, top + radius), bottom - radius);
  return x >= left && x <= right && y >= top && y <= bottom && (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
};

// The colour at a point, or null outside the icon.
function sample(x, y) {
  if (!inRounded(x, y, MARGIN, MARGIN, MARGIN + BODY, MARGIN + BODY, BODY_RADIUS)) return null;
  if (!inRounded(x, y, tile.left, tile.top, tile.right, tile.bottom, tile.radius)) return VOID;
  const distance = Math.hypot(x - ring.x, y - ring.y);
  if (distance >= ring.inner && distance <= ring.outer) return VOID;
  const t = Math.min(Math.max(((x - tile.left) + (y - tile.top)) / ((tile.right - tile.left) * 2), 0), 1);
  return FROM.map((from, index) => from + (TO[index] - from) * t);
}

const rows = Buffer.alloc((SIZE * 4 + 1) * SIZE);
for (let y = 0; y < SIZE; y++) {
  rows[y * (SIZE * 4 + 1)] = 0;
  for (let x = 0; x < SIZE; x++) {
    const sum = [0, 0, 0]; let hits = 0;
    for (let sy = 0; sy < SAMPLES; sy++) for (let sx = 0; sx < SAMPLES; sx++) {
      const colour = sample(x + (sx + 0.5) / SAMPLES, y + (sy + 0.5) / SAMPLES);
      if (colour) { hits++; colour.forEach((value, index) => { sum[index] += value; }); }
    }
    const at = y * (SIZE * 4 + 1) + 1 + x * 4;
    if (hits) for (let index = 0; index < 3; index++) rows[at + index] = Math.round(sum[index] / hits);
    rows[at + 3] = Math.round((255 * hits) / SAMPLES ** 2);
  }
}

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buffer) => { let c = 0xffffffff; for (const byte of buffer) c = CRC[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'ascii');
  const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
};
const header = Buffer.alloc(13);
header.writeUInt32BE(SIZE, 0); header.writeUInt32BE(SIZE, 4); header[8] = 8; header[9] = 6;
fs.writeFileSync(process.argv[2] ?? 'AppIcon.png', Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
]));
