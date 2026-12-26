import type { CompactOhlcv, RealMarketSlice } from './realMarketData';
import { createRng } from './scenarios';
import type {
  Candle,
  HistoricalScenario,
  MarketPatternEvent,
  MarketPhase,
  NewsEventSpec,
  OvernightGapMarker,
  OvernightGapSpec,
  PhaseSegment,
} from './types';

interface ActiveCandlePlan {
  open: number;
  targetClose: number;
  highOvershoot: number;
  lowOvershoot: number;
  phase: MarketPhase;
  volumeBase: number;
  midPeakAt: number;
  midTroughAt: number;
  wobblePhase: number;
  wobbleFreq: number;
  wobbleAmp: number;
  /** Non-zero when this candle is a washout long-lower-wick Pin Bar */
  pinbarSpikeDepth: number;
}

interface ActiveRealCandlePlan {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  firstTarget: number;
  secondTarget: number;
  t1: number;
  t2: number;
  visitedFirst: boolean;
  visitedSecond: boolean;
  wobblePhase: number;
  wobbleFreq: number;
}

interface NewsShockOverride {
  remainingCandles: number;
  driftPerCandle: number;
  volatility: number;
  volumeBoost: number;
}

interface ActiveFakeoutRuntime {
  startCandle: number;
  lureCandles: number;
  dumpCandles: number;
  stepIndex: number; // 0 .. lureCandles + dumpCandles - 1
}

export interface MarketResetOptions {
  scenario?: HistoricalScenario | null;
  realSlice?: RealMarketSlice | null;
  demoRealSlice?: RealMarketSlice | null;
  seed?: number | null;
  newsEvents?: NewsEventSpec[];
}

export interface MarketStepResult {
  candleClosed: boolean;
  price: number;
  prevPrice: number;
  roundComplete: boolean;
  overnightCloseStarted: boolean;
  overnightGapOpened: OvernightGapMarker | null;
  realGapOpened: OvernightGapMarker | null;
}

export interface MarketSnapshot {
  basePrice: number;
  candles: Candle[];
  currentCandle: Candle;
  candleProgress: number;
  roundCandlesElapsed: number;
  roundTotalCandles: number;
  roundStartCandleIndex: number;
  currentDay: number;
  overnightPauseRemaining: number;
  overnightGaps: OvernightGapMarker[];
  pendingOvernightAtCandle: number | null;
  triggeredPatternKeys: string[];
  activeFakeout: ActiveFakeoutRuntime | null;
  triggeredPreMoveIds: string[];
  segments: PhaseSegment[];
  segIdx: number;
  segRemaining: number;
  plan: ActiveCandlePlan | null;
  realPlan: ActiveRealCandlePlan | null;
  activeRealBarIdx: number;
  newsShock: NewsShockOverride | null;
}

/**
 * Real-Market Friction & Native Historical K-Line Engine (v4)
 * Supports:
 * - Native Real Historical OHLCV Daily K-Lines (120 real trading days, exact O/H/L/C/V, native open gaps)
 * - Scripted 4-Day Historical Scenarios & Classic Random with overnight halts, news & patterns
 */
export class MonsterMarket {
  public static readonly CANDLE_DURATION = 0.45; // seconds per candle (scripted modes)
  public static readonly REAL_CANDLE_DURATION = 0.44; // seconds per real daily bar (~52.8s for 120 bars)
  public static readonly REAL_GAP_MARKER_THRESHOLD = 0.025; // >= 2.5% native open gap renders marker
  public static readonly DEFAULT_ROUND_CANDLES = 124; // ~56 seconds + 1.5s overnight halts
  public static readonly LEAD_IN_CANDLES = 24;
  public static readonly DAY_CLOSE_CANDLES = [30, 60, 90] as const;
  public static readonly TOTAL_DAYS = 4;
  public static readonly OVERNIGHT_PAUSE_SEC = 0.5;
  public static readonly PRE_CLOSE_WARN_SEC = 2.5;

  public basePrice = 100;
  public candles: Candle[] = [];
  public currentCandle!: Candle;
  public candleProgress = 0; // [0, 1)
  public roundCandlesElapsed = 0;
  public roundTotalCandles = MonsterMarket.DEFAULT_ROUND_CANDLES;
  public roundStartCandleIndex = MonsterMarket.LEAD_IN_CANDLES;

  // Trading day & overnight gap state
  public currentDay = 1;
  public overnightPauseRemaining = 0;
  public overnightGaps: OvernightGapMarker[] = [];

  private pendingOvernightAtCandle: number | null = null;
  private scriptedGaps: OvernightGapSpec[] = [];
  private patterns: MarketPatternEvent[] = [];
  private triggeredPatternKeys = new Set<string>();
  private activeFakeout: ActiveFakeoutRuntime | null = null;
  private scheduledNewsEvents: NewsEventSpec[] = [];
  private triggeredPreMoveIds = new Set<string>();

  private segments: PhaseSegment[] = [];
  private segIdx = 0;
  private segRemaining = 0;
  private plan!: ActiveCandlePlan;
  private realPlan: ActiveRealCandlePlan | null = null;
  private activeRealSlice: RealMarketSlice | null = null;
  private activeRealBarIdx = 0;
  private isDemo: boolean;

  private rng: () => number = () => Math.random();
  private activeScenario: HistoricalScenario | null = null;
  private activeSeed: number | null = null;
  private priceFloorRatio = 0.2;
  private priceCeilingRatio = 3.6;
  private newsShock: NewsShockOverride | null = null;

  constructor(demo = true, opts?: MarketResetOptions) {
    this.isDemo = demo;
    this.reset(demo, opts);
  }

  public nextRandom(): number {
    return this.rng();
  }

  private randRange(min: number, max: number): number {
    return min + this.rng() * (max - min);
  }

  private randInt(min: number, max: number): number {
    return Math.floor(this.randRange(min, max + 1));
  }

  public isRealMode(): boolean {
    return this.activeRealSlice !== null;
  }

  public getTotalDays(): number {
    return this.activeRealSlice ? this.activeRealSlice.bars.length : MonsterMarket.TOTAL_DAYS;
  }

  public getCandleDuration(): number {
    return this.activeRealSlice
      ? MonsterMarket.REAL_CANDLE_DURATION
      : MonsterMarket.CANDLE_DURATION;
  }

