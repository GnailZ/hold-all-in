import { createRng } from './scenarios';
import type { Candle, HistoricalScenario, MarketPhase, NewsEventSpec, PhaseSegment } from './types';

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

interface NewsShockOverride {
  remainingCandles: number;
  driftPerCandle: number;
  volatility: number;
  volumeBoost: number;
}

export interface MarketResetOptions {
  scenario?: HistoricalScenario | null;
  seed?: number | null;
}

/**
 * Monster-Stock (妖股) & Historical Scenario Market Engine
 * Supports deterministic seeded runs (Daily Challenge), 10 historical scenarios,
 * classic random monster-stock scripts, and real-time breaking-news shock injection.
 */
export class MonsterMarket {
  public static readonly CANDLE_DURATION = 0.45; // seconds per candle
  public static readonly DEFAULT_ROUND_CANDLES = 125; // ~56 seconds per round
  public static readonly LEAD_IN_CANDLES = 24;

  public basePrice = 100;
  public candles: Candle[] = [];
  public currentCandle!: Candle;
  public candleProgress = 0; // [0, 1)
  public roundCandlesElapsed = 0;
  public roundTotalCandles = MonsterMarket.DEFAULT_ROUND_CANDLES;
  public roundStartCandleIndex = MonsterMarket.LEAD_IN_CANDLES;

  private segments: PhaseSegment[] = [];
  private segIdx = 0;
  private segRemaining = 0;
  private plan!: ActiveCandlePlan;
  private isDemo: boolean;

  private rng: () => number = () => Math.random();
  private activeScenario: HistoricalScenario | null = null;
  private activeSeed: number | null = null;
  private priceFloorRatio = 0.22;
  private priceCeilingRatio = 3.6;
  private newsShock: NewsShockOverride | null = null;

  constructor(demo = true, opts?: MarketResetOptions) {
    this.isDemo = demo;
    this.reset(demo, opts);
  }

  private randRange(min: number, max: number): number {
    return min + this.rng() * (max - min);
  }

  private randInt(min: number, max: number): number {
    return Math.floor(this.randRange(min, max + 1));
  }

