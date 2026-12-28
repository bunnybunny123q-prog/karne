import * as THREE from 'three';

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

/**
 * Generates procedural pitch grass texture with mowing stripes,
 * subtle noise grain, and crisp white FIFA penalty-area markings.
 * Pitch plane mapped: width = 68 m (X: -34..+34), depth = 46 m (Z: -12..+34).
 */
export function createPitchTexture(): {
  texture: THREE.CanvasTexture;
  width: number;
  depth: number;
  centerZ: number;
} {
  const pitchWidth = 68;
  const pitchDepth = 46;
  const zMin = -12; // behind goal
  const zMax = 34; // behind penalty spot
  const centerZ = (zMin + zMax) * 0.5; // +11

  const cw = 1024;
  const ch = 1024;
  const [canvas, ctx] = createCanvas(cw, ch);

  const toU = (x: number) => ((x + pitchWidth / 2) / pitchWidth) * cw;
  const toV = (z: number) => ((z - zMin) / pitchDepth) * ch;

  // Base dark lush grass
  ctx.fillStyle = '#1b6d33';
  ctx.fillRect(0, 0, cw, ch);

  // Horizontal mowing stripes along Z (classic broadcast look)
  const stripeMeters = 4.5;
  for (let z = zMin; z < zMax; z += stripeMeters) {
    const idx = Math.floor((z - zMin) / stripeMeters);
    ctx.fillStyle = idx % 2 === 0 ? '#1f7b3b' : '#18632f';
    const v0 = toV(z);
    const v1 = toV(Math.min(zMax, z + stripeMeters));
    ctx.fillRect(0, v0, cw, v1 - v0 + 1);
  }

  // Subtle turf grain speckle
  let seed = 4219;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 14000; i++) {
    const x = rand() * cw;
    const y = rand() * ch;
    const bright = rand() > 0.5;
    ctx.fillStyle = bright ? 'rgba(130, 220, 120, 0.045)' : 'rgba(5, 30, 12, 0.06)';
    ctx.fillRect(x, y, 2, 2);
  }

  // Subtle penalty box wear near goal mouth and penalty spot
  const wear = ctx.createRadialGradient(toU(0), toV(1.2), 6, toU(0), toV(1.2), 95);
  wear.addColorStop(0, 'rgba(128, 108, 66, 0.2)');
  wear.addColorStop(1, 'rgba(128, 108, 66, 0)');
  ctx.fillStyle = wear;
  ctx.fillRect(toU(-8), toV(-1), toU(8) - toU(-8), toV(7) - toV(-1));

  // Field markings in crisp painted white
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.94)';
  ctx.fillStyle = 'rgba(248, 250, 252, 0.95)';
  const lineWidthPx = Math.max(2.6, (0.12 / pitchWidth) * cw);
  ctx.lineWidth = lineWidthPx;

  const drawWorldRect = (x0: number, z0: number, x1: number, z1: number) => {
    ctx.strokeRect(toU(x0), toV(z0), toU(x1) - toU(x0), toV(z1) - toV(z0));
  };

  // Touchlines / goal line (endline)
  drawWorldRect(-32, 0, 32, 33.8);

  // Penalty area: 40.32m wide × 16.5m deep
  drawWorldRect(-20.16, 0, 20.16, 16.5);

  // Six-yard box: 18.32m wide × 5.5m deep
  drawWorldRect(-9.16, 0, 9.16, 5.5);

  // Penalty arc (radius 9.15m from spot (0, 11), only portion outside z = 16.5)
  const spotU = toU(0);
  const spotV = toV(11);
  const rx = (9.15 / pitchWidth) * cw;
  const ry = (9.15 / pitchDepth) * ch;
  const halfAngle = Math.acos((16.5 - 11.0) / 9.15);
  ctx.beginPath();
  ctx.ellipse(spotU, spotV, rx, ry, 0, Math.PI / 2 - halfAngle, Math.PI / 2 + halfAngle);
  ctx.stroke();

  // Penalty spot
  ctx.beginPath();
  ctx.ellipse(spotU, spotV, (0.16 / pitchWidth) * cw, (0.16 / pitchDepth) * ch, 0, 0, Math.PI * 2);
  ctx.fill();

  // Corner arcs
  const crx = (1.1 / pitchWidth) * cw;
  const cry = (1.1 / pitchDepth) * ch;
  ctx.beginPath();
  ctx.ellipse(toU(-32), toV(0), crx, cry, 0, 0, Math.PI / 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(toU(32), toV(0), crx, cry, 0, Math.PI / 2, Math.PI);
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;

  return { texture, width: pitchWidth, depth: pitchDepth, centerZ };
}

