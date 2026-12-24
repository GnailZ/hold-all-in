import { SoundEngine } from './audio';
import { KLineChart } from './chart';
import { MonsterMarket } from './market';
import type {
  ActivePosition,
  CompletedTrade,
  GameMode,
  HistoryStore,
  PostSellTracker,
  RoundSummary,
  TradeMarker,
} from './types';

export interface GameUICallbacks {
  onHudUpdate: (hud: {
    mode: GameMode;
    equity: number;
    initialEquity: number;
    holding: boolean;
    holdingProfit: boolean;
    tradeCount: number;
    remainingSec: number;
    progress: number;
  }) => void;
  onTopBanner: (text: string, variant: 'gold' | 'red' | 'green') => void;
  onCallout: (payload: {
    eyebrow?: string;
    value: string;
    variant: 'red' | 'green' | 'gold' | 'white';
    size?: 'md' | 'lg' | 'xl';
    stickyKey?: string;
  }) => void;
  onClearStickyCallouts: () => void;
  onAtmosphere: (kind: 'surge' | 'escape' | 'crash' | 'dip', intensity: number) => void;
  onRoundEnded: (summary: RoundSummary) => void;
}

const HISTORY_STORAGE_KEY = 'hold_all_in_history_v1';
const INITIAL_EQUITY = 100_000;
const BUST_EQUITY_THRESHOLD = 1_500;
const PROFIT_MILESTONES = [5_000, 10_000, 20_000, 30_000, 50_000, 80_000, 120_000, 200_000];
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

  // Financial state
  private cashEquity = INITIAL_EQUITY;
  private currentEquity = INITIAL_EQUITY;
  private position: ActivePosition | null = null;
  private postSell: PostSellTracker | null = null;
  private markers: TradeMarker[] = [];
  private trades: CompletedTrade[] = [];
  private nextTradeId = 1;

  // High-water tracking for emotional callouts
  private roundPeakReturnPct = 0.08;
  private bestSingleTradePct = 0.04;
  private lastPeakCalloutMs = 0;

  // Loop
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private isPaused = false;

  constructor(canvas: HTMLCanvasElement, ui: GameUICallbacks) {
    this.ui = ui;
    this.sound = new SoundEngine();
    this.market = new MonsterMarket(true);
    this.chart = new KLineChart(canvas);
    this.emitHud();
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
   * Start a fresh live round.
   * If fromDemoSeamless is true, keeps the existing candles on screen and immediately buys.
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
    this.roundPeakReturnPct = 0.08;
    this.bestSingleTradePct = 0.04;
    this.lastPeakCalloutMs = 0;
    this.ui.onClearStickyCallouts();

    if (fromDemoSeamless) {
      this.market.transitionDemoToLive();
    } else {
      this.market.reset(false);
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

    // Clear post-sell escape tracking once re-entering
    this.postSell = null;
    this.ui.onClearStickyCallouts();

    this.position = {
      buyIndex: this.market.currentCandle.index,
      buyProgress: this.market.candleProgress,
      buyPrice: price,
      buyEquity: this.cashEquity,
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
    });

    this.sound.playBuy();
    vibrate(12);
    this.emitHud();
  }

  /** Called when the player releases the button / Space */
  public releaseHold(): void {
    if (this.mode !== 'playing' || !this.position) return;

    const pos = this.position;
    const sellPrice = this.market.getCurrentPrice();
    const returnPct = (sellPrice - pos.buyPrice) / pos.buyPrice;
    const newEquity = Math.max(0, pos.buyEquity * (sellPrice / pos.buyPrice));
    const pnlAmount = newEquity - pos.buyEquity;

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
    };
    this.trades.push(trade);

    this.markers.push({
      type: 'S',
      candleIndex: this.market.currentCandle.index,
      progress: this.market.candleProgress,
      price: sellPrice,
      returnPct,
      pnlAmount,
    });

    this.position = null;

    // Begin post-sell escape/sold-early drama tracking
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

    // Big single-trade high callout (like Frame 9: `本局新高一笔 +68.0%`)
    if (returnPct >= 0.05 && returnPct > this.bestSingleTradePct) {
      this.bestSingleTradePct = returnPct;
      this.ui.onCallout({
        eyebrow: '本局新高一笔',
        value: `+${(returnPct * 100).toFixed(1)}%`,
        variant: 'red',
        size: 'xl',
      });
      if (returnPct >= 0.18) {
        this.ui.onAtmosphere('surge', Math.min(1, returnPct * 2));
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

    // Immediate "卖在最高点" hint if selling right near a parabolic peak (>+25% trade near high)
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

  private update(dt: number, nowMs: number): void {
    if (this.isPaused) return;

    if (this.mode !== 'ended') {
      const step = this.market.step(dt);
      const price = step.price;

      if (this.mode === 'playing') {
        if (this.position) {
          this.updateHoldingState(price, step.prevPrice, nowMs);
        } else if (this.postSell) {
          this.updatePostSellState(price, nowMs);
        }

        // Check bust condition
        if (this.currentEquity <= BUST_EQUITY_THRESHOLD) {
          this.finishRound(true);
        } else if (step.roundComplete) {
          this.finishRound(false);
        }

        this.emitHud();
      }
    }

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
      },
      dt,
    );
  }

  private updateHoldingState(price: number, prevPrice: number, nowMs: number): void {
    const pos = this.position!;
    const liveEquity = Math.max(0, pos.buyEquity * (price / pos.buyPrice));
    this.currentEquity = liveEquity;

    const tradePnl = liveEquity - pos.buyEquity;
    const tradeReturnPct = (price - pos.buyPrice) / pos.buyPrice;
    const totalPnl = liveEquity - INITIAL_EQUITY;
    const totalReturnPct = totalPnl / INITIAL_EQUITY;

    if (tradePnl > pos.peakPnl) pos.peakPnl = tradePnl;
    if (tradePnl < pos.troughPnl) pos.troughPnl = tradePnl;

    // Rhythmic restrained audio tick
    const stepDeltaPct = prevPrice > 0 ? (price - prevPrice) / prevPrice : 0;
    this.sound.playHoldTick(tradeReturnPct, stepDeltaPct);

    // 1. Profit / Loss RMB milestones (float near chart price like Frame 4-7)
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

    // 2. Round-high total return celebration (`本局新高 +10.2%`, `+30.0%`)
    if (
      totalReturnPct >= this.roundPeakReturnPct + 0.06 &&
      nowMs - this.lastPeakCalloutMs > 1100
    ) {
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

    if (
      !pos.triggeredDeepVBadge &&
      pos.troughPnl <= -pos.buyEquity * 0.065 &&
      tradeReturnPct >= 0.05
    ) {
      pos.triggeredDeepVBadge = true;
      this.ui.onTopBanner('深V反杀', 'red');
      this.sound.playTopBadge();
      this.ui.onAtmosphere('surge', 0.75);
      vibrate([15, 25, 20]);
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

    // --- ESCAPE TOP CLIMAX (逃顶连击 & 完美躲过) ---
    if (escapePct > 0.03) {
      // Check「卖在最高点」badge when stock drops sharply right after sell
      if (!ps.topSellAwarded && trade && (escapePct >= 0.085 || (escapePct >= 0.055 && ps.returnPct >= 0.05))) {
        this.awardTopSell(trade);
      }

      // Escalating tier popups: 超额达标 +5% / +10% / +20% / +30% / +40%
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

      // Live escalating「完美躲过 ¥17,953」sticky hero counter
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

    // --- SOLD TOO EARLY STING (卖飞暴击) ---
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

  private finishRound(busted: boolean): void {
    // Auto-close any open position cleanly at final price
    if (this.position) {
      const pos = this.position;
      const finalPrice = this.market.getCurrentPrice();
      const returnPct = (finalPrice - pos.buyPrice) / pos.buyPrice;
      const finalEquity = Math.max(0, pos.buyEquity * (finalPrice / pos.buyPrice));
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
        pnlAmount: finalEquity - pos.buyEquity,
        returnPct,
        maxEscapePct: 0,
        maxDodgedAmount: 0,
        maxSoldEarlyPct: 0,
        wasDipBuy: pos.entryDrawdownPct >= 0.13 && returnPct > 0.04,
        wasTopSell: false,
      });

      this.markers.push({
        type: 'S',
        candleIndex: this.market.currentCandle.index,
        progress: this.market.candleProgress,
        price: finalPrice,
        returnPct,
        pnlAmount: finalEquity - pos.buyEquity,
      });

      this.position = null;
    }

    this.mode = 'ended';
    const summary = this.buildRoundSummary(busted);
    HoldAllInGame.saveHistory(summary);
    this.sound.playRoundEnd(summary.totalPnl >= 0);
    this.emitHud();
    this.ui.onRoundEnded(summary);
  }

  private buildRoundSummary(busted: boolean): RoundSummary {
    const finalEquity = Math.round(this.currentEquity);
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
      busted,
      personaTitle: title,
      personaQuote: quote,
    };
  }

  private gradePersona(s: {
    busted: boolean;
    tradeCount: number;
    totalReturnPct: number;
    winRate: number;
    maxDodgedAmount: number;
    maxEscapePct: number;
    topSellCount: number;
  }): { title: string; quote: string } {
    if (s.busted) {
      return {
        title: '天台VIP',
        quote: '风有点大，但下次满仓一定能翻本。',
      };
    }
    if (s.tradeCount === 0) {
      return {
        title: '空仓看戏大师',
        quote: '只要我不出手，庄家就永远割不到我。',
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

  private emitHud(): void {
    const holdingProfit = this.position
      ? this.market.getCurrentPrice() >= this.position.buyPrice
      : this.currentEquity >= INITIAL_EQUITY;

    this.ui.onHudUpdate({
      mode: this.mode,
      equity: this.currentEquity,
      initialEquity: INITIAL_EQUITY,
      holding: this.position !== null,
      holdingProfit,
      tradeCount: this.trades.length,
      remainingSec: this.market.getRemainingSeconds(),
      progress: this.market.getRoundProgress(),
    });
  }

  public static loadHistory(): HistoryStore {
    try {
      const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
      if (!raw) {
        return { bestEquity: INITIAL_EQUITY, totalRounds: 0, records: [] };
      }
      const parsed = JSON.parse(raw) as HistoryStore;
      return {
        bestEquity: typeof parsed.bestEquity === 'number' ? parsed.bestEquity : INITIAL_EQUITY,
        totalRounds: typeof parsed.totalRounds === 'number' ? parsed.totalRounds : 0,
        records: Array.isArray(parsed.records) ? parsed.records : [],
      };
    } catch {
      return { bestEquity: INITIAL_EQUITY, totalRounds: 0, records: [] };
    }
  }

  public static saveHistory(summary: RoundSummary): void {
    try {
      const store = HoldAllInGame.loadHistory();
      store.totalRounds += 1;
      if (summary.finalEquity > store.bestEquity) {
        store.bestEquity = summary.finalEquity;
      }
      store.records.unshift(summary);
      if (store.records.length > 30) {
        store.records = store.records.slice(0, 30);
      }
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(store));
    } catch {
      // ignore storage quota errors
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
