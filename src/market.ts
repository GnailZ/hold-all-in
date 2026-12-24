import type { Candle, MarketPhase } from './types';

interface PhaseSegment {
  phase: MarketPhase;
  candles: number;
  driftPerCandle: number;
  volatility: number;
  volumeBoost: number;
}

interface ActiveCandlePlan {
  open: number;
  targetClose: number;
  highOvershoot: number;
  lowOvershoot: number;
  phase: MarketPhase;
  volumeBase: number;
  /** Random seeds for organic 60fps intrabar price dancing */
  midPeakAt: number;
  midTroughAt: number;
  wobblePhase: number;
  wobbleFreq: number;
  wobbleAmp: number;
}

const randRange = (min: number, max: number) => min + Math.random() * (max - min);
const randInt = (min: number, max: number) => Math.floor(randRange(min, max + 1));

/**
 * Scripted Monster-Stock (妖股) Market Generator
 * Produces high-drama, multi-wave Chinese A-share / meme-stock price action:
 * consolidation -> shakeout -> rally -> parabolic surge -> top divergence -> waterfall crash -> rebound.
 */
export class MonsterMarket {
  public static readonly CANDLE_DURATION = 0.45; // seconds per candle
  public static readonly ROUND_CANDLES = 125; // ~56 seconds per round
  public static readonly LEAD_IN_CANDLES = 24;

  public basePrice = 100;
  public candles: Candle[] = [];
  public currentCandle!: Candle;
  public candleProgress = 0; // [0, 1)
  public roundCandlesElapsed = 0;

  private segments: PhaseSegment[] = [];
  private segIdx = 0;
  private segRemaining = 0;
  private plan!: ActiveCandlePlan;
  private isDemo: boolean;

  constructor(demo = true) {
    this.isDemo = demo;
    this.reset(demo);
  }

  public reset(demo: boolean): void {
    this.isDemo = demo;
    this.basePrice = 100;
    this.candles = [];
    this.roundCandlesElapsed = 0;
    this.candleProgress = 0;

    // Seed an attractive 24-candle lead-in that dips then rallies back near 0%
    // just like the opening frames of《满仓拿住！》
    const leadIn = this.generateLeadInCandles();
    this.candles = leadIn;

    // Build scripted multi-wave segments for the upcoming session
    this.segments = this.buildDramaticScript();
    this.segIdx = 0;
    this.segRemaining = this.segments[0].candles;

    const lastClose = this.candles[this.candles.length - 1].close;
    this.startNextCandle(lastClose);
  }

  /**
   * Seamlessly convert ongoing demo chart into a live round without jarring jump:
   * re-baseline 0% to current price and load a fresh dramatic 3-act script immediately.
   */
  public transitionDemoToLive(): void {
    this.isDemo = false;
    this.basePrice = this.currentCandle.close;
    this.roundCandlesElapsed = 0;

    // Keep recent 26 candles so left history stays continuous
    if (this.candles.length > 28) {
      const cut = this.candles.length - 28;
      this.candles = this.candles.slice(cut);
      // Re-index cleanly from 0
      this.candles.forEach((c, idx) => {
        c.index = idx;
      });
      this.currentCandle.index = this.candles.length;
    }

    // Start live round with a lively immediate wave (short tease -> rally -> parabolic -> crash)
    this.segments = this.buildDramaticScript(true);
    this.segIdx = 0;
    this.segRemaining = this.segments[0].candles;
  }

