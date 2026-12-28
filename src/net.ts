import { io, type Socket } from 'socket.io-client';
import type {
  KeeperInput,
  MatchScoreState,
  PlayerSlot,
  RoomSnapshot,
  ShotInput,
  SimulationResult,
} from '../shared/constants.js';

export interface SavedSession {
  code: string;
  slot: PlayerSlot;
  sessionToken: string;
  nickname: string;
  teamId: string;
}

const SESSION_KEY = 'rzuty-karne-online-session';

export interface RoundResolvePayload {
  simulation: SimulationResult;
  startDelayMs: number;
  serverNowMs: number;
  shotTimeout: boolean;
  keeperTimeout: boolean;
  shooterSlot: PlayerSlot;
  nextMatch: MatchScoreState;
}

export interface NetCallbacks {
  onStatus: (state: 'connecting' | 'connected' | 'disconnected' | 'wakeup', message: string) => void;
  onRoomUpdate: (snapshot: RoomSnapshot) => void;
  onRoundResolve: (payload: RoundResolvePayload) => void;
  onRoomError: (message: string) => void;
  onPlayerLeft: (nickname: string) => void;
}

/**
 * Same-origin Socket.IO multiplayer client with wake-up messaging and
 * tab-scoped sessionStorage persistence so F5 refresh & backgrounding reconnect
 * cleanly while two browser tabs stay independent players.
 */
export class NetworkClient {
  private socket: Socket | null = null;
  private callbacks: NetCallbacks;
  private wakeTimer: number | null = null;

  constructor(callbacks: NetCallbacks) {
    this.callbacks = callbacks;
  }

  public getSavedSession(): SavedSession | null {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as SavedSession;
      if (parsed && parsed.code && parsed.sessionToken) return parsed;
    } catch {
      // ignore
    }
    return null;
  }

  public saveSession(session: SavedSession): void {
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch {
      // ignore
    }
  }

  public clearSession(): void {
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
  }

  public ensureConnected(): Promise<boolean> {
    if (this.socket?.connected) {
      return Promise.resolve(true);
    }

    this.callbacks.onStatus('connecting', 'Łączę z serwerem...');
    if (this.wakeTimer) window.clearTimeout(this.wakeTimer);
    this.wakeTimer = window.setTimeout(() => {
      if (!this.socket?.connected) {
        this.callbacks.onStatus(
          'wakeup',
          'Łączę z serwerem... Darmowy serwer może się wybudzać około minuty.'
        );
      }
    }, 3500);

    if (!this.socket) {
      // Connects to same origin from which client was served
      this.socket = io({
        transports: ['websocket', 'polling'],
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 800,
        reconnectionDelayMax: 4000,
        timeout: 65_000,
      });

      this.socket.on('connect', () => {
        if (this.wakeTimer) {
          window.clearTimeout(this.wakeTimer);
          this.wakeTimer = null;
        }
        this.callbacks.onStatus('connected', 'Połączono z serwerem.');
      });

      this.socket.on('disconnect', () => {
        this.callbacks.onStatus('disconnected', 'Utracono połączenie — próbuję wrócić do gry...');
      });

      this.socket.on('room:update', (snapshot: RoomSnapshot) => {
        this.callbacks.onRoomUpdate(snapshot);
      });

      this.socket.on('round:resolve', (payload: RoundResolvePayload) => {
        this.callbacks.onRoundResolve(payload);
      });

      this.socket.on('room:error', (payload: { message: string }) => {
        this.callbacks.onRoomError(payload.message);
      });

      this.socket.on('room:playerLeft', (payload: { nickname: string }) => {
        this.callbacks.onPlayerLeft(payload.nickname);
      });
    } else if (!this.socket.active) {
      this.socket.connect();
    }

    return new Promise<boolean>((resolve) => {
      const sock = this.socket!;
      const done = (ok: boolean) => {
        sock.off('connect', onConnect);
        clearTimeout(timer);
        resolve(ok);
      };
      const onConnect = () => done(true);
      const timer = window.setTimeout(() => done(false), 68_000);
      sock.once('connect', onConnect);
    });
  }

  public isConnected(): boolean {
    return Boolean(this.socket?.connected);
  }

  public async createRoom(
    nickname: string,
    teamId: string
  ): Promise<
    | { ok: true; code: string; slot: PlayerSlot; sessionToken: string; snapshot: RoomSnapshot }
    | { ok: false; error: string }
  > {
    const ok = await this.ensureConnected();
    if (!ok || !this.socket) {
      return { ok: false, error: 'Nie udało się połączyć z serwerem. Spróbuj ponownie.' };
    }

    return new Promise((resolve) => {
      this.socket!.emit('room:create', { nickname, teamId }, (res: unknown) => {
        const typed = res as
          | { ok: true; code: string; slot: PlayerSlot; sessionToken: string; snapshot: RoomSnapshot }
          | { ok: false; error: string };
        if (typed?.ok) {
          this.saveSession({
            code: typed.code,
            slot: typed.slot,
            sessionToken: typed.sessionToken,
            nickname,
            teamId,
          });
        }
        resolve(typed ?? { ok: false, error: 'Brak odpowiedzi serwera.' });
      });
    });
  }

  public async joinRoom(
    code: string,
    nickname: string,
    teamId: string,
    sessionToken?: string
  ): Promise<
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
    | { ok: false; error: string }
  > {
    const ok = await this.ensureConnected();
    if (!ok || !this.socket) {
      return { ok: false, error: 'Nie udało się połączyć z serwerem. Spróbuj ponownie.' };
    }

    return new Promise((resolve) => {
      this.socket!.emit(
        'room:join',
        { code, nickname, teamId, sessionToken },
        (res: unknown) => {
          const typed = res as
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
            | { ok: false; error: string };
          if (typed?.ok) {
            this.saveSession({
              code: typed.code,
              slot: typed.slot,
              sessionToken: typed.sessionToken,
              nickname,
              teamId,
            });
          }
          resolve(typed ?? { ok: false, error: 'Brak odpowiedzi serwera.' });
        }
      );
    });
  }

  public sendShot(shot: ShotInput): void {
    this.socket?.emit('game:shot', shot);
  }

  public sendKeeperDive(dive: KeeperInput): void {
    this.socket?.emit('game:keeper', dive);
  }

  public requestRematch(): void {
    this.socket?.emit('game:rematch');
  }

  public leaveRoom(): void {
    this.socket?.emit('room:leave');
    this.clearSession();
  }

  public disconnect(): void {
    if (this.wakeTimer) window.clearTimeout(this.wakeTimer);
    this.socket?.disconnect();
    this.socket = null;
  }
}
