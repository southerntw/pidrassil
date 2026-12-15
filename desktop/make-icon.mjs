#!/usr/bin/env node
// Renders app-icon.png (1024x1024): the pixel Yggdrasil from the web UI, cropped to the canopy and trunk.
// Then run `npx tauri icon app-icon.png` to regenerate src-tauri/icons.
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(HERE, '../public/index.html'), 'utf8');
// reuse the web UI's renderer, with a canvas stand-in that records 1x1 fillRects
const src = html.slice(html.indexOf('const TW = 64'), html.indexOf('const TREE = buildTree();'));
globalThis.document = { createElement: () => { const px = new Map(); let fill; return { px, getContext: () => ({ set fillStyle(v) { fill = v; }, fillRect(x, y) { px.set(y * 1000 + x, fill); } }) }; } };
const TREE = new Function(src + '; return buildTree();')();
const get = (x, y) => TREE.px.get(y * 1000 + x);

const GOLD = new Set(['#e0a72e', '#ffd56b']), OUTLINE = '#1b1512';
// the tree without the loose gold ornaments around it (the castle's gold stays: it touches the sky window)
function px(x, y) {
  const c = get(x, y);
  if (!c || !GOLD.has(c)) return c;
  if (y < 7) return null;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const n = get(x + dx, y + dy); if (n && !GOLD.has(n) && n !== OUTLINE) return c; }
  return null;
}

function png(w, h, rgba) {
  const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = b => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4), c = Buffer.alloc(4), td = Buffer.concat([Buffer.from(t), d]); l.writeUInt32BE(d.length); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// crop: [x0, y0, size] of the 64x108 tree. The art bleeds off the bottom edge, so the trunk runs out of the tile.
function icon(N, [cx0, cy0, cs], pad = .07, radius = .22) {
  const out = Buffer.alloc(N * N * 4), art = N * (1 - 2 * pad), off = N * pad, r = N * radius;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = (y * N + x) * 4;
    let cov = 0; // rounded-square coverage, 4x4 supersampled
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const X = x + (sx + .5) / 4, Y = y + (sy + .5) / 4, dx = Math.max(r - X, X - (N - r), 0), dy = Math.max(r - Y, Y - (N - r), 0);
      if (dx * dx + dy * dy <= r * r) cov++;
    }
    if (!cov) continue;
    const t = Math.min(1, Math.hypot((x - N / 2) / N, (y - N * .38) / N) / .75), a = [0xff, 0xfa, 0xf0], b = [0xe4, 0xd9, 0xbf];
    let rgb = a.map((v, k) => Math.round(v + (b[k] - v) * t));
    const ax = (x + .5 - off) / art, ay = (y + .5 - 2 * off) / art;
    const c = ax >= 0 && ay >= 0 && ax < 1 && ay < 1 && px(cx0 + Math.floor(ax * cs), cy0 + Math.floor(ay * cs));
    if (c) rgb = [1, 3, 5].map(k => parseInt(c.slice(k, k + 2), 16));
    out.set([...rgb, Math.round(255 * cov / 16)], i);
  }
  return png(N, N, out);
}

fs.writeFileSync(path.join(HERE, 'app-icon.png'), icon(1024, [2, 5, 60]));
console.log('wrote app-icon.png');
