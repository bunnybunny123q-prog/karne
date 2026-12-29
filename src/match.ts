import * as THREE from 'three';
import { FICTIONAL_TEAMS, getTeamById } from '../shared/constants.js';
import { skinBall } from './skin.js';
import { createPlayer, loadLook } from './player.js';

const L = 30, W = 20, GW = 3.6, GH = 2.2, DURATION = 180;
// pozycje: bramkarz, 2 obrońców, 2 pomocników, napastnik (drużyna atakująca +X)
const FORM = [[-29, 0], [-18, -8], [-18, 8], [-7, -12], [-7, 12], [-2, 0]];
type Man = {
  g: THREE.Group; p: ReturnType<typeof createPlayer>; team: number; i: number;
  x: number; z: number; vx: number; vz: number; face: number; phase: number; stun: number; kick: number;
};

export function mountMatchButton(): void {
  const grid = document.querySelector('#screen-menu .mode-grid');
  if (!grid) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn emerald';
  b.textContent = '⚽ Zwykły mecz';
  b.onclick = () => startMatch((document.getElementById('select-team') as HTMLSelectElement).value);
  grid.prepend(b);
}

function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function startMatch(teamId: string): void {
  const mine = getTeamById(teamId);
  const rival = FICTIONAL_TEAMS.find((t) => t.id !== mine.id)!;
  const abort = new AbortController(), on = { signal: abort.signal };

  const ui = document.createElement('div');
  ui.style.cssText = 'position:fixed;inset:0;z-index:1000;background:#07111f;touch-action:none;user-select:none;color:#fff;font:700 16px system-ui';
  const round = (id: string, text: string, right: number, bottom: number, size: number) =>
    `<button data-a="${id}" style="position:absolute;right:calc(${right}px + env(safe-area-inset-right));bottom:calc(${bottom}px + env(safe-area-inset-bottom));width:${size}px;height:${size}px;border-radius:50%;border:3px solid #38e8a0;background:#06101ecc;color:#fff;font:700 12px system-ui;touch-action:none">${text}</button>`;
  ui.innerHTML = `
    <div id="m-score" style="position:absolute;top:calc(8px + env(safe-area-inset-top));left:50%;transform:translateX(-50%);background:#06101edd;padding:8px 14px;border-radius:8px;white-space:nowrap"></div>
    <button data-a="exit" style="position:absolute;top:calc(8px + env(safe-area-inset-top));right:8px;padding:8px 12px">✕</button>
    <canvas id="m-radar" width="150" height="100" style="position:absolute;bottom:8px;left:50%;transform:translateX(-50%);opacity:.85;pointer-events:none"></canvas>
    <div id="m-stick" style="position:absolute;left:calc(24px + env(safe-area-inset-left));bottom:calc(24px + env(safe-area-inset-bottom));width:120px;height:120px;border-radius:50%;background:#fff2;border:2px solid #fff6;touch-action:none"><div id="m-knob" style="position:absolute;left:35px;top:35px;width:50px;height:50px;border-radius:50%;background:#fffc;pointer-events:none"></div></div>
    ${round('sprint', 'SPRINT', 14, 14, 84)}${round('pass', 'PODAJ', 108, 14, 64)}${round('through', 'PROSTO-<br>PADŁE', 100, 90, 64)}${round('shoot', 'STRZAŁ', 20, 112, 68)}
    <div id="m-msg" style="position:absolute;top:35%;width:100%;text-align:center;font-size:36px;text-shadow:0 2px 8px #000;pointer-events:none"></div>`;
  document.body.appendChild(ui);
  const $ = (id: string) => ui.querySelector('#' + id) as HTMLElement;

  // ---------- scena ----------
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  ui.prepend(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0b1a30');
  scene.fog = new THREE.Fog('#0b1a30', 55, 110);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
  scene.add(new THREE.HemisphereLight('#dbeafe', '#1a3d20', 1.4));
  const sun = new THREE.DirectionalLight('#fff7e6', 2.2);
  sun.position.set(-12, 35, 18);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -35, right: 35, top: 28, bottom: -28 });
  scene.add(sun);

  const mesh = (geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
    const o = new THREE.Mesh(geo, m);
    o.position.set(x, y, z);
    scene.add(o);
    return o;
  };
  const flat = (color: string) => new THREE.MeshStandardMaterial({ color, roughness: 0.8 });

  // murawa z pasami i liniami (20 px = 1 m, 2 m marginesu)
  const grass = canvasTexture(1280, 880, (c) => {
    for (let i = 0; i < 16; i++) { c.fillStyle = i % 2 ? '#2f7d32' : '#388e3c'; c.fillRect(i * 80, 0, 80, 880); }
    for (let i = 0; i < 14000; i++) { c.fillStyle = i % 2 ? '#ffffff0b' : '#00000014'; c.fillRect(Math.random() * 1280, Math.random() * 880, 2, 4); }
    c.strokeStyle = '#ffffffdd'; c.lineWidth = 3;
    c.strokeRect(40, 40, 1200, 800);
    c.beginPath(); c.moveTo(640, 40); c.lineTo(640, 840); c.stroke();
    c.beginPath(); c.arc(640, 440, 110, 0, 7); c.stroke();
    for (const [x, d] of [[40, 1], [1240, -1]]) {
      c.strokeRect(x, 220, d * 200, 440);
      c.strokeRect(x, 340, d * 70, 200);
    }
  });
  mesh(new THREE.PlaneGeometry(64, 44), new THREE.MeshStandardMaterial({ map: grass, roughness: 0.95 })).receiveShadow = true;
  scene.children[scene.children.length - 1].rotation.x = -Math.PI / 2;

  // bramki
  const white = flat('#f8fafc');
  const net = new THREE.MeshBasicMaterial({ color: '#fff', wireframe: true, transparent: true, opacity: 0.3 });
  for (const s of [-1, 1]) {
    for (const z of [-GW, GW]) mesh(new THREE.CylinderGeometry(0.09, 0.09, GH, 10), white, s * L, GH / 2, z);
    mesh(new THREE.CylinderGeometry(0.09, 0.09, GW * 2, 10), white, s * L, GH, 0).rotation.x = Math.PI / 2;
    mesh(new THREE.BoxGeometry(1.6, GH, GW * 2, 6, 8, 20), net, s * (L + 0.8), GH / 2, 0);
  }

  // bandy reklamowe, trybuny i kibice (bez strony kamery)
  const ads = canvasTexture(1024, 64, (c) => {
    c.fillStyle = '#0a1f44'; c.fillRect(0, 0, 1024, 64);
    c.fillStyle = '#38e8a0'; c.font = 'bold 40px system-ui';
    for (let i = 0; i < 4; i++) c.fillText('RZUTY KARNE 3D', i * 256 - 20 + 40, 46, 220);
  });
  const adMat = new THREE.MeshBasicMaterial({ map: ads });
  mesh(new THREE.BoxGeometry(64, 1, 0.3), adMat, 0, 0.5, -W - 2);
  for (const s of [-1, 1]) mesh(new THREE.BoxGeometry(44, 1, 0.3), adMat, s * (L + 3), 0.5, 0).rotation.y = Math.PI / 2;
  const fans = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.28, 0.4, 3, 6), flat('#fff'), 1200);
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  for (let i = 0; i < 1200; i++) {
    const row = i % 8;
    fans.setMatrixAt(i, m4.makeTranslation(-36 + Math.floor(i / 8) * 0.48, 1.3 + row * 0.75, -W - 3.5 - row * 1.1));
    fans.setColorAt(i, col.set([mine.primary, rival.primary, '#e2e8f0', '#334155'][Math.floor(Math.random() * 4)]));
  }
  scene.add(fans);
  for (let r = 0; r < 8; r++) mesh(new THREE.BoxGeometry(74, 0.75, 1.1), flat('#1e293b'), 0, 0.3 + r * 0.75, -W - 3.5 - r * 1.1);

  // ---------- zawodnicy i piłka ----------
  const look = loadLook();
  const men: Man[] = [];
  for (const team of [0, 1]) FORM.forEach((_, i) => {
    const keeper = i === 0, def = team ? rival : mine;
    const p = createPlayer(keeper, 1);
    p.m.jersey.color.set(keeper ? def.keeperPrimary : def.primary);
    p.m.shorts.color.set(keeper ? def.keeperSecondary : def.secondary);
    p.m.socks.color.set(keeper ? def.keeperPrimary : def.accent);
    p.m.skin.color.set(['#e6b893', '#c68a5e', '#8d5a3b', '#f1c29b'][(i + team) % 4]);
    p.m.hair.color.set(['#2b211c', '#6b4423', '#111111', '#c9a15a'][(i * 3 + team) % 4]);
    if (!team && i === 5) { p.m.shoes.color.set(look.shoes); p.m.gloves.color.set(look.gloves); }
    else if (!keeper) p.m.gloves.color.copy(p.m.skin.color);
    p.root.position.y = keeper ? 0.96 : 0.92;
    const g = new THREE.Group();
    g.add(p.root);
    g.scale.setScalar(1.2);
    scene.add(g);
    men.push({ g, p, team, i, x: 0, z: 0, vx: 0, vz: 0, face: 0, phase: 0, stun: 0, kick: 0 });
  });
  const ballMesh = mesh(new THREE.SphereGeometry(0.24, 24, 16), new THREE.MeshStandardMaterial({ color: '#fff'}));
  ballMesh.castShadow = true;
  skinBall(ballMesh);
  const marker = mesh(new THREE.ConeGeometry(0.25, 0.4, 3), new THREE.MeshBasicMaterial({ color: '#38e8a0' }));
  marker.rotation.x = Math.PI;

  // ---------- stan gry ----------
  const ball = { x: 0, y: 0.24, z: 0, vx: 0, vy: 0, vz: 0, lock: 0, last: null as Man | null };
  let owner: Man | null = null, me = men[5], score = [0, 0], time = 0, pause = 0, keeperHold = 0, charge = 0, sprint = false, raf = 0, prev = performance.now();
  const stick = { x: 0, z: 0 }, keys = new Set<string>();
  const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

  function kickoff(team: number) {
    for (const m of men) {
      const s = m.team ? -1 : 1;
      m.x = FORM[m.i][0] * s; m.z = FORM[m.i][1]; m.vx = m.vz = m.stun = 0; m.face = s * Math.PI / 2;
    }
    owner = men[team * 6 + 5];
    owner.x = team ? 0.7 : -0.7;
    Object.assign(ball, { x: 0, y: 0.24, z: 0, vx: 0, vy: 0, vz: 0 });
    me = men[5];
  }

  function shootBall(m: Man, tx: number, tz: number, speed: number, lift: number) {
    const d = Math.hypot(tx - ball.x, tz - ball.z) || 1;
    Object.assign(ball, { vx: (tx - ball.x) / d * speed, vz: (tz - ball.z) / d * speed, vy: lift, lock: 0.35, last: m });
    m.face = Math.atan2(ball.vx, ball.vz);
    m.kick = 0.3;
    owner = null;
  }

  function pass(m: Man, through: boolean, ax: number, az: number) {
    const aim = Math.atan2(ax, az), dir = m.team ? -1 : 1;
    let best: Man | null = null, bestScore = 1e9;
    for (const t of men) {
      if (t === m || t.team !== m.team) continue;
      const off = Math.abs(Math.atan2(Math.sin(Math.atan2(t.x - m.x, t.z - m.z) - aim), Math.cos(Math.atan2(t.x - m.x, t.z - m.z) - aim)));
      const value = off * 20 + dist(m, t) * 0.4;
      if (value < bestScore) { best = t; bestScore = value; }
    }
    const tx = best!.x + (through ? dir * 6 : best!.vx * 0.4), tz = best!.z + best!.vz * 0.4;
    shootBall(m, tx, tz, Math.min(24, 8 + Math.hypot(tx - m.x, tz - m.z) * 0.75), 0.8);
    if (!m.team) me = best!;
  }

  const shot = (m: Man, power: number, az: number) => {
    const goalX = m.team ? -L : L;
    shootBall(m, goalX, az * (GW - 0.5) + (Math.random() - 0.5) * (1 + power * 2.5), 17 + power * 13, 1.5 + power * 4);
  };

  function action(a: string, held = 0) {
    if (pause > 0 || time >= DURATION) return;
    const ax = stick.x || (stick.z ? 0 : Math.sin(me.face)), az = stick.z || (stick.x ? 0 : Math.cos(me.face));
    if (owner === me) {
      if (a === 'shoot') shot(me, Math.min(held / 0.8, 1), stick.z);
      else pass(me, a === 'through', ax, az);
    } else if (a === 'shoot') {
      // wślizg
      me.kick = 0.45;
      me.x += Math.sin(me.face) * 1.1; me.z += Math.cos(me.face) * 1.1;
      if (owner && owner.team && dist(me, ball) < 2) { owner.stun = 0.8; owner = me; } else me.stun = 0.4;
    } else {
      // zmiana zawodnika na najbliższego piłce
      me = men.slice(1, 6).filter((m) => m !== me).sort((p, q) => dist(p, ball) - dist(q, ball))[0];
    }
  }

  function update(dt: number) {
    time += dt;
    ball.lock -= dt;
    const kx = +(keys.has('d') || keys.has('arrowright')) - +(keys.has('a') || keys.has('arrowleft'));
    const kz = +(keys.has('s') || keys.has('arrowdown')) - +(keys.has('w') || keys.has('arrowup'));
    const chasers = [0, 1].map((t) => men.filter((m) => m.team === t && m.i).sort((a, b) => dist(a, ball) - dist(b, ball))[0]);

    for (const m of men) {
      m.stun -= dt;
      const dir = m.team ? -1 : 1;
      let tx = FORM[m.i][0] * dir + ball.x * 0.65 + (owner?.team === m.team ? dir * 5 : 0), tz = FORM[m.i][1] + ball.z * 0.3, speed = 5.2;
      if (m === me) {
        const ix = stick.x || kx, iz = stick.z || kz, len = Math.max(1, Math.hypot(ix, iz));
        speed = sprint || keys.has('shift') ? 9 : 6.3;
        tx = m.x + (ix / len) * 3; tz = m.z + (iz / len) * 3;
      } else if (m.i === 0) {
        tx = -dir * (L - 1); tz = THREE.MathUtils.clamp(ball.z, -GW + 0.5, GW - 0.5); speed = 4.6;
      } else if (owner === m) {
        tx = dir * L; tz = m.z * 0.6; speed = 5;
        const pressed = men.some((o) => o.team !== m.team && dist(o, m) < 2.2);
        if (Math.abs(dir * L - m.x) < 14 && Math.abs(m.z) < 10) shot(m, Math.random() * 0.7, (Math.random() - 0.5) * 2);
        else if (pressed && Math.random() < dt * 2) pass(m, false, dir, 0);
      } else if (m === chasers[m.team] && owner?.team !== m.team) {
        tx = ball.x + ball.vx * 0.3; tz = ball.z + ball.vz * 0.3; speed = m.team ? 5.6 : 6;
      }
      const dx = tx - m.x, dz = tz - m.z, d = Math.hypot(dx, dz), v = m.stun > 0 || d < 0.2 ? 0 : Math.min(speed, d * 4);
      const k = Math.min(1, dt * 9);
      m.vx += ((dx / (d || 1)) * v - m.vx) * k;
      m.vz += ((dz / (d || 1)) * v - m.vz) * k;
      m.x = THREE.MathUtils.clamp(m.x + m.vx * dt, -L, L);
      m.z = THREE.MathUtils.clamp(m.z + m.vz * dt, -W, W);
      if (Math.hypot(m.vx, m.vz) > 0.5) m.face = Math.atan2(m.vx, m.vz);

      // przejęcie i odbiór piłki
      if (m.stun > 0 || ball.y > (m.i ? 1.3 : GH + 0.2)) continue;
      if (!owner && (ball.lock <= 0 || ball.last !== m) && dist(m, ball) < (m.i ? 0.9 : 1.3)) {
        // mocny strzał bramkarz czasem przepuszcza
        if (!m.i && Math.hypot(ball.vx, ball.vz) > 18 && Math.random() < 0.3) { ball.last = m; ball.lock = 0.5; continue; }
        owner = m; keeperHold = 0;
        if (!m.team && m.i) me = m;
      } else if (owner && owner.i && owner.team !== m.team && dist(m, owner) < 1 && Math.random() < dt * (m === me ? 2.5 : 1.1)) {
        owner.stun = 0.7; owner = m;
        if (!m.team && m.i) me = m;
      }
    }

    if (owner) {
      const reach = 0.7;
      Object.assign(ball, { x: owner.x + Math.sin(owner.face) * reach, z: owner.z + Math.cos(owner.face) * reach, y: owner.i ? 0.24 : 1.1, vx: 0, vy: 0, vz: 0 });
      if (!owner.i && (keeperHold += dt) > 1) pass(owner, false, owner.team ? -1 : 1, 0);
      return;
    }
    ball.x += ball.vx * dt; ball.y += ball.vy * dt; ball.z += ball.vz * dt;
    ball.vy -= 9.81 * dt;
    if (ball.y < 0.24) { ball.y = 0.24; ball.vy = Math.abs(ball.vy) > 1.5 ? -ball.vy * 0.55 : 0; }
    const drag = Math.exp(-dt * (ball.y < 0.3 ? 0.8 : 0.2));
    ball.vx *= drag; ball.vz *= drag;
    if (Math.abs(ball.z) > W) { ball.z = Math.sign(ball.z) * W; ball.vz *= -0.6; }
    if (Math.abs(ball.x) > L) {
      if (Math.abs(ball.z) < GW && ball.y < GH) {
        const scorer = ball.x > 0 ? 0 : 1;
        score[scorer]++;
        pause = 2.5;
        $('m-msg').textContent = 'GOOOL!';
        ball.x = Math.sign(ball.x) * (L + 0.8);
        owner = null;
        ball.last = men[(1 - scorer) * 6 + 5];
      } else { ball.x = Math.sign(ball.x) * L; ball.vx *= -0.55; }
    }
  }

  function draw(dt: number) {
    for (const m of men) {
      const v = Math.hypot(m.vx, m.vz), amp = Math.min(v / 7, 1);
      m.phase += dt * v * 1.9;
      m.kick -= dt;
      m.g.position.set(m.x, 0, m.z);
      m.g.rotation.y = m.face;
      const s = Math.sin(m.phase) * amp;
      [m.p.leftLeg, m.p.rightLeg].forEach((leg, n) => {
        leg.rotation.x = m.kick > 0 && n ? -1.2 : (n ? -s : s) * 0.9;
        leg.userData.knee.rotation.x = Math.max(0, Math.cos(m.phase + n * Math.PI)) * amp * 1.4;
      });
      m.p.leftArm.rotation.set(-s * 0.8, 0, -0.15);
      m.p.rightArm.rotation.set(s * 0.8, 0, 0.15);
      m.p.leftElbow.rotation.x = m.p.rightElbow.rotation.x = -0.3 - amp * 0.9;
    }
    ballMesh.position.set(ball.x, ball.y, ball.z);
    ballMesh.rotation.x += ball.vz * dt * 3 + (owner ? owner.vz * dt * 3 : 0);
    ballMesh.rotation.z -= ball.vx * dt * 3 + (owner ? owner.vx * dt * 3 : 0);
    marker.position.set(me.x, 2.8, me.z);
    const cx = THREE.MathUtils.clamp(ball.x, -21, 21);
    camera.position.x += (cx - camera.position.x) * Math.min(1, dt * 3);
    camera.lookAt(camera.position.x, 0, ball.z * 0.45);
    renderer.render(scene, camera);

    const r = ($('m-radar') as HTMLCanvasElement).getContext('2d')!;
    r.fillStyle = '#063b1dcc'; r.fillRect(0, 0, 150, 100);
    for (const m of [...men, { ...ball, team: 2 }]) {
      r.fillStyle = m === me ? '#38e8a0' : [mine.primary, rival.primary, '#fff'][m.team];
      r.fillRect(73 + (m.x / L) * 72, 48 + (m.z / W) * 47, 4, 4);
    }
    $('m-score').textContent = `${mine.name} ${score[0]} : ${score[1]} ${rival.name} | ${Math.floor((Math.min(time, DURATION) / DURATION) * 90)}'`;
  }

  function resize() {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    const far = Math.max(1, 1.5 / camera.aspect); // pionowy telefon: kamera dalej
    camera.position.y = 19 * far; camera.position.z = 26 * far;
    scene.fog = new THREE.Fog('#0b1a30', 55 * far, 110 * far);
    camera.updateProjectionMatrix();
  }

  function close() {
    cancelAnimationFrame(raf);
    abort.abort();
    renderer.dispose(); renderer.forceContextLoss();
    ui.remove();
  }

  // ---------- sterowanie ----------
  const moveStick = (e: PointerEvent) => {
    const r = $('m-stick').getBoundingClientRect();
    let x = (e.clientX - r.left - 60) / 45, z = (e.clientY - r.top - 60) / 45;
    const len = Math.max(1, Math.hypot(x, z));
    x /= len; z /= len;
    stick.x = x; stick.z = z;
    $('m-knob').style.transform = `translate(${x * 40}px,${z * 40}px)`;
  };
  const stopStick = () => { stick.x = stick.z = 0; $('m-knob').style.transform = ''; };
  $('m-stick').addEventListener('pointerdown', (e) => { $('m-stick').setPointerCapture(e.pointerId); moveStick(e); }, on);
  $('m-stick').addEventListener('pointermove', (e) => { if ($('m-stick').hasPointerCapture(e.pointerId)) moveStick(e); }, on);
  $('m-stick').addEventListener('lostpointercapture', stopStick, on);
  ui.querySelectorAll<HTMLButtonElement>('button[data-a]').forEach((b) => {
    const a = b.dataset.a!;
    b.addEventListener('pointerdown', (e) => {
      b.setPointerCapture(e.pointerId);
      if (a === 'exit') close();
      else if (a === 'sprint') sprint = true;
      else if (a === 'shoot' && owner === me) charge = performance.now();
      else action(a);
    }, on);
    b.addEventListener('lostpointercapture', () => {
      if (a === 'sprint') sprint = false;
      if (a === 'shoot' && charge) { action(a, (performance.now() - charge) / 1000); charge = 0; }
    }, on);
  });
  // klawiatura: WASD/strzałki, J podanie, I prostopadłe, K strzał, Shift sprint
  addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    keys.add(k);
    if (e.repeat) return;
    if (k === 'j') action('pass');
    if (k === 'i') action('through');
    if (k === 'k') { if (owner === me) charge = performance.now(); else action('shoot'); }
    if (k === 'escape') close();
  }, on);
  addEventListener('keyup', (e) => {
    const k = e.key.toLowerCase();
    keys.delete(k);
    if (k === 'k' && charge) { action('shoot', (performance.now() - charge) / 1000); charge = 0; }
  }, on);
  addEventListener('blur', () => { keys.clear(); sprint = false; stopStick(); }, on);
  addEventListener('resize', resize, on);

  function loop(now: number) {
    const dt = Math.min(0.033, (now - prev) / 1000);
    prev = now;
    if (pause > 0) {
      pause -= dt;
      if (pause <= 0) { $('m-msg').textContent = ''; kickoff(ball.last!.team); }
    } else if (time < DURATION) update(dt);
    else $('m-msg').innerHTML = `Koniec meczu<br>${score[0]} : ${score[1]}<br><small>✕ wraca do menu</small>`;
    draw(dt);
    raf = requestAnimationFrame(loop);
  }

  resize();
  kickoff(0);
  raf = requestAnimationFrame(loop);
}