  private generateLeadInCandles(): Candle[] {
    const out: Candle[] = [];
    const total = MonsterMarket.LEAD_IN_CANDLES;
    // Start around 68 (-32%), shake down to ~60, then climb smoothly to ~98..101
    let price = randRange(66, 76);

    for (let i = 0; i < total; i++) {
      const t = i / (total - 1);
      let drift: number;
      let vol: number;
      let phase: MarketPhase;

      if (t < 0.35) {
        drift = randRange(-0.02, 0.025);
        vol = 0.028;
        phase = 'consolidation';
      } else if (t < 0.65) {
        drift = randRange(0.01, 0.042);
        vol = 0.032;
        phase = 'rally';
      } else if (t < 0.88) {
        drift = randRange(0.015, 0.055);
        vol = 0.038;
        phase = 'rally';
      } else {
        // Settle near 100
        drift = (100 - price) / Math.max(1, price) * 0.45 + randRange(-0.015, 0.015);
        vol = 0.025;
        phase = 'consolidation';
      }

      const open = price;
      const close = Math.max(45, open * (1 + drift));
      const bodyMax = Math.max(open, close);
      const bodyMin = Math.min(open, close);
      const high = bodyMax * (1 + Math.random() * vol);
      const low = Math.max(40, bodyMin * (1 - Math.random() * vol));
      const volume = Math.min(1, 0.18 + Math.abs(close - open) / open * 8 + Math.random() * 0.2);

      out.push({ index: i, open, high, low, close, volume, phase });
      price = close;
    }

    // Fine-tune final lead-in close very close to 100
    const last = out[out.length - 1];
    const scale = 100 / last.close;
    for (const c of out) {
      c.open *= scale;
      c.high *= scale;
      c.low *= scale;
      c.close *= scale;
    }
    return out;
  }

