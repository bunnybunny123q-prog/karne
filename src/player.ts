import * as THREE from 'three';

// ---------- Wygląd mojego zawodnika (zapisywany w przeglądarce) ----------
const KEY = 'karne.look';
export const DEFAULT_LOOK = { shoes: '#0f172a', gloves: '#f8fafc' };
export type Look = typeof DEFAULT_LOOK;

export function loadLook(): Look {
  try { return { ...DEFAULT_LOOK, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; }
  catch { return { ...DEFAULT_LOOK }; }
}

const COLORS = ['#f8fafc', '#0f172a', '#ef4444', '#f97316', '#facc15', '#22c55e', '#0ea5e9', '#d946ef'];

/** Dodaje do menu wybór koloru butów i rękawic. */
export function mountEditor(before: Element, onChange: (look: Look) => void): void {
  const look = loadLook();
  for (const [part, label] of [['shoes', 'Buty'], ['gloves', 'Rękawice']] as const) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:8px 0';
    row.innerHTML = `<span style="width:80px">${label}</span>`;
    const buttons = COLORS.map((color) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.ariaLabel = `${label}: ${color}`;
      b.style.cssText = `width:28px;height:28px;border-radius:50%;border:1px solid #94a3b8;background:${color};cursor:pointer`;
      b.onclick = () => {
        look[part] = color;
        try { localStorage.setItem(KEY, JSON.stringify(look)); } catch { /* tryb prywatny */ }
        mark();
        onChange({ ...look });
      };
      row.appendChild(b);
      return b;
    });
    const mark = () => buttons.forEach((b, i) => {
      const on = COLORS[i] === look[part];
      b.ariaPressed = String(on);
      b.style.outline = on ? '3px solid #38bdf8' : 'none';
    });
    mark();
    before.before(row);
  }
}

// ---------- Model 3D (wspólny dla strzelca i bramkarza) ----------
const mat = (color: string, roughness = 0.65) => new THREE.MeshStandardMaterial({ color, roughness });

function add(parent: THREE.Object3D, geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(geo, m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}
const capsule = (r: number, len: number) => new THREE.CapsuleGeometry(r, len, 6, 14);
const ball = (r: number) => new THREE.SphereGeometry(r, 18, 14);

/** Początek układu = biodra. face: 1 = przodem do +Z, -1 = przodem do -Z. */
export function createPlayer(keeper: boolean, face: 1 | -1) {
  const m = {
    jersey: mat('#0ea5e9'), shorts: mat('#f8fafc'), socks: mat('#fde047'),
    shoes: mat(DEFAULT_LOOK.shoes, 0.35), gloves: mat(DEFAULT_LOOK.gloves, 0.45),
    skin: mat('#e6b893'), hair: mat('#2b211c', 0.9), dark: mat('#111827'), sole: mat('#e2e8f0'),
  };
  const root = new THREE.Group();

  // Tułów: zwężony ku talii, spłaszczony walec
  add(root, new THREE.CylinderGeometry(0.25, 0.18, 0.54, 20), m.jersey, 0, 0.35).scale.z = 0.62;
  add(root, ball(0.25), m.jersey, 0, 0.6).scale.set(1, 0.42, 0.62);
  add(root, new THREE.CylinderGeometry(0.19, 0.2, 0.2, 20), m.shorts, 0, 0.01).scale.z = 0.7;
  add(root, new THREE.CylinderGeometry(0.06, 0.07, 0.1, 12), m.skin, 0, 0.72);

  for (const x of [-1, 1]) add(root, ball(0.1), m.jersey, x * 0.19, 0.56).scale.set(1, 0.9, 0.8);

  // Głowa z włosami, oczami, nosem i uszami
  const head = add(root, ball(0.135), m.skin, 0, 0.87);
  head.scale.y = 1.12;
  add(head, new THREE.SphereGeometry(0.142, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), m.hair, 0, 0.012, -0.008 * face).rotation.x = -0.3 * face;
  add(head, ball(0.024), m.skin, 0, -0.015, 0.135 * face);
  for (const s of [-1, 1]) {
    add(head, ball(0.015), m.dark, s * 0.048, 0.018, 0.125 * face);
    add(head, ball(0.028), m.skin, s * 0.135);
  }

  const arm = (s: -1 | 1) => {
    const group = new THREE.Group();
    group.position.set(s * (keeper ? 0.31 : 0.28), 0.56, 0);
    add(group, ball(0.085), m.jersey);
    add(group, capsule(0.064, 0.22), m.jersey, 0, -0.16);
    const elbow = new THREE.Group();
    elbow.position.y = -0.28;
    elbow.rotation.x = -0.25 * face;
    group.add(elbow);
    add(elbow, capsule(0.05, 0.24), keeper ? m.jersey : m.skin, 0, -0.17);

    const glove = new THREE.Group();
    glove.position.set(0, keeper ? -0.41 : -0.35, 0);
    const k = keeper ? 1.3 : 0.85;
    add(glove, ball(0.085 * k), m.gloves).scale.set(1, 1.3, 0.65);
    add(glove, capsule(0.028 * k, 0.06 * k), m.gloves, -s * 0.08 * k, 0.01).rotation.z = -s * 0.6;
    add(glove, new THREE.CylinderGeometry(0.058, 0.058, 0.055, 14), m.dark, 0, 0.1 * k);
    elbow.add(glove);
    root.add(group);
    return { group, glove, elbow };
  };

  const leg = (s: -1 | 1) => {
    const group = new THREE.Group();
    group.position.set(s * 0.12, -0.1, 0);
    const foot = keeper ? -0.82 : -0.78;
    add(group, capsule(0.092, 0.18), m.shorts, 0, -0.13);
    const knee = new THREE.Group();
    knee.position.y = -0.28;
    group.add(knee);
    add(knee, capsule(0.066, 0.14), m.skin, 0, -0.06);
    add(knee, capsule(0.064, 0.26), m.socks, 0, -0.29);
    // But: zaokrąglona cholewka, biała podeszwa i pasek
    add(knee, capsule(0.064, 0.13), m.shoes, 0, (foot + 0.28), 0.05 * face).rotation.x = Math.PI / 2;
    add(knee, new THREE.BoxGeometry(0.125, 0.025, 0.26), m.sole, 0, (foot + 0.28) - 0.055, 0.05 * face);
    add(knee, new THREE.BoxGeometry(0.135, 0.022, 0.05), m.sole, 0, (foot + 0.28) + 0.012, 0.06 * face);
    group.userData.knee = knee;
    root.add(group);
    return group;
  };

  const left = arm(-1);
  const right = arm(1);
  return {
    root, m,
    leftArm: left.group, rightArm: right.group, gloveL: left.glove, gloveR: right.glove,
    leftLeg: leg(-1), rightLeg: leg(1), leftElbow: left.elbow, rightElbow: right.elbow,
  };
}
