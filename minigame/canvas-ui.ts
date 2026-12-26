/**
 * Full-Canvas 2D Matte Minimalist Financial UI Engine for《满仓拿住！》WeChat Mini Game (v5).
 * - Zero DOM / Zero CSS / Zero Emojis: 100% Canvas 2D vector & typographic rendering at 60fps.
 * - Strictly locked matte financial palette (#080A0C bg, #111418 surface, #E05A5A coral, #4DBE94 mint, #D8B86A gold).
 * - Safe layout avoiding statusBar, top-right WeChat capsule, and bottom safeArea.
 * - Lone 94px matte hold circle + ultra-minimal 1px upward-swipe leverage rail.
 * - Bottom Mode & Optional Buff Sheet, single-layer editorial Settlement / Rewind / Archive / Diagnosis modals.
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
const MONO = 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace';

const C = {
  bg: '#080A0C',
  surface: '#111418',
  surface2: '#181C22',
  btnIdle: '#1E232A',
  btnLimitDown: '#7A282B',
  border: 'rgba(255, 255, 255, 0.08)',
  divider: 'rgba(255, 255, 255, 0.06)',
  white: '#ECEFF2',
  muted: '#7E8690',
  weak: '#4B525B',
  red: '#E05A5A',
  redBright: '#EE6B6B',
  green: '#4DBE94',
  greenBright: '#60CFA4',
  gold: '#D8B86A',
};

const MODE_LABELS: Record<PlayMode, string> = {
  real: '真实K线',
  'daily-real': '每日真盘',
  history: '历史剧本',
  classic: '经典随机',
};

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
  topRowCenterY: number;
  equityY: number;
  statusY: number;
  progressBarY: number;
  chartRect: Rect;
  holdBtnCenter: { x: number; y: number; r: number };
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
  | { kind: 'mode-sheet' }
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

function formatDateDot(iso?: string): string {
  return iso ? iso.replace(/-/g, '.') : '';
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

function topRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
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

function drawRule(ctx: CanvasRenderingContext2D, x: number, y: number, w: number): void {
  ctx.save();
  ctx.strokeStyle = C.divider;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.stroke();
  ctx.restore();
}

// ---- 1.5px Monochrome Geometric Line Icons ----

function drawClockIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, color: string): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, 7.2, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx, cy - 3.6);
  ctx.lineTo(cx, cy);
  ctx.lineTo(cx + 2.8, cy + 1.6);
  ctx.stroke();
  ctx.restore();
}

function drawSoundIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, muted: boolean, color: string): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - 6.5, cy - 2.6);
  ctx.lineTo(cx - 3.6, cy - 2.6);
  ctx.lineTo(cx - 0.2, cy - 5.5);
  ctx.lineTo(cx - 0.2, cy + 5.5);
  ctx.lineTo(cx - 3.6, cy + 2.6);
  ctx.lineTo(cx - 6.5, cy + 2.6);
  ctx.closePath();
  ctx.stroke();

  if (muted) {
    ctx.beginPath();
    ctx.moveTo(cx + 2.8, cy - 2.5);
    ctx.lineTo(cx + 7.2, cy + 2.5);
    ctx.moveTo(cx + 7.2, cy - 2.5);
    ctx.lineTo(cx + 2.8, cy + 2.5);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(cx + 1.2, cy, 3.6, -Math.PI * 0.34, Math.PI * 0.34);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx + 1.2, cy, 6.4, -Math.PI * 0.34, Math.PI * 0.34);
    ctx.stroke();
  }
  ctx.restore();
}

function drawRestartIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, color: string): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, 6.8, -Math.PI * 0.25, Math.PI * 1.48);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx + 6.4, cy - 5.4);
  ctx.lineTo(cx + 6.4, cy - 1.5);
  ctx.lineTo(cx + 2.5, cy - 1.5);
  ctx.stroke();
  ctx.restore();
}

function drawChevronDown(ctx: CanvasRenderingContext2D, cx: number, cy: number, color: string): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - 3.2, cy - 1.4);
  ctx.lineTo(cx, cy + 1.8);
  ctx.lineTo(cx + 3.2, cy - 1.4);
  ctx.stroke();
  ctx.restore();
}

function drawCheckIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, color: string): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - 4.5, cy + 0.2);
  ctx.lineTo(cx - 1.2, cy + 3.6);
  ctx.lineTo(cx + 5, cy - 3.4);
  ctx.stroke();
  ctx.restore();
}

function drawCloseIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, color: string): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - size, cy - size);
  ctx.lineTo(cx + size, cy + size);
  ctx.moveTo(cx + size, cy - size);
  ctx.lineTo(cx - size, cy + size);
  ctx.stroke();
  ctx.restore();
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
  private liqFlashAlpha = 0;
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

    const topRowCenterY = capsule.top + capsule.height / 2;
    const equityY = capsule.bottom + 4;
    const statusY = equityY + 42;
    const progressBarY = statusY + 18;

    const holdBtnR = width < 360 ? 45 : 47; // 94px diameter
    const holdBtnY = height - safeBottom - 76;

    const chartTop = progressBarY + 6;
    const chartBottom = holdBtnY - holdBtnR - 14;
    const chartRect: Rect = {
      x: 0,
      y: chartTop,
      w: width,
      h: Math.max(240, chartBottom - chartTop),
    };

    return {
      width,
      height,
      dpr,
      statusBarHeight,
      safeBottom,
      capsule,
      topRowCenterY,
      equityY,
      statusY,
      progressBarY,
      chartRect,
      holdBtnCenter: { x: width / 2, y: holdBtnY, r: holdBtnR },
    };
  }

  public syncChartViewport(): void {
    if (!this.game) return;
    const r = this.layout.chartRect;
    this.game.chart.setViewport(r.x, r.y, r.w, r.h, this.layout.dpr);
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

  public openModeSheet(): void {
    this.modal = { kind: 'mode-sheet' };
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

  public showToast(text: string, duration = 2000): void {
    this.toast = { text, createdAt: platform.now(), duration };
  }

  public pushTopBanner(text: string, variant: 'gold' | 'red' | 'green'): void {
    this.banners = [{ text, variant, createdAt: platform.now(), duration: 2200 }];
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
      duration: payload.stickyKey ? 2600 : 1850,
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
    if (kind === 'liquidation') {
      this.liqFlashAlpha = 0.28;
      this.shakeTime = 0.42;
      this.shakeIntensity = 7;
    } else if (intensity >= 0.65) {
      this.shakeTime = 0.2;
      this.shakeIntensity = kind === 'crash' ? 4 : 2.5;
    }
  }

  public updateEffects(dt: number): void {
    if (this.liqFlashAlpha > 0) {
      this.liqFlashAlpha = Math.max(0, this.liqFlashAlpha - dt * 0.75);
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
    if (this.activeTouchId !== null) return;

    this.activeTouchId = t.identifier;
    this.touchStartX = t.clientX;
    this.touchStartY = t.clientY;
    this.scrollLastY = t.clientY;
    this.touchMoved = false;

    if (this.simAd?.active || this.modal) {
      this.touchMode = 'tap';
      return;
    }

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
      const dy = this.holdOriginY - t.clientY;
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

    for (let i = this.hitBoxes.length - 1; i >= 0; i--) {
      if (pointInRect(endX, endY, this.hitBoxes[i].rect)) {
        this.hitBoxes[i].onTap();
        return;
      }
    }
  }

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

  // ---- Unified 60fps Frame Renderer ----

  public renderFrame(dt: number, nowMs: number): void {
    const ctx = this.ctx;
    const { width: w, height: h, dpr } = this.layout;
    this.hitBoxes = [];

    let sx = 0;
    let sy = 0;
    if (this.shakeTime > 0) {
      const mag = this.shakeIntensity * (this.shakeTime / 0.42);
      sx = (Math.random() - 0.5) * 2 * mag;
      sy = (Math.random() - 0.5) * 2 * mag;
    }

    // 1. Pure Matte Charcoal Background (#080A0C, zero neon glow blobs)
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, sx * dpr, sy * dpr);
    ctx.fillStyle = C.bg;
    ctx.fillRect(-16, -16, w + 32, h + 32);

    if (this.liqFlashAlpha > 0.005) {
      ctx.fillStyle = `rgba(224, 90, 90, ${this.liqFlashAlpha.toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();

    // 2. Render 60fps K-Line Chart into center stage (70%+ vertical space)
    if (this.game) {
      this.game.renderChartNow(dt, nowMs);
    }

    // 3. Draw Minimal Header, Overlays, Lone Matte Hold Circle, Modals & Toast
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, sx * dpr, sy * dpr);

    this.drawTopHeader(ctx);
    this.drawInRoundOverlays(ctx, nowMs);
    this.drawBottomStage(ctx);

    if (this.modal) {
      this.hitBoxes = [];
      this.drawModal(ctx);
    }

    if (this.simAd?.active) {
      this.hitBoxes = [];
      this.drawSimulatedAdOverlay(ctx, this.simAd);
    }

    this.drawToast(ctx, nowMs);

    ctx.restore();
  }

  private drawTopHeader(ctx: CanvasRenderingContext2D): void {
    const { capsule, topRowCenterY, equityY, statusY, progressBarY } = this.layout;
    const hud = this.hud;
    const currentMode = hud?.playMode ?? 'real';
    const equity = hud?.equity ?? 100_000;
    const initial = hud?.initialEquity ?? 100_000;
    const pnl = equity - initial;
    const isDemo = (hud?.mode ?? 'demo') === 'demo';

    // Row 1 Left (aligned with WeChat capsule): "总资产" + borderless mode trigger OR PK text
    const leftX = 18;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `500 11px ${FONT}`;
    ctx.fillStyle = C.weak;
    ctx.fillText('总资产', leftX, topRowCenterY);

    const triggerX = leftX + 42;
    if (this.activeChallenge) {
      const pkText = `同盘 PK · 目标 ${formatSignedPct(this.activeChallenge.challengerRet)}`;
      ctx.font = `600 11px ${FONT}`;
      ctx.fillStyle = C.gold;
      const maxPkW = Math.max(80, capsule.left - 118 - triggerX);
      ctx.fillText(pkText, triggerX, topRowCenterY, maxPkW);
      const measuredW = Math.min(maxPkW, ctx.measureText(pkText).width);
      drawCloseIcon(ctx, triggerX + measuredW + 10, topRowCenterY, 3.2, C.muted);
      this.addHitBox(
        'btn-exit-pk',
        { x: triggerX + measuredW, y: topRowCenterY - 14, w: 24, h: 28 },
        () => this.actions.onExitPkChallenge(),
      );
    } else {
      const modeName = MODE_LABELS[currentMode];
      ctx.font = `500 11px ${FONT}`;
      ctx.fillStyle = C.muted;
      ctx.fillText(modeName, triggerX, topRowCenterY);
      const nameW = ctx.measureText(modeName).width;
      let chevX = triggerX + nameW + 8;
      if (hud?.dailyCompletedToday && currentMode === 'daily-real') {
        ctx.beginPath();
        ctx.arc(triggerX + nameW + 5, topRowCenterY, 2.2, 0, Math.PI * 2);
        ctx.fillStyle = C.green;
        ctx.fill();
        chevX += 6;
      }
      drawChevronDown(ctx, chevX, topRowCenterY + 0.5, C.muted);
      this.addHitBox(
        'btn-mode-trigger',
        { x: triggerX - 6, y: topRowCenterY - 16, w: chevX - triggerX + 20, h: 32 },
        () => this.openModeSheet(),
      );
    }

    // Row 1 Right (strictly left of WeChat capsule): 3 borderless 1.5px monochrome line icons
    const iconHit = 30;
    const iconGap = 4;
    const iconsRight = capsule.left - 10;
    const muted = this.game?.sound.isMuted() ?? false;

    const restartCx = iconsRight - iconHit / 2;
    const soundCx = restartCx - iconHit - iconGap;
    const historyCx = soundCx - iconHit - iconGap;

    drawClockIcon(ctx, historyCx, topRowCenterY, C.muted);
    this.addHitBox(
      'btn-history',
      { x: historyCx - iconHit / 2, y: topRowCenterY - 16, w: iconHit, h: 32 },
      () => this.openHistoryModal('records'),
    );

    drawSoundIcon(ctx, soundCx, topRowCenterY, muted, muted ? C.weak : C.muted);
    this.addHitBox(
      'btn-sound',
      { x: soundCx - iconHit / 2, y: topRowCenterY - 16, w: iconHit, h: 32 },
      () => this.actions.onToggleSound(),
    );

    drawRestartIcon(ctx, restartCx, topRowCenterY, C.muted);
    this.addHitBox(
      'btn-restart',
      { x: restartCx - iconHit / 2, y: topRowCenterY - 16, w: iconHit, h: 32 },
      () => this.actions.onRestart(),
    );

    // Row 2: Large Tabular Asset Value (36px Bold)
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `700 36px ${FONT}`;
    ctx.fillStyle = isDemo
      ? C.white
      : pnl > 0.5
        ? C.red
        : pnl < -0.5
          ? C.green
          : C.white;
    ctx.fillText(formatYuan(equity), leftX, equityY);

    // Row 3: Ultra-quiet status line (11px weak gray)
    ctx.font = `400 11px ${FONT}`;
    ctx.fillStyle = C.weak;
    let statusLine = '按住下方按钮开一局';
    if (hud?.mode === 'playing') {
      const base =
        hud.playMode === 'real' || hud.playMode === 'daily-real'
          ? `第 ${hud.currentDay} / ${hud.totalDays} 日`
          : `Day ${hud.currentDay}/${hud.totalDays} · 剩余 ${Math.ceil(hud.remainingSec)}s`;
      const buffs: string[] = [];
      if (hud.feeFreeActive) buffs.push('免佣');
      if (hud.liqShieldRemaining > 0) buffs.push('护盾');
      if (hud.usedRewindInRound) buffs.push('复活局');
      statusLine = buffs.length > 0 ? `${base} · ${buffs.join(' · ')}` : base;
    } else if (hud?.mode === 'ended') {
      statusLine = `本局已收盘 · 成交 ${hud.tradeCount} 笔`;
    } else if (this.game) {
      const armed = this.game.getArmedBuffs();
      const armedNotes: string[] = [];
      if (armed.feeFree) armedNotes.push('免佣已备');
      if (armed.liqShield) armedNotes.push('护盾已备');
      if (armedNotes.length > 0) {
        statusLine = `按住下方按钮开一局 · ${armedNotes.join(' · ')}`;
      }
    }
    ctx.fillText(statusLine, leftX, statusY);

    // Hairline 1.5px Progress Line (only visible during/after round)
    if (hud && hud.mode !== 'demo') {
      const barW = 148;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.fillRect(leftX, progressBarY, barW, 1.5);
      const frac = hud.mode === 'ended' ? 1 : Math.max(0, Math.min(1, hud.progress));
      if (frac > 0) {
        ctx.fillStyle = 'rgba(236, 239, 242, 0.55)';
        ctx.fillRect(leftX, progressBarY, barW * frac, 1.5);
      }
    }
  }

  private drawInRoundOverlays(ctx: CanvasRenderingContext2D, nowMs: number): void {
    const w = this.layout.width;
    const chartTop = this.layout.chartRect.y;

    // 1. Minimal Dark Matte News Strip (left 2px vertical accent bar + 1.5px countdown)
    const news = this.hud?.activeNews;
    if (news) {
      const bx = 16;
      const by = chartTop + 6;
      const bw = w - 32;
      const bh = 52;
      const accent =
        news.phase === 'impact' || news.spec.tagType === 'bull'
          ? C.red
          : news.spec.tagType === 'bear'
            ? C.green
            : C.gold;

      roundRect(ctx, bx, by, bw, bh, 4);
      ctx.fillStyle = 'rgba(17, 20, 24, 0.94)';
      ctx.fill();
      ctx.strokeStyle = C.divider;
      ctx.lineWidth = 1;
      ctx.stroke();

      // Left 2px vertical accent bar
      ctx.fillStyle = accent;
      ctx.fillRect(bx, by, 2, bh);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.font = `600 10.5px ${FONT}`;
      ctx.fillStyle = accent;
      ctx.fillText(news.spec.tagLabel, bx + 12, by + 8);

      ctx.textAlign = 'right';
      ctx.fillStyle = C.muted;
      ctx.font = `500 10.5px ${MONO}`;
      ctx.fillText(
        news.phase === 'countdown' ? `${news.countdownRemaining.toFixed(1)}s` : '盘口异动',
        bx + bw - 12,
        by + 8,
      );

      ctx.textAlign = 'left';
      ctx.fillStyle = C.white;
      ctx.font = `500 12.5px ${FONT}`;
      ctx.fillText(news.spec.headline, bx + 12, by + 26, bw - 24);

      if (news.phase === 'countdown' && news.totalCountdown > 0) {
        const pct = Math.max(0, news.countdownRemaining / news.totalCountdown);
        ctx.fillStyle = accent;
        ctx.fillRect(bx, by + bh - 1.5, bw * pct, 1.5);
      }
    }

    // 2. Pre-Close Warning Strip
    if (this.hud?.preCloseWarningSec !== null && this.hud?.preCloseWarningSec !== undefined) {
      const label = `即将收盘 · ${this.hud.preCloseWarningSec.toFixed(1)}s`;
      ctx.font = `500 11px ${FONT}`;
      const pw = ctx.measureText(label).width + 22;
      const py = chartTop + (news ? 64 : 8);
      roundRect(ctx, (w - pw) / 2, py, pw, 22, 4);
      ctx.fillStyle = 'rgba(17, 20, 24, 0.92)';
      ctx.fill();
      ctx.strokeStyle = C.border;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = C.muted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, w / 2, py + 11.5);
    }

    // 3. Overnight Pause Veil
    if ((this.hud?.overnightPauseRemaining ?? 0) > 0) {
      const r = this.layout.chartRect;
      ctx.fillStyle = 'rgba(8, 10, 12, 0.72)';
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = C.white;
      ctx.font = `600 14px ${FONT}`;
      ctx.fillText('隔夜休市 · 集合竞价', w / 2, r.y + r.h * 0.46);
      ctx.fillStyle = C.muted;
      ctx.font = `400 11.5px ${FONT}`;
      ctx.fillText('即将开盘', w / 2, r.y + r.h * 0.46 + 22);
    }

    // 4. Flat Matte Top Badge (e.g. 卖在最高点)
    const nextBanners: FloatingBanner[] = [];
    const bannerY = chartTop + (news ? 64 : 8);
    for (const b of this.banners) {
      const age = nowMs - b.createdAt;
      if (age >= b.duration) continue;
      nextBanners.push(b);
      const t = age / b.duration;
      const alpha = t < 0.12 ? t / 0.12 : t > 0.78 ? (1 - t) / 0.22 : 1;

      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.font = `600 11.5px ${FONT}`;
      const tw = ctx.measureText(b.text).width + 28;
      const px = (w - tw) / 2;
      roundRect(ctx, px, bannerY, tw, 24, 4);
      if (b.variant === 'gold') {
        ctx.fillStyle = C.gold;
        ctx.fill();
        ctx.fillStyle = C.bg;
      } else {
        ctx.fillStyle = C.surface2;
        ctx.fill();
        ctx.strokeStyle = b.variant === 'red' ? 'rgba(224, 90, 90, 0.32)' : 'rgba(77, 190, 148, 0.32)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = b.variant === 'red' ? C.redBright : C.greenBright;
      }
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(b.text, w / 2, bannerY + 12.5);
      ctx.restore();
    }
    this.banners = nextBanners;

    // 5. Borderless Typographic Floating Callouts (matching original GIF)
    const nextCallouts: FloatingCallout[] = [];
    let calloutY = chartTop + this.layout.chartRect.h * 0.56;
    const calloutX = w * 0.57 + 14;
    for (const c of this.callouts) {
      const age = nowMs - c.createdAt;
      if (age >= c.duration) continue;
      nextCallouts.push(c);
      const t = age / c.duration;
      const alpha = t < 0.12 ? t / 0.12 : t > 0.72 ? (1 - t) / 0.28 : 1;
      const lift = t * 12;

      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(8, 10, 12, 0.92)';
      ctx.shadowBlur = 10;

      if (c.eyebrow) {
        ctx.font = `500 11px ${FONT}`;
        ctx.fillStyle = C.muted;
        ctx.fillText(c.eyebrow, calloutX, calloutY - 16 - lift);
      }

      const fontSize = c.size === 'xl' ? 26 : c.size === 'lg' ? 22 : 17;
      ctx.font = `700 ${fontSize}px ${FONT}`;
      ctx.fillStyle =
        c.variant === 'gold'
          ? C.gold
          : c.variant === 'red'
            ? C.redBright
            : c.variant === 'green'
              ? C.greenBright
              : C.white;
      ctx.fillText(c.value, calloutX, calloutY + 3 - lift);
      ctx.restore();
      calloutY += 42;
    }
    this.callouts = nextCallouts;
  }

  private drawBottomStage(ctx: CanvasRenderingContext2D): void {
    const { width: w, holdBtnCenter: hb } = this.layout;
    const hud = this.hud;
    const mode = hud?.mode ?? 'demo';
    const holding = Boolean(hud?.holding);
    const leverage = hud?.leverage ?? 1;
    const lockRem = hud?.lockRemaining ?? 0;
    const lockTotal = hud?.lockTotal ?? 0.9;
    const sellQueued = Boolean(hud?.sellQueued);
    const pendingSell = hud?.pendingSell ?? null;
    const isLimitDown = pendingSell?.mode === 'limit_down';
    const isMatching = Boolean(pendingSell && !isLimitDown);
    const isOvernightHalted = (hud?.overnightPauseRemaining ?? 0) > 0;
    const canAdjustLeverage = holding && !sellQueued && !pendingSell && !isOvernightHalted;

    // 1. Minimal 1px Vertical Leverage Rail ABOVE button (ONLY while swiping up or leveraged)
    if (canAdjustLeverage && (this.holdCurrentDy > 10 || leverage > 1)) {
      this.drawMinimalLeverageRail(ctx, hb.x, hb.y - hb.r - 16, leverage);
    }

    // 2. Pure Matte 94px Solid Hold Circle (ZERO gradients, ZERO heavy glow)
    ctx.save();
    const scale = holding && !sellQueued && !pendingSell ? 0.96 : 1;
    const r = hb.r * scale;

    let fillColor = C.btnIdle;
    let strokeColor: string | null = 'rgba(255, 255, 255, 0.06)';
    if (isOvernightHalted) {
      fillColor = '#171B21';
      strokeColor = C.border;
    } else if (isLimitDown) {
      fillColor = C.btnLimitDown;
      strokeColor = 'rgba(224, 90, 90, 0.35)';
    } else if (sellQueued) {
      fillColor = '#242018';
      strokeColor = 'rgba(216, 184, 106, 0.42)';
    } else if (isMatching) {
      fillColor = '#232830';
      strokeColor = 'rgba(255, 255, 255, 0.12)';
    } else if (holding) {
      fillColor = hud?.holdingProfit ? C.red : C.green;
      strokeColor = null;
    }

    ctx.beginPath();
    ctx.arc(hb.x, hb.y, r, 0, Math.PI * 2);
    ctx.fillStyle = fillColor;
    ctx.fill();
    if (strokeColor) {
      ctx.lineWidth = 1;
      ctx.strokeStyle = strokeColor;
      ctx.stroke();
    }

    // Hairline 2px Champagne Gold 0.9s Lock Countdown Arc hugging perimeter
    if (holding && lockRem > 0 && !pendingSell) {
      const frac = Math.max(0, Math.min(1, lockRem / lockTotal));
      const ringR = r + 5;
      ctx.beginPath();
      ctx.arc(hb.x, hb.y, ringR, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(216, 184, 106, 0.12)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(hb.x, hb.y, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
      ctx.strokeStyle = C.gold;
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // Crisp Minimal Circle Labels
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (isOvernightHalted) {
      ctx.fillStyle = C.muted;
      ctx.font = `500 15px ${FONT}`;
      ctx.fillText('休市', hb.x, hb.y - 6);
      ctx.fillStyle = C.weak;
      ctx.font = `400 11px ${FONT}`;
      ctx.fillText('竞价中', hb.x, hb.y + 12);
    } else if (isLimitDown) {
      ctx.fillStyle = C.white;
      ctx.font = `600 15px ${FONT}`;
      ctx.fillText('跌停排队', hb.x, hb.y - 6);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.font = `400 11px ${MONO}`;
      ctx.fillText(`${pendingSell!.remaining.toFixed(1)}s`, hb.x, hb.y + 12);
    } else if (isMatching) {
      ctx.fillStyle = C.white;
      ctx.font = `500 15px ${FONT}`;
      ctx.fillText('撮合中', hb.x, hb.y);
    } else if (sellQueued) {
      ctx.fillStyle = C.gold;
      ctx.font = `600 14.5px ${FONT}`;
      ctx.fillText('已挂卖单', hb.x, hb.y - 6);
      ctx.fillStyle = 'rgba(216, 184, 106, 0.75)';
      ctx.font = `400 11px ${MONO}`;
      ctx.fillText(`${lockRem.toFixed(1)}s`, hb.x, hb.y + 12);
    } else if (!holding) {
      ctx.fillStyle = C.white;
      ctx.font = `500 18px ${FONT}`;
      ctx.fillText('按住', hb.x, hb.y - 7);
      ctx.fillStyle = C.muted;
      ctx.font = `400 11px ${FONT}`;
      ctx.fillText('买入', hb.x, hb.y + 13);
    } else {
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `600 15px ${FONT}`;
      ctx.fillText(leverage > 1 ? `持仓中 · ${leverage}x` : '持仓中', hb.x, hb.y + 0.5);
    }
    ctx.restore();

    this.addHitBox(
      'btn-hold',
      { x: hb.x - hb.r, y: hb.y - hb.r, w: hb.r * 2, h: hb.r * 2 },
      () => {},
    );

    // 3. Ultra-minimal below-button micro text (4 chars while holding, 8 chars only in demo, blank during round idle)
    const hintText =
      holding && !sellQueued && !pendingSell
        ? '松手卖出'
        : mode === 'demo'
          ? '按住买入 · 松手卖出'
          : '';
    if (hintText) {
      ctx.fillStyle = C.weak;
      ctx.font = `400 11px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(hintText, w / 2, hb.y + hb.r + 12);
    }
  }

  private drawMinimalLeverageRail(
    ctx: CanvasRenderingContext2D,
    cx: number,
    bottomY: number,
    leverage: 1 | 3 | 5,
  ): void {
    const railH = 68;
    const topY = bottomY - railH;

    ctx.save();
    // Single 1px vertical hairline
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, topY + 6);
    ctx.lineTo(cx, bottomY - 6);
    ctx.stroke();

    const tiers: Array<{ t: 1 | 3 | 5; y: number; label: string }> = [
      { t: 5, y: topY, label: '5x' },
      { t: 3, y: topY + railH * 0.5, label: '3x' },
      { t: 1, y: bottomY, label: '1x' },
    ];

    for (const item of tiers) {
      const active = leverage === item.t;
      // Clear small mask behind label on the hairline
      ctx.fillStyle = C.bg;
      ctx.fillRect(cx - 18, item.y - 8, 36, 16);

      if (active) {
        ctx.beginPath();
        ctx.arc(cx - 12, item.y, 2.2, 0, Math.PI * 2);
        ctx.fillStyle = C.gold;
        ctx.fill();
      }

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `${active ? '700' : '500'} 11.5px ${MONO}`;
      ctx.fillStyle = active ? C.white : C.weak;
      ctx.fillText(item.label, cx + (active ? 3 : 0), item.y + 0.5);
    }
    ctx.restore();
  }

  // ---- Modals & Bottom Sheet ----

  private drawModal(ctx: CanvasRenderingContext2D): void {
    const { width: w, height: h } = this.layout;
    ctx.fillStyle = 'rgba(4, 6, 8, 0.74)';
    ctx.fillRect(0, 0, w, h);

    if (!this.modal) return;
    if (this.modal.kind === 'mode-sheet') {
      this.drawModeSheet(ctx);
    } else if (this.modal.kind === 'rewind') {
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
      );
    }
  }

  private drawModeSheet(ctx: CanvasRenderingContext2D): void {
    const { width: w, height: h, safeBottom } = this.layout;
    const sheetH = 428 + safeBottom;
    const sy = h - sheetH;

    // Backdrop tap to dismiss
    this.addHitBox('mode-sheet-backdrop', { x: 0, y: 0, w, h: sy }, () => this.closeModal());

    topRoundRect(ctx, 0, sy, w, sheetH, 18);
    ctx.fillStyle = C.surface;
    ctx.fill();
    ctx.strokeStyle = C.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    // Grab handle
    roundRect(ctx, (w - 32) / 2, sy + 10, 32, 3, 1.5);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fill();

    const padX = 22;
    const innerW = w - padX * 2;
    let y = sy + 28;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = C.weak;
    ctx.font = `500 11px ${FONT}`;
    ctx.fillText('模式选择', padX, y);
    y += 22;

    const currentMode = this.hud?.playMode ?? 'real';
    const dailyDone = Boolean(this.hud?.dailyCompletedToday);
    const modes: Array<{ id: PlayMode; title: string; desc: string; flag?: string }> = [
      { id: 'real', title: '真实K线', desc: '120 日真实历史原生日 K 盲测' },
      {
        id: 'daily-real',
        title: '每日真盘',
        desc: '全网同盘每日一题 · 对比躺平死拿',
        flag: dailyDone ? '今日已完成' : undefined,
      },
      { id: 'history', title: '历史剧本', desc: '14 段金融史名场面与盘中突发快讯' },
      { id: 'classic', title: '经典随机', desc: '随机妖股盘口 · 隔夜跳空与插针洗盘' },
    ];

    const rowH = 56;
    modes.forEach((m, idx) => {
      const active = currentMode === m.id;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = active ? C.white : C.muted;
      ctx.font = `${active ? '600' : '500'} 15px ${FONT}`;
      ctx.fillText(m.title, padX, y + 10);

      if (m.flag) {
        const titleW = ctx.measureText(m.title).width;
        ctx.fillStyle = C.green;
        ctx.font = `500 11px ${FONT}`;
        ctx.fillText(m.flag, padX + titleW + 8, y + 13);
      }

      ctx.fillStyle = C.weak;
      ctx.font = `400 11.5px ${FONT}`;
      ctx.fillText(m.desc, padX, y + 32);

      if (active) {
        drawCheckIcon(ctx, w - padX - 8, y + rowH / 2, C.white);
      }

      this.addHitBox(`mode-${m.id}`, { x: padX, y, w: innerW, h: rowH }, () => {
        this.closeModal();
        this.actions.onSelectMode(m.id);
      });

      y += rowH;
      if (idx < modes.length - 1) {
        drawRule(ctx, padX, y, innerW);
      }
    });

    // Divider to Optional Round Buffs (cleanly tucked inside Mode Sheet, off the main screen)
    y += 10;
    drawRule(ctx, padX, y, innerW);
    y += 16;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = C.weak;
    ctx.font = `500 11px ${FONT}`;
    ctx.fillText('本局可选增益 · 激励视频解锁', padX, y);
    y += 22;

    const armed = this.game ? this.game.getArmedBuffs() : { feeFree: false, liqShield: false };
    const buffs: Array<{ id: 'feeFree' | 'liqShield'; title: string; desc: string; active: boolean }> = [
      { id: 'feeFree', title: '免佣券', desc: '本局买卖零手续费', active: armed.feeFree },
      { id: 'liqShield', title: '强平护盾', desc: '抵挡一次爆仓，保住 15% 残血', active: armed.liqShield },
    ];

    const buffRowH = 48;
    buffs.forEach((b, idx) => {
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = C.white;
      ctx.font = `500 14px ${FONT}`;
      ctx.fillText(b.title, padX, y + 6);

      ctx.fillStyle = C.weak;
      ctx.font = `400 11.5px ${FONT}`;
      ctx.fillText(b.desc, padX, y + 26);

      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = b.active ? C.green : C.gold;
      ctx.font = `500 12.5px ${FONT}`;
      ctx.fillText(b.active ? '已装备' : '领取', w - padX, y + buffRowH / 2);

      this.addHitBox(`buff-${b.id}`, { x: padX, y, w: innerW, h: buffRowH }, () => {
        this.closeModal();
        this.actions.onArmBuff(b.id);
      });

      y += buffRowH;
      if (idx === 0) drawRule(ctx, padX, y, innerW);
    });
  }

  private drawRewindModal(ctx: CanvasRenderingContext2D, remainingSec: number): void {
    const { width: w, height: h } = this.layout;
    const cardW = Math.min(336, w - 36);
    const cardH = 248;
    const cx = (w - cardW) / 2;
    const cy = (h - cardH) / 2;

    roundRect(ctx, cx, cy, cardW, cardH, 16);
    ctx.fillStyle = C.surface;
    ctx.fill();
    ctx.strokeStyle = C.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    const padX = 24;
    const innerW = cardW - padX * 2;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = C.redBright;
    ctx.font = `700 22px ${FONT}`;
    ctx.fillText('已爆仓', w / 2, cy + 26);

    ctx.fillStyle = C.muted;
    ctx.font = `400 12.5px ${FONT}`;
    ctx.fillText('净值归零 · 可回溯至 5 秒前重新抉择', w / 2, cy + 58, innerW);

    // 2px Champagne Gold Countdown Hairline
    const barX = cx + padX;
    const barY = cy + 96;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fillRect(barX, barY, innerW, 2);

    const frac = Math.max(0, Math.min(1, remainingSec / REWIND_DECISION_SEC));
    ctx.fillStyle = C.gold;
    ctx.fillRect(barX, barY, innerW * frac, 2);

    ctx.fillStyle = C.weak;
    ctx.font = `500 11px ${MONO}`;
    ctx.fillText(`${remainingSec.toFixed(1)}s`, w / 2, barY + 10);

    // Matte Champagne Gold Primary CTA
    const btn1 = { x: cx + padX, y: cy + 136, w: innerW, h: 44 };
    roundRect(ctx, btn1.x, btn1.y, btn1.w, btn1.h, 10);
    ctx.fillStyle = C.gold;
    ctx.fill();
    ctx.fillStyle = C.bg;
    ctx.font = `600 14px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.fillText('看广告倒流 5 秒', w / 2, btn1.y + btn1.h / 2 + 0.5);
    this.addHitBox('btn-rewind-watch', btn1, () => this.actions.onAcceptRewind());

    // Weak Gray Text Button
    const btn2 = { x: cx + padX, y: cy + 192, w: innerW, h: 36 };
    ctx.fillStyle = C.muted;
    ctx.font = `500 13px ${FONT}`;
    ctx.fillText('认亏结算', w / 2, btn2.y + btn2.h / 2 + 0.5);
    this.addHitBox('btn-rewind-decline', btn2, () => this.actions.onDeclineRewind());
  }

  private drawDailyRetryModal(ctx: CanvasRenderingContext2D): void {
    const { width: w, height: h } = this.layout;
    const cardW = Math.min(336, w - 36);
    const cardH = 264;
    const cx = (w - cardW) / 2;
    const cy = (h - cardH) / 2;
    const padX = 24;
    const innerW = cardW - padX * 2;

    const today = getTodayDateKey();
    const rec = HoldAllInGame.loadHistory().dailyRealRecords[today];

    roundRect(ctx, cx, cy, cardW, cardH, 16);
    ctx.fillStyle = C.surface;
    ctx.fill();
    ctx.strokeStyle = C.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = C.weak;
    ctx.font = `500 11px ${MONO}`;
    ctx.fillText(`每日真盘 #${today}`, w / 2, cy + 22);

    ctx.fillStyle = C.white;
    ctx.font = `700 19px ${FONT}`;
    ctx.fillText('今日免费次数已用完', w / 2, cy + 44);

    const bestLine = rec
      ? `今日最高 ${formatSignedPct(rec.bestReturnPct)} · ${formatYuan(rec.bestEquity)}`
      : '再次挑战今日同盘真 K';
    ctx.fillStyle = C.muted;
    ctx.font = `400 12px ${FONT}`;
    ctx.fillText(bestLine, w / 2, cy + 74, innerW);

    const btnAd = { x: cx + padX, y: cy + 112, w: innerW, h: 42 };
    roundRect(ctx, btnAd.x, btnAd.y, btnAd.w, btnAd.h, 10);
    ctx.fillStyle = C.white;
    ctx.fill();
    ctx.fillStyle = C.bg;
    ctx.font = `600 13.5px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.fillText('看激励视频 · 再战一次', w / 2, btnAd.y + 21.5);
    this.addHitBox('btn-daily-retry-ad', btnAd, () => this.actions.onDailyRetryWatchAd());

    const btnShare = { x: cx + padX, y: cy + 164, w: innerW, h: 40 };
    roundRect(ctx, btnShare.x, btnShare.y, btnShare.w, btnShare.h, 10);
    ctx.fillStyle = C.surface2;
    ctx.fill();
    ctx.strokeStyle = C.border;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = C.white;
    ctx.font = `500 13px ${FONT}`;
    ctx.fillText('转发群聊 · 免费再战', w / 2, btnShare.y + 20.5);
    this.addHitBox('btn-daily-retry-share', btnShare, () => this.actions.onDailyRetryShare());

    const btnCancel = { x: cx + padX, y: cy + 214, w: innerW, h: 34 };
    ctx.fillStyle = C.weak;
    ctx.font = `500 12.5px ${FONT}`;
    ctx.fillText('暂不再战', w / 2, btnCancel.y + 17);
    this.addHitBox('btn-daily-retry-cancel', btnCancel, () => this.closeModal());
  }

  private drawResultModal(
    ctx: CanvasRenderingContext2D,
    summary: RoundSummary,
    scrollY: number,
  ): void {
    const { width: w, height: h, statusBarHeight, safeBottom } = this.layout;
    const cardW = Math.min(356, w - 28);
    const maxCardH = h - statusBarHeight - safeBottom - 44;
    const cardH = Math.min(488, maxCardH);
    const cx = (w - cardW) / 2;
    const cy = statusBarHeight + (h - statusBarHeight - safeBottom - cardH) / 2;

    // Single Matte Surface (#111418, 1px hairline border, ZERO nested boxes)
    roundRect(ctx, cx, cy, cardW, cardH, 16);
    ctx.fillStyle = C.surface;
    ctx.fill();
    ctx.strokeStyle = C.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.save();
    roundRect(ctx, cx + 1, cy + 1, cardW - 2, cardH - 2, 15);
    ctx.clip();

    const padX = 22;
    const innerW = cardW - padX * 2;
    let y = cy + 22 - scrollY;
    const isReal = Boolean(summary.realSymbol && summary.realName);

    // 1. Top Metadata Row + Minimal Close X
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = C.weak;
    ctx.font = `400 11px ${FONT}`;
    const metaLeft = isReal
      ? `${formatDateDot(summary.realStartDate)} – ${formatDateDot(summary.realEndDate)} · ${summary.realMarket ?? ''}`
      : summary.scenarioTitle
        ? '历史剧本揭晓'
        : '经典随机盘口';
    ctx.fillText(metaLeft, cx + padX, y, innerW - 70);

    drawCloseIcon(ctx, cx + cardW - 24, y + 6, 5.5, C.weak);
    this.addHitBox(
      'btn-result-close',
      { x: cx + cardW - 42, y: y - 8, w: 34, h: 30 },
      () => this.closeModal(),
    );

    y += 20;

    // 2. Crisp Subject Title
    ctx.textAlign = 'left';
    ctx.fillStyle = C.white;
    ctx.font = `700 20px ${FONT}`;
    const subjectTitle = isReal
      ? summary.realName ?? ''
      : summary.scenarioTitle ?? summary.personaTitle;
    ctx.fillText(subjectTitle, cx + padX, y, innerW - (isReal ? 90 : 0));

    if (isReal && summary.realSymbol) {
      const titleW = Math.min(innerW - 90, ctx.measureText(subjectTitle).width);
      ctx.fillStyle = C.muted;
      ctx.font = `400 12px ${MONO}`;
      ctx.fillText(summary.realSymbol, cx + padX + titleW + 8, y + 7);
    }

    y += 42;

    // 3. Center Hero Return (42px Bold) + Sub-line
    const isProfit = summary.totalPnl >= 0;
    const heroColor = summary.liquidated ? C.redBright : isProfit ? C.redBright : C.greenBright;

    ctx.textAlign = 'center';
    ctx.fillStyle = heroColor;
    ctx.font = `700 42px ${FONT}`;
    ctx.fillText(formatSignedPct(summary.totalReturnPct), w / 2, y);
    y += 50;

    const prefix = summary.liquidated ? '强平归零 · ' : summary.isRevived ? '复活局 · ' : '';
    ctx.fillStyle = C.muted;
    ctx.font = `500 12.5px ${FONT}`;
    ctx.fillText(
      `${prefix}总资产 ${formatYuan(summary.finalEquity)} · ${summary.personaTitle}`,
      w / 2,
      y,
      innerW,
    );
    y += 28;

    drawRule(ctx, cx + padX, y, innerW);
    y += 18;

    // 4. Borderless Comparison Columns (2-col normal, 3-col Group PK)
    const bhRet = summary.buyHoldReturnPct;
    const bhColor = bhRet >= 0 ? C.redBright : C.greenBright;

    if (this.activeChallenge) {
      const pk = this.activeChallenge;
      const outcome = evaluatePkOutcome(summary, pk);
      const colW = innerW / 3;
      const cols = [
        { label: '你的操作', val: formatSignedPct(summary.totalReturnPct), color: heroColor },
        { label: '群友', val: formatSignedPct(pk.challengerRet), color: C.gold },
        { label: '开局躺平', val: formatSignedPct(bhRet), color: bhColor },
      ];
      cols.forEach((col, i) => {
        const colCx = cx + padX + colW * (i + 0.5);
        ctx.textAlign = 'center';
        ctx.fillStyle = C.weak;
        ctx.font = `400 11px ${FONT}`;
        ctx.fillText(col.label, colCx, y);
        ctx.fillStyle = col.color;
        ctx.font = `700 18px ${FONT}`;
        ctx.fillText(col.val, colCx, y + 18);
      });
      y += 48;
      ctx.textAlign = 'center';
      ctx.fillStyle = outcome.status === 'win' ? C.gold : outcome.status === 'lose' ? C.greenBright : C.muted;
      ctx.font = `500 12px ${FONT}`;
      ctx.fillText(outcome.badgeText, w / 2, y, innerW);
      y += 24;
    } else {
      const verdict = getBuyHoldVerdict(summary);
      const leftCx = cx + padX + innerW * 0.25;
      const rightCx = cx + padX + innerW * 0.75;

      // Subtle center vertical hairline
      ctx.strokeStyle = C.divider;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(w / 2, y + 4);
      ctx.lineTo(w / 2, y + 36);
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.fillStyle = C.weak;
      ctx.font = `400 11px ${FONT}`;
      ctx.fillText('你的操作', leftCx, y);
      ctx.fillStyle = heroColor;
      ctx.font = `700 20px ${FONT}`;
      ctx.fillText(formatSignedPct(summary.totalReturnPct), leftCx, y + 17);

      ctx.fillStyle = C.weak;
      ctx.font = `400 11px ${FONT}`;
      ctx.fillText('开局躺平', rightCx, y);
      ctx.fillStyle = bhColor;
      ctx.font = `700 20px ${FONT}`;
      ctx.fillText(formatSignedPct(bhRet), rightCx, y + 17);

      y += 50;
      ctx.fillStyle =
        verdict.variant === 'bear-win'
          ? C.gold
          : verdict.variant === 'win'
            ? C.redBright
            : verdict.variant === 'lose'
              ? C.greenBright
              : C.muted;
      ctx.font = `500 12px ${FONT}`;
      ctx.fillText(verdict.badgeText, w / 2, y, innerW);
      y += 24;
    }

    drawRule(ctx, cx + padX, y, innerW);
    y += 18;

    // 5. Compact Borderless 2x2 Metrics (ZERO inner boxes)
    const levTag = summary.maxLeverageUsed > 1 ? ` · ${summary.maxLeverageUsed}x` : '';
    const stats = [
      {
        label: '交易 / 胜率',
        val:
          summary.tradeCount > 0
            ? `${summary.tradeCount} 笔 · ${Math.round(summary.winRate * 100)}%${levTag}`
            : '0 笔',
        color: C.white,
      },
      {
        label: '单笔最高',
        val: summary.bestTradePct > 0 ? `+${(summary.bestTradePct * 100).toFixed(1)}%` : '--',
        color: summary.bestTradePct > 0 ? C.redBright : C.muted,
      },
      {
        label: '完美躲过',
        val: summary.maxDodgedAmount >= 500 ? formatYuan(summary.maxDodgedAmount) : '--',
        color: summary.maxDodgedAmount >= 500 ? C.gold : C.muted,
      },
      {
        label: '摩擦损耗',
        val: summary.totalRealityDrag > 0 ? `-${formatYuan(summary.totalRealityDrag)}` : '¥0',
        color: summary.totalRealityDrag > 0 ? C.white : C.muted,
      },
    ];

    const halfW = innerW / 2;
    stats.forEach((st, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const sx = cx + padX + col * halfW;
      const sy = y + row * 46;
      ctx.textAlign = 'left';
      ctx.fillStyle = C.weak;
      ctx.font = `400 11px ${FONT}`;
      ctx.fillText(st.label, sx, sy);
      ctx.fillStyle = st.color;
      ctx.font = `600 14px ${FONT}`;
      ctx.fillText(st.val, sx, sy + 16, halfW - 8);
    });
    y += 102;

    // 6. Primary Matte Solid Button: 再来一局
    const againBtn = { x: cx + padX, y, w: innerW, h: 44 };
    roundRect(ctx, againBtn.x, againBtn.y, againBtn.w, againBtn.h, 10);
    ctx.fillStyle = C.white;
    ctx.fill();
    ctx.fillStyle = C.bg;
    ctx.font = `600 14px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      summary.playMode === 'daily-real' ? '再战每日真盘' : '再来一局',
      w / 2,
      againBtn.y + 22.5,
    );
    this.addHitBox('btn-result-again', againBtn, () => this.actions.onPlayAgain());
    y += 56;

    // 7. Single Minimal Text Action Row: 保存海报 · 群里 PK · 性格诊断
    const thirdW = innerW / 3;
    const textActions: Array<{ id: string; label: string; onTap: () => void }> = [
      { id: 'btn-result-poster', label: '保存海报', onTap: () => this.actions.onSaveBattlePoster() },
      { id: 'btn-result-pk', label: '群里 PK', onTap: () => this.actions.onSharePk() },
      { id: 'btn-result-diagnosis', label: '性格诊断', onTap: () => this.openHistoryModal('diagnosis') },
    ];
    textActions.forEach((act, i) => {
      const ax = cx + padX + i * thirdW;
      ctx.fillStyle = C.muted;
      ctx.font = `500 12.5px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(act.label, ax + thirdW / 2, y + 14);
      this.addHitBox(act.id, { x: ax, y, w: thirdW, h: 28 }, act.onTap);

      if (i < 2) {
        ctx.fillStyle = C.weak;
        ctx.fillText('·', ax + thirdW, y + 14);
      }
    });

    ctx.restore();
  }

  private drawHistoryModal(
    ctx: CanvasRenderingContext2D,
    tab: 'records' | 'compendium' | 'diagnosis',
    compendiumSub: 'real' | 'history',
    scrollY: number,
  ): void {
    const { width: w, height: h, statusBarHeight, safeBottom } = this.layout;
    const cardW = Math.min(358, w - 24);
    const cardH = Math.min(640, h - statusBarHeight - safeBottom - 36);
    const cx = (w - cardW) / 2;
    const cy = statusBarHeight + (h - statusBarHeight - safeBottom - cardH) / 2;

    roundRect(ctx, cx, cy, cardW, cardH, 16);
    ctx.fillStyle = C.surface;
    ctx.fill();
    ctx.strokeStyle = C.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    const padX = 20;
    const innerW = cardW - padX * 2;

    // Header
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = C.white;
    ctx.font = `600 16px ${FONT}`;
    ctx.fillText('交易档案', cx + padX, cy + 28);

    drawCloseIcon(ctx, cx + cardW - 26, cy + 28, 6, C.muted);
    this.addHitBox(
      'btn-history-close',
      { x: cx + cardW - 44, y: cy + 12, w: 34, h: 32 },
      () => this.closeModal(),
    );

    // Minimal Underline Tabs (NO heavy pill background)
    const tabY = cy + 52;
    const tabH = 34;
    drawRule(ctx, cx + padX, tabY + tabH, innerW);

    const tabs: Array<{ id: 'records' | 'compendium' | 'diagnosis'; label: string }> = [
      { id: 'records', label: '战绩' },
      { id: 'compendium', label: '图鉴' },
      { id: 'diagnosis', label: '性格诊断' },
    ];
    let tabCursorX = cx + padX;
    for (const t of tabs) {
      const active = tab === t.id;
      ctx.font = `${active ? '600' : '500'} 13.5px ${FONT}`;
      const tw = ctx.measureText(t.label).width;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = active ? C.white : C.muted;
      ctx.fillText(t.label, tabCursorX, tabY + 14);

      if (active) {
        ctx.fillStyle = C.white;
        ctx.fillRect(tabCursorX, tabY + tabH - 1.5, tw, 2);
      }

      this.addHitBox(`tab-${t.id}`, { x: tabCursorX - 6, y: tabY, w: tw + 16, h: tabH }, () => {
        if (this.modal?.kind === 'history') {
          this.modal.tab = t.id;
          this.modal.scrollY = 0;
        }
      });
      tabCursorX += tw + 24;
    }

    // Content Viewport
    const contentTop = tabY + tabH + 14;
    const contentH = cardH - (contentTop - cy) - 16;
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx + padX, contentTop, innerW, contentH);
    ctx.clip();

    if (tab === 'records') {
      this.drawHistoryRecordsTab(ctx, cx + padX, contentTop - scrollY, innerW);
    } else if (tab === 'compendium') {
      this.drawCompendiumTab(ctx, cx + padX, contentTop - scrollY, innerW, compendiumSub);
    } else {
      this.drawDiagnosisTab(ctx, cx + padX, contentTop - scrollY, innerW, DiagnosisManager.buildReport());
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

    const beatRate =
      store.realRoundsCount > 0
        ? `${Math.round((store.realBeatBuyHoldCount / store.realRoundsCount) * 100)}%`
        : '--';
    const kpis = [
      { label: '历史最高', val: formatYuan(store.bestEquity), color: C.white },
      { label: '累计局数', val: `${store.totalRounds} 局`, color: C.white },
      { label: '跑赢躺平', val: beatRate, color: C.gold },
    ];
    kpis.forEach((k, i) => {
      const kx = x + (w / 3) * i;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = C.weak;
      ctx.font = `400 11px ${FONT}`;
      ctx.fillText(k.label, kx, y);
      ctx.fillStyle = k.color;
      ctx.font = `700 15px ${FONT}`;
      ctx.fillText(k.val, kx, y + 17);
    });
    y += 46;
    drawRule(ctx, x, y, w);
    y += 8;

    if (store.records.length === 0) {
      ctx.textAlign = 'center';
      ctx.fillStyle = C.weak;
      ctx.font = `400 12.5px ${FONT}`;
      ctx.fillText('暂无对局记录，按住底部按钮开一局。', x + w / 2, y + 40);
      return;
    }

    for (const r of store.records.slice(0, 15)) {
      const rh = 54;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const title = r.realName
        ? `${r.realName} (${r.realSymbol})`
        : r.scenarioTitle ?? '经典随机盘口';
      ctx.fillStyle = C.white;
      ctx.font = `600 13.5px ${FONT}`;
      ctx.fillText(title, x, y + 8, w - 98);

      ctx.fillStyle = C.muted;
      ctx.font = `400 11px ${FONT}`;
      ctx.fillText(
        `${r.personaTitle} · ${r.tradeCount}笔 · 躺平 ${formatSignedPct(r.buyHoldReturnPct)}`,
        x,
        y + 29,
        w - 98,
      );

      ctx.textAlign = 'right';
      ctx.fillStyle = r.liquidated ? C.redBright : r.totalPnl >= 0 ? C.redBright : C.greenBright;
      ctx.font = `700 14.5px ${FONT}`;
      ctx.fillText(formatSignedPct(r.totalReturnPct), x + w, y + 8);

      ctx.fillStyle = C.weak;
      ctx.font = `400 11px ${MONO}`;
      ctx.fillText(formatYuan(r.finalEquity), x + w, y + 29);

      y += rh;
      drawRule(ctx, x, y, w);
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

    const realLabel = `真实K线 ${store.unlockedRealSliceIds.length}/${REAL_MARKET_SLICES.length}`;
    const histLabel = `历史剧本 ${store.unlockedScenarioIds.length}/${HISTORICAL_SCENARIOS.length}`;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `${sub === 'real' ? '600' : '400'} 12.5px ${FONT}`;
    ctx.fillStyle = sub === 'real' ? C.white : C.weak;
    ctx.fillText(realLabel, x, y);
    const rw = ctx.measureText(realLabel).width;
    this.addHitBox('compendium-sub-real', { x, y: y - 4, w: rw + 8, h: 24 }, () => {
      if (this.modal?.kind === 'history') {
        this.modal.compendiumSub = 'real';
        this.modal.scrollY = 0;
      }
    });

    ctx.fillStyle = C.weak;
    ctx.fillText('·', x + rw + 10, y);

    const hx = x + rw + 22;
    ctx.font = `${sub === 'history' ? '600' : '400'} 12.5px ${FONT}`;
    ctx.fillStyle = sub === 'history' ? C.white : C.weak;
    ctx.fillText(histLabel, hx, y);
    const hw = ctx.measureText(histLabel).width;
    this.addHitBox('compendium-sub-history', { x: hx - 4, y: y - 4, w: hw + 10, h: 24 }, () => {
      if (this.modal?.kind === 'history') {
        this.modal.compendiumSub = 'history';
        this.modal.scrollY = 0;
      }
    });

    y += 28;
    drawRule(ctx, x, y, w);
    y += 4;

    if (sub === 'real') {
      const unlocked = new Set(store.unlockedRealSliceIds);
      for (const s of REAL_MARKET_SLICES) {
        const isOpen = unlocked.has(s.id);
        const rh = 50;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = isOpen ? C.white : C.weak;
        ctx.font = `${isOpen ? '600' : '400'} 13px ${FONT}`;
        ctx.fillText(
          isOpen ? `${s.name} (${s.symbol})` : `未解锁 · ${s.market}标的`,
          x,
          y + 8,
          w - 72,
        );

        ctx.fillStyle = C.muted;
        ctx.font = `400 11px ${FONT}`;
        ctx.fillText(
          isOpen
            ? `${formatDateDot(s.startDate)} – ${formatDateDot(s.endDate)} · ${s.regimeLabel}`
            : `${s.regimeLabel} · 真盘盲测解锁`,
          x,
          y + 27,
          w - 72,
        );

        ctx.textAlign = 'right';
        ctx.fillStyle = isOpen ? (s.buyHoldReturnPct >= 0 ? C.redBright : C.greenBright) : C.weak;
        ctx.font = `600 13px ${MONO}`;
        ctx.fillText(isOpen ? formatSignedPct(s.buyHoldReturnPct) : '--', x + w, y + 16);

        y += rh;
        drawRule(ctx, x, y, w);
      }
    } else {
      const unlocked = new Set(store.unlockedScenarioIds);
      for (const sc of HISTORICAL_SCENARIOS) {
        const isOpen = unlocked.has(sc.id);
        const rh = 50;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = isOpen ? C.white : C.weak;
        ctx.font = `${isOpen ? '600' : '400'} 13px ${FONT}`;
        ctx.fillText(isOpen ? sc.title : `未解锁 · ${sc.eraHint}`, x, y + 8, w - 12);
        ctx.fillStyle = C.muted;
        ctx.font = `400 11px ${FONT}`;
        ctx.fillText(isOpen ? sc.sharpComment : sc.summaryTag, x, y + 27, w - 12);
        y += rh;
        drawRule(ctx, x, y, w);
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

    // 1. Borderless Archetype Header + Disposition Effect Line
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = C.weak;
    ctx.font = `400 11px ${FONT}`;
    ctx.fillText(
      report.realRounds > 0
        ? `基于 ${report.realRounds} 局真实日 K · ${report.totalTrades} 笔实盘成交`
        : '完成真实 K 线盲测自动生成画像',
      x,
      y,
    );
    y += 18;

    ctx.fillStyle = C.white;
    ctx.font = `700 22px ${FONT}`;
    ctx.fillText(
      report.coreUnlocked || report.deepUnlocked ? report.archetypeTitle : '待测交易员',
      x,
      y,
    );
    y += 32;

    // Left 2px champagne gold accent bar + disposition summary
    ctx.font = `400 12px ${FONT}`;
    const dispText = report.deepUnlocked ? report.dispositionSummary : report.archetypeTagline;
    const dispLines = wrapLines(ctx, dispText, w - 14, 2);
    const barH = Math.max(18, dispLines.length * 17 - 3);
    ctx.fillStyle = C.gold;
    ctx.fillRect(x, y + 2, 2, barH);
    ctx.fillStyle = C.muted;
    dispLines.forEach((l, i) => ctx.fillText(l, x + 10, y + i * 17));
    y += dispLines.length * 17 + 16;

    drawRule(ctx, x, y, w);
    y += 16;

    // 2. Five-Dimension Ultra-Thin 3px Matte Bars (monochrome / gold / muted coral)
    const lockedDims = !report.coreUnlocked && !report.deepUnlocked;
    for (const dim of report.dimensions) {
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = lockedDims ? C.weak : C.white;
      ctx.font = `500 12.5px ${FONT}`;
      ctx.fillText(dim.label, x, y);

      const lw = ctx.measureText(dim.label).width;
      ctx.fillStyle = C.weak;
      ctx.font = `400 11px ${FONT}`;
      ctx.fillText(lockedDims ? '待解锁' : dim.note, x + lw + 8, y + 1);

      ctx.textAlign = 'right';
      ctx.fillStyle = lockedDims ? C.weak : dim.color;
      ctx.font = `600 12.5px ${MONO}`;
      ctx.fillText(lockedDims ? '--' : String(dim.score), x + w, y);

      const trackY = y + 20;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fillRect(x, trackY, w, 3);
      if (!lockedDims) {
        ctx.fillStyle = dim.color;
        ctx.fillRect(x, trackY, Math.max(4, (w * dim.score) / 100), 3);
      }
      y += 36;
    }

    y += 4;
    drawRule(ctx, x, y, w);
    y += 16;

    // 3. Deep Behavioral Summary OR Clean Ad-Unlock Row
    if (report.deepUnlocked) {
      ctx.textAlign = 'left';
      ctx.fillStyle = C.muted;
      ctx.font = `400 11.5px ${FONT}`;
      ctx.fillText(
        `跑赢躺平 ${Math.round(report.beatBuyHoldRate * 100)}% · 追高 ${Math.round(report.chaseHighRate * 100)}% · 高杠杆 ${Math.round(report.highLevRate * 100)}%`,
        x,
        y,
        w,
      );
      y += 22;
      ctx.fillStyle = C.weak;
      ctx.font = `400 11.5px ${FONT}`;
      for (const b of report.adviceBullets.slice(0, 2)) {
        const clean = b.replace(/^•\s*/, '— ');
        const lines = wrapLines(ctx, clean, w, 2);
        for (const l of lines) {
          ctx.fillText(l, x, y);
          y += 17;
        }
        y += 4;
      }
      y += 10;
    } else {
      ctx.textAlign = 'left';
      ctx.fillStyle = C.muted;
      ctx.font = `500 12px ${FONT}`;
      ctx.fillText(
        `深度处置效应与盘感建议 · 已完成 ${report.realRounds}/5 局`,
        x,
        y,
      );
      y += 24;

      if (report.canAdUnlockDeep) {
        const adBtn = { x, y, w, h: 38 };
        roundRect(ctx, adBtn.x, adBtn.y, adBtn.w, adBtn.h, 8);
        ctx.fillStyle = C.surface2;
        ctx.fill();
        ctx.strokeStyle = 'rgba(216, 184, 106, 0.35)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = C.gold;
        ctx.font = `500 12.5px ${FONT}`;
        ctx.fillText('看激励视频提前解锁深度诊断', x + w / 2, adBtn.y + 19.5);
        this.addHitBox('btn-diagnosis-unlock-ad', adBtn, () => this.actions.onUnlockDiagnosisByAd());
        y += 50;
      } else {
        ctx.fillStyle = C.weak;
        ctx.font = `400 11.5px ${FONT}`;
        ctx.fillText('完成至少 1 局真实 K 线盲测即可解锁', x, y);
        y += 26;
      }
    }

    // 4. Clean Matte Primary Button: 保存诊断海报
    const canPoster = report.realRounds >= 1;
    const pBtn = { x, y, w, h: 42 };
    roundRect(ctx, pBtn.x, pBtn.y, pBtn.w, pBtn.h, 10);
    ctx.fillStyle = canPoster ? C.white : C.surface2;
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = canPoster ? C.bg : C.weak;
    ctx.font = `600 13.5px ${FONT}`;
    ctx.fillText('保存诊断海报', x + w / 2, pBtn.y + 21.5);
    if (canPoster) {
      this.addHitBox('btn-diagnosis-poster', pBtn, () => this.actions.onSaveDiagnosisPoster());
    }
  }

  private drawSimulatedAdOverlay(ctx: CanvasRenderingContext2D, sim: SimulatedAdState): void {
    const { width: w, height: h, statusBarHeight } = this.layout;
    ctx.fillStyle = 'rgba(8, 10, 12, 0.96)';
    ctx.fillRect(0, 0, w, h);

    const topY = statusBarHeight + 16;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = C.weak;
    ctx.font = `500 11px ${FONT}`;
    ctx.fillText('模拟激励视频 · 测试模式', 20, topY + 12);

    const rem = Math.max(0, sim.durationSec - sim.elapsedSec);
    const skipBtn = { x: w - 108, y: topY, w: 88, h: 26 };
    ctx.textAlign = 'right';
    ctx.fillStyle = sim.completed ? C.greenBright : C.muted;
    ctx.font = `500 11.5px ${FONT}`;
    ctx.fillText(sim.completed ? '已完成' : `跳过 ${rem.toFixed(1)}s`, w - 20, topY + 12);
    this.addHitBox('btn-sim-ad-skip', skipBtn, () => {
      this.actions.onFinishSimulatedAd(sim.completed);
    });

    const cardW = Math.min(336, w - 36);
    const cardH = 256;
    const cx = (w - cardW) / 2;
    const cy = (h - cardH) / 2;
    const padX = 24;
    const innerW = cardW - padX * 2;

    roundRect(ctx, cx, cy, cardW, cardH, 16);
    ctx.fillStyle = C.surface;
    ctx.fill();
    ctx.strokeStyle = C.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = C.white;
    ctx.font = `700 19px ${FONT}`;
    ctx.fillText(sim.title, w / 2, cy + 28, innerW);

    ctx.fillStyle = C.muted;
    ctx.font = `400 12.5px ${FONT}`;
    const subLines = wrapLines(ctx, sim.subtitle, innerW, 2);
    subLines.forEach((l, i) => ctx.fillText(l, w / 2, cy + 62 + i * 18));

    ctx.fillStyle = C.weak;
    ctx.font = `400 11px ${FONT}`;
    ctx.fillText('测试号模拟演示 · 填入正式广告位 ID 自动切换', w / 2, cy + 114, innerW);

    // 2px progress line
    const barY = cy + 150;
    const pct = Math.max(0, Math.min(1, sim.elapsedSec / sim.durationSec));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.fillRect(cx + padX, barY, innerW, 2);
    ctx.fillStyle = sim.completed ? C.green : C.gold;
    ctx.fillRect(cx + padX, barY, innerW * pct, 2);

    // Claim button
    const claimBtn = { x: cx + padX, y: cy + 182, w: innerW, h: 44 };
    roundRect(ctx, claimBtn.x, claimBtn.y, claimBtn.w, claimBtn.h, 10);
    ctx.fillStyle = sim.completed ? C.white : C.surface2;
    ctx.fill();
    ctx.textBaseline = 'middle';
    ctx.fillStyle = sim.completed ? C.bg : C.weak;
    ctx.font = `600 14px ${FONT}`;
    ctx.fillText(
      sim.completed ? '领取奖励' : `播放中 ${rem.toFixed(1)}s`,
      w / 2,
      claimBtn.y + 22.5,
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
    const y = this.layout.capsule.bottom + 8;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.font = `500 12px ${FONT}`;
    const tw = Math.min(w - 40, ctx.measureText(this.toast.text).width + 28);
    roundRect(ctx, (w - tw) / 2, y, tw, 30, 6);
    ctx.fillStyle = 'rgba(24, 28, 34, 0.96)';
    ctx.fill();
    ctx.strokeStyle = C.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = C.white;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.toast.text, w / 2, y + 15.5, tw - 16);
    ctx.restore();
  }
}
