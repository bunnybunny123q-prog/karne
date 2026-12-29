import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { autoRig } from './autorig.js';
import { FIELD } from '../shared/constants.js';
import type { createPlayer } from './player.js';

type Rig = ReturnType<typeof createPlayer>;
const loader = new GLTFLoader();
const v = () => new THREE.Vector3(), q = () => new THREE.Quaternion();

/** Zastępuje proceduralnego zawodnika modelem GLB i zwraca funkcję przenoszącą ruch na kości. */
export async function loadAthlete(url: string, group: THREE.Group, rig: Rig, face: 1 | -1, footY: number) {
  let model: THREE.Object3D = (await loader.loadAsync(url)).scene;
  if (!model.getObjectByProperty('isBone', true)) model = autoRig(model);
  const bones: THREE.Object3D[] = [];
  model.traverse((o) => {
    if ((o as THREE.Bone).isBone) bones.push(o);
    if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.frustumCulled = false; }
  });
  const bone = (re: RegExp) => bones.find((b) => re.test(b.name))!;
  const pos = (o: THREE.Object3D) => o.getWorldPosition(v());

  // dopasowanie: kierunek patrzenia (od stopy do palców), wzrost i stopy na ziemi
  const wrap = new THREE.Group();
  wrap.add(model);
  wrap.updateMatrixWorld(true);
  const toe = pos(bone(/^LeftToeBase|_L_Toe0/)).sub(pos(bone(/^LeftFoot|_L_Foot/)));
  model.rotation.y += (face === 1 ? 0 : Math.PI) - Math.atan2(toe.x, toe.z);
  wrap.updateMatrixWorld(true);
  const ys = bones.slice(1).map((b) => pos(b).y);
  const height = (Math.max(...ys) - Math.min(...ys)) / (bone(/HeadTop/) ? 1 : 0.9);
  wrap.scale.setScalar(1.85 / height);
  wrap.updateMatrixWorld(true);
  const hips = pos(bone(/^Hips|Pelvis/));
  wrap.position.set(-hips.x, footY + 0.03 - Math.min(...bones.slice(1).map((b) => pos(b).y)), -hips.z);
  wrap.updateMatrixWorld(true);

  // kończyny dobierane po stronie (x), bo przód modelu może być różny
  const chains = [
    [/^(Left|Right)Arm_|_[LR]_UpperArm/, [/ForeArm_|Forearm/, /Hand_/], [rig.leftArm, rig.rightArm], [rig.leftElbow, rig.rightElbow]],
    [/UpLeg|Thigh/, [/^(Left|Right)Leg_|Calf/, /Foot/], [rig.leftLeg, rig.rightLeg], [rig.leftLeg.userData.knee, rig.rightLeg.userData.knee]],
  ] as const;
  const links: { bone: THREE.Object3D; child: THREE.Object3D; src: THREE.Object3D; rest: THREE.Quaternion }[] = [];
  for (const [first, [mid, end], upper, lower] of chains) {
    const tops = bones.filter((b) => first.test(b.name)).sort((a, b) => pos(a).x - pos(b).x);
    tops.forEach((top, side) => {
      let m: THREE.Object3D | undefined, e: THREE.Object3D | undefined;
      top.traverse((o) => { if (!m && o !== top && mid.test(o.name)) m = o; });
      m!.traverse((o) => { if (!e && o !== m && end.test(o.name)) e = o; });
      links.push({ bone: top, child: m!, src: upper[side], rest: top.quaternion.clone() });
      links.push({ bone: m!, child: e!, src: lower[side], rest: m!.quaternion.clone() });
    });
  }

  rig.root.visible = false;
  group.add(wrap);
  return () => {
    for (const l of links) l.bone.quaternion.copy(l.rest);
    for (const l of links) {
      l.src.updateWorldMatrix(true, false);
      l.child.updateWorldMatrix(true, false);
      const target = v().set(0, -1, 0).applyQuaternion(l.src.getWorldQuaternion(q()));
      const current = pos(l.child).sub(pos(l.bone)).normalize();
      const world = q().setFromUnitVectors(current, target).multiply(l.bone.getWorldQuaternion(q()));
      l.bone.quaternion.copy(l.bone.parent!.getWorldQuaternion(q()).invert().multiply(world));
    }
  };
}

export async function loadGoal(scene: THREE.Scene, old: THREE.Object3D[]) {
  const model = (await loader.loadAsync('/models/goal.glb')).scene;
  const turn = new THREE.Group(), goal = new THREE.Group();
  turn.add(model);
  turn.rotation.y = Math.PI / 2; // słupki w stronę boiska
  goal.add(turn);
  const box = new THREE.Box3().setFromObject(goal), size = box.getSize(v()), mid = box.getCenter(v());
  goal.scale.setScalar(FIELD.GOAL_HEIGHT / size.y); // jedna skala = oryginalne proporcje
  goal.position.set(-mid.x * goal.scale.x, -box.min.y * goal.scale.y, -box.max.z * goal.scale.z);
  old.forEach((o) => (o.visible = false));
  scene.add(goal);
}
