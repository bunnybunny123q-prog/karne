export const FIELD = {
  GOAL_WIDTH: 3.66,
  GOAL_HALF_WIDTH: 1.83,
  GOAL_HEIGHT: 2.44,
  GOAL_DEPTH: 1.36,
  POST_RADIUS: 0.06,
  PENALTY_SPOT_Z: 11.0,
  BALL_RADIUS: 0.11,
  BALL_MASS: 0.43,
  KEEPER_Z: 0.28,
  PENALTY_BOX_WIDTH: 40.32,
  PENALTY_BOX_DEPTH: 16.5,
  SIX_YARD_WIDTH: 18.32,
  SIX_YARD_DEPTH: 5.5,
  PENALTY_ARC_RADIUS: 9.15,
} as const;

export const PHYSICS = {
  FIXED_DT: 1 / 240,
  GRAVITY: 9.81,
  AIR_DENSITY: 1.225,
  BALL_DRAG_COEFF: 0.24,
  MAGNUS_COEFF: 0.0042,
  MIN_SHOT_SPEED: 15.5,
  MAX_SHOT_SPEED: 34.5,
  MAX_SPIN_RAD: 18.5,
  GROUND_RESTITUTION: 0.56,
  GROUND_FRICTION: 0.96,
  POST_RESTITUTION: 0.68,
  KEEPER_RESTITUTION: 0.52,
  NET_DAMPING: 0.14,
  MAX_SIM_TIME: 2.75,
  SAMPLE_FPS: 60,
  POWER_ACCURACY_THRESHOLD: 0.72,
  MAX_SPREAD_X: 1.28,
  MAX_SPREAD_Y: 0.78,
} as const;

export const GAME_CONFIG = {
  REGULATION_KICKS: 5,
  MOVE_TIME_LIMIT_MS: 10_000,
  RECONNECT_GRACE_MS: 30_000,
  START_DELAY_MS: 550,
  POST_SHOT_WAIT_MS: 450,
  ROOM_CODE_LENGTH: 5,
  MAX_NICKNAME_LENGTH: 18,
} as const;

export type GameMode = 'online' | 'ai' | 'local2p' | 'training';
export type Difficulty = 'easy' | 'medium' | 'hard';
export type QualityLevel = 'high' | 'medium' | 'low';
export type ShotOutcome = 'goal' | 'saved' | 'post' | 'miss';
export type PlayerSlot = 0 | 1;

export interface TeamDef {
  id: string;
  name: string;
  shortName: string;
  primary: string;
  secondary: string;
  accent: string;
  keeperPrimary: string;
  keeperSecondary: string;
}

export const FICTIONAL_TEAMS: TeamDef[] = [
  {
    id: 'blyskawica',
    name: 'Błyskawica Gdynia',
    shortName: 'BŁG',
    primary: '#0ea5e9',
    secondary: '#f8fafc',
    accent: '#fde047',
    keeperPrimary: '#a3e635',
    keeperSecondary: '#1e293b',
  },
  {
    id: 'orly',
    name: 'Orły Krakówek',
    shortName: 'ORK',
    primary: '#e11d48',
    secondary: '#f8fafc',
    accent: '#fbbf24',
    keeperPrimary: '#f59e0b',
    keeperSecondary: '#111827',
  },
  {
    id: 'fala',
    name: 'Fala Szczecin',
    shortName: 'FAL',
    primary: '#1d4ed8',
    secondary: '#fb923c',
    accent: '#f8fafc',
    keeperPrimary: '#22d3ee',
    keeperSecondary: '#0f172a',
  },
  {
    id: 'zubry',
    name: 'Żubry Białystok',
    shortName: 'ŻUB',
    primary: '#16a34a',
    secondary: '#facc15',
    accent: '#0f172a',
    keeperPrimary: '#f43f5e',
    keeperSecondary: '#1e293b',
  },
  {
    id: 'iskra',
    name: 'Iskra Wrocław',
    shortName: 'ISK',
    primary: '#f97316',
    secondary: '#0f172a',
    accent: '#f8fafc',
    keeperPrimary: '#38bdf8',
    keeperSecondary: '#0c4a6e',
  },
  {
    id: 'smok',
    name: 'Smok Poznań',
    shortName: 'SMK',
    primary: '#7c3aed',
    secondary: '#f8fafc',
    accent: '#2dd4bf',
    keeperPrimary: '#fbbf24',
    keeperSecondary: '#1f2937',
  },
  {
    id: 'wicher',
    name: 'Wicher Gdańsk',
    shortName: 'WCH',
    primary: '#0f766e',
    secondary: '#f8fafc',
    accent: '#fca5a5',
    keeperPrimary: '#ec4899',
    keeperSecondary: '#111827',
  },
  {
    id: 'gwiazda',
    name: 'Gwiazda Katowice',
    shortName: 'GWK',
    primary: '#eab308',
    secondary: '#111827',
    accent: '#f8fafc',
    keeperPrimary: '#10b981',
    keeperSecondary: '#064e3b',
  },
];

