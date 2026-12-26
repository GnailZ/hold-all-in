import { SoundEngine } from './audio';
import { KLineChart } from './chart';
import { MonsterMarket, type MarketSnapshot } from './market';
import { platform, type Canvas2DLike } from './platform';
import {
  REAL_MARKET_SLICES,
  getDailyRealSpec,
  getRealSliceById,
  pickBlindRealSlice,
  pickDemoRealSlice,
  type RealMarketSlice,
} from './realMarket';
import {
  HISTORICAL_SCENARIOS,
  createRng,
  generateClassicNewsEvents,
  getScenarioById,
  getTodayDateKey,
  pickBlindBoxScenario,
} from './scenarios';
import type {
  ActiveNewsState,
  ActivePosition,
  CompletedTrade,
  DailyRecord,
  GameMode,
  HistoricalScenario,
  HistoryStore,
  LeverageTier,
  NewsEventSpec,
  OvernightGapMarker,
  PendingSellOrder,
  PlayMode,
  PosterRoundData,
  PostSellTracker,
  RoundSummary,
  SellOrderMode,
  TradeMarker,
} from './types';

export interface HudSnapshot {
  mode: GameMode;
  playMode: PlayMode;
  equity: number;
  initialEquity: number;
  holding: boolean;
  holdingProfit: boolean;
  leverage: LeverageTier;
  tradeCount: number;
  remainingSec: number;
  progress: number;
  clueLabel: string;
  dailyCompletedToday: boolean;
  activeNews: ActiveNewsState | null;
  // v3 real-market HUD fields
  currentDay: number;
  totalDays: number;
  preCloseWarningSec: number | null;
  overnightPauseRemaining: number;
  lockRemaining: number;
  lockTotal: number;
  sellQueued: boolean;
  pendingSell: PendingSellOrder | null;
  totalFrictionCost: number;
  totalSlippageCost: number;
  feeFreeActive: boolean;
  liqShieldRemaining: number;
  usedRewindInRound: boolean;
  awaitingRewindDecision: boolean;
}

export interface RoundBuffs {
  feeFree: boolean;
  liqShield: boolean;
}

export interface ChallengeLock {
  playMode: PlayMode;
  sliceId?: string;
  scenarioId?: string;
  seed?: number;
}

interface RewindSnapshot {
  elapsedSec: number;
  market: MarketSnapshot;
  cashEquity: number;
  currentEquity: number;
  hadOpenPosition: boolean;
  markers: TradeMarker[];
  trades: CompletedTrade[];
  nextTradeId: number;
  maxLeverageUsedInRound: LeverageTier;
  totalFrictionCost: number;
  totalSlippageCost: number;
  nextBrokerRoastTrade: number;
  overnightTradesCount: number;
  overnightNetPnl: number;
  overnightBestGapPct: number;
  overnightWorstGapPct: number;
  overnightLiquidated: boolean;
  pinbarLiquidated: boolean;
  limitDownTrapCount: number;
  knifeCatchLossCount: number;
  roundPeakReturnPct: number;
  bestSingleTradePct: number;
  triggeredNewsIds: string[];
  activeNews: ActiveNewsState | null;
  newsImpactFlash: number;
  liqShieldRemaining: number;
}

export interface GameUICallbacks {
  onHudUpdate: (hud: HudSnapshot) => void;
  onTopBanner: (text: string, variant: 'gold' | 'red' | 'green') => void;
  onCallout: (payload: {
    eyebrow?: string;
    value: string;
    variant: 'red' | 'green' | 'gold' | 'white';
    size?: 'md' | 'lg' | 'xl';
    stickyKey?: string;
  }) => void;
  onClearStickyCallouts: () => void;
  onClearAllOverlays?: () => void;
  onAtmosphere: (kind: 'surge' | 'escape' | 'crash' | 'dip' | 'liquidation', intensity: number) => void;
  onRoundEnded: (summary: RoundSummary, posterData: PosterRoundData) => void;
  /** Optional IAA rewind hook: return true to freeze liquidation and present 5s rewind offer */
  onLiquidationOfferRewind?: (info: {
    cause: 'normal' | 'overnight' | 'pinbar';
    rewindSecAvailable: number;
  }) => boolean;
}

const HISTORY_STORAGE_KEY = 'hold_all_in_history_v1';
const INITIAL_EQUITY = 100_000;
const BUST_EQUITY_THRESHOLD = 1_500;

// v3 Real-Market Friction & Execution Constants
export const BUY_FRICTION_RATE = 0.001; // 0.10% spread + commission
export const SELL_FRICTION_RATE = 0.0015; // 0.15% commission + stamp tax
export const LOCK_DURATION_SEC = 0.9; // lightweight T+1 cooldown
const MAINTENANCE_MARGIN_FACTOR = 0.9; // 10% exchange maintenance margin (3x -> -30%, 5x -> -18%)

const NEWS_IMPACT_LINGER_SEC = 1.45;
const PROFIT_MILESTONES = [5_000, 10_000, 20_000, 30_000, 50_000, 80_000, 120_000, 200_000, 350_000];
const LOSS_MILESTONES = [5_000, 10_000, 20_000, 30_000, 50_000];
const ESCAPE_TIERS = [0.05, 0.1, 0.2, 0.3, 0.4];
const SOLD_EARLY_TIERS = [0.08, 0.16, 0.28];

function formatYuanInt(val: number): string {
  return `¥${Math.round(Math.abs(val)).toLocaleString('en-US')}`;
}

function vibrate(pattern: number | number[]): void {
  platform.vibrate(pattern);
}

export interface BuyHoldVerdict {
  badgeText: string;
  comment: string;
  variant: 'win' | 'bear-win' | 'lose' | 'tie';
}

export function getBuyHoldVerdict(summary: RoundSummary): BuyHoldVerdict {
  const bh = Number.isFinite(summary.buyHoldReturnPct) ? summary.buyHoldReturnPct : 0;
  const alpha = Number.isFinite(summary.alphaPct) ? summary.alphaPct : summary.totalReturnPct - bh;
  const alphaStr = `${alpha >= 0 ? '+' : ''}${(alpha * 100).toFixed(1)}%`;

  if (alpha < -0.005) {
    let comment: string;
    if (summary.liquidated) {
      comment = '开局躺平还能剩点本金，你一顿上杠杆直接归零出局';
    } else if (summary.tradeCount >= 5 && bh >= 0.04 && summary.totalReturnPct < bh * 0.45) {
      comment = `你用 ${summary.tradeCount} 次精准操作，成功避开了所有涨幅`;
    } else if (bh >= 0) {
      comment = '一顿操作猛如虎，不如开局买完去睡觉';
    } else {
      comment = '折腾一圈比躺平亏得还多，差价全送给手续费和滑点了';
    }
    return {
      badgeText: `跑输躺平 ${alphaStr}`,
      comment,
      variant: 'lose',
    };
  }

  if (bh <= -0.15 && alpha >= 0.1) {
    return {
      badgeText: `熊市逃生！跑赢躺平 ${alphaStr}`,
      comment: '大盘腰斩你全身而退，活下来就是顶级操盘手',
      variant: 'bear-win',
    };
  }

  if (alpha >= 0.005) {
    return {
      badgeText: `跑赢躺平 ${alphaStr}`,
      comment: '真·择时大师！在真实噪音里硬生生抠出了超额 Alpha',
      variant: 'win',
    };
  }

  return {
    badgeText: `与躺平基本打平 (${alphaStr})`,
    comment: '折腾一圈回到死拿原点，至少在真实波动里稳住了心态',
    variant: 'tie',
  };
}

export class HoldAllInGame {
  public readonly market: MonsterMarket;
  public readonly chart: KLineChart;
  public readonly sound: SoundEngine;

  private ui: GameUICallbacks;
  private mode: GameMode = 'demo';
  private playMode: PlayMode = 'real';

  // Active scenario / real slice & deterministic daily challenge state
  private activeScenario: HistoricalScenario | null = null;
  private activeRealSlice: RealMarketSlice | null = null;
  private demoRealSlice: RealMarketSlice | null = null;
  private lastScenarioId: string | undefined = undefined;
  private lastRealSliceId: string | undefined = undefined;
  private dailyDateKey: string | null = null;
  private activeSeed: number | null = null;

  // Breaking news state
  private newsQueue: NewsEventSpec[] = [];
  private triggeredNewsIds = new Set<string>();
  private activeNews: ActiveNewsState | null = null;
  private newsImpactFlash = 0;

  // Financial state
  private cashEquity = INITIAL_EQUITY;
  private currentEquity = INITIAL_EQUITY;
  private position: ActivePosition | null = null;
  private postSell: PostSellTracker | null = null;
  private markers: TradeMarker[] = [];
  private trades: CompletedTrade[] = [];
  private nextTradeId = 1;
  private maxLeverageUsedInRound: LeverageTier = 1;

  // v3 Reality-Drag & Event Tracking
  private totalFrictionCost = 0;
  private totalSlippageCost = 0;
  private nextBrokerRoastTrade = 8;
  private overnightTradesCount = 0;
  private overnightNetPnl = 0;
  private overnightBestGapPct = 0;
  private overnightWorstGapPct = 0;
  private overnightLiquidated = false;
  private pinbarLiquidated = false;
  private limitDownTrapCount = 0;
  private knifeCatchLossCount = 0;
  private liquidationWatchTimer = 0;
  private pendingPinbarRoastShown = false;

  // High-water tracking
  private roundPeakReturnPct = 0.08;
  private bestSingleTradePct = 0.04;
  private lastPeakCalloutMs = 0;

  // Last round summary & poster snapshot (in memory)
  public lastSummary: RoundSummary | null = null;
  public lastPosterData: PosterRoundData | null = null;

  // Mini Game IAA buffs, 5s rewind ring buffer & group PK challenge lock
  private feeFreeArmed = false;
  private liqShieldArmed = false;
  private feeFreeActive = false;
  private liqShieldRemaining = 0;
  private usedLiqShieldInRound = false;
  private usedRewindInRound = false;
  private awaitingRewindDecision = false;
  private roundElapsedSec = 0;
  private nextSnapshotSec = 0;
  private rewindSnapshots: RewindSnapshot[] = [];
  private challengeLock: ChallengeLock | null = null;

  // Loop
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private isPaused = false;

  constructor(canvas: Canvas2DLike, ui: GameUICallbacks, opts?: { managedChart?: boolean }) {
    this.ui = ui;
    this.sound = new SoundEngine();
    this.chart = new KLineChart(canvas, { managed: opts?.managedChart });

    this.prepareScenarioForMode('real');
    this.market = new MonsterMarket(true, {
      scenario: this.activeScenario,
      realSlice: this.activeRealSlice,
      demoRealSlice: this.demoRealSlice,
      seed: this.activeSeed,
      newsEvents: this.newsQueue,
    });
    this.emitHud();
  }

