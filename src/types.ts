import type { RealMarketCategory, RealMarketRegime } from './realMarketData';

export type GameMode = 'demo' | 'playing' | 'ended';

export type PlayMode = 'real' | 'daily-real' | 'history' | 'classic';

export type LeverageTier = 1 | 3 | 5;

export type MarketPhase =
  | 'consolidation'
  | 'shakeout'
  | 'rally'
  | 'parabolic'
  | 'divergence'
  | 'crash'
  | 'rebound';

export type NewsTagType = 'bear' | 'bull' | 'flash' | 'rumor' | 'lagged';

export type NewsKind = 'lagged' | 'rumor' | 'flash';

export type SellOrderMode = 'normal' | 'waterfall' | 'limit_down';

export interface Candle {
  index: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  phase: MarketPhase;
  isPinbar?: boolean;
  isGapOpen?: boolean;
}

export interface PhaseSegment {
  phase: MarketPhase;
  candles: number;
  driftPerCandle: number;
  volatility: number;
  volumeBoost: number;
}

export interface OvernightGapSpec {
  /** Round candle boundary where overnight close occurs (30 / 60 / 90) */
  atCandle: number;
  /** Signed gap percentage (e.g. -0.105 for -10.5% low open, +0.092 for +9.2% high open) */
  gapPct: number;
  /** Optional short flavor note */
  note?: string;
}

export interface OvernightGapMarker {
  day: number; // 2, 3, 4 for scripted; 2..120 for real daily K-line
  candleIndex: number; // absolute candle index of first candle of the new day
  prevClose: number;
  openPrice: number;
  gapPct: number;
  /** True when originating from a native real historical daily open gap */
  isRealGap?: boolean;
}

export interface MarketPatternEvent {
  kind: 'fakeout' | 'pinbar';
  /** Round candle index when this pattern begins */
  startCandle: number;
  /** For pinbar: downward wick depth ratio (0.06..0.12) */
  spikeDepth?: number;
  /** For fakeout: lure candle count (2 or 3) */
  lureCandles?: number;
}

export interface NewsEventSpec {
  id: string;
  /** Round candle index when the news banner slides in */
  triggerCandle: number;
  /** Real market news category: ~40% lagged (insider front-run), ~30% rumor, ~30% flash */
  newsKind: NewsKind;
  tagType: NewsTagType;
  /** Visual tag badge: 📡 延迟快讯 / 🟡 市场小作文 / ⚡ 盘中急电 */
  tagLabel: string;
  /** Short punchy headline — NEVER mentions real company/ticker names */
  headline: string;
  /** Countdown seconds before shock (lagged: 0.35-0.55s, rumor: 1.0s, flash: 0.8-1.0s) */
  countdownSec?: number;
  /** For lagged news: how many candles BEFORE banner the insider move starts (1..2) */
  leadCandles?: number;
  /** For lagged news: signed drift per candle during the insider front-run */
  leadDriftPerCandle?: number;
  /** Anti-pattern / twist events (~50% of rumors, or exhaustion reversal on lagged news) */
  isTwist: boolean;
  /** Dramatic callout shown on impact when isTwist is true */
  twistCallout?: string;
  /** How many candles the immediate impact shock lasts */
  impactCandles: number;
  /** Signed drift per candle during shock */
  impactDriftPerCandle: number;
  impactVolatility: number;
  impactVolumeBoost: number;
}

export interface ActiveNewsState {
  spec: NewsEventSpec;
  phase: 'countdown' | 'impact';
  countdownRemaining: number;
  totalCountdown: number;
  impactRemaining: number;
}

export interface HistoricalScenario {
  id: string;
  /** Full revealed event name, e.g. 2021 GameStop（GME）世纪逼空 */
  title: string;
  shortName: string;
  /** Cryptic in-round clue without revealing the ticker */
  eraHint: string;
  yearLabel: string;
  summaryTag: string;
  /** Sharp one-line commentary on reveal */
  sharpComment: string;
  baseSeed: number;
  roundCandles: number;
  priceFloorRatio: number;
  priceCeilingRatio: number;
  segments: PhaseSegment[];
  newsEvents: NewsEventSpec[];
  /** Optional scripted overnight gaps at day boundaries (30 / 60 / 90) */
  overnightGaps?: OvernightGapSpec[];
  /** Optional scripted fakeouts and washout pinbars */
  patterns?: MarketPatternEvent[];
}

export interface TradeMarker {
  type: 'B' | 'S';
  candleIndex: number;
  /** Fractional offset [0, 1] within the candle for exact horizontal placement */
  progress: number;
  price: number;
  /** Only for 'S' markers */
  returnPct?: number;
  pnlAmount?: number;
  isTopSell?: boolean;
  leverage?: LeverageTier;
  isLiquidation?: boolean;
}

export interface CompletedTrade {
  id: number;
  buyIndex: number;
  sellIndex: number;
  buyPrice: number;
  sellPrice: number;
  buyEquity: number;
  sellEquity: number;
  pnlAmount: number;
  returnPct: number;
  frictionCost: number;
  slippageCost: number;
  slippagePct: number;
  sellMode: SellOrderMode | 'forced' | 'liquidation';
  maxEscapePct: number;
  maxDodgedAmount: number;
  maxSoldEarlyPct: number;
  wasDipBuy: boolean;
  wasTopSell: boolean;
  maxLeverage: LeverageTier;
  wasLiquidated?: boolean;
  /** Candles held (sellIndex - buyIndex) for behavioral diagnosis */
  holdCandles?: number;
  /** Recent 10-bar price rise before entry (> 0.04 indicates chasing highs) */
  entryTrendPct?: number;
}

