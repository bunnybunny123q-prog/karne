import crypto from 'node:crypto';
import {
  FICTIONAL_TEAMS,
  GAME_CONFIG,
  sanitizeKeeperInput,
  sanitizeNickname,
  sanitizeShotInput,
  type KeeperInput,
  type MatchScoreState,
  type PlayerSlot,
  type PublicPlayerInfo,
  type RoomSnapshot,
  type ShotInput,
  type SimulationResult,
} from '../shared/constants.js';
import { simulatePenaltyShot } from '../shared/physics.js';
import {
  applyKickResult,
  createInitialMatchState,
  generateRandomKeeperDive,
  generateRandomShot,
} from '../shared/rules.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

interface PlayerRecord {
  slot: PlayerSlot;
  sessionToken: string;
  socketId: string | null;
  nickname: string;
  teamId: string;
  connected: boolean;
  disconnectedAt: number | null;
  disconnectTimer: NodeJS.Timeout | null;
  rematchRequested: boolean;
}

interface RoomRecord {
  code: string;
  status: RoomSnapshot['status'];
  players: [PlayerRecord | null, PlayerRecord | null];
  match: MatchScoreState;
  startingShooter: PlayerSlot;
  pendingShot: ShotInput | null;
  pendingShotTimeout: boolean;
  pendingKeeper: KeeperInput | null;
  pendingKeeperTimeout: boolean;
  turnDeadlineMs: number | null;
  turnTimer: NodeJS.Timeout | null;
  animTimer: NodeJS.Timeout | null;
  lastSimulation: SimulationResult | null;
  lastAnimStartServerMs: number | null;
  forfeitReason?: string;
  createdAt: number;
  updatedAt: number;
}

export interface RoomCallbacks {
  emitRoomUpdate: (roomCode: string, snapshot: RoomSnapshot) => void;
  emitRoundResolve: (
    roomCode: string,
    payload: {
      simulation: SimulationResult;
      startDelayMs: number;
      serverNowMs: number;
      shotTimeout: boolean;
      keeperTimeout: boolean;
      shooterSlot: PlayerSlot;
      nextMatch: MatchScoreState;
    }
  ) => void;
  emitRoomError: (socketId: string, message: string) => void;
  emitPlayerLeft: (roomCode: string, nickname: string) => void;
}

export class RoomManager {
  private rooms = new Map<string, RoomRecord>();
  private socketToRoom = new Map<string, { code: string; slot: PlayerSlot }>();
  private callbacks: RoomCallbacks;
  private cleanupTimer: NodeJS.Timeout;

  constructor(callbacks: RoomCallbacks) {
    this.callbacks = callbacks;
    // Periodically clean up abandoned rooms to prevent memory growth
    this.cleanupTimer = setInterval(() => this.cleanupStaleRooms(), 60_000);
    this.cleanupTimer.unref?.();
  }

  public dispose(): void {
    clearInterval(this.cleanupTimer);
    for (const room of this.rooms.values()) {
      this.clearTimers(room);
    }
    this.rooms.clear();
    this.socketToRoom.clear();
  }

