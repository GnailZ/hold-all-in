/**
 * Full-Canvas 2D Dark Financial Terminal UI Engine for《满仓拿住！》WeChat Mini Game.
 * - Zero DOM / Zero CSS: 100% Canvas 2D rendering onto WeChat's main canvas at 60fps.
 * - Pixel-accurate safe layout avoiding statusBar, top-right WeChat capsule, and bottom safeArea.
 * - Single-finger touch tracking (identifier-locked) for Hold-to-Buy, 0.9s Lock Ring,
 *   early-release Sell Queue, Limit-Down pulse, and Vertical Swipe 1x -> 3x -> 5x Leverage Rail.
 * - Full modal suite: 4s Rewind Offer, 2s Test-Mode Simulated Ad, Daily Retry Gate,
 *   Settlement Card (with 3-Way Group PK & Buy & Hold comparison), and 3-Tab Panel (战绩 / 图鉴 / 性格诊断).
 */

import { HoldAllInGame, getBuyHoldVerdict, type HudSnapshot } from '../src/game';
import { platform } from '../src/platform';
import { REAL_MARKET_SLICES } from '../src/realMarket';
import { HISTORICAL_SCENARIOS, getTodayDateKey } from '../src/scenarios';
import type { PlayMode, PosterRoundData, RoundSummary } from '../src/types';
import type { SimulatedAdState } from './ads';
import { DiagnosisManager, type DiagnosisReport } from './diagnosis';
import { evaluatePkOutcome, type PkChallengeSpec } from './share';
import { getWx, type WxCanvas, type WxMenuButtonRect, type WxTouchEvent } from './wx-types';

const FONT =
  '-apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", "Hiragino Sans GB", sans-serif';

const SWIPE_3X_PX = 38;
const SWIPE_5X_PX = 88;
const REWIND_DECISION_SEC = 4.0;