  private buildDramaticScript(fromLiveEntry = false): PhaseSegment[] {
    const variant = randInt(0, 2);
    const segs: PhaseSegment[] = [];

    if (fromLiveEntry) {
      // Player just pressed Buy! Give instant kinetic tension:
      // 50% chance slight 2-candle shakeout first (scare -> V-reversal), 50% immediate rally
      if (Math.random() < 0.55) {
        segs.push(
          { phase: 'shakeout', candles: randInt(3, 4), driftPerCandle: -randRange(0.016, 0.026), volatility: 0.024, volumeBoost: 0.5 },
          { phase: 'rally', candles: randInt(9, 12), driftPerCandle: randRange(0.026, 0.042), volatility: 0.028, volumeBoost: 0.72 },
        );
      } else {
        segs.push(
          { phase: 'rally', candles: randInt(8, 11), driftPerCandle: randRange(0.028, 0.044), volatility: 0.028, volumeBoost: 0.7 },
        );
      }
      // First parabolic top + divergence + brutal waterfall crash (classic 逃顶 moment!)
      segs.push(
        { phase: 'parabolic', candles: randInt(5, 7), driftPerCandle: randRange(0.048, 0.078), volatility: 0.042, volumeBoost: 0.96 },
        { phase: 'divergence', candles: randInt(2, 4), driftPerCandle: randRange(-0.008, 0.012), volatility: 0.052, volumeBoost: 1.0 },
        { phase: 'crash', candles: randInt(6, 9), driftPerCandle: -randRange(0.052, 0.082), volatility: 0.042, volumeBoost: 0.95 },
      );
    } else {
      // Fresh round or demo: brief setup -> Act 1 wave
      segs.push(
        { phase: 'consolidation', candles: randInt(3, 5), driftPerCandle: randRange(-0.006, 0.008), volatility: 0.018, volumeBoost: 0.35 },
        { phase: 'shakeout', candles: randInt(3, 5), driftPerCandle: -randRange(0.018, 0.03), volatility: 0.026, volumeBoost: 0.55 },
        { phase: 'rally', candles: randInt(8, 11), driftPerCandle: randRange(0.026, 0.042), volatility: 0.028, volumeBoost: 0.7 },
        { phase: 'parabolic', candles: randInt(5, 7), driftPerCandle: randRange(0.045, 0.072), volatility: 0.04, volumeBoost: 0.95 },
        { phase: 'divergence', candles: randInt(2, 4), driftPerCandle: randRange(-0.01, 0.01), volatility: 0.05, volumeBoost: 1.0 },
        { phase: 'crash', candles: randInt(6, 8), driftPerCandle: -randRange(0.05, 0.078), volatility: 0.04, volumeBoost: 0.92 },
      );
    }

    // Act 2: Shakeout / Rebound -> Monster Main Wave -> Epic Peak & Waterfall
    if (variant === 0) {
      segs.push(
        { phase: 'consolidation', candles: randInt(4, 6), driftPerCandle: randRange(-0.005, 0.01), volatility: 0.022, volumeBoost: 0.42 },
        { phase: 'rebound', candles: randInt(5, 7), driftPerCandle: randRange(0.032, 0.05), volatility: 0.032, volumeBoost: 0.78 },
        { phase: 'shakeout', candles: randInt(3, 4), driftPerCandle: -randRange(0.022, 0.035), volatility: 0.03, volumeBoost: 0.65 },
        { phase: 'rally', candles: randInt(8, 10), driftPerCandle: randRange(0.03, 0.048), volatility: 0.03, volumeBoost: 0.8 },
        { phase: 'parabolic', candles: randInt(6, 8), driftPerCandle: randRange(0.052, 0.084), volatility: 0.046, volumeBoost: 1.0 },
        { phase: 'divergence', candles: randInt(3, 4), driftPerCandle: randRange(-0.012, 0.01), volatility: 0.056, volumeBoost: 1.0 },
        { phase: 'crash', candles: randInt(7, 10), driftPerCandle: -randRange(0.054, 0.085), volatility: 0.044, volumeBoost: 0.98 },
      );
    } else if (variant === 1) {
      // Double-top fakeout then mega rocket
      segs.push(
        { phase: 'rebound', candles: randInt(6, 8), driftPerCandle: randRange(0.034, 0.052), volatility: 0.034, volumeBoost: 0.8 },
        { phase: 'crash', candles: randInt(4, 6), driftPerCandle: -randRange(0.042, 0.068), volatility: 0.038, volumeBoost: 0.85 },
        { phase: 'consolidation', candles: randInt(4, 5), driftPerCandle: randRange(0.0, 0.012), volatility: 0.022, volumeBoost: 0.45 },
        { phase: 'rally', candles: randInt(8, 11), driftPerCandle: randRange(0.034, 0.052), volatility: 0.032, volumeBoost: 0.82 },
        { phase: 'parabolic', candles: randInt(6, 8), driftPerCandle: randRange(0.055, 0.085), volatility: 0.045, volumeBoost: 1.0 },
        { phase: 'divergence', candles: randInt(2, 4), driftPerCandle: -0.005, volatility: 0.055, volumeBoost: 1.0 },
        { phase: 'crash', candles: randInt(7, 9), driftPerCandle: -randRange(0.055, 0.088), volatility: 0.044, volumeBoost: 0.96 },
      );
    } else {
      // Deep washout -> explosive V-recovery -> stair-step moonshot -> flash crash
      segs.push(
        { phase: 'shakeout', candles: randInt(4, 6), driftPerCandle: -randRange(0.022, 0.036), volatility: 0.028, volumeBoost: 0.6 },
        { phase: 'rebound', candles: randInt(7, 9), driftPerCandle: randRange(0.036, 0.056), volatility: 0.034, volumeBoost: 0.84 },
        { phase: 'consolidation', candles: randInt(3, 5), driftPerCandle: randRange(-0.004, 0.012), volatility: 0.024, volumeBoost: 0.5 },
        { phase: 'parabolic', candles: randInt(7, 9), driftPerCandle: randRange(0.048, 0.078), volatility: 0.044, volumeBoost: 0.98 },
        { phase: 'divergence', candles: randInt(3, 4), driftPerCandle: randRange(-0.01, 0.012), volatility: 0.058, volumeBoost: 1.0 },
        { phase: 'crash', candles: randInt(7, 9), driftPerCandle: -randRange(0.052, 0.084), volatility: 0.042, volumeBoost: 0.95 },
      );
    }

    // Act 3: Final adrenaline wave to close out the 125-candle round
    segs.push(
      { phase: 'consolidation', candles: randInt(3, 5), driftPerCandle: randRange(-0.005, 0.01), volatility: 0.022, volumeBoost: 0.45 },
      { phase: 'rebound', candles: randInt(6, 9), driftPerCandle: randRange(0.034, 0.054), volatility: 0.034, volumeBoost: 0.82 },
      { phase: 'parabolic', candles: randInt(5, 7), driftPerCandle: randRange(0.048, 0.078), volatility: 0.044, volumeBoost: 0.98 },
      { phase: 'divergence', candles: randInt(2, 4), driftPerCandle: randRange(-0.01, 0.01), volatility: 0.052, volumeBoost: 0.96 },
      { phase: 'crash', candles: randInt(6, 9), driftPerCandle: -randRange(0.05, 0.082), volatility: 0.042, volumeBoost: 0.94 },
      { phase: 'rebound', candles: randInt(6, 8), driftPerCandle: randRange(0.024, 0.044), volatility: 0.03, volumeBoost: 0.72 },
      { phase: 'consolidation', candles: randInt(4, 6), driftPerCandle: randRange(-0.01, 0.01), volatility: 0.022, volumeBoost: 0.45 },
    );

    return segs;
  }

