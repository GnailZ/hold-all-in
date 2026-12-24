export type GameMode = 'demo' | 'playing' | 'ended';

export type PlayMode = 'history' | 'daily' | 'classic';

export type LeverageTier = 1 | 3 | 5;

export type MarketPhase =
  | 'consolidation'
  | 'shakeout'
  | 'rally'
  | 'parabolic'
  | 'divergence'
  | 'crash'
  | 'rebound';

export type NewsTagType = 'bear' | 'bull' | 'flash' | 'rumor';

export interface Candle {
  index: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  phase: MarketPhase;
}

export interface PhaseSegment {
  phase: MarketPhase;
  candles: number;
  driftPerCandle: number;
  volatility: number;
  volumeBoost: number;
}

export interface NewsEventSpec {
  id: string;
  /** Round candle index when the news banner slides in (1.5s before impact) */
  triggerCandle: number;
  tagType: NewsTagType;
  /** Visual tag badge, e.g. 🔴 突发利空 / 🟢 突发消息 / ⚡ 盘中急电 / 🟡 小道消息 */
  tagLabel: string;
  /** Short punchy headline — NEVER mentions real company/ticker names */
  headline: string;
  /** ~30% anti-pattern / twist events */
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
  maxEscapePct: number;
  maxDodgedAmount: number;
  maxSoldEarlyPct: number;
  wasDipBuy: boolean;
  wasTopSell: boolean;
  maxLeverage: LeverageTier;
  wasLiquidated?: boolean;
}

export interface ActivePosition {
  buyIndex: number;
  buyProgress: number;
  buyPrice: number;
  buyEquity: number;
  /** Active leverage multiplier (1x / 3x / 5x) */
  leverage: LeverageTier;
  /** Highest leverage reached during this position */
  maxLeverageUsed: LeverageTier;
  /** Anchor equity & price when leverage was last set (ensures 0-jump continuous transitions) */
  marginAnchorPrice: number;
  marginAnchorEquity: number;
  /** Exact price where isolated leveraged equity reaches 0 (null when 1x) */
  liquidationPrice: number | null;
  /** Live equity computed continuously */
  liveEquity: number;
  /** Peak unrealized profit in yuan during this trade */
  peakPnl: number;
  /** Deepest unrealized loss in yuan during this trade */
  troughPnl: number;
  /** Price drop from recent high when entering (for 精准抄底 detection) */
  entryDrawdownPct: number;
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
  basePrice: number;
}

export interface RoundSummary {
  id: string;
  timestamp: number;
  playMode: PlayMode;
  dailyDate?: string;
  scenarioId?: string;
  scenarioTitle?: string;
  scenarioComment?: string;
  eraHint?: string;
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
  busted: boolean;
  liquidated: boolean;
  beatPct: number;
  unlockedCount?: number;
  totalScenarios?: number;
  isNewUnlock?: boolean;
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
}