  private prepareScenarioForMode(playMode: PlayMode, forcedId?: string): void {
    this.playMode = playMode;
    const lock =
      !forcedId && this.challengeLock && this.challengeLock.playMode === playMode
        ? this.challengeLock
        : null;

    if (playMode === 'daily-real') {
      const daily = getDailyRealSpec(getTodayDateKey());
      this.dailyDateKey = daily.dateKey;
      const lockedSlice = lock?.sliceId ? getRealSliceById(lock.sliceId) : undefined;
      this.activeSeed = lock?.seed ?? daily.seed;
      this.activeRealSlice = lockedSlice ?? daily.slice;
      this.demoRealSlice = pickDemoRealSlice(this.activeRealSlice.id);
      this.activeScenario = null;
      this.newsQueue = [];
    } else if (playMode === 'real') {
      const store = HoldAllInGame.loadHistory();
      const targetId = forcedId ?? lock?.sliceId;
      const forced = targetId ? getRealSliceById(targetId) : undefined;
      const picked = forced ?? pickBlindRealSlice(store.unlockedRealSliceIds, this.lastRealSliceId);
      this.dailyDateKey = null;
      this.activeSeed = lock?.seed ?? null;
      this.activeRealSlice = picked;
      this.lastRealSliceId = picked.id;
      this.demoRealSlice = pickDemoRealSlice(picked.id);
      this.activeScenario = null;
      this.newsQueue = [];
    } else if (playMode === 'history') {
      const store = HoldAllInGame.loadHistory();
      const targetId = forcedId ?? lock?.scenarioId;
      const forced = targetId ? getScenarioById(targetId) : undefined;
      const picked = forced ?? pickBlindBoxScenario(store.unlockedScenarioIds, this.lastScenarioId);
      this.dailyDateKey = null;
      this.activeSeed = lock?.seed ?? (lock ? picked.baseSeed : null);
      this.activeRealSlice = null;
      this.demoRealSlice = null;
      this.activeScenario = picked;
      this.lastScenarioId = picked.id;
      this.newsQueue = picked.newsEvents.map((n) => ({ ...n }));
    } else {
      this.dailyDateKey = null;
      const classicSeed = lock?.seed ?? Math.floor(Math.random() * 0xffffffff);
      this.activeSeed = lock?.seed ?? classicSeed;
      this.activeRealSlice = null;
      this.demoRealSlice = null;
      this.activeScenario = null;
      this.newsQueue = generateClassicNewsEvents(createRng(classicSeed));
    }
    this.triggeredNewsIds.clear();
    this.activeNews = null;
    this.newsImpactFlash = 0;
  }

  public setChallengeLock(lock: ChallengeLock | null): void {
    this.challengeLock = lock ? { ...lock } : null;
    if (lock) {
      this.resetRoundCounters();
      this.mode = 'demo';
      this.ui.onClearAllOverlays?.();
      this.ui.onClearStickyCallouts();
      this.prepareScenarioForMode(lock.playMode);
      this.market.reset(true, {
        scenario: this.activeScenario,
        realSlice: this.activeRealSlice,
        demoRealSlice: this.demoRealSlice,
        seed: this.activeSeed,
        newsEvents: this.newsQueue,
      });
      this.chart.resetAxis();
      this.emitHud();
    }
  }

  public getChallengeLock(): ChallengeLock | null {
    return this.challengeLock ? { ...this.challengeLock } : null;
  }

  public setRoundBuffs(buffs: Partial<RoundBuffs>): void {
    if (buffs.feeFree !== undefined) this.feeFreeArmed = buffs.feeFree;
    if (buffs.liqShield !== undefined) this.liqShieldArmed = buffs.liqShield;
    this.emitHud();
  }

  public getArmedBuffs(): RoundBuffs {
    return {
      feeFree: this.feeFreeArmed,
      liqShield: this.liqShieldArmed,
    };
  }

  public getActiveSeed(): number | null {
    return this.activeSeed;
  }

  public getLastRoundTrades(): CompletedTrade[] {
    return this.trades.map((t) => ({ ...t }));
  }

  public isAwaitingRewind(): boolean {
    return this.awaitingRewindDecision;
  }

  public setPlayMode(newMode: PlayMode): void {
    if (this.playMode === newMode && this.mode === 'demo') return;
    this.resetRoundCounters();
    this.mode = 'demo';
    this.ui.onClearAllOverlays?.();
    this.ui.onClearStickyCallouts();

    this.prepareScenarioForMode(newMode);
    this.market.reset(true, {
      scenario: this.activeScenario,
      realSlice: this.activeRealSlice,
      demoRealSlice: this.demoRealSlice,
      seed: this.activeSeed,
      newsEvents: this.newsQueue,
    });
    this.chart.resetAxis();
    this.emitHud();
  }

  /** Used by verification / replay tools to load a specific historical scenario cleanly */
  public selectScenarioForTesting(scenarioId: string): boolean {
    const sc = getScenarioById(scenarioId);
    if (!sc) return false;
    this.resetRoundCounters();
    this.mode = 'playing';
    this.ui.onClearAllOverlays?.();
    this.ui.onClearStickyCallouts();
    this.prepareScenarioForMode('history', scenarioId);
    this.market.reset(false, {
      scenario: this.activeScenario,
      seed: sc.baseSeed,
      newsEvents: this.newsQueue,
    });
    this.chart.resetAxis();
    this.emitHud();
    return true;
  }

  /** Used by verification / replay tools to load a specific real K-line slice cleanly */
  public selectRealSliceForTesting(sliceId: string): boolean {
    const sl = getRealSliceById(sliceId);
    if (!sl) return false;
    this.resetRoundCounters();
    this.mode = 'playing';
    this.ui.onClearAllOverlays?.();
    this.ui.onClearStickyCallouts();
    this.prepareScenarioForMode('real', sliceId);
    this.market.reset(false, {
      realSlice: this.activeRealSlice,
      seed: null,
      newsEvents: [],
    });
    this.chart.resetAxis();
    this.emitHud();
    return true;
  }

  private resetRoundCounters(): void {
    this.position = null;
    this.postSell = null;
    this.markers = [];
    this.trades = [];
    this.nextTradeId = 1;
    this.cashEquity = INITIAL_EQUITY;
    this.currentEquity = INITIAL_EQUITY;
    this.maxLeverageUsedInRound = 1;
    this.totalFrictionCost = 0;
    this.totalSlippageCost = 0;
    this.nextBrokerRoastTrade = 8;
    this.overnightTradesCount = 0;
    this.overnightNetPnl = 0;
    this.overnightBestGapPct = 0;
    this.overnightWorstGapPct = 0;
    this.overnightLiquidated = false;
    this.pinbarLiquidated = false;
    this.limitDownTrapCount = 0;
    this.knifeCatchLossCount = 0;
    this.liquidationWatchTimer = 0;
    this.pendingPinbarRoastShown = false;
    this.roundPeakReturnPct = 0.08;
    this.bestSingleTradePct = 0.04;
    this.lastPeakCalloutMs = 0;
    this.triggeredNewsIds.clear();
    this.activeNews = null;
    this.newsImpactFlash = 0;
    this.feeFreeActive = false;
    this.liqShieldRemaining = 0;
    this.usedLiqShieldInRound = false;
    this.usedRewindInRound = false;
    this.awaitingRewindDecision = false;
    this.roundElapsedSec = 0;
    this.nextSnapshotSec = 0;
    this.rewindSnapshots = [];
  }

  public getPlayMode(): PlayMode {
    return this.playMode;
  }

  public getActiveScenario(): HistoricalScenario | null {
    return this.activeScenario;
  }

  public getActiveRealSlice(): RealMarketSlice | null {
    return this.activeRealSlice;
  }

  public getActiveNews(): ActiveNewsState | null {
    return this.activeNews;
  }

  public getCurrentLeverage(): LeverageTier {
    return this.position?.leverage ?? 1;
  }

  public getLiquidationPrice(): number | null {
    return this.position?.liquidationPrice ?? null;
  }

  public getPositionSnapshot(): ActivePosition | null {
    return this.position;
  }

  public getRealityStats(): {
    totalFrictionCost: number;
    totalSlippageCost: number;
    tradeCount: number;
    equity: number;
    limitDownTrapCount: number;
    overnightTradesCount: number;
    overnightNetPnl: number;
  } {
    return {
      totalFrictionCost: this.totalFrictionCost,
      totalSlippageCost: this.totalSlippageCost,
      tradeCount: this.trades.length,
      equity: this.currentEquity,
      limitDownTrapCount: this.limitDownTrapCount,
      overnightTradesCount: this.overnightTradesCount,
      overnightNetPnl: this.overnightNetPnl,
    };
  }

  public startLoop(): void {
    if (this.rafId !== null) return;
    this.lastFrameMs = platform.now();
    const tick = (now: number) => {
      const dt = Math.min(0.06, Math.max(0.001, (now - this.lastFrameMs) / 1000));
      this.lastFrameMs = now;
      this.update(dt, now);
      this.rafId = platform.raf(tick);
    };
    this.rafId = platform.raf(tick);
  }

  public stopLoop(): void {
    if (this.rafId !== null) {
      platform.cancelRaf(this.rafId);
      this.rafId = null;
    }
  }

  public setPaused(paused: boolean): void {
    this.isPaused = paused;
    if (!paused) {
      this.lastFrameMs = platform.now();
    }
  }

  public getMode(): GameMode {
    return this.mode;
  }

  public isHolding(): boolean {
    return this.position !== null;
  }

  public isActiveFingerHoldAllowed(): boolean {
    return this.position !== null && !this.position.sellQueued && this.position.pendingSell === null;
  }

  /**
   * Start a fresh live round in the current PlayMode.
   */
  public startNewRound(fromDemoSeamless = false): void {
    this.resetRoundCounters();
    this.mode = 'playing';
    this.feeFreeActive = this.feeFreeArmed;
    this.liqShieldRemaining = this.liqShieldArmed ? 1 : 0;
    this.feeFreeArmed = false;
    this.liqShieldArmed = false;
    this.ui.onClearAllOverlays?.();
    this.ui.onClearStickyCallouts();

    if (this.playMode === 'real' || this.playMode === 'daily-real') {
      if (!fromDemoSeamless || !this.activeRealSlice) {
        this.prepareScenarioForMode(this.playMode);
      }
      this.market.reset(false, {
        realSlice: this.activeRealSlice,
        seed: this.activeSeed,
        newsEvents: [],
      });
      this.chart.resetAxis();
    } else if (fromDemoSeamless) {
      this.market.transitionDemoToLive({
        scenario: this.activeScenario,
        seed: this.activeSeed,
        newsEvents: this.newsQueue,
      });
    } else {
      this.prepareScenarioForMode(this.playMode);
      this.market.reset(false, {
        scenario: this.activeScenario,
        seed: this.activeSeed,
        newsEvents: this.newsQueue,
      });
      this.chart.resetAxis();
    }

    this.captureRewindSnapshot();
    this.nextSnapshotSec = 0.5;
    this.emitHud();
  }

