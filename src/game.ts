import {
  FICTIONAL_TEAMS,
  GAME_CONFIG,
  getTeamById,
  sanitizeNickname,
  type Difficulty,
  type GameMode,
  type KeeperInput,
  type MatchScoreState,
  type PlayerSlot,
  type QualityLevel,
  type RoomSnapshot,
  type ShotInput,
  type SimulationResult,
} from '../shared/constants.js';
import { simulatePenaltyShot } from '../shared/physics.js';
import {
  applyKickResult,
  createInitialMatchState,
  generateAIKeeperDive,
  generateAIShot,
} from '../shared/rules.js';
import { SoundEngine } from './audio.js';
import { GestureInput } from './input.js';
import { NetworkClient, type RoundResolvePayload } from './net.js';
import { StadiumScene } from './scene.js';
import { mountEditor } from './player.js';

const NICK_KEY = 'rzuty-karne-nick';
const TEAM_KEY = 'rzuty-karne-team';
const QUALITY_KEY = 'rzuty-karne-quality';

interface PlaybackState {
  sim: SimulationResult;
  startPerfMs: number;
  firedEventIdx: Set<number>;
  isReplay: boolean;
  onComplete: () => void;
}

export class PenaltyGame {
  private scene: StadiumScene;
  private input: GestureInput;
  private audio: SoundEngine;
  private net: NetworkClient;

  // Player preferences
  private nickname = 'Gracz';
  private teamId = FICTIONAL_TEAMS[0].id;
  private quality: QualityLevel = 'high';

  // Current game mode & state
  private mode: GameMode | null = null;
  private difficulty: Difficulty = 'medium';
  private match: MatchScoreState = createInitialMatchState(0);
  private teamIds: [string, string] = [FICTIONAL_TEAMS[0].id, FICTIONAL_TEAMS[1].id];
  private names: [string, string] = ['Gracz 1', 'Gracz 2'];

  // Local 2P staging
  private localPendingShot: ShotInput | null = null;
  private localPendingKeeper: KeeperInput | null = null;
  private localPhase: 'shoot' | 'keep' | 'anim' = 'shoot';

  // Training stats
  private trainingGoals = 0;
  private trainingShots = 0;
  private trainingKeeperOn = true;

  // Online state
  private onlineRoomCode: string | null = null;
  private onlineMySlot: PlayerSlot = 0;
  private onlineSnapshot: RoomSnapshot | null = null;
  private onlineDeadlineLocalMs: number | null = null;
  private lastTickSecond = -1;
  private onlineDisconnectTimerId: number | null = null;

  // Playback & loop
  private playback: PlaybackState | null = null;
  private lastFrameMs = performance.now();
  private rafId = 0;
  private calloutTimerId: number | null = null;
  private toastTimerId: number | null = null;
  private pendingTimeouts: number[] = [];
  private disposed = false;

  // Cached DOM refs
  private el = {
    hud: document.getElementById('hud')!,
    swatch0: document.getElementById('swatch-0')!,
    swatch1: document.getElementById('swatch-1')!,
    name0: document.getElementById('name-0')!,
    name1: document.getElementById('name-1')!,
    dots0: document.getElementById('dots-0')!,
    dots1: document.getElementById('dots-1')!,
    score0: document.getElementById('score-0')!,
    score1: document.getElementById('score-1')!,
    roundLabel: document.getElementById('round-label')!,
    btnMute: document.getElementById('btn-mute')!,
    btnMenuMute: document.getElementById('btn-menu-mute')!,
    btnHelp: document.getElementById('btn-help')!,
    btnMenuHelp: document.getElementById('btn-menu-help')!,
    btnLeave: document.getElementById('btn-leave')!,
    turnBanner: document.getElementById('turn-banner')!,
    turnIcon: document.getElementById('turn-role-icon')!,
    turnText: document.getElementById('turn-role-text')!,
    turnTimer: document.getElementById('turn-timer')!,
    turnTimerBar: document.getElementById('turn-timer-bar')!,
    turnTimerFill: document.getElementById('turn-timer-fill')!,
    trainingBar: document.getElementById('training-bar')!,
    trGoals: document.getElementById('tr-goals')!,
    trShots: document.getElementById('tr-shots')!,
    trPct: document.getElementById('tr-pct')!,
    btnToggleKeeper: document.getElementById('btn-toggle-keeper')!,
    callout: document.getElementById('callout')!,
    calloutMain: document.getElementById('callout-main')!,
    calloutSub: document.getElementById('callout-sub')!,
    replayBar: document.getElementById('replay-bar')!,
    btnSkipReplay: document.getElementById('btn-skip-replay')!,
    passOverlay: document.getElementById('pass-overlay')!,
    passTitle: document.getElementById('pass-title')!,
    passDesc: document.getElementById('pass-desc')!,
    btnPassReady: document.getElementById('btn-pass-ready')!,
    toast: document.getElementById('toast')!,
    screenMenu: document.getElementById('screen-menu')!,
    screenAi: document.getElementById('screen-ai')!,
    screenOnline: document.getElementById('screen-online')!,
    screenResult: document.getElementById('screen-result')!,
    modalHelp: document.getElementById('modal-help')!,
    inputNick: document.getElementById('input-nick') as HTMLInputElement,
    selectTeam: document.getElementById('select-team') as HTMLSelectElement,
    menuTeamSwatch: document.getElementById('menu-team-swatch')!,
    selectQuality: document.getElementById('select-quality') as HTMLSelectElement,
    onlineStatus: document.getElementById('online-status')!,
    onlineError: document.getElementById('online-error')!,
    onlineChoicePane: document.getElementById('online-choice-pane')!,
    onlineWaitingPane: document.getElementById('online-waiting-pane')!,
    roomCodeDisplay: document.getElementById('room-code-display')!,
    inputRoomCode: document.getElementById('input-room-code') as HTMLInputElement,
    btnCreateRoom: document.getElementById('btn-create-room') as HTMLButtonElement,
    btnJoinRoom: document.getElementById('btn-join-room') as HTMLButtonElement,
    btnCopyInvite: document.getElementById('btn-copy-invite') as HTMLButtonElement,
    btnCancelRoom: document.getElementById('btn-cancel-room') as HTMLButtonElement,
    resultBadge: document.getElementById('result-badge')!,
    resName0: document.getElementById('res-name-0')!,
    resName1: document.getElementById('res-name-1')!,
    resScore: document.getElementById('res-score')!,
    resultDetail: document.getElementById('result-detail')!,
    btnRematch: document.getElementById('btn-rematch') as HTMLButtonElement,
    rematchStatus: document.getElementById('rematch-status')!,
  };

