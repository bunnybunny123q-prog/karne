import * as THREE from 'three';

/** Dodaje kości nieruszonemu modelowi (stojącemu, ręce w dół, przodem do +X, wysokość 1, środek w zerze). */
export function autoRig(source: THREE.Object3D): THREE.Object3D {
  source.updateMatrixWorld(true);
  let original!: THREE.Mesh;
  source.traverse((o) => { if ((o as THREE.Mesh).isMesh) original = o as THREE.Mesh; });
  const geo = original.geometry.clone().applyMatrix4(original.matrixWorld).rotateY(-Math.PI / 2); // przód na +Z
  const p = geo.getAttribute('position');

  // usuń podstawkę pod butami
  const idx = geo.index ? Array.from(geo.index.array as ArrayLike<number>) : Array.from({ length: p.count }, (_, i) => i);
  const kept: number[] = [];
  for (let i = 0; i < idx.length; i += 3) {
    const tri = idx.slice(i, i + 3);
    if (tri.some((n) => p.getY(n) > -0.436)) kept.push(...tri);
  }
  geo.setIndex(kept);

  const bones: THREE.Bone[] = [];
  const at: THREE.Vector3[] = [];
  const bone = (name: string, x: number, y: number, z: number, parent: number) => {
    const b = new THREE.Bone();
    b.name = name;
    at.push(new THREE.Vector3(x, y, z));
    b.position.copy(at[at.length - 1]);
    if (parent >= 0) { b.position.sub(at[parent]); bones[parent].add(b); }
    return bones.push(b) - 1;
  };
  const root = bone('_root', 0, 0, 0, -1);
  const hips = bone('Hips_', 0, 0, 0, root);
  bone('HeadTop_', 0, 0.5, 0, hips);
  const limbs = [1, -1].map((s) => {
    const n = s > 0 ? 'Left' : 'Right';
    const arm = bone(`${n}Arm_`, s * 0.107, 0.31, 0, hips);
    const fore = bone(`${n}ForeArm_`, s * 0.138, 0.143, 0, arm);
    const hand = bone(`${n}Hand_`, s * 0.152, -0.007, 0, fore);
    const thigh = bone(`${n}UpLeg_`, s * 0.05, -0.012, 0, hips);
    const shin = bone(`${n}Leg_`, s * 0.076, -0.179, 0, thigh);
    const foot = bone(`${n}Foot_`, s * 0.095, -0.393, 0, shin);
    bone(`${n}ToeBase_`, s * 0.095, -0.42, 0.08, foot);
    return { arm, fore, hand, thigh, shin, foot };
  });

  // wagi: płynne przejście między dwiema kośćmi w okolicy stawu
  const indices = new Uint16Array(p.count * 4), weights = new Float32Array(p.count * 4);
  const ramp = (y: number, joint: number, half: number) => THREE.MathUtils.clamp((joint + half - y) / (2 * half), 0, 1);
  // granica tułów / ręka zależnie od wysokości
  const edge = (y: number) =>
    y > 0.17 ? 0.09 : y > 0.01 ? 0.115 - (y - 0.01) * 0.156 : THREE.MathUtils.clamp(0.115 - (y - 0.01) * 0.11, 0.115, 0.124);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), l = limbs[x > 0 ? 0 : 1];
    let a = hips, b = hips, t = 0;
    if (y < 0.34 && y > -0.12 && Math.abs(x) > edge(y)) {
      if (y > 0.26) { b = l.arm; t = ramp(y, 0.31, 0.03); }
      else if (y > 0.07) { a = l.arm; b = l.fore; t = ramp(y, 0.143, 0.025); }
      else { a = l.fore; b = l.hand; t = ramp(y, -0.007, 0.015); }
    } else if (y < 0.03) {
      if (y > -0.09) { b = l.thigh; t = ramp(y, -0.03, 0.06); }
      else if (y > -0.3) { a = l.thigh; b = l.shin; t = ramp(y, -0.179, 0.025); }
      else { a = l.shin; b = l.foot; t = ramp(y, -0.393, 0.015); }
    }
    indices.set([a, b], i * 4);
    weights.set([1 - t, t], i * 4);
  }
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(indices, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4));

  const mesh = new THREE.SkinnedMesh(geo, original.material);
  mesh.add(bones[root]);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  return new THREE.Group().add(mesh);
}
