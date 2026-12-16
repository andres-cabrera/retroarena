// Genera public/assets/arena-fire.png (la portada del video de fondo) con el mismo dibujo
// en pixel art que usa el juego (public/arena-art.js). Uso: npm run build:art
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const Terrain = require('../public/terrain.js');
const ArenaArt = require('../public/arena-art.js');

const SCALE = 4; // cada píxel del dibujo = 4x4 en el PNG, para que se vea pixelado y nítido

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, body) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0; // sin filtro
    for (let x = 0; x < width; x++) {
      const s = (y * width + x) * 4;
      const d = y * (width * 3 + 1) + 1 + x * 3;
      raw[d] = rgba[s];
      raw[d + 1] = rgba[s + 1];
      raw[d + 2] = rgba[s + 2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bits
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const art = ArenaArt.render(Terrain, 0);
const W = art.width * SCALE;
const H = art.height * SCALE;
const big = new Uint8ClampedArray(W * H * 4);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const s = (Math.floor(y / SCALE) * art.width + Math.floor(x / SCALE)) * 4;
    big.set(art.data.subarray(s, s + 4), (y * W + x) * 4);
  }
}
const out = path.join(__dirname, '../public/assets/arena-fire.png');
fs.writeFileSync(out, encodePng(W, H, big));
console.log(`${path.relative(process.cwd(), out)}: ${W}x${H}`);