/**
 * Generates procedural classic pentagon-hexagon soccer ball texture.
 */
export function createBallTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const [canvas, ctx] = createCanvas(w, h);

  // Crisp bright leather base
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, w, h);

  // Subtle leather sheen variation
  let seed = 9182;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 1800; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(203,213,225,0.18)' : 'rgba(255,255,255,0.2)';
    ctx.fillRect(rand() * w, rand() * h, 3, 3);
  }

  // Draw crisp pentagon/panel pattern around equator & poles
  const drawPent = (cx: number, cy: number, r: number, color: string, rot = 0) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5 - Math.PI / 2;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
  };

  // Pole bands
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, w, 24);
  ctx.fillRect(0, h - 24, w, 24);

  // Seam lattice
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.45)';
  ctx.lineWidth = 2.5;
  for (let i = 0; i <= 8; i++) {
    const x = (i / 8) * w;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + (i % 2 === 0 ? 18 : -18), h);
    ctx.stroke();
  }

  // Dark panels for high spin visibility
  const count = 6;
  for (let i = 0; i < count; i++) {
    const x = ((i + 0.5) / count) * w;
    drawPent(x, h * 0.34, 24, '#0f172a', i * 0.3);
    drawPent(((i / count) * w + w * 0.08) % w, h * 0.68, 24, '#111827', -i * 0.25);
  }
  // Accent stripe for instant visual spin feedback
  ctx.strokeStyle = '#0ea5e9';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.5);
  ctx.lineTo(w, h * 0.5);
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/**
 * Generates crisp semi-transparent diamond/square net CanvasTexture.
 */
export function createNetTexture(): THREE.CanvasTexture {
  const size = 128;
  const [canvas, ctx] = createCanvas(size, size);
  ctx.clearRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(241, 245, 249, 0.88)';
  ctx.lineWidth = 6;

  // Grid cords
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(size, 0);
  ctx.moveTo(0, size * 0.5);
  ctx.lineTo(size, size * 0.5);
  ctx.moveTo(0, 0);
  ctx.lineTo(0, size);
  ctx.moveTo(size * 0.5, 0);
  ctx.lineTo(size * 0.5, size);
  ctx.stroke();

  // Knot highlights
  ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
  for (const x of [0, size * 0.5]) {
    for (const y of [0, size * 0.5]) {
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/**
 * Generates fictional Polish perimeter LED advertising board texture.
 */
export function createAdBoardTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 96;
  const [canvas, ctx] = createCanvas(w, h);

  const ads = [
    { bg: '#0c4a6e', accent: '#38bdf8', text: 'BŁYSK ENERGIA' },
    { bg: '#14532d', accent: '#4ade80', text: 'ZIELONA MURWA' },
    { bg: '#4c1d95', accent: '#c084fc', text: 'RZUTY KARNE 3D' },
    { bg: '#7f1d1d', accent: '#fbbf24', text: 'WODA GÓRSKA' },
  ];

  const segW = w / ads.length;
  ads.forEach((ad, i) => {
    const x0 = i * segW;
    ctx.fillStyle = ad.bg;
    ctx.fillRect(x0, 0, segW, h);
    ctx.fillStyle = ad.accent;
    ctx.fillRect(x0, 0, segW, 8);
    ctx.fillRect(x0, h - 8, segW, 8);

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ad.text, x0 + segW * 0.5, h * 0.52);

    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(x0 + segW - 3, 0, 3, h);
  });

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.repeat.set(3, 1);
  return texture;
}

/**
 * Generates radial floodlight halo glow sprite.
 */
export function createGlowTexture(): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = createCanvas(size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255, 255, 245, 0.95)');
  g.addColorStop(0.22, 'rgba(215, 240, 255, 0.55)');
  g.addColorStop(0.55, 'rgba(130, 195, 255, 0.16)');
  g.addColorStop(1, 'rgba(130, 195, 255, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates night sky gradient + soft starfield texture.
 */
export function createNightSkyTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const [canvas, ctx] = createCanvas(w, h);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#040916');
  g.addColorStop(0.45, '#091930');
  g.addColorStop(0.75, '#122b44');
  g.addColorStop(1, '#183735');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // Subtle stars in upper dome
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 180; i++) {
    const x = rand() * w;
    const y = rand() * (h * 0.52);
    const r = rand() * 1.4 + 0.4;
    const a = rand() * 0.65 + 0.2;
    ctx.fillStyle = `rgba(226, 232, 240, ${a.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
