export type GameMode = 'demo' | 'playing' | 'ended';

export type MarketPhase =
  | 'consolidation'
  | 'shakeout'
  | 'rally'
  | 'parabolic'
  | 'divergence'
  | 'crash'
  | 'rebound';

export interface Candle {
  index: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  phase: MarketPhase;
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
  /** Max drop below sellPrice observed after selling (before next buy) */
  maxEscapePct: number;
  /** Money saved by selling before subsequent drop */
  maxDodgedAmount: number;
  /** Max rise above sellPrice observed after selling (before next buy) */
  maxSoldEarlyPct: number;
  wasDipBuy: boolean;
  wasTopSell: boolean;
}

export interface ActivePosition {
  buyIndex: number;
  buyProgress: number;
  buyPrice: number;
  buyEquity: number;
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
  /** Running min price after sell */
  minPriceAfter: number;
  /** Running max price after sell */
  maxPriceAfter: number;
  /** Milestones already triggered */
  triggeredEscapeTiers: Set<number>;
  triggeredSoldEarlyTiers: Set<number>;
  topSellAwarded: boolean;
  lastDodgedShown: number;
  lastDodgedTime: number;
  /** Current live dodge amount & escape % for live counter */
  currentEscapePct: number;
  currentDodgedAmount: number;
  currentSoldEarlyPct: number;
  currentMissedAmount: number;
}

export interface FloatingCallout {
  id: number;
  kind: 'milestone-profit' | 'milestone-loss' | 'new-high' | 'escape-tier' | 'dodged' | 'sold-early' | 'special';
  eyebrow?: string;
  text: string;
  color: 'red' | 'green' | 'gold' | 'white';
  scale: number;
  /** Normalized position hint on canvas */
  anchor: 'price' | 'center-right';
  createdAt: number;
  duration: number;
  xOffset: number;
  yOffset: number;
}

export interface RoundSummary {
  id: string;
  timestamp: number;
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
  busted: boolean;
  personaTitle: string;
  personaQuote: string;
}

export interface HistoryStore {
  bestEquity: number;
  totalRounds: number;
  records: RoundSummary[];
}