export interface ShotInput {
  /** Horizontal aim point on goal plane in meters (-6..6) */
  targetX: number;
  /** Vertical aim point on goal plane in meters (0.1..4.2) */
  targetY: number;
  /** Normalized shot power (0.15..1.0) */
  power: number;
  /** Normalized curve spin (-1..1). Negative curves right (+X), positive curves left (-X) */
  spin: number;
}

export interface KeeperInput {
  /** Horizontal dive target in meters (-3.6..3.6) */
  diveX: number;
  /** Vertical dive target in meters (0.2..2.35) */
  diveY: number;
}

export interface SimEvent {
  t: number;
  type: 'kick' | 'post' | 'save' | 'net' | 'goal' | 'ground';
  x: number;
  y: number;
  z: number;
  intensity: number;
}

export interface NetImpactInfo {
  t: number;
  x: number;
  y: number;
  z: number;
  speed: number;
  wall: 'back' | 'left' | 'right' | 'top';
}

export interface TrajectoryFrame {
  t: number;
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
}

export interface SimulationResult {
  outcome: ShotOutcome;
  shot: ShotInput;
  effectiveShot: ShotInput;
  keeper: KeeperInput;
  inaccuracyApplied: number;
  hitPost: boolean;
  hitKeeper: boolean;
  hitNet: boolean;
  goalTime: number | null;
  duration: number;
  events: SimEvent[];
  netImpact: NetImpactInfo | null;
  /** Compact stride-based flat array [t, x, y, z, qx, qy, qz, qw, ...] */
  frames: number[];
  /** Keeper dive timing parameters shared identically */
  keeperReactionTime: number;
  keeperDiveDuration: number;
}

export interface KickRecord {
  round: number; // 1-based pair index
  shooterSlot: PlayerSlot;
  outcome: ShotOutcome;
  hitPost: boolean;
  timeout?: boolean;
}

export interface MatchScoreState {
  scores: [number, number];
  kicksTaken: [number, number];
  history: KickRecord[];
  phase: 'regulation' | 'sudden_death' | 'finished';
  winner: PlayerSlot | null;
  currentShooter: PlayerSlot;
  turnNumber: number; // 0-based overall kick index
  roundPair: number; // 1-based pair number
}

export interface PublicPlayerInfo {
  slot: PlayerSlot;
  nickname: string;
  teamId: string;
  connected: boolean;
  ready: boolean;
  hasSubmitted: boolean;
  rematchRequested: boolean;
}

export interface RoomSnapshot {
  code: string;
  status: 'waiting' | 'aiming' | 'animating' | 'finished';
  players: [PublicPlayerInfo | null, PublicPlayerInfo | null];
  match: MatchScoreState;
  turnDeadlineMs: number | null;
  serverNowMs: number;
  forfeitReason?: string;
  disconnectDeadlineMs?: { slot: PlayerSlot; deadlineMs: number } | null;
}

export function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export function sanitizeNickname(raw: unknown): string {
  if (typeof raw !== 'string') return 'Gracz';
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .trim()
    .slice(0, GAME_CONFIG.MAX_NICKNAME_LENGTH);
  return cleaned.length > 0 ? cleaned : 'Gracz';
}

export function sanitizeShotInput(raw: unknown): ShotInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const targetX = Number(obj.targetX);
  const targetY = Number(obj.targetY);
  const power = Number(obj.power);
  const spin = Number(obj.spin);
  if (
    !Number.isFinite(targetX) ||
    !Number.isFinite(targetY) ||
    !Number.isFinite(power) ||
    !Number.isFinite(spin)
  ) {
    return null;
  }
  return {
    targetX: clamp(targetX, -6.0, 6.0),
    targetY: clamp(targetY, 0.12, 4.2),
    power: clamp(power, 0.15, 1.0),
    spin: clamp(spin, -1.0, 1.0),
  };
}

export function sanitizeKeeperInput(raw: unknown): KeeperInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const diveX = Number(obj.diveX);
  const diveY = Number(obj.diveY);
  if (!Number.isFinite(diveX) || !Number.isFinite(diveY)) {
    return null;
  }
  return {
    diveX: clamp(diveX, -1.78, 1.78),
    diveY: clamp(diveY, 0.2, 2.35),
  };
}

export function getTeamById(id: string): TeamDef {
  return FICTIONAL_TEAMS.find((t) => t.id === id) ?? FICTIONAL_TEAMS[0];
}