export interface PendingSellOrder {
  mode: SellOrderMode;
  remaining: number;
  totalDuration: number;
  triggerPrice: number;
  triggerEquity: number;
}

export interface ActivePosition {
  buyIndex: number;
  buyProgress: number;
  buyPrice: number;
  /** Pre-fee equity committed to this trade (for accurate net PnL including fees) */
  buyEquity: number;
  /** Commission/spread paid on buy */
  buyFee: number;
  /** Active leverage multiplier (1x / 3x / 5x) */
  leverage: LeverageTier;
  /** Highest leverage reached during this position */
  maxLeverageUsed: LeverageTier;
  /** Anchor equity & price when leverage was last set (ensures 0-jump continuous transitions) */
  marginAnchorPrice: number;
  marginAnchorEquity: number;
  /** Exact price where isolated leveraged equity reaches liquidation threshold (null when 1x) */
  liquidationPrice: number | null;
  /** Live equity computed continuously */
  liveEquity: number;
  /** Peak unrealized profit in yuan during this trade */
  peakPnl: number;
  /** Deepest unrealized loss in yuan during this trade */
  troughPnl: number;
  /** Price drop from recent high when entering (for 精准抄底 / 半山腰抄底王 detection) */
  entryDrawdownPct: number;
  /** Recent 10-bar price rise when entering (for chase-high diagnosis) */
  entryTrendPct: number;
  /** T+1 lightweight 0.9s lock period remaining */
  lockRemaining: number;
  /** True if player released during 0.9s lock -> auto-queues sell when lock expires */
  sellQueued: boolean;
  /** Active matching / waterfall / limit-down sell queue */
  pendingSell: PendingSellOrder | null;
  /** Whether player bought inside an active fakeout lure window */
  boughtInFakeout: boolean;
  triggeredFakeoutRoast: boolean;
  /** Milestones already triggered in this trade */
  triggeredProfitMilestones: Set<number>;
  triggeredLossMilestones: Set<number>;
  triggeredDipBadge: boolean;
  triggeredDeepVBadge: boolean;
}

export interface PostSellTracker {
  tradeId: number;
  sellIndex: number;
  sellProgress: number;
  sellPrice: number;
  sellEquity: number;
  returnPct: number;
  minPriceAfter: number;
  maxPriceAfter: number;
  triggeredEscapeTiers: Set<number>;
  triggeredSoldEarlyTiers: Set<number>;
  topSellAwarded: boolean;
  lastDodgedShown: number;
  lastDodgedTime: number;
  currentEscapePct: number;
  currentDodgedAmount: number;
  currentSoldEarlyPct: number;
  currentMissedAmount: number;
}

export interface PosterRoundData {
  candles: Candle[];
  markers: TradeMarker[];
  overnightGaps: OvernightGapMarker[];
  basePrice: number;
}

export interface RoundSummary {
  id: string;
  timestamp: number;
  playMode: PlayMode | 'daily';
  dailyDate?: string;
  scenarioId?: string;
  scenarioTitle?: string;
  scenarioComment?: string;
  eraHint?: string;
  // v4 Real native K-line reveal metadata
  realSliceId?: string;
  realSymbol?: string;
  realName?: string;
  realMarket?: RealMarketCategory;
  realStartDate?: string;
  realEndDate?: string;
  realRegime?: RealMarketRegime;
  realRegimeLabel?: string;
  realMaxDrawdownPct?: number;
  realAmplitudePct?: number;
  realUnlockedCount?: number;
  totalRealSlices?: number;
  // v4 Buy & Hold (躺平死拿) benchmark comparison
  buyHoldReturnPct: number;
  buyHoldFinalEquity: number;
  buyHoldPnl: number;
  alphaPct: number;
  beatBuyHold: boolean;
  finalEquity: number;
  initialEquity: number;
  totalReturnPct: number;
  totalPnl: number;
  tradeCount: number;
  winCount: number;
  winRate: number;
  bestTradePct: number;
  bestTradePnl: number;
  maxDodgedAmount: number;
  maxEscapePct: number;
  topSellCount: number;
  maxLeverageUsed: LeverageTier;
  totalFrictionCost: number;
  totalSlippageCost: number;
  totalRealityDrag: number;
  overnightTradesCount: number;
  overnightNetPnl: number;
  overnightBestGapPct: number;
  overnightWorstGapPct: number;
  overnightLiquidated: boolean;
  pinbarLiquidated: boolean;
  limitDownTrapCount: number;
  knifeCatchLossCount: number;
  busted: boolean;
  liquidated: boolean;
  beatPct: number;
  unlockedCount?: number;
  totalScenarios?: number;
  isNewUnlock?: boolean;
  isRevived?: boolean;
  usedFeeFree?: boolean;
  usedLiqShield?: boolean;
  personaTitle: string;
  personaQuote: string;
}

export interface DailyRecord {
  date: string;
  completed: boolean;
  bestEquity: number;
  bestReturnPct: number;
  attempts: number;
  scenarioId: string;
}

export interface HistoryStore {
  bestEquity: number;
  totalRounds: number;
  records: RoundSummary[];
  unlockedScenarioIds: string[];
  dailyRecords: Record<string, DailyRecord>;
  // v4 Real K-line blind test cumulative tracking
  unlockedRealSliceIds: string[];
  dailyRealRecords: Record<string, DailyRecord>;
  realRoundsCount: number;
  realBeatBuyHoldCount: number;
}
