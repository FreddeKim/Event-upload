// 실행: node pwa/make-icons.js → icon-192.png, icon-512.png (외부 라이브러리 없이 PNG 직접 생성)
// 로즈 둥근 사각형 + 흰 업로드 화살표
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function icon(S) {
  const px = (x, y) => {
    const u = x / S, v = y / S;                      // 0..1
    // 둥근 사각형 (모서리 반경 0.22)
    const r = 0.22, dx = Math.max(r - u, 0, u - (1 - r)), dy = Math.max(r - v, 0, v - (1 - r));
    if (dx * dx + dy * dy > r * r) return [0, 0, 0, 0];
    const white = [255, 255, 255, 255], blue = [180, 71, 106, 255];
    // 화살표 머리 (삼각형) · 기둥 · 받침
    if (v >= 0.2 && v <= 0.45 && Math.abs(u - 0.5) <= (v - 0.2) * 0.9) return white;
    if (v > 0.44 && v <= 0.66 && Math.abs(u - 0.5) <= 0.075) return white;
    if (v >= 0.72 && v <= 0.8 && u >= 0.26 && u <= 0.74) return white;
    return blue;
  };
  const raw = Buffer.alloc((S * 4 + 1) * S);
  for (let y = 0; y < S; y++) {
    raw[y * (S * 4 + 1)] = 0;
    for (let x = 0; x < S; x++) {
      // 2×2 슈퍼샘플링으로 가장자리 부드럽게
      const acc = [0, 0, 0, 0];
      for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const p = px(x + ox, y + oy); for (let i = 0; i < 4; i++) acc[i] += p[i];
      }
      acc.forEach((v, i) => { raw[y * (S * 4 + 1) + 1 + x * 4 + i] = Math.round(v / 4); });
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

for (const S of [192, 512]) fs.writeFileSync(path.join(__dirname, `icon-${S}.png`), icon(S));
console.log('icon-192.png, icon-512.png 생성');
