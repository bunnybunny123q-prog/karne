import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const outDir = path.resolve(process.cwd(), 'public');
fs.mkdirSync(outDir, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function mix(a, b, t) {
  return a + (b - a) * Math.max(0, Math.min(1, t));
}

function renderIcon(size, maskable = false) {
  const buf = Buffer.alloc(size * size * 4);
  const cx = size * 0.5;
  const cy = size * 0.5;
  const ballR = size * (maskable ? 0.17 : 0.21);
  const ballCx = size * 0.5;
  const ballCy = size * 0.62;

  // Goal frame
  const gLeft = size * 0.17;
  const gRight = size * 0.83;
  const gTop = size * 0.23;
  const gBottom = size * 0.58;
  const postW = Math.max(4, size * 0.036);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x - cx) / (size * 0.5);
      const ny = (y - cy) / (size * 0.5);

      // Night stadium gradient
      const bgMix = Math.max(0, Math.min(1, y / size));
      let r = mix(9, 12, bgMix);
      let g = mix(20, 48, bgMix);
      let b = mix(42, 34, bgMix);

      // Grass horizon
      if (y > size * 0.54) {
        const stripe = Math.floor((x / size) * 8) % 2 === 0 ? 1 : 0.88;
        const gt = Math.min(1, (y - size * 0.54) / (size * 0.46));
        r = mix(18, 13, gt) * stripe;
        g = mix(118, 86, gt) * stripe;
        b = mix(54, 42, gt) * stripe;
      }

      // Floodlight glow at top
      const flDist = Math.hypot(nx, ny + 0.85);
      const flGlow = Math.exp(-flDist * flDist * 3.0) * 0.55;
      r += flGlow * 140;
      g += flGlow * 210;
      b += flGlow * 255;

      // Net lines inside goal
      if (x >= gLeft && x <= gRight && y >= gTop && y <= gBottom) {
        const cell = size * 0.055;
        const gx = (x - gLeft) % cell;
        const gy = (y - gTop) % cell;
        if (gx < 1.5 || gy < 1.5) {
          r = mix(r, 220, 0.35);
          g = mix(g, 240, 0.35);
          b = mix(b, 255, 0.35);
        }
      }

      // Goal posts & crossbar
      const onLeftPost = x >= gLeft && x <= gLeft + postW && y >= gTop && y <= gBottom;
      const onRightPost = x >= gRight - postW && x <= gRight && y >= gTop && y <= gBottom;
      const onCrossbar = x >= gLeft && x <= gRight && y >= gTop && y <= gTop + postW;
      if (onLeftPost || onRightPost || onCrossbar) {
        r = 248;
        g = 250;
        b = 252;
      }

      // Soccer ball shadow
      const shDist = Math.hypot((x - ballCx) / (ballR * 1.1), (y - (ballCy + ballR * 0.92)) / (ballR * 0.25));
      if (shDist < 1) {
        const s = (1 - shDist) * 0.55;
        r *= 1 - s;
        g *= 1 - s;
        b *= 1 - s;
      }

      // Soccer ball
      const bx = (x - ballCx) / ballR;
      const by = (y - ballCy) / ballR;
      const bd = bx * bx + by * by;
      if (bd <= 1.0) {
        const bz = Math.sqrt(Math.max(0, 1.0 - bd));
        const light = Math.max(0.28, Math.min(1, -0.35 * bx - 0.55 * by + 0.76 * bz));
        // Classic pentagon pattern approximation
        const centerPent = Math.hypot(bx, by + 0.08) < 0.34;
        let isDark = centerPent;
        if (!isDark) {
          for (let i = 0; i < 5; i++) {
            const ang = (i * Math.PI * 2) / 5 - Math.PI / 2;
            const px = Math.cos(ang) * 0.86;
            const py = Math.sin(ang) * 0.86;
            if (Math.hypot(bx - px, by - py) < 0.32) {
              isDark = true;
              break;
            }
          }
        }
        const base = isDark ? 28 : 244;
        r = base * light + (isDark ? 10 : 0);
        g = base * light + (isDark ? 14 : 4);
        b = base * light + (isDark ? 22 : 10);
      } else if (bd < 1.16) {
        // Subtle green accent ring halo around ball
        const ring = 1 - (bd - 1.0) / 0.16;
        r = mix(r, 74, ring * 0.45);
        g = mix(g, 222, ring * 0.45);
        b = mix(b, 128, ring * 0.45);
      }

      // Rounded border for non-maskable icon
      let a = 255;
      if (!maskable) {
        const cr = size * 0.22;
        const rx = Math.max(Math.abs(x - cx) - (size * 0.5 - cr), 0);
        const ry = Math.max(Math.abs(y - cy) - (size * 0.5 - cr), 0);
        const cornerDist = Math.hypot(rx, ry);
        if (cornerDist > cr) {
          a = 0;
        } else if (cornerDist > cr - 1.5) {
          a = Math.round(((cr - cornerDist) / 1.5) * 255);
        }
      }

      const idx = (y * size + x) * 4;
      buf[idx] = Math.max(0, Math.min(255, Math.round(r)));
      buf[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      buf[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      buf[idx + 3] = a;
    }
  }
  return encodePNG(size, size, buf);
}

fs.writeFileSync(path.join(outDir, 'icon-192.png'), renderIcon(192, false));
fs.writeFileSync(path.join(outDir, 'icon-512.png'), renderIcon(512, false));
fs.writeFileSync(path.join(outDir, 'icon-maskable-512.png'), renderIcon(512, true));
console.log('Wygenerowano ikony PWA w katalogu public/.');