  private generateCode(): string {
    for (let attempt = 0; attempt < 50; attempt++) {
      let code = '';
      for (let i = 0; i < GAME_CONFIG.ROOM_CODE_LENGTH; i++) {
        code += CODE_CHARS[crypto.randomInt(0, CODE_CHARS.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, GAME_CONFIG.ROOM_CODE_LENGTH);
  }

  private generateToken(): string {
    return crypto.randomBytes(18).toString('base64url');
  }

  private normalizeCode(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, GAME_CONFIG.ROOM_CODE_LENGTH);
  }

  private pickTeamId(preferred: unknown, takenTeamId?: string): string {
    if (typeof preferred === 'string' && FICTIONAL_TEAMS.some((t) => t.id === preferred)) {
      if (preferred !== takenTeamId) return preferred;
    }
    const available = FICTIONAL_TEAMS.find((t) => t.id !== takenTeamId);
    return available ? available.id : FICTIONAL_TEAMS[0].id;
  }

  private clearTimers(room: RoomRecord): void {
    if (room.turnTimer) {
      clearTimeout(room.turnTimer);
      room.turnTimer = null;
    }
    if (room.animTimer) {
      clearTimeout(room.animTimer);
      room.animTimer = null;
    }
    for (const p of room.players) {
      if (p?.disconnectTimer) {
        clearTimeout(p.disconnectTimer);
        p.disconnectTimer = null;
      }
    }
  }

  private buildSnapshot(room: RoomRecord): RoomSnapshot {
    const shooter = room.match.currentShooter;
    const keeper: PlayerSlot = shooter === 0 ? 1 : 0;

    const toPublic = (p: PlayerRecord | null): PublicPlayerInfo | null => {
      if (!p) return null;
      const hasSubmitted =
        room.status === 'aiming'
          ? p.slot === shooter
            ? room.pendingShot !== null
            : room.pendingKeeper !== null
          : false;
      return {
        slot: p.slot,
        nickname: p.nickname,
        teamId: p.teamId,
        connected: p.connected,
        ready: true,
        hasSubmitted,
        rematchRequested: p.rematchRequested,
      };
    };

    let disconnectDeadlineMs: RoomSnapshot['disconnectDeadlineMs'] = null;
    for (const p of room.players) {
      if (p && !p.connected && p.disconnectedAt !== null) {
        disconnectDeadlineMs = {
          slot: p.slot,
          deadlineMs: p.disconnectedAt + GAME_CONFIG.RECONNECT_GRACE_MS,
        };
        break;
      }
    }

    return {
      code: room.code,
      status: room.status,
      players: [toPublic(room.players[0]), toPublic(room.players[1])],
      match: {
        ...room.match,
        scores: [room.match.scores[0], room.match.scores[1]],
        kicksTaken: [room.match.kicksTaken[0], room.match.kicksTaken[1]],
        history: [...room.match.history],
      },
      turnDeadlineMs: room.status === 'aiming' ? room.turnDeadlineMs : null,
      serverNowMs: Date.now(),
      forfeitReason: room.forfeitReason,
      disconnectDeadlineMs,
    };
  }

  public getRoomSnapshot(code: string): RoomSnapshot | null {
    const room = this.rooms.get(code);
    return room ? this.buildSnapshot(room) : null;
  }

  public getPlayerSocketRoom(socketId: string): { code: string; slot: PlayerSlot } | null {
    return this.socketToRoom.get(socketId) ?? null;
  }

  private detachSocket(socketId: string): void {
    const prev = this.socketToRoom.get(socketId);
    if (!prev) return;
    this.socketToRoom.delete(socketId);
    const room = this.rooms.get(prev.code);
    const player = room?.players[prev.slot];
    if (room && player && player.socketId === socketId) {
      player.socketId = null;
    }
  }

  public createRoom(
    socketId: string,
    payload: { nickname?: unknown; teamId?: unknown }
  ): { ok: true; code: string; slot: PlayerSlot; sessionToken: string; snapshot: RoomSnapshot } {
    this.detachSocket(socketId);

    const code = this.generateCode();
    const sessionToken = this.generateToken();
    const player0: PlayerRecord = {
      slot: 0,
      sessionToken,
      socketId,
      nickname: sanitizeNickname(payload?.nickname),
      teamId: this.pickTeamId(payload?.teamId),
      connected: true,
      disconnectedAt: null,
      disconnectTimer: null,
      rematchRequested: false,
    };

    const room: RoomRecord = {
      code,
      status: 'waiting',
      players: [player0, null],
      match: createInitialMatchState(0),
      startingShooter: 0,
      pendingShot: null,
      pendingShotTimeout: false,
      pendingKeeper: null,
      pendingKeeperTimeout: false,
      turnDeadlineMs: null,
      turnTimer: null,
      animTimer: null,
      lastSimulation: null,
      lastAnimStartServerMs: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    this.rooms.set(code, room);
    this.socketToRoom.set(socketId, { code, slot: 0 });
    return { ok: true, code, slot: 0, sessionToken, snapshot: this.buildSnapshot(room) };
  }

  public joinRoom(
    socketId: string,
    payload: { code?: unknown; nickname?: unknown; teamId?: unknown; sessionToken?: unknown }
  ):
    | {
        ok: true;
        code: string;
        slot: PlayerSlot;
        sessionToken: string;
        snapshot: RoomSnapshot;
        reconnected: boolean;
        activeSimulation?: SimulationResult | null;
        elapsedAnimMs?: number;
      }
    | { ok: false; error: string } {
    const code = this.normalizeCode(payload?.code);
    if (code.length !== GAME_CONFIG.ROOM_CODE_LENGTH) {
      return { ok: false, error: 'Kod pokoju musi mieć dokładnie 5 znaków.' };
    }

    const room = this.rooms.get(code);
    if (!room) {
      return { ok: false, error: `Pokój "${code}" nie istnieje lub wygasł.` };
    }

    // Attempt session reconnect first (refresh / background recovery)
    const token = typeof payload?.sessionToken === 'string' ? payload.sessionToken : '';
    if (token) {
      for (const slot of [0, 1] as PlayerSlot[]) {
        const existing = room.players[slot];
        if (existing && existing.sessionToken === token) {
          this.detachSocket(socketId);
          if (existing.disconnectTimer) {
            clearTimeout(existing.disconnectTimer);
            existing.disconnectTimer = null;
          }
          existing.socketId = socketId;
          existing.connected = true;
          existing.disconnectedAt = null;
          if (payload?.nickname) {
            existing.nickname = sanitizeNickname(payload.nickname);
          }
          room.updatedAt = Date.now();
          this.socketToRoom.set(socketId, { code, slot });

          const snapshot = this.buildSnapshot(room);
          this.callbacks.emitRoomUpdate(code, snapshot);

          const elapsedAnimMs =
            room.status === 'animating' && room.lastAnimStartServerMs !== null
              ? Math.max(0, Date.now() - room.lastAnimStartServerMs)
              : undefined;

          return {
            ok: true,
            code,
            slot,
            sessionToken: existing.sessionToken,
            snapshot,
            reconnected: true,
            activeSimulation: room.status === 'animating' ? room.lastSimulation : null,
            elapsedAnimMs,
          };
        }
      }
    }

    // New player joining empty slot
    if (room.players[1] !== null && room.players[0] !== null) {
      return { ok: false, error: 'Ten pokój jest już pełny.' };
    }

    const openSlot: PlayerSlot = room.players[0] === null ? 0 : 1;
    const otherPlayer = room.players[openSlot === 0 ? 1 : 0];
    this.detachSocket(socketId);

    const sessionToken = this.generateToken();
    const player: PlayerRecord = {
      slot: openSlot,
      sessionToken,
      socketId,
      nickname: sanitizeNickname(payload?.nickname),
      teamId: this.pickTeamId(payload?.teamId, otherPlayer?.teamId),
      connected: true,
      disconnectedAt: null,
      disconnectTimer: null,
      rematchRequested: false,
    };

    room.players[openSlot] = player;
    room.updatedAt = Date.now();
    this.socketToRoom.set(socketId, { code, slot: openSlot });

    // Both players present -> start match immediately
    if (room.players[0] && room.players[1]) {
      room.forfeitReason = undefined;
      room.match = createInitialMatchState(room.startingShooter);
      this.startAimingPhase(room);
    }

    const snapshot = this.buildSnapshot(room);
    this.callbacks.emitRoomUpdate(code, snapshot);

    return {
      ok: true,
      code,
      slot: openSlot,
      sessionToken,
      snapshot,
      reconnected: false,
    };
  }

  public leaveRoom(socketId: string): void {
    const info = this.socketToRoom.get(socketId);
    if (!info) return;
    this.socketToRoom.delete(socketId);

    const room = this.rooms.get(info.code);
    if (!room) return;
    const player = room.players[info.slot];
    if (!player) return;

    const otherSlot: PlayerSlot = info.slot === 0 ? 1 : 0;
    const other = room.players[otherSlot];

    this.clearTimers(room);
    if (!other) {
      this.rooms.delete(room.code);
      return;
    }

    if (room.status === 'waiting') {
      room.players[info.slot] = null;
      room.updatedAt = Date.now();
      this.callbacks.emitRoomUpdate(room.code, this.buildSnapshot(room));
      return;
    }

    // Leaving during active game counts as immediate forfeit
    if (room.status !== 'finished') {
      room.status = 'finished';
      room.match = {
        ...room.match,
        phase: 'finished',
        winner: otherSlot,
      };
      room.forfeitReason = `${player.nickname} opuścił pokój — walkower!`;
    } else {
      room.players[info.slot] = null;
    }

    player.connected = false;
    player.socketId = null;
    room.updatedAt = Date.now();
    this.callbacks.emitPlayerLeft(room.code, player.nickname);
    this.callbacks.emitRoomUpdate(room.code, this.buildSnapshot(room));
  }

  public handleDisconnect(socketId: string): void {
    const info = this.socketToRoom.get(socketId);
    if (!info) return;
    this.socketToRoom.delete(socketId);

    const room = this.rooms.get(info.code);
    if (!room) return;
    const player = room.players[info.slot];
    if (!player || player.socketId !== socketId) return;

    player.socketId = null;
    player.connected = false;
    player.disconnectedAt = Date.now();
    room.updatedAt = Date.now();

    if (player.disconnectTimer) {
      clearTimeout(player.disconnectTimer);
    }

    // Give player 30 seconds to reconnect (handles page refresh & mobile backgrounding)
    player.disconnectTimer = setTimeout(() => {
      player.disconnectTimer = null;
      const currentRoom = this.rooms.get(info.code);
      if (!currentRoom) return;
      const p = currentRoom.players[info.slot];
      if (!p || p.connected) return;

      const otherSlot: PlayerSlot = info.slot === 0 ? 1 : 0;
      const other = currentRoom.players[otherSlot];
      if (!other || !other.connected) {
        this.clearTimers(currentRoom);
        this.rooms.delete(info.code);
        return;
      }

      if (currentRoom.status !== 'finished' && currentRoom.status !== 'waiting') {
        if (currentRoom.turnTimer) {
          clearTimeout(currentRoom.turnTimer);
          currentRoom.turnTimer = null;
        }
        if (currentRoom.animTimer) {
          clearTimeout(currentRoom.animTimer);
          currentRoom.animTimer = null;
        }
        currentRoom.status = 'finished';
        currentRoom.match = {
          ...currentRoom.match,
          phase: 'finished',
          winner: otherSlot,
        };
        currentRoom.forfeitReason = `${p.nickname} nie wrócił w ciągu 30 s — walkower!`;
        currentRoom.updatedAt = Date.now();
        this.callbacks.emitRoomUpdate(info.code, this.buildSnapshot(currentRoom));
      } else if (currentRoom.status === 'waiting') {
        this.clearTimers(currentRoom);
        this.rooms.delete(info.code);
      }
    }, GAME_CONFIG.RECONNECT_GRACE_MS);

    this.callbacks.emitRoomUpdate(room.code, this.buildSnapshot(room));
  }

  private startAimingPhase(room: RoomRecord): void {
    if (room.turnTimer) clearTimeout(room.turnTimer);
    if (room.animTimer) clearTimeout(room.animTimer);

    room.status = 'aiming';
    room.pendingShot = null;
    room.pendingShotTimeout = false;
    room.pendingKeeper = null;
    room.pendingKeeperTimeout = false;
    room.lastSimulation = null;
    room.lastAnimStartServerMs = null;
    room.turnDeadlineMs = Date.now() + GAME_CONFIG.MOVE_TIME_LIMIT_MS;
    room.updatedAt = Date.now();

    room.turnTimer = setTimeout(() => {
      room.turnTimer = null;
      this.handleTurnTimeout(room.code);
    }, GAME_CONFIG.MOVE_TIME_LIMIT_MS + 120);
  }

  private handleTurnTimeout(code: string): void {
    const room = this.rooms.get(code);
    if (!room || room.status !== 'aiming') return;

    if (room.pendingShot === null) {
      room.pendingShot = generateRandomShot();
      room.pendingShotTimeout = true;
    }
    if (room.pendingKeeper === null) {
      room.pendingKeeper = generateRandomKeeperDive();
      room.pendingKeeperTimeout = true;
    }

    this.resolveRound(room);
  }

  public submitShot(socketId: string, rawShot: unknown): void {
    const info = this.socketToRoom.get(socketId);
    if (!info) return;
    const room = this.rooms.get(info.code);
    if (!room || room.status !== 'aiming') return;

    if (info.slot !== room.match.currentShooter) {
      this.callbacks.emitRoomError(socketId, 'Teraz Twoja kolej na obronę, nie strzał.');
      return;
    }
    if (room.pendingShot !== null) return;

    const cleanShot = sanitizeShotInput(rawShot);
    if (!cleanShot) {
      this.callbacks.emitRoomError(socketId, 'Nieprawidłowe parametry strzału.');
      return;
    }

    // Store privately — opponent only learns `hasSubmitted: true`
    room.pendingShot = cleanShot;
    room.pendingShotTimeout = false;
    room.updatedAt = Date.now();

    if (room.pendingKeeper !== null) {
      this.resolveRound(room);
    } else {
      this.callbacks.emitRoomUpdate(room.code, this.buildSnapshot(room));
    }
  }

  public submitKeeperDive(socketId: string, rawKeeper: unknown): void {
    const info = this.socketToRoom.get(socketId);
    if (!info) return;
    const room = this.rooms.get(info.code);
    if (!room || room.status !== 'aiming') return;

    const keeperSlot: PlayerSlot = room.match.currentShooter === 0 ? 1 : 0;
    if (info.slot !== keeperSlot) {
      this.callbacks.emitRoomError(socketId, 'Teraz Twoja kolej na strzał, nie obronę.');
      return;
    }
    if (room.pendingKeeper !== null) return;

    const cleanKeeper = sanitizeKeeperInput(rawKeeper);
    if (!cleanKeeper) {
      this.callbacks.emitRoomError(socketId, 'Nieprawidłowe parametry interwencji bramkarza.');
      return;
    }

    // Store privately — opponent only learns `hasSubmitted: true`
    room.pendingKeeper = cleanKeeper;
    room.pendingKeeperTimeout = false;
    room.updatedAt = Date.now();

    if (room.pendingShot !== null) {
      this.resolveRound(room);
    } else {
      this.callbacks.emitRoomUpdate(room.code, this.buildSnapshot(room));
    }
  }

  private resolveRound(room: RoomRecord): void {
    if (room.turnTimer) {
      clearTimeout(room.turnTimer);
      room.turnTimer = null;
    }
    if (!room.pendingShot || !room.pendingKeeper) return;

    const shooterSlot = room.match.currentShooter;
    const seed = crypto.randomInt(1, 2_147_483_647);
    const simulation = simulatePenaltyShot(room.pendingShot, room.pendingKeeper, seed);
    const nextMatch = applyKickResult(
      room.match,
      simulation.outcome,
      simulation.hitPost,
      room.pendingShotTimeout
    );

    const shotTimeout = room.pendingShotTimeout;
    const keeperTimeout = room.pendingKeeperTimeout;

    room.status = 'animating';
    room.lastSimulation = simulation;
    room.lastAnimStartServerMs = Date.now() + GAME_CONFIG.START_DELAY_MS;
    room.turnDeadlineMs = null;
    room.updatedAt = Date.now();

    // Broadcast identical authoritative result & trajectory to both clients simultaneously
    this.callbacks.emitRoundResolve(room.code, {
      simulation,
      startDelayMs: GAME_CONFIG.START_DELAY_MS,
      serverNowMs: Date.now(),
      shotTimeout,
      keeperTimeout,
      shooterSlot,
      nextMatch,
    });

    // Update room status snapshot (without revealing old pending choices)
    this.callbacks.emitRoomUpdate(room.code, this.buildSnapshot(room));

    const totalAnimMs =
      GAME_CONFIG.START_DELAY_MS +
      Math.round(simulation.duration * 1000) +
      GAME_CONFIG.POST_SHOT_WAIT_MS +
      600;

    room.animTimer = setTimeout(() => {
      room.animTimer = null;
      const r = this.rooms.get(room.code);
      if (!r || r.status !== 'animating') return;

      r.match = nextMatch;
      r.lastSimulation = null;
      r.lastAnimStartServerMs = null;

      if (nextMatch.phase === 'finished') {
        r.status = 'finished';
        for (const p of r.players) {
          if (p) p.rematchRequested = false;
        }
      } else {
        this.startAimingPhase(r);
      }
      r.updatedAt = Date.now();
      this.callbacks.emitRoomUpdate(r.code, this.buildSnapshot(r));
    }, totalAnimMs);
  }

  public requestRematch(socketId: string): void {
    const info = this.socketToRoom.get(socketId);
    if (!info) return;
    const room = this.rooms.get(info.code);
    if (!room || room.status !== 'finished') return;

    const player = room.players[info.slot];
    if (!player) return;

    // Can't rematch if opponent already forfeited/left
    const other = room.players[info.slot === 0 ? 1 : 0];
    if (!other || !other.connected) {
      this.callbacks.emitRoomError(socketId, 'Przeciwnik nie jest już w pokoju.');
      return;
    }

    player.rematchRequested = true;
    room.updatedAt = Date.now();

    if (room.players[0]?.rematchRequested && room.players[1]?.rematchRequested) {
      room.players[0].rematchRequested = false;
      room.players[1].rematchRequested = false;
      room.forfeitReason = undefined;
      room.startingShooter = room.startingShooter === 0 ? 1 : 0;
      room.match = createInitialMatchState(room.startingShooter);
      this.startAimingPhase(room);
    }

    this.callbacks.emitRoomUpdate(room.code, this.buildSnapshot(room));
  }

  private cleanupStaleRooms(): void {
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      const anyConnected = room.players.some((p) => p?.connected);
      const age = now - room.updatedAt;
      if ((!anyConnected && age > 90_000) || age > 2 * 60 * 60_000) {
        this.clearTimers(room);
        this.rooms.delete(code);
      }
    }
  }
}
