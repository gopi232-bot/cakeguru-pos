// Simple drawn cake pictures for the demo's design album, made as PNGs at build time so no photos ship with the code.
import { deflateSync, crc32 } from 'node:zlib';

const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));

// tiers: 1–3; topper: candles | heart | star | flowers | photo | rings | none
export function cakePng({ size = 360, bg = '#fdf3e7', sponge = '#f7d9b0', icing = '#ffffff', accent = '#e85d75', tiers = 1, topper = 'candles', dots = true }) {
  const w = size, h = size, px = new Uint8Array(w * h * 3);
  const put = (x, y, c) => { if (x < 0 || y < 0 || x >= w || y >= h) return; const i = (y * w + x) * 3; px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; };
  const rect = (x0, y0, x1, y1, c) => { for (let y = Math.max(0, y0 | 0); y < Math.min(h, y1); y++) for (let x = Math.max(0, x0 | 0); x < Math.min(w, x1); x++) put(x, y, c); };
  const ellipse = (cx, cy, rx, ry, c) => { for (let y = Math.floor(cy - ry); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) put(x, y, c); };
  const shade = (c, f) => c.map(v => Math.max(0, Math.min(255, Math.round(v * f))));
  const [B, S, I, A] = [bg, sponge, icing, accent].map(hex);
  rect(0, 0, w, h, B);
  ellipse(w / 2, h * 0.86, w * 0.42, h * 0.07, shade(B, 0.82));   // plate shadow
  ellipse(w / 2, h * 0.84, w * 0.40, h * 0.06, [250, 250, 250]);   // plate
  const tierH = h * (tiers === 1 ? 0.30 : tiers === 2 ? 0.22 : 0.17);
  let base = h * 0.83, top = base;
  for (let t = 0; t < tiers; t++) {
    const rx = w * (0.34 - t * 0.085), ry = rx * 0.22, cx = w / 2;
    top = base - tierH;
    ellipse(cx, base, rx, ry, shade(S, 0.8));                       // bottom edge
    rect(cx - rx, top, cx + rx + 1, base, S);                       // side
    rect(cx - rx, top + tierH * 0.45, cx + rx + 1, top + tierH * 0.52, shade(S, 0.88)); // filling line
    ellipse(cx, top, rx, ry, I);                                    // icing top
    for (let x = cx - rx + rx / 8; x < cx + rx - rx / 9; x += rx / 4) ellipse(x, top + ry * 0.6, rx / 9, ry * 0.9, I); // drips
    if (dots) for (let x = cx - rx + rx / 6; x < cx + rx; x += rx / 3) ellipse(x, base - tierH * 0.2, rx / 18 + 2, rx / 18 + 2, A);
    base = top + ry * 0.3;
  }
  const cx = w / 2, cy = top;
  if (topper === 'candles') for (const dx of [-28, 0, 28]) { rect(cx + dx - 4, cy - 52, cx + dx + 4, cy - 4, A); ellipse(cx + dx, cy - 60, 5, 9, [255, 196, 61]); }
  if (topper === 'heart') { ellipse(cx - 16, cy - 40, 20, 18, A); ellipse(cx + 16, cy - 40, 20, 18, A); for (let y = 0; y < 34; y++) rect(cx - 34 + y, cy - 36 + y, cx + 35 - y, cy - 35 + y, A); }
  if (topper === 'star') for (let r = 0; r < 5; r++) { const a = -Math.PI / 2 + r * 2 * Math.PI / 5; ellipse(cx + Math.cos(a) * 18, cy - 42 + Math.sin(a) * 18, 12, 12, A); ellipse(cx, cy - 42, 16, 16, A); }
  if (topper === 'flowers') for (const [dx, dy] of [[-30, -10], [0, -22], [30, -10]]) { for (let r = 0; r < 6; r++) { const a = r * Math.PI / 3; ellipse(cx + dx + Math.cos(a) * 10, cy + dy + Math.sin(a) * 6, 8, 6, A); } ellipse(cx + dx, cy + dy, 5, 4, [255, 214, 90]); }
  if (topper === 'photo') { rect(cx - 50, cy - 8, cx + 50, cy + 14, [255, 255, 255]); rect(cx - 46, cy - 5, cx + 46, cy + 11, shade(A, 1.1)); ellipse(cx - 20, cy + 2, 8, 5, [255, 230, 200]); }
  if (topper === 'rings') { ellipse(cx - 12, cy - 34, 18, 18, [214, 172, 72]); ellipse(cx - 12, cy - 34, 12, 12, I); ellipse(cx + 12, cy - 34, 18, 18, [214, 172, 72]); ellipse(cx + 12, cy - 34, 12, 12, I); }
  // PNG: RGB, 8-bit, one filter byte per row.
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(px.buffer, y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1);
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
