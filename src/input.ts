import { FIELD, clamp, type KeeperInput, type ShotInput } from '../shared/constants.js';

interface PointerPoint {
  x: number;
  y: number;
  t: number;
}

export type InputMode = 'disabled' | 'shoot' | 'keep';

export interface InputCallbacks {
  projectToGoal: (clientX: number, clientY: number) => { x: number; y: number } | null;
  onShotPreview: (shot: ShotInput | null) => void;
  onShotCommit: (shot: ShotInput) => void;
  onKeeperPreview: (dive: KeeperInput | null) => void;
  onKeeperCommit: (dive: KeeperInput) => void;
}

/**
 * Unified Pointer Events controller for touch (Android Chrome) and mouse (Windows).
 * - Shoot mode: single swipe gesture. Direction = aim, swipe speed & length = power,
 *   lateral arc bowing = spin/curve. Overpowered shots lose accuracy in physics.
 * - Keep mode: tap or click where the goalkeeper should dive.
 */
export class GestureInput {
  private targetEl: HTMLElement;
  private overlayCanvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private callbacks: InputCallbacks;
  private mode: InputMode = 'disabled';
  private activePointerId: number | null = null;
  private points: PointerPoint[] = [];

  constructor(
    targetEl: HTMLElement,
    overlayCanvas: HTMLCanvasElement,
    callbacks: InputCallbacks
  ) {
    this.targetEl = targetEl;
    this.overlayCanvas = overlayCanvas;
    this.ctx = overlayCanvas.getContext('2d')!;
    this.callbacks = callbacks;

    this.targetEl.addEventListener('pointerdown', this.handlePointerDown, { passive: false });
    window.addEventListener('pointermove', this.handlePointerMove, { passive: false });
    window.addEventListener('pointerup', this.handlePointerUp, { passive: false });
    window.addEventListener('pointercancel', this.handlePointerCancel);
    this.resizeOverlay();
  }

  public setMode(mode: InputMode): void {
    this.mode = mode;
    this.cancelActiveGesture();
    this.targetEl.style.cursor =
      mode === 'shoot' ? 'crosshair' : mode === 'keep' ? 'pointer' : 'default';
  }

  public resizeOverlay(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, this.overlayCanvas.clientWidth);
    const h = Math.max(1, this.overlayCanvas.clientHeight);
    this.overlayCanvas.width = Math.round(w * dpr);
    this.overlayCanvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private cancelActiveGesture(): void {
    this.activePointerId = null;
    this.points = [];
    this.clearOverlay();
    this.callbacks.onShotPreview(null);
    this.callbacks.onKeeperPreview(null);
  }

  private clearOverlay(): void {
    const w = this.overlayCanvas.clientWidth;
    const h = this.overlayCanvas.clientHeight;
    this.ctx.clearRect(0, 0, w, h);
  }