  private computePositionEquity(pos: ActivePosition, price: number): number {
    const deltaPct =
      pos.marginAnchorPrice > 0 ? (price - pos.marginAnchorPrice) / pos.marginAnchorPrice : 0;
    const rawEquity = pos.marginAnchorEquity * (1 + deltaPct * pos.leverage);
    return Number.isFinite(rawEquity) ? Math.max(0, rawEquity) : 0;
  }

  private isPositionLiquidated(pos: ActivePosition, price: number, liveEquity: number): boolean {
    if (pos.leverage <= 1) return false;
    if (liveEquity <= 0) return true;
    if (pos.liquidationPrice !== null && price <= pos.liquidationPrice) return true;
    return false;
  }

  /** Called when the player presses and holds the action button / Space */
  public pressHold(): void {
    this.sound.unlock();
    if (this.mode === 'ended' || this.liquidationWatchTimer > 0 || this.awaitingRewindDecision) return;

    if (this.mode === 'demo') {
      this.startNewRound(true);
    }

    // Cannot enter during overnight halt or while a position / queued sell / matching order is active
    if (this.market.overnightPauseRemaining > 0) return;
    if (this.position !== null) return;

    const price = this.market.getCurrentPrice();
    const drawdown = this.market.getRecentDrawdownPct(18);
    const trend10 = this.market.getRecentPriceTrendPct(10);
    const buyFee = this.feeFreeActive ? 0 : this.cashEquity * BUY_FRICTION_RATE;
    const netInvested = Math.max(0, this.cashEquity - buyFee);
    this.totalFrictionCost += buyFee;
    this.currentEquity = netInvested;

    this.postSell = null;
    this.ui.onClearStickyCallouts();

    this.position = {
      buyIndex: this.market.currentCandle.index,
      buyProgress: this.market.candleProgress,
      buyPrice: price,
      buyEquity: this.cashEquity,
      buyFee,
      leverage: 1,
      maxLeverageUsed: 1,
      marginAnchorPrice: price,
      marginAnchorEquity: netInvested,
      liquidationPrice: null,
      liveEquity: netInvested,
      peakPnl: -buyFee,
      troughPnl: -buyFee,
      entryDrawdownPct: drawdown,
      entryTrendPct: trend10,
      lockRemaining: LOCK_DURATION_SEC,
      sellQueued: false,
      pendingSell: null,
      boughtInFakeout: this.market.getActiveFakeoutPhase() === 'lure',
      triggeredFakeoutRoast: false,
      triggeredProfitMilestones: new Set(),
      triggeredLossMilestones: new Set(),
      triggeredDipBadge: false,
      triggeredDeepVBadge: false,
    };

    this.markers.push({
      type: 'B',
      candleIndex: this.market.currentCandle.index,
      progress: this.market.candleProgress,
      price,
      leverage: 1,
    });

    this.sound.playBuy();
    vibrate(12);
    this.emitHud();
  }

  /**
   * Adjust live leverage tier (1x / 3x / 5x) while actively holding (not queued/matching).
   * Re-anchors isolated margin cleanly so equity is 100% continuous with zero jump!
   */
  public setLeverage(tier: LeverageTier): void {
    if (this.mode !== 'playing' || !this.position) return;
    if (this.market.overnightPauseRemaining > 0) return;
    const pos = this.position;
    if (pos.sellQueued || pos.pendingSell) return;
    if (pos.leverage === tier) return;

    const prevTier = pos.leverage;
    const price = this.market.getCurrentPrice();

    const safeEquity = Number.isFinite(pos.liveEquity) ? Math.max(0, pos.liveEquity) : 0;
    pos.marginAnchorPrice = price;
    pos.marginAnchorEquity = safeEquity;
    pos.leverage = tier;
    pos.liquidationPrice = tier > 1 ? price * (1 - MAINTENANCE_MARGIN_FACTOR / tier) : null;

    if (tier > pos.maxLeverageUsed) pos.maxLeverageUsed = tier;
    if (tier > this.maxLeverageUsedInRound) this.maxLeverageUsedInRound = tier;

    this.sound.playLeverageShift(tier, prevTier);
    vibrate(tier === 5 ? [14, 16, 22] : tier === 3 ? 12 : 8);

    this.emitHud();
  }

  /** Step leverage up or down (keyboard W/ArrowUp/Shift or S/ArrowDown) */
  public stepLeverage(direction: 1 | -1): void {
    if (!this.isActiveFingerHoldAllowed() || !this.position) return;
    const tiers: LeverageTier[] = [1, 3, 5];
    const idx = tiers.indexOf(this.position.leverage);
    const nextIdx = Math.max(0, Math.min(tiers.length - 1, idx + direction));
    this.setLeverage(tiers[nextIdx]);
  }

  /** Called when the player releases the button / Space */
  public releaseHold(): void {
    if (this.mode !== 'playing' || !this.position) return;
    const pos = this.position;
    if (pos.pendingSell) return;

    // Lightweight T+1 0.9s lock: never drop the sell command! Queue it automatically.
    if (pos.lockRemaining > 0) {
      if (!pos.sellQueued) {
        pos.sellQueued = true;
        this.sound.playSoftClick();
        vibrate(8);
        this.emitHud();
      }
      return;
    }

    this.beginSellMatching();
  }

  /** Transition from active hold (or completed lock queue) into realistic sell matching / limit-down queue */
  private beginSellMatching(): void {
    const pos = this.position;
    if (!pos || pos.pendingSell) return;

    const triggerPrice = this.market.getCurrentPrice();
    const triggerEquity = this.computePositionEquity(pos, triggerPrice);
    pos.liveEquity = triggerEquity;

    const drop15s = this.market.getRecentDropPct(1.5);
    const r = this.market.nextRandom();

    let mode: SellOrderMode;
    let duration: number;

    if (this.market.isLimitDownPanic()) {
      mode = 'limit_down';
      duration = 0.85 + r * 0.5; // 0.85s ~ 1.35s
      this.limitDownTrapCount += 1;
      this.sound.playLimitDownQueue();
      this.ui.onTopBanner('⚠ 跌停封死 · 排队卖出中...', 'red');
      this.ui.onAtmosphere('crash', 0.72);
      vibrate([20, 25, 20]);
    } else if (drop15s > 0.035) {
      mode = 'waterfall';
      duration = 0.38 + r * 0.32; // 0.38s ~ 0.70s
      this.sound.playSoftClick();
    } else {
      mode = 'normal';
      duration = 0.18 + r * 0.1; // 0.18s ~ 0.28s
      this.sound.playSoftClick();
    }

    pos.pendingSell = {
      mode,
      remaining: duration,
      totalDuration: duration,
      triggerPrice,
      triggerEquity,
    };
    this.emitHud();
  }

  /** Executes the pending sell order at the live market price upon matching completion */
  private executePendingSell(): void {
    const pos = this.position;
    if (!pos || !pos.pendingSell) return;

    const order = pos.pendingSell;
    const sellPrice = this.market.getCurrentPrice();
    const grossExecEquity = this.computePositionEquity(pos, sellPrice);

    // Slippage calculation (price & yuan impact during matching / waterfall / limit-down queue)
    const slippagePct =
      order.triggerPrice > 0
        ? Math.max(0, (order.triggerPrice - sellPrice) / order.triggerPrice)
        : 0;
    const slippageCost = Math.max(0, order.triggerEquity - grossExecEquity);
    this.totalSlippageCost += slippageCost;

    // Sell commission + stamp tax (0.15%, or 0% with fee-free buff)
    const sellFee = this.feeFreeActive ? 0 : grossExecEquity * SELL_FRICTION_RATE;
    this.totalFrictionCost += sellFee;

    const newEquity = Math.max(0, grossExecEquity - sellFee);
    const pnlAmount = newEquity - pos.buyEquity;
    const returnPct = pos.buyEquity > 0 ? pnlAmount / pos.buyEquity : 0;

    if (pos.entryDrawdownPct >= 0.08 && pnlAmount < 0) {
      this.knifeCatchLossCount += 1;
    }

    this.cashEquity = newEquity;
    this.currentEquity = newEquity;

    const tradeId = this.nextTradeId++;
    const trade: CompletedTrade = {
      id: tradeId,
      buyIndex: pos.buyIndex,
      sellIndex: this.market.currentCandle.index,
      buyPrice: pos.buyPrice,
      sellPrice,
      buyEquity: pos.buyEquity,
      sellEquity: newEquity,
      pnlAmount,
      returnPct,
      frictionCost: pos.buyFee + sellFee,
      slippageCost,
      slippagePct,
      sellMode: order.mode,
      maxEscapePct: 0,
      maxDodgedAmount: 0,
      maxSoldEarlyPct: 0,
      wasDipBuy: pos.entryDrawdownPct >= 0.13 && returnPct > 0.04,
      wasTopSell: false,
      maxLeverage: pos.maxLeverageUsed,
      holdCandles: Math.max(1, this.market.currentCandle.index - pos.buyIndex),
      entryTrendPct: pos.entryTrendPct,
    };
    this.trades.push(trade);

    this.markers.push({
      type: 'S',
      candleIndex: this.market.currentCandle.index,
      progress: this.market.candleProgress,
      price: sellPrice,
      returnPct,
      pnlAmount,
      leverage: pos.maxLeverageUsed,
    });

    this.position = null;

    this.postSell = {
      tradeId,
      sellIndex: this.market.currentCandle.index,
      sellProgress: this.market.candleProgress,
      sellPrice,
      sellEquity: newEquity,
      returnPct,
      minPriceAfter: sellPrice,
      maxPriceAfter: sellPrice,
      triggeredEscapeTiers: new Set(),
      triggeredSoldEarlyTiers: new Set(),
      topSellAwarded: false,
      lastDodgedShown: 0,
      lastDodgedTime: 0,
      currentEscapePct: 0,
      currentDodgedAmount: 0,
      currentSoldEarlyPct: 0,
      currentMissedAmount: 0,
    };

    const isProfit = pnlAmount >= 0;
    this.sound.playSell(isProfit, returnPct);
    vibrate(isProfit ? [14, 24, 18] : 22);

    // Slippage & limit-down execution callouts
    if (order.mode === 'limit_down') {
      const slipTxt =
        slippagePct >= 0.001
          ? `跌停撬板成交！滑点 -${(slippagePct * 100).toFixed(1)}%`
          : '跌停撬板成交！';
      this.ui.onTopBanner(slipTxt, 'green');
      this.chart.pushInlineFloat(slipTxt, 'green', sellPrice);
    } else if (slippagePct > 0.005) {
      const slipTxt = `滑点 -${(slippagePct * 100).toFixed(1)}%`;
      this.chart.pushInlineFloat(slipTxt, 'green', sellPrice);
      if (slippagePct >= 0.015) {
        this.ui.onCallout({
          eyebrow: '瀑布滑点',
          value: `-${(slippagePct * 100).toFixed(1)}%`,
          variant: 'green',
          size: 'md',
        });
      }
    }

    // Frequent-trading broker commission roast
    if (
      (this.trades.length >= 8 || this.totalFrictionCost >= 3_000) &&
      this.trades.length >= this.nextBrokerRoastTrade
    ) {
      this.nextBrokerRoastTrade = this.trades.length + 3;
      const roast = `券商感谢你的手续费 -${formatYuanInt(this.totalFrictionCost)}`;
      this.chart.pushInlineFloat(roast, 'gold', sellPrice);
      this.ui.onTopBanner(roast, 'gold');
    }

    if (returnPct >= 0.05 && returnPct > this.bestSingleTradePct) {
      this.bestSingleTradePct = returnPct;
      this.ui.onCallout({
        eyebrow: pos.maxLeverageUsed > 1 ? `${pos.maxLeverageUsed}x 新高一笔` : '本局新高一笔',
        value: `+${(returnPct * 100).toFixed(1)}%`,
        variant: 'red',
        size: 'xl',
      });
      if (returnPct >= 0.18) {
        this.ui.onAtmosphere('surge', Math.min(1, returnPct * 1.8));
      }
    } else if (returnPct >= 0.12) {
      this.ui.onCallout({
        eyebrow: '落袋为安',
        value: `+${formatYuanInt(pnlAmount)}`,
        variant: 'red',
        size: 'lg',
      });
    } else if (returnPct <= -0.1) {
      this.ui.onCallout({
        eyebrow: '含泪割肉',
        value: `-${formatYuanInt(Math.abs(pnlAmount))}`,
        variant: 'green',
        size: 'md',
      });
    }

    const peakSinceBuy = this.getMaxPriceSince(pos.buyIndex);
    if (returnPct >= 0.22 && sellPrice >= peakSinceBuy * 0.965) {
      this.awardTopSell(trade);
    }

    this.emitHud();
  }

