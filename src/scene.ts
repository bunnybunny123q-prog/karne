import * as THREE from 'three';
import {
  FIELD,
  clamp,
  type KeeperInput,
  type NetImpactInfo,
  type QualityLevel,
  type ShotInput,
  type SimulationResult,
  type TeamDef,
} from '../shared/constants.js';
import { evaluateKeeperPose } from '../shared/physics.js';
import {
  createAdBoardTexture,
  createBallTexture,
  createGlowTexture,
  createNetTexture,
  createNightSkyTexture,
  createPitchTexture,
} from './textures.js';

interface DeformableNet {
  mesh: THREE.Mesh;
  basePositions: Float32Array;
  wall: 'back' | 'left' | 'right' | 'top';
}

interface CrowdData {
  mesh: THREE.InstancedMesh;
  baseY: Float32Array;
  phase: Float32Array;
  x: Float32Array;
  z: Float32Array;
}

export class StadiumScene {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private dirLight: THREE.DirectionalLight;
  private quality: QualityLevel = 'high';

  // Core entities
  private ball: THREE.Mesh;
  private ballShadow: THREE.Mesh;
  private trailLine: THREE.Line;
  private trailPositions: Float32Array;
  private trailCount = 0;

  // Goal & deforming net
  private nets: DeformableNet[] = [];
  private activeNetImpact: NetImpactInfo | null = null;
  private netWaveTime = 0;

  // Crowd
  private crowd: CrowdData | null = null;
  private crowdExcitement = 0;
  private crowdGroup = new THREE.Group();

  // Floodlight beams
  private lightBeams: THREE.Mesh[] = [];

  // Articulated Goalkeeper
  private keeperGroup = new THREE.Group();
  private kTorso!: THREE.Mesh;
  private kChestBand!: THREE.Mesh;
  private kHead!: THREE.Mesh;
  private kShorts!: THREE.Mesh;
  private kLeftArm!: THREE.Group;
  private kRightArm!: THREE.Group;
  private kLeftLeg!: THREE.Group;
  private kRightLeg!: THREE.Group;
  private kGloveL!: THREE.Mesh;
  private kGloveR!: THREE.Mesh;

  // Articulated Shooter
  private shooterGroup = new THREE.Group();
  private sBodyMat!: THREE.MeshStandardMaterial;
  private sShortsMat!: THREE.MeshStandardMaterial;
  private sSockMat!: THREE.MeshStandardMaterial;
  private sRightLeg!: THREE.Group;
  private sLeftLeg!: THREE.Group;
  private sRightArm!: THREE.Group;
  private sLeftArm!: THREE.Group;

  // Interactive previews
  private aimArcLine: THREE.Line;
  private aimTargetRing: THREE.Mesh;
  private keeperMarker: THREE.Group;