  private getCurrentSegment(): PhaseSegment {
    if (this.segIdx >= this.segments.length) {
      this.segments = this.buildDramaticScript(false);
      this.segIdx = 0;
      this.segRemaining = this.segments[0].candles;
    }
    return this.segments[this.segIdx];
  }

  private startNextCandle(openPrice: number): void {
    const seg = this.getCurrentSegment();
    const minFloor = this.basePrice * 0.22;
    const softFloor = this.basePrice * 0.42;
    const softCeiling = this.basePrice * 3.4;

    // Adaptive drift clamping so price stays exciting & playable
    let drift = seg.driftPerCandle + randRange(-seg.volatility * 0.65, seg.volatility * 0.65);

    // Occasional counter-trend tease candle inside rallies/crashes for realism
    if (seg.phase === 'rally' && Math.random() < 0.16) {
      drift = -randRange(0.008, 0.022);
    } else if (seg.phase === 'crash' && Math.random() < 0.14) {
      drift = randRange(0.008, 0.024);
    } else if (seg.phase === 'divergence') {
      drift = (Math.random() < 0.5 ? 1 : -1) * randRange(0.015, 0.042);
    }

    // Soft mean-reverting guardrails
    if (openPrice < softFloor && drift < 0) {
      drift *= 0.35;
      if (openPrice < minFloor * 1.15) drift = randRange(0.025, 0.055);
    }
    if (openPrice > softCeiling && drift > 0) {
      drift *= 0.3;
    }

    const targetClose = Math.max(minFloor, openPrice * (1 + drift));
    const bodyHi = Math.max(openPrice, targetClose);
    const bodyLo = Math.min(openPrice, targetClose);

    const wickMult = seg.phase === 'divergence' ? 1.55 : seg.phase === 'parabolic' || seg.phase === 'crash' ? 1.15 : 0.85;
    const highOvershoot = bodyHi * (Math.random() * seg.volatility * wickMult);
    const lowOvershoot = bodyLo * (Math.random() * seg.volatility * wickMult);

    this.plan = {
      open: openPrice,
      targetClose,
      highOvershoot,
      lowOvershoot,
      phase: seg.phase,
      volumeBase: Math.min(1, seg.volumeBoost * randRange(0.65, 1.15)),
      midPeakAt: randRange(0.22, 0.58),
      midTroughAt: randRange(0.42, 0.82),
      wobblePhase: randRange(0, Math.PI * 2),
      wobbleFreq: randRange(8, 16),
      wobbleAmp: openPrice * seg.volatility * randRange(0.18, 0.36),
    };

    const nextIndex = this.candles.length > 0 ? this.candles[this.candles.length - 1].index + 1 : 0;
    this.currentCandle = {
      index: nextIndex,
      open: openPrice,
      high: openPrice,
      low: openPrice,
      close: openPrice,
      volume: this.plan.volumeBase * 0.25,
      phase: seg.phase,
    };

    this.segRemaining -= 1;
    if (this.segRemaining <= 0) {
      this.segIdx += 1;
      if (this.segIdx < this.segments.length) {
        this.segRemaining = this.segments[this.segIdx].candles;
      }
    }
  }

