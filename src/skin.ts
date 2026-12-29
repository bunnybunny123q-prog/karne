import * as THREE from 'three';

const KEY = 'karne.ball';
let current: string | null = null;
try { current = localStorage.getItem(KEY); } catch { /* tryb prywatny */ }
const balls = new Set<THREE.Mesh>();

function paint(ball: THREE.Mesh) {
  if (!current) return;
  new THREE.TextureLoader().load(current, (t) => {
    t.colorSpace = THREE.SRGBColorSpace;
    const m = ball.material as THREE.MeshStandardMaterial;
    m.map = t; m.color.set('#fff'); m.needsUpdate = true;
    ball.children.forEach((c) => (c.visible = false));
  });
}
export function skinBall(ball: THREE.Mesh) { balls.add(ball); paint(ball); }

export function mountSkinButton(): void {
  const grid = document.querySelector('#screen-menu .mode-grid');
  if (!grid) return;
  const input = document.createElement('input');
  input.type = 'file'; input.accept = 'image/*'; input.hidden = true;
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'btn emerald';
  button.textContent = '📷 Zdjęcie na piłkę';
  button.onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const img = await createImageBitmap(file);
      const cv = document.createElement('canvas');
      cv.width = 512; cv.height = 256;
      const side = Math.min(img.width, img.height);
      // zdjęcie z przodu i z tyłu piłki
      for (const x of [0, 256]) cv.getContext('2d')!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, x, 0, 256, 256);
      current = cv.toDataURL('image/jpeg', 0.85);
      try { localStorage.setItem(KEY, current); } catch { /* brak miejsca */ }
      balls.forEach(paint);
      button.textContent = '📷 Piłka gotowa! Zmień zdjęcie';
    } catch { button.textContent = '📷 Nie udało się, wybierz inne zdjęcie'; }
    input.value = '';
  };
  grid.before(button, input);
}