  public reset(demo: boolean, opts?: MarketResetOptions): void {
    this.isDemo = demo;
    this.activeScenario = opts?.scenario ?? null;
    this.activeSeed = opts?.seed ?? null;
    this.newsShock = null;
    this.basePrice = 100;
    this.candles = [];
    this.roundCandlesElapsed = 0;
    this.candleProgress = 0;

    if (this.activeScenario) {
      this.roundTotalCandles = this.activeScenario.roundCandles;
      this.priceFloorRatio = this.activeScenario.priceFloorRatio;
      this.priceCeilingRatio = this.activeScenario.priceCeilingRatio;
    } else {
      this.roundTotalCandles = MonsterMarket.DEFAULT_ROUND_CANDLES;
      this.priceFloorRatio = 0.22;
      this.priceCeilingRatio = 3.6;
    }

    // Use deterministic lead-in RNG when seeded (daily challenge), otherwise fresh RNG
    if (this.activeSeed !== null) {
      this.rng = createRng((this.activeSeed ^ 0x9e3779b9) >>> 0);
    } else {
      this.rng = () => Math.random();
    }

    const leadIn = this.generateLeadInCandles();
    this.candles = leadIn;
    this.roundStartCandleIndex = this.candles.length;

    // Now lock the exact round RNG before generating round segments/candles
    if (this.activeSeed !== null) {
      this.rng = createRng(this.activeSeed);
    } else if (this.activeScenario) {
      // Slight variation each time you replay a blind-box scenario while preserving signature shape
      const jitterSeed = (this.activeScenario.baseSeed ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
      this.rng = createRng(jitterSeed);
    } else {
      this.rng = () => Math.random();
    }

    this.segments = this.activeScenario
      ? this.activeScenario.segments.map((s) => ({ ...s }))
      : this.buildDramaticScript(false);
    this.segIdx = 0;
    this.segRemaining = this.segments[0].candles;

    const lastClose = this.candles[this.candles.length - 1].close;
    this.startNextCandle(lastClose);
  }

  /**
   * Seamlessly convert ongoing demo chart into a live round without visual jump:
   * re-baseline 0% to current price and lock deterministic round RNG if seeded.
   */
  public transitionDemoToLive(opts?: MarketResetOptions): void {
    this.isDemo = false;
    this.newsShock = null;
    if (opts !== undefined) {
      this.activeScenario = opts.scenario ?? null;
      this.activeSeed = opts.seed ?? null;
    }

    if (this.activeScenario) {
      this.roundTotalCandles = this.activeScenario.roundCandles;
      this.priceFloorRatio = this.activeScenario.priceFloorRatio;
      this.priceCeilingRatio = this.activeScenario.priceCeilingRatio;
    } else {
      this.roundTotalCandles = MonsterMarket.DEFAULT_ROUND_CANDLES;
      this.priceFloorRatio = 0.22;
      this.priceCeilingRatio = 3.6;
    }

    this.basePrice = this.currentCandle.close;
    this.roundCandlesElapsed = 0;

    // Keep recent 26 candles so left history stays continuous
    if (this.candles.length > 28) {
      const cut = this.candles.length - 28;
      this.candles = this.candles.slice(cut);
      this.candles.forEach((c, idx) => {
        c.index = idx;
      });
      this.currentCandle.index = this.candles.length;
    }
    this.roundStartCandleIndex = this.currentCandle.index;

    // Lock deterministic round RNG for daily challenge so relative returns are 100% identical
    if (this.activeSeed !== null) {
      this.rng = createRng(this.activeSeed);
    } else if (this.activeScenario) {
      const jitterSeed = (this.activeScenario.baseSeed ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
      this.rng = createRng(jitterSeed);
    } else {
      this.rng = () => Math.random();
    }

    this.segments = this.activeScenario
      ? this.activeScenario.segments.map((s) => ({ ...s }))
      : this.buildDramaticScript(true);
    this.segIdx = 0;
    this.segRemaining = this.segments[0].candles;
    this.candleProgress = 0;
    this.startNextCandle(this.basePrice);
  }

  /**
   * Triggered the instant a breaking news 1.5s countdown finishes!
   * Immediately nudges the live forming candle AND applies an intense multi-candle shock.
   */
  public injectNewsShock(spec: NewsEventSpec): void {
    this.newsShock = {
      remainingCandles: Math.max(1, spec.impactCandles),
      driftPerCandle: spec.impactDriftPerCandle,
      volatility: spec.impactVolatility,
      volumeBoost: spec.impactVolumeBoost,
    };

    // Instant visual reaction on the live forming candle
    const minFloor = this.basePrice * this.priceFloorRatio;
    const maxCeil = this.basePrice * this.priceCeilingRatio;
    const impulse = spec.impactDriftPerCandle * 0.72;
    const nudged = Math.max(minFloor, Math.min(maxCeil, this.currentCandle.close * (1 + impulse)));
    this.plan.targetClose = nudged;
    this.plan.volumeBase = Math.max(this.plan.volumeBase, spec.impactVolumeBoost);
    this.plan.wobbleAmp = Math.max(this.plan.wobbleAmp, this.currentCandle.open * spec.impactVolatility * 0.42);
  }

  private generateLeadInCandles(): Candle[] {
    const out: Candle[] = [];
    const total = MonsterMarket.LEAD_IN_CANDLES;
    let price = this.randRange(68, 78);

    for (let i = 0; i < total; i++) {
      const t = i / (total - 1);
      let drift: number;
      let vol: number;
      let phase: MarketPhase;

      if (t < 0.35) {
        drift = this.randRange(-0.02, 0.024);
        vol = 0.026;
        phase = 'consolidation';
      } else if (t < 0.65) {
        drift = this.randRange(0.01, 0.04);
        vol = 0.03;
        phase = 'rally';
      } else if (t < 0.88) {
        drift = this.randRange(0.014, 0.05);
        vol = 0.034;
        phase = 'rally';
      } else {
        drift = ((100 - price) / Math.max(1, price)) * 0.45 + this.randRange(-0.014, 0.014);
        vol = 0.024;
        phase = 'consolidation';
      }

      const open = price;
      const close = Math.max(45, open * (1 + drift));
      const bodyMax = Math.max(open, close);
      const bodyMin = Math.min(open, close);
      const high = bodyMax * (1 + this.rng() * vol);
      const low = Math.max(40, bodyMin * (1 - this.rng() * vol));
      const volume = Math.min(1, 0.18 + (Math.abs(close - open) / open) * 8 + this.rng() * 0.2);

      out.push({ index: i, open, high, low, close, volume, phase });
      price = close;
    }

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
    const variant = this.randInt(0, 2);
    const segs: PhaseSegment[] = [];

    if (fromLiveEntry) {
      if (this.rng() < 0.55) {
        segs.push(
          { phase: 'shakeout', candles: this.randInt(3, 4), driftPerCandle: -this.randRange(0.016, 0.026), volatility: 0.024, volumeBoost: 0.5 },
          { phase: 'rally', candles: this.randInt(9, 12), driftPerCandle: this.randRange(0.026, 0.042), volatility: 0.028, volumeBoost: 0.72 },
        );
      } else {
        segs.push(
          { phase: 'rally', candles: this.randInt(8, 11), driftPerCandle: this.randRange(0.028, 0.044), volatility: 0.028, volumeBoost: 0.7 },
        );
      }
      segs.push(
        { phase: 'parabolic', candles: this.randInt(5, 7), driftPerCandle: this.randRange(0.048, 0.078), volatility: 0.042, volumeBoost: 0.96 },
        { phase: 'divergence', candles: this.randInt(2, 4), driftPerCandle: this.randRange(-0.008, 0.012), volatility: 0.052, volumeBoost: 1.0 },
        { phase: 'crash', candles: this.randInt(6, 9), driftPerCandle: -this.randRange(0.052, 0.082), volatility: 0.042, volumeBoost: 0.95 },
      );
    } else {
      segs.push(
        { phase: 'consolidation', candles: this.randInt(3, 5), driftPerCandle: this.randRange(-0.006, 0.008), volatility: 0.018, volumeBoost: 0.35 },
        { phase: 'shakeout', candles: this.randInt(3, 5), driftPerCandle: -this.randRange(0.018, 0.03), volatility: 0.026, volumeBoost: 0.55 },
        { phase: 'rally', candles: this.randInt(8, 11), driftPerCandle: this.randRange(0.026, 0.042), volatility: 0.028, volumeBoost: 0.7 },
        { phase: 'parabolic', candles: this.randInt(5, 7), driftPerCandle: this.randRange(0.045, 0.072), volatility: 0.04, volumeBoost: 0.95 },
        { phase: 'divergence', candles: this.randInt(2, 4), driftPerCandle: this.randRange(-0.01, 0.01), volatility: 0.05, volumeBoost: 1.0 },
        { phase: 'crash', candles: this.randInt(6, 8), driftPerCandle: -this.randRange(0.05, 0.078), volatility: 0.04, volumeBoost: 0.92 },
      );
    }

    if (variant === 0) {
      segs.push(
        { phase: 'consolidation', candles: this.randInt(4, 6), driftPerCandle: this.randRange(-0.005, 0.01), volatility: 0.022, volumeBoost: 0.42 },
        { phase: 'rebound', candles: this.randInt(5, 7), driftPerCandle: this.randRange(0.032, 0.05), volatility: 0.032, volumeBoost: 0.78 },
        { phase: 'shakeout', candles: this.randInt(3, 4), driftPerCandle: -this.randRange(0.022, 0.035), volatility: 0.03, volumeBoost: 0.65 },
        { phase: 'rally', candles: this.randInt(8, 10), driftPerCandle: this.randRange(0.03, 0.048), volatility: 0.03, volumeBoost: 0.8 },
        { phase: 'parabolic', candles: this.randInt(6, 8), driftPerCandle: this.randRange(0.052, 0.084), volatility: 0.046, volumeBoost: 1.0 },
        { phase: 'divergence', candles: this.randInt(3, 4), driftPerCandle: this.randRange(-0.012, 0.01), volatility: 0.056, volumeBoost: 1.0 },
        { phase: 'crash', candles: this.randInt(7, 10), driftPerCandle: -this.randRange(0.054, 0.085), volatility: 0.044, volumeBoost: 0.98 },
      );
    } else if (variant === 1) {
      segs.push(
        { phase: 'rebound', candles: this.randInt(6, 8), driftPerCandle: this.randRange(0.034, 0.052), volatility: 0.034, volumeBoost: 0.8 },
        { phase: 'crash', candles: this.randInt(4, 6), driftPerCandle: -this.randRange(0.042, 0.068), volatility: 0.038, volumeBoost: 0.85 },
        { phase: 'consolidation', candles: this.randInt(4, 5), driftPerCandle: this.randRange(0.0, 0.012), volatility: 0.022, volumeBoost: 0.45 },
        { phase: 'rally', candles: this.randInt(8, 11), driftPerCandle: this.randRange(0.034, 0.052), volatility: 0.032, volumeBoost: 0.82 },
        { phase: 'parabolic', candles: this.randInt(6, 8), driftPerCandle: this.randRange(0.055, 0.085), volatility: 0.045, volumeBoost: 1.0 },
        { phase: 'divergence', candles: this.randInt(2, 4), driftPerCandle: -0.005, volatility: 0.055, volumeBoost: 1.0 },
        { phase: 'crash', candles: this.randInt(7, 9), driftPerCandle: -this.randRange(0.055, 0.088), volatility: 0.044, volumeBoost: 0.96 },
      );
    } else {
      segs.push(
        { phase: 'shakeout', candles: this.randInt(4, 6), driftPerCandle: -this.randRange(0.022, 0.036), volatility: 0.028, volumeBoost: 0.6 },
        { phase: 'rebound', candles: this.randInt(7, 9), driftPerCandle: this.randRange(0.036, 0.056), volatility: 0.034, volumeBoost: 0.84 },
        { phase: 'consolidation', candles: this.randInt(3, 5), driftPerCandle: this.randRange(-0.004, 0.012), volatility: 0.024, volumeBoost: 0.5 },
        { phase: 'parabolic', candles: this.randInt(7, 9), driftPerCandle: this.randRange(0.048, 0.078), volatility: 0.044, volumeBoost: 0.98 },
        { phase: 'divergence', candles: this.randInt(3, 4), driftPerCandle: this.randRange(-0.01, 0.012), volatility: 0.058, volumeBoost: 1.0 },
        { phase: 'crash', candles: this.randInt(7, 9), driftPerCandle: -this.randRange(0.052, 0.084), volatility: 0.042, volumeBoost: 0.95 },
      );
    }

    segs.push(
      { phase: 'consolidation', candles: this.randInt(3, 5), driftPerCandle: this.randRange(-0.005, 0.01), volatility: 0.022, volumeBoost: 0.45 },
      { phase: 'rebound', candles: this.randInt(6, 9), driftPerCandle: this.randRange(0.034, 0.054), volatility: 0.034, volumeBoost: 0.82 },
      { phase: 'parabolic', candles: this.randInt(5, 7), driftPerCandle: this.randRange(0.048, 0.078), volatility: 0.044, volumeBoost: 0.98 },
      { phase: 'divergence', candles: this.randInt(2, 4), driftPerCandle: this.randRange(-0.01, 0.01), volatility: 0.052, volumeBoost: 0.96 },
      { phase: 'crash', candles: this.randInt(6, 9), driftPerCandle: -this.randRange(0.05, 0.082), volatility: 0.042, volumeBoost: 0.94 },
      { phase: 'rebound', candles: this.randInt(6, 8), driftPerCandle: this.randRange(0.024, 0.044), volatility: 0.03, volumeBoost: 0.72 },
      { phase: 'consolidation', candles: this.randInt(4, 6), driftPerCandle: this.randRange(-0.01, 0.01), volatility: 0.022, volumeBoost: 0.45 },
    );

    return segs;
  }

  private getCurrentSegment(): PhaseSegment {
    if (this.segIdx >= this.segments.length) {
      if (this.activeScenario) {
        // Gentle tail consolidation if scenario candles finish slightly early
        return {
          phase: 'consolidation',
          candles: 10,
          driftPerCandle: 0,
          volatility: 0.024,
          volumeBoost: 0.5,
        };
      }
      this.segments = this.buildDramaticScript(false);
      this.segIdx = 0;
      this.segRemaining = this.segments[0].candles;
    }
    return this.segments[this.segIdx];
  }

  private startNextCandle(openPrice: number): void {
    const seg = this.getCurrentSegment();
    const minFloor = this.basePrice * this.priceFloorRatio;
    const softFloor = this.basePrice * Math.max(this.priceFloorRatio * 1.4, 0.4);
    const softCeiling = this.basePrice * this.priceCeilingRatio;

    let effectiveDrift = seg.driftPerCandle;
    let effectiveVol = seg.volatility;
    let effectiveVolBoost = seg.volumeBoost;
    let effectivePhase = seg.phase;

    if (this.newsShock && this.newsShock.remainingCandles > 0) {
      effectiveDrift = this.newsShock.driftPerCandle;
      effectiveVol = Math.max(effectiveVol, this.newsShock.volatility);
      effectiveVolBoost = Math.max(effectiveVolBoost, this.newsShock.volumeBoost);
      effectivePhase = effectiveDrift >= 0 ? 'parabolic' : 'crash';
      this.newsShock.remainingCandles -= 1;
      if (this.newsShock.remainingCandles <= 0) {
        this.newsShock = null;
      }
    }

    let drift = effectiveDrift + this.randRange(-effectiveVol * 0.58, effectiveVol * 0.58);

    // Occasional counter-trend tease candle (skip during news shock for crisp impact)
    if (!this.newsShock) {
      if (effectivePhase === 'rally' && this.rng() < 0.14) {
        drift = -this.randRange(0.008, 0.02);
      } else if (effectivePhase === 'crash' && this.rng() < 0.12 && this.priceFloorRatio > 0.15) {
        drift = this.randRange(0.008, 0.022);
      } else if (effectivePhase === 'divergence') {
        drift = (this.rng() < 0.5 ? 1 : -1) * this.randRange(0.015, 0.042);
      }
    }

    // Soft guardrails (respect deep crash scenarios like LUNA -95% and Luckin -80%)
    if (openPrice < softFloor && drift < 0 && this.priceFloorRatio >= 0.2) {
      drift *= 0.4;
      if (openPrice < minFloor * 1.15) drift = this.randRange(0.022, 0.05);
    }
    if (openPrice > softCeiling && drift > 0) {
      drift *= 0.28;
    }

    const targetClose = Math.max(minFloor, openPrice * (1 + drift));
    const bodyHi = Math.max(openPrice, targetClose);
    const bodyLo = Math.min(openPrice, targetClose);

    const wickMult =
      effectivePhase === 'divergence'
        ? 1.55
        : effectivePhase === 'parabolic' || effectivePhase === 'crash'
          ? 1.15
          : 0.82;
    const highOvershoot = bodyHi * (this.rng() * effectiveVol * wickMult);
    const lowOvershoot = bodyLo * (this.rng() * effectiveVol * wickMult);

    this.plan = {
      open: openPrice,
      targetClose,
      highOvershoot,
      lowOvershoot,
      phase: effectivePhase,
      volumeBase: Math.min(1, effectiveVolBoost * this.randRange(0.68, 1.15)),
      midPeakAt: this.randRange(0.22, 0.58),
      midTroughAt: this.randRange(0.42, 0.82),
      wobblePhase: this.randRange(0, Math.PI * 2),
      wobbleFreq: this.randRange(8, 16),
      wobbleAmp: openPrice * effectiveVol * this.randRange(0.18, 0.34),
    };

    const nextIndex = this.candles.length > 0 ? this.candles[this.candles.length - 1].index + 1 : 0;
    this.currentCandle = {
      index: nextIndex,
      open: openPrice,
      high: openPrice,
      low: openPrice,
      close: openPrice,
      volume: this.plan.volumeBase * 0.25,
      phase: effectivePhase,
    };

    this.segRemaining -= 1;
    if (this.segRemaining <= 0) {
      this.segIdx += 1;
      if (this.segIdx < this.segments.length) {
        this.segRemaining = this.segments[this.segIdx].candles;
      }
    }
  }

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
      this.currentCandle.close = this.plan.targetClose;
      this.currentCandle.high = Math.max(this.currentCandle.high, this.currentCandle.close);
      this.currentCandle.low = Math.min(this.currentCandle.low, this.currentCandle.close);
      this.currentCandle.volume = this.plan.volumeBase;
      this.candles.push({ ...this.currentCandle });

      if (this.isDemo && this.candles.length > 240) {
        this.candles.shift();
      }

      if (!this.isDemo) {
        this.roundCandlesElapsed += 1;
      }

      this.candleProgress = this.candleProgress % 1;
      candleClosed = true;

      if (!this.isDemo && this.roundCandlesElapsed >= this.roundTotalCandles) {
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

    const t = Math.min(1, Math.max(0, this.candleProgress));
    const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    let price = this.plan.open + (this.plan.targetClose - this.plan.open) * eased;

    const peakBell = Math.exp(-Math.pow((t - this.plan.midPeakAt) / 0.16, 2));
    const troughBell = Math.exp(-Math.pow((t - this.plan.midTroughAt) / 0.16, 2));
    const jitter =
      Math.sin(t * this.plan.wobbleFreq + this.plan.wobblePhase) *
      this.plan.wobbleAmp *
      Math.sin(t * Math.PI);

    price += peakBell * this.plan.highOvershoot * 0.72 - troughBell * this.plan.lowOvershoot * 0.72 + jitter;
    price = Math.max(this.basePrice * Math.min(0.18, this.priceFloorRatio * 0.9), price);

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
    return Math.min(1, (this.roundCandlesElapsed + this.candleProgress) / this.roundTotalCandles);
  }

  public getRemainingSeconds(): number {
    if (this.isDemo) return this.roundTotalCandles * MonsterMarket.CANDLE_DURATION;
    const remCandles = Math.max(0, this.roundTotalCandles - (this.roundCandlesElapsed + this.candleProgress));
    return remCandles * MonsterMarket.CANDLE_DURATION;
  }

  /** Returns the full set of round candles (including the live candle) for poster thumbnail */
  public getRoundCandlesSnapshot(): Candle[] {
    const start = Math.max(0, this.roundStartCandleIndex - 4);
    const slice = this.candles.filter((c) => c.index >= start);
    if (slice.length === 0 || slice[slice.length - 1].index !== this.currentCandle.index) {
      slice.push({ ...this.currentCandle });
    }
    return slice;
  }
}