  private getMaxPriceSince(startCandleIdx: number): number {
    let hi = this.market.currentCandle.high;
    for (let i = this.market.candles.length - 1; i >= 0; i--) {
      const c = this.market.candles[i];
      if (c.index < startCandleIdx) break;
      if (c.high > hi) hi = c.high;
    }
    return hi;
  }

  private awardTopSell(trade: CompletedTrade): void {
    if (!this.postSell || this.postSell.topSellAwarded) return;
    this.postSell.topSellAwarded = true;
    trade.wasTopSell = true;
    const lastMarker = this.markers[this.markers.length - 1];
    if (lastMarker && lastMarker.type === 'S') {
      lastMarker.isTopSell = true;
    }
    this.ui.onTopBanner('卖在最高点', 'gold');
    this.sound.playTopBadge();
    this.ui.onAtmosphere('escape', 0.85);
    vibrate([15, 30, 25]);
  }

  public update(dt: number, nowMs: number): void {
    if (this.isPaused) return;
    this.updateLogic(dt, nowMs);
    this.renderChart(dt, nowMs);
  }

  /** Step game & market simulation without rendering chart (for unified Mini Game 60fps loop) */
  public updateLogic(dt: number, nowMs: number): void {
    if (this.isPaused || this.awaitingRewindDecision) return;

    if (this.newsImpactFlash > 0) {
      this.newsImpactFlash = Math.max(0, this.newsImpactFlash - dt * 1.6);
    }

    // Brief dramatic watch window after pinbar liquidation so player watches it rip back up!
    if (this.liquidationWatchTimer > 0) {
      this.market.step(dt);
      this.liquidationWatchTimer = Math.max(0, this.liquidationWatchTimer - dt);
      if (
        !this.pendingPinbarRoastShown &&
        this.liquidationWatchTimer <= 0.45
      ) {
        this.pendingPinbarRoastShown = true;
        this.ui.onTopBanner('插针定点爆破！刚爆仓就起飞', 'gold');
      }
      if (this.liquidationWatchTimer <= 0) {
        this.finishRound(true, true);
      }
      return;
    }

    if (this.mode !== 'ended') {
      const step = this.market.step(dt);
      const price = step.price;

      if (this.mode === 'playing') {
        this.roundElapsedSec += dt;
        if (this.roundElapsedSec >= this.nextSnapshotSec) {
          this.captureRewindSnapshot();
          this.nextSnapshotSec = this.roundElapsedSec + 0.5;
        }

        if (step.overnightCloseStarted) {
          this.sound.playOvernightClose();
          this.emitHud();
          return;
        }

        if (step.overnightGapOpened) {
          const liquidatedOnGap = this.handleOvernightGapOpened(step.overnightGapOpened);
          if (liquidatedOnGap) {
            return;
          }
        }

        if (step.realGapOpened) {
          const liquidatedOnRealGap = this.handleRealGapOpened(step.realGapOpened);
          if (liquidatedOnRealGap) {
            return;
          }
        }

        // Pause timers cleanly during the 0.5s overnight auction veil
        if (this.market.overnightPauseRemaining > 0) {
          this.emitHud();
          return;
        }

        this.updateBreakingNews(dt);

        if (this.position) {
          const liquidated = this.updateHoldingState(price, step.prevPrice, dt, nowMs);
          if (liquidated) {
            return;
          }
        } else if (this.postSell) {
          this.updatePostSellState(price, nowMs);
        }

        if (this.currentEquity <= BUST_EQUITY_THRESHOLD) {
          this.finishRound(true, false);
        } else if (step.roundComplete) {
          this.finishRound(false, false);
        }

        this.emitHud();
      }
    }
  }

  public renderChartNow(dt: number, nowMs: number): void {
    this.renderChart(dt, nowMs);
  }

  private captureRewindSnapshot(): void {
    const snap: RewindSnapshot = {
      elapsedSec: this.roundElapsedSec,
      market: this.market.captureSnapshot(),
      cashEquity: this.cashEquity,
      currentEquity: this.currentEquity,
      hadOpenPosition: this.position !== null,
      markers: this.markers.map((m) => ({ ...m })),
      trades: this.trades.map((t) => ({ ...t })),
      nextTradeId: this.nextTradeId,
      maxLeverageUsedInRound: this.maxLeverageUsedInRound,
      totalFrictionCost: this.totalFrictionCost,
      totalSlippageCost: this.totalSlippageCost,
      nextBrokerRoastTrade: this.nextBrokerRoastTrade,
      overnightTradesCount: this.overnightTradesCount,
      overnightNetPnl: this.overnightNetPnl,
      overnightBestGapPct: this.overnightBestGapPct,
      overnightWorstGapPct: this.overnightWorstGapPct,
      overnightLiquidated: this.overnightLiquidated,
      pinbarLiquidated: this.pinbarLiquidated,
      limitDownTrapCount: this.limitDownTrapCount,
      knifeCatchLossCount: this.knifeCatchLossCount,
      roundPeakReturnPct: this.roundPeakReturnPct,
      bestSingleTradePct: this.bestSingleTradePct,
      triggeredNewsIds: Array.from(this.triggeredNewsIds),
      activeNews: this.activeNews
        ? { ...this.activeNews, spec: { ...this.activeNews.spec } }
        : null,
      newsImpactFlash: this.newsImpactFlash,
      liqShieldRemaining: this.liqShieldRemaining,
    };
    this.rewindSnapshots.push(snap);
    if (this.rewindSnapshots.length > 22) {
      this.rewindSnapshots.shift();
    }
  }

  /** Restores market & financial state to ~5 seconds before liquidation so player can re-trade */
  public rewindFiveSeconds(): boolean {
    if (!this.awaitingRewindDecision || this.rewindSnapshots.length === 0) return false;
    const targetTime = Math.max(0, this.roundElapsedSec - 5.0);
    let chosen = this.rewindSnapshots[0];
    let bestDiff = Math.abs(chosen.elapsedSec - targetTime);
    for (const s of this.rewindSnapshots) {
      const diff = Math.abs(s.elapsedSec - targetTime);
      if (diff <= bestDiff) {
        bestDiff = diff;
        chosen = s;
      }
    }

    this.market.restoreSnapshot(chosen.market);
    // Resume cleanly flat (finger is off screen after watching video ad) with exact 5s-ago equity
    const safeEquity = Math.max(BUST_EQUITY_THRESHOLD + 1_000, chosen.currentEquity);
    this.cashEquity = safeEquity;
    this.currentEquity = safeEquity;
    this.position = null;
    this.postSell = null;
    this.markers = chosen.markers.map((m) => ({ ...m }));
    if (chosen.hadOpenPosition && this.markers.length > 0 && this.markers[this.markers.length - 1].type === 'B') {
      this.markers.pop();
    }
    this.trades = chosen.trades.map((t) => ({ ...t }));
    this.nextTradeId = chosen.nextTradeId;
    this.maxLeverageUsedInRound = chosen.maxLeverageUsedInRound;
    this.totalFrictionCost = chosen.totalFrictionCost;
    this.totalSlippageCost = chosen.totalSlippageCost;
    this.nextBrokerRoastTrade = chosen.nextBrokerRoastTrade;
    this.overnightTradesCount = chosen.overnightTradesCount;
    this.overnightNetPnl = chosen.overnightNetPnl;
    this.overnightBestGapPct = chosen.overnightBestGapPct;
    this.overnightWorstGapPct = chosen.overnightWorstGapPct;
    this.overnightLiquidated = false;
    this.pinbarLiquidated = false;
    this.limitDownTrapCount = chosen.limitDownTrapCount;
    this.knifeCatchLossCount = chosen.knifeCatchLossCount;
    this.roundPeakReturnPct = chosen.roundPeakReturnPct;
    this.bestSingleTradePct = chosen.bestSingleTradePct;
    this.triggeredNewsIds = new Set(chosen.triggeredNewsIds);
    this.activeNews = chosen.activeNews
      ? { ...chosen.activeNews, spec: { ...chosen.activeNews.spec } }
      : null;
    this.newsImpactFlash = chosen.newsImpactFlash;
    this.liqShieldRemaining = chosen.liqShieldRemaining;
    this.roundElapsedSec = chosen.elapsedSec;
    this.nextSnapshotSec = chosen.elapsedSec + 0.5;
    this.usedRewindInRound = true;
    this.awaitingRewindDecision = false;
    this.liquidationWatchTimer = 0;

    this.ui.onClearAllOverlays?.();
    this.ui.onClearStickyCallouts();
    this.ui.onTopBanner('⏳ 时光倒流 5 秒！重新操盘', 'gold');
    this.sound.playTopBadge();
    vibrate([16, 20, 24]);
    this.emitHud();
    return true;
  }

  public declineRewindAndFinish(): void {
    if (!this.awaitingRewindDecision) return;
    this.awaitingRewindDecision = false;
    this.finishRound(true, true);
  }