  constructor() {
    this.loadPreferences();
    this.audio = new SoundEngine();

    const sceneContainer = document.getElementById('scene-container')!;
    const overlayCanvas = document.getElementById('gesture-overlay') as HTMLCanvasElement;

    this.scene = new StadiumScene(sceneContainer, this.quality);
    this.input = new GestureInput(sceneContainer, overlayCanvas, {
      projectToGoal: (x, y) => this.scene.projectClientToGoalPlane(x, y),
      onShotPreview: (shot) => this.scene.setAimPreview(shot),
      onShotCommit: (shot) => this.handleShotCommit(shot),
      onKeeperPreview: (dive) => this.scene.setKeeperMarker(dive),
      onKeeperCommit: (dive) => this.handleKeeperCommit(dive),
    });

    this.net = new NetworkClient({
      onStatus: (state, msg) => this.handleNetStatus(state, msg),
      onRoomUpdate: (snapshot) => this.handleRoomUpdate(snapshot),
      onRoundResolve: (payload) => this.handleOnlineRoundResolve(payload),
      onRoomError: (msg) => this.showToast(msg, 3500),
      onPlayerLeft: (nick) => this.showToast(`${nick} opuścił pokój.`, 3500),
    });

    this.populateTeamSelect();
    this.bindUI();
    mountEditor(document.querySelector('#screen-menu .mode-grid')!, () =>
      this.scene.setTeams(getTeamById(this.teamId), getTeamById(FICTIONAL_TEAMS[1].id)));
    this.updateMuteButtons();
    this.scene.setTeams(getTeamById(this.teamId), getTeamById(FICTIONAL_TEAMS[1].id));

    // Handle responsive resize & mobile screen rotation
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('orientationchange', this.handleResize);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    // Check URL invite code or saved active tab session (refresh recovery)
    this.checkInitialInviteOrReconnect();

    // Start render loop
    this.lastFrameMs = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private loadPreferences(): void {
    try {
      const n = localStorage.getItem(NICK_KEY);
      if (n) this.nickname = sanitizeNickname(n);
      const t = localStorage.getItem(TEAM_KEY);
      if (t && FICTIONAL_TEAMS.some((team) => team.id === t)) this.teamId = t;
      const q = localStorage.getItem(QUALITY_KEY);
      if (q === 'high' || q === 'medium' || q === 'low') {
        this.quality = q;
      } else {
        // Default to medium on mobile screens for smooth 30-60 FPS
        this.quality = window.innerWidth < 768 ? 'medium' : 'high';
      }
    } catch {
      this.quality = 'medium';
    }
  }

  private savePreferences(): void {
    try {
      localStorage.setItem(NICK_KEY, this.nickname);
      localStorage.setItem(TEAM_KEY, this.teamId);
      localStorage.setItem(QUALITY_KEY, this.quality);
    } catch {
      // ignore
    }
  }

  private populateTeamSelect(): void {
    this.el.selectTeam.innerHTML = '';
    for (const team of FICTIONAL_TEAMS) {
      const opt = document.createElement('option');
      opt.value = team.id;
      opt.textContent = team.name;
      this.el.selectTeam.appendChild(opt);
    }
    this.el.inputNick.value = this.nickname;
    this.el.selectTeam.value = this.teamId;
    this.el.selectQuality.value = this.quality;
    this.updateMenuSwatch();
  }

  private updateMenuSwatch(): void {
    const t = getTeamById(this.teamId);
    this.el.menuTeamSwatch.style.background = `linear-gradient(135deg, ${t.primary} 55%, ${t.secondary} 55%)`;
  }

  private bindUI(): void {
    // Unlock Web Audio API on first user gesture
    const unlockOnce = () => {
      this.audio.unlock();
      window.removeEventListener('pointerdown', unlockOnce);
    };
    window.addEventListener('pointerdown', unlockOnce, { passive: true });

    this.el.inputNick.addEventListener('input', () => {
      this.nickname = sanitizeNickname(this.el.inputNick.value);
      this.savePreferences();
    });

    this.el.selectTeam.addEventListener('change', () => {
      this.teamId = this.el.selectTeam.value;
      this.updateMenuSwatch();
      this.savePreferences();
      this.audio.playClick();
    });

    this.el.selectQuality.addEventListener('change', () => {
      this.quality = this.el.selectQuality.value as QualityLevel;
      this.scene.setQuality(this.quality);
      this.savePreferences();
      this.audio.playClick();
    });

    const toggleMute = () => {
      this.audio.unlock();
      this.audio.toggleMute();
      this.updateMuteButtons();
    };
    this.el.btnMute.addEventListener('click', toggleMute);
    this.el.btnMenuMute.addEventListener('click', toggleMute);

    const openHelp = () => {
      this.audio.unlock();
      this.audio.playClick();
      this.el.modalHelp.classList.remove('hidden');
    };
    this.el.btnHelp.addEventListener('click', openHelp);
    this.el.btnMenuHelp.addEventListener('click', openHelp);
    document.getElementById('btn-close-help')!.addEventListener('click', () => {
      this.audio.playClick();
      this.el.modalHelp.classList.add('hidden');
    });

    // Main menu mode selection
    document.getElementById('btn-mode-online')!.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.commitMenuProfile();
      this.openOnlineLobby();
    });