  // Camera & raycasting
  private baseCamPos = new THREE.Vector3(0, 2.35, 16.4);
  private baseCamLook = new THREE.Vector3(0, 1.28, 0);
  private currentCamPos = new THREE.Vector3(0, 2.35, 16.4);
  private currentCamLook = new THREE.Vector3(0, 1.28, 0);
  private raycaster = new THREE.Raycaster();
  private goalPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0); // z = 0
  private clockTime = 0;
  private viewMode: 'shooter' | 'keeper' | 'replay' | 'menu' = 'menu';

  // Keep reference to keeper team materials for live swap
  private kJerseyMat!: THREE.MeshStandardMaterial;
  private kShortsMat!: THREE.MeshStandardMaterial;
  private kGloveMat!: THREE.MeshStandardMaterial;

  constructor(container: HTMLElement, initialQuality: QualityLevel = 'high') {
    this.container = container;
    this.quality = initialQuality;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#071224');
    this.scene.fog = new THREE.Fog('#0b1a2e', 34, 95);

    this.camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.2, 160);

    this.renderer = new THREE.WebGLRenderer({
      antialias: initialQuality !== 'low',
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = initialQuality !== 'low';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    // Lighting setup (dramatic night stadium under floodlights)
    const hemi = new THREE.HemisphereLight('#9bd0ff', '#1b4728', 0.85);
    this.scene.add(hemi);

    this.dirLight = new THREE.DirectionalLight('#f8fbff', 1.9);
    this.dirLight.position.set(14, 22, 18);
    this.dirLight.castShadow = initialQuality !== 'low';
    this.dirLight.shadow.mapSize.set(1024, 1024);
    this.dirLight.shadow.camera.left = -12;
    this.dirLight.shadow.camera.right = 12;
    this.dirLight.shadow.camera.top = 12;
    this.dirLight.shadow.camera.bottom = -6;
    this.dirLight.shadow.camera.near = 4;
    this.dirLight.shadow.camera.far = 55;
    this.dirLight.shadow.bias = -0.0005;
    this.scene.add(this.dirLight);

    const rimLight = new THREE.DirectionalLight('#7cc6ff', 0.8);
    rimLight.position.set(-14, 14, -18);
    this.scene.add(rimLight);

    // Soft spotlight aimed at goal mouth
    const goalFill = new THREE.PointLight('#e0f2fe', 12, 22, 1.5);
    goalFill.position.set(0, 5.2, 2.5);
    this.scene.add(goalFill);

    // Build stadium environment
    this.buildSky();
    this.buildPitch();
    this.buildStadiumStands();
    this.buildFloodlights();
    this.buildGoalAndNet();
    this.buildGoalkeeper();
    this.buildShooter();

    // Build ball + contact shadow + motion trail
    const ballGeo = new THREE.SphereGeometry(FIELD.BALL_RADIUS, 28, 22);
    const ballMat = new THREE.MeshStandardMaterial({
      map: createBallTexture(),
      roughness: 0.38,
      metalness: 0.05,
    });
    this.ball = new THREE.Mesh(ballGeo, ballMat);
    this.ball.castShadow = true;
    this.ball.position.set(0, FIELD.BALL_RADIUS, FIELD.PENALTY_SPOT_Z);
    this.scene.add(this.ball);

    const shadowGeo = new THREE.CircleGeometry(FIELD.BALL_RADIUS * 1.35, 20);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: '#030805',
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    this.ballShadow = new THREE.Mesh(shadowGeo, shadowMat);
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.ballShadow.position.set(0, 0.015, FIELD.PENALTY_SPOT_Z);
    this.scene.add(this.ballShadow);

    // Motion trail line
    const maxTrail = 28;
    this.trailPositions = new Float32Array(maxTrail * 3);
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(this.trailPositions, 3));
    trailGeo.setDrawRange(0, 0);
    const trailMat = new THREE.LineBasicMaterial({
      color: '#bae6fd',
      transparent: true,
      opacity: 0.65,
    });
    this.trailLine = new THREE.Line(trailGeo, trailMat);
    this.scene.add(this.trailLine);

    // Shot preview arc line
    const aimGeo = new THREE.BufferGeometry();
    aimGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(22 * 3), 3));
    aimGeo.setDrawRange(0, 0);
    const aimMat = new THREE.LineBasicMaterial({
      color: '#fde047',
      transparent: true,
      opacity: 0.9,
    });
    this.aimArcLine = new THREE.Line(aimGeo, aimMat);
    this.scene.add(this.aimArcLine);

    // Aim target reticle ring on goal plane
    const ringGeo = new THREE.RingGeometry(0.18, 0.28, 28);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#fde047',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
    });
    this.aimTargetRing = new THREE.Mesh(ringGeo, ringMat);
    this.aimTargetRing.visible = false;
    this.aimTargetRing.renderOrder = 10;
    this.scene.add(this.aimTargetRing);

    // Keeper dive marker
    this.keeperMarker = new THREE.Group();
    const kRingOuter = new THREE.Mesh(
      new THREE.RingGeometry(0.28, 0.37, 28),
      new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.92,
        depthTest: false,
      })
    );
    const kDot = new THREE.Mesh(
      new THREE.CircleGeometry(0.08, 16),
      new THREE.MeshBasicMaterial({
        color: '#e0f2fe',
        side: THREE.DoubleSide,
        depthTest: false,
      })
    );
    kRingOuter.renderOrder = 10;
    kDot.renderOrder = 10;
    this.keeperMarker.add(kRingOuter, kDot);
    this.keeperMarker.visible = false;
    this.scene.add(this.keeperMarker);

    this.scene.add(this.crowdGroup);
    this.rebuildCrowd();

    this.applyQuality(initialQuality);
    this.resize();
  }

  public getDomElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  public setQuality(q: QualityLevel): void {
    this.quality = q;
    this.applyQuality(q);
    this.rebuildCrowd();
    this.resize();
  }

  private applyQuality(q: QualityLevel): void {
    const dpr = window.devicePixelRatio || 1;
    const cap = q === 'high' ? 2 : q === 'medium' ? 1.5 : 1.0;
    this.renderer.setPixelRatio(Math.min(dpr, cap));
    this.renderer.shadowMap.enabled = q !== 'low';
    this.dirLight.castShadow = q !== 'low';
    for (const beam of this.lightBeams) {
      beam.visible = q !== 'low';
    }
  }

  public resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.renderer.setSize(w, h, false);
    this.updateResponsiveCameraTarget();
    if (this.viewMode !== 'replay') {
      this.currentCamPos.copy(this.baseCamPos);
      this.currentCamLook.copy(this.baseCamLook);
    }
    this.camera.updateProjectionMatrix();
  }

  /**
   * Computes camera distance & FOV dynamically from aspect ratio so the entire
   * 7.32m × 2.44m goal + posts + penalty spot ALWAYS fit completely in view
   * on portrait phones and landscape desktops alike.
   */
  private updateResponsiveCameraTarget(): void {
    const aspect = this.camera.aspect || 1;
    // Required visible width & height at goal plane (z = 0) with margin
    const minGoalWidth = 9.4;
    const minGoalHeight = 5.2;

    let camZ = 16.4;
    let camY = 2.4;
    let lookY = 1.28;

    if (this.viewMode === 'keeper') {
      camZ = aspect < 0.85 ? 16.2 : 14.2;
      camY = aspect < 0.85 ? 2.65 : 2.15;
      lookY = 1.22;
    } else if (this.viewMode === 'menu') {
      camZ = aspect < 0.85 ? 19.2 : 16.8;
      camY = aspect < 0.85 ? 3.2 : 2.65;
      lookY = 1.35;
    } else {
      camZ = aspect < 0.85 ? 18.6 : 16.5;
      camY = aspect < 0.85 ? 3.0 : 2.4;
      lookY = 1.25;
    }

    const vFovForHeight = 2 * Math.atan(minGoalHeight / (2 * camZ)) * (180 / Math.PI);
    const vFovForWidth =
      2 * Math.atan(minGoalWidth / (2 * camZ * Math.max(0.35, aspect))) * (180 / Math.PI);

    const neededFov = Math.max(40, vFovForHeight, vFovForWidth);
    this.camera.fov = clamp(neededFov, 40, 74);

    // Extra pull-back for ultra-narrow portrait screens so FOV never exceeds 74°
    if (neededFov > 74) {
      const extraDist =
        minGoalWidth / (2 * Math.max(0.35, aspect) * Math.tan((74 * Math.PI) / 360));
      camZ = Math.max(camZ, extraDist);
    }

    this.baseCamPos.set(0, camY, camZ);
    this.baseCamLook.set(0, lookY, 0);
  }

  public setViewMode(mode: 'shooter' | 'keeper' | 'replay' | 'menu'): void {
    this.viewMode = mode;
    this.updateResponsiveCameraTarget();
  }

  public setTeams(shooterTeam: TeamDef, keeperTeam: TeamDef): void {
    this.sBodyMat.color.set(shooterTeam.primary);
    this.sShortsMat.color.set(shooterTeam.secondary);
    this.sSockMat.color.set(shooterTeam.accent);

    this.kJerseyMat.color.set(keeperTeam.keeperPrimary);
    this.kShortsMat.color.set(keeperTeam.keeperSecondary);
    this.kGloveMat.color.set('#f8fafc');
  }

  public triggerCrowdExcitement(amount = 1.0): void {
    this.crowdExcitement = Math.max(this.crowdExcitement, amount);
  }

  public resetForNextKick(): void {
    this.ball.position.set(0, FIELD.BALL_RADIUS, FIELD.PENALTY_SPOT_Z);
    this.ball.quaternion.identity();
    this.ballShadow.position.set(0, 0.015, FIELD.PENALTY_SPOT_Z);
    this.ballShadow.scale.setScalar(1);
    this.trailCount = 0;
    this.trailLine.geometry.setDrawRange(0, 0);

    this.activeNetImpact = null;
    this.netWaveTime = 0;
    for (const net of this.nets) {
      const attr = net.mesh.geometry.attributes.position as THREE.BufferAttribute;
      (attr.array as Float32Array).set(net.basePositions);
      attr.needsUpdate = true;
    }

    this.updateKeeperPose({ diveX: 0, diveY: 1.0 }, 0, 0.085, 0.4);
    this.updateShooterAnimation(0);
    this.setAimPreview(null);
    this.setKeeperMarker(null);
    this.updateResponsiveCameraTarget();
  }

  public setKeeperVisibility(visible: boolean): void {
    this.keeperGroup.visible = visible;
  }

  public setShooterVisibility(visible: boolean): void {
    this.shooterGroup.visible = visible;
  }

  public setAimPreview(shot: ShotInput | null): void {
    if (!shot) {
      this.aimArcLine.geometry.setDrawRange(0, 0);
      this.aimTargetRing.visible = false;
      return;
    }

    const posAttr = this.aimArcLine.geometry.attributes.position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    const steps = 20;
    const startZ = FIELD.PENALTY_SPOT_Z;
    const startY = FIELD.BALL_RADIUS + 0.05;

    // Curve visualization bows opposite the final Magnus curl so gesture feels intuitive:
    // Positive spin bows right (+X) and curls back left (-X) into target.
    const bowX = shot.spin * 1.45;
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const z = startZ * (1 - u);
      const curveOffset = 4 * u * (1 - u) * bowX;
      const x = shot.targetX * u + curveOffset;
      const arcLift = 4 * u * (1 - u) * (0.28 + (1 - shot.power) * 0.45);
      const y = startY + (shot.targetY - startY) * u + arcLift;
      arr[i * 3] = x;
      arr[i * 3 + 1] = Math.max(0.08, y);
      arr[i * 3 + 2] = z;
    }
    posAttr.needsUpdate = true;
    this.aimArcLine.geometry.setDrawRange(0, steps + 1);

    // Tint color smoothly from bright green (accurate sweet spot) to orange/red (overpowered spray)
    const mat = this.aimArcLine.material as THREE.LineBasicMaterial;
    const rMat = this.aimTargetRing.material as THREE.MeshBasicMaterial;
    if (shot.power > 0.85) {
      mat.color.set('#fb7185');
      rMat.color.set('#fb7185');
    } else if (shot.power > 0.72) {
      mat.color.set('#fbbf24');
      rMat.color.set('#fbbf24');
    } else {
      mat.color.set('#4ade80');
      rMat.color.set('#4ade80');
    }

    this.aimTargetRing.position.set(shot.targetX, shot.targetY, 0.06);
    this.aimTargetRing.visible = true;
  }

  public setKeeperMarker(dive: KeeperInput | null): void {
    if (!dive) {
      this.keeperMarker.visible = false;
      return;
    }
    this.keeperMarker.position.set(dive.diveX, dive.diveY, FIELD.KEEPER_Z + 0.08);
    this.keeperMarker.visible = true;
  }

  public projectClientToGoalPlane(clientX: number, clientY: number): { x: number; y: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const hit = new THREE.Vector3();
    const ok = this.raycaster.ray.intersectPlane(this.goalPlane, hit);
    if (!ok) return null;
    return { x: hit.x, y: hit.y };
  }

  public applySimulationFrame(sim: SimulationResult, elapsed: number, isReplay = false): void {
    // Interpolate ball position & orientation from compact stride-8 trajectory frames
    const frames = sim.frames;
    const count = frames.length / 8;
    if (count > 0) {
      const tClamped = Math.max(0, Math.min(elapsed, frames[(count - 1) * 8]));
      let lo = 0;
      let hi = count - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (frames[mid * 8] <= tClamped) lo = mid;
        else hi = mid;
      }
      const i0 = lo * 8;
      const i1 = hi * 8;
      const t0 = frames[i0];
      const t1 = frames[i1];
      const alpha = t1 > t0 ? clamp((tClamped - t0) / (t1 - t0), 0, 1) : 0;

      const x = frames[i0 + 1] + (frames[i1 + 1] - frames[i0 + 1]) * alpha;
      const y = frames[i0 + 2] + (frames[i1 + 2] - frames[i0 + 2]) * alpha;
      const z = frames[i0 + 3] + (frames[i1 + 3] - frames[i0 + 3]) * alpha;

      this.ball.position.set(x, y, z);

      const q0 = new THREE.Quaternion(frames[i0 + 4], frames[i0 + 5], frames[i0 + 6], frames[i0 + 7]);
      const q1 = new THREE.Quaternion(frames[i1 + 4], frames[i1 + 5], frames[i1 + 6], frames[i1 + 7]);
      this.ball.quaternion.slerpQuaternions(q0, q1, alpha);

      // Ground contact shadow fades and expands slightly with ball height
      this.ballShadow.position.set(x, 0.015, z);
      const hNorm = clamp(y / 3.5, 0, 1);
      this.ballShadow.scale.setScalar(1 + hNorm * 0.9);
      (this.ballShadow.material as THREE.MeshBasicMaterial).opacity = 0.45 * (1 - hNorm * 0.65);

      // Push point into flight ribbon trail
      if (elapsed < 1.1 && this.trailCount < this.trailPositions.length / 3) {
        const lastIdx = (this.trailCount - 1) * 3;
        if (
          this.trailCount === 0 ||
          Math.hypot(
            x - this.trailPositions[lastIdx],
            y - this.trailPositions[lastIdx + 1],
            z - this.trailPositions[lastIdx + 2]
          ) > 0.25
        ) {
          this.trailPositions[this.trailCount * 3] = x;
          this.trailPositions[this.trailCount * 3 + 1] = y;
          this.trailPositions[this.trailCount * 3 + 2] = z;
          this.trailCount++;
          this.trailLine.geometry.attributes.position.needsUpdate = true;
          this.trailLine.geometry.setDrawRange(0, this.trailCount);
        }
      }
    }

    // Drive goalkeeper with exact physics pose
    this.updateKeeperPose(sim.keeper, elapsed, sim.keeperReactionTime, sim.keeperDiveDuration);

    // Shooter follow-through animation
    this.updateShooterAnimation(elapsed);

    // Trigger net ripple deformation on exact impact moment
    if (sim.netImpact && elapsed >= sim.netImpact.t) {
      this.activeNetImpact = sim.netImpact;
      this.netWaveTime = elapsed - sim.netImpact.t;
    }

    // Smooth camera tracking
    if (isReplay) {
      // Dramatic low-angle side-behind-goal broadcast replay angle
      const side = sim.effectiveShot.targetX >= 0 ? -1 : 1;
      const targetPos = new THREE.Vector3(side * 6.8, 2.05, -3.6 + elapsed * 1.4);
      const targetLook = new THREE.Vector3(
        this.ball.position.x * 0.55,
        Math.max(0.9, this.ball.position.y * 0.6),
        this.ball.position.z * 0.45
      );
      this.currentCamPos.lerp(targetPos, 0.14);
      this.currentCamLook.lerp(targetLook, 0.18);
    } else {
      const followX = this.ball.position.x * 0.2;
      const followZ = this.baseCamPos.z - clamp((FIELD.PENALTY_SPOT_Z - this.ball.position.z) * 0.14, 0, 2.2);
      const targetPos = new THREE.Vector3(followX, this.baseCamPos.y, followZ);
      const targetLook = new THREE.Vector3(
        this.ball.position.x * 0.32,
        Math.max(1.05, this.baseCamLook.y + (this.ball.position.y - 1.0) * 0.12),
        0
      );
      this.currentCamPos.lerp(targetPos, 0.08);
      this.currentCamLook.lerp(targetLook, 0.12);
    }
  }

  public render(dt: number): void {
    this.clockTime += dt;

    // Gentle idle menu orbit
    if (this.viewMode === 'menu') {
      const orbitX = Math.sin(this.clockTime * 0.22) * 3.4;
      const orbitY = this.baseCamPos.y + Math.sin(this.clockTime * 0.18) * 0.3;
      this.currentCamPos.lerp(new THREE.Vector3(orbitX, orbitY, this.baseCamPos.z), 0.05);
      this.currentCamLook.lerp(new THREE.Vector3(0, 1.32, 0), 0.05);
    } else if (this.trailCount === 0) {
      // Return smoothly to base responsive camera when aiming
      this.currentCamPos.lerp(this.baseCamPos, 0.1);
      this.currentCamLook.lerp(this.baseCamLook, 0.1);
    }

    this.camera.position.copy(this.currentCamPos);
    this.camera.lookAt(this.currentCamLook);

    // Animate net ripple deformation
    if (this.activeNetImpact) {
      this.updateNetDeformation(this.activeNetImpact, this.netWaveTime);
    }

    // Animate stadium crowd (gentle sway + ecstatic jumping after a goal!)
    if (this.crowd) {
      this.crowdExcitement = Math.max(0, this.crowdExcitement - dt * 0.48);
      const dummy = new THREE.Object3D();
      const count = this.crowd.mesh.count;
      const jumpAmp = 0.04 + this.crowdExcitement * 0.34;
      const freq = 2.0 + this.crowdExcitement * 6.5;
      for (let i = 0; i < count; i++) {
        const yOff = Math.abs(Math.sin(this.clockTime * freq + this.crowd.phase[i])) * jumpAmp;
        dummy.position.set(this.crowd.x[i], this.crowd.baseY[i] + yOff, this.crowd.z[i]);
        dummy.rotation.set(0, Math.atan2(-this.crowd.x[i], 10 - this.crowd.z[i]), 0);
        dummy.updateMatrix();
        this.crowd.mesh.setMatrixAt(i, dummy.matrix);
      }
      this.crowd.mesh.instanceMatrix.needsUpdate = true;
    }

    this.renderer.render(this.scene, this.camera);
  }

  private updateKeeperPose(
    dive: KeeperInput,
    t: number,
    reactionTime: number,
    diveDuration: number
  ): void {
    const pose = evaluateKeeperPose(dive, t, reactionTime, diveDuration);
    this.keeperGroup.position.set(pose.hipX, pose.hipY, pose.hipZ);
    this.keeperGroup.rotation.z = pose.leanZ;

    // Slight forward lean while ready
    this.keeperGroup.rotation.x = 0.08 * (1 - pose.diveProgress);

    // Subtle idle bounce before dive
    if (t <= 0.001) {
      this.keeperGroup.position.y = 0.96 + Math.sin(this.clockTime * 3.8) * 0.03;
    }

    // Expressive arm reach toward dive direction
    const dirX = dive.diveX >= 0 ? 1 : -1;
    const p = pose.diveProgress;
    const isCenter = Math.abs(dive.diveX) < 0.35;

    if (isCenter) {
      this.kLeftArm.rotation.z = 0.65 + p * 1.4;
      this.kRightArm.rotation.z = -0.65 - p * 1.4;
      this.kLeftLeg.rotation.z = -0.18;
      this.kRightLeg.rotation.z = 0.18;
    } else if (dirX > 0) {
      // Diving right (+X): right arm leads overhead toward post
      this.kRightArm.rotation.z = -0.55 - p * 2.25;
      this.kLeftArm.rotation.z = 0.55 + p * 1.45;
      this.kRightLeg.rotation.z = 0.14 + p * 0.2;
      this.kLeftLeg.rotation.z = -0.18 - p * 0.25;
    } else {
      // Diving left (-X): left arm leads overhead toward post
      this.kLeftArm.rotation.z = 0.55 + p * 2.25;
      this.kRightArm.rotation.z = -0.55 - p * 1.45;
      this.kLeftLeg.rotation.z = -0.14 - p * 0.2;
      this.kRightLeg.rotation.z = 0.18 + p * 0.25;
    }

    // Update glove positions slight visual pulse on save
    const gloveScale = 1 + (p > 0.25 && p < 0.95 ? 0.12 : 0);
    this.kGloveL.scale.setScalar(gloveScale);
    this.kGloveR.scale.setScalar(gloveScale);
  }

  private updateShooterAnimation(elapsed: number): void {
    // Shooter stands slightly left-behind the ball, runs up subtly, and swings right leg through
    const kickP = clamp(elapsed / 0.28, 0, 1);
    const follow = clamp((elapsed - 0.08) / 0.55, 0, 1);

    this.shooterGroup.position.set(
      -0.68 + follow * 0.32,
      0,
      FIELD.PENALTY_SPOT_Z + 1.05 - kickP * 0.65 - follow * 0.25
    );
    this.shooterGroup.rotation.y = 0.14;

    if (elapsed <= 0.001) {
      this.sRightLeg.rotation.x = 0.15;
      this.sLeftLeg.rotation.x = -0.05;
      this.sLeftArm.rotation.x = 0.12;
      this.sRightArm.rotation.x = -0.18;
    } else if (elapsed < 0.35) {
      const swing = Math.sin(clamp(elapsed / 0.16, 0, 1) * Math.PI * 0.5);
      this.sRightLeg.rotation.x = 0.45 - swing * 1.55;
      this.sLeftLeg.rotation.x = 0.18;
      this.sLeftArm.rotation.x = -0.65 * swing;
      this.sRightArm.rotation.x = 0.55 * swing;
    } else {
      const relax = clamp((elapsed - 0.35) / 0.8, 0, 1);
      this.sRightLeg.rotation.x = -1.1 + relax * 1.05;
      this.sLeftLeg.rotation.x = 0.18 * (1 - relax);
      this.sLeftArm.rotation.x = -0.65 * (1 - relax);
      this.sRightArm.rotation.x = 0.55 * (1 - relax);
    }
  }

  private updateNetDeformation(impact: NetImpactInfo, waveT: number): void {
    const decay = Math.exp(-waveT * 2.6);
    const osc = Math.sin(waveT * 18.0) * 0.32 + Math.cos(waveT * 9.5) * 0.68;
    const strength = clamp(impact.speed / 19, 0.25, 1.0) * 0.88 * decay * Math.max(-0.35, osc);
    const wp = new THREE.Vector3();

    for (const net of this.nets) {
      const attr = net.mesh.geometry.attributes.position as THREE.BufferAttribute;
      const pos = attr.array as Float32Array;
      const base = net.basePositions;
      const count = attr.count;

      for (let i = 0; i < count; i++) {
        const ix = i * 3;
        const bx = base[ix];
        const by = base[ix + 1];
        const bz = base[ix + 2];

        // Compute world coords for distance to impact point without per-vertex allocation
        wp.set(bx, by, bz).applyMatrix4(net.mesh.matrixWorld);
        const dist = Math.hypot(wp.x - impact.x, wp.y - impact.y, wp.z - impact.z);
        const falloff = Math.exp(-(dist * dist) / 2.2);

        // Anchor bottom edge and front post edge so net never tears off the frame
        let anchor = 1;
        if (wp.y < 0.08) anchor = 0;
        if (wp.z > -0.08) anchor = 0;
        if (net.wall === 'back' && (Math.abs(wp.x) > FIELD.GOAL_HALF_WIDTH - 0.08 || wp.y > FIELD.GOAL_HEIGHT - 0.08)) {
          anchor *= 0.25;
        }

        const push = strength * falloff * anchor;

        if (net.wall === 'back') {
          pos[ix] = bx;
          pos[ix + 1] = by;
          pos[ix + 2] = bz + push; // local +Z faces world -Z (outward behind goal)
        } else {
          // For left (rotY +PI/2), right (rotY -PI/2), and top (rotX +PI/2),
          // local +Z points inward into the goal box, so -push bulges outward.
          pos[ix] = bx;
          pos[ix + 1] = by;
          pos[ix + 2] = bz - push;
        }
      }
      attr.needsUpdate = true;
    }
  }

  private buildSky(): void {
    const skyGeo = new THREE.SphereGeometry(85, 24, 16);
    const skyMat = new THREE.MeshBasicMaterial({
      map: createNightSkyTexture(),
      side: THREE.BackSide,
      fog: false,
    });
    const sky = new THREE.Mesh(skyGeo, skyMat);
    this.scene.add(sky);
  }

  private buildPitch(): void {
    const pitch = createPitchTexture();
    const geo = new THREE.PlaneGeometry(pitch.width, pitch.depth);
    const mat = new THREE.MeshStandardMaterial({
      map: pitch.texture,
      roughness: 0.88,
      metalness: 0.02,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(0, 0, pitch.centerZ);
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    // Outer stadium apron (dark synthetic turf)
    const apron = new THREE.Mesh(
      new THREE.PlaneGeometry(160, 120),
      new THREE.MeshStandardMaterial({ color: '#0f2922', roughness: 0.96 })
    );
    apron.rotation.x = -Math.PI / 2;
    apron.position.set(0, -0.02, 10);
    apron.receiveShadow = true;
    this.scene.add(apron);

    // Advertising LED boards behind goal & along sides
    const adTex = createAdBoardTexture();
    const adMat = new THREE.MeshStandardMaterial({
      map: adTex,
      emissiveMap: adTex,
      emissive: new THREE.Color('#ffffff'),
      emissiveIntensity: 0.28,
      roughness: 0.45,
    });
    const backBoard = new THREE.Mesh(new THREE.BoxGeometry(56, 1.0, 0.25), adMat);
    backBoard.position.set(0, 0.5, -5.8);
    this.scene.add(backBoard);

    const sideBoardL = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.0, 38), adMat);
    sideBoardL.position.set(-28, 0.5, 13);
    this.scene.add(sideBoardL);

    const sideBoardR = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.0, 38), adMat);
    sideBoardR.position.set(28, 0.5, 13);
    this.scene.add(sideBoardR);

    // Corner flags
    for (const sx of [-1, 1]) {
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.03, 0.03, 1.5, 8),
        new THREE.MeshStandardMaterial({ color: '#fde047' })
      );
      pole.position.set(sx * 32, 0.75, 0);
      this.scene.add(pole);

      const flag = new THREE.Mesh(
        new THREE.PlaneGeometry(0.45, 0.3),
        new THREE.MeshStandardMaterial({ color: '#f97316', side: THREE.DoubleSide })
      );
      flag.position.set(sx * 32 + sx * 0.22, 1.32, 0);
      this.scene.add(flag);
    }
  }

  private buildStadiumStands(): void {
    const concreteMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.92 });
    const railMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.65 });

    // Three-sided bowl behind goal and sides
    const tiers = 6;
    for (let i = 0; i < tiers; i++) {
      const y = 0.8 + i * 1.15;
      const zBack = -8.5 - i * 1.85;
      const step = new THREE.Mesh(new THREE.BoxGeometry(62, 1.15, 1.85), concreteMat);
      step.position.set(0, y, zBack);
      this.scene.add(step);

      // Side stands
      const sideX = 31 + i * 1.85;
      const sideL = new THREE.Mesh(new THREE.BoxGeometry(1.85, 1.15, 44), concreteMat);
      sideL.position.set(-sideX, y, 12);
      this.scene.add(sideL);

      const sideR = new THREE.Mesh(new THREE.BoxGeometry(1.85, 1.15, 44), concreteMat);
      sideR.position.set(sideX, y, 12);
      this.scene.add(sideR);
    }

    // Stadium roof overhang with subtle rim LED strip
    const roof = new THREE.Mesh(
      new THREE.BoxGeometry(74, 0.9, 10),
      new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.7 })
    );
    roof.position.set(0, 12.2, -15.5);
    roof.rotation.x = 0.08;
    this.scene.add(roof);

    const rimStrip = new THREE.Mesh(
      new THREE.BoxGeometry(72, 0.16, 0.2),
      new THREE.MeshBasicMaterial({ color: '#38bdf8' })
    );
    rimStrip.position.set(0, 11.4, -10.7);
    this.scene.add(rimStrip);

    // Upper wall backdrop
    const wall = new THREE.Mesh(new THREE.BoxGeometry(74, 13, 0.6), railMat);
    wall.position.set(0, 6.2, -20.5);
    this.scene.add(wall);
  }

  private rebuildCrowd(): void {
    if (this.crowd) {
      this.crowdGroup.remove(this.crowd.mesh);
      this.crowd.mesh.geometry.dispose();
      (this.crowd.mesh.material as THREE.Material).dispose();
      this.crowd = null;
    }

    const total = this.quality === 'high' ? 520 : this.quality === 'medium' ? 280 : 120;
    const bodyGeo = new THREE.BoxGeometry(0.46, 0.78, 0.3);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.05 });
    const mesh = new THREE.InstancedMesh(bodyGeo, mat, total);

    const baseY = new Float32Array(total);
    const phase = new Float32Array(total);
    const xs = new Float32Array(total);
    const zs = new Float32Array(total);

    const palette = [
      '#0ea5e9',
      '#e11d48',
      '#f8fafc',
      '#facc15',
      '#16a34a',
      '#fb923c',
      '#a855f7',
      '#334155',
    ];

    let seed = 777;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    for (let i = 0; i < total; i++) {
      const tier = Math.floor(rand() * 6);
      const isSide = rand() < 0.25;
      let x = 0;
      let z = 0;
      if (isSide) {
        const side = rand() < 0.5 ? -1 : 1;
        x = side * (31 + tier * 1.85);
        z = -4 + rand() * 34;
      } else {
        x = (rand() * 2 - 1) * 28.5;
        z = -8.5 - tier * 1.85 + (rand() - 0.5) * 0.45;
      }
      const y = 1.68 + tier * 1.15;

      xs[i] = x;
      zs[i] = z;
      baseY[i] = y;
      phase[i] = rand() * Math.PI * 2;

      dummy.position.set(x, y, z);
      dummy.rotation.set(0, Math.atan2(-x, 10 - z), 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);

      color.set(palette[Math.floor(rand() * palette.length)]);
      mesh.setColorAt(i, color);
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

    this.crowdGroup.add(mesh);
    this.crowd = { mesh, baseY, phase, x: xs, z: zs };
  }

  private buildFloodlights(): void {
    const glowTex = createGlowTexture();
    const towerPositions = [
      new THREE.Vector3(-25, 0, -13),
      new THREE.Vector3(25, 0, -13),
      new THREE.Vector3(-28, 0, 14),
      new THREE.Vector3(28, 0, 14),
    ];

    const poleMat = new THREE.MeshStandardMaterial({ color: '#475569', metalness: 0.65, roughness: 0.4 });
    const bankMat = new THREE.MeshBasicMaterial({ color: '#f8fafc' });

    towerPositions.forEach((p, idx) => {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.52, 20, 8), poleMat);
      pole.position.set(p.x, 10, p.z);
      this.scene.add(pole);

      const bank = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.2, 0.6), bankMat);
      bank.position.set(p.x, 20.2, p.z);
      bank.lookAt(0, 0, 6);
      this.scene.add(bank);

      // Soft radial glow halo sprite
      const spriteMat = new THREE.SpriteMaterial({
        map: glowTex,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const halo = new THREE.Sprite(spriteMat);
      halo.position.copy(bank.position);
      halo.scale.set(16, 16, 1);
      this.scene.add(halo);

      // Subtle volumetric light cone for front towers
      if (idx < 2) {
        const beamGeo = new THREE.ConeGeometry(9.5, 29, 16, 1, true);
        const beamMat = new THREE.MeshBasicMaterial({
          color: '#dbeafe',
          transparent: true,
          opacity: 0.045,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
        });
        const beam = new THREE.Mesh(beamGeo, beamMat);
        beam.position.set(p.x * 0.52, 10.5, p.z * 0.35);
        beam.lookAt(0, 0, 7);
        beam.rotateX(-Math.PI / 2);
        this.scene.add(beam);
        this.lightBeams.push(beam);
      }
    });
  }

  private buildGoalAndNet(): void {
    const postX = FIELD.GOAL_HALF_WIDTH + FIELD.POST_RADIUS;
    const barY = FIELD.GOAL_HEIGHT + FIELD.POST_RADIUS;
    const depth = FIELD.GOAL_DEPTH;

    const frameMat = new THREE.MeshStandardMaterial({
      color: '#f8fafc',
      roughness: 0.28,
      metalness: 0.35,
    });

    // Left post
    const leftPost = new THREE.Mesh(
      new THREE.CylinderGeometry(FIELD.POST_RADIUS, FIELD.POST_RADIUS, barY, 16),
      frameMat
    );
    leftPost.position.set(-postX, barY * 0.5, 0);
    leftPost.castShadow = true;
    this.scene.add(leftPost);

    // Right post
    const rightPost = new THREE.Mesh(
      new THREE.CylinderGeometry(FIELD.POST_RADIUS, FIELD.POST_RADIUS, barY, 16),
      frameMat
    );
    rightPost.position.set(postX, barY * 0.5, 0);
    rightPost.castShadow = true;
    this.scene.add(rightPost);

    // Crossbar
    const crossbar = new THREE.Mesh(
      new THREE.CylinderGeometry(FIELD.POST_RADIUS, FIELD.POST_RADIUS, postX * 2 + FIELD.POST_RADIUS * 2, 16),
      frameMat
    );
    crossbar.rotation.z = Math.PI / 2;
    crossbar.position.set(0, barY, 0);
    crossbar.castShadow = true;
    this.scene.add(crossbar);

    // Rear support stanchions & bottom ground bar
    const supportMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', metalness: 0.4, roughness: 0.5 });
    for (const sx of [-1, 1]) {
      const rearPost = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, FIELD.GOAL_HEIGHT, 10), supportMat);
      rearPost.position.set(sx * postX, FIELD.GOAL_HEIGHT * 0.5, -depth);
      this.scene.add(rearPost);

      const topArm = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, depth, 10), supportMat);
      topArm.rotation.x = Math.PI / 2;
      topArm.position.set(sx * postX, FIELD.GOAL_HEIGHT, -depth * 0.5);
      this.scene.add(topArm);

      const botArm = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, depth, 10), supportMat);
      botArm.rotation.x = Math.PI / 2;
      botArm.position.set(sx * postX, 0.03, -depth * 0.5);
      this.scene.add(botArm);
    }

    const rearBar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, postX * 2, 10), supportMat);
    rearBar.rotation.z = Math.PI / 2;
    rearBar.position.set(0, 0.03, -depth);
    this.scene.add(rearBar);

    // Procedurally textured deformable net meshes
    const baseNetTex = createNetTexture();
    const makeNetPanel = (
      width: number,
      height: number,
      segX: number,
      segY: number,
      repeatX: number,
      repeatY: number,
      wall: DeformableNet['wall'],
      setup: (m: THREE.Mesh) => void
    ) => {
      const tex = baseNetTex.clone();
      tex.needsUpdate = true;
      tex.repeat.set(repeatX, repeatY);

      const geo = new THREE.PlaneGeometry(width, height, segX, segY);
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: 0.86,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      setup(mesh);
      mesh.updateMatrixWorld(true);
      this.scene.add(mesh);

      const basePositions = new Float32Array(
        (geo.attributes.position as THREE.BufferAttribute).array as Float32Array
      );
      this.nets.push({ mesh, basePositions, wall });
    };

    const goalW = FIELD.GOAL_WIDTH + FIELD.POST_RADIUS * 2;
    const goalH = FIELD.GOAL_HEIGHT;

    // Back net (faces -Z so positive local Z pushes net outward behind goal)
    makeNetPanel(goalW, goalH, 24, 10, 18, 6, 'back', (m) => {
      m.position.set(0, goalH * 0.5, -depth);
      m.rotation.y = Math.PI;
    });

    // Left net
    makeNetPanel(depth, goalH, 10, 10, 6, 6, 'left', (m) => {
      m.position.set(-postX, goalH * 0.5, -depth * 0.5);
      m.rotation.y = Math.PI / 2;
    });

    // Right net
    makeNetPanel(depth, goalH, 10, 10, 6, 6, 'right', (m) => {
      m.position.set(postX, goalH * 0.5, -depth * 0.5);
      m.rotation.y = -Math.PI / 2;
    });

    // Top net
    makeNetPanel(goalW, depth, 24, 8, 18, 6, 'top', (m) => {
      m.position.set(0, goalH, -depth * 0.5);
      m.rotation.x = Math.PI / 2;
    });
  }

  private buildGoalkeeper(): void {
    const skinMat = new THREE.MeshStandardMaterial({ color: '#f1c29b', roughness: 0.7 });
    this.kJerseyMat = new THREE.MeshStandardMaterial({ color: '#a3e635', roughness: 0.65 });
    this.kShortsMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.7 });
    this.kGloveMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.45 });
    const hairMat = new THREE.MeshStandardMaterial({ color: '#27272a', roughness: 0.8 });
    const bootMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.5 });

    // Torso centered slightly above hips (0,0,0 in keeperGroup = hips)
    this.kTorso = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.66, 0.28), this.kJerseyMat);
    this.kTorso.position.set(0, 0.34, 0);
    this.kTorso.castShadow = true;
    this.keeperGroup.add(this.kTorso);

    this.kChestBand = new THREE.Mesh(
      new THREE.BoxGeometry(0.51, 0.14, 0.29),
      new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.6 })
    );
    this.kChestBand.position.set(0, 0.42, 0);
    this.keeperGroup.add(this.kChestBand);

    this.kShorts = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.24, 0.27), this.kShortsMat);
    this.kShorts.position.set(0, -0.02, 0);
    this.keeperGroup.add(this.kShorts);

    // Head
    this.kHead = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), skinMat);
    this.kHead.position.set(0, 0.84, 0);
    this.kHead.castShadow = true;
    this.keeperGroup.add(this.kHead);

    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(0.165, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
      hairMat
    );
    hair.position.set(0, 0.86, -0.01);
    this.keeperGroup.add(hair);

    // Arms with oversized bright goalie gloves
    const makeArm = (side: -1 | 1): { group: THREE.Group; glove: THREE.Mesh } => {
      const grp = new THREE.Group();
      grp.position.set(side * 0.31, 0.56, 0);

      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.06, 0.64, 10), this.kJerseyMat);
      upper.position.set(0, -0.32, 0);
      upper.castShadow = true;
      grp.add(upper);

      const glove = new THREE.Mesh(new THREE.SphereGeometry(0.125, 12, 10), this.kGloveMat);
      glove.scale.set(1.15, 1.35, 0.72);
      glove.position.set(0, -0.7, 0.04);
      grp.add(glove);

      return { group: grp, glove };
    };

    const leftArmObj = makeArm(-1);
    const rightArmObj = makeArm(1);
    this.kLeftArm = leftArmObj.group;
    this.kRightArm = rightArmObj.group;
    this.kGloveL = leftArmObj.glove;
    this.kGloveR = rightArmObj.glove;
    this.keeperGroup.add(this.kLeftArm, this.kRightArm);

    // Legs
    const makeLeg = (side: -1 | 1): THREE.Group => {
      const grp = new THREE.Group();
      grp.position.set(side * 0.14, -0.1, 0);

      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.078, 0.42, 10), this.kShortsMat);
      thigh.position.set(0, -0.21, 0);
      grp.add(thigh);

      const calf = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.058, 0.42, 10), this.kJerseyMat);
      calf.position.set(0, -0.58, 0);
      grp.add(calf);

      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 0.24), bootMat);
      boot.position.set(0, -0.82, 0.06);
      grp.add(boot);

      return grp;
    };

    this.kLeftLeg = makeLeg(-1);
    this.kRightLeg = makeLeg(1);
    this.keeperGroup.add(this.kLeftLeg, this.kRightLeg);

    this.keeperGroup.position.set(0, 0.96, FIELD.KEEPER_Z);
    this.scene.add(this.keeperGroup);
  }

  private buildShooter(): void {
    const skinMat = new THREE.MeshStandardMaterial({ color: '#e6b893', roughness: 0.72 });
    this.sBodyMat = new THREE.MeshStandardMaterial({
      color: '#0ea5e9',
      roughness: 0.65,
      transparent: true,
      opacity: 0.88,
    });
    this.sShortsMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.7 });
    this.sSockMat = new THREE.MeshStandardMaterial({ color: '#fde047', roughness: 0.75 });
    const bootMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.45 });

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.62, 0.26), this.sBodyMat);
    torso.position.set(0, 1.24, 0);
    torso.castShadow = true;
    this.shooterGroup.add(torso);

    const shorts = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.24, 0.25), this.sShortsMat);
    shorts.position.set(0, 0.88, 0);
    this.shooterGroup.add(shorts);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.145, 14, 10), skinMat);
    head.position.set(0, 1.72, 0);
    head.castShadow = true;
    this.shooterGroup.add(head);

    const makeArm = (side: -1 | 1): THREE.Group => {
      const grp = new THREE.Group();
      grp.position.set(side * 0.28, 1.48, 0);
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.052, 0.56, 8), this.sBodyMat);
      arm.position.set(0, -0.28, 0);
      grp.add(arm);
      return grp;
    };

    this.sLeftArm = makeArm(-1);
    this.sRightArm = makeArm(1);
    this.shooterGroup.add(this.sLeftArm, this.sRightArm);

    const makeLeg = (side: -1 | 1): THREE.Group => {
      const grp = new THREE.Group();
      grp.position.set(side * 0.13, 0.82, 0);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.06, 0.44, 8), this.sShortsMat);
      leg.position.set(0, -0.22, 0);
      grp.add(leg);
      const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.36, 8), this.sSockMat);
      sock.position.set(0, -0.58, 0);
      grp.add(sock);
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.09, 0.24), bootMat);
      boot.position.set(0, -0.78, -0.05);
      grp.add(boot);
      return grp;
    };

    this.sLeftLeg = makeLeg(-1);
    this.sRightLeg = makeLeg(1);
    this.shooterGroup.add(this.sLeftLeg, this.sRightLeg);

    this.shooterGroup.position.set(-0.68, 0, FIELD.PENALTY_SPOT_Z + 1.05);
    this.scene.add(this.shooterGroup);
  }

  public dispose(): void {
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