  private handlePointerDown = (e: PointerEvent): void => {
    if (this.mode === 'disabled') return;
    if (this.activePointerId !== null) return;
    // Only primary mouse button
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    e.preventDefault();
    this.activePointerId = e.pointerId;
    this.points = [{ x: e.clientX, y: e.clientY, t: performance.now() }];

    try {
      this.targetEl.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (this.mode === 'keep') {
      const dive = this.computeKeeperDive(e.clientX, e.clientY);
      if (dive) this.callbacks.onKeeperPreview(dive);
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (this.activePointerId !== e.pointerId || this.mode === 'disabled') return;
    e.preventDefault();

    if (this.mode === 'keep') {
      const dive = this.computeKeeperDive(e.clientX, e.clientY);
      if (dive) this.callbacks.onKeeperPreview(dive);
      return;
    }

    const now = performance.now();
    const last = this.points[this.points.length - 1];
    if (!last || Math.hypot(e.clientX - last.x, e.clientY - last.y) >= 3) {
      this.points.push({ x: e.clientX, y: e.clientY, t: now });
      if (this.points.length > 64) {
        this.points.shift();
      }
    }

    const shot = this.computeShotFromPoints(this.points);
    this.drawSwipeTrail(this.points, shot);
    if (shot) {
      this.callbacks.onShotPreview(shot);
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (this.activePointerId !== e.pointerId) return;
    e.preventDefault();
    this.activePointerId = null;

    if (this.mode === 'keep') {
      const dive = this.computeKeeperDive(e.clientX, e.clientY);
      this.clearOverlay();
      this.points = [];
      if (dive) {
        this.callbacks.onKeeperPreview(dive);
        this.callbacks.onKeeperCommit(dive);
      }
      return;
    }

    if (this.mode === 'shoot') {
      this.points.push({ x: e.clientX, y: e.clientY, t: performance.now() });
      const shot = this.computeShotFromPoints(this.points);
      this.clearOverlay();
      this.points = [];
      if (shot) {
        this.callbacks.onShotPreview(null);
        this.callbacks.onShotCommit(shot);
      } else {
        this.callbacks.onShotPreview(null);
      }
    }
  };

  private handlePointerCancel = (e: PointerEvent): void => {
    if (this.activePointerId === e.pointerId) {
      this.cancelActiveGesture();
    }
  };

  private computeKeeperDive(clientX: number, clientY: number): KeeperInput | null {
    const p = this.callbacks.projectToGoal(clientX, clientY);
    if (!p) return null;
    return {
      diveX: Number(clamp(p.x, -1.78, 1.78).toFixed(2)),
      diveY: Number(clamp(p.y, 0.22, 2.32).toFixed(2)),
    };
  }

  /**
   * Computes shot aim (targetX, targetY), power, and spin/curl from a single pointer swipe.
   */
  private computeShotFromPoints(pts: PointerPoint[]): ShotInput | null {
    if (pts.length < 2) return null;

    const start = pts[0];
    const end = pts[pts.length - 1];
    const dx = end.x - start.x;
    const dy = end.y - start.y; // negative = swiped UP toward goal
    const dist = Math.hypot(dx, dy);

    // Require minimum upward swipe length so accidental taps don't fire
    if (dist < 32 || dy > -18) return null;

    const durationMs = Math.max(45, end.t - start.t);
    const speedPxPerMs = dist / durationMs;

    // Project swipe endpoint onto goal plane if user swiped toward goal;
    // combine with angle direction from start so swiping from bottom of phone feels super natural
    const rect = this.targetEl.getBoundingClientRect();
    const minDim = Math.max(300, Math.min(rect.width, rect.height));
    const normDist = dist / minDim;

    // Angle & directional horizontal aim
    const ratioX = dx / Math.max(40, -dy);
    const projectedEnd = this.callbacks.projectToGoal(end.x, end.y);
    const rawGoalX = projectedEnd
      ? projectedEnd.x * 0.62 + ratioX * 1.55 * 0.38
      : ratioX * 1.7;

    // Height driven smoothly by swipe vertical reach relative to screen + slight projection blend
    const verticalNorm = clamp(-dy / (rect.height * 0.48), 0.05, 1.35);
    const projY = projectedEnd ? clamp(projectedEnd.y, 0.15, 3.8) : 1.0;
    const rawGoalY = clamp(verticalNorm * 2.15 * 0.62 + projY * 0.38, 0.15, 3.75);

    // Power driven by BOTH swipe speed (fast flick = rocket) and length
    const speedPower = clamp((speedPxPerMs - 0.25) / 1.45, 0, 1);
    const lengthPower = clamp((normDist - 0.08) / 0.52, 0, 1);
    const power = clamp(0.18 + speedPower * 0.56 + lengthPower * 0.32, 0.2, 1.0);

    // Spin / curve measured from signed perpendicular bowing of swipe path relative to chord (start -> end)
    // If path bows RIGHT (+X in screen space), player drew a ')' curve -> curls LEFT (positive wy)
    // If path bows LEFT (-X in screen space), player drew a '(' curve -> curls RIGHT (negative wy)
    let maxSignedDev = 0;
    const chordLen = Math.max(1, dist);
    const nx = -dy / chordLen; // right-hand perpendicular when dy < 0: nx > 0 points RIGHT
    const ny = dx / chordLen;

    for (let i = 1; i < pts.length - 1; i++) {
      const px = pts[i].x - start.x;
      const py = pts[i].y - start.y;
      const signed = px * nx + py * ny;
      if (Math.abs(signed) > Math.abs(maxSignedDev)) {
        maxSignedDev = signed;
      }
    }

    const spinNorm = clamp(maxSignedDev / Math.max(26, chordLen * 0.26), -1, 1);
    // Deadzone tiny jitters so straight swipes stay crisp
    const spin = Math.abs(spinNorm) < 0.12 ? 0 : spinNorm;

    return {
      targetX: Number(clamp(rawGoalX, -FIELD.GOAL_HALF_WIDTH - 2.1, FIELD.GOAL_HALF_WIDTH + 2.1).toFixed(2)),
      targetY: Number(clamp(rawGoalY, 0.16, 3.85).toFixed(2)),
      power: Number(power.toFixed(2)),
      spin: Number(spin.toFixed(2)),
    };
  }

  private drawSwipeTrail(pts: PointerPoint[], shot: ShotInput | null): void {
    this.clearOverlay();
    if (pts.length < 2) return;

    const rect = this.overlayCanvas.getBoundingClientRect();
    const ctx = this.ctx;

    const color =
      !shot
        ? 'rgba(226,232,240,0.6)'
        : shot.power > 0.85
          ? '#fb7185'
          : shot.power > 0.72
            ? '#fbbf24'
            : '#4ade80';

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Outer glow ribbon
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = 14;
    ctx.beginPath();
    pts.forEach((p, i) => {
      const x = p.x - rect.left;
      const y = p.y - rect.top;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Inner crisp core
    ctx.globalAlpha = 0.95;
    ctx.lineWidth = 4.5;
    ctx.stroke();

    // Power badge at tip
    if (shot) {
      const end = pts[pts.length - 1];
      const ex = end.x - rect.left;
      const ey = end.y - rect.top;
      const pct = Math.round(shot.power * 100);
      const label =
        shot.power > 0.85
          ? `${pct}% ⚠`
          : Math.abs(shot.spin) > 0.28
            ? `${pct}% ↷`
            : `${pct}%`;

      ctx.fillStyle = 'rgba(7, 16, 31, 0.88)';
      ctx.beginPath();
      ctx.roundRect(ex - 36, ey - 46, 72, 28, 8);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.8;
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, ex, ey - 32);
    }

    ctx.restore();
  }

  public dispose(): void {
    this.targetEl.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerCancel);
  }
}