export interface LayoutMetrics {
  width: number;
  height: number;
  dpr: number;
  statusBarHeight: number;
  safeBottom: number;
  capsule: WxMenuButtonRect;
  modeBarRect: Rect;
  hudRowY: number;
  progressBarY: number;
  pkBannerRect: Rect;
  chartRect: Rect;
  holdBtnCenter: { x: number; y: number; r: number };
  buffRowY: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface HitBox {
  id: string;
  rect: Rect;
  onTap: () => void;
}

interface FloatingBanner {
  text: string;
  variant: 'gold' | 'red' | 'green';
  createdAt: number;
  duration: number;
}

interface FloatingCallout {
  eyebrow?: string;
  value: string;
  variant: 'red' | 'green' | 'gold' | 'white';
  size: 'md' | 'lg' | 'xl';
  stickyKey?: string;
  createdAt: number;
  duration: number;
}

interface ToastMessage {
  text: string;
  createdAt: number;
  duration: number;
}

export type ActiveModal =
  | null
  | { kind: 'rewind'; remainingSec: number; cause: 'normal' | 'overnight' | 'pinbar'; rewindSecAvailable: number }
  | { kind: 'daily-retry' }
  | { kind: 'result'; summary: RoundSummary; posterData: PosterRoundData; scrollY: number }
  | {
      kind: 'history';
      tab: 'records' | 'compendium' | 'diagnosis';
      compendiumSub: 'real' | 'history';
      scrollY: number;
    };

export interface MiniGameUIActions {
  onSelectMode: (mode: PlayMode) => void;
  onRestart: () => void;
  onToggleSound: () => void;
  onSharePk: () => void;
  onExitPkChallenge: () => void;
  onArmBuff: (buff: 'feeFree' | 'liqShield') => void;
  onHoldButtonPress: () => void;
  onAcceptRewind: () => void;
  onDeclineRewind: () => void;
  onDailyRetryWatchAd: () => void;
  onDailyRetryShare: () => void;
  onPlayAgain: () => void;
  onSaveBattlePoster: () => void;
  onSaveDiagnosisPoster: () => void;
  onUnlockDiagnosisByAd: () => void;
  onFinishSimulatedAd: (claim: boolean) => void;
}

function formatYuan(val: number): string {
  return `¥${Math.round(val).toLocaleString('en-US')}`;
}

function formatSignedPct(val: number): string {
  const pct = val * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, Math.max(0, w / 2), Math.max(0, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 2,
): string[] {
  const chars = Array.from(text);
  const lines: string[] = [];
  let cur = '';
  for (const ch of chars) {
    const test = cur + ch;
    if (ctx.measureText(test).width > maxWidth && cur.length > 0) {
      lines.push(cur);
      cur = ch;
      if (lines.length >= maxLines) break;
    } else {
      cur = test;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines;
}

function pointInRect(px: number, py: number, r: Rect): boolean {
  return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
}

export class MiniGameCanvasUI {
  private canvas: WxCanvas;
  private ctx: CanvasRenderingContext2D;
  private game!: HoldAllInGame;
  private actions: MiniGameUIActions;

  public layout: LayoutMetrics;
  private hud: HudSnapshot | null = null;
  private activeChallenge: PkChallengeSpec | null = null;
  private modal: ActiveModal = null;
  private simAd: SimulatedAdState | null = null;

  // Dynamic feedback state
  private banners: FloatingBanner[] = [];
  private callouts: FloatingCallout[] = [];
  private toast: ToastMessage | null = null;
  private atmosphere: { kind: 'surge' | 'escape' | 'crash' | 'dip' | 'liquidation'; alpha: number } | null = null;
  private shakeTime = 0;
  private shakeIntensity = 0;

  // Hit-testing & single-finger touch state
  private hitBoxes: HitBox[] = [];
  private activeTouchId: number | null = null;
  private touchMode: 'none' | 'hold' | 'tap' | 'scroll' = 'none';
  private holdOriginY = 0;
  private holdCurrentDy = 0;
  private touchStartX = 0;
  private touchStartY = 0;
  private scrollLastY = 0;
  private touchMoved = false;

  constructor(canvas: WxCanvas, actions: MiniGameUIActions) {
    this.canvas = canvas;
    this.actions = actions;
    this.layout = this.computeLayout();
    this.canvas.width = Math.round(this.layout.width * this.layout.dpr);
    this.canvas.height = Math.round(this.layout.height * this.layout.dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not create 2D context on WeChat main canvas');
    this.ctx = ctx;

    this.bindTouchEvents();
  }

  public attachGame(game: HoldAllInGame): void {
    this.game = game;
    this.syncChartViewport();
  }

  public computeLayout(): LayoutMetrics {
    const runtime = getWx();
    const info =
      typeof runtime.getWindowInfo === 'function'
        ? runtime.getWindowInfo()
        : runtime.getSystemInfoSync();

    const width = Math.max(320, info.windowWidth || info.screenWidth || 390);
    const height = Math.max(560, info.windowHeight || info.screenHeight || 844);
    const dpr = Math.min(info.pixelRatio || 2, 3);
    const statusBarHeight = info.statusBarHeight ?? 44;
    const safeBottom = info.safeArea ? Math.max(0, height - info.safeArea.bottom) : 20;

    let capsule: WxMenuButtonRect;
    try {
      const mb = runtime.getMenuButtonBoundingClientRect?.();
      if (mb && mb.width > 0 && mb.height > 0) {
        capsule = mb;
      } else {
        capsule = {
          width: 87,
          height: 32,
          top: statusBarHeight + 4,
          right: width - 7,
          bottom: statusBarHeight + 36,
          left: width - 94,
        };
      }
    } catch {
      capsule = {
        width: 87,
        height: 32,
        top: statusBarHeight + 4,
        right: width - 7,
        bottom: statusBarHeight + 36,
        left: width - 94,
      };
    }

    const modeBarX = 10;
    const modeBarRight = Math.max(220, capsule.left - 8);
    const modeBarRect: Rect = {
      x: modeBarX,
      y: capsule.top,
      w: modeBarRight - modeBarX,
      h: capsule.height,
    };

    const hudRowY = Math.max(capsule.bottom + 8, statusBarHeight + 44);
    const progressBarY = hudRowY + 56;
    const pkBannerRect: Rect = {
      x: 12,
      y: progressBarY + 6,
      w: width - 24,
      h: 28,
    };

    const bottomStageH = 166 + safeBottom;
    const chartTop = progressBarY + 6;
    const chartBottom = height - bottomStageH;
    const chartRect: Rect = {
      x: 0,
      y: chartTop,
      w: width,
      h: Math.max(220, chartBottom - chartTop),
    };

    const holdBtnR = width < 360 ? 44 : 48;
    const holdBtnY = height - safeBottom - 76;
    const buffRowY = holdBtnY - holdBtnR - 42;

    return {
      width,
      height,
      dpr,
      statusBarHeight,
      safeBottom,
      capsule,
      modeBarRect,
      hudRowY,
      progressBarY,
      pkBannerRect,
      chartRect,
      holdBtnCenter: { x: width / 2, y: holdBtnY, r: holdBtnR },
      buffRowY,
    };
  }

  public syncChartViewport(): void {
    if (!this.game) return;
    const pkOffset = this.activeChallenge ? 34 : 0;
    const r = this.layout.chartRect;
    this.game.chart.setViewport(
      r.x,
      r.y + pkOffset,
      r.w,
      Math.max(180, r.h - pkOffset),
      this.layout.dpr,
    );
  }

  public setHud(hud: HudSnapshot): void {
    this.hud = hud;
  }

  public setChallenge(challenge: PkChallengeSpec | null): void {
    this.activeChallenge = challenge;
    this.syncChartViewport();
  }

  public setSimulatedAd(state: SimulatedAdState | null): void {
    this.simAd = state;
  }

  public getModal(): ActiveModal {
    return this.modal;
  }

  public openRewindModal(cause: 'normal' | 'overnight' | 'pinbar', rewindSecAvailable: number): void {
    this.modal = { kind: 'rewind', remainingSec: REWIND_DECISION_SEC, cause, rewindSecAvailable };
  }

  public openDailyRetryModal(): void {
    this.modal = { kind: 'daily-retry' };
  }

  public openResultModal(summary: RoundSummary, posterData: PosterRoundData): void {
    this.modal = { kind: 'result', summary, posterData, scrollY: 0 };
  }

  public openHistoryModal(tab: 'records' | 'compendium' | 'diagnosis' = 'records'): void {
    this.modal = { kind: 'history', tab, compendiumSub: 'real', scrollY: 0 };
  }

  public closeModal(): void {
    this.modal = null;
  }

  public showToast(text: string, duration = 2200): void {
    this.toast = { text, createdAt: platform.now(), duration };
  }

  public pushTopBanner(text: string, variant: 'gold' | 'red' | 'green'): void {
    this.banners.push({ text, variant, createdAt: platform.now(), duration: 2100 });
    if (this.banners.length > 2) this.banners.shift();
  }

  public pushCallout(payload: {
    eyebrow?: string;
    value: string;
    variant: 'red' | 'green' | 'gold' | 'white';
    size?: 'md' | 'lg' | 'xl';
    stickyKey?: string;
  }): void {
    const now = platform.now();
    if (payload.stickyKey) {
      const idx = this.callouts.findIndex((c) => c.stickyKey === payload.stickyKey);
      if (idx >= 0) this.callouts.splice(idx, 1);
    }
    this.callouts.push({
      eyebrow: payload.eyebrow,
      value: payload.value,
      variant: payload.variant,
      size: payload.size ?? 'lg',
      stickyKey: payload.stickyKey,
      createdAt: now,
      duration: payload.stickyKey ? 2400 : 1750,
    });
    if (this.callouts.length > 2) this.callouts.shift();
  }

  public clearStickyCallouts(): void {
    this.callouts = this.callouts.filter((c) => !c.stickyKey);
  }

  public clearAllOverlays(): void {
    this.banners = [];
    this.callouts = [];
  }

  public triggerAtmosphere(
    kind: 'surge' | 'escape' | 'crash' | 'dip' | 'liquidation',
    intensity: number,
  ): void {
    this.atmosphere = { kind, alpha: Math.min(1, 0.4 + intensity * 0.55) };
    if (kind === 'liquidation') {
      this.shakeTime = 0.45;
      this.shakeIntensity = 9;
    } else if (intensity >= 0.65) {
      this.shakeTime = 0.22;
      this.shakeIntensity = kind === 'crash' ? 5 : 3.5;
    }
  }

  public updateEffects(dt: number): void {
    if (this.atmosphere) {
      this.atmosphere.alpha = Math.max(0, this.atmosphere.alpha - dt * 1.15);
      if (this.atmosphere.alpha <= 0.01) this.atmosphere = null;
    }
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
    }
    if (this.modal?.kind === 'rewind' && !this.simAd?.active) {
      this.modal.remainingSec = Math.max(0, this.modal.remainingSec - dt);
      if (this.modal.remainingSec <= 0) {
        this.modal = null;
        this.actions.onDeclineRewind();
      }
    }
  }

  // ---- Single-Finger Touch Handling ----

  private bindTouchEvents(): void {
    const runtime = getWx();
    runtime.onTouchStart((e: WxTouchEvent) => this.handleTouchStart(e));
    runtime.onTouchMove((e: WxTouchEvent) => this.handleTouchMove(e));
    runtime.onTouchEnd((e: WxTouchEvent) => this.handleTouchEnd(e));
    runtime.onTouchCancel((e: WxTouchEvent) => this.handleTouchEnd(e));
  }

  private handleTouchStart(e: WxTouchEvent): void {
    const t = e.changedTouches?.[0] || e.touches?.[0];
    if (!t) return;
    if (this.activeTouchId !== null) return; // Single-finger guard

    this.activeTouchId = t.identifier;
    this.touchStartX = t.clientX;
    this.touchStartY = t.clientY;
    this.scrollLastY = t.clientY;
    this.touchMoved = false;

    // If a simulated ad or modal is open, only allow taps/scroll inside overlay
    if (this.simAd?.active || this.modal) {
      this.touchMode = 'tap';
      return;
    }

    // Check Hold Button circular hit area first for zero-latency press-to-buy!
    const hb = this.layout.holdBtnCenter;
    const dx = t.clientX - hb.x;
    const dy = t.clientY - hb.y;
    if (dx * dx + dy * dy <= (hb.r + 16) * (hb.r + 16)) {
      this.touchMode = 'hold';
      this.holdOriginY = t.clientY;
      this.holdCurrentDy = 0;
      this.actions.onHoldButtonPress();
      return;
    }

    this.touchMode = 'tap';
  }

  private handleTouchMove(e: WxTouchEvent): void {
    if (this.activeTouchId === null) return;
    const list = e.changedTouches?.length ? e.changedTouches : e.touches;
    const t = list?.find((item) => item.identifier === this.activeTouchId);
    if (!t) return;

    if (Math.hypot(t.clientX - this.touchStartX, t.clientY - this.touchStartY) > 10) {
      this.touchMoved = true;
    }

    if (this.touchMode === 'hold' && this.game) {
      const dy = this.holdOriginY - t.clientY; // positive when swiping UP
      this.holdCurrentDy = dy;
      if (this.game.isActiveFingerHoldAllowed()) {
        if (dy >= SWIPE_5X_PX) {
          this.game.setLeverage(5);
        } else if (dy >= SWIPE_3X_PX) {
          this.game.setLeverage(3);
        } else {
          this.game.setLeverage(1);
        }
      }
      return;
    }

    if ((this.modal?.kind === 'history' || this.modal?.kind === 'result') && this.touchMoved) {
      const deltaY = this.scrollLastY - t.clientY;
      this.scrollLastY = t.clientY;
      this.modal.scrollY = Math.max(0, this.modal.scrollY + deltaY);
      this.touchMode = 'scroll';
    }
  }

  private handleTouchEnd(e: WxTouchEvent): void {
    if (this.activeTouchId === null) return;
    const list = e.changedTouches?.length ? e.changedTouches : [];
    const matched = list.find((item) => item.identifier === this.activeTouchId);
    if (!matched && e.touches?.some((item) => item.identifier === this.activeTouchId)) {
      return;
    }

    const endX = matched ? matched.clientX : this.touchStartX;
    const endY = matched ? matched.clientY : this.touchStartY;
    const mode = this.touchMode;
    const wasScroll = mode === 'scroll' && this.touchMoved;

    this.activeTouchId = null;
    this.touchMode = 'none';
    this.holdCurrentDy = 0;

    if (mode === 'hold') {
      if (this.game && !this.modal && !this.simAd?.active) {
        this.game.releaseHold();
      }
      return;
    }

    if (wasScroll) return;

    // Reverse iterate hitBoxes so top-most rendered elements win
    for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
      if (pointInRect(endX, endY, this.hitBoxes[i].rect)) {
        this.hitBoxes[i].onTap();
        return;
      }
    }
  }

  /** Programmatic tap helper for E2E verification */
  public getHitBoxRect(id: string): Rect | null {
    for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
      if (this.hitBoxes[i].id === id) return { ...this.hitBoxes[i].rect };
    }
    return null;
  }

  public listHitBoxIds(): string[] {
    return this.hitBoxes.map((h) => h.id);
  }

  private addHitBox(id: string, rect: Rect, onTap: () => void): void {
    this.hitBoxes.push({ id, rect, onTap });
  }

  // ---- Main 60fps Unified Frame Renderer ----

  public renderFrame(dt: number, nowMs: number): void {
    const ctx = this.ctx;
    const { width: w, height: h, dpr } = this.layout;
    this.hitBoxes = [];

    // 1. Background & Subtle Camera Shake
    let sx = 0;
    let sy = 0;
    if (this.shakeTime > 0) {
      const mag = this.shakeIntensity * (this.shakeTime / 0.45);
      sx = (Math.random() - 0.5) * 2 * mag;
      sy = (Math.random() - 0.5) * 2 * mag;
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, sx * dpr, sy * dpr);

    // Deep financial terminal dark background
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, '#07090d');
    bgGrad.addColorStop(0.55, '#090c11');
    bgGrad.addColorStop(1, '#06080b');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(-16, -16, w + 32, h + 32);

    // Subtle atmosphere radial glow
    if (this.atmosphere && this.atmosphere.alpha > 0.01) {
      const color =
        this.atmosphere.kind === 'liquidation'
          ? `rgba(255, 45, 85, ${(this.atmosphere.alpha * 0.36).toFixed(3)})`
          : this.atmosphere.kind === 'escape' || this.atmosphere.kind === 'dip'
            ? `rgba(242, 201, 76, ${(this.atmosphere.alpha * 0.24).toFixed(3)})`
            : this.atmosphere.kind === 'surge'
              ? `rgba(239, 86, 86, ${(this.atmosphere.alpha * 0.24).toFixed(3)})`
              : `rgba(80, 200, 150, ${(this.atmosphere.alpha * 0.22).toFixed(3)})`;
      const glow = ctx.createRadialGradient(w / 2, h * 0.42, 30, w / 2, h * 0.42, w * 0.85);
      glow.addColorStop(0, color);
      glow.addColorStop(1, 'rgba(7, 9, 11, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);
    }

    // High-leverage perimeter vignette
    const lev = this.hud?.leverage ?? 1;
    if (this.hud?.holding && lev >= 3) {
      const vig = ctx.createRadialGradient(w / 2, h / 2, w * 0.32, w / 2, h / 2, h * 0.62);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(
        1,
        lev === 5 ? 'rgba(255, 45, 110, 0.22)' : 'rgba(245, 166, 35, 0.14)',
      );
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();

    // 2. Render 60fps K-Line Chart into center stage
    if (this.game) {
      this.game.renderChartNow(dt, nowMs);
    }

    // 3. Draw HUD, Overlays, Bottom Controls, Modals & Toast in logical coordinates
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, sx * dpr, sy * dpr);

    this.drawTopModeBar(ctx);
    this.drawHudRow(ctx);
    this.drawProgressBar(ctx);
    if (this.activeChallenge) {
      this.drawPkBanner(ctx, this.activeChallenge);
    }
    this.drawInRoundOverlays(ctx, nowMs);
    this.drawBottomStage(ctx, nowMs);

    // Modals (clear base hitboxes when modal active so clicks don't bleed through)
    if (this.modal) {
      this.hitBoxes = [];
      this.drawModal(ctx, nowMs);
    }

    // Simulated Rewarded Video Ad sits above everything
    if (this.simAd?.active) {
      this.hitBoxes = [];
      this.drawSimulatedAdOverlay(ctx, this.simAd);
    }

    // Toast bar on top
    this.drawToast(ctx, nowMs);

    ctx.restore();
  }

  private drawTopModeBar(ctx: CanvasRenderingContext2D): void {
    const r = this.layout.modeBarRect;
    const modes: Array<{ id: PlayMode; label: string }> = [
      { id: 'real', label: '真实K线' },
      { id: 'daily-real', label: '每日真盘' },
      { id: 'history', label: '历史剧本' },
      { id: 'classic', label: '经典随机' },
    ];
    const current = this.hud?.playMode ?? 'real';
    const dailyDone = Boolean(this.hud?.dailyCompletedToday);

    // Outer segmented container
    roundRect(ctx, r.x, r.y, r.w, r.h, r.h / 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const pad = 2;
    const pillW = (r.w - pad * 2) / modes.length;
    const pillH = r.h - pad * 2;

    modes.forEach((m, idx) => {
      const px = r.x + pad + idx * pillW;
      const py = r.y + pad;
      const active = current === m.id;

      if (active) {
        roundRect(ctx, px, py, pillW, pillH, pillH / 2);
        const grad = ctx.createLinearGradient(px, py, px + pillW, py + pillH);
        if (m.id === 'daily-real') {
          grad.addColorStop(0, 'rgba(242, 201, 76, 0.28)');
          grad.addColorStop(1, 'rgba(245, 166, 35, 0.18)');
        } else {
          grad.addColorStop(0, 'rgba(239, 86, 86, 0.3)');
          grad.addColorStop(1, 'rgba(239, 86, 86, 0.16)');
        }
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.strokeStyle =
          m.id === 'daily-real' ? 'rgba(242, 201, 76, 0.55)' : 'rgba(255, 110, 102, 0.55)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      ctx.fillStyle = active ? '#ffffff' : '#8b95a3';
      ctx.font = `${active ? '700' : '500'} ${pillW < 62 ? 10 : 11}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(m.label, px + pillW / 2, py + pillH / 2 + 0.5);

      if (m.id === 'daily-real' && dailyDone) {
        ctx.beginPath();
        ctx.arc(px + pillW - 6, py + 7, 3, 0, Math.PI * 2);
        ctx.fillStyle = '#50c896';
        ctx.fill();
      }

      this.addHitBox(`mode-${m.id}`, { x: px, y: py, w: pillW, h: pillH }, () => {
        this.actions.onSelectMode(m.id);
      });
    });
  }

  private drawHudRow(ctx: CanvasRenderingContext2D): void {
    const y = this.layout.hudRowY;
    const w = this.layout.width;
    const hud = this.hud;
    const equity = hud?.equity ?? 100_000;
    const initial = hud?.initialEquity ?? 100_000;
    const pnl = equity - initial;

    // Total Asset Value (left)
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `900 28px ${FONT}`;
    ctx.fillStyle =
      Math.abs(pnl) < 10 ? '#eef2f6' : pnl > 0 ? '#ff645c' : '#50c896';
    ctx.fillText(formatYuan(equity), 14, y);

    // Sub-row: Day badge + Clue label + remaining seconds
    const subY = y + 34;
    const dayTxt = hud ? `Day ${hud.currentDay}/${hud.totalDays}` : 'Day 1/120';
    ctx.font = `700 10.5px ${FONT}`;
    const dayW = ctx.measureText(dayTxt).width + 12;
    roundRect(ctx, 14, subY, dayW, 18, 5);
    ctx.fillStyle = 'rgba(242, 201, 76, 0.14)';
    ctx.fill();
    ctx.fillStyle = '#f2c94c';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(dayTxt, 14 + dayW / 2, subY + 9.5);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#8b95a3';
    ctx.font = `500 11px ${FONT}`;
    const remTxt =
      hud && hud.mode === 'playing'
        ? `${Math.ceil(hud.remainingSec)}s`
        : hud?.clueLabel ?? '真实盲测 · 120日实盘';
    ctx.fillText(remTxt, 14 + dayW + 8, subY + 9.5, w - 190);

    // Right 4 compact icon buttons: Diagnosis/History, Restart, Sound, Group PK
    const btnSize = 32;
    const gap = 6;
    const muted = this.game?.sound.isMuted() ?? false;
    const icons: Array<{ id: string; label: string; highlight?: boolean; onTap: () => void }> = [
      {
        id: 'btn-history',
        label: '诊',
        highlight: true,
        onTap: () => this.openHistoryModal('diagnosis'),
      },
      {
        id: 'btn-restart',
        label: '↻',
        onTap: () => this.actions.onRestart(),
      },
      {
        id: 'btn-sound',
        label: muted ? '静' : '音',
        onTap: () => this.actions.onToggleSound(),
      },
      {
        id: 'btn-pk',
        label: 'PK',
        highlight: Boolean(this.activeChallenge),
        onTap: () => this.actions.onSharePk(),
      },
    ];

    const startX = w - 12 - (icons.length * btnSize + (icons.length - 1) * gap);
    icons.forEach((btn, idx) => {
      const bx = startX + idx * (btnSize + gap);
      const by = y + 4;
      roundRect(ctx, bx, by, btnSize, btnSize, 9);
      ctx.fillStyle = btn.highlight
        ? 'rgba(242, 201, 76, 0.14)'
        : 'rgba(255, 255, 255, 0.06)';
      ctx.fill();
      ctx.strokeStyle = btn.highlight
        ? 'rgba(242, 201, 76, 0.36)'
        : 'rgba(255, 255, 255, 0.11)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = btn.highlight ? '#f5d266' : '#dce3ec';
      ctx.font = `700 ${btn.label === '↻' ? 16 : 12}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(btn.label, bx + btnSize / 2, by + btnSize / 2 + 0.5);

      this.addHitBox(btn.id, { x: bx, y: by, w: btnSize, h: btnSize }, btn.onTap);
    });
  }

  private drawProgressBar(ctx: CanvasRenderingContext2D): void {
    const y = this.layout.progressBarY;
    const w = this.layout.width;
    const progress = this.hud?.progress ?? 0;

    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fillRect(0, y, w, 2.5);

    if (progress > 0) {
      const grad = ctx.createLinearGradient(0, y, w, y);
      grad.addColorStop(0, '#f2c94c');
      grad.addColorStop(1, '#ef5656');
      ctx.fillStyle = grad;
      ctx.fillRect(0, y, w * Math.min(1, progress), 2.5);
    }
  }

  private drawPkBanner(ctx: CanvasRenderingContext2D, pk: PkChallengeSpec): void {
    const r = this.layout.pkBannerRect;
    roundRect(ctx, r.x, r.y, r.w, r.h, 8);
    const grad = ctx.createLinearGradient(r.x, r.y, r.x + r.w, r.y);
    grad.addColorStop(0, 'rgba(242, 201, 76, 0.24)');
    grad.addColorStop(1, 'rgba(239, 86, 86, 0.18)');
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(242, 201, 76, 0.58)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = '#fbe088';
    ctx.font = `800 11.5px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const text = `⚔️ 同盘 PK · 目标收益 ${formatSignedPct(pk.challengerRet)} · 对手「${pk.challengerTitle}」`;
    ctx.fillText(text, r.x + 10, r.y + r.h / 2 + 0.5, r.w - 36);

    // Small exit X
    const xRect = { x: r.x + r.w - 26, y: r.y + 2, w: 24, h: 24 };
    ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.font = `700 13px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('×', xRect.x + 12, xRect.y + 12);
    this.addHitBox('btn-exit-pk', xRect, () => this.actions.onExitPkChallenge());
  }

  private drawInRoundOverlays(ctx: CanvasRenderingContext2D, nowMs: number): void {
    const w = this.layout.width;
    const chartTop = this.layout.chartRect.y + (this.activeChallenge ? 34 : 0);

    // 1. Breaking News Banner (history / classic modes)
    const news = this.hud?.activeNews;
    if (news) {
      const bx = 14;
      const by = chartTop + 8;
      const bw = w - 28;
      const bh = 54;
      roundRect(ctx, bx, by, bw, bh, 12);
      ctx.fillStyle = 'rgba(13, 17, 24, 0.92)';
      ctx.fill();
      ctx.strokeStyle =
        news.phase === 'impact' ? 'rgba(239, 86, 86, 0.7)' : 'rgba(242, 201, 76, 0.52)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.font = `800 11px ${FONT}`;
      ctx.fillStyle = news.phase === 'impact' ? '#ff7c75' : '#f2c94c';
      ctx.fillText(news.spec.tagLabel, bx + 12, by + 8);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#9aa4b2';
      ctx.fillText(
        news.phase === 'countdown' ? `${news.countdownRemaining.toFixed(1)}s 冲击` : '行情爆发中',
        bx + bw - 12,
        by + 8,
      );

      ctx.textAlign = 'left';
      ctx.fillStyle = '#eef2f6';
      ctx.font = `700 12.5px ${FONT}`;
      ctx.fillText(news.spec.headline, bx + 12, by + 26, bw - 24);

      if (news.phase === 'countdown' && news.totalCountdown > 0) {
        const pct = Math.max(0, news.countdownRemaining / news.totalCountdown);
        ctx.fillStyle = 'rgba(242, 201, 76, 0.85)';
        ctx.fillRect(bx + 10, by + bh - 3, (bw - 20) * pct, 2.5);
      }
    }

    // 2. Pre-Close Warning Pill
    if (this.hud?.preCloseWarningSec !== null && this.hud?.preCloseWarningSec !== undefined) {
      const label = `⏳ 即将收盘 · ${this.hud.preCloseWarningSec.toFixed(1)}s 后隔夜跳空`;
      ctx.font = `700 11.5px ${FONT}`;
      const pw = ctx.measureText(label).width + 22;
      const py = chartTop + (news ? 68 : 10);
      roundRect(ctx, (w - pw) / 2, py, pw, 24, 12);
      ctx.fillStyle = 'rgba(245, 166, 35, 0.22)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(245, 166, 35, 0.6)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#ffd57a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, w / 2, py + 12.5);
    }

    // 3. Overnight Pause Veil
    if ((this.hud?.overnightPauseRemaining ?? 0) > 0) {
      const r = this.layout.chartRect;
      ctx.fillStyle = 'rgba(6, 9, 15, 0.72)';
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f2c94c';
      ctx.font = `800 20px ${FONT}`;
      ctx.fillText('🌙 隔夜休市中', w / 2, r.y + r.h * 0.46);
      ctx.fillStyle = '#9aa4b2';
      ctx.font = `600 12.5px ${FONT}`;
      ctx.fillText('次日集合竞价即将开盘...', w / 2, r.y + r.h * 0.46 + 26);
    }

    // 4. Floating Top Banners
    const nextBanners: FloatingBanner[] = [];
    let bannerY = chartTop + (news ? 70 : 12);
    for (const b of this.banners) {
      const age = nowMs - b.createdAt;
      if (age >= b.duration) continue;
      nextBanners.push(b);
      const t = age / b.duration;
      const alpha = t < 0.12 ? t / 0.12 : t > 0.75 ? (1 - t) / 0.25 : 1;

      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.font = `800 12.5px ${FONT}`;
      const tw = ctx.measureText(b.text).width + 26;
      const px = (w - tw) / 2;
      roundRect(ctx, px, bannerY, tw, 28, 14);
      ctx.fillStyle =
        b.variant === 'gold'
          ? 'rgba(242, 201, 76, 0.22)'
          : b.variant === 'red'
            ? 'rgba(239, 86, 86, 0.25)'
            : 'rgba(80, 200, 150, 0.22)';
      ctx.fill();
      ctx.strokeStyle =
        b.variant === 'gold'
          ? 'rgba(242, 201, 76, 0.65)'
          : b.variant === 'red'
            ? 'rgba(255, 100, 92, 0.7)'
            : 'rgba(80, 200, 150, 0.65)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle =
        b.variant === 'gold' ? '#ffe07d' : b.variant === 'red' ? '#ff918b' : '#7ef0c0';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(b.text, w / 2, bannerY + 14.5);
      ctx.restore();
      bannerY += 34;
    }
    this.banners = nextBanners;

    // 5. Center Dramatic Callouts
    const nextCallouts: FloatingCallout[] = [];
    let calloutY = chartTop + this.layout.chartRect.h * 0.26;
    for (const c of this.callouts) {
      const age = nowMs - c.createdAt;
      if (age >= c.duration) continue;
      nextCallouts.push(c);
      const t = age / c.duration;
      const alpha = t < 0.12 ? t / 0.12 : t > 0.72 ? (1 - t) / 0.28 : 1;
      const lift = t * 14;

      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(5, 7, 10, 0.92)';
      ctx.shadowBlur = 10;

      if (c.eyebrow) {
        ctx.font = `700 12px ${FONT}`;
        ctx.fillStyle = '#dce3ec';
        ctx.fillText(c.eyebrow, w / 2, calloutY - 18 - lift);
      }

      const fontSize = c.size === 'xl' ? 28 : c.size === 'lg' ? 23 : 18;
      ctx.font = `900 ${fontSize}px ${FONT}`;
      ctx.fillStyle =
        c.variant === 'gold'
          ? '#f5d266'
          : c.variant === 'red'
            ? '#ff645c'
            : c.variant === 'green'
              ? '#5cdba5'
              : '#ffffff';
      ctx.fillText(c.value, w / 2, calloutY + 4 - lift);
      ctx.restore();
      calloutY += 48;
    }
    this.callouts = nextCallouts;
  }

  private drawBottomStage(ctx: CanvasRenderingContext2D, nowMs: number): void {
    const { width: w, holdBtnCenter: hb, buffRowY } = this.layout;
    const hud = this.hud;
    const mode = hud?.mode ?? 'demo';
    const holding = Boolean(hud?.holding);
    const leverage = hud?.leverage ?? 1;
    const lockRem = hud?.lockRemaining ?? 0;
    const lockTotal = hud?.lockTotal ?? 0.9;
    const sellQueued = Boolean(hud?.sellQueued);
    const pendingSell = hud?.pendingSell ?? null;

    // 1. Pre-round Optional Buff Pills (only in demo mode, restrained row above Hold Button)
    if (mode === 'demo' && this.game) {
      const armed = this.game.getArmedBuffs();
      const pillH = 28;
      const gap = 8;
      const pillW = Math.min(168, (w - 36 - gap) / 2);
      const startX = (w - (pillW * 2 + gap)) / 2;

      const buffs: Array<{
        id: 'feeFree' | 'liqShield';
        active: boolean;
        label: string;
        activeLabel: string;
      }> = [
        {
          id: 'feeFree',
          active: armed.feeFree,
          label: '🎬 免佣券（0手续费）',
          activeLabel: '✓ 免佣券已装备',
        },
        {
          id: 'liqShield',
          active: armed.liqShield,
          label: '🛡️ 强平护盾（保15%）',
          activeLabel: '✓ 强平护盾已装备',
        },
      ];

      buffs.forEach((b, i) => {
        const px = startX + i * (pillW + gap);
        roundRect(ctx, px, buffRowY, pillW, pillH, 14);
        ctx.fillStyle = b.active
          ? 'rgba(242, 201, 76, 0.22)'
          : 'rgba(255, 255, 255, 0.055)';
        ctx.fill();
        ctx.strokeStyle = b.active
          ? 'rgba(242, 201, 76, 0.65)'
          : 'rgba(255, 255, 255, 0.13)';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = b.active ? '#fbe088' : '#b4bfce';
        ctx.font = `700 10.5px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(b.active ? b.activeLabel : b.label, px + pillW / 2, buffRowY + pillH / 2 + 0.5);

        this.addHitBox(`buff-${b.id}`, { x: px, y: buffRowY, w: pillW, h: pillH }, () => {
          this.actions.onArmBuff(b.id);
        });
      });
    } else if (mode === 'playing' && (hud?.feeFreeActive || (hud?.liqShieldRemaining ?? 0) > 0 || hud?.usedRewindInRound)) {
      const tags: string[] = [];
      if (hud?.feeFreeActive) tags.push('✨ 0手续费');
      if ((hud?.liqShieldRemaining ?? 0) > 0) tags.push('🛡️ 护盾就绪');
      if (hud?.usedRewindInRound) tags.push('⏳ 复活局');
      const txt = tags.join('  ·  ');
      ctx.font = `700 10.5px ${FONT}`;
      const tw = ctx.measureText(txt).width + 20;
      roundRect(ctx, (w - tw) / 2, buffRowY + 3, tw, 22, 11);
      ctx.fillStyle = 'rgba(242, 201, 76, 0.12)';
      ctx.fill();
      ctx.fillStyle = '#f2c94c';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, w / 2, buffRowY + 14.5);
    }

    // 2. Vertical Swipe Leverage Rail (right side of Hold Button while holding!)
    if (holding && !sellQueued && !pendingSell) {
      this.drawLeverageRail(ctx, hb.x + hb.r + 24, hb.y, leverage, this.holdCurrentDy);
    }

    // 3. Giant Circular Hold Button + Lock Ring + Limit-Down Pulse
    const isLimitDown = pendingSell?.mode === 'limit_down';
    const isMatching = Boolean(pendingSell && !isLimitDown);
    const pulse = 0.5 + 0.5 * Math.sin(nowMs / (isLimitDown ? 130 : 420));

    // Outer glow
    ctx.save();
    const glowR = hb.r + (isLimitDown ? 18 + pulse * 8 : holding ? 14 : 10);
    const btnGlow = ctx.createRadialGradient(hb.x, hb.y, hb.r * 0.65, hb.x, hb.y, glowR);
    if (isLimitDown) {
      btnGlow.addColorStop(0, `rgba(255, 40, 75, ${(0.45 + pulse * 0.25).toFixed(2)})`);
      btnGlow.addColorStop(1, 'rgba(255, 40, 75, 0)');
    } else if (holding) {
      btnGlow.addColorStop(
        0,
        leverage === 5
          ? 'rgba(255, 77, 148, 0.45)'
          : leverage === 3
            ? 'rgba(245, 166, 35, 0.4)'
            : hud?.holdingProfit
              ? 'rgba(239, 86, 86, 0.38)'
              : 'rgba(80, 200, 150, 0.34)',
      );
      btnGlow.addColorStop(1, 'rgba(0,0,0,0)');
    } else {
      btnGlow.addColorStop(0, `rgba(242, 201, 76, ${(0.18 + pulse * 0.1).toFixed(2)})`);
      btnGlow.addColorStop(1, 'rgba(242, 201, 76, 0)');
    }
    ctx.fillStyle = btnGlow;
    ctx.beginPath();
    ctx.arc(hb.x, hb.y, glowR, 0, Math.PI * 2);
    ctx.fill();

    // Button main circle
    const scale = holding && this.touchMode === 'hold' ? 0.94 : 1;
    const r = hb.r * scale;
    const fillGrad = ctx.createLinearGradient(hb.x, hb.y - r, hb.x, hb.y + r);
    if (isLimitDown) {
      fillGrad.addColorStop(0, '#5a0e1f');
      fillGrad.addColorStop(1, '#2b060e');
    } else if (sellQueued) {
      fillGrad.addColorStop(0, '#443210');
      fillGrad.addColorStop(1, '#241a08');
    } else if (holding) {
      if (leverage === 5) {
        fillGrad.addColorStop(0, '#a61c5a');
        fillGrad.addColorStop(1, '#580d30');
      } else if (leverage === 3) {
        fillGrad.addColorStop(0, '#965e10');
        fillGrad.addColorStop(1, '#4f2f06');
      } else if (hud?.holdingProfit) {
        fillGrad.addColorStop(0, '#8a2224');
        fillGrad.addColorStop(1, '#441114');
      } else {
        fillGrad.addColorStop(0, '#165b42');
        fillGrad.addColorStop(1, '#0b3022');
      }
    } else {
      fillGrad.addColorStop(0, '#222834');
      fillGrad.addColorStop(1, '#12161e');
    }

    ctx.beginPath();
    ctx.arc(hb.x, hb.y, r, 0, Math.PI * 2);
    ctx.fillStyle = fillGrad;
    ctx.fill();

    ctx.lineWidth = isLimitDown ? 2.8 : 2;
    ctx.strokeStyle = isLimitDown
      ? '#ff3b5c'
      : sellQueued
        ? '#f2c94c'
        : holding
          ? leverage === 5
            ? '#ff4d94'
            : leverage === 3
              ? '#f5a623'
              : hud?.holdingProfit
                ? '#ff645c'
                : '#50c896'
          : 'rgba(242, 201, 76, 0.58)';
    ctx.stroke();

    // 0.9s Golden Circular Lock Ring
    if (holding && lockRem > 0) {
      const frac = Math.max(0, Math.min(1, lockRem / lockTotal));
      const ringR = r + 5;
      ctx.beginPath();
      ctx.arc(hb.x, hb.y, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
      ctx.strokeStyle = sellQueued ? '#ffaa2b' : '#f2c94c';
      ctx.lineWidth = 3.6;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // Button labels
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let mainLbl = '按住满仓';
    let subLbl = mode === 'demo' ? '按住即开局' : '松手立刻卖';
    if (isLimitDown) {
      mainLbl = '跌停排队';
      subLbl = `${pendingSell!.remaining.toFixed(1)}s`;
    } else if (isMatching) {
      mainLbl = '撮合卖出';
      subLbl = `${pendingSell!.remaining.toFixed(1)}s`;
    } else if (sellQueued) {
      mainLbl = '预约卖单';
      subLbl = `锁仓 ${lockRem.toFixed(1)}s`;
    } else if (holding) {
      mainLbl = leverage > 1 ? `${leverage}x 满仓中` : '松手逃顶';
      subLbl = lockRem > 0 ? `锁仓 ${lockRem.toFixed(1)}s` : '上滑加杠杆';
    }

    ctx.fillStyle = '#ffffff';
    ctx.font = `800 15px ${FONT}`;
    ctx.fillText(mainLbl, hb.x, hb.y - 7);

    ctx.fillStyle = isLimitDown
      ? '#ff9aa8'
      : sellQueued || lockRem > 0
        ? '#f5d266'
        : '#b4bfce';
    ctx.font = `600 10.5px ${FONT}`;
    ctx.fillText(subLbl, hb.x, hb.y + 13);
    ctx.restore();

    // Register hitbox for automated test inspection (press is handled directly in onTouchStart)
    this.addHitBox(
      'btn-hold',
      { x: hb.x - hb.r, y: hb.y - hb.r, w: hb.r * 2, h: hb.r * 2 },
      () => {},
    );

    // Subtle bottom tip
    ctx.fillStyle = '#6c7685';
    ctx.font = `500 10.5px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(
      '按住满仓 · 松手卖出 · 按住上滑切换 1x / 3x / 5x 杠杆',
      w / 2,
      hb.y + hb.r + 12,
    );
  }

  private drawLeverageRail(
    ctx: CanvasRenderingContext2D,
    rx: number,
    centerY: number,
    leverage: 1 | 3 | 5,
    dy: number,
  ): void {
    const railH = 104;
    const topY = centerY - railH / 2 - 14;
    const bottomY = topY + railH;

    ctx.save();
    // Track background
    roundRect(ctx, rx - 3, topY, 6, railH, 3);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.fill();

    // Active progress fill from bottom
    const progress = Math.max(0, Math.min(1, dy / SWIPE_5X_PX));
    const fillH = Math.max(8, railH * progress);
    const fillGrad = ctx.createLinearGradient(0, bottomY, 0, topY);
    fillGrad.addColorStop(0, '#50c896');
    fillGrad.addColorStop(0.5, '#f5a623');
    fillGrad.addColorStop(1, '#ff4d94');
    roundRect(ctx, rx - 3, bottomY - fillH, 6, fillH, 3);
    ctx.fillStyle = fillGrad;
    ctx.fill();

    const tiers: Array<{ t: 1 | 3 | 5; y: number; label: string; color: string }> = [
      { t: 5, y: topY, label: '5x ⚡', color: '#ff4d94' },
      { t: 3, y: topY + railH * 0.5, label: '3x 🔥', color: '#f5a623' },
      { t: 1, y: bottomY, label: '1x', color: '#eef2f6' },
    ];

    for (const item of tiers) {
      const active = leverage === item.t;
      ctx.beginPath();
      ctx.arc(rx, item.y, active ? 6 : 4, 0, Math.PI * 2);
      ctx.fillStyle = active ? item.color : '#47505e';
      ctx.fill();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `${active ? '800 12.5px' : '600 10.5px'} ${FONT}`;
      ctx.fillStyle = active ? item.color : '#7b8594';
      ctx.fillText(item.label, rx + 11, item.y + 0.5);
    }
    ctx.restore();
  }

  // ---- Modals ----

  private drawModal(ctx: CanvasRenderingContext2D, nowMs: number): void {
    const { width: w, height: h } = this.layout;
    ctx.fillStyle = 'rgba(4, 6, 10, 0.78)';
    ctx.fillRect(0, 0, w, h);

    if (!this.modal) return;
    if (this.modal.kind === 'rewind') {
      this.drawRewindModal(ctx, this.modal.remainingSec);
    } else if (this.modal.kind === 'daily-retry') {
      this.drawDailyRetryModal(ctx);
    } else if (this.modal.kind === 'result') {
      this.drawResultModal(ctx, this.modal.summary, this.modal.scrollY);
    } else if (this.modal.kind === 'history') {
      this.drawHistoryModal(
        ctx,
        this.modal.tab,
        this.modal.compendiumSub,
        this.modal.scrollY,
        nowMs,
      );
    }
  }

  private drawRewindModal(ctx: CanvasRenderingContext2D, remainingSec: number): void {
    const { width: w, height: h } = this.layout;
    const cardW = Math.min(344, w - 32);
    const cardH = 278;
    const cx = (w - cardW) / 2;
    const cy = (h - cardH) / 2;

    roundRect(ctx, cx, cy, cardW, cardH, 20);
    ctx.fillStyle = '#11161f';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 75, 102, 0.65)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#ff5e78';
    ctx.font = `800 13px ${FONT}`;
    ctx.fillText('💥 强平爆仓 · 归零出局', w / 2, cy + 20);

    ctx.fillStyle = '#ffffff';
    ctx.font = `900 22px ${FONT}`;
    ctx.fillText('⏳ 时光倒流 5 秒复活？', w / 2, cy + 44);

    ctx.fillStyle = '#9aa4b2';
    ctx.font = `500 12px ${FONT}`;
    ctx.fillText('回溯到 5 秒前 K 线位置与净值重新操盘（每局限1次）', w / 2, cy + 78, cardW - 32);

    // 4-second shrinking progress bar
    const barX = cx + 22;
    const barW = cardW - 44;
    const barY = cy + 110;
    roundRect(ctx, barX, barY, barW, 8, 4);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.fill();

    const frac = Math.max(0, Math.min(1, remainingSec / REWIND_DECISION_SEC));
    roundRect(ctx, barX, barY, Math.max(8, barW * frac), 8, 4);
    ctx.fillStyle = '#f2c94c';
    ctx.fill();

    ctx.fillStyle = '#f5d266';
    ctx.font = `700 11.5px ${FONT}`;
    ctx.fillText(`${remainingSec.toFixed(1)}s 后自动认亏结算`, w / 2, barY + 14);

    // Primary Gold CTA: Watch Ad & Rewind 5s
    const btn1 = { x: cx + 20, y: cy + 154, w: cardW - 40, h: 48 };
    roundRect(ctx, btn1.x, btn1.y, btn1.w, btn1.h, 13);
    const g1 = ctx.createLinearGradient(btn1.x, btn1.y, btn1.x + btn1.w, btn1.y);
    g1.addColorStop(0, '#f2c94c');
    g1.addColorStop(1, '#f59e0b');
    ctx.fillStyle = g1;
    ctx.fill();
    ctx.fillStyle = '#111318';
    ctx.font = `800 14.5px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.fillText('🎬 看激励视频 · 时光倒流 5 秒', w / 2, btn1.y + btn1.h / 2 + 0.5);
    this.addHitBox('btn-rewind-watch', btn1, () => this.actions.onAcceptRewind());

    // Secondary Button: Accept Loss
    const btn2 = { x: cx + 20, y: cy + 214, w: cardW - 40, h: 40 };
    roundRect(ctx, btn2.x, btn2.y, btn2.w, btn2.h, 11);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fill();
    ctx.fillStyle = '#9aa4b2';
    ctx.font = `600 13px ${FONT}`;
    ctx.fillText('认亏直接结算', w / 2, btn2.y + btn2.h / 2 + 0.5);
    this.addHitBox('btn-rewind-decline', btn2, () => this.actions.onDeclineRewind());
  }

  private drawDailyRetryModal(ctx: CanvasRenderingContext2D): void {
    const { width: w, height: h } = this.layout;
    const cardW = Math.min(340, w - 32);
    const cardH = 266;
    const cx = (w - cardW) / 2;
    const cy = (h - cardH) / 2;

    const today = getTodayDateKey();
    const rec = HoldAllInGame.loadHistory().dailyRealRecords[today];

    roundRect(ctx, cx, cy, cardW, cardH, 20);
    ctx.fillStyle = '#11161f';
    ctx.fill();
    ctx.strokeStyle = 'rgba(242, 201, 76, 0.48)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#f2c94c';
    ctx.font = `800 12.5px ${FONT}`;
    ctx.fillText(`每日真盘 #${today}`, w / 2, cy + 20);

    ctx.fillStyle = '#ffffff';
    ctx.font = `900 20px ${FONT}`;
    ctx.fillText('🔄 今日免费次数已用完', w / 2, cy + 44);

    const bestLine = rec
      ? `今日最高 ${formatSignedPct(rec.bestReturnPct)}（${formatYuan(rec.bestEquity)}）· 想再冲新高？`
      : '想再挑战一次今日同盘真 K？';
    ctx.fillStyle = '#9aa4b2';
    ctx.font = `500 12px ${FONT}`;
    ctx.fillText(bestLine, w / 2, cy + 76, cardW - 32);

    const btnAd = { x: cx + 20, y: cy + 112, w: cardW - 40, h: 44 };
    roundRect(ctx, btnAd.x, btnAd.y, btnAd.w, btnAd.h, 12);
    ctx.fillStyle = '#f2c94c';
    ctx.fill();
    ctx.fillStyle = '#111318';
    ctx.font = `800 14px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.fillText('🎬 看激励视频 · 再战一次', w / 2, btnAd.y + 22);
    this.addHitBox('btn-daily-retry-ad', btnAd, () => this.actions.onDailyRetryWatchAd());

    const btnShare = { x: cx + 20, y: cy + 166, w: cardW - 40, h: 42 };
    roundRect(ctx, btnShare.x, btnShare.y, btnShare.w, btnShare.h, 12);
    ctx.fillStyle = 'rgba(80, 200, 150, 0.2)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(80, 200, 150, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#7bf0be';
    ctx.font = `700 13.5px ${FONT}`;
    ctx.fillText('👥 转发群聊 · 免费再战', w / 2, btnShare.y + 21);
    this.addHitBox('btn-daily-retry-share', btnShare, () => this.actions.onDailyRetryShare());

    const btnCancel = { x: cx + 20, y: cy + 218, w: cardW - 40, h: 34 };
    ctx.fillStyle = '#8b95a3';
    ctx.font = `600 12.5px ${FONT}`;
    ctx.fillText('暂不再战', w / 2, btnCancel.y + 17);
    this.addHitBox('btn-daily-retry-cancel', btnCancel, () => this.closeModal());
  }

  private drawResultModal(
    ctx: CanvasRenderingContext2D,
    summary: RoundSummary,
    scrollY: number,
  ): void {
    const { width: w, height: h, statusBarHeight, safeBottom } = this.layout;
    const cardW = Math.min(362, w - 24);
    const maxCardH = h - statusBarHeight - safeBottom - 32;
    const cardH = Math.min(670, maxCardH);
    const cx = (w - cardW) / 2;
    const cy = statusBarHeight + (h - statusBarHeight - safeBottom - cardH) / 2;

    roundRect(ctx, cx, cy, cardW, cardH, 22);
    ctx.fillStyle = '#0e131b';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Clip content inside card for clean scroll support on compact screens
    ctx.save();
    roundRect(ctx, cx + 1, cy + 1, cardW - 2, cardH - 2, 21);
    ctx.clip();

    const pad = 16;
    let y = cy + 16 - scrollY;
    const innerW = cardW - pad * 2;
    const isReal = Boolean(summary.realSymbol && summary.realName);

    // 1. Reveal Box
    if (isReal || summary.scenarioTitle) {
      const revH = isReal ? 84 : 78;
      roundRect(ctx, cx + pad, y, innerW, revH, 14);
      const revGrad = ctx.createLinearGradient(cx + pad, y, cx + pad + innerW, y + revH);
      revGrad.addColorStop(0, 'rgba(242, 201, 76, 0.16)');
      revGrad.addColorStop(1, 'rgba(239, 86, 86, 0.08)');
      ctx.fillStyle = revGrad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(242, 201, 76, 0.38)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#f2c94c';
      ctx.font = `700 10.5px ${FONT}`;
      ctx.fillText(
        isReal
          ? summary.playMode === 'daily-real'
            ? `✦ 每日真盘揭晓 · #${summary.dailyDate ?? ''}`
            : '✦ 真实历史实盘揭晓'
          : '✦ 历史名场面揭晓',
        cx + pad + 12,
        y + 10,
      );

      if (isReal && summary.realUnlockedCount !== undefined) {
        ctx.textAlign = 'right';
        ctx.fillStyle = '#cdd6e2';
        ctx.fillText(
          `图鉴 ${summary.realUnlockedCount}/${summary.totalRealSlices ?? 42}`,
          cx + pad + innerW - 12,
          y + 10,
        );
      }

      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffffff';
      ctx.font = `900 18px ${FONT}`;
      ctx.fillText(
        isReal ? `${summary.realName} (${summary.realSymbol})` : summary.scenarioTitle ?? '',
        cx + pad + 12,
        y + 28,
        innerW - 24,
      );

      ctx.fillStyle = '#b9c4d2';
      ctx.font = `500 11px ${FONT}`;
      ctx.fillText(
        isReal
          ? `${summary.realStartDate} ~ ${summary.realEndDate} · ${summary.realMarket} · ${summary.realRegimeLabel}`
          : `“${summary.scenarioComment ?? ''}”`,
        cx + pad + 12,
        y + 56,
        innerW - 24,
      );
      y += revH + 12;
    }

    // 2. Persona Title & Status Pill
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const badgeTxt = summary.isRevived
      ? `⏳ 复活局 · 跑赢 ${summary.beatPct}% 散户`
      : summary.liquidated
        ? '💥 强平爆仓 · 归零出局'
        : `跑赢了 ${summary.beatPct}% 的散户`;
    ctx.font = `700 11px ${FONT}`;
    const bpW = ctx.measureText(badgeTxt).width + 20;
    roundRect(ctx, w / 2 - bpW / 2, y, bpW, 22, 11);
    ctx.fillStyle = summary.liquidated
      ? 'rgba(255, 59, 92, 0.22)'
      : summary.isRevived
        ? 'rgba(242, 201, 76, 0.18)'
        : 'rgba(255, 255, 255, 0.08)';
    ctx.fill();
    ctx.fillStyle = summary.liquidated ? '#ff7c94' : summary.isRevived ? '#f5d266' : '#dce3ec';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeTxt, w / 2, y + 11.5);
    y += 28;

    ctx.textBaseline = 'top';
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 26px ${FONT}`;
    ctx.fillText(summary.personaTitle, w / 2, y);
    y += 32;

    ctx.fillStyle = '#9aa4b2';
    ctx.font = `500 11.5px ${FONT}`;
    const qLines = wrapLines(ctx, summary.personaQuote, innerW - 12, 2);
    qLines.forEach((line, idx) => {
      ctx.fillText(line, w / 2, y + idx * 16);
    });
    y += qLines.length * 16 + 10;

    // 3. PK Comparison Box: 3-Way Group PK OR 2-Way Buy & Hold PK
    const bhRet = summary.buyHoldReturnPct;
    const isProfit = summary.totalPnl >= 0;
    const myColor = summary.liquidated ? '#ff3b5c' : isProfit ? '#ff645c' : '#50c896';

    if (this.activeChallenge) {
      const pk = this.activeChallenge;
      const outcome = evaluatePkOutcome(summary, pk);
      const boxH = 136;
      roundRect(ctx, cx + pad, y, innerW, boxH, 14);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
      ctx.fill();
      ctx.strokeStyle =
        outcome.status === 'win'
          ? 'rgba(242, 201, 76, 0.65)'
          : outcome.status === 'lose'
            ? 'rgba(80, 200, 150, 0.45)'
            : 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Top verdict pill
      ctx.font = `800 12px ${FONT}`;
      ctx.fillStyle = outcome.status === 'win' ? '#f5d266' : outcome.status === 'lose' ? '#7ce8bc' : '#eef2f6';
      ctx.textAlign = 'center';
      ctx.fillText(outcome.badgeText, w / 2, y + 10);

      // 3 Columns: 你 vs 发起人 vs 躺平死拿
      const colW = innerW / 3;
      const cols = [
        {
          label: '你（本局）',
          val: formatSignedPct(summary.totalReturnPct),
          sub: `${formatYuan(summary.finalEquity)}`,
          color: myColor,
        },
        {
          label: `发起人`,
          val: formatSignedPct(pk.challengerRet),
          sub: `${pk.challengerTrades}笔 · ${pk.challengerTitle.slice(0, 5)}`,
          color: pk.challengerRet >= 0 ? '#f5d266' : '#8fd3ff',
        },
        {
          label: '躺平死拿',
          val: formatSignedPct(bhRet),
          sub: '0笔 Buy&Hold',
          color: bhRet >= 0 ? '#ff645c' : '#50c896',
        },
      ];

      cols.forEach((col, i) => {
        const colCx = cx + pad + colW * (i + 0.5);
        ctx.fillStyle = '#8b95a3';
        ctx.font = `600 10.5px ${FONT}`;
        ctx.fillText(col.label, colCx, y + 36);

        ctx.fillStyle = col.color;
        ctx.font = `900 19px ${FONT}`;
        ctx.fillText(col.val, colCx, y + 54);

        ctx.fillStyle = '#9aa4b2';
        ctx.font = `500 10px ${FONT}`;
        ctx.fillText(col.sub, colCx, y + 80, colW - 8);
      });

      ctx.fillStyle = '#dce3ec';
      ctx.font = `600 11px ${FONT}`;
      ctx.fillText(outcome.headline, w / 2, y + 108, innerW - 18);
      y += boxH + 10;
    } else {
      const verdict = getBuyHoldVerdict(summary);
      const boxH = 128;
      roundRect(ctx, cx + pad, y, innerW, boxH, 14);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
      ctx.fill();
      ctx.strokeStyle =
        verdict.variant === 'lose'
          ? 'rgba(80, 200, 150, 0.35)'
          : 'rgba(239, 86, 86, 0.36)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = '#8b95a3';
      ctx.font = `700 10.5px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText('你的收益  VS  开局躺平死拿（Buy & Hold）', w / 2, y + 10);

      const leftX = cx + pad + innerW * 0.25;
      const rightX = cx + pad + innerW * 0.75;

      ctx.fillStyle = myColor;
      ctx.font = `900 24px ${FONT}`;
      ctx.fillText(formatSignedPct(summary.totalReturnPct), leftX, y + 32);
      ctx.fillStyle = '#9aa4b2';
      ctx.font = `500 10.5px ${FONT}`;
      ctx.fillText(`${formatYuan(summary.finalEquity)} · ${summary.tradeCount}笔`, leftX, y + 62);

      ctx.fillStyle = bhRet >= 0 ? '#ff645c' : '#50c896';
      ctx.font = `900 24px ${FONT}`;
      ctx.fillText(formatSignedPct(bhRet), rightX, y + 32);
      ctx.fillStyle = '#9aa4b2';
      ctx.font = `500 10.5px ${FONT}`;
      ctx.fillText(`0笔 · ${formatYuan(summary.buyHoldFinalEquity)}`, rightX, y + 62);

      ctx.fillStyle =
        verdict.variant === 'bear-win'
          ? '#f5d266'
          : verdict.variant === 'win'
            ? '#ff8780'
            : '#7ce8bc';
      ctx.font = `800 11.5px ${FONT}`;
      ctx.fillText(verdict.badgeText, w / 2, y + 84);

      ctx.fillStyle = '#cfd8e4';
      ctx.font = `500 10.5px ${FONT}`;
      ctx.fillText(`“${verdict.comment}”`, w / 2, y + 104, innerW - 20);
      y += boxH + 10;
    }

    // 4. Compact 2x2 Stats + Friction Drag
    const sGap = 8;
    const sW = (innerW - sGap) / 2;
    const sH = 44;
    const statItems = [
      {
        label: '交易 / 胜率',
        val: summary.tradeCount > 0 ? `${summary.tradeCount}笔 · ${Math.round(summary.winRate * 100)}%` : '0笔空仓',
      },
      {
        label: '完美躲过暴跌',
        val: summary.maxDodgedAmount >= 500 ? formatYuan(summary.maxDodgedAmount) : '--',
      },
      {
        label: '最高杠杆',
        val: summary.maxLeverageUsed > 1 ? `${summary.maxLeverageUsed}x` : '1x 现货',
      },
      {
        label: '摩擦与滑点账单',
        val: summary.totalRealityDrag > 0 ? `-${formatYuan(summary.totalRealityDrag)}` : '¥0 (免佣)',
      },
    ];
    statItems.forEach((st, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const sx = cx + pad + col * (sW + sGap);
      const sy = y + row * (sH + sGap);
      roundRect(ctx, sx, sy, sW, sH, 10);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
      ctx.fill();
      ctx.textAlign = 'left';
      ctx.fillStyle = '#7e8896';
      ctx.font = `600 10px ${FONT}`;
      ctx.fillText(st.label, sx + 10, sy + 7);
      ctx.fillStyle = '#eef2f6';
      ctx.font = `800 13px ${FONT}`;
      ctx.fillText(st.val, sx + 10, sy + 23);
    });
    y += sH * 2 + sGap + 14;

    // 5. Action Buttons
    // Primary Viral CTA: ⚔️ 甩群同盘 PK
    const pkBtn = { x: cx + pad, y, w: innerW, h: 44 };
    roundRect(ctx, pkBtn.x, pkBtn.y, pkBtn.w, pkBtn.h, 12);
    const pkGrad = ctx.createLinearGradient(pkBtn.x, pkBtn.y, pkBtn.x + pkBtn.w, pkBtn.y);
    pkGrad.addColorStop(0, '#f2c94c');
    pkGrad.addColorStop(1, '#f59e0b');
    ctx.fillStyle = pkGrad;
    ctx.fill();
    ctx.fillStyle = '#111318';
    ctx.font = `900 14.5px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      this.activeChallenge ? '⚔️ 反杀甩回微信群 PK' : '⚔️ 甩群同盘 PK',
      w / 2,
      pkBtn.y + 22.5,
    );
    this.addHitBox('btn-result-pk', pkBtn, () => this.actions.onSharePk());
    y += 52;

    // Row 2: Play Again | Save 9:16 Battle Poster
    const halfW = (innerW - 8) / 2;
    const againBtn = { x: cx + pad, y, w: halfW, h: 40 };
    roundRect(ctx, againBtn.x, againBtn.y, againBtn.w, againBtn.h, 11);
    ctx.fillStyle = 'rgba(239, 86, 86, 0.24)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 100, 92, 0.55)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.fillStyle = '#ffd5d2';
    ctx.font = `800 13px ${FONT}`;
    ctx.fillText(
      summary.playMode === 'daily-real' ? '🔄 再战每日真盘' : '再来一局',
      againBtn.x + halfW / 2,
      againBtn.y + 20.5,
    );
    this.addHitBox('btn-result-again', againBtn, () => this.actions.onPlayAgain());

    const posterBtn = { x: cx + pad + halfW + 8, y, w: halfW, h: 40 };
    roundRect(ctx, posterBtn.x, posterBtn.y, posterBtn.w, posterBtn.h, 11);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.fill();
    ctx.fillStyle = '#eef2f6';
    ctx.font = `700 12.5px ${FONT}`;
    ctx.fillText('🖼️ 9:16 战绩海报', posterBtn.x + halfW / 2, posterBtn.y + 20.5);
    this.addHitBox('btn-result-poster', posterBtn, () => this.actions.onSaveBattlePoster());
    y += 48;

    // Row 3: Trading Diagnosis | Close
    const diagBtn = { x: cx + pad, y, w: halfW, h: 36 };
    roundRect(ctx, diagBtn.x, diagBtn.y, diagBtn.w, diagBtn.h, 10);
    ctx.fillStyle = 'rgba(242, 201, 76, 0.14)';
    ctx.fill();
    ctx.fillStyle = '#f5d266';
    ctx.font = `700 12px ${FONT}`;
    ctx.fillText('🔬 交易性格诊断', diagBtn.x + halfW / 2, diagBtn.y + 18.5);
    this.addHitBox('btn-result-diagnosis', diagBtn, () => this.openHistoryModal('diagnosis'));

    const closeBtn = { x: cx + pad + halfW + 8, y, w: halfW, h: 36 };
    roundRect(ctx, closeBtn.x, closeBtn.y, closeBtn.w, closeBtn.h, 10);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.fill();
    ctx.fillStyle = '#9aa4b2';
    ctx.font = `600 12px ${FONT}`;
    ctx.fillText('关闭复盘', closeBtn.x + halfW / 2, closeBtn.y + 18.5);
    this.addHitBox('btn-result-close', closeBtn, () => this.closeModal());

    ctx.restore();
  }

  private drawHistoryModal(
    ctx: CanvasRenderingContext2D,
    tab: 'records' | 'compendium' | 'diagnosis',
    compendiumSub: 'real' | 'history',
    scrollY: number,
    _nowMs: number,
  ): void {
    const { width: w, height: h, statusBarHeight, safeBottom } = this.layout;
    const cardW = Math.min(366, w - 20);
    const cardH = Math.min(680, h - statusBarHeight - safeBottom - 26);
    const cx = (w - cardW) / 2;
    const cy = statusBarHeight + (h - statusBarHeight - safeBottom - cardH) / 2;

    roundRect(ctx, cx, cy, cardW, cardH, 22);
    ctx.fillStyle = '#0e131b';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    const pad = 16;
    const innerW = cardW - pad * 2;

    // Header
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 17px ${FONT}`;
    ctx.fillText('战绩 · 图鉴 · 性格诊断', cx + pad, cy + 28);

    const closeRect = { x: cx + cardW - 44, y: cy + 12, w: 32, h: 32 };
    roundRect(ctx, closeRect.x, closeRect.y, closeRect.w, closeRect.h, 10);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
    ctx.fill();
    ctx.fillStyle = '#dce3ec';
    ctx.font = `700 16px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('×', closeRect.x + 16, closeRect.y + 16);
    this.addHitBox('btn-history-close', closeRect, () => this.closeModal());

    // 3 Tabs Bar
    const tabY = cy + 52;
    const tabH = 34;
    roundRect(ctx, cx + pad, tabY, innerW, tabH, 10);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.fill();

    const tabs: Array<{ id: 'records' | 'compendium' | 'diagnosis'; label: string }> = [
      { id: 'records', label: '历史战绩' },
      { id: 'compendium', label: '真盘图鉴' },
      { id: 'diagnosis', label: '交易性格诊断' },
    ];
    const tW = innerW / 3;
    tabs.forEach((t, idx) => {
      const tx = cx + pad + idx * tW;
      const active = tab === t.id;
      if (active) {
        roundRect(ctx, tx + 2, tabY + 2, tW - 4, tabH - 4, 8);
        ctx.fillStyle = t.id === 'diagnosis' ? 'rgba(242, 201, 76, 0.24)' : 'rgba(239, 86, 86, 0.24)';
        ctx.fill();
      }
      ctx.fillStyle = active ? '#ffffff' : '#8b95a3';
      ctx.font = `${active ? '800' : '600'} 12px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(t.label, tx + tW / 2, tabY + tabH / 2 + 0.5);
      this.addHitBox(`tab-${t.id}`, { x: tx, y: tabY, w: tW, h: tabH }, () => {
        if (this.modal?.kind === 'history') {
          this.modal.tab = t.id;
          this.modal.scrollY = 0;
        }
      });
    });

    // Scrollable Content Area
    const contentTop = tabY + tabH + 12;
    const contentH = cardH - (contentTop - cy) - 14;
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx + pad, contentTop, innerW, contentH);
    ctx.clip();