  private handleOvernightGapOpened(gap: OvernightGapMarker): boolean {
    const pctAbsStr = `${(Math.abs(gap.gapPct) * 100).toFixed(1)}%`;

    if (this.position) {
      const pos = this.position;
      this.overnightTradesCount += 1;
      const beforeEquity = pos.liveEquity;
      const afterEquity = this.computePositionEquity(pos, gap.openPrice);

      if (this.isPositionLiquidated(pos, gap.openPrice, afterEquity)) {
        this.overnightWorstGapPct = Math.min(this.overnightWorstGapPct, gap.gapPct);
        this.overnightNetPnl -= beforeEquity;
        this.overnightLiquidated = true;
        this.triggerLiquidation(gap.openPrice, 'overnight');
        return true;
      }

      pos.liveEquity = afterEquity;
      this.currentEquity = afterEquity;
      const gapPnl = afterEquity - beforeEquity;
      this.overnightNetPnl += gapPnl;

      if (gap.gapPct >= 0) {
        this.overnightBestGapPct = Math.max(this.overnightBestGapPct, gap.gapPct);
        this.ui.onTopBanner(`赌赢隔夜！高开 +${pctAbsStr}`, 'gold');
        this.ui.onCallout({
          eyebrow: '赌赢隔夜',
          value: `+${formatYuanInt(gapPnl)}`,
          variant: 'gold',
          size: 'xl',
        });
        this.sound.playOvernightGap(true, true);
        this.ui.onAtmosphere('escape', 0.9);
        vibrate([16, 22, 24]);
      } else {
        this.overnightWorstGapPct = Math.min(this.overnightWorstGapPct, gap.gapPct);
        this.ui.onTopBanner(`隔夜闷杀 -${pctAbsStr}`, 'green');
        this.ui.onCallout({
          eyebrow: '隔夜闷杀',
          value: `-${formatYuanInt(Math.abs(gapPnl))}`,
          variant: 'green',
          size: 'xl',
        });
        this.sound.playOvernightGap(false, true);
        this.ui.onAtmosphere('crash', 0.85);
        vibrate([26, 20, 32]);
      }
      return false;
    }

    // Flat overnight emotional feedback
    if (gap.gapPct <= -0.04) {
      this.ui.onTopBanner('空仓躲过核按钮！', 'gold');
      this.ui.onCallout({
        eyebrow: `Day ${gap.day} 低开`,
        value: `-${pctAbsStr}`,
        variant: 'gold',
        size: 'lg',
      });
      this.sound.playOvernightGap(false, false);
      this.ui.onAtmosphere('escape', 0.62);
    } else if (gap.gapPct >= 0.04) {
      this.ui.onTopBanner('踏空一字高开！', 'green');
      this.ui.onCallout({
        eyebrow: `Day ${gap.day} 高开`,
        value: `+${pctAbsStr}`,
        variant: 'green',
        size: 'lg',
      });
      this.sound.playOvernightGap(true, false);
    }
    return false;
  }

  /**
   * Handles native real historical open gaps (|open[i]/close[i-1] - 1| >= 2.5%).
   * Checks leveraged liquidation instantaneously and triggers real-gap floats when |gapPct| >= 3.5%.
   */
  private handleRealGapOpened(gap: OvernightGapMarker): boolean {
    const pctAbsStr = `${(Math.abs(gap.gapPct) * 100).toFixed(1)}%`;

    if (this.position) {
      const pos = this.position;
      this.overnightTradesCount += 1;
      const beforeEquity = pos.liveEquity;
      const afterEquity = this.computePositionEquity(pos, gap.openPrice);

      if (this.isPositionLiquidated(pos, gap.openPrice, afterEquity)) {
        this.overnightWorstGapPct = Math.min(this.overnightWorstGapPct, gap.gapPct);
        this.overnightNetPnl -= beforeEquity;
        this.overnightLiquidated = true;
        this.triggerLiquidation(gap.openPrice, 'overnight');
        return true;
      }

      pos.liveEquity = afterEquity;
      this.currentEquity = afterEquity;
      const gapPnl = afterEquity - beforeEquity;
      this.overnightNetPnl += gapPnl;

      if (Math.abs(gap.gapPct) >= 0.035) {
        if (gap.gapPct >= 0) {
          this.overnightBestGapPct = Math.max(this.overnightBestGapPct, gap.gapPct);
          this.chart.pushInlineFloat(`真实跳空 +${pctAbsStr}`, 'gold', gap.openPrice);
          this.ui.onCallout({
            eyebrow: `真实跳空 +${pctAbsStr}`,
            value: `+${formatYuanInt(gapPnl)}`,
            variant: 'gold',
            size: 'lg',
          });
          this.sound.playOvernightGap(true, true);
          this.ui.onAtmosphere('escape', 0.65);
          vibrate([12, 18, 16]);
        } else {
          this.overnightWorstGapPct = Math.min(this.overnightWorstGapPct, gap.gapPct);
          this.chart.pushInlineFloat(`真实低开 -${pctAbsStr}`, 'green', gap.openPrice);
          this.ui.onCallout({
            eyebrow: `真实低开 -${pctAbsStr}`,
            value: `-${formatYuanInt(Math.abs(gapPnl))}`,
            variant: 'green',
            size: 'lg',
          });
          this.sound.playOvernightGap(false, true);
          this.ui.onAtmosphere('crash', 0.72);
          vibrate([22, 16, 24]);
        }
      }
      return false;
    }

    if (Math.abs(gap.gapPct) >= 0.055) {
      this.chart.pushInlineFloat(
        gap.gapPct >= 0 ? `真实跳空 +${pctAbsStr}` : `真实低开 -${pctAbsStr}`,
        gap.gapPct >= 0 ? 'red' : 'green',
        gap.openPrice,
      );
    }
    return false;
  }

  private renderChart(dt: number, nowMs: number): void {
    this.chart.render(
      {
        candles: this.market.candles,
        currentCandle: this.market.currentCandle,
        candleProgress: this.market.candleProgress,
        basePrice: this.market.basePrice,
        position: this.position,
        postSell: this.postSell,
        markers: this.markers,
        overnightGaps: this.market.overnightGaps,
        currentEquity: this.currentEquity,
        initialEquity: INITIAL_EQUITY,
        mode: this.mode,
        nowMs,
        newsImpactFlash: this.newsImpactFlash,
      },
      dt,
    );
  }

  private updateBreakingNews(dt: number): void {
    if (!this.activeNews) {
      const elapsed = this.market.roundCandlesElapsed;
      for (const spec of this.newsQueue) {
        if (!this.triggeredNewsIds.has(spec.id) && elapsed >= spec.triggerCandle) {
          this.triggeredNewsIds.add(spec.id);
          const countdown =
            spec.countdownSec ??
            (spec.newsKind === 'lagged' ? 0.45 : spec.newsKind === 'rumor' ? 1.0 : 0.9);
          this.activeNews = {
            spec,
            phase: 'countdown',
            countdownRemaining: countdown,
            totalCountdown: countdown,
            impactRemaining: NEWS_IMPACT_LINGER_SEC,
          };
          this.sound.playNewsAlert(spec.tagType);
          vibrate(10);
          break;
        }
      }
      return;
    }

    if (this.activeNews.phase === 'countdown') {
      this.activeNews.countdownRemaining = Math.max(0, this.activeNews.countdownRemaining - dt);
      if (this.activeNews.countdownRemaining <= 0) {
        const spec = this.activeNews.spec;
        this.activeNews.phase = 'impact';
        this.newsImpactFlash = 1;
        this.market.injectNewsShock(spec);

        if (spec.isTwist && spec.twistCallout) {
          const isUp = spec.impactDriftPerCandle >= 0;
          this.ui.onTopBanner(spec.twistCallout, isUp ? 'red' : 'green');
          this.ui.onAtmosphere(isUp ? 'surge' : 'crash', 0.8);
          vibrate([12, 18, 16]);
        } else {
          const isUp = spec.impactDriftPerCandle >= 0;
          this.ui.onAtmosphere(isUp ? 'surge' : 'crash', 0.65);
        }
      }
    } else {
      this.activeNews.impactRemaining = Math.max(0, this.activeNews.impactRemaining - dt);
      if (this.activeNews.impactRemaining <= 0) {
        this.activeNews = null;
      }
    }
  }

  /**
   * Returns true if the position got liquidated this tick!
   */
  private updateHoldingState(
    price: number,
    prevPrice: number,
    dt: number,
    nowMs: number,
  ): boolean {
    const pos = this.position!;

    const liveEquity = this.computePositionEquity(pos, price);

    // Check strict liquidation trigger even during lock / queued sell / matching / limit-down queue!
    if (this.isPositionLiquidated(pos, price, liveEquity)) {
      const cause = this.market.isCurrentCandlePinbar() ? 'pinbar' : 'normal';
      this.triggerLiquidation(price, cause);
      return true;
    }

    pos.liveEquity = liveEquity;
    this.currentEquity = liveEquity;

    // 1. Advance 0.9s lightweight T+1 lock countdown
    if (pos.lockRemaining > 0) {
      pos.lockRemaining = Math.max(0, pos.lockRemaining - dt);
      if (pos.lockRemaining <= 0 && pos.sellQueued && !pos.pendingSell) {
        this.beginSellMatching();
      }
    }

    // 2. Advance active sell matching / waterfall / limit-down queue
    if (pos.pendingSell) {
      pos.pendingSell.remaining = Math.max(0, pos.pendingSell.remaining - dt);
      if (pos.pendingSell.remaining <= 0) {
        this.executePendingSell();
        return false;
      }
    }

    const tradePnl = liveEquity - pos.buyEquity;
    const tradeReturnPct = pos.buyEquity > 0 ? tradePnl / pos.buyEquity : 0;
    const totalPnl = liveEquity - INITIAL_EQUITY;
    const totalReturnPct = totalPnl / INITIAL_EQUITY;

    if (tradePnl > pos.peakPnl) pos.peakPnl = tradePnl;
    if (tradePnl < pos.troughPnl) pos.troughPnl = tradePnl;

    // Detect Fakeout trap (chased a fake breakout & got dumped on)
    if (
      pos.boughtInFakeout &&
      !pos.triggeredFakeoutRoast &&
      this.market.getActiveFakeoutPhase() === 'dump' &&
      tradeReturnPct <= -0.025
    ) {
      pos.triggeredFakeoutRoast = true;
      this.ui.onTopBanner('主力画门！追高站岗', 'green');
      this.chart.pushInlineFloat('主力画门！追高站岗', 'green', price);
      this.ui.onAtmosphere('crash', 0.65);
    }

    const stepDeltaPct = prevPrice > 0 ? (price - prevPrice) / prevPrice : 0;
    this.sound.playHoldTick(tradeReturnPct, stepDeltaPct, pos.leverage);

    // Profit / Loss RMB milestones
    if (totalPnl > 0) {
      for (const m of PROFIT_MILESTONES) {
        if (totalPnl >= m && !pos.triggeredProfitMilestones.has(m)) {
          pos.triggeredProfitMilestones.add(m);
          this.chart.pushInlineFloat(`浮盈 ${formatYuanInt(m)}`, 'red', price);
          this.sound.playMilestone(true);
          if (m >= 20_000) {
            this.ui.onAtmosphere('surge', Math.min(1, m / 60_000));
            vibrate(14);
          }
        }
      }
    } else if (totalPnl < 0) {
      const absLoss = Math.abs(totalPnl);
      for (const m of LOSS_MILESTONES) {
        if (absLoss >= m && !pos.triggeredLossMilestones.has(m)) {
          pos.triggeredLossMilestones.add(m);
          this.chart.pushInlineFloat(`浮亏 ${formatYuanInt(m)}`, 'green', price);
          this.sound.playMilestone(false);
          if (m >= 10_000) {
            this.ui.onAtmosphere('crash', Math.min(0.8, m / 40_000));
          }
        }
      }
    }

    // Round-high total return celebration
    if (totalReturnPct >= this.roundPeakReturnPct + 0.06 && nowMs - this.lastPeakCalloutMs > 1100) {
      this.roundPeakReturnPct = totalReturnPct;
      this.lastPeakCalloutMs = nowMs;
      this.ui.onCallout({
        eyebrow: '本局新高',
        value: `+${(totalReturnPct * 100).toFixed(1)}%`,
        variant: 'red',
        size: 'lg',
      });
    }

    // Special badges while holding: 精准抄底 & 深V反杀
    if (!pos.triggeredDipBadge && pos.entryDrawdownPct >= 0.14 && tradeReturnPct >= 0.065) {
      pos.triggeredDipBadge = true;
      this.ui.onTopBanner('精准抄底', 'gold');
      this.sound.playTopBadge();
      this.ui.onAtmosphere('dip', 0.7);
      vibrate([12, 20, 16]);
    }

    if (!pos.triggeredDeepVBadge && pos.troughPnl <= -pos.buyEquity * 0.065 && tradeReturnPct >= 0.05) {
      pos.triggeredDeepVBadge = true;
      this.ui.onTopBanner('深V反杀', 'red');
      this.sound.playTopBadge();
      this.ui.onAtmosphere('surge', 0.75);
      vibrate([15, 25, 20]);
    }

    return false;
  }

