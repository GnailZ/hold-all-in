import { REAL_MARKET_SLICES, type RealMarketSlice } from './realMarketData';
import { getTodayDateKey, hashStringToSeed } from './scenarios';

export { REAL_MARKET_SLICES };
export type { RealMarketCategory, RealMarketRegime, RealMarketSlice, CompactOhlcv } from './realMarketData';

export function getRealSliceById(id: string): RealMarketSlice | undefined {
  return REAL_MARKET_SLICES.find((s) => s.id === id);
}

/**
 * Deterministic daily real-market slice for a given YYYY-MM-DD date.
 * Every player on the same calendar day faces the exact same hidden real stock & 120-day tape.
 */
export function getDailyRealSpec(dateKey = getTodayDateKey()): {
  dateKey: string;
  seed: number;
  slice: RealMarketSlice;
} {
  const seed = hashStringToSeed(`hold-all-in-real-daily-v4::${dateKey}`);
  const idx = seed % REAL_MARKET_SLICES.length;
  return {
    dateKey,
    seed,
    slice: REAL_MARKET_SLICES[idx],
  };
}

/**
 * Blind-test real slice picker:
 * Strongly prefers slices the player hasn't unlocked yet and never repeats immediately back-to-back.
 */
export function pickBlindRealSlice(
  unlockedIds: string[],
  excludeId?: string,
): RealMarketSlice {
  const unlockedSet = new Set(unlockedIds);
  const unplayed = REAL_MARKET_SLICES.filter(
    (s) => !unlockedSet.has(s.id) && s.id !== excludeId,
  );
  const pool =
    unplayed.length > 0
      ? unplayed
      : REAL_MARKET_SLICES.filter((s) => s.id !== excludeId);
  const finalPool = pool.length > 0 ? pool : REAL_MARKET_SLICES;
  return finalPool[Math.floor(Math.random() * finalPool.length)];
}

/**
 * Picks a separate real slice for the idle demo background so demo never leaks the active blind-test slice.
 */
export function pickDemoRealSlice(excludeId?: string): RealMarketSlice {
  const pool = REAL_MARKET_SLICES.filter((s) => s.id !== excludeId);
  const list = pool.length > 0 ? pool : REAL_MARKET_SLICES;
  return list[Math.floor(Math.random() * list.length)];
}