    if (tab === 'records') {
      this.drawHistoryRecordsTab(ctx, cx + pad, contentTop - scrollY, innerW);
    } else if (tab === 'compendium') {
      this.drawCompendiumTab(ctx, cx + pad, contentTop - scrollY, innerW, compendiumSub);
    } else {
      this.drawDiagnosisTab(ctx, cx + pad, contentTop - scrollY, innerW, DiagnosisManager.buildReport());
    }

    ctx.restore();
  }

  private drawHistoryRecordsTab(
    ctx: CanvasRenderingContext2D,
    x: number,
    yStart: number,
    w: number,
  ): void {
    const store = HoldAllInGame.loadHistory();
    let y = yStart;

    // Summary Strip
    roundRect(ctx, x, y, w, 58, 12);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
    ctx.fill();

    const beatRate =
      store.realRoundsCount > 0
        ? `${Math.round((store.realBeatBuyHoldCount / store.realRoundsCount) * 100)}%`
        : '--';
    const summaryCols = [
      { label: '历史最高资产', val: formatYuan(store.bestEquity), color: '#f5d266' },
      { label: '累计局数', val: `${store.totalRounds} 局`, color: '#eef2f6' },
      { label: '真盘跑赢躺平', val: beatRate, color: '#ff7c75' },
    ];
    summaryCols.forEach((c, i) => {
      const cx = x + (w / 3) * (i + 0.5);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#7e8896';
      ctx.font = `600 10px ${FONT}`;
      ctx.fillText(c.label, cx, y + 10);
      ctx.fillStyle = c.color;
      ctx.font = `800 14px ${FONT}`;
      ctx.fillText(c.val, cx, y + 28);
    });
    y += 68;

    if (store.records.length === 0) {
      ctx.textAlign = 'center';
      ctx.fillStyle = '#7e8896';
      ctx.font = `600 13px ${FONT}`;
      ctx.fillText('暂无战绩，按住满仓打完第一局即可上榜！', x + w / 2, y + 42);
      return;
    }

    for (const r of store.records.slice(0, 15)) {
      const rh = 58;
      roundRect(ctx, x, y, w, rh, 11);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
      ctx.fill();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const title = r.realName
        ? `${r.realName} (${r.realSymbol})`
        : r.scenarioTitle ?? '经典随机实盘';
      ctx.fillStyle = '#eef2f6';
      ctx.font = `700 12.5px ${FONT}`;
      ctx.fillText(title, x + 12, y + 10, w - 110);

      ctx.fillStyle = '#8b95a3';
      ctx.font = `500 10.5px ${FONT}`;
      ctx.fillText(
        `${r.personaTitle} · ${r.tradeCount}笔 · 躺平 ${formatSignedPct(r.buyHoldReturnPct)}`,
        x + 12,
        y + 32,
        w - 110,
      );

      ctx.textAlign = 'right';
      ctx.fillStyle = r.liquidated ? '#ff3b5c' : r.totalPnl >= 0 ? '#ff645c' : '#50c896';
      ctx.font = `900 15px ${FONT}`;
      ctx.fillText(formatSignedPct(r.totalReturnPct), x + w - 12, y + 10);

      ctx.fillStyle = '#9aa4b2';
      ctx.font = `600 10.5px ${FONT}`;
      ctx.fillText(formatYuan(r.finalEquity), x + w - 12, y + 32);

      y += rh + 8;
    }
  }

  private drawCompendiumTab(
    ctx: CanvasRenderingContext2D,
    x: number,
    yStart: number,
    w: number,
    sub: 'real' | 'history',
  ): void {
    const store = HoldAllInGame.loadHistory();
    let y = yStart;

    // Sub-switch: 真实K线 (x/42) vs 历史剧本 (x/14)
    const subH = 28;
    const subW = (w - 8) / 2;
    const opts: Array<{ id: 'real' | 'history'; label: string }> = [
      { id: 'real', label: `真实K线 (${store.unlockedRealSliceIds.length}/${REAL_MARKET_SLICES.length})` },
      { id: 'history', label: `历史剧本 (${store.unlockedScenarioIds.length}/${HISTORICAL_SCENARIOS.length})` },
    ];
    opts.forEach((o, i) => {
      const bx = x + i * (subW + 8);
      const active = sub === o.id;
      roundRect(ctx, bx, y, subW, subH, 8);
      ctx.fillStyle = active ? 'rgba(242, 201, 76, 0.2)' : 'rgba(255, 255, 255, 0.05)';
      ctx.fill();
      ctx.fillStyle = active ? '#f5d266' : '#8b95a3';
      ctx.font = `700 11px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(o.label, bx + subW / 2, y + subH / 2 + 0.5);
      this.addHitBox(`compendium-sub-${o.id}`, { x: bx, y, w: subW, h: subH }, () => {
        if (this.modal?.kind === 'history') {
          this.modal.compendiumSub = o.id;
          this.modal.scrollY = 0;
        }
      });
    });
    y += subH + 10;

    if (sub === 'real') {
      const unlocked = new Set(store.unlockedRealSliceIds);
      for (const s of REAL_MARKET_SLICES) {
        const isOpen = unlocked.has(s.id);
        const rh = 48;
        roundRect(ctx, x, y, w, rh, 10);
        ctx.fillStyle = isOpen ? 'rgba(242, 201, 76, 0.08)' : 'rgba(255, 255, 255, 0.025)';
        ctx.fill();

        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = isOpen ? '#ffffff' : '#6c7685';
        ctx.font = `700 12.5px ${FONT}`;
        ctx.fillText(
          isOpen ? `${s.name} (${s.symbol})` : `??? · 神秘${s.market}标的`,
          x + 12,
          y + 8,
        );

        ctx.fillStyle = '#8b95a3';
        ctx.font = `500 10.5px ${FONT}`;
        ctx.fillText(
          isOpen ? `${s.startDate} ~ ${s.endDate} · ${s.regimeLabel}` : `未解锁 · 打真盘盲测收集`,
          x + 12,
          y + 27,
        );

        if (isOpen) {
          ctx.textAlign = 'right';
          ctx.fillStyle = s.buyHoldReturnPct >= 0 ? '#ff645c' : '#50c896';
          ctx.font = `800 12.5px ${FONT}`;
          ctx.fillText(`躺平 ${formatSignedPct(s.buyHoldReturnPct)}`, x + w - 12, y + 16);
        }
        y += rh + 7;
      }
    } else {
      const unlocked = new Set(store.unlockedScenarioIds);
      for (const sc of HISTORICAL_SCENARIOS) {
        const isOpen = unlocked.has(sc.id);
        const rh = 48;
        roundRect(ctx, x, y, w, rh, 10);
        ctx.fillStyle = isOpen ? 'rgba(239, 86, 86, 0.08)' : 'rgba(255, 255, 255, 0.025)';
        ctx.fill();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = isOpen ? '#ffffff' : '#6c7685';
        ctx.font = `700 12.5px ${FONT}`;
        ctx.fillText(isOpen ? sc.title : `${sc.eraHint}（未解锁）`, x + 12, y + 8, w - 24);
        ctx.fillStyle = '#8b95a3';
        ctx.font = `500 10.5px ${FONT}`;
        ctx.fillText(isOpen ? sc.sharpComment : sc.summaryTag, x + 12, y + 27, w - 24);
        y += rh + 7;
      }
    }
  }

  private drawDiagnosisTab(
    ctx: CanvasRenderingContext2D,
    x: number,
    yStart: number,
    w: number,
    report: DiagnosisReport,
  ): void {
    let y = yStart;

    // 1. Core Archetype Hero Card
    const heroH = 86;
    roundRect(ctx, x, y, w, heroH, 14);
    const hg = ctx.createLinearGradient(x, y, x + w, y + heroH);
    hg.addColorStop(0, 'rgba(242, 201, 76, 0.16)');
    hg.addColorStop(1, 'rgba(239, 86, 86, 0.08)');
    ctx.fillStyle = hg;
    ctx.fill();
    ctx.strokeStyle = 'rgba(242, 201, 76, 0.42)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#f2c94c';
    ctx.font = `700 10.5px ${FONT}`;
    ctx.fillText(
      report.coreUnlocked
        ? `✦ 基于 ${report.realRounds} 局真盘 · ${report.totalTrades} 笔实盘成交诊断`
        : `已打 ${report.realRounds}/3 局真盘 · 打满 3 局正式解锁核心性格画像`,
      x + w / 2,
      y + 10,
    );

    ctx.fillStyle = '#ffffff';
    ctx.font = `900 21px ${FONT}`;
    ctx.fillText(
      report.coreUnlocked || report.deepUnlocked ? report.archetypeTitle : '待定型实盘交易员',
      x + w / 2,
      y + 28,
    );

    ctx.fillStyle = '#cfd8e4';
    ctx.font = `500 11px ${FONT}`;
    ctx.fillText(report.archetypeTagline, x + w / 2, y + 58, w - 24);
    y += heroH + 12;

    // 2. 5-Dimension Capability Bars
    const dimBoxH = 186;
    roundRect(ctx, x, y, w, dimBoxH, 14);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#eef2f6';
    ctx.font = `800 12.5px ${FONT}`;
    ctx.fillText('五维交易能力条', x + 12, y + 10);

    if (!report.coreUnlocked && !report.deepUnlocked) {
      ctx.textAlign = 'right';
      ctx.fillStyle = '#f5d266';
      ctx.font = `700 10.5px ${FONT}`;
      ctx.fillText(`还差 ${Math.max(0, 3 - report.realRounds)} 局解锁`, x + w - 12, y + 12);
    }

    let dy = y + 34;
    const barW = w - 24;
    for (const dim of report.dimensions) {
      const locked = !report.coreUnlocked && !report.deepUnlocked;
      ctx.textAlign = 'left';
      ctx.fillStyle = locked ? '#6e7681' : '#dce3ec';
      ctx.font = `700 11px ${FONT}`;
      ctx.fillText(`${dim.label}  ${locked ? '待解锁' : dim.note}`, x + 12, dy);

      ctx.textAlign = 'right';
      ctx.fillStyle = locked ? '#6e7681' : dim.color;
      ctx.font = `800 12px ${FONT}`;
      ctx.fillText(locked ? '--' : `${dim.score}`, x + w - 12, dy);

      roundRect(ctx, x + 12, dy + 16, barW, 7, 3.5);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fill();

      if (!locked) {
        roundRect(ctx, x + 12, dy + 16, Math.max(8, (barW * dim.score) / 100), 7, 3.5);
        ctx.fillStyle = dim.color;
        ctx.fill();
      }
      dy += 30;
    }
    y += dimBoxH + 12;

    // 3. Deep Behavioral Anatomy (Disposition Effect + Advice)
    if (report.deepUnlocked) {
      const deepH = 186;
      roundRect(ctx, x, y, w, deepH, 14);
      ctx.fillStyle = 'rgba(239, 86, 86, 0.08)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(239, 86, 86, 0.32)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.fillStyle = '#f2c94c';
      ctx.font = `800 12px ${FONT}`;
      ctx.fillText('🔬 深度行为解剖 · 处置效应实测', x + 12, y + 10);

      ctx.fillStyle = '#ffd5d2';
      ctx.font = `700 11.5px ${FONT}`;
      const dispLines = wrapLines(ctx, report.dispositionSummary, w - 24, 2);
      dispLines.forEach((l, i) => ctx.fillText(l, x + 12, y + 32 + i * 16));

      const statLineY = y + 34 + dispLines.length * 16 + 4;
      ctx.fillStyle = '#9aa4b2';
      ctx.font = `600 10.5px ${FONT}`;
      ctx.fillText(
        `追高 ${Math.round(report.chaseHighRate * 100)}% · 高杠杆 ${Math.round(report.highLevRate * 100)}% · 爆仓 ${report.liquidationCount}次 · 跑赢躺平 ${Math.round(report.beatBuyHoldRate * 100)}%`,
        x + 12,
        statLineY,
        w - 24,
      );

      let ay = statLineY + 20;
      ctx.fillStyle = '#dce3ec';
      ctx.font = `500 10.5px ${FONT}`;
      for (const b of report.adviceBullets.slice(0, 2)) {
        const lines = wrapLines(ctx, b, w - 24, 2);
        for (const l of lines) {
          ctx.fillText(l, x + 12, ay);
          ay += 15;
        }
        ay += 3;
      }
      y += deepH + 12;
    } else {
      const lockH = 114;
      roundRect(ctx, x, y, w, lockH, 14);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(242, 201, 76, 0.34)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.fillStyle = '#f2c94c';
      ctx.font = `800 12.5px ${FONT}`;
      ctx.fillText('🔒 深度行为解剖（处置效应 + 短板建议）', x + w / 2, y + 14);

      ctx.fillStyle = '#9aa4b2';
      ctx.font = `500 11px ${FONT}`;
      ctx.fillText(
        `打满 5 局真盘免费解锁（当前 ${report.realRounds}/5 局）`,
        x + w / 2,
        y + 38,
      );

      if (report.canAdUnlockDeep) {
        const adBtn = { x: x + 22, y: y + 62, w: w - 44, h: 38 };
        roundRect(ctx, adBtn.x, adBtn.y, adBtn.w, adBtn.h, 11);
        ctx.fillStyle = '#f2c94c';
        ctx.fill();
        ctx.fillStyle = '#111318';
        ctx.font = `800 12.5px ${FONT}`;
        ctx.textBaseline = 'middle';
        ctx.fillText('🎬 看 1 条激励视频 · 提前解锁深度诊断', x + w / 2, adBtn.y + 19.5);
        this.addHitBox('btn-diagnosis-unlock-ad', adBtn, () => this.actions.onUnlockDiagnosisByAd());
      } else {
        ctx.fillStyle = '#7e8896';
        ctx.font = `600 11.5px ${FONT}`;
        ctx.fillText('先完成至少 1 局真实 K 线盲测即可解锁', x + w / 2, y + 72);
      }
      y += lockH + 12;
    }

    // 4. Generate 9:16 Diagnosis Poster Button
    const canPoster = report.realRounds >= 1;
    const pBtn = { x, y, w, h: 42 };
    roundRect(ctx, pBtn.x, pBtn.y, pBtn.w, pBtn.h, 12);
    ctx.fillStyle = canPoster ? 'rgba(242, 201, 76, 0.22)' : 'rgba(255, 255, 255, 0.05)';
    ctx.fill();
    ctx.strokeStyle = canPoster ? 'rgba(242, 201, 76, 0.6)' : 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = canPoster ? '#fbe088' : '#6c7685';
    ctx.font = `800 13px ${FONT}`;
    ctx.fillText('🖼️ 生成 9:16《个人交易性格诊断海报》', x + w / 2, pBtn.y + 21.5);
    if (canPoster) {
      this.addHitBox('btn-diagnosis-poster', pBtn, () => this.actions.onSaveDiagnosisPoster());
    }
  }

  private drawSimulatedAdOverlay(ctx: CanvasRenderingContext2D, sim: SimulatedAdState): void {
    const { width: w, height: h, statusBarHeight } = this.layout;
    ctx.fillStyle = 'rgba(5, 8, 13, 0.96)';
    ctx.fillRect(0, 0, w, h);

    // Top bar inside simulated ad
    const topY = statusBarHeight + 16;
    roundRect(ctx, 16, topY, 136, 26, 13);
    ctx.fillStyle = 'rgba(242, 201, 76, 0.18)';
    ctx.fill();
    ctx.fillStyle = '#f5d266';
    ctx.font = `700 11px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('模拟激励视频 · 测试模式', 16 + 68, topY + 13.5);

    const rem = Math.max(0, sim.durationSec - sim.elapsedSec);
    const skipBtn = { x: w - 118, y: topY, w: 102, h: 26 };
    roundRect(ctx, skipBtn.x, skipBtn.y, skipBtn.w, skipBtn.h, 13);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.fill();
    ctx.fillStyle = sim.completed ? '#7ef0c0' : '#b4bfce';
    ctx.font = `700 11px ${FONT}`;
    ctx.fillText(sim.completed ? '已完成观看' : `跳过 (${rem.toFixed(1)}s)`, skipBtn.x + 51, topY + 13.5);
    this.addHitBox('btn-sim-ad-skip', skipBtn, () => {
      this.actions.onFinishSimulatedAd(sim.completed);
    });

    // Center Video Card
    const cardW = Math.min(340, w - 36);
    const cardH = 310;
    const cx = (w - cardW) / 2;
    const cy = (h - cardH) / 2;

    roundRect(ctx, cx, cy, cardW, cardH, 22);
    const cg = ctx.createLinearGradient(cx, cy, cx + cardW, cy + cardH);
    cg.addColorStop(0, '#141c28');
    cg.addColorStop(1, '#0c1118');
    ctx.fillStyle = cg;
    ctx.fill();
    ctx.strokeStyle = 'rgba(242, 201, 76, 0.45)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#f2c94c';
    ctx.font = `800 32px ${FONT}`;
    ctx.fillText('🎬', w / 2, cy + 28);

    ctx.fillStyle = '#ffffff';
    ctx.font = `900 20px ${FONT}`;
    ctx.fillText(sim.title, w / 2, cy + 76, cardW - 32);

    ctx.fillStyle = '#9aa4b2';
    ctx.font = `500 12.5px ${FONT}`;
    ctx.fillText(sim.subtitle, w / 2, cy + 108, cardW - 32);

    // Explicit Test-Mode Notice required by spec
    roundRect(ctx, cx + 18, cy + 142, cardW - 36, 44, 10);
    ctx.fillStyle = 'rgba(242, 201, 76, 0.1)';
    ctx.fill();
    ctx.fillStyle = '#f5d266';
    ctx.font = `600 11px ${FONT}`;
    const noticeLines = wrapLines(
      ctx,
      '测试号模拟激励视频 · 填入广告位 ID 后自动切换真实广告',
      cardW - 56,
      2,
    );
    noticeLines.forEach((l, i) => ctx.fillText(l, w / 2, cy + 150 + i * 16));

    // Progress Bar
    const barX = cx + 22;
    const barW = cardW - 44;
    const barY = cy + 204;
    const pct = Math.max(0, Math.min(1, sim.elapsedSec / sim.durationSec));
    roundRect(ctx, barX, barY, barW, 10, 5);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.fill();
    roundRect(ctx, barX, barY, Math.max(10, barW * pct), 10, 5);
    ctx.fillStyle = sim.completed ? '#50c896' : '#f2c94c';
    ctx.fill();

    // Claim Button
    const claimBtn = { x: cx + 22, y: cy + 236, w: cardW - 44, h: 48 };
    roundRect(ctx, claimBtn.x, claimBtn.y, claimBtn.w, claimBtn.h, 13);
    ctx.fillStyle = sim.completed ? '#50c896' : 'rgba(255, 255, 255, 0.08)';
    ctx.fill();
    ctx.textBaseline = 'middle';
    ctx.fillStyle = sim.completed ? '#07140e' : '#7e8896';
    ctx.font = `900 14.5px ${FONT}`;
    ctx.fillText(
      sim.completed ? '✅ 观看完成 · 立即领取奖励' : `激励视频播放中 ${rem.toFixed(1)}s...`,
      w / 2,
      claimBtn.y + 24.5,
    );
    if (sim.completed) {
      this.addHitBox('btn-sim-ad-claim', claimBtn, () => this.actions.onFinishSimulatedAd(true));
    }
  }

  private drawToast(ctx: CanvasRenderingContext2D, nowMs: number): void {
    if (!this.toast) return;
    const age = nowMs - this.toast.createdAt;
    if (age >= this.toast.duration) {
      this.toast = null;
      return;
    }
    const t = age / this.toast.duration;
    const alpha = t < 0.12 ? t / 0.12 : t > 0.78 ? (1 - t) / 0.22 : 1;

    const w = this.layout.width;
    const y = this.layout.capsule.bottom + 10;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.font = `700 12.5px ${FONT}`;
    const tw = Math.min(w - 40, ctx.measureText(this.toast.text).width + 30);
    roundRect(ctx, (w - tw) / 2, y, tw, 34, 17);
    ctx.fillStyle = 'rgba(20, 26, 36, 0.94)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(242, 201, 76, 0.48)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.fillStyle = '#eef2f6';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.toast.text, w / 2, y + 17.5, tw - 16);
    ctx.restore();
  }
}