  /** Dramatic leveraged liquidation blow-up! */
  private triggerLiquidation(price: number, cause: 'normal' | 'overnight' | 'pinbar'): void {
    const pos = this.position!;
    const liqPrice = cause === 'overnight' ? price : (pos.liquidationPrice ?? price);

    // Optional pre-round Liquidation Shield buff: blocks 1 liquidation and preserves 15% residual equity!
    if (this.liqShieldRemaining > 0) {
      this.liqShieldRemaining = 0;
      this.usedLiqShieldInRound = true;
      const savedEquity = Math.max(
        BUST_EQUITY_THRESHOLD + 1_000,
        Math.round(pos.buyEquity * 0.15),
      );
      const pnlAmount = savedEquity - pos.buyEquity;
      const returnPct = pos.buyEquity > 0 ? pnlAmount / pos.buyEquity : -0.85;

      this.cashEquity = savedEquity;
      this.currentEquity = savedEquity;

      this.trades.push({
        id: this.nextTradeId++,
        buyIndex: pos.buyIndex,
        sellIndex: this.market.currentCandle.index,
        buyPrice: pos.buyPrice,
        sellPrice: liqPrice,
        buyEquity: pos.buyEquity,
        sellEquity: savedEquity,
        pnlAmount,
        returnPct,
        frictionCost: pos.buyFee,
        slippageCost: 0,
        slippagePct: 0,
        sellMode: 'forced',
        maxEscapePct: 0,
        maxDodgedAmount: 0,
        maxSoldEarlyPct: 0,
        wasDipBuy: false,
        wasTopSell: false,
        maxLeverage: pos.maxLeverageUsed,
        holdCandles: Math.max(1, this.market.currentCandle.index - pos.buyIndex),
        entryTrendPct: pos.entryTrendPct,
      });

      this.markers.push({
        type: 'S',
        candleIndex: this.market.currentCandle.index,
        progress: this.market.candleProgress,
        price: liqPrice,
        returnPct,
        pnlAmount,
        leverage: pos.leverage,
      });

      this.position = null;
      this.overnightLiquidated = false;
      this.pinbarLiquidated = false;
      this.sound.playTopBadge();
      vibrate([24, 24, 32]);
      this.ui.onAtmosphere('escape', 0.9);
      this.ui.onTopBanner('🛡️ 强平护盾生效！保住 15% 残血自动平仓', 'gold');
      this.ui.onCallout({
        eyebrow: '强平护盾救命',
        value: `保住 ${formatYuanInt(savedEquity)}`,
        variant: 'gold',
        size: 'xl',
      });
      this.emitHud();
      return;
    }

    this.cashEquity = 0;
    this.currentEquity = 0;

    this.trades.push({
      id: this.nextTradeId++,
      buyIndex: pos.buyIndex,
      sellIndex: this.market.currentCandle.index,
      buyPrice: pos.buyPrice,
      sellPrice: liqPrice,
      buyEquity: pos.buyEquity,
      sellEquity: 0,
      pnlAmount: -pos.buyEquity,
      returnPct: -1,
      frictionCost: pos.buyFee,
      slippageCost: 0,
      slippagePct: 0,
      sellMode: 'liquidation',
      maxEscapePct: 0,
      maxDodgedAmount: 0,
      maxSoldEarlyPct: 0,
      wasDipBuy: false,
      wasTopSell: false,
      maxLeverage: pos.maxLeverageUsed,
      wasLiquidated: true,
      holdCandles: Math.max(1, this.market.currentCandle.index - pos.buyIndex),
      entryTrendPct: pos.entryTrendPct,
    });

    this.markers.push({
      type: 'S',
      candleIndex: this.market.currentCandle.index,
      progress: this.market.candleProgress,
      price: liqPrice,
      returnPct: -1,
      pnlAmount: -pos.buyEquity,
      leverage: pos.leverage,
      isLiquidation: true,
    });

    this.position = null;

    this.sound.playLiquidation();
    vibrate([45, 30, 65, 30, 100]);
    this.ui.onAtmosphere('liquidation', 1.0);

    if (cause === 'overnight') {
      this.overnightLiquidated = true;
      this.ui.onTopBanner('💥 隔夜跳空穿仓爆仓！', 'red');
      this.ui.onCallout({
        eyebrow: '隔夜穿仓 · 归零',
        value: '¥0',
        variant: 'red',
        size: 'xl',
      });
    } else if (cause === 'pinbar') {
      this.pinbarLiquidated = true;
      this.ui.onTopBanner('💥 插针精准爆破！', 'red');
      this.ui.onCallout({
        eyebrow: '插针强平 · 归零',
        value: '¥0',
        variant: 'red',
        size: 'xl',
      });
    } else {
      this.ui.onTopBanner('💥 爆仓归零！', 'red');
      this.ui.onCallout({
        eyebrow: '强平爆仓 · 归零',
        value: '¥0',
        variant: 'red',
        size: 'xl',
      });
    }

    // IAA 5-second rewind offer (once per round, if host implements onLiquidationOfferRewind)
    if (!this.usedRewindInRound && this.rewindSnapshots.length > 0 && this.ui.onLiquidationOfferRewind) {
      const oldest = this.rewindSnapshots[0];
      const rewindSecAvailable = Math.min(5, Math.max(1, this.roundElapsedSec - oldest.elapsedSec));
      const handled = this.ui.onLiquidationOfferRewind({ cause, rewindSecAvailable });
      if (handled) {
        this.awaitingRewindDecision = true;
        this.emitHud();
        return;
      }
    }

    if (cause === 'pinbar') {
      this.pendingPinbarRoastShown = false;
      this.liquidationWatchTimer = 0.72;
      this.emitHud();
    } else {
      this.finishRound(true, true);
    }
  }

  private updatePostSellState(price: number, nowMs: number): void {
    const ps = this.postSell!;
    const trade = this.trades.find((t) => t.id === ps.tradeId);

    if (price < ps.minPriceAfter) ps.minPriceAfter = price;
    if (price > ps.maxPriceAfter) ps.maxPriceAfter = price;

    const escapePct = Math.max(0, (ps.sellPrice - price) / ps.sellPrice);
    const soldEarlyPct = Math.max(0, (price - ps.sellPrice) / ps.sellPrice);
    const dodgedAmount = ps.sellEquity * escapePct;
    const missedAmount = ps.sellEquity * soldEarlyPct;

    ps.currentEscapePct = escapePct;
    ps.currentDodgedAmount = dodgedAmount;
    ps.currentSoldEarlyPct = soldEarlyPct;
    ps.currentMissedAmount = missedAmount;

    if (trade) {
      if (escapePct > trade.maxEscapePct) trade.maxEscapePct = escapePct;
      if (dodgedAmount > trade.maxDodgedAmount) trade.maxDodgedAmount = dodgedAmount;
      if (soldEarlyPct > trade.maxSoldEarlyPct) trade.maxSoldEarlyPct = soldEarlyPct;
    }

    if (escapePct > 0.03) {
      if (!ps.topSellAwarded && trade && (escapePct >= 0.085 || (escapePct >= 0.055 && ps.returnPct >= 0.05))) {
        this.awardTopSell(trade);
      }

      ESCAPE_TIERS.forEach((tier, idx) => {
        if (escapePct >= tier && !ps.triggeredEscapeTiers.has(tier)) {
          ps.triggeredEscapeTiers.add(tier);
          this.ui.onCallout({
            eyebrow: '超额达标',
            value: `+${(tier * 100).toFixed(1)}%`,
            variant: 'red',
            size: idx >= 2 ? 'xl' : 'lg',
          });
          this.sound.playEscapeTier(idx);
          this.ui.onAtmosphere('escape', Math.min(1, 0.45 + idx * 0.16));
          vibrate(idx >= 2 ? [16, 20, 22] : 14);
        }
      });

      if (
        dodgedAmount >= 3_000 &&
        (dodgedAmount >= ps.lastDodgedShown + 1_200 || (ps.lastDodgedShown === 0 && dodgedAmount >= 3_000)) &&
        nowMs - ps.lastDodgedTime > 260
      ) {
        ps.lastDodgedShown = dodgedAmount;
        ps.lastDodgedTime = nowMs;
        this.ui.onCallout({
          eyebrow: '完美躲过',
          value: formatYuanInt(dodgedAmount),
          variant: dodgedAmount >= 15_000 ? 'gold' : 'red',
          size: 'xl',
          stickyKey: 'dodged',
        });
      }
    }

    if (soldEarlyPct >= 0.08) {
      SOLD_EARLY_TIERS.forEach((tier, idx) => {
        if (soldEarlyPct >= tier && !ps.triggeredSoldEarlyTiers.has(tier)) {
          ps.triggeredSoldEarlyTiers.add(tier);
          if (idx === 0) {
            this.ui.onCallout({
              eyebrow: `卖飞 +${(soldEarlyPct * 100).toFixed(1)}%`,
              value: `少赚 ${formatYuanInt(missedAmount)}`,
              variant: 'green',
              size: 'lg',
              stickyKey: 'sold-early',
            });
          } else if (idx === 1) {
            this.ui.onCallout({
              eyebrow: '拍断大腿',
              value: `少赚 ${formatYuanInt(missedAmount)}`,
              variant: 'green',
              size: 'xl',
              stickyKey: 'sold-early',
            });
          } else {
            this.ui.onCallout({
              eyebrow: '踏空暴击',
              value: `少赚 ${formatYuanInt(missedAmount)}`,
              variant: 'green',
              size: 'xl',
              stickyKey: 'sold-early',
            });
          }
          this.sound.playSoldEarly();
          vibrate(18);
        }
      });
    }
  }

