import {
  FIELD,
  PHYSICS,
  clamp,
  type KeeperInput,
  type NetImpactInfo,
  type ShotInput,
  type ShotOutcome,
  type SimEvent,
  type SimulationResult,
} from './constants.js';

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussianRandom(rng: () => number): number {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function normalizeQuat(q: Quat): void {
  const len = Math.hypot(q.x, q.y, q.z, q.w);
  if (len > 1e-8) {
    q.x /= len;
    q.y /= len;
    q.z /= len;
    q.w /= len;
  } else {
    q.x = 0;
    q.y = 0;
    q.z = 0;
    q.w = 1;
  }
}

function integrateQuat(q: Quat, w: Vec3, dt: number): void {
  const ox = w.x;
  const oy = w.y;
  const oz = w.z;
  const dqX = 0.5 * (ox * q.w + oy * q.z - oz * q.y);
  const dqY = 0.5 * (oy * q.w + oz * q.x - ox * q.z);
  const dqZ = 0.5 * (oz * q.w + ox * q.y - oy * q.x);
  const dqW = 0.5 * (-ox * q.x - oy * q.y - oz * q.z);
  q.x += dqX * dt;
  q.y += dqY * dt;
  q.z += dqZ * dt;
  q.w += dqW * dt;
  normalizeQuat(q);
}

/**
 * Computes goalkeeper center/extremities at simulation time `t`.
 * Shared between physics collision and 3D goalkeeper rendering so visual
 * saves always match physics saves 100%.
 */
export interface KeeperPose {
  /** Pelvis/hip center */
  hipX: number;
  hipY: number;
  hipZ: number;
  /** Roll angle around Z axis (radians; positive leans toward -X from shooter view) */
  leanZ: number;
  /** Progress of dive 0..1 */
  diveProgress: number;
  /** Reached glove/head/torso collision spheres */
  spheres: Array<{ x: number; y: number; z: number; r: number }>;
}

export function getKeeperTiming(dive: KeeperInput): {
  reactionTime: number;
  diveDuration: number;
} {
  const dist = Math.hypot(dive.diveX, Math.max(0, dive.diveY - 1.05));
  const reactionTime = 0.085;
  const diveDuration = clamp(0.27 + dist * 0.095, 0.28, 0.58);
  return { reactionTime, diveDuration };
}

export function evaluateKeeperPose(
  dive: KeeperInput,
  t: number,
  reactionTime: number,
  diveDuration: number
): KeeperPose {
  const rawP = clamp((t - reactionTime) / diveDuration, 0, 1);
  // Fast explosive launch, smooth landing ease-out
  const ease = rawP < 1 ? 1 - Math.pow(1 - rawP, 2.35) : 1;

  // Center of reach stops slightly short of full target because arm extends ~0.82 m
  const absX = Math.abs(dive.diveX);
  const dirX = dive.diveX >= 0 ? 1 : -1;
  const reachFactor = clamp(absX / 2.2, 0, 1);

  // Maximum horizontal body translation + arm extension gives ~3.35 m reach
  const targetHipX = dive.diveX - dirX * 0.68 * reachFactor;
  const hipX = targetHipX * ease;

  // Parabolic arc slightly above target during mid-flight
  const baseHipY = 0.96;
  const targetHipY = clamp(
    dive.diveY - 0.14 - 0.22 * reachFactor + (dive.diveY > 1.7 ? 0.14 : 0),
    0.42,
    1.62
  );
  const arcBoost = Math.sin(rawP * Math.PI) * 0.16 * (0.4 + 0.6 * reachFactor);
  const hipY = baseHipY + (targetHipY - baseHipY) * ease + arcBoost;
  const hipZ = FIELD.KEEPER_Z;

  // Lean angle: full horizontal dive for wide shots, near vertical for center shots
  const maxLean = (dive.diveY < 0.7 ? 1.38 : 1.18) * reachFactor;
  const leanZ = -dirX * maxLean * ease;

  // Up vector along torso (rotated around Z by leanZ)
  const ux = -Math.sin(leanZ);
  const uy = Math.cos(leanZ);
  // Side vector perpendicular to torso
  const rx = Math.cos(leanZ);
  const ry = Math.sin(leanZ);

  // Extended arm direction points toward dive target
  const armBiasX = dirX * (0.28 + 0.72 * ease * reachFactor);
  const armBiasY = clamp((dive.diveY - hipY) * 0.75, -0.3, 0.95);
  const armLen = Math.hypot(armBiasX, armBiasY) || 1;
  const ax = armBiasX / armLen;
  const ay = armBiasY / armLen;

  const torsoMidX = hipX + ux * 0.34;
  const torsoMidY = hipY + uy * 0.34;
  const shoulderX = hipX + ux * 0.62;
  const shoulderY = hipY + uy * 0.62;
  const headX = hipX + ux * 0.86;
  const headY = hipY + uy * 0.86;

  // Leading hand reaches furthest toward dive target
  const leadHandX =
    absX < 0.35
      ? hipX + (dive.diveX - hipX) * ease
      : shoulderX + ax * 0.82 * ease + dirX * 0.08 * ease;
  const leadHandY =
    absX < 0.35
      ? Math.max(0.45, hipY + (dive.diveY - hipY) * ease + 0.45 * (1 - ease * 0.3))
      : shoulderY + ay * 0.82 * ease;

  // Trailing arm assists close to head/torso
  const trailHandX = shoulderX + (ax * 0.52 - rx * dirX * 0.32) * ease;
  const trailHandY = shoulderY + (ay * 0.52 + ry * 0.25) * ease + 0.2 * (1 - ease);

  const kneesX = hipX - ux * 0.44;
  const kneesY = Math.max(0.2, hipY - uy * 0.44);
  const feetX = hipX - ux * 0.82;
  const feetY = Math.max(0.14, hipY - uy * 0.82);

  // Accurate yet generous-feeling collision spheres matching articulated keeper geometry
  const spheres: Array<{ x: number; y: number; z: number; r: number }> = [
    { x: hipX, y: hipY, z: hipZ, r: 0.28 },
    { x: torsoMidX, y: torsoMidY, z: hipZ, r: 0.3 },
    { x: shoulderX, y: shoulderY, z: hipZ, r: 0.27 },
    { x: headX, y: headY, z: hipZ, r: 0.21 },
    { x: leadHandX, y: leadHandY, z: hipZ, r: 0.25 },
    {
      x: (shoulderX + leadHandX) * 0.5,
      y: (shoulderY + leadHandY) * 0.5,
      z: hipZ,
      r: 0.2,
    },
    { x: trailHandX, y: trailHandY, z: hipZ, r: 0.21 },
    { x: kneesX, y: kneesY, z: hipZ, r: 0.24 },
    { x: feetX, y: feetY, z: hipZ, r: 0.22 },
  ];

  // If diving toward center-low, include direct center body block
  if (absX < 0.65 && dive.diveY < 0.9) {
    spheres.push({ x: hipX, y: 0.45, z: hipZ, r: 0.29 });
  }

  return { hipX, hipY, hipZ, leanZ, diveProgress: ease, spheres };
}

/**
 * Closest point on segment AB to point P, returns distance squared and collision info.
 */
function closestPointOnSegment(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number
): Vec3 {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const apx = px - ax;
  const apy = py - ay;
  const apz = pz - az;
  const abLenSq = abx * abx + aby * aby + abz * abz;
  const t = abLenSq > 1e-10 ? clamp((apx * abx + apy * aby + apz * abz) / abLenSq, 0, 1) : 0;
  return {
    x: ax + abx * t,
    y: ay + aby * t,
    z: az + abz * t,
  };
}

function resolveSphereVsSegment(
  pos: Vec3,
  vel: Vec3,
  angVel: Vec3,
  ballRadius: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  segRadius: number,
  restitution: number
): { hit: boolean; intensity: number } {
  const c = closestPointOnSegment(pos.x, pos.y, pos.z, ax, ay, az, bx, by, bz);
  const dx = pos.x - c.x;
  const dy = pos.y - c.y;
  const dz = pos.z - c.z;
  const distSq = dx * dx + dy * dy + dz * dz;
  const minDist = ballRadius + segRadius;

  if (distSq >= minDist * minDist) {
    return { hit: false, intensity: 0 };
  }

  const dist = Math.sqrt(Math.max(1e-10, distSq));
  const nx = dx / dist;
  const ny = dy / dist;
  const nz = dz / dist;

  // Push ball out of penetration
  const pen = minDist - dist;
  pos.x += nx * pen;
  pos.y += ny * pen;
  pos.z += nz * pen;

  const vn = vel.x * nx + vel.y * ny + vel.z * nz;
  if (vn >= 0) {
    return { hit: false, intensity: 0 };
  }

  const j = -(1 + restitution) * vn;
  vel.x += j * nx;
  vel.y += j * ny;
  vel.z += j * nz;

  // Slight tangential deflection & spin change on metallic post hit
  angVel.x *= 0.7;
  angVel.y += (vel.z * nx - vel.x * nz) * 0.4;
  angVel.z *= 0.7;

  return { hit: true, intensity: clamp(Math.abs(vn) / 28, 0.2, 1.0) };
}

/**
 * Converts a player's aim & power gesture into initial ball velocity and angular velocity,
 * accounting for gravity drop, air drag, and Magnus curve so aimed shots feel accurate.
 */
function buildInitialLaunch(
  shot: ShotInput,
  seed: number
): {
  effectiveShot: ShotInput;
  inaccuracyApplied: number;
  vel: Vec3;
  angVel: Vec3;
} {
  const rng = createRng(seed);
  const p = clamp(shot.power, 0.15, 1.0);
  const overPower =
    p > PHYSICS.POWER_ACCURACY_THRESHOLD
      ? (p - PHYSICS.POWER_ACCURACY_THRESHOLD) / (1 - PHYSICS.POWER_ACCURACY_THRESHOLD)
      : 0;
  const spreadFactor = overPower * overPower;

  // Too much power causes noticeable spray (especially upward/wide)
  const errX = gaussianRandom(rng) * PHYSICS.MAX_SPREAD_X * spreadFactor;
  const errY =
    (gaussianRandom(rng) * 0.65 + 0.35 * Math.abs(gaussianRandom(rng))) *
    PHYSICS.MAX_SPREAD_Y *
    spreadFactor;

  const effectiveShot: ShotInput = {
    targetX: clamp(shot.targetX + errX, -7.2, 7.2),
    targetY: clamp(shot.targetY + errY, 0.12, 5.2),
    power: p,
    spin: clamp(shot.spin, -1, 1),
  };

  const inaccuracyApplied = Math.hypot(errX, errY);

  // Speed mapped smoothly with power
  const speed = PHYSICS.MIN_SHOT_SPEED + (PHYSICS.MAX_SHOT_SPEED - PHYSICS.MIN_SHOT_SPEED) * Math.pow(p, 0.92);

  // Initial distance to goal target
  const dx = effectiveShot.targetX;
  const dy = effectiveShot.targetY - FIELD.BALL_RADIUS;
  const dz = -FIELD.PENALTY_SPOT_Z;
  const straightDist = Math.hypot(dx, dy, dz);
  const estTime = straightDist / (speed * 0.94);

  // Magnus acceleration compensation: player aims where ball ends up after curling
  const wy = effectiveShot.spin * PHYSICS.MAX_SPIN_RAD;
  const wx = -2.8 - p * 2.2; // slight realistic topspin so rockets dip cleanly
  const area = Math.PI * FIELD.BALL_RADIUS * FIELD.BALL_RADIUS;
  const kDrag = (0.5 * PHYSICS.AIR_DENSITY * PHYSICS.BALL_DRAG_COEFF * area) / FIELD.BALL_MASS;

  // Estimate lateral Magnus shift during flight: positive wy curves a -Z shot toward -X
  const estMagnusAx = (PHYSICS.MAGNUS_COEFF * wy * (-speed)) / FIELD.BALL_MASS;
  const magnusDriftX = 0.5 * estMagnusAx * estTime * estTime;

  // Compensate gravity drop and topspin dip so shots hit close to intended height.
  // Exact cross product: (ω × v)_y = wz*vx - wx*vz. With vz ≈ -speed, this is +wx*speed.
  // Since topspin uses wx < 0, estMagnusAy < 0 (downward dip).
  const estMagnusAy = (PHYSICS.MAGNUS_COEFF * (wx * speed)) / FIELD.BALL_MASS;
  const dragBoost = 1 + kDrag * straightDist * 0.42;

  const aimX = effectiveShot.targetX - magnusDriftX * 0.88;
  const aimY =
    effectiveShot.targetY -
    FIELD.BALL_RADIUS +
    0.5 * (PHYSICS.GRAVITY - estMagnusAy) * estTime * estTime;

  const dirLen = Math.hypot(aimX, aimY, dz);
  const launchSpeed = speed * dragBoost;

  const vel: Vec3 = {
    x: (aimX / dirLen) * launchSpeed,
    y: Math.max(1.2, (aimY / dirLen) * launchSpeed),
    z: (dz / dirLen) * launchSpeed,
  };

  const angVel: Vec3 = {
    x: wx,
    y: wy,
    z: -wy * 0.12,
  };

  return { effectiveShot, inaccuracyApplied, vel, angVel };
}

/**
 * Full authoritative fixed-timestep penalty kick simulation with swept substepping.
 * Identical on server (Node.js) and client (browser offline modes).
 */
export function simulatePenaltyShot(
  rawShot: ShotInput,
  rawKeeper: KeeperInput,
  seed: number,
  options?: { disableKeeper?: boolean }
): SimulationResult {
  const shot: ShotInput = {
    targetX: clamp(rawShot.targetX, -6.0, 6.0),
    targetY: clamp(rawShot.targetY, 0.12, 4.2),
    power: clamp(rawShot.power, 0.15, 1.0),
    spin: clamp(rawShot.spin, -1.0, 1.0),
  };
  const keeper: KeeperInput = {
    diveX: clamp(rawKeeper.diveX, -1.78, 1.78),
    diveY: clamp(rawKeeper.diveY, 0.2, 2.35),
  };

  const { effectiveShot, inaccuracyApplied, vel, angVel } = buildInitialLaunch(shot, seed);
  const { reactionTime, diveDuration } = getKeeperTiming(keeper);

  const pos: Vec3 = { x: 0, y: FIELD.BALL_RADIUS, z: FIELD.PENALTY_SPOT_Z };
  const quat: Quat = { x: 0, y: 0, z: 0, w: 1 };

  const area = Math.PI * FIELD.BALL_RADIUS * FIELD.BALL_RADIUS;
  const kDrag = (0.5 * PHYSICS.AIR_DENSITY * PHYSICS.BALL_DRAG_COEFF * area) / FIELD.BALL_MASS;
  const kMagnus = PHYSICS.MAGNUS_COEFF / FIELD.BALL_MASS;

  const postX = FIELD.GOAL_HALF_WIDTH + FIELD.POST_RADIUS;
  const barY = FIELD.GOAL_HEIGHT + FIELD.POST_RADIUS;
  const netBackZ = -FIELD.GOAL_DEPTH;
  const netSideX = FIELD.GOAL_HALF_WIDTH;
  const netTopY = FIELD.GOAL_HEIGHT;

  let hitPost = false;
  let hitKeeper = false;
  let hitNet = false;
  let scored = false;
  let goalTime: number | null = null;
  let netImpact: NetImpactInfo | null = null;
  let lastGroundSoundT = -1;
  let lastPostSoundT = -1;
  let lastNetSoundT = -1;
  let keeperContactCooldown = 0;
  let outcome: ShotOutcome = 'miss';

  const events: SimEvent[] = [
    { t: 0, type: 'kick', x: pos.x, y: pos.y, z: pos.z, intensity: shot.power },
  ];

  // Stride-8 flat array: [t, x, y, z, qx, qy, qz, qw]
  const frames: number[] = [0, pos.x, pos.y, pos.z, quat.x, quat.y, quat.z, quat.w];
  const sampleInterval = 1 / PHYSICS.SAMPLE_FPS;
  let nextSampleT = sampleInterval;

  let t = 0;
  const dt = PHYSICS.FIXED_DT;
  let postResultTimer = 0;

  while (t < PHYSICS.MAX_SIM_TIME) {
    // Determine adaptive substep count so fast ball never moves > 0.27 * BALL_RADIUS per substep
    const speed = Math.hypot(vel.x, vel.y, vel.z);
    const maxMove = FIELD.BALL_RADIUS * 0.27;
    const substeps = Math.max(1, Math.min(12, Math.ceil((speed * dt) / maxMove)));
    const sdt = dt / substeps;

    for (let s = 0; s < substeps; s++) {
      const prevZ = pos.z;

      // Aerodynamic forces: gravity, quadratic drag, Magnus effect
      const sp = Math.hypot(vel.x, vel.y, vel.z);
      const dragAx = -kDrag * sp * vel.x;
      const dragAy = -kDrag * sp * vel.y;
      const dragAz = -kDrag * sp * vel.z;

      // Magnus: w x v
      const magAx = kMagnus * (angVel.y * vel.z - angVel.z * vel.y);
      const magAy = kMagnus * (angVel.z * vel.x - angVel.x * vel.z);
      const magAz = kMagnus * (angVel.x * vel.y - angVel.y * vel.x);

      vel.x += (dragAx + magAx) * sdt;
      vel.y += (-PHYSICS.GRAVITY + dragAy + magAy) * sdt;
      vel.z += (dragAz + magAz) * sdt;

      // Natural spin decay in air
      const spinDecay = Math.exp(-0.22 * sdt);
      angVel.x *= spinDecay;
      angVel.y *= spinDecay;
      angVel.z *= spinDecay;

      // Integrate position and rotation
      pos.x += vel.x * sdt;
      pos.y += vel.y * sdt;
      pos.z += vel.z * sdt;
      integrateQuat(quat, angVel, sdt);

      const subT = t + (s + 1) * sdt;

      // 1. Ground collision
      if (pos.y < FIELD.BALL_RADIUS) {
        pos.y = FIELD.BALL_RADIUS;
        if (vel.y < -0.4) {
          const intensity = clamp(Math.abs(vel.y) / 14, 0.12, 0.9);
          vel.y = -vel.y * PHYSICS.GROUND_RESTITUTION;
          vel.x *= PHYSICS.GROUND_FRICTION;
          vel.z *= PHYSICS.GROUND_FRICTION;
          angVel.x = -vel.z / FIELD.BALL_RADIUS;
          angVel.z = vel.x / FIELD.BALL_RADIUS;
          if (subT - lastGroundSoundT > 0.14) {
            lastGroundSoundT = subT;
            events.push({ t: subT, type: 'ground', x: pos.x, y: pos.y, z: pos.z, intensity });
          }
        } else {
          vel.y = 0;
          vel.x *= Math.exp(-1.9 * sdt);
          vel.z *= Math.exp(-1.9 * sdt);
          angVel.x = -vel.z / FIELD.BALL_RADIUS;
          angVel.z = vel.x / FIELD.BALL_RADIUS;
        }
      }

      // 2. Goal posts and crossbar (swept capsule checks, cannot tunnel!)
      const pLeft = resolveSphereVsSegment(
        pos,
        vel,
        angVel,
        FIELD.BALL_RADIUS,
        -postX,
        0,
        0,
        -postX,
        barY,
        0,
        FIELD.POST_RADIUS,
        PHYSICS.POST_RESTITUTION
      );
      const pRight = resolveSphereVsSegment(
        pos,
        vel,
        angVel,
        FIELD.BALL_RADIUS,
        postX,
        0,
        0,
        postX,
        barY,
        0,
        FIELD.POST_RADIUS,
        PHYSICS.POST_RESTITUTION
      );
      const pTop = resolveSphereVsSegment(
        pos,
        vel,
        angVel,
        FIELD.BALL_RADIUS,
        -postX,
        barY,
        0,
        postX,
        barY,
        0,
        FIELD.POST_RADIUS,
        PHYSICS.POST_RESTITUTION
      );
      if (pLeft.hit || pRight.hit || pTop.hit) {
        hitPost = true;
        if (subT - lastPostSoundT > 0.12) {
          lastPostSoundT = subT;
          const intensity = Math.max(pLeft.intensity, pRight.intensity, pTop.intensity);
          events.push({ t: subT, type: 'post', x: pos.x, y: pos.y, z: pos.z, intensity });
        }
      }

      // 3. Back support stanchions inside net plane (subtle bounce)
      const backLeft = resolveSphereVsSegment(
        pos,
        vel,
        angVel,
        FIELD.BALL_RADIUS,
        -postX,
        0,
        netBackZ,
        -postX,
        netTopY,
        netBackZ,
        0.03,
        0.2
      );
      const backRight = resolveSphereVsSegment(
        pos,
        vel,
        angVel,
        FIELD.BALL_RADIUS,
        postX,
        0,
        netBackZ,
        postX,
        netTopY,
        netBackZ,
        0.03,
        0.2
      );
      if (backLeft.hit || backRight.hit) {
        vel.x *= 0.45;
        vel.z *= 0.45;
      }

      // 4. Goalkeeper collision (only before ball fully crosses goal line)
      if (keeperContactCooldown > 0) keeperContactCooldown -= sdt;
      if (!options?.disableKeeper && !scored && pos.z > -FIELD.BALL_RADIUS * 0.6 && Math.abs(pos.z - FIELD.KEEPER_Z) < 0.72) {
        const pose = evaluateKeeperPose(keeper, subT, reactionTime, diveDuration);
        for (let i = 0; i < pose.spheres.length; i++) {
          const spK = pose.spheres[i];
          const dx = pos.x - spK.x;
          const dy = pos.y - spK.y;
          const dz = pos.z - spK.z;
          const minD = FIELD.BALL_RADIUS + spK.r;
          const dSq = dx * dx + dy * dy + dz * dz;
          if (dSq < minD * minD) {
            const d = Math.sqrt(Math.max(1e-10, dSq));
            const nx = dx / d;
            const ny = dy / d;
            const nz = dz / d;
            const pen = minD - d;
            pos.x += nx * pen;
            pos.y += ny * pen;
            pos.z += nz * pen;

            const vn = vel.x * nx + vel.y * ny + vel.z * nz;
            if (vn < 0) {
              // Ensure parry bounces convincingly outward toward the pitch
              const j = -(1 + PHYSICS.KEEPER_RESTITUTION) * vn;
              vel.x += j * nx;
              vel.y += j * ny + 1.1;
              vel.z += j * nz;
              if (vel.z > -2 && vel.z < 3.5) {
                vel.z += 3.5;
              }
              vel.x *= 0.72;
              vel.y *= 0.72;

              if (keeperContactCooldown <= 0) {
                hitKeeper = true;
                keeperContactCooldown = 0.08;
                const intensity = clamp(Math.abs(vn) / 26, 0.35, 1.0);
                events.push({ t: subT, type: 'save', x: pos.x, y: pos.y, z: pos.z, intensity });
              }
            }
            break;
          }
        }
      }

      // 5. Net containment & damping (prevents ball passing through net from inside OR outside!)
      const inGoalX = Math.abs(pos.x) <= netSideX + FIELD.POST_RADIUS;
      const inGoalY = pos.y <= netTopY + FIELD.POST_RADIUS;

      if (pos.z < 0 && pos.z > netBackZ - 0.8) {
        // Inside goal mouth volume: collide against inner net walls
        if (scored || (inGoalX && inGoalY && prevZ <= 0)) {
          // Back net
          if (pos.z - FIELD.BALL_RADIUS < netBackZ && inGoalX && inGoalY) {
            const impactSpeed = Math.abs(vel.z);
            pos.z = netBackZ + FIELD.BALL_RADIUS;
            if (vel.z < 0) {
              vel.z = -vel.z * PHYSICS.NET_DAMPING;
              vel.x *= 0.42;
              vel.y *= 0.48;
              angVel.x *= 0.35;
              angVel.y *= 0.35;
              if (!netImpact && impactSpeed > 1.2) {
                netImpact = { t: subT, x: pos.x, y: pos.y, z: netBackZ, speed: impactSpeed, wall: 'back' };
              }
              if (subT - lastNetSoundT > 0.16 && impactSpeed > 1.5) {
                lastNetSoundT = subT;
                hitNet = true;
                events.push({
                  t: subT,
                  type: 'net',
                  x: pos.x,
                  y: pos.y,
                  z: pos.z,
                  intensity: clamp(impactSpeed / 22, 0.2, 1.0),
                });
              }
            }
          }

          // Side nets (inner face)
          if (pos.x + FIELD.BALL_RADIUS > netSideX && prevZ <= 0 && pos.z > netBackZ - 0.1 && inGoalY) {
            const impactSpeed = Math.abs(vel.x);
            pos.x = netSideX - FIELD.BALL_RADIUS;
            if (vel.x > 0) {
              vel.x = -vel.x * PHYSICS.NET_DAMPING;
              vel.z *= 0.45;
              if (!netImpact && impactSpeed > 1.2) {
                netImpact = { t: subT, x: netSideX, y: pos.y, z: pos.z, speed: impactSpeed, wall: 'right' };
              }
              if (subT - lastNetSoundT > 0.16 && impactSpeed > 1.5) {
                lastNetSoundT = subT;
                hitNet = true;
                events.push({
                  t: subT,
                  type: 'net',
                  x: pos.x,
                  y: pos.y,
                  z: pos.z,
                  intensity: clamp(impactSpeed / 18, 0.2, 1.0),
                });
              }
            }
          } else if (pos.x - FIELD.BALL_RADIUS < -netSideX && prevZ <= 0 && pos.z > netBackZ - 0.1 && inGoalY) {
            const impactSpeed = Math.abs(vel.x);
            pos.x = -netSideX + FIELD.BALL_RADIUS;
            if (vel.x < 0) {
              vel.x = -vel.x * PHYSICS.NET_DAMPING;
              vel.z *= 0.45;
              if (!netImpact && impactSpeed > 1.2) {
                netImpact = { t: subT, x: -netSideX, y: pos.y, z: pos.z, speed: impactSpeed, wall: 'left' };
              }
              if (subT - lastNetSoundT > 0.16 && impactSpeed > 1.5) {
                lastNetSoundT = subT;
                hitNet = true;
                events.push({
                  t: subT,
                  type: 'net',
                  x: pos.x,
                  y: pos.y,
                  z: pos.z,
                  intensity: clamp(impactSpeed / 18, 0.2, 1.0),
                });
              }
            }
          }

          // Top net (inner face)
          if (pos.y + FIELD.BALL_RADIUS > netTopY && prevZ <= 0 && pos.z > netBackZ - 0.1 && inGoalX) {
            const impactSpeed = Math.abs(vel.y);
            pos.y = netTopY - FIELD.BALL_RADIUS;
            if (vel.y > 0) {
              vel.y = -vel.y * PHYSICS.NET_DAMPING;
              vel.z *= 0.55;
              if (!netImpact && impactSpeed > 1.2) {
                netImpact = { t: subT, x: pos.x, y: netTopY, z: pos.z, speed: impactSpeed, wall: 'top' };
              }
              if (subT - lastNetSoundT > 0.16 && impactSpeed > 1.5) {
                lastNetSoundT = subT;
                hitNet = true;
                events.push({
                  t: subT,
                  type: 'net',
                  x: pos.x,
                  y: pos.y,
                  z: pos.z,
                  intensity: clamp(impactSpeed / 18, 0.2, 1.0),
                });
              }
            }
          }
        } else {
          // Ball outside goal volume: prevent passing into goal through outer side/top net
          const outerSideLimit = netSideX + FIELD.POST_RADIUS + FIELD.BALL_RADIUS;
          if (pos.z < -0.05 && pos.z > netBackZ && pos.y < netTopY + FIELD.POST_RADIUS) {
            if (Math.abs(pos.x) < outerSideLimit && Math.abs(pos.x) > netSideX) {
              const signX = pos.x >= 0 ? 1 : -1;
              pos.x = signX * outerSideLimit;
              if (vel.x * signX < 0) {
                vel.x = -vel.x * 0.25;
                if (subT - lastNetSoundT > 0.18) {
                  lastNetSoundT = subT;
                  hitNet = true;
                  events.push({ t: subT, type: 'net', x: pos.x, y: pos.y, z: pos.z, intensity: 0.45 });
                }
              }
            }
          }
        }
      }

      // 6. Goal detection: FIFA rule — entire ball completely crosses goal line inside frame
      if (
        !scored &&
        pos.z < -FIELD.BALL_RADIUS &&
        Math.abs(pos.x) < FIELD.GOAL_HALF_WIDTH &&
        pos.y < FIELD.GOAL_HEIGHT
      ) {
        scored = true;
        goalTime = subT;
        outcome = 'goal';
        events.push({ t: subT, type: 'goal', x: pos.x, y: pos.y, z: pos.z, intensity: 1.0 });
      }
    }

    t += dt;

    if (t >= nextSampleT) {
      frames.push(
        Number(t.toFixed(4)),
        Number(pos.x.toFixed(4)),
        Number(pos.y.toFixed(4)),
        Number(pos.z.toFixed(4)),
        Number(quat.x.toFixed(4)),
        Number(quat.y.toFixed(4)),
        Number(quat.z.toFixed(4)),
        Number(quat.w.toFixed(4))
      );
      nextSampleT += sampleInterval;
    }

    // Stop simulation early once outcome is resolved and follow-through completes
    if (scored) {
      postResultTimer += dt;
      if (postResultTimer > 1.05 && Math.hypot(vel.x, vel.y, vel.z) < 3.5) {
        break;
      }
      if (postResultTimer > 1.35) {
        break;
      }
    } else if (pos.z < -5.5 || Math.abs(pos.x) > 12 || (hitKeeper && t > 1.55)) {
      postResultTimer += dt;
      if (postResultTimer > 0.45) break;
    } else if (pos.z > 13.5 && vel.z > 0) {
      postResultTimer += dt;
      if (postResultTimer > 0.25) break;
    }
  }

  // Final outcome classification if no goal was scored
  if (!scored) {
    if (hitKeeper) {
      outcome = 'saved';
    } else if (hitPost) {
      outcome = 'post';
    } else {
      outcome = 'miss';
    }
  }

  // Ensure final frame is always stored
  const lastFrameT = frames[frames.length - 8];
  if (Math.abs(t - lastFrameT) > 0.002) {
    frames.push(
      Number(t.toFixed(4)),
      Number(pos.x.toFixed(4)),
      Number(pos.y.toFixed(4)),
      Number(pos.z.toFixed(4)),
      Number(quat.x.toFixed(4)),
      Number(quat.y.toFixed(4)),
      Number(quat.z.toFixed(4)),
      Number(quat.w.toFixed(4))
    );
  }

  return {
    outcome,
    shot,
    effectiveShot,
    keeper,
    inaccuracyApplied,
    hitPost,
    hitKeeper,
    hitNet,
    goalTime,
    duration: Number(t.toFixed(4)),
    events,
    netImpact,
    frames,
    keeperReactionTime: reactionTime,
    keeperDiveDuration: diveDuration,
  };
}
