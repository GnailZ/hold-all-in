import { SoundEngine } from './audio';
import { KLineChart } from './chart';
import { MonsterMarket } from './market';
import {
  HISTORICAL_SCENARIOS,
  createRng,
  generateClassicNewsEvents,
  getDailyChallengeSpec,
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
  PlayMode,
  PosterRoundData,
  PostSellTracker,
  RoundSummary,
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
  onAtmosphere: (kind: 'surge' | 'escape' | 'crash' | 'dip' | 'liquidation', intensity: number) => void;
  onRoundEnded: (summary: RoundSummary, posterData: PosterRoundData) => void;
}

const HISTORY_STORAGE_KEY = 'hold_all_in_history_v1';
const INITIAL_EQUITY = 100_000;
const BUST_EQUITY_THRESHOLD = 1_500;
const NEWS_COUNTDOWN_SEC = 1.5;
const NEWS_IMPACT_LINGER_SEC = 1.45;
const PROFIT_MILESTONES = [5_000, 10_000, 20_000, 30_000, 50_000, 80_000, 120_000, 200_000, 350_000];
const LOSS_MILESTONES = [5_000, 10_000, 20_000, 30_000, 50_000];
const ESCAPE_TIERS = [0.05, 0.1, 0.2, 0.3, 0.4];
const SOLD_EARLY_TIERS = [0.08, 0.16, 0.28];

function formatYuanInt(val: number): string {
  return `¥${Math.round(Math.abs(val)).toLocaleString('en-US')}`;
}

function vibrate(pattern: number | number[]): void {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    const ua = (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } }).userActivation;
    if (ua && !ua.hasBeenActive) return;
    navigator.vibrate(pattern);
  } catch {
    // ignore unsupported browsers
  }
}

export class HoldAllInGame {
  public readonly market: MonsterMarket;
  public readonly chart: KLineChart;
  public readonly sound: SoundEngine;

  private ui: GameUICallbacks;
  private mode: GameMode = 'demo';
  private playMode: PlayMode = 'history';

  // Active scenario & deterministic daily challenge state
  private activeScenario: HistoricalScenario | null = null;
  private lastScenarioId: string | undefined = undefined;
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

  // High-water tracking
  private roundPeakReturnPct = 0.08;
  private bestSingleTradePct = 0.04;
  private lastPeakCalloutMs = 0;

  // Last round summary & poster snapshot (in memory)
  public lastSummary: RoundSummary | null = null;
  public lastPosterData: PosterRoundData | null = null;

  // Loop
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private isPaused = false;

  constructor(canvas: HTMLCanvasElement, ui: GameUICallbacks) {
    this.ui = ui;
    this.sound = new SoundEngine();
    this.chart = new KLineChart(canvas);

    // Prepare initial blind-box scenario for demo preview
    this.prepareScenarioForMode('history');
    this.market = new MonsterMarket(true, {
      scenario: this.activeScenario,
      seed: this.activeSeed,
    });
    this.emitHud();
  }

  private prepareScenarioForMode(playMode: PlayMode): void {
    this.playMode = playMode;
    if (playMode === 'daily') {
      const daily = getDailyChallengeSpec(getTodayDateKey());
      this.dailyDateKey = daily.dateKey;
      this.activeSeed = daily.seed;
      this.activeScenario = daily.scenario;
      this.newsQueue = daily.scenario.newsEvents.map((n) => ({ ...n }));
    } else if (playMode === 'history') {
      const store = HoldAllInGame.loadHistory();
      const picked = pickBlindBoxScenario(store.unlockedScenarioIds, this.lastScenarioId);
      this.dailyDateKey = null;
      this.activeSeed = null;
      this.activeScenario = picked;
      this.lastScenarioId = picked.id;
      this.newsQueue = picked.newsEvents.map((n) => ({ ...n }));
    } else {
      this.dailyDateKey = null;
      this.activeSeed = null;
      this.activeScenario = null;
      const classicSeed = Math.floor(Math.random() * 0xffffffff);
      this.newsQueue = generateClassicNewsEvents(createRng(classicSeed));
    }
    this.triggeredNewsIds.clear();
    this.activeNews = null;
    this.newsImpactFlash = 0;
  }