  private finishRound(busted: boolean, liquidated: boolean): void {
    // Force-settle any open / locked / queued / matching / limit-down position cleanly at final price
    if (this.position) {
      const pos = this.position;
      const finalPrice = this.market.getCurrentPrice();
      const grossFinalEquity = this.computePositionEquity(pos, finalPrice);
      const sellFee = this.feeFreeActive ? 0 : grossFinalEquity * SELL_FRICTION_RATE;
      this.totalFrictionCost += sellFee;

      let slippageCost = 0;
      let slippagePct = 0;
      if (pos.pendingSell) {
        slippagePct =
          pos.pendingSell.triggerPrice > 0
            ? Math.max(0, (pos.pendingSell.triggerPrice - finalPrice) / pos.pendingSell.triggerPrice)
            : 0;
        slippageCost = Math.max(0, pos.pendingSell.triggerEquity - grossFinalEquity);
        this.totalSlippageCost += slippageCost;
      }

      const finalEquity = Math.max(0, grossFinalEquity - sellFee);
      const pnlAmount = finalEquity - pos.buyEquity;
      const returnPct = pos.buyEquity > 0 ? pnlAmount / pos.buyEquity : 0;

      if (pos.entryDrawdownPct >= 0.08 && pnlAmount < 0) {
        this.knifeCatchLossCount += 1;
      }

      this.cashEquity = finalEquity;
      this.currentEquity = finalEquity;

      this.trades.push({
        id: this.nextTradeId++,
        buyIndex: pos.buyIndex,
        sellIndex: this.market.currentCandle.index,
        buyPrice: pos.buyPrice,
        sellPrice: finalPrice,
        buyEquity: pos.buyEquity,
        sellEquity: finalEquity,
        pnlAmount,
        returnPct,
        frictionCost: pos.buyFee + sellFee,
        slippageCost,
        slippagePct,
        sellMode: 'forced',
        maxEscapePct: 0,
        maxDodgedAmount: 0,
        maxSoldEarlyPct: 0,
        wasDipBuy: pos.entryDrawdownPct >= 0.13 && returnPct > 0.04,
        wasTopSell: false,
        maxLeverage: pos.maxLeverageUsed,
        holdCandles: Math.max(1, this.market.currentCandle.index - pos.buyIndex),
        entryTrendPct: pos.entryTrendPct,
      });

      this.markers.push({
        type: 'S',
        candleIndex: this.market.currentCandle.index,
        progress: this.market.candleProgress,
        price: finalPrice,
        returnPct,
        pnlAmount,
        leverage: pos.maxLeverageUsed,
      });

      this.position = null;
    }

    this.mode = 'ended';
    this.activeNews = null;
    this.liquidationWatchTimer = 0;

    const posterData: PosterRoundData = {
      candles: this.market.getRoundCandlesSnapshot(),
      markers: this.markers.map((m) => ({ ...m })),
      overnightGaps: this.market.overnightGaps.map((g) => ({ ...g })),
      basePrice: this.market.basePrice,
    };

    const summary = this.buildRoundSummary(busted, liquidated);
    const persistMeta = HoldAllInGame.saveHistory(summary);
    summary.unlockedCount = persistMeta.unlockedCount;
    summary.totalScenarios = HISTORICAL_SCENARIOS.length;
    summary.realUnlockedCount = persistMeta.realUnlockedCount;
    summary.totalRealSlices = REAL_MARKET_SLICES.length;
    summary.isNewUnlock = persistMeta.isNewUnlock;

    this.lastSummary = summary;
    this.lastPosterData = posterData;

    if (!liquidated) {
      this.sound.playRoundEnd(summary.totalPnl >= 0);
    }
    this.emitHud();
    this.ui.onRoundEnded(summary, posterData);
  }

  private estimateBeatPct(totalReturnPct: number, liquidated: boolean): number {
    if (liquidated) return 2;
    if (totalReturnPct <= -0.8) return 4;
    if (totalReturnPct < -0.4) return Math.round(8 + ((totalReturnPct + 0.8) / 0.4) * 14);
    if (totalReturnPct < 0) return Math.round(22 + ((totalReturnPct + 0.4) / 0.4) * 28);
    if (totalReturnPct < 0.25) return Math.round(52 + (totalReturnPct / 0.25) * 22);
    if (totalReturnPct < 0.75) return Math.round(74 + ((totalReturnPct - 0.25) / 0.5) * 16);
    if (totalReturnPct < 1.8) return Math.round(90 + ((totalReturnPct - 0.75) / 1.05) * 8);
    return 99;
  }