    document.getElementById('btn-mode-ai')!.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.commitMenuProfile();
      this.showScreen('ai');
    });

    document.getElementById('btn-mode-local')!.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.commitMenuProfile();
      this.startLocal2P();
    });

    document.getElementById('btn-mode-training')!.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.commitMenuProfile();
      this.startTraining();
    });

    // AI Difficulty screen
    this.el.screenAi.querySelectorAll('[data-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.playClick();
        const diff = btn.getAttribute('data-diff') as Difficulty;
        this.startAI(diff);
      });
    });
    document.getElementById('btn-ai-back')!.addEventListener('click', () => {
      this.audio.playClick();
      this.returnToMenu();
    });

    // Online lobby buttons
    this.el.btnCreateRoom.addEventListener('click', () => void this.handleCreateRoom());
    this.el.btnJoinRoom.addEventListener('click', () => void this.handleJoinRoomClick());
    this.el.inputRoomCode.addEventListener('input', () => {
      this.el.inputRoomCode.value = this.el.inputRoomCode.value
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 5);
    });
    this.el.inputRoomCode.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void this.handleJoinRoomClick();
    });
    this.el.btnCopyInvite.addEventListener('click', () => void this.copyInviteLink());
    this.el.btnCancelRoom.addEventListener('click', () => {
      this.audio.playClick();
      this.leaveMatchAndMenu();
    });
    document.getElementById('btn-online-back')!.addEventListener('click', () => {
      this.audio.playClick();
      this.returnToMenu();
    });

    // Leave during match
    this.el.btnLeave.addEventListener('click', () => {
      this.audio.playClick();
      this.leaveMatchAndMenu();
    });

    // Training keeper toggle
    this.el.btnToggleKeeper.addEventListener('click', () => {
      this.audio.playClick();
      this.trainingKeeperOn = !this.trainingKeeperOn;
      this.el.btnToggleKeeper.textContent = `Bramkarz: ${this.trainingKeeperOn ? 'WŁ' : 'WYŁ'}`;
      this.scene.setKeeperVisibility(this.trainingKeeperOn);
    });

    // Skip replay
    this.el.btnSkipReplay.addEventListener('click', () => {
      this.audio.playClick();
      if (this.playback?.isReplay) {
        const cb = this.playback.onComplete;
        this.playback = null;
        this.el.replayBar.classList.add('hidden');
        cb();
      }
    });

    // Result screen actions
    this.el.btnRematch.addEventListener('click', () => {
      this.audio.playClick();
      this.handleRematchClick();
    });
    document.getElementById('btn-result-menu')!.addEventListener('click', () => {
      this.audio.playClick();
      this.leaveMatchAndMenu();
    });
  }

  private commitMenuProfile(): void {
    this.nickname = sanitizeNickname(this.el.inputNick.value);
    this.teamId = this.el.selectTeam.value;
    this.savePreferences();
  }

  private updateMuteButtons(): void {
    const muted = this.audio.isMuted();
    this.el.btnMute.textContent = muted ? '🔇' : '🔊';
    this.el.btnMenuMute.textContent = muted ? '🔇 Wyciszono' : '🔊 Dźwięk';
  }

  private clearScheduledTimeouts(): void {
    for (const id of this.pendingTimeouts) {
      window.clearTimeout(id);
    }
    this.pendingTimeouts = [];
  }

  private scheduleTimeout(fn: () => void, ms: number): void {
    const id = window.setTimeout(() => {
      this.pendingTimeouts = this.pendingTimeouts.filter((x) => x !== id);
      if (!this.disposed) fn();
    }, ms);
    this.pendingTimeouts.push(id);
  }

  private showScreen(which: 'menu' | 'ai' | 'online' | 'result' | 'none'): void {
    this.el.screenMenu.classList.toggle('hidden', which !== 'menu');
    this.el.screenAi.classList.toggle('hidden', which !== 'ai');
    this.el.screenOnline.classList.toggle('hidden', which !== 'online');
    this.el.screenResult.classList.toggle('hidden', which !== 'result');
  }

  private showToast(message: string, durationMs = 3000): void {
    if (this.toastTimerId) window.clearTimeout(this.toastTimerId);
    this.el.toast.textContent = message;
    this.el.toast.classList.remove('hidden');
    if (durationMs > 0) {
      this.toastTimerId = window.setTimeout(() => {
        this.el.toast.classList.add('hidden');
      }, durationMs);
    }
  }

  private hideToast(): void {
    if (this.toastTimerId) window.clearTimeout(this.toastTimerId);
    this.el.toast.classList.add('hidden');
  }

  private showCallout(main: string, sub: string, cssClass: string, durationMs = 1700): void {
    if (this.calloutTimerId) window.clearTimeout(this.calloutTimerId);
    this.el.calloutMain.textContent = main;
    this.el.calloutMain.className = `callout-main ${cssClass}`;
    this.el.calloutSub.textContent = sub;
    this.el.calloutSub.classList.toggle('hidden', !sub);
    this.el.callout.classList.remove('hidden');
    this.calloutTimerId = window.setTimeout(() => {
      this.el.callout.classList.add('hidden');
    }, durationMs);
  }

  private setTurnPrompt(icon: string, text: string, showTimer = false): void {
    this.el.turnIcon.textContent = icon;
    this.el.turnText.textContent = text;
    this.el.turnTimer.classList.toggle('hidden', !showTimer);
    this.el.turnTimerBar.classList.toggle('hidden', !showTimer);
    this.el.turnBanner.classList.remove('hidden');
  }

  private pickOpponentTeam(myTeamId: string): string {
    const pool = FICTIONAL_TEAMS.filter((t) => t.id !== myTeamId);
    return pool[Math.floor(Math.random() * pool.length)].id;
  }

  private updateScoreboardHUD(): void {
    const t0 = getTeamById(this.teamIds[0]);
    const t1 = getTeamById(this.teamIds[1]);
    this.el.swatch0.style.background = `linear-gradient(135deg, ${t0.primary} 55%, ${t0.secondary} 55%)`;
    this.el.swatch1.style.background = `linear-gradient(135deg, ${t1.primary} 55%, ${t1.secondary} 55%)`;
    this.el.name0.textContent = this.names[0];
    this.el.name1.textContent = this.names[1];
    this.el.score0.textContent = String(this.match.scores[0]);
    this.el.score1.textContent = String(this.match.scores[1]);

    if (this.mode === 'training') {
      this.el.roundLabel.textContent = 'TRENING';
    } else if (this.match.phase === 'sudden_death') {
      this.el.roundLabel.textContent = 'NAGŁA ŚMIERĆ';
    } else if (this.match.phase === 'finished') {
      this.el.roundLabel.textContent = 'KONIEC';
    } else {
      const displayRound = Math.min(this.match.roundPair, GAME_CONFIG.REGULATION_KICKS);
      this.el.roundLabel.textContent = `Runda ${displayRound}/${GAME_CONFIG.REGULATION_KICKS}`;
    }

    const renderDots = (el: HTMLElement, slot: PlayerSlot) => {
      el.innerHTML = '';
      const slotHistory = this.match.history.filter((h) => h.shooterSlot === slot);
      const total = Math.max(GAME_CONFIG.REGULATION_KICKS, slotHistory.length);
      for (let i = 0; i < total; i++) {
        const d = document.createElement('span');
        const rec = slotHistory[i];
        d.className = rec ? `dot ${rec.outcome}` : 'dot';
        el.appendChild(d);
      }
    };
    renderDots(this.el.dots0, 0);
    renderDots(this.el.dots1, 1);

    // Sync 3D jersey colors for current shooter & goalkeeper
    const shooter = this.match.currentShooter;
    const keeper: PlayerSlot = shooter === 0 ? 1 : 0;
    this.scene.setTeams(getTeamById(this.teamIds[shooter]), getTeamById(this.teamIds[keeper]),
      shooter === (this.mode === 'online' ? this.onlineMySlot : 0));
  }

  private returnToMenu(): void {
    this.clearScheduledTimeouts();
    this.playback = null;
    this.mode = null;
    this.onlineRoomCode = null;
    this.onlineSnapshot = null;
    this.onlineDeadlineLocalMs = null;
    this.input.setMode('disabled');
    this.scene.setViewMode('menu');
    this.scene.setKeeperVisibility(true);
    this.scene.setShooterVisibility(true);
    this.scene.resetForNextKick();

    this.el.hud.classList.add('hidden');
    this.el.turnBanner.classList.add('hidden');
    this.el.trainingBar.classList.add('hidden');
    this.el.replayBar.classList.add('hidden');
    this.el.passOverlay.classList.add('hidden');
    this.el.callout.classList.add('hidden');
    this.hideToast();
    this.showScreen('menu');

    // Clean room query param from URL when returning manually
    const url = new URL(window.location.href);
    if (url.searchParams.has('room')) {
      url.searchParams.delete('room');
      window.history.replaceState({}, '', url.pathname + url.search);
    }
  }

  private leaveMatchAndMenu(): void {
    if (this.mode === 'online' || this.onlineRoomCode) {
      this.net.leaveRoom();
    }
    this.returnToMenu();
  }

  // ==================== TRAINING MODE ====================
  private startTraining(): void {
    this.clearScheduledTimeouts();
    this.mode = 'training';
    this.trainingGoals = 0;
    this.trainingShots = 0;
    this.match = createInitialMatchState(0);
    this.teamIds = [this.teamId, this.pickOpponentTeam(this.teamId)];
    this.names = [this.nickname, 'Trening'];
    this.scene.setKeeperVisibility(this.trainingKeeperOn);
    this.scene.setShooterVisibility(true);
    this.el.btnToggleKeeper.textContent = `Bramkarz: ${this.trainingKeeperOn ? 'WŁ' : 'WYŁ'}`;

    this.showScreen('none');
    this.el.hud.classList.remove('hidden');
    this.el.trainingBar.classList.remove('hidden');
    this.updateTrainingStats();
    this.updateScoreboardHUD();
    this.beginTrainingShot();
  }

  private updateTrainingStats(): void {
    this.el.trGoals.textContent = String(this.trainingGoals);
    this.el.trShots.textContent = String(this.trainingShots);
    const pct = this.trainingShots > 0 ? Math.round((this.trainingGoals / this.trainingShots) * 100) : 0;
    this.el.trPct.textContent = `${pct}%`;
  }

  private beginTrainingShot(): void {
    this.scene.resetForNextKick();
    this.scene.setViewMode('shooter');
    this.input.setMode('shoot');
    this.setTurnPrompt('🎯', 'Przeciągnij palcem lub myszą w stronę bramki', false);
  }

  // ==================== VS AI MODE ====================
  private startAI(diff: Difficulty): void {
    this.clearScheduledTimeouts();
    this.mode = 'ai';
    this.difficulty = diff;
    const oppTeam = this.pickOpponentTeam(this.teamId);
    const diffLabel = diff === 'easy' ? 'Łatwy' : diff === 'medium' ? 'Średni' : 'Trudny';
    this.teamIds = [this.teamId, oppTeam];
    this.names = [this.nickname, `Komputer (${diffLabel})`];
    this.match = createInitialMatchState(0);
    this.scene.setKeeperVisibility(true);
    this.scene.setShooterVisibility(true);

    this.showScreen('none');
    this.el.hud.classList.remove('hidden');
    this.el.trainingBar.classList.add('hidden');
    this.beginAITurn();
  }

  private beginAITurn(): void {
    if (this.match.phase === 'finished') {
      this.showMatchResult();
      return;
    }
    this.updateScoreboardHUD();
    this.scene.resetForNextKick();

    if (this.match.currentShooter === 0) {
      this.scene.setViewMode('shooter');
      this.input.setMode('shoot');
      this.audio.playWhistle(true);
      this.setTurnPrompt('⚽', 'Twój strzał! Przeciągnij w stronę bramki', false);
    } else {
      this.scene.setViewMode('keeper');
      this.input.setMode('keep');
      this.audio.playWhistle(true);
      this.setTurnPrompt('🧤', 'Obrona! Dotknij lub kliknij, gdzie rzuci się bramkarz', false);
    }
  }

  // ==================== 2P LOCAL MODE ====================
  private startLocal2P(): void {
    this.clearScheduledTimeouts();
    this.mode = 'local2p';
    const oppTeam = this.pickOpponentTeam(this.teamId);
    this.teamIds = [this.teamId, oppTeam];
    this.names = ['Gracz 1', 'Gracz 2'];
    this.match = createInitialMatchState(0);
    this.scene.setKeeperVisibility(true);
    this.scene.setShooterVisibility(true);

    this.showScreen('none');
    this.el.hud.classList.remove('hidden');
    this.el.trainingBar.classList.add('hidden');
    this.beginLocal2PTurn();
  }

  private beginLocal2PTurn(): void {
    if (this.match.phase === 'finished') {
      this.showMatchResult();
      return;
    }
    this.updateScoreboardHUD();
    this.scene.resetForNextKick();
    this.localPendingShot = null;
    this.localPendingKeeper = null;
    this.localPhase = 'shoot';
    this.input.setMode('disabled');

    const shooterName = this.names[this.match.currentShooter];
    this.showPassCurtain(
      `Strzela: ${shooterName}`,
      'Drugi gracz niech odwróci wzrok. Wybierz strzał jednym gestem.',
      () => {
        this.scene.setViewMode('shooter');
        this.input.setMode('shoot');
        this.audio.playWhistle(true);
        this.setTurnPrompt('⚽', `${shooterName}: przeciągnij, aby strzelić`, false);
      }
    );
  }

  private showPassCurtain(title: string, desc: string, onReady: () => void): void {
    this.el.passTitle.textContent = title;
    this.el.passDesc.textContent = desc;
    this.el.passOverlay.classList.remove('hidden');
    this.el.btnPassReady.onclick = () => {
      this.audio.unlock();
      this.audio.playClick();
      this.el.passOverlay.classList.add('hidden');
      onReady();
    };
  }

  // ==================== INPUT COMMITS ====================
  private handleShotCommit(shot: ShotInput): void {
    this.audio.unlock();
    this.input.setMode('disabled');

    if (this.mode === 'training') {
      const keeperDive = generateAIKeeperDive('medium', shot);
      const sim = simulatePenaltyShot(shot, keeperDive, this.randomSeed(), {
        disableKeeper: !this.trainingKeeperOn,
      });
      this.trainingShots += 1;
      if (sim.outcome === 'goal') this.trainingGoals += 1;
      this.updateTrainingStats();
      this.el.turnBanner.classList.add('hidden');
      this.playSimulationWithOptionalReplay(sim, true, () => this.beginTrainingShot());
      return;
    }

    if (this.mode === 'ai') {
      const keeperDive = generateAIKeeperDive(this.difficulty, shot);
      const sim = simulatePenaltyShot(shot, keeperDive, this.randomSeed());
      this.el.turnBanner.classList.add('hidden');
      const next = applyKickResult(this.match, sim.outcome, sim.hitPost);
      this.playSimulationWithOptionalReplay(sim, true, () => {
        this.match = next;
        this.beginAITurn();
      });
      return;
    }

    if (this.mode === 'local2p' && this.localPhase === 'shoot') {
      this.localPendingShot = shot;
      this.localPhase = 'keep';
      this.scene.setAimPreview(null);
      const keeperSlot: PlayerSlot = this.match.currentShooter === 0 ? 1 : 0;
      const keeperName = this.names[keeperSlot];
      this.showPassCurtain(
        `Broni: ${keeperName}`,
        'Strzelec nie patrzy! Dotknij miejsca, w które rzuci się bramkarz.',
        () => {
          this.scene.setViewMode('keeper');
          this.input.setMode('keep');
          this.setTurnPrompt('🧤', `${keeperName}: wskaż miejsce rzutu bramkarza`, false);
        }
      );
      return;
    }

    if (this.mode === 'online') {
      this.net.sendShot(shot);
      this.setTurnPrompt('⏳', 'Czekam na przeciwnika...', true);
    }
  }

  private handleKeeperCommit(dive: KeeperInput): void {
    this.audio.unlock();
    this.input.setMode('disabled');

    if (this.mode === 'ai') {
      const aiShot = generateAIShot(this.difficulty);
      const sim = simulatePenaltyShot(aiShot, dive, this.randomSeed());
      this.el.turnBanner.classList.add('hidden');
      const next = applyKickResult(this.match, sim.outcome, sim.hitPost);
      this.playSimulationWithOptionalReplay(sim, true, () => {
        this.match = next;
        this.beginAITurn();
      });
      return;
    }

    if (this.mode === 'local2p' && this.localPhase === 'keep' && this.localPendingShot) {
      this.localPendingKeeper = dive;
      this.localPhase = 'anim';
      const sim = simulatePenaltyShot(this.localPendingShot, this.localPendingKeeper, this.randomSeed());
      this.el.turnBanner.classList.add('hidden');
      const next = applyKickResult(this.match, sim.outcome, sim.hitPost);
      this.playSimulationWithOptionalReplay(sim, true, () => {
        this.match = next;
        this.beginLocal2PTurn();
      });
      return;
    }

    if (this.mode === 'online') {
      this.net.sendKeeperDive(dive);
      this.setTurnPrompt('⏳', 'Czekam na przeciwnika...', true);
    }
  }

  // ==================== ONLINE MULTIPLAYER ====================
  private openOnlineLobby(): void {
    this.el.onlineError.classList.add('hidden');
    this.el.onlineChoicePane.classList.remove('hidden');
    this.el.onlineWaitingPane.classList.add('hidden');
    this.el.onlineStatus.classList.add('hidden');
    this.showScreen('online');
    void this.net.ensureConnected();
  }

  private checkInitialInviteOrReconnect(): void {
    const params = new URLSearchParams(window.location.search);
    const inviteCode = params.get('room')?.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
    const saved = this.net.getSavedSession();

    // Auto-reconnect tab refresh / background recovery to exact active room
    if (saved && (!inviteCode || inviteCode === saved.code)) {
      this.nickname = saved.nickname;
      this.teamId = saved.teamId;
      this.el.inputNick.value = this.nickname;
      this.el.selectTeam.value = this.teamId;
      this.updateMenuSwatch();
      this.showToast('Wznawiam poprzedni mecz online...', 4000);
      void this.rejoinSavedRoom(saved.code, saved.sessionToken);
      return;
    }

    if (inviteCode && inviteCode.length === GAME_CONFIG.ROOM_CODE_LENGTH) {
      this.el.inputRoomCode.value = inviteCode;
      this.openOnlineLobby();
      this.showToast(`Gotowy do dołączenia do pokoju ${inviteCode}.`, 3500);
    }
  }

  private async rejoinSavedRoom(code: string, sessionToken: string): Promise<void> {
    const res = await this.net.joinRoom(code, this.nickname, this.teamId, sessionToken);
    if (!res.ok) {
      this.net.clearSession();
      this.hideToast();
      return;
    }
    this.mode = 'online';
    this.onlineRoomCode = res.code;
    this.onlineMySlot = res.slot;
    this.hideToast();
    this.handleRoomUpdate(res.snapshot);

    if (res.activeSimulation && res.elapsedAnimMs !== undefined) {
      const elapsedSec = res.elapsedAnimMs / 1000;
      this.playback = {
        sim: res.activeSimulation,
        startPerfMs: performance.now() - elapsedSec * 1000,
        firedEventIdx: new Set(),
        isReplay: false,
        onComplete: () => {
          this.scene.setAimPreview(null);
        },
      };
    }
  }

  private handleNetStatus(
    state: 'connecting' | 'connected' | 'disconnected' | 'wakeup',
    message: string
  ): void {
    if (state === 'connecting' || state === 'wakeup') {
      this.el.onlineStatus.textContent = message;
      this.el.onlineStatus.classList.remove('hidden');
      if (this.mode === 'online') {
        this.showToast(message, 0);
      }
    } else if (state === 'connected') {
      this.el.onlineStatus.textContent = message;
      if (this.mode === 'online') {
        this.hideToast();
        // Auto-rejoin active room after mobile backgrounding / temporary drop
        const saved = this.net.getSavedSession();
        if (saved && this.onlineRoomCode === saved.code) {
          void this.rejoinSavedRoom(saved.code, saved.sessionToken);
        }
      } else {
        this.el.onlineStatus.classList.add('hidden');
      }
    } else if (state === 'disconnected') {
      this.showToast(message, 0);
    }
  }

  private async handleCreateRoom(): Promise<void> {
    this.audio.unlock();
    this.audio.playClick();
    this.commitMenuProfile();
    this.el.onlineError.classList.add('hidden');
    this.el.btnCreateRoom.disabled = true;

    const res = await this.net.createRoom(this.nickname, this.teamId);
    this.el.btnCreateRoom.disabled = false;

    if (!res.ok) {
      this.el.onlineError.textContent = res.error;
      this.el.onlineError.classList.remove('hidden');
      return;
    }

    this.mode = 'online';
    this.onlineRoomCode = res.code;
    this.onlineMySlot = res.slot;
    this.el.roomCodeDisplay.textContent = res.code;
    this.el.onlineChoicePane.classList.add('hidden');
    this.el.onlineWaitingPane.classList.remove('hidden');
    this.el.onlineStatus.classList.add('hidden');

    // Update URL cleanly so refreshing keeps context
    const url = new URL(window.location.href);
    url.searchParams.set('room', res.code);
    window.history.replaceState({}, '', url.pathname + url.search);
  }

  private async handleJoinRoomClick(): Promise<void> {
    this.audio.unlock();
    this.audio.playClick();
    this.commitMenuProfile();
    const code = this.el.inputRoomCode.value.trim().toUpperCase();
    this.el.onlineError.classList.add('hidden');

    if (code.length !== GAME_CONFIG.ROOM_CODE_LENGTH) {
      this.el.onlineError.textContent = 'Wpisz 5-znakowy kod pokoju.';
      this.el.onlineError.classList.remove('hidden');
      return;
    }

    this.el.btnJoinRoom.disabled = true;
    const saved = this.net.getSavedSession();
    const token = saved?.code === code ? saved.sessionToken : undefined;
    const res = await this.net.joinRoom(code, this.nickname, this.teamId, token);
    this.el.btnJoinRoom.disabled = false;

    if (!res.ok) {
      this.el.onlineError.textContent = res.error;
      this.el.onlineError.classList.remove('hidden');
      return;
    }

    this.mode = 'online';
    this.onlineRoomCode = res.code;
    this.onlineMySlot = res.slot;
    this.handleRoomUpdate(res.snapshot);
  }

  private async copyInviteLink(): Promise<void> {
    if (!this.onlineRoomCode) return;
    const url = new URL(window.location.href);
    url.searchParams.set('room', this.onlineRoomCode);
    try {
      await navigator.clipboard.writeText(url.toString());
      this.el.btnCopyInvite.textContent = '✅ Skopiowano link!';
      this.scheduleTimeout(() => {
        this.el.btnCopyInvite.textContent = '📋 Skopiuj link zaproszenia';
      }, 2000);
    } catch {
      this.showToast(`Link: ${url.toString()}`, 5000);
    }
  }

  private handleRoomUpdate(snapshot: RoomSnapshot): void {
    this.onlineSnapshot = snapshot;
    this.onlineRoomCode = snapshot.code;
    this.match = snapshot.match;

    const p0 = snapshot.players[0];
    const p1 = snapshot.players[1];
    this.names = [p0?.nickname ?? 'Oczekiwanie...', p1?.nickname ?? 'Oczekiwanie...'];
    this.teamIds = [
      p0?.teamId ?? FICTIONAL_TEAMS[0].id,
      p1?.teamId ?? FICTIONAL_TEAMS[1].id,
    ];

    // Opponent disconnect countdown warning (30 s window)
    if (this.onlineDisconnectTimerId) {
      window.clearInterval(this.onlineDisconnectTimerId);
      this.onlineDisconnectTimerId = null;
    }
    if (snapshot.disconnectDeadlineMs && snapshot.disconnectDeadlineMs.slot !== this.onlineMySlot) {
      const remServer = Math.max(0, snapshot.disconnectDeadlineMs.deadlineMs - snapshot.serverNowMs);
      const localDeadline = performance.now() + remServer;
      const tickWarn = () => {
        const sec = Math.max(0, Math.ceil((localDeadline - performance.now()) / 1000));
        this.showToast(`Przeciwnik rozłączony — ${sec} s na powrót...`, 0);
      };
      tickWarn();
      this.onlineDisconnectTimerId = window.setInterval(tickWarn, 500);
    } else if (this.net.isConnected()) {
      this.hideToast();
    }

    if (snapshot.status === 'waiting') {
      this.showScreen('online');
      this.el.onlineChoicePane.classList.add('hidden');
      this.el.onlineWaitingPane.classList.remove('hidden');
      this.el.roomCodeDisplay.textContent = snapshot.code;
      this.el.hud.classList.add('hidden');
      this.el.turnBanner.classList.add('hidden');
      this.input.setMode('disabled');
      return;
    }

    this.showScreen('none');
    this.el.hud.classList.remove('hidden');
    this.el.trainingBar.classList.add('hidden');
    this.updateScoreboardHUD();

    if (snapshot.status === 'aiming') {
      // Only reset ball if not currently finishing previous playback
      if (!this.playback) {
        this.scene.resetForNextKick();
      }
      const myInfo = snapshot.players[this.onlineMySlot];
      const amShooter = snapshot.match.currentShooter === this.onlineMySlot;

      if (snapshot.turnDeadlineMs) {
        const remainingMs = Math.max(0, snapshot.turnDeadlineMs - snapshot.serverNowMs);
        this.onlineDeadlineLocalMs = performance.now() + remainingMs;
      } else {
        this.onlineDeadlineLocalMs = null;
      }
      this.lastTickSecond = -1;

      if (myInfo?.hasSubmitted) {
        this.input.setMode('disabled');
        this.setTurnPrompt('⏳', 'Czekam na przeciwnika...', true);
      } else if (amShooter) {
        this.scene.setViewMode('shooter');
        this.input.setMode('shoot');
        this.audio.playWhistle(true);
        this.setTurnPrompt('⚽', 'Twój strzał! Przeciągnij w stronę bramki', true);
      } else {
        this.scene.setViewMode('keeper');
        this.input.setMode('keep');
        this.audio.playWhistle(true);
        this.setTurnPrompt('🧤', 'Obrona! Dotknij miejsca rzutu bramkarza', true);
      }
      return;
    }

    if (snapshot.status === 'animating') {
      this.onlineDeadlineLocalMs = null;
      this.input.setMode('disabled');
      this.el.turnBanner.classList.add('hidden');
      return;
    }

    if (snapshot.status === 'finished') {
      this.onlineDeadlineLocalMs = null;
      this.input.setMode('disabled');
      this.el.turnBanner.classList.add('hidden');
      this.showMatchResult(snapshot.forfeitReason);

      const me = snapshot.players[this.onlineMySlot];
      const other = snapshot.players[this.onlineMySlot === 0 ? 1 : 0];
      if (me?.rematchRequested) {
        this.el.btnRematch.disabled = true;
        this.el.rematchStatus.textContent = 'Czekam na zgodę przeciwnika...';
        this.el.rematchStatus.classList.remove('hidden');
      } else if (other?.rematchRequested) {
        this.el.btnRematch.disabled = false;
        this.el.rematchStatus.textContent = `${other.nickname} chce rewanżu!`;
        this.el.rematchStatus.classList.remove('hidden');
      } else {
        this.el.btnRematch.disabled = !other || !other.connected;
        this.el.rematchStatus.classList.add('hidden');
      }
    }
  }

  private handleOnlineRoundResolve(payload: RoundResolvePayload): void {
    this.onlineDeadlineLocalMs = null;
    this.input.setMode('disabled');
    this.el.turnBanner.classList.add('hidden');
    this.scene.setAimPreview(null);
    this.scene.setKeeperMarker(null);

    if (payload.shotTimeout && payload.shooterSlot === this.onlineMySlot) {
      this.showToast('Czas minął — wykonano losowy strzał.', 2200);
    } else if (payload.keeperTimeout && payload.shooterSlot !== this.onlineMySlot) {
      this.showToast('Czas minął — losowy rzut bramkarza.', 2200);
    }

    // Start animation simultaneously using identical server-provided startDelayMs
    this.playback = {
      sim: payload.simulation,
      startPerfMs: performance.now() + payload.startDelayMs,
      firedEventIdx: new Set(),
      isReplay: false,
      onComplete: () => {
        this.match = payload.nextMatch;
        this.updateScoreboardHUD();
        if (this.onlineSnapshot?.status === 'aiming') {
          this.scene.resetForNextKick();
        }
      },
    };
  }

  private handleRematchClick(): void {
    if (this.mode === 'online') {
      this.net.requestRematch();
      this.el.btnRematch.disabled = true;
      this.el.rematchStatus.textContent = 'Czekam na zgodę przeciwnika...';
      this.el.rematchStatus.classList.remove('hidden');
      return;
    }
    if (this.mode === 'ai') {
      this.startAI(this.difficulty);
    } else if (this.mode === 'local2p') {
      this.startLocal2P();
    } else {
      this.startTraining();
    }
  }

  private showMatchResult(forfeitReason?: string): void {
    const winner = this.match.winner;
    let isWin = true;
    if (this.mode === 'online') {
      isWin = winner === this.onlineMySlot;
      this.el.resultBadge.textContent = isWin ? '🏆 ZWYCIĘSTWO!' : 'PORAŻKA';
      this.el.resultBadge.className = `result-badge ${isWin ? 'win' : 'lose'}`;
    } else if (this.mode === 'ai') {
      isWin = winner === 0;
      this.el.resultBadge.textContent = isWin ? '🏆 ZWYCIĘSTWO!' : 'PORAŻKA';
      this.el.resultBadge.className = `result-badge ${isWin ? 'win' : 'lose'}`;
    } else {
      const winnerName = winner !== null ? this.names[winner] : 'Remis';
      this.el.resultBadge.textContent = `🏆 Wygrywa ${winnerName}!`;
      this.el.resultBadge.className = 'result-badge win';
    }

    this.el.resName0.textContent = this.names[0];
    this.el.resName1.textContent = this.names[1];
    this.el.resScore.textContent = `${this.match.scores[0]} : ${this.match.scores[1]}`;
    this.el.resultDetail.textContent =
      forfeitReason ??
      (this.match.kicksTaken[0] > GAME_CONFIG.REGULATION_KICKS
        ? 'Rozstrzygnięcie w nagłej śmierci!'
        : 'Koniec serii rzutów karnych.');
    this.el.btnRematch.disabled = false;
    this.el.rematchStatus.classList.add('hidden');
    this.showScreen('result');
  }

  // ==================== PLAYBACK & REPLAY ====================
  private playSimulationWithOptionalReplay(
    sim: SimulationResult,
    offerReplay: boolean,
    onDone: () => void
  ): void {
    this.scene.setAimPreview(null);
    this.scene.setKeeperMarker(null);
    this.playback = {
      sim,
      startPerfMs: performance.now() + 90,
      firedEventIdx: new Set(),
      isReplay: false,
      onComplete: () => {
        if (offerReplay && (sim.outcome === 'goal' || sim.hitPost || sim.outcome === 'saved')) {
          this.scheduleTimeout(() => {
            if (!this.mode) return;
            this.scene.setViewMode('replay');
            this.el.replayBar.classList.remove('hidden');
            this.playback = {
              sim,
              startPerfMs: performance.now(),
              firedEventIdx: new Set(),
              isReplay: true,
              onComplete: () => {
                this.el.replayBar.classList.add('hidden');
                onDone();
              },
            };
          }, 520);
        } else {
          this.scheduleTimeout(onDone, 480);
        }
      },
    };
  }

  private triggerOutcomeCallout(sim: SimulationResult): void {
    if (sim.outcome === 'goal') {
      this.audio.playCrowdCheer();
      this.scene.triggerCrowdExcitement(1.0);
      this.showCallout('GOL!', sim.hitPost ? 'Od słupka do bramki!' : '', 'goal', 1500);
    } else if (sim.outcome === 'saved') {
      this.audio.playCrowdGroan();
      this.showCallout('OBRONA!', 'Świetna parada bramkarza!', 'saved', 1500);
    } else if (sim.outcome === 'post') {
      this.audio.playCrowdGroan();
      this.showCallout('SŁUPEK!', 'Zabrakło centymetrów!', 'post', 1500);
    } else {
      this.audio.playCrowdGroan();
      this.showCallout(
        'PUDŁO!',
        sim.inaccuracyApplied > 0.35 ? 'Za mocny strzał — straciłeś celność!' : 'Piłka obok bramki',
        'miss',
        1500
      );
    }
  }

  private handleResize = (): void => {
    this.scene.resize();
    this.input.resizeOverlay();
  };

  private handleVisibilityChange = (): void => {
    if (document.visibilityState === 'visible' && this.mode === 'online' && this.onlineRoomCode) {
      const saved = this.net.getSavedSession();
      if (saved) {
        void this.rejoinSavedRoom(saved.code, saved.sessionToken);
      }
    }
  };

  private randomSeed(): number {
    return Math.floor(Math.random() * 2_000_000_000) + 1;
  }

  private loop = (nowMs: number): void => {
    if (this.disposed) return;
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    // Update online 10s move timer UI
    if (this.mode === 'online' && this.onlineDeadlineLocalMs !== null) {
      const remMs = Math.max(0, this.onlineDeadlineLocalMs - nowMs);
      const sec = Math.ceil(remMs / 1000);
      this.el.turnTimer.textContent = String(sec);
      this.el.turnTimer.classList.toggle('urgent', sec <= 3);
      this.el.turnTimerFill.style.width = `${Math.max(0, Math.min(100, (remMs / GAME_CONFIG.MOVE_TIME_LIMIT_MS) * 100))}%`;
      if (sec <= 3 && sec > 0 && sec !== this.lastTickSecond) {
        this.lastTickSecond = sec;
        this.audio.playTick(true);
      }
    }

    // Drive active trajectory playback
    if (this.playback) {
      const pb = this.playback;
      const elapsed = (nowMs - pb.startPerfMs) / 1000;
      if (elapsed >= 0) {
        const speedMult = pb.isReplay ? 0.72 : 1.0;
        const simT = elapsed * speedMult;
        this.scene.applySimulationFrame(pb.sim, simT, pb.isReplay);

        // Fire synchronized Web Audio API events once each
        for (let i = 0; i < pb.sim.events.length; i++) {
          if (pb.firedEventIdx.has(i)) continue;
          const ev = pb.sim.events[i];
          if (simT >= ev.t) {
            pb.firedEventIdx.add(i);
            if (!pb.isReplay) {
              if (ev.type === 'kick') this.audio.playKick(ev.intensity);
              else if (ev.type === 'post') this.audio.playPostClang(ev.intensity);
              else if (ev.type === 'net') this.audio.playNetSwish(ev.intensity);
              else if (ev.type === 'save') this.audio.playSave(ev.intensity);
              else if (ev.type === 'ground') this.audio.playGroundBounce(ev.intensity);
              else if (ev.type === 'goal') this.triggerOutcomeCallout(pb.sim);
            } else if (ev.type === 'kick' || ev.type === 'post' || ev.type === 'net') {
              if (ev.type === 'kick') this.audio.playKick(ev.intensity * 0.6);
              else if (ev.type === 'post') this.audio.playPostClang(ev.intensity * 0.6);
              else if (ev.type === 'net') this.audio.playNetSwish(ev.intensity * 0.6);
            }
          }
        }

        // Complete playback when duration ends
        if (simT >= pb.sim.duration) {
          if (!pb.isReplay && pb.sim.outcome !== 'goal') {
            this.triggerOutcomeCallout(pb.sim);
          }
          const cb = pb.onComplete;
          this.playback = null;
          cb();
        }
      }
    }

    this.scene.render(dt);
    this.rafId = requestAnimationFrame(this.loop);
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.clearScheduledTimeouts();
    if (this.onlineDisconnectTimerId) window.clearInterval(this.onlineDisconnectTimerId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('orientationchange', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.input.dispose();
    this.scene.dispose();
    this.audio.dispose();
    this.net.disconnect();
  }
}