  /**
   * Advance simulation by dt seconds (called at 60fps).
   * Returns { candleClosed, price, prevPrice, roundComplete }
   */
  public step(dt: number): {
    candleClosed: boolean;
    price: number;
    prevPrice: number;
    roundComplete: boolean;
  } {
    const prevPrice = this.currentCandle.close;
    let candleClosed = false;

    this.candleProgress += dt / MonsterMarket.CANDLE_DURATION;

    if (this.candleProgress >= 1) {
      // Finalize current candle cleanly
      this.currentCandle.close = this.plan.targetClose;
      this.currentCandle.high = Math.max(this.currentCandle.high, this.currentCandle.close);
      this.currentCandle.low = Math.min(this.currentCandle.low, this.currentCandle.close);
      this.currentCandle.volume = this.plan.volumeBase;
      this.candles.push({ ...this.currentCandle });

      // Prevent unbounded memory in long demo sessions
      if (this.isDemo && this.candles.length > 240) {
        this.candles.shift();
      }

      if (!this.isDemo) {
        this.roundCandlesElapsed += 1;
      }

      this.candleProgress = this.candleProgress % 1;
      candleClosed = true;

      if (!this.isDemo && this.roundCandlesElapsed >= MonsterMarket.ROUND_CANDLES) {
        this.candleProgress = 0;
        return {
          candleClosed: true,
          price: this.currentCandle.close,
          prevPrice,
          roundComplete: true,
        };
      }

      this.startNextCandle(this.currentCandle.close);
    }

    // Compute lively 60fps intrabar price along organic curve
    const t = Math.min(1, Math.max(0, this.candleProgress));
    // Smooth ease-in-out base interpolation
    const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    let price = this.plan.open + (this.plan.targetClose - this.plan.open) * eased;

    // Bell-shaped wick excursions + high-frequency financial tick jitter
    const peakBell = Math.exp(-Math.pow((t - this.plan.midPeakAt) / 0.16, 2));
    const troughBell = Math.exp(-Math.pow((t - this.plan.midTroughAt) / 0.16, 2));
    const jitter =
      Math.sin(t * this.plan.wobbleFreq + this.plan.wobblePhase) *
      this.plan.wobbleAmp *
      Math.sin(t * Math.PI);

    price += peakBell * this.plan.highOvershoot * 0.72 - troughBell * this.plan.lowOvershoot * 0.72 + jitter;
    price = Math.max(this.basePrice * 0.18, price);

    this.currentCandle.close = price;
    if (price > this.currentCandle.high) this.currentCandle.high = price;
    if (price < this.currentCandle.low) this.currentCandle.low = price;
    this.currentCandle.volume = this.plan.volumeBase * (0.25 + 0.75 * t);

    return {
      candleClosed,
      price,
      prevPrice,
      roundComplete: false,
    };
  }

  public getCurrentPrice(): number {
    return this.currentCandle.close;
  }

  public getStockPct(price = this.currentCandle.close): number {
    return (price - this.basePrice) / this.basePrice;
  }

  /** Compute drawdown from peak of last N candles (for 精准抄底 detection) */
  public getRecentDrawdownPct(lookback = 18): number {
    const start = Math.max(0, this.candles.length - lookback);
    let maxHi = this.currentCandle.high;
    for (let i = start; i < this.candles.length; i++) {
      if (this.candles[i].high > maxHi) maxHi = this.candles[i].high;
    }
    if (maxHi <= 0) return 0;
    return (maxHi - this.currentCandle.close) / maxHi;
  }

  public getRoundProgress(): number {
    if (this.isDemo) return 0;
    return Math.min(1, (this.roundCandlesElapsed + this.candleProgress) / MonsterMarket.ROUND_CANDLES);
  }

  public getRemainingSeconds(): number {
    if (this.isDemo) return MonsterMarket.ROUND_CANDLES * MonsterMarket.CANDLE_DURATION;
    const remCandles = Math.max(0, MonsterMarket.ROUND_CANDLES - (this.roundCandlesElapsed + this.candleProgress));
    return remCandles * MonsterMarket.CANDLE_DURATION;
  }
}