  private buildRoundSummary(busted: boolean, liquidated: boolean): RoundSummary {
    const finalEquity = liquidated ? 0 : Math.round(this.currentEquity);
    const totalPnl = finalEquity - INITIAL_EQUITY;
    const totalReturnPct = totalPnl / INITIAL_EQUITY;
    const tradeCount = this.trades.length;
    const winCount = this.trades.filter((t) => t.pnlAmount > 0).length;
    const winRate = tradeCount > 0 ? winCount / tradeCount : 0;

    let bestTradePct = 0;
    let bestTradePnl = 0;
    let maxDodgedAmount = 0;
    let maxEscapePct = 0;
    let topSellCount = 0;

    for (const t of this.trades) {
      if (t.returnPct > bestTradePct) {
        bestTradePct = t.returnPct;
        bestTradePnl = t.pnlAmount;
      }
      if (t.maxDodgedAmount > maxDodgedAmount) {
        maxDodgedAmount = t.maxDodgedAmount;
        maxEscapePct = t.maxEscapePct;
      }
      if (t.wasTopSell) topSellCount += 1;
    }

    const totalFrictionCost = Math.round(this.totalFrictionCost);
    const totalSlippageCost = Math.round(this.totalSlippageCost);
    const totalRealityDrag = totalFrictionCost + totalSlippageCost;

    // Exact Buy & Hold benchmark (120-day open->close for real tape; start->end price for scripted/classic)
    const buyHoldReturnPct = this.activeRealSlice
      ? this.activeRealSlice.buyHoldReturnPct
      : this.market.getStockPct();
    const buyHoldFinalEquity = Math.max(0, Math.round(INITIAL_EQUITY * (1 + buyHoldReturnPct)));
    const buyHoldPnl = buyHoldFinalEquity - INITIAL_EQUITY;
    const alphaPct = totalReturnPct - buyHoldReturnPct;
    const beatBuyHold = totalReturnPct > buyHoldReturnPct + 0.0001;

    const { title, quote } = this.gradePersona({
      busted,
      liquidated,
      maxLeverageUsed: this.maxLeverageUsedInRound,
      tradeCount,
      totalReturnPct,
      winRate,
      maxDodgedAmount,
      maxEscapePct,
      topSellCount,
      totalFrictionCost,
      totalSlippageCost,
      overnightNetPnl: this.overnightNetPnl,
      overnightBestGapPct: this.overnightBestGapPct,
      overnightWorstGapPct: this.overnightWorstGapPct,
      overnightLiquidated: this.overnightLiquidated,
      pinbarLiquidated: this.pinbarLiquidated,
      knifeCatchLossCount: this.knifeCatchLossCount,
    });

    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
      playMode: this.playMode,
      dailyDate: this.dailyDateKey ?? undefined,
      scenarioId: this.activeScenario?.id,
      scenarioTitle: this.activeScenario?.title,
      scenarioComment: this.activeScenario?.sharpComment,
      eraHint: this.activeScenario?.eraHint,
      realSliceId: this.activeRealSlice?.id,
      realSymbol: this.activeRealSlice?.symbol,
      realName: this.activeRealSlice?.name,
      realMarket: this.activeRealSlice?.market,
      realStartDate: this.activeRealSlice?.startDate,
      realEndDate: this.activeRealSlice?.endDate,
      realRegime: this.activeRealSlice?.regime,
      realRegimeLabel: this.activeRealSlice?.regimeLabel,
      realMaxDrawdownPct: this.activeRealSlice?.maxDrawdownPct,
      realAmplitudePct: this.activeRealSlice?.amplitudePct,
      buyHoldReturnPct,
      buyHoldFinalEquity,
      buyHoldPnl,
      alphaPct,
      beatBuyHold,
      finalEquity,
      initialEquity: INITIAL_EQUITY,
      totalReturnPct,
      totalPnl,
      tradeCount,
      winCount,
      winRate,
      bestTradePct,
      bestTradePnl,
      maxDodgedAmount: Math.round(maxDodgedAmount),
      maxEscapePct,
      topSellCount,
      maxLeverageUsed: this.maxLeverageUsedInRound,
      totalFrictionCost,
      totalSlippageCost,
      totalRealityDrag,
      overnightTradesCount: this.overnightTradesCount,
      overnightNetPnl: Math.round(this.overnightNetPnl),
      overnightBestGapPct: this.overnightBestGapPct,
      overnightWorstGapPct: this.overnightWorstGapPct,
      overnightLiquidated: this.overnightLiquidated,
      pinbarLiquidated: this.pinbarLiquidated,
      limitDownTrapCount: this.limitDownTrapCount,
      knifeCatchLossCount: this.knifeCatchLossCount,
      busted,
      liquidated,
      beatPct: this.estimateBeatPct(totalReturnPct, liquidated),
      isRevived: this.usedRewindInRound || undefined,
      usedFeeFree: this.feeFreeActive || undefined,
      usedLiqShield: this.usedLiqShieldInRound || undefined,
      personaTitle: title,
      personaQuote: quote,
    };
  }

  private gradePersona(s: {
    busted: boolean;
    liquidated: boolean;
    maxLeverageUsed: LeverageTier;
    tradeCount: number;
    totalReturnPct: number;
    winRate: number;
    maxDodgedAmount: number;
    maxEscapePct: number;
    topSellCount: number;
    totalFrictionCost: number;
    totalSlippageCost: number;
    overnightNetPnl: number;
    overnightBestGapPct: number;
    overnightWorstGapPct: number;
    overnightLiquidated: boolean;
    pinbarLiquidated: boolean;
    knifeCatchLossCount: number;
  }): { title: string; quote: string } {
    // 1. Signature v3 realistic liquidation / catastrophe titles
    if (s.pinbarLiquidated) {
      return {
        title: '插针爆破受害者',
        quote: '一根下影线精准定点爆破，刚把你清仓行情就原地起飞。',
      };
    }
    if (s.overnightLiquidated) {
      return {
        title: '核按钮接盘侠',
        quote: '满仓带杠杆赌明天，次日竞价直接一记隔夜核按钮送走。',
      };
    }
    if (s.liquidated) {
      if (s.maxLeverageUsed === 5) {
        return s.tradeCount <= 1
          ? {
              title: '五倍杠杆慈善家',
              quote: '五倍拉满，秒捐十万。交易所今晚给你留了贵宾席。',
            }
          : {
              title: '合约战神（阵亡）',
              quote: '前几笔操作如神，最后一波五倍杠杆把江山全送了回去。',
            };
      }
      return {
        title: '天台 VIP',
        quote: '三倍杠杆穿仓直达天台，风有点大，但下次一定翻本。',
      };
    }
    if (s.busted) {
      return {
        title: '天台 VIP',
        quote: '风有点大，但下次满仓一定能翻本。',
      };
    }
    if (s.tradeCount === 0) {
      return {
        title: '空仓看戏大师',
        quote: '只要我不出手，庄家和券商就永远割不到我。',
      };
    }

    // 2. Signature v3 realistic behavioral titles
    if (s.overnightBestGapPct >= 0.06 && s.overnightNetPnl >= 12_000 && s.totalReturnPct >= 0.2) {
      return {
        title: '隔夜赌神',
        quote: '别人收盘吓得空仓避险，你满仓过夜直接睡出暴涨跳空！',
      };
    }
    if (s.overnightWorstGapPct <= -0.06 && s.overnightNetPnl <= -8_000 && s.totalReturnPct < 0) {
      return {
        title: '核按钮接盘侠',
        quote: '心存侥幸满仓过夜，次日竞价直接把门焊死闷杀出局。',
      };
    }
    if ((s.tradeCount >= 8 || s.totalFrictionCost >= 3_000) && s.totalReturnPct < 0.12) {
      return {
        title: '券商年度 VIP',
        quote: '行情没赚到几个钱，但券商营业部年底已经给你备好果篮。',
      };
    }
    if (s.knifeCatchLossCount >= 2 && s.totalReturnPct <= -0.15) {
      return {
        title: '半山腰抄底王',
        quote: '跌 10% 抄一次、再跌 10% 补一次，硬生生把短线抄成了股东。',
      };
    }

    // 3. Classic performance tier titles
    if (s.totalReturnPct >= 1.5 && s.maxLeverageUsed >= 3) {
      return {
        title: '杠杆修罗',
        quote: '在强平线边缘刀尖舔血，把高倍杠杆玩成了印钞机。',
      };
    }
    if (s.totalReturnPct >= 1.2) {
      return {
        title: '游资总舵主',
        quote: '龙虎榜榜一常驻嘉宾，主力见了都要敬三分。',
      };
    }
    if (
      s.totalReturnPct >= 0.05 &&
      ((s.topSellCount >= 1 && s.maxEscapePct >= 0.15) || s.maxDodgedAmount >= 20_000)
    ) {
      return {
        title: '逃顶之神',
        quote: '每次都在瀑布前毫秒抽身，精准避开核按钮。',
      };
    }
    if (s.totalReturnPct >= 0.45) {
      return {
        title: '妖股收割机',
        quote: '主升浪吃满、回撤少挨，盘感已经进化到满级。',
      };
    }
    if (s.totalReturnPct >= 0.15) {
      return {
        title: '波段大师',
        quote: '节奏拿捏稳准狠，扣除摩擦依旧稳稳复利。',
      };
    }
    if (s.totalReturnPct >= 0) {
      return {
        title: '稳健老股民',
        quote: '在真实盘口摩擦下还能保住本金盈利，已经跑赢大半散户。',
      };
    }
    if (s.totalReturnPct > -0.18) {
      return {
        title: '过山车乘客',
        quote: '账面浮盈过、心跳加速过，最后给券商交了一张门票钱。',
      };
    }
    if (s.totalReturnPct > -0.4) {
      return {
        title: '山顶站岗员',
        quote: '追高时最勇敢，吃面时最安静，风雪里独自守望。',
      };
    }
    return {
      title: '反向指标',
      quote: '你的买卖点如果反着做，现在已经在挑游艇了。',
    };
  }

  private getClueLabel(): string {
    if (this.playMode === 'real') {
      return '真实盲测 · 120日实盘';
    }
    if (this.playMode === 'daily-real') {
      const dateStr = this.dailyDateKey ?? getTodayDateKey();
      return `每日真盘 #${dateStr}`;
    }
    if (this.playMode === 'history') {
      return this.activeScenario?.eraHint ?? '神秘历史剧本';
    }
    return '经典随机 · 真实盘口';
  }

  private emitHud(): void {
    const holdingProfit = this.position
      ? this.position.liveEquity >= this.position.buyEquity
      : this.currentEquity >= INITIAL_EQUITY;

    const today = getTodayDateKey();
    const store = HoldAllInGame.loadHistory();
    const dailyCompletedToday = Boolean(store.dailyRealRecords[today]?.completed);

    this.ui.onHudUpdate({
      mode: this.mode,
      playMode: this.playMode,
      equity: this.currentEquity,
      initialEquity: INITIAL_EQUITY,
      holding: this.position !== null,
      holdingProfit,
      leverage: this.position?.leverage ?? 1,
      tradeCount: this.trades.length,
      remainingSec: this.market.getRemainingSeconds(),
      progress: this.market.getRoundProgress(),
      clueLabel: this.getClueLabel(),
      dailyCompletedToday,
      activeNews: this.activeNews,
      currentDay: this.market.currentDay,
      totalDays: this.market.getTotalDays(),
      preCloseWarningSec: this.mode === 'playing' ? this.market.getPreCloseWarningSec() : null,
      overnightPauseRemaining: this.mode === 'playing' ? this.market.overnightPauseRemaining : 0,
      lockRemaining: this.position?.lockRemaining ?? 0,
      lockTotal: LOCK_DURATION_SEC,
      sellQueued: this.position?.sellQueued ?? false,
      pendingSell: this.position?.pendingSell ?? null,
      totalFrictionCost: this.totalFrictionCost,
      totalSlippageCost: this.totalSlippageCost,
      feeFreeActive: this.feeFreeActive,
      liqShieldRemaining: this.liqShieldRemaining,
      usedRewindInRound: this.usedRewindInRound,
      awaitingRewindDecision: this.awaitingRewindDecision,
    });
  }

  public static loadHistory(): HistoryStore {
    const empty: HistoryStore = {
      bestEquity: INITIAL_EQUITY,
      totalRounds: 0,
      records: [],
      unlockedScenarioIds: [],
      dailyRecords: {},
      unlockedRealSliceIds: [],
      dailyRealRecords: {},
      realRoundsCount: 0,
      realBeatBuyHoldCount: 0,
    };
    try {
      const raw = platform.storage.getItem(HISTORY_STORAGE_KEY);
      if (!raw) return empty;
      const parsed = JSON.parse(raw) as Partial<HistoryStore>;
      return {
        bestEquity: typeof parsed.bestEquity === 'number' ? parsed.bestEquity : INITIAL_EQUITY,
        totalRounds: typeof parsed.totalRounds === 'number' ? parsed.totalRounds : 0,
        records: Array.isArray(parsed.records) ? parsed.records : [],
        unlockedScenarioIds: Array.isArray(parsed.unlockedScenarioIds) ? parsed.unlockedScenarioIds : [],
        dailyRecords:
          parsed.dailyRecords && typeof parsed.dailyRecords === 'object' ? parsed.dailyRecords : {},
        unlockedRealSliceIds: Array.isArray(parsed.unlockedRealSliceIds)
          ? parsed.unlockedRealSliceIds
          : [],
        dailyRealRecords:
          parsed.dailyRealRecords && typeof parsed.dailyRealRecords === 'object'
            ? parsed.dailyRealRecords
            : {},
        realRoundsCount: typeof parsed.realRoundsCount === 'number' ? parsed.realRoundsCount : 0,
        realBeatBuyHoldCount:
          typeof parsed.realBeatBuyHoldCount === 'number' ? parsed.realBeatBuyHoldCount : 0,
      };
    } catch {
      return empty;
    }
  }

  public static saveHistory(summary: RoundSummary): {
    unlockedCount: number;
    realUnlockedCount: number;
    isNewUnlock: boolean;
  } {
    try {
      const store = HoldAllInGame.loadHistory();
      store.totalRounds += 1;
      if (summary.finalEquity > store.bestEquity) {
        store.bestEquity = summary.finalEquity;
      }

      let isNewUnlock = false;
      if (summary.scenarioId && !store.unlockedScenarioIds.includes(summary.scenarioId)) {
        store.unlockedScenarioIds.push(summary.scenarioId);
        isNewUnlock = true;
      }
      if (summary.realSliceId && !store.unlockedRealSliceIds.includes(summary.realSliceId)) {
        store.unlockedRealSliceIds.push(summary.realSliceId);
        isNewUnlock = true;
      }

      if (summary.playMode === 'real' || summary.playMode === 'daily-real') {
        store.realRoundsCount += 1;
        if (summary.beatBuyHold) {
          store.realBeatBuyHoldCount += 1;
        }
      }

      // Revived rounds do NOT pollute pure daily real-market records
      if (summary.playMode === 'daily-real' && summary.dailyDate && !summary.isRevived) {
        const prev: DailyRecord | undefined = store.dailyRealRecords[summary.dailyDate];
        store.dailyRealRecords[summary.dailyDate] = {
          date: summary.dailyDate,
          completed: true,
          bestEquity: prev ? Math.max(prev.bestEquity, summary.finalEquity) : summary.finalEquity,
          bestReturnPct: prev
            ? Math.max(prev.bestReturnPct, summary.totalReturnPct)
            : summary.totalReturnPct,
          attempts: (prev?.attempts ?? 0) + 1,
          scenarioId: summary.realSliceId ?? prev?.scenarioId ?? '',
        };
      }

      store.records.unshift(summary);
      if (store.records.length > 30) {
        store.records = store.records.slice(0, 30);
      }
      platform.storage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(store));
      return {
        unlockedCount: store.unlockedScenarioIds.length,
        realUnlockedCount: store.unlockedRealSliceIds.length,
        isNewUnlock,
      };
    } catch {
      return { unlockedCount: 0, realUnlockedCount: 0, isNewUnlock: false };
    }
  }

  public static clearHistory(): void {
    platform.storage.removeItem(HISTORY_STORAGE_KEY);
  }
}