  public reset(demo: boolean, opts?: MarketResetOptions): void {
    this.isDemo = demo;
    this.activeScenario = opts?.scenario ?? null;
    this.activeRealSlice = demo
      ? (opts?.demoRealSlice ?? opts?.realSlice ?? null)
      : (opts?.realSlice ?? null);
    this.activeRealBarIdx = 0;
    this.realPlan = null;
    this.activeSeed = opts?.seed ?? null;
    this.scheduledNewsEvents = opts?.newsEvents ? opts.newsEvents.map((n) => ({ ...n })) : [];
    this.newsShock = null;
    this.basePrice = 100;
    this.candles = [];
    this.roundCandlesElapsed = 0;
    this.candleProgress = 0;

    this.currentDay = 1;
    this.overnightPauseRemaining = 0;
    this.pendingOvernightAtCandle = null;
    this.overnightGaps = [];
    this.triggeredPatternKeys.clear();
    this.activeFakeout = null;
    this.triggeredPreMoveIds.clear();

    // Native Real Historical OHLCV Mode
    if (this.activeRealSlice) {
      this.roundTotalCandles = this.activeRealSlice.bars.length;
      this.scriptedGaps = [];
      this.patterns = [];
      this.segments = [];

      // Deterministic intraday path RNG (seeded per slice/daily seed so intraday ticks are consistent)
      const sliceSeed =
        this.activeSeed !== null
          ? this.activeSeed
          : this.activeRealSlice.id.split('').reduce((acc, ch) => ((acc * 31 + ch.charCodeAt(0)) >>> 0), 2166136261);
      this.rng = createRng(sliceSeed);

      this.candles = this.buildRealLeadInCandles(this.activeRealSlice.pre);
      this.roundStartCandleIndex = this.candles.length;
      this.basePrice = this.activeRealSlice.bars[0][0] * 100;
      this.activeRealBarIdx = 0;
      this.startNextRealCandle(0, false);
      return;
    }

    if (this.activeScenario) {
      this.roundTotalCandles = this.activeScenario.roundCandles;
      this.priceFloorRatio = this.activeScenario.priceFloorRatio;
      this.priceCeilingRatio = this.activeScenario.priceCeilingRatio;
      this.scriptedGaps = this.activeScenario.overnightGaps
        ? this.activeScenario.overnightGaps.map((g) => ({ ...g }))
        : [];
    } else {
      this.roundTotalCandles = MonsterMarket.DEFAULT_ROUND_CANDLES;
      this.priceFloorRatio = 0.18;
      this.priceCeilingRatio = 3.6;
      this.scriptedGaps = [];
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

    // Lock exact round RNG before generating round segments/patterns/candles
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
      : this.buildDramaticScript(false);
    this.patterns = this.activeScenario?.patterns
      ? this.activeScenario.patterns.map((p) => ({ ...p }))
      : this.buildClassicPatterns();
    this.segIdx = 0;
    this.segRemaining = this.segments[0].candles;

    const lastClose = this.candles[this.candles.length - 1].close;
    this.startNextCandle(lastClose, false);
  }

  /**
   * Seamlessly convert ongoing demo chart into a live round without visual jump
   * (for real K-line modes, cleanly initializes the actual blind-test slice from Day 1 open).
   */
  public transitionDemoToLive(opts?: MarketResetOptions): void {
    if (opts?.realSlice) {
      this.reset(false, opts);
      return;
    }

    this.isDemo = false;
    this.activeRealSlice = null;
    this.realPlan = null;
    this.newsShock = null;
    if (opts !== undefined) {
      this.activeScenario = opts.scenario ?? null;
      this.activeSeed = opts.seed ?? null;
      this.scheduledNewsEvents = opts.newsEvents ? opts.newsEvents.map((n) => ({ ...n })) : [];
    }

    this.currentDay = 1;
    this.overnightPauseRemaining = 0;
    this.pendingOvernightAtCandle = null;
    this.overnightGaps = [];
    this.triggeredPatternKeys.clear();
    this.activeFakeout = null;
    this.triggeredPreMoveIds.clear();

    if (this.activeScenario) {
      this.roundTotalCandles = this.activeScenario.roundCandles;
      this.priceFloorRatio = this.activeScenario.priceFloorRatio;
      this.priceCeilingRatio = this.activeScenario.priceCeilingRatio;
      this.scriptedGaps = this.activeScenario.overnightGaps
        ? this.activeScenario.overnightGaps.map((g) => ({ ...g }))
        : [];
    } else {
      this.roundTotalCandles = MonsterMarket.DEFAULT_ROUND_CANDLES;
      this.priceFloorRatio = 0.18;
      this.priceCeilingRatio = 3.6;
      this.scriptedGaps = [];
    }

    this.basePrice = this.currentCandle.close;
    this.roundCandlesElapsed = 0;

    if (this.candles.length > 28) {
      const cut = this.candles.length - 28;
      this.candles = this.candles.slice(cut);
      this.candles.forEach((c, idx) => {
        c.index = idx;
      });
      this.currentCandle.index = this.candles.length;
    }
    this.roundStartCandleIndex = this.currentCandle.index;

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
    this.patterns = this.activeScenario?.patterns
      ? this.activeScenario.patterns.map((p) => ({ ...p }))
      : this.buildClassicPatterns();
    this.segIdx = 0;
    this.segRemaining = this.segments[0].candles;
    this.candleProgress = 0;
    this.startNextCandle(this.basePrice, false);
  }

  /**
   * Triggered the instant a breaking news countdown finishes.
   */
  public injectNewsShock(spec: NewsEventSpec): void {
    this.newsShock = {
      remainingCandles: Math.max(1, spec.impactCandles),
      driftPerCandle: spec.impactDriftPerCandle,
      volatility: spec.impactVolatility,
      volumeBoost: spec.impactVolumeBoost,
    };

    const minFloor = this.basePrice * this.priceFloorRatio;
    const maxCeil = this.basePrice * this.priceCeilingRatio;
    const impulse = spec.impactDriftPerCandle * 0.72;
    const nudged = Math.max(minFloor, Math.min(maxCeil, this.currentCandle.close * (1 + impulse)));
    this.plan.targetClose = nudged;
    this.plan.volumeBase = Math.max(this.plan.volumeBase, spec.impactVolumeBoost);
    this.plan.wobbleAmp = Math.max(
      this.plan.wobbleAmp,
      this.currentCandle.open * spec.impactVolatility * 0.42,
    );
  }

  private generateLeadInCandles(): Candle[] {
    const out: Candle[] = [];
    const total = MonsterMarket.LEAD_IN_CANDLES;
    let price = this.randRange(76, 86);

    for (let i = 0; i < total; i++) {
      const t = i / (total - 1);
      let drift: number;
      let vol: number;
      let phase: MarketPhase;

      if (t < 0.35) {
        drift = this.randRange(-0.02, 0.022);
        vol = 0.024;
        phase = 'consolidation';
      } else if (t < 0.72) {
        drift = this.randRange(0.006, 0.032);
        vol = 0.028;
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

  /**
   * Realistic Classic Random mode with 5 distinct market archetypes:
   * 0: Monster Stock Rally + Crash
   * 1: Slow Grinding Bear with Bull Traps (阴跌慢熊)
   * 2: Box Whipsaw Fakeout Meatgrinder (箱体画门)
   * 3: 45-degree Pig-Butchering Flash Crash (杀猪盘闪崩)
   * 4: Violent Crash + Pinbar Shakeouts + Deep V
   */
  private buildDramaticScript(fromLiveEntry = false): PhaseSegment[] {
    const archetype = this.randInt(0, 4);

    if (archetype === 1) {
      // Grinding bear with deceptive +10~14% dead-cat rallies
      return [
        { phase: 'consolidation', candles: 8, driftPerCandle: -0.004, volatility: 0.02, volumeBoost: 0.45 },
        { phase: 'crash', candles: 12, driftPerCandle: -0.034, volatility: 0.032, volumeBoost: 0.84 },
        { phase: 'rebound', candles: 7, driftPerCandle: 0.025, volatility: 0.028, volumeBoost: 0.72 },
        { phase: 'shakeout', candles: 15, driftPerCandle: -0.026, volatility: 0.03, volumeBoost: 0.78 },
        { phase: 'rebound', candles: 7, driftPerCandle: 0.024, volatility: 0.03, volumeBoost: 0.76 },
        { phase: 'crash', candles: 16, driftPerCandle: -0.034, volatility: 0.036, volumeBoost: 0.9 },
        { phase: 'rebound', candles: 8, driftPerCandle: 0.026, volatility: 0.032, volumeBoost: 0.8 },
        { phase: 'shakeout', candles: 17, driftPerCandle: -0.024, volatility: 0.03, volumeBoost: 0.8 },
        { phase: 'crash', candles: 18, driftPerCandle: -0.032, volatility: 0.036, volumeBoost: 0.88 },
        { phase: 'consolidation', candles: 16, driftPerCandle: -0.008, volatility: 0.026, volumeBoost: 0.6 },
      ];
    }

    if (archetype === 2) {
      // Box whipsaw & fakeout range meatgrinder
      return [
        { phase: 'rally', candles: 10, driftPerCandle: 0.02, volatility: 0.024, volumeBoost: 0.68 },
        { phase: 'crash', candles: 9, driftPerCandle: -0.026, volatility: 0.03, volumeBoost: 0.82 },
        { phase: 'rebound', candles: 10, driftPerCandle: 0.022, volatility: 0.028, volumeBoost: 0.74 },
        { phase: 'divergence', candles: 8, driftPerCandle: -0.004, volatility: 0.044, volumeBoost: 0.86 },
        { phase: 'crash', candles: 10, driftPerCandle: -0.032, volatility: 0.036, volumeBoost: 0.9 },
        { phase: 'rally', candles: 11, driftPerCandle: 0.026, volatility: 0.03, volumeBoost: 0.8 },
        { phase: 'crash', candles: 11, driftPerCandle: -0.034, volatility: 0.038, volumeBoost: 0.92 },
        { phase: 'rebound', candles: 12, driftPerCandle: 0.024, volatility: 0.03, volumeBoost: 0.78 },
        { phase: 'divergence', candles: 9, driftPerCandle: -0.006, volatility: 0.046, volumeBoost: 0.88 },
        { phase: 'crash', candles: 12, driftPerCandle: -0.03, volatility: 0.036, volumeBoost: 0.88 },
        { phase: 'rally', candles: 10, driftPerCandle: 0.022, volatility: 0.028, volumeBoost: 0.72 },
        { phase: 'consolidation', candles: 12, driftPerCandle: -0.008, volatility: 0.026, volumeBoost: 0.56 },
      ];
    }

    if (archetype === 3) {
      // 45-degree steady lure into flash crash
      return [
        { phase: 'rally', candles: 18, driftPerCandle: 0.02, volatility: 0.014, volumeBoost: 0.48 },
        { phase: 'rally', candles: 18, driftPerCandle: 0.024, volatility: 0.016, volumeBoost: 0.58 },
        { phase: 'parabolic', candles: 10, driftPerCandle: 0.034, volatility: 0.026, volumeBoost: 0.85 },
        { phase: 'crash', candles: 14, driftPerCandle: -0.072, volatility: 0.044, volumeBoost: 1.0 },
        { phase: 'rebound', candles: 8, driftPerCandle: 0.026, volatility: 0.036, volumeBoost: 0.82 },
        { phase: 'crash', candles: 18, driftPerCandle: -0.052, volatility: 0.042, volumeBoost: 0.96 },
        { phase: 'shakeout', candles: 18, driftPerCandle: -0.024, volatility: 0.032, volumeBoost: 0.78 },
        { phase: 'consolidation', candles: 20, driftPerCandle: -0.006, volatility: 0.026, volumeBoost: 0.56 },
      ];
    }

    if (archetype === 4) {
      // Violent crash + deep V + secondary shakeout
      return [
        { phase: 'consolidation', candles: 10, driftPerCandle: 0.004, volatility: 0.022, volumeBoost: 0.48 },
        { phase: 'crash', candles: 16, driftPerCandle: -0.054, volatility: 0.044, volumeBoost: 0.96 },
        { phase: 'divergence', candles: 6, driftPerCandle: -0.006, volatility: 0.056, volumeBoost: 0.98 },
        { phase: 'rebound', candles: 14, driftPerCandle: 0.044, volatility: 0.038, volumeBoost: 0.9 },
        { phase: 'shakeout', candles: 10, driftPerCandle: -0.028, volatility: 0.034, volumeBoost: 0.74 },
        { phase: 'parabolic', candles: 16, driftPerCandle: 0.046, volatility: 0.04, volumeBoost: 0.96 },
        { phase: 'divergence', candles: 6, driftPerCandle: -0.008, volatility: 0.054, volumeBoost: 0.96 },
        { phase: 'crash', candles: 18, driftPerCandle: -0.05, volatility: 0.042, volumeBoost: 0.96 },
        { phase: 'rebound', candles: 12, driftPerCandle: 0.028, volatility: 0.032, volumeBoost: 0.78 },
        { phase: 'consolidation', candles: 16, driftPerCandle: -0.006, volatility: 0.026, volumeBoost: 0.56 },
      ];
    }

    // Archetype 0: Classic volatile monster stock (still tempered with sharp crashes)
    const segs: PhaseSegment[] = [];
    if (fromLiveEntry && this.rng() < 0.6) {
      segs.push(
        { phase: 'shakeout', candles: this.randInt(4, 5), driftPerCandle: -this.randRange(0.018, 0.028), volatility: 0.026, volumeBoost: 0.55 },
        { phase: 'rally', candles: this.randInt(9, 12), driftPerCandle: this.randRange(0.024, 0.038), volatility: 0.028, volumeBoost: 0.72 },
      );
    } else {
      segs.push(
        { phase: 'consolidation', candles: this.randInt(4, 6), driftPerCandle: this.randRange(-0.006, 0.008), volatility: 0.02, volumeBoost: 0.38 },
        { phase: 'rally', candles: this.randInt(9, 11), driftPerCandle: this.randRange(0.026, 0.04), volatility: 0.028, volumeBoost: 0.74 },
      );
    }
    segs.push(
      { phase: 'parabolic', candles: this.randInt(6, 8), driftPerCandle: this.randRange(0.042, 0.066), volatility: 0.042, volumeBoost: 0.96 },
      { phase: 'divergence', candles: this.randInt(3, 4), driftPerCandle: this.randRange(-0.01, 0.01), volatility: 0.054, volumeBoost: 1.0 },
      { phase: 'crash', candles: this.randInt(8, 11), driftPerCandle: -this.randRange(0.052, 0.08), volatility: 0.044, volumeBoost: 0.98 },
      { phase: 'consolidation', candles: this.randInt(5, 7), driftPerCandle: this.randRange(-0.008, 0.008), volatility: 0.026, volumeBoost: 0.5 },
      { phase: 'rebound', candles: this.randInt(7, 10), driftPerCandle: this.randRange(0.03, 0.046), volatility: 0.034, volumeBoost: 0.82 },
      { phase: 'parabolic', candles: this.randInt(6, 8), driftPerCandle: this.randRange(0.044, 0.068), volatility: 0.044, volumeBoost: 0.98 },
      { phase: 'divergence', candles: this.randInt(3, 4), driftPerCandle: -0.006, volatility: 0.056, volumeBoost: 1.0 },
      { phase: 'crash', candles: this.randInt(9, 12), driftPerCandle: -this.randRange(0.054, 0.082), volatility: 0.046, volumeBoost: 0.98 },
      { phase: 'rebound', candles: this.randInt(7, 9), driftPerCandle: this.randRange(0.022, 0.036), volatility: 0.032, volumeBoost: 0.74 },
      { phase: 'crash', candles: this.randInt(8, 12), driftPerCandle: -this.randRange(0.032, 0.052), volatility: 0.038, volumeBoost: 0.86 },
      { phase: 'consolidation', candles: 16, driftPerCandle: -0.004, volatility: 0.024, volumeBoost: 0.5 },
    );
    return segs;
  }

  private buildClassicPatterns(): MarketPatternEvent[] {
    return [
      { kind: 'fakeout', startCandle: this.randInt(14, 22), lureCandles: this.rng() < 0.5 ? 2 : 3 },
      { kind: 'pinbar', startCandle: this.randInt(36, 48), spikeDepth: this.randRange(0.075, 0.115) },
      { kind: 'fakeout', startCandle: this.randInt(68, 78), lureCandles: 2 },
      { kind: 'pinbar', startCandle: this.randInt(96, 108), spikeDepth: this.randRange(0.07, 0.11) },
    ];
  }

  private getCurrentSegment(): PhaseSegment {
    if (this.segIdx >= this.segments.length) {
      if (this.activeScenario) {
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

  private checkLaggedNewsPreMove(): void {
    if (this.isDemo) return;
    const elapsed = this.roundCandlesElapsed;
    for (const spec of this.scheduledNewsEvents) {
      if (
        spec.newsKind === 'lagged' &&
        spec.leadCandles &&
        spec.leadCandles > 0 &&
        spec.leadDriftPerCandle !== undefined &&
        !this.triggeredPreMoveIds.has(spec.id) &&
        elapsed >= spec.triggerCandle - spec.leadCandles &&
        elapsed < spec.triggerCandle
      ) {
        this.triggeredPreMoveIds.add(spec.id);
        this.newsShock = {
          remainingCandles: spec.leadCandles,
          driftPerCandle: spec.leadDriftPerCandle,
          volatility: Math.max(0.032, spec.impactVolatility * 0.85),
          volumeBoost: Math.max(0.88, spec.impactVolumeBoost * 0.92),
        };
        break;
      }
    }
  }

  private resolveOvernightGapPct(atCandle: number): number {
    const scripted = this.scriptedGaps.find((g) => g.atCandle === atCandle);
    if (scripted) {
      // Tiny deterministic jitter (±0.8%) around scripted historical gap while keeping signature direction
      const jitter = this.randRange(-0.008, 0.008);
      const val = scripted.gapPct + jitter;
      return Math.max(-0.135, Math.min(0.135, val));
    }

    // Procedural gap (±4% ~ ±13%) lightly informed by upcoming segment, with real-market unpredictability
    const seg = this.getCurrentSegment();
    let upProb = 0.48;
    if (seg.driftPerCandle > 0.015) upProb = 0.62;
    else if (seg.driftPerCandle < -0.015) upProb = 0.34;
    const dir = this.rng() < upProb ? 1 : -1;
    const mag = this.randRange(0.042, 0.128);
    return dir * mag;
  }

  private startNextCandle(openPrice: number, isGapOpen: boolean): void {
    this.checkLaggedNewsPreMove();

    const seg = this.getCurrentSegment();
    const minFloor = this.basePrice * this.priceFloorRatio;
    const softFloor = this.basePrice * Math.max(this.priceFloorRatio * 1.4, 0.38);
    const softCeiling = this.basePrice * this.priceCeilingRatio;

    let effectiveDrift = seg.driftPerCandle;
    let effectiveVol = seg.volatility;
    let effectiveVolBoost = seg.volumeBoost;
    let effectivePhase = seg.phase;
    let pinbarSpikeDepth = 0;

    // 1. Check if a scripted/procedural fakeout or pinbar triggers on this round candle
    if (!this.isDemo && !this.activeFakeout) {
      const elapsed = this.roundCandlesElapsed;
      for (const pat of this.patterns) {
        const key = `${pat.kind}-${pat.startCandle}`;
        if (!this.triggeredPatternKeys.has(key) && elapsed === pat.startCandle) {
          this.triggeredPatternKeys.add(key);
          if (pat.kind === 'fakeout') {
            this.activeFakeout = {
              startCandle: elapsed,
              lureCandles: pat.lureCandles ?? 2,
              dumpCandles: 2,
              stepIndex: 0,
            };
          } else if (pat.kind === 'pinbar') {
            pinbarSpikeDepth = Math.max(0.06, Math.min(0.125, pat.spikeDepth ?? 0.095));
          }
          break;
        }
      }
    }

    // 2. Apply active fakeout override (lure 2-3 small green candles, then 2 heavy red dump candles)
    let forcedPatternDrift: number | null = null;
    if (this.activeFakeout) {
      const fo = this.activeFakeout;
      if (fo.stepIndex < fo.lureCandles) {
        forcedPatternDrift = this.randRange(0.022, 0.036);
        effectivePhase = 'rally';
        effectiveVol = 0.018;
        effectiveVolBoost = 0.72;
      } else {
        forcedPatternDrift = -this.randRange(0.048, 0.068);
        effectivePhase = 'crash';
        effectiveVol = 0.034;
        effectiveVolBoost = 1.0;
      }
      fo.stepIndex += 1;
      if (fo.stepIndex >= fo.lureCandles + fo.dumpCandles) {
        this.activeFakeout = null;
      }
    }

    // 3. Apply news shock override (highest priority after fakeout dump)
    if (this.newsShock && this.newsShock.remainingCandles > 0) {
      effectiveDrift = this.newsShock.driftPerCandle;
      effectiveVol = Math.max(effectiveVol, this.newsShock.volatility);
      effectiveVolBoost = Math.max(effectiveVolBoost, this.newsShock.volumeBoost);
      effectivePhase = effectiveDrift >= 0 ? 'parabolic' : 'crash';
      forcedPatternDrift = null;
      this.newsShock.remainingCandles -= 1;
      if (this.newsShock.remainingCandles <= 0) {
        this.newsShock = null;
      }
    }

    let drift: number;
    if (pinbarSpikeDepth > 0) {
      // Washout pinbar closes positive after plunging deeply intraday!
      drift = this.randRange(0.008, 0.026);
      effectiveVolBoost = Math.max(effectiveVolBoost, 0.96);
    } else if (forcedPatternDrift !== null) {
      drift = forcedPatternDrift;
    } else {
      drift = effectiveDrift + this.randRange(-effectiveVol * 0.58, effectiveVol * 0.58);
      if (!this.newsShock) {
        if (effectivePhase === 'rally' && this.rng() < 0.16) {
          drift = -this.randRange(0.008, 0.022);
        } else if (effectivePhase === 'crash' && this.rng() < 0.12 && this.priceFloorRatio > 0.15) {
          drift = this.randRange(0.008, 0.022);
        } else if (effectivePhase === 'divergence') {
          drift = (this.rng() < 0.5 ? 1 : -1) * this.randRange(0.015, 0.042);
        }
      }
    }

    // Soft guardrails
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
    const lowOvershoot =
      pinbarSpikeDepth > 0
        ? openPrice * pinbarSpikeDepth
        : bodyLo * (this.rng() * effectiveVol * wickMult);

    this.plan = {
      open: openPrice,
      targetClose,
      highOvershoot,
      lowOvershoot,
      phase: effectivePhase,
      volumeBase: Math.min(1, effectiveVolBoost * this.randRange(0.68, 1.15)),
      midPeakAt: pinbarSpikeDepth > 0 ? 0.82 : this.randRange(0.22, 0.58),
      midTroughAt: pinbarSpikeDepth > 0 ? 0.36 : this.randRange(0.42, 0.82),
      wobblePhase: this.randRange(0, Math.PI * 2),
      wobbleFreq: this.randRange(8, 16),
      wobbleAmp: openPrice * effectiveVol * this.randRange(0.18, 0.34),
      pinbarSpikeDepth,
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
      isPinbar: pinbarSpikeDepth > 0,
      isGapOpen,
    };

    this.segRemaining -= 1;
    if (this.segRemaining <= 0) {
      this.segIdx += 1;
      if (this.segIdx < this.segments.length) {
        this.segRemaining = this.segments[this.segIdx].candles;
      }
    }
  }

  private classifyRealCandlePhase(open: number, high: number, low: number, close: number): MarketPhase {
    const ret = open > 0 ? (close - open) / open : 0;
    const range = open > 0 ? (high - low) / open : 0;
    if (ret <= -0.045) return 'crash';
    if (ret >= 0.045) return 'parabolic';
    if (ret <= -0.018) return 'shakeout';
    if (ret >= 0.018) return 'rally';
    if (range >= 0.055) return 'divergence';
    return 'consolidation';
  }

  private isRealPinbar(open: number, high: number, low: number, close: number): boolean {
    const totalRange = high - low;
    if (open <= 0 || totalRange <= 0) return false;
    const lowerWick = Math.min(open, close) - low;
    return lowerWick / open >= 0.045 && lowerWick / totalRange >= 0.52 && (close - low) / totalRange >= 0.55;
  }

  private buildRealLeadInCandles(pre: readonly CompactOhlcv[]): Candle[] {
    const out: Candle[] = [];
    for (let i = 0; i < pre.length; i++) {
      const [oRaw, hRaw, lRaw, cRaw, v] = pre[i];
      const open = oRaw * 100;
      const high = hRaw * 100;
      const low = lRaw * 100;
      const close = cRaw * 100;
      const prevClose = i > 0 ? pre[i - 1][3] * 100 : open;
      const gapPct = prevClose > 0 ? (open - prevClose) / prevClose : 0;
      out.push({
        index: i,
        open,
        high,
        low,
        close,
        volume: v,
        phase: this.classifyRealCandlePhase(open, high, low, close),
        isPinbar: this.isRealPinbar(open, high, low, close),
        isGapOpen: i > 0 && Math.abs(gapPct) >= MonsterMarket.REAL_GAP_MARKER_THRESHOLD,
      });
    }
    return out;
  }

  private startNextRealCandle(barIdx: number, recordGap: boolean): OvernightGapMarker | null {
    const slice = this.activeRealSlice!;
    const raw = slice.bars[barIdx];
    const open = raw[0] * 100;
    const high = raw[1] * 100;
    const low = raw[2] * 100;
    const close = raw[3] * 100;
    const volume = raw[4];

    const prevCandle = this.candles.length > 0 ? this.candles[this.candles.length - 1] : null;
    const prevClose = prevCandle ? prevCandle.close : open;
    const gapPct = prevClose > 0 ? (open - prevClose) / prevClose : 0;
    const isRealGap = recordGap && Math.abs(gapPct) >= MonsterMarket.REAL_GAP_MARKER_THRESHOLD;

    // Realistic intraday extremum order:
    // Bullish days ~65% dip to low first then rally to high; Bearish days ~65% push to high first then dump to low.
    const isBull = close >= open;
    const lowFirst = isBull ? this.rng() < 0.65 : this.rng() < 0.35;
    const firstTarget = lowFirst ? low : high;
    const secondTarget = lowFirst ? high : low;

    this.realPlan = {
      open,
      high,
      low,
      close,
      volume,
      firstTarget,
      secondTarget,
      t1: this.randRange(0.24, 0.38),
      t2: this.randRange(0.62, 0.78),
      visitedFirst: false,
      visitedSecond: false,
      wobblePhase: this.randRange(0, Math.PI * 2),
      wobbleFreq: this.randRange(10, 18),
    };

    const nextIndex = prevCandle ? prevCandle.index + 1 : 0;
    this.currentCandle = {
      index: nextIndex,
      open,
      high: open,
      low: open,
      close: open,
      volume: volume * 0.22,
      phase: this.classifyRealCandlePhase(open, high, low, close),
      isPinbar: this.isRealPinbar(open, high, low, close),
      isGapOpen: isRealGap,
    };

    if (isRealGap && !this.isDemo) {
      const marker: OvernightGapMarker = {
        day: barIdx + 1,
        candleIndex: nextIndex,
        prevClose,
        openPrice: open,
        gapPct,
        isRealGap: true,
      };
      this.overnightGaps.push(marker);
      return marker;
    }
    return null;
  }

  private stepRealMarket(dt: number): MarketStepResult {
    const slice = this.activeRealSlice!;
    const prevPrice = this.currentCandle.close;
    let candleClosed = false;
    let realGapOpened: OvernightGapMarker | null = null;

    this.candleProgress += dt / MonsterMarket.REAL_CANDLE_DURATION;

    if (this.candleProgress >= 1) {
      const rp = this.realPlan!;
      // Strictly guarantee exact historical OHLCV on close
      this.currentCandle.open = rp.open;
      this.currentCandle.high = rp.high;
      this.currentCandle.low = rp.low;
      this.currentCandle.close = rp.close;
      this.currentCandle.volume = rp.volume;
      this.candles.push({ ...this.currentCandle });

      if (this.isDemo && this.candles.length > 220) {
        this.candles.shift();
      }

      candleClosed = true;
      this.activeRealBarIdx += 1;

      if (!this.isDemo) {
        this.roundCandlesElapsed += 1;
        this.currentDay = Math.min(this.roundTotalCandles, this.roundCandlesElapsed + 1);
      }

      if (!this.isDemo && this.roundCandlesElapsed >= this.roundTotalCandles) {
        this.candleProgress = 0;
        return {
          candleClosed: true,
          price: this.currentCandle.close,
          prevPrice,
          roundComplete: true,
          overnightCloseStarted: false,
          overnightGapOpened: null,
          realGapOpened: null,
        };
      }

      // Loop seamlessly in demo mode
      if (this.activeRealBarIdx >= slice.bars.length) {
        this.activeRealBarIdx = 0;
      }

      this.candleProgress = this.candleProgress % 1;
      realGapOpened = this.startNextRealCandle(this.activeRealBarIdx, true);

      // If a real native gap occurred on the opening tick, report the exact opening price first
      if (realGapOpened) {
        this.candleProgress = Math.min(this.candleProgress, 0.04);
        return {
          candleClosed: true,
          price: this.currentCandle.open,
          prevPrice,
          roundComplete: false,
          overnightCloseStarted: false,
          overnightGapOpened: null,
          realGapOpened,
        };
      }
    }

    const rp = this.realPlan!;
    const t = Math.min(1, Math.max(0, this.candleProgress));
    const smoothstep = (u: number) => u * u * (3 - 2 * u);

    let price: number;
    let segU = 0;
    if (t < rp.t1) {
      segU = rp.t1 > 0 ? t / rp.t1 : 1;
      price = rp.open + (rp.firstTarget - rp.open) * smoothstep(segU);
    } else if (t < rp.t2) {
      if (!rp.visitedFirst) {
        rp.visitedFirst = true;
        price = rp.firstTarget;
      } else {
        segU = (t - rp.t1) / Math.max(0.01, rp.t2 - rp.t1);
        price = rp.firstTarget + (rp.secondTarget - rp.firstTarget) * smoothstep(segU);
      }
    } else {
      if (!rp.visitedFirst) {
        rp.visitedFirst = true;
        this.currentCandle.high = Math.max(this.currentCandle.high, rp.firstTarget);
        this.currentCandle.low = Math.min(this.currentCandle.low, rp.firstTarget);
      }
      if (!rp.visitedSecond) {
        rp.visitedSecond = true;
        price = rp.secondTarget;
      } else {
        segU = (t - rp.t2) / Math.max(0.01, 1 - rp.t2);
        price = rp.secondTarget + (rp.close - rp.secondTarget) * smoothstep(segU);
      }
    }

    // Subtle intraday tape noise strictly bounded inside [low, high]
    const span = rp.high - rp.low;
    if (span > 0 && segU > 0 && segU < 1) {
      const micro = Math.sin(t * rp.wobbleFreq + rp.wobblePhase) * span * 0.055 * Math.sin(segU * Math.PI);
      price += micro;
    }
    price = Math.max(rp.low, Math.min(rp.high, price));

    this.currentCandle.close = price;
    if (price > this.currentCandle.high) this.currentCandle.high = price;
    if (price < this.currentCandle.low) this.currentCandle.low = price;
    this.currentCandle.volume = rp.volume * (0.22 + 0.78 * t);

    return {
      candleClosed,
      price,
      prevPrice,
      roundComplete: false,
      overnightCloseStarted: false,
      overnightGapOpened: null,
      realGapOpened,
    };
  }

  public step(dt: number): MarketStepResult {
    if (this.activeRealSlice && this.realPlan) {
      return this.stepRealMarket(dt);
    }

    const prevPrice = this.currentCandle.close;

    // Handle active 0.5s overnight market close halt
    if (!this.isDemo && this.overnightPauseRemaining > 0) {
      this.overnightPauseRemaining = Math.max(0, this.overnightPauseRemaining - dt);
      if (this.overnightPauseRemaining > 0) {
        return {
          candleClosed: false,
          price: prevPrice,
          prevPrice,
          roundComplete: false,
          overnightCloseStarted: false,
          overnightGapOpened: null,
          realGapOpened: null,
        };
      }

      // Overnight auction complete! Open next day with an explicit price gap!
      const atCandle = this.pendingOvernightAtCandle ?? this.roundCandlesElapsed;
      this.pendingOvernightAtCandle = null;
      this.currentDay = Math.min(MonsterMarket.TOTAL_DAYS, this.currentDay + 1);

      const gapPctRaw = this.resolveOvernightGapPct(atCandle);
      const minFloor = this.basePrice * this.priceFloorRatio;
      const maxCeil = this.basePrice * this.priceCeilingRatio;
      const openPrice = Math.max(minFloor, Math.min(maxCeil, prevPrice * (1 + gapPctRaw)));
      const actualGapPct = prevPrice > 0 ? (openPrice - prevPrice) / prevPrice : gapPctRaw;

      this.startNextCandle(openPrice, true);

      const gapMarker: OvernightGapMarker = {
        day: this.currentDay,
        candleIndex: this.currentCandle.index,
        prevClose: prevPrice,
        openPrice,
        gapPct: actualGapPct,
      };
      this.overnightGaps.push(gapMarker);

      return {
        candleClosed: false,
        price: openPrice,
        prevPrice,
        roundComplete: false,
        overnightCloseStarted: false,
        overnightGapOpened: gapMarker,
        realGapOpened: null,
      };
    }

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
          overnightCloseStarted: false,
          overnightGapOpened: null,
          realGapOpened: null,
        };
      }

      // Check if this candle closes a trading day (30 / 60 / 90)
      if (
        !this.isDemo &&
        (MonsterMarket.DAY_CLOSE_CANDLES as readonly number[]).includes(this.roundCandlesElapsed) &&
        this.roundCandlesElapsed < this.roundTotalCandles
      ) {
        this.candleProgress = 0;
        this.overnightPauseRemaining = MonsterMarket.OVERNIGHT_PAUSE_SEC;
        this.pendingOvernightAtCandle = this.roundCandlesElapsed;
        return {
          candleClosed: true,
          price: this.currentCandle.close,
          prevPrice,
          roundComplete: false,
          overnightCloseStarted: true,
          overnightGapOpened: null,
          realGapOpened: null,
        };
      }

      this.startNextCandle(this.currentCandle.close, false);
    }

    const t = Math.min(1, Math.max(0, this.candleProgress));
    const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    let price = this.plan.open + (this.plan.targetClose - this.plan.open) * eased;

    if (this.plan.pinbarSpikeDepth > 0) {
      // Sharp washout pinbar: plunges fast around t=0.36 to full spikeDepth, then snaps right back!
      const spikeBell = Math.exp(-Math.pow((t - this.plan.midTroughAt) / 0.13, 2));
      const reboundPeak = Math.exp(-Math.pow((t - this.plan.midPeakAt) / 0.14, 2));
      price += reboundPeak * this.plan.highOvershoot * 0.5 - spikeBell * this.plan.lowOvershoot;
    } else {
      const peakBell = Math.exp(-Math.pow((t - this.plan.midPeakAt) / 0.16, 2));
      const troughBell = Math.exp(-Math.pow((t - this.plan.midTroughAt) / 0.16, 2));
      const jitter =
        Math.sin(t * this.plan.wobbleFreq + this.plan.wobblePhase) *
        this.plan.wobbleAmp *
        Math.sin(t * Math.PI);
      price +=
        peakBell * this.plan.highOvershoot * 0.72 -
        troughBell * this.plan.lowOvershoot * 0.72 +
        jitter;
    }

    price = Math.max(this.basePrice * Math.min(0.12, this.priceFloorRatio * 0.85), price);

    this.currentCandle.close = price;
    if (price > this.currentCandle.high) this.currentCandle.high = price;
    if (price < this.currentCandle.low) this.currentCandle.low = price;
    this.currentCandle.volume = this.plan.volumeBase * (0.25 + 0.75 * t);

    return {
      candleClosed,
      price,
      prevPrice,
      roundComplete: false,
      overnightCloseStarted: false,
      overnightGapOpened: null,
      realGapOpened: null,
    };
  }

  public getCurrentPrice(): number {
    return this.currentCandle.close;
  }

  public getStockPct(price = this.currentCandle.close): number {
    return (price - this.basePrice) / this.basePrice;
  }

  /** Seconds until the next trading-day close (returns null in real mode, demo, > 2.5s away, on last day, or halted) */
  public getPreCloseWarningSec(): number | null {
    if (this.isDemo || this.activeRealSlice || this.overnightPauseRemaining > 0) return null;
    const elapsedExact = this.roundCandlesElapsed + this.candleProgress;
    for (const boundary of MonsterMarket.DAY_CLOSE_CANDLES) {
      if (boundary > elapsedExact && boundary < this.roundTotalCandles) {
        const sec = (boundary - elapsedExact) * MonsterMarket.CANDLE_DURATION;
        return sec <= MonsterMarket.PRE_CLOSE_WARN_SEC ? sec : null;
      }
    }
    return null;
  }

  /** Peak-to-current drop percentage over recent ~1.5s window (used for waterfall slippage & limit-down detection) */
  public getRecentDropPct(windowSec = 1.5): number {
    const lookbackCandles = Math.max(2, Math.ceil(windowSec / this.getCandleDuration()));
    const start = Math.max(0, this.candles.length - lookbackCandles);
    let maxP = Math.max(this.currentCandle.open, this.currentCandle.high);
    for (let i = start; i < this.candles.length; i++) {
      if (this.candles[i].high > maxP) maxP = this.candles[i].high;
    }
    if (maxP <= 0) return 0;
    return Math.max(0, (maxP - this.currentCandle.close) / maxP);
  }

  /** Single-candle sharp drop rate */
  public getCurrentCandleDropPct(): number {
    if (this.currentCandle.open <= 0) return 0;
    return Math.max(0, (this.currentCandle.open - this.currentCandle.close) / this.currentCandle.open);
  }

  /** Extreme panic limit-down threshold check */
  public isLimitDownPanic(): boolean {
    const drop15s = this.getRecentDropPct(1.5);
    const candleDrop = this.getCurrentCandleDropPct();
    if (drop15s >= 0.082) return true;
    if (drop15s >= 0.058 && (this.currentCandle.phase === 'crash' || candleDrop >= 0.04)) {
      return true;
    }
    return false;
  }

  public isCurrentCandlePinbar(): boolean {
    return Boolean(this.currentCandle.isPinbar);
  }

  public getActiveFakeoutPhase(): 'lure' | 'dump' | null {
    if (!this.activeFakeout) return null;
    // Note: stepIndex has already been incremented for the current candle in startNextCandle
    return this.activeFakeout.stepIndex <= this.activeFakeout.lureCandles ? 'lure' : 'dump';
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

  /** Recent lookback price trend ratio for chase-high behavioral diagnosis */
  public getRecentPriceTrendPct(lookback = 10): number {
    if (this.candles.length === 0) return 0;
    const refIdx = Math.max(0, this.candles.length - lookback);
    const refPrice = this.candles[refIdx].open;
    if (refPrice <= 0) return 0;
    return (this.currentCandle.close - refPrice) / refPrice;
  }

  /** Lightweight deep copy of current market state for 5-second rewind */
  public captureSnapshot(): MarketSnapshot {
    return {
      basePrice: this.basePrice,
      candles: this.candles.map((c) => ({ ...c })),
      currentCandle: { ...this.currentCandle },
      candleProgress: this.candleProgress,
      roundCandlesElapsed: this.roundCandlesElapsed,
      roundTotalCandles: this.roundTotalCandles,
      roundStartCandleIndex: this.roundStartCandleIndex,
      currentDay: this.currentDay,
      overnightPauseRemaining: this.overnightPauseRemaining,
      overnightGaps: this.overnightGaps.map((g) => ({ ...g })),
      pendingOvernightAtCandle: this.pendingOvernightAtCandle,
      triggeredPatternKeys: Array.from(this.triggeredPatternKeys),
      activeFakeout: this.activeFakeout ? { ...this.activeFakeout } : null,
      triggeredPreMoveIds: Array.from(this.triggeredPreMoveIds),
      segments: this.segments.map((s) => ({ ...s })),
      segIdx: this.segIdx,
      segRemaining: this.segRemaining,
      plan: this.plan ? { ...this.plan } : null,
      realPlan: this.realPlan ? { ...this.realPlan } : null,
      activeRealBarIdx: this.activeRealBarIdx,
      newsShock: this.newsShock ? { ...this.newsShock } : null,
    };
  }

  /** Restores market state from a captured snapshot cleanly */
  public restoreSnapshot(snap: MarketSnapshot): void {
    this.basePrice = snap.basePrice;
    this.candles = snap.candles.map((c) => ({ ...c }));
    this.currentCandle = { ...snap.currentCandle };
    this.candleProgress = snap.candleProgress;
    this.roundCandlesElapsed = snap.roundCandlesElapsed;
    this.roundTotalCandles = snap.roundTotalCandles;
    this.roundStartCandleIndex = snap.roundStartCandleIndex;
    this.currentDay = snap.currentDay;
    this.overnightPauseRemaining = snap.overnightPauseRemaining;
    this.overnightGaps = snap.overnightGaps.map((g) => ({ ...g }));
    this.pendingOvernightAtCandle = snap.pendingOvernightAtCandle;
    this.triggeredPatternKeys = new Set(snap.triggeredPatternKeys);
    this.activeFakeout = snap.activeFakeout ? { ...snap.activeFakeout } : null;
    this.triggeredPreMoveIds = new Set(snap.triggeredPreMoveIds);
    this.segments = snap.segments.map((s) => ({ ...s }));
    this.segIdx = snap.segIdx;
    this.segRemaining = snap.segRemaining;
    if (snap.plan) this.plan = { ...snap.plan };
    this.realPlan = snap.realPlan ? { ...snap.realPlan } : null;
    this.activeRealBarIdx = snap.activeRealBarIdx;
    this.newsShock = snap.newsShock ? { ...snap.newsShock } : null;
  }

  public getRoundProgress(): number {
    if (this.isDemo) return 0;
    return Math.min(1, (this.roundCandlesElapsed + this.candleProgress) / this.roundTotalCandles);
  }

  public getRemainingSeconds(): number {
    const dur = this.getCandleDuration();
    if (this.isDemo) return this.roundTotalCandles * dur;
    const remCandles = Math.max(
      0,
      this.roundTotalCandles - (this.roundCandlesElapsed + this.candleProgress),
    );
    return remCandles * dur + this.overnightPauseRemaining;
  }

  /** Returns the full set of round candles (including the live candle) for poster thumbnail */
  public getRoundCandlesSnapshot(): Candle[] {
    const start = this.activeRealSlice
      ? this.roundStartCandleIndex
      : Math.max(0, this.roundStartCandleIndex - 4);
    const slice = this.candles.filter((c) => c.index >= start);
    if (slice.length === 0 || slice[slice.length - 1].index !== this.currentCandle.index) {
      slice.push({ ...this.currentCandle });
    }
    return slice;
  }
}