  public setPlayMode(newMode: PlayMode): void {
    if (this.playMode === newMode && this.mode === 'demo') return;
    this.position = null;
    this.postSell = null;
    this.markers = [];
    this.trades = [];
    this.cashEquity = INITIAL_EQUITY;
    this.currentEquity = INITIAL_EQUITY;
    this.maxLeverageUsedInRound = 1;
    this.mode = 'demo';
    this.ui.onClearStickyCallouts();

    this.prepareScenarioForMode(newMode);
    this.market.reset(true, {
      scenario: this.activeScenario,
      seed: this.activeSeed,
    });
    this.chart.resetAxis();
    this.emitHud();
  }

  public getPlayMode(): PlayMode {
    return this.playMode;
  }

  public getActiveScenario(): HistoricalScenario | null {
    return this.activeScenario;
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

  public startLoop(): void {
    if (this.rafId !== null) return;
    this.lastFrameMs = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.06, Math.max(0.001, (now - this.lastFrameMs) / 1000));
      this.lastFrameMs = now;
      this.update(dt, now);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public setPaused(paused: boolean): void {
    this.isPaused = paused;
    if (!paused) {
      this.lastFrameMs = performance.now();
    }
  }

  public getMode(): GameMode {
    return this.mode;
  }

  public isHolding(): boolean {
    return this.position !== null;
  }

  /**
   * Start a fresh live round in the current PlayMode.
   */
  public startNewRound(fromDemoSeamless = false): void {
    this.mode = 'playing';
    this.cashEquity = INITIAL_EQUITY;
    this.currentEquity = INITIAL_EQUITY;
    this.position = null;
    this.postSell = null;
    this.markers = [];
    this.trades = [];
    this.nextTradeId = 1;
    this.maxLeverageUsedInRound = 1;
    this.roundPeakReturnPct = 0.08;
    this.bestSingleTradePct = 0.04;
    this.lastPeakCalloutMs = 0;
    this.triggeredNewsIds.clear();
    this.activeNews = null;
    this.newsImpactFlash = 0;
    this.ui.onClearStickyCallouts();

    if (fromDemoSeamless) {
      // Keep the already-prepared scenario/seed from demo preview!
      this.market.transitionDemoToLive({
        scenario: this.activeScenario,
        seed: this.activeSeed,
      });
    } else {
      // Pick fresh scenario for blind-box/classic, or deterministic today's seed for daily
      this.prepareScenarioForMode(this.playMode);
      this.market.reset(false, {
        scenario: this.activeScenario,
        seed: this.activeSeed,
      });
      this.chart.resetAxis();
    }

    this.emitHud();
  }

  /** Called when the player presses and holds the action button / Space */
  public pressHold(): void {
    this.sound.unlock();
    if (this.mode === 'ended') return;

    if (this.mode === 'demo') {
      this.startNewRound(true);
    }

    if (this.position !== null) return;

    const price = this.market.getCurrentPrice();
    const drawdown = this.market.getRecentDrawdownPct(18);

    this.postSell = null;
    this.ui.onClearStickyCallouts();

    this.position = {
      buyIndex: this.market.currentCandle.index,
      buyProgress: this.market.candleProgress,
      buyPrice: price,
      buyEquity: this.cashEquity,
      leverage: 1,
      maxLeverageUsed: 1,
      marginAnchorPrice: price,
      marginAnchorEquity: this.cashEquity,
      liquidationPrice: null,
      liveEquity: this.cashEquity,
      peakPnl: 0,
      troughPnl: 0,
      entryDrawdownPct: drawdown,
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
   * Adjust live leverage tier (1x / 3x / 5x) while holding.
   * Re-anchors isolated margin cleanly so equity is 100% continuous with zero jump!
   */
  public setLeverage(tier: LeverageTier): void {
    if (this.mode !== 'playing' || !this.position) return;
    const pos = this.position;
    if (pos.leverage === tier) return;

    const prevTier = pos.leverage;
    const price = this.market.getCurrentPrice();

    // Lock current continuous equity as the new margin anchor -> zero discontinuity
    const safeEquity = Number.isFinite(pos.liveEquity) ? Math.max(0, pos.liveEquity) : 0;
    pos.marginAnchorPrice = price;
    pos.marginAnchorEquity = safeEquity;
    pos.leverage = tier;
    pos.liquidationPrice = tier > 1 ? price * (1 - 1 / tier) : null;

    if (tier > pos.maxLeverageUsed) pos.maxLeverageUsed = tier;
    if (tier > this.maxLeverageUsedInRound) this.maxLeverageUsedInRound = tier;

    this.sound.playLeverageShift(tier, prevTier);
    vibrate(tier === 5 ? [14, 16, 22] : tier === 3 ? 12 : 8);

    this.emitHud();
  }

  /** Step leverage up or down (keyboard W/ArrowUp/Shift or S/ArrowDown) */
  public stepLeverage(direction: 1 | -1): void {
    if (!this.position) return;
    const tiers: LeverageTier[] = [1, 3, 5];
    const idx = tiers.indexOf(this.position.leverage);
    const nextIdx = Math.max(0, Math.min(tiers.length - 1, idx + direction));
    this.setLeverage(tiers[nextIdx]);
  }

  /** Called when the player releases the button / Space */
  public releaseHold(): void {
    if (this.mode !== 'playing' || !this.position) return;

    const pos = this.position;
    const sellPrice = this.market.getCurrentPrice();
    const newEquity = Number.isFinite(pos.liveEquity) ? Math.max(0, pos.liveEquity) : 0;
    const pnlAmount = newEquity - pos.buyEquity;
    const returnPct = pos.buyEquity > 0 ? pnlAmount / pos.buyEquity : 0;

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
      maxEscapePct: 0,
      maxDodgedAmount: 0,
      maxSoldEarlyPct: 0,
      wasDipBuy: pos.entryDrawdownPct >= 0.13 && returnPct > 0.04,
      wasTopSell: false,
      maxLeverage: pos.maxLeverageUsed,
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

    if (this.newsImpactFlash > 0) {
      this.newsImpactFlash = Math.max(0, this.newsImpactFlash - dt * 1.6);
    }

    if (this.mode !== 'ended') {
      const step = this.market.step(dt);
      const price = step.price;

      if (this.mode === 'playing') {
        this.updateBreakingNews(dt);

        if (this.position) {
          const liquidated = this.updateHoldingState(price, step.prevPrice, nowMs);
          if (liquidated) {
            this.renderChart(dt, nowMs);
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

    this.renderChart(dt, nowMs);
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
    // 1. Check if a scheduled news event should trigger now
    if (!this.activeNews) {
      const elapsed = this.market.roundCandlesElapsed;
      for (const spec of this.newsQueue) {
        if (!this.triggeredNewsIds.has(spec.id) && elapsed >= spec.triggerCandle) {
          this.triggeredNewsIds.add(spec.id);
          this.activeNews = {
            spec,
            phase: 'countdown',
            countdownRemaining: NEWS_COUNTDOWN_SEC,
            totalCountdown: NEWS_COUNTDOWN_SEC,
            impactRemaining: NEWS_IMPACT_LINGER_SEC,
          };
          this.sound.playNewsAlert(spec.tagType);
          vibrate(10);
          break;
        }
      }
      return;
    }

    // 2. Advance active news countdown / impact linger
    if (this.activeNews.phase === 'countdown') {
      this.activeNews.countdownRemaining = Math.max(0, this.activeNews.countdownRemaining - dt);
      if (this.activeNews.countdownRemaining <= 0) {
        const spec = this.activeNews.spec;
        this.activeNews.phase = 'impact';
        this.newsImpactFlash = 1;
        this.market.injectNewsShock(spec);

        // Drama on impact (especially for 30% anti-pattern twists!)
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
  private updateHoldingState(price: number, prevPrice: number, nowMs: number): boolean {
    const pos = this.position!;

    // Compute exact continuous isolated-margin leveraged equity
    const deltaPct = pos.marginAnchorPrice > 0 ? (price - pos.marginAnchorPrice) / pos.marginAnchorPrice : 0;
    const rawEquity = pos.marginAnchorEquity * (1 + deltaPct * pos.leverage);
    const liveEquity = Number.isFinite(rawEquity) ? Math.max(0, rawEquity) : 0;

    // Check strict liquidation trigger for 3x / 5x leverage
    if (
      pos.leverage > 1 &&
      (liveEquity <= 0 || (pos.liquidationPrice !== null && price <= pos.liquidationPrice))
    ) {
      this.triggerLiquidation(price);
      return true;
    }

    pos.liveEquity = liveEquity;
    this.currentEquity = liveEquity;

    const tradePnl = liveEquity - pos.buyEquity;
    const tradeReturnPct = pos.buyEquity > 0 ? tradePnl / pos.buyEquity : 0;
    const totalPnl = liveEquity - INITIAL_EQUITY;
    const totalReturnPct = totalPnl / INITIAL_EQUITY;

    if (tradePnl > pos.peakPnl) pos.peakPnl = tradePnl;
    if (tradePnl < pos.troughPnl) pos.troughPnl = tradePnl;

    const stepDeltaPct = prevPrice > 0 ? (price - prevPrice) / prevPrice : 0;
    this.sound.playHoldTick(tradeReturnPct, stepDeltaPct, pos.leverage);

    // 1. Profit / Loss RMB milestones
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

    // 2. Round-high total return celebration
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

    // 3. Special badges while holding: 精准抄底 & 深V反杀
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
  private triggerLiquidation(price: number): void {
    const pos = this.position!;
    const liqPrice = pos.liquidationPrice ?? price;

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
      maxEscapePct: 0,
      maxDodgedAmount: 0,
      maxSoldEarlyPct: 0,
      wasDipBuy: false,
      wasTopSell: false,
      maxLeverage: pos.maxLeverageUsed,
      wasLiquidated: true,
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
    this.ui.onTopBanner('💥 爆仓归零！', 'red');
    this.ui.onCallout({
      eyebrow: '强平爆仓 · 归零',
      value: '¥0',
      variant: 'red',
      size: 'xl',
    });

    this.finishRound(true, true);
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
    // Auto-close any open position cleanly at final price
    if (this.position) {
      const pos = this.position;
      const finalPrice = this.market.getCurrentPrice();
      const finalEquity = Number.isFinite(pos.liveEquity) ? Math.max(0, pos.liveEquity) : 0;
      const pnlAmount = finalEquity - pos.buyEquity;
      const returnPct = pos.buyEquity > 0 ? pnlAmount / pos.buyEquity : 0;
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
        maxEscapePct: 0,
        maxDodgedAmount: 0,
        maxSoldEarlyPct: 0,
        wasDipBuy: pos.entryDrawdownPct >= 0.13 && returnPct > 0.04,
        wasTopSell: false,
        maxLeverage: pos.maxLeverageUsed,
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

    const posterData: PosterRoundData = {
      candles: this.market.getRoundCandlesSnapshot(),
      markers: this.markers.map((m) => ({ ...m })),
      basePrice: this.market.basePrice,
    };

    const summary = this.buildRoundSummary(busted, liquidated);
    const persistMeta = HoldAllInGame.saveHistory(summary);
    summary.unlockedCount = persistMeta.unlockedCount;
    summary.totalScenarios = HISTORICAL_SCENARIOS.length;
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
    if (totalReturnPct < 0) return Math.round(22 + ((totalReturnPct + 0.4) / 0.4) * 26);
    if (totalReturnPct < 0.25) return Math.round(50 + (totalReturnPct / 0.25) * 22);
    if (totalReturnPct < 0.75) return Math.round(72 + ((totalReturnPct - 0.25) / 0.5) * 17);
    if (totalReturnPct < 1.8) return Math.round(89 + ((totalReturnPct - 0.75) / 1.05) * 8);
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
      busted,
      liquidated,
      beatPct: this.estimateBeatPct(totalReturnPct, liquidated),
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
  }): { title: string; quote: string } {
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
        quote: '只要我不出手，庄家就永远割不到我。',
      };
    }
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
    if ((s.topSellCount >= 1 && s.maxEscapePct >= 0.15) || s.maxDodgedAmount >= 20_000) {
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
        quote: '节奏拿捏稳准狠，复利机器正在轰鸣运转。',
      };
    }
    if (s.totalReturnPct >= 0) {
      return {
        title: '稳健老股民',
        quote: '虽然没吃成大胖子，但保住本金就是胜利。',
      };
    }
    if (s.totalReturnPct > -0.18) {
      return {
        title: '过山车乘客',
        quote: '账面浮盈过、心跳加速过，最后买了一张体验券。',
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
    if (this.playMode === 'daily') {
      const dateStr = this.dailyDateKey ?? getTodayDateKey();
      const shortEra = this.activeScenario
        ? this.activeScenario.eraHint.replace(/^神秘标的\s*·\s*/, '')
        : '';
      return shortEra ? `#${dateStr} · ${shortEra}` : `每日挑战 #${dateStr}`;
    }
    if (this.playMode === 'history') {
      return this.activeScenario?.eraHint ?? '神秘历史盲盒';
    }
    return '经典妖股剧本';
  }

  private emitHud(): void {
    const holdingProfit = this.position
      ? this.position.liveEquity >= this.position.buyEquity
      : this.currentEquity >= INITIAL_EQUITY;

    const today = getTodayDateKey();
    const store = HoldAllInGame.loadHistory();
    const dailyCompletedToday = Boolean(store.dailyRecords[today]?.completed);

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
    });
  }

  public static loadHistory(): HistoryStore {
    try {
      const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
      if (!raw) {
        return {
          bestEquity: INITIAL_EQUITY,
          totalRounds: 0,
          records: [],
          unlockedScenarioIds: [],
          dailyRecords: {},
        };
      }
      const parsed = JSON.parse(raw) as Partial<HistoryStore>;
      return {
        bestEquity: typeof parsed.bestEquity === 'number' ? parsed.bestEquity : INITIAL_EQUITY,
        totalRounds: typeof parsed.totalRounds === 'number' ? parsed.totalRounds : 0,
        records: Array.isArray(parsed.records) ? parsed.records : [],
        unlockedScenarioIds: Array.isArray(parsed.unlockedScenarioIds) ? parsed.unlockedScenarioIds : [],
        dailyRecords:
          parsed.dailyRecords && typeof parsed.dailyRecords === 'object' ? parsed.dailyRecords : {},
      };
    } catch {
      return {
        bestEquity: INITIAL_EQUITY,
        totalRounds: 0,
        records: [],
        unlockedScenarioIds: [],
        dailyRecords: {},
      };
    }
  }

  public static saveHistory(summary: RoundSummary): { unlockedCount: number; isNewUnlock: boolean } {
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

      if (summary.playMode === 'daily' && summary.dailyDate) {
        const prev: DailyRecord | undefined = store.dailyRecords[summary.dailyDate];
        store.dailyRecords[summary.dailyDate] = {
          date: summary.dailyDate,
          completed: true,
          bestEquity: prev ? Math.max(prev.bestEquity, summary.finalEquity) : summary.finalEquity,
          bestReturnPct: prev
            ? Math.max(prev.bestReturnPct, summary.totalReturnPct)
            : summary.totalReturnPct,
          attempts: (prev?.attempts ?? 0) + 1,
          scenarioId: summary.scenarioId ?? prev?.scenarioId ?? '',
        };
      }

      store.records.unshift(summary);
      if (store.records.length > 30) {
        store.records = store.records.slice(0, 30);
      }
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(store));
      return { unlockedCount: store.unlockedScenarioIds.length, isNewUnlock };
    } catch {
      return { unlockedCount: 0, isNewUnlock: false };
    }
  }

  public static clearHistory(): void {
    try {
      localStorage.removeItem(HISTORY_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}
