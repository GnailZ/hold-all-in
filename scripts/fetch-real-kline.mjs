#!/usr/bin/env node
/**
 * Fetches 100% genuine historical daily OHLCV K-lines from public real-market APIs:
 * - Eastmoney Historical K-Line API (A-shares, US stocks, Indices, Gold ETF)
 * - Binance Public Market Data API (BTC, ETH, DOGE)
 *
 * Curates 42 non-overlapping 120-trading-day real slices with balanced market regimes
 * (breaking survivorship bias) and writes compact static data to src/realMarketData.ts.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_FILE = path.join(ROOT, 'src', 'realMarketData.ts');

const SLICE_LEN = 120;
const PRE_LEN = 20;

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  Accept: 'application/json,text/plain,*/*',
};

/** @type {Array<{symbol:string, name:string, market:'A股'|'美股'|'加密'|'指数', source:'eastmoney'|'binance', secid?:string, binanceSym?:string}>} */
const UNIVERSE = [
  // A-shares
  { symbol: '600519.SS', name: '贵州茅台', market: 'A股', source: 'eastmoney', secid: '1.600519' },
  { symbol: '300750.SZ', name: '宁德时代', market: 'A股', source: 'eastmoney', secid: '0.300750' },
  { symbol: '002594.SZ', name: '比亚迪', market: 'A股', source: 'eastmoney', secid: '0.002594' },
  { symbol: '601318.SS', name: '中国平安', market: 'A股', source: 'eastmoney', secid: '1.601318' },
  { symbol: '600036.SS', name: '招商银行', market: 'A股', source: 'eastmoney', secid: '1.600036' },
  { symbol: '601012.SS', name: '隆基绿能', market: 'A股', source: 'eastmoney', secid: '1.601012' },
  { symbol: '601766.SS', name: '中国中车', market: 'A股', source: 'eastmoney', secid: '1.601766' },
  { symbol: '002230.SZ', name: '科大讯飞', market: 'A股', source: 'eastmoney', secid: '0.002230' },
  { symbol: '000858.SZ', name: '五粮液', market: 'A股', source: 'eastmoney', secid: '0.000858' },
  // Broad Indices & Gold
  { symbol: '000001.SS', name: '上证指数', market: '指数', source: 'eastmoney', secid: '1.000001' },
  { symbol: '399006.SZ', name: '创业板指', market: '指数', source: 'eastmoney', secid: '0.399006' },
  { symbol: 'SPY', name: '标普500', market: '指数', source: 'eastmoney', secid: '107.SPY' },
  { symbol: 'QQQ', name: '纳指100', market: '指数', source: 'eastmoney', secid: '105.QQQ' },
  { symbol: 'GLD', name: '黄金ETF', market: '指数', source: 'eastmoney', secid: '107.GLD' },
  // US Stocks
  { symbol: 'NVDA', name: '英伟达', market: '美股', source: 'eastmoney', secid: '105.NVDA' },
  { symbol: 'TSLA', name: '特斯拉', market: '美股', source: 'eastmoney', secid: '105.TSLA' },
  { symbol: 'AAPL', name: '苹果', market: '美股', source: 'eastmoney', secid: '105.AAPL' },
  { symbol: 'META', name: 'Meta', market: '美股', source: 'eastmoney', secid: '105.META' },
  { symbol: 'NFLX', name: '奈飞', market: '美股', source: 'eastmoney', secid: '105.NFLX' },
  { symbol: 'INTC', name: '英特尔', market: '美股', source: 'eastmoney', secid: '105.INTC' },
  { symbol: 'BABA', name: '阿里巴巴', market: '美股', source: 'eastmoney', secid: '106.BABA' },
  { symbol: 'PDD', name: '拼多多', market: '美股', source: 'eastmoney', secid: '105.PDD' },
  { symbol: 'BILI', name: '哔哩哔哩', market: '美股', source: 'eastmoney', secid: '105.BILI' },
  { symbol: 'NIO', name: '蔚来', market: '美股', source: 'eastmoney', secid: '106.NIO' },
  { symbol: 'GME', name: 'GameStop', market: '美股', source: 'eastmoney', secid: '106.GME' },
  { symbol: 'COIN', name: 'Coinbase', market: '美股', source: 'eastmoney', secid: '105.COIN' },
  { symbol: 'PLTR', name: 'Palantir', market: '美股', source: 'eastmoney', secid: '105.PLTR' },
  // Crypto
  { symbol: 'BTC-USD', name: '比特币', market: '加密', source: 'binance', binanceSym: 'BTCUSDT' },
  { symbol: 'ETH-USD', name: '以太坊', market: '加密', source: 'binance', binanceSym: 'ETHUSDT' },
  { symbol: 'DOGE-USD', name: '狗狗币', market: '加密', source: 'binance', binanceSym: 'DOGEUSDT' },
];

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

function round4Pct(n) {
  return Math.round(n * 10000) / 10000;
}

async function fetchJsonWithRetry(url, retries = 3) {
  let lastErr;
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url, {
        headers: HEADERS,
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw lastErr;
}

async function fetchEastmoneySeries(secid, fqt) {
  // fields2=f51(date),f52(open),f53(close),f54(high),f55(low),f56(vol)
  const url = `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${encodeURIComponent(
    secid,
  )}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56&klt=101&fqt=${fqt}&beg=20180101&end=20251231`;
  const json = await fetchJsonWithRetry(url);
  const lines = json?.data?.klines;
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new Error(`No Eastmoney klines for ${secid} (fqt=${fqt})`);
  }
  const bars = [];
  for (const line of lines) {
    const [date, oStr, cStr, hStr, lStr, vStr] = line.split(',');
    const open = Number(oStr);
    const close = Number(cStr);
    const high = Number(hStr);
    const low = Number(lStr);
    const volume = Number(vStr);
    if (
      !date ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      !Number.isFinite(volume) ||
      open <= 0 ||
      high <= 0 ||
      low <= 0 ||
      close <= 0 ||
      volume < 0
    ) {
      continue;
    }
    if (high < Math.max(open, close) || low > Math.min(open, close)) {
      continue;
    }
    bars.push({ date, open, high, low, close, volume });
  }
  return bars;
}

async function fetchEastmoneyDaily(secid) {
  // Use exact exchange-traded prices (fqt=0) and cross-check against back-adjusted (fqt=2)
  // to tag any stock-split / bonus-share discontinuity so split windows are cleanly skipped.
  const [rawBars, adjBars] = await Promise.all([
    fetchEastmoneySeries(secid, 0),
    fetchEastmoneySeries(secid, 2),
  ]);
  const adjByDate = new Map(adjBars.map((b) => [b.date, b]));
  for (let i = 0; i < rawBars.length; i++) {
    rawBars[i].hasCorporateActionJump = false;
    if (i === 0) continue;
    const prevRaw = rawBars[i - 1];
    const curRaw = rawBars[i];
    const prevAdj = adjByDate.get(prevRaw.date);
    const curAdj = adjByDate.get(curRaw.date);
    if (prevAdj && curAdj && prevAdj.close > 0 && prevRaw.close > 0) {
      const rawRatio = curRaw.open / prevRaw.close;
      const adjRatio = curAdj.open / prevAdj.close;
      // Flag any stock split / bonus-share / large ex-dividend gap (>4% discrepancy)
      if (Math.abs(rawRatio - adjRatio) > 0.04) {
        curRaw.hasCorporateActionJump = true;
      }
    }
  }
  return rawBars;
}

async function fetchBinanceDaily(symbol) {
  // Pull 2019-01-01 to 2025-12-31 in 1000-day pages
  const startMs = Date.UTC(2019, 0, 1);
  const endMs = Date.UTC(2025, 11, 31, 23, 59, 59);
  const bars = [];
  let cursor = startMs;
  while (cursor < endMs) {
    const url = `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=1d&startTime=${cursor}&endTime=${endMs}&limit=1000`;
    const rows = await fetchJsonWithRetry(url);
    if (!Array.isArray(rows) || rows.length === 0) break;
    for (const r of rows) {
      const ts = Number(r[0]);
      const date = new Date(ts).toISOString().slice(0, 10);
      const open = Number(r[1]);
      const high = Number(r[2]);
      const low = Number(r[3]);
      const close = Number(r[4]);
      const volume = Number(r[5]);
      if (
        !Number.isFinite(open) ||
        !Number.isFinite(high) ||
        !Number.isFinite(low) ||
        !Number.isFinite(close) ||
        !Number.isFinite(volume) ||
        open <= 0 ||
        high <= 0 ||
        low <= 0 ||
        close <= 0
      ) {
        continue;
      }
      if (high < Math.max(open, close) || low > Math.min(open, close)) {
        continue;
      }
      bars.push({ date, open, high, low, close, volume });
    }
    const lastTs = Number(rows[rows.length - 1][0]);
    if (lastTs <= cursor || rows.length < 1000) break;
    cursor = lastTs + 86_400_000;
  }
  // Deduplicate by date
  const seen = new Set();
  return bars.filter((b) => {
    if (seen.has(b.date)) return false;
    seen.add(b.date);
    return true;
  });
}

function analyzeWindow(rawBars, startIdx) {
  const pre = rawBars.slice(startIdx - PRE_LEN, startIdx);
  const slice = rawBars.slice(startIdx, startIdx + SLICE_LEN);
  if (pre.length !== PRE_LEN || slice.length !== SLICE_LEN) return null;

  // Reject slices containing stock splits, bonus shares, or extreme data anomalies
  for (let i = 1; i < slice.length; i++) {
    if (slice[i].hasCorporateActionJump) return null;
    const ratio = slice[i].close / slice[i - 1].close;
    if (ratio > 2.2 || ratio < 0.35) return null;
  }
  for (let i = 1; i < pre.length; i++) {
    if (pre[i].hasCorporateActionJump) return null;
    const ratio = pre[i].close / pre[i - 1].close;
    if (ratio > 2.2 || ratio < 0.35) return null;
  }
  if (slice[0].hasCorporateActionJump) return null;
  // Reject slices where prices are tiny or zero
  const firstOpen = slice[0].open;
  if (firstOpen <= 0) return null;
  const lastClose = slice[SLICE_LEN - 1].close;

  const buyHoldReturnPct = (lastClose - firstOpen) / firstOpen;

  let hi = -Infinity;
  let lo = Infinity;
  let peak = firstOpen;
  let maxDrawdownPct = 0;
  let maxRunupFromStart = 0;
  let maxDropFromStart = 0;
  let maxPeakIdx = 0;
  let minTroughIdx = 0;
  let pathLength = 0;
  let gapCount = 0;
  let bigShadowCount = 0;

  for (let i = 0; i < SLICE_LEN; i++) {
    const b = slice[i];
    if (b.high > hi) {
      hi = b.high;
      maxPeakIdx = i;
    }
    if (b.low < lo) {
      lo = b.low;
      minTroughIdx = i;
    }
    if (b.high > peak) peak = b.high;
    const dd = (peak - b.low) / peak;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;

    const runup = (b.high - firstOpen) / firstOpen;
    if (runup > maxRunupFromStart) maxRunupFromStart = runup;
    const drop = (firstOpen - b.low) / firstOpen;
    if (drop > maxDropFromStart) maxDropFromStart = drop;

    if (i > 0) {
      pathLength += Math.abs(b.close - slice[i - 1].close) / slice[i - 1].close;
      const gap = Math.abs(b.open - slice[i - 1].close) / slice[i - 1].close;
      if (gap >= 0.025) gapCount += 1;
    }
    const range = b.high - b.low;
    const body = Math.abs(b.close - b.open);
    if (range > 0 && (range - body) / range > 0.55) {
      bigShadowCount += 1;
    }
  }

  const amplitudePct = (hi - lo) / lo;

  // Check rebound from deepest point & pullback from highest point
  let maxReboundAfterTrough = 0;
  for (let i = minTroughIdx + 1; i < SLICE_LEN; i++) {
    const reb = (slice[i].high - lo) / lo;
    if (reb > maxReboundAfterTrough) maxReboundAfterTrough = reb;
  }
  let maxDropAfterPeak = 0;
  for (let i = maxPeakIdx + 1; i < SLICE_LEN; i++) {
    const dr = (hi - slice[i].low) / hi;
    if (dr > maxDropAfterPeak) maxDropAfterPeak = dr;
  }

  // Check largest bounce during a bear trend (bull traps!)
  let bearTrapBounce = 0;
  let runningLow = firstOpen;
  for (let i = 0; i < SLICE_LEN; i++) {
    if (slice[i].low < runningLow) runningLow = slice[i].low;
    const bounce = (slice[i].high - runningLow) / runningLow;
    if (bounce > bearTrapBounce) bearTrapBounce = bounce;
  }

  // Classify regime cleanly
  let regime = null;
  let score = 0;

  // 1. Rollercoaster / Deep V
  const isDeepV =
    minTroughIdx >= 18 &&
    minTroughIdx <= 96 &&
    maxDropFromStart >= 0.22 &&
    (lastClose - lo) / lo >= 0.28 &&
    buyHoldReturnPct >= -0.15 &&
    buyHoldReturnPct <= 0.35;
  const isRoundTrip =
    maxPeakIdx >= 18 &&
    maxPeakIdx <= 96 &&
    maxRunupFromStart >= 0.32 &&
    (hi - lastClose) / hi >= 0.25 &&
    buyHoldReturnPct >= -0.25 &&
    buyHoldReturnPct <= 0.22;

  if (isDeepV || isRoundTrip) {
    regime = 'rollercoaster';
    score =
      amplitudePct * 2 +
      (isDeepV ? (lastClose - lo) / lo : (hi - lastClose) / hi) * 1.5 +
      pathLength * 0.4 +
      gapCount * 0.1;
  } else if (buyHoldReturnPct <= -0.2 && buyHoldReturnPct >= -0.7 && bearTrapBounce >= 0.08) {
    regime = 'bear';
    // Prefer grinding bears with genuine bull traps and painful drawdowns
    score =
      Math.abs(buyHoldReturnPct) * 1.6 +
      Math.min(0.4, bearTrapBounce) * 2.4 +
      pathLength * 0.35 +
      gapCount * 0.08;
  } else if (
    buyHoldReturnPct >= 0.25 &&
    buyHoldReturnPct <= 1.5 &&
    maxDrawdownPct >= 0.09
  ) {
    regime = 'bull';
    // Prefer real bull runs that still have nasty washouts along the way
    score =
      Math.min(1.2, buyHoldReturnPct) * 1.2 +
      Math.min(0.35, maxDrawdownPct) * 3.0 +
      pathLength * 0.3 +
      gapCount * 0.08;
  } else if (
    buyHoldReturnPct >= -0.12 &&
    buyHoldReturnPct <= 0.15 &&
    amplitudePct >= 0.14 &&
    pathLength >= 1.05
  ) {
    regime = 'range';
    // Prefer choppy whipsaw monkey markets with huge path length vs tiny net change
    const chopRatio = pathLength / Math.max(0.03, Math.abs(buyHoldReturnPct) + 0.05);
    score =
      amplitudePct * 2.2 +
      Math.min(35, chopRatio) * 0.08 +
      (bigShadowCount / SLICE_LEN) * 1.5 +
      gapCount * 0.08;
  }

  if (!regime) return null;

  return {
    startIdx,
    startDate: slice[0].date,
    endDate: slice[SLICE_LEN - 1].date,
    regime,
    regimeVariant: isDeepV ? 'deep_v' : isRoundTrip ? 'round_trip' : regime,
    buyHoldReturnPct,
    maxDrawdownPct,
    amplitudePct,
    pathLength,
    gapCount,
    score,
    pre,
    slice,
  };
}

function normalizeAndPack(meta, win) {
  const firstOpen = win.slice[0].open;
  const allVols = [...win.pre, ...win.slice]
    .map((b) => b.volume)
    .filter((v) => v > 0)
    .sort((a, b) => a - b);
  const p95Vol = allVols.length > 0 ? allVols[Math.floor(allVols.length * 0.95)] : 1;
  const volScale = p95Vol > 0 ? p95Vol : 1;

  const packBar = (b) => {
    const o = round4(b.open / firstOpen);
    const c = round4(b.close / firstOpen);
    const h = Math.max(o, c, round4(b.high / firstOpen));
    const l = Math.min(o, c, round4(b.low / firstOpen));
    const v = round4(Math.max(0.05, Math.min(1, b.volume / volScale)));
    return [o, h, l, c, v];
  };

  const pre = win.pre.map(packBar);
  const bars = win.slice.map(packBar);
  // Guarantee first bar open is exact 1
  bars[0][0] = 1;
  bars[0][1] = Math.max(bars[0][1], bars[0][0], bars[0][3]);
  bars[0][2] = Math.min(bars[0][2], bars[0][0], bars[0][3]);

  // Strict assertion pass
  if (bars.length !== SLICE_LEN) throw new Error(`Expected ${SLICE_LEN} bars`);
  if (pre.length !== PRE_LEN) throw new Error(`Expected ${PRE_LEN} pre bars`);
  for (const arr of [pre, bars]) {
    for (const [o, h, l, c, v] of arr) {
      if (
        !Number.isFinite(o) ||
        !Number.isFinite(h) ||
        !Number.isFinite(l) ||
        !Number.isFinite(c) ||
        !Number.isFinite(v) ||
        o <= 0 ||
        h <= 0 ||
        l <= 0 ||
        c <= 0 ||
        v <= 0
      ) {
        throw new Error(`Invalid bar value in ${meta.symbol} ${win.startDate}`);
      }
      if (h < Math.max(o, c) || l > Math.min(o, c)) {
        throw new Error(`OHLC invariant violated in ${meta.symbol} ${win.startDate}`);
      }
    }
  }

  // Exact buyHoldReturnPct computed from normalized bars (matches gameplay 100%)
  const exactBuyHold = round4Pct((bars[SLICE_LEN - 1][3] - bars[0][0]) / bars[0][0]);

  const slugSym = meta.symbol.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const id = `real-${slugSym}-${win.startDate.slice(0, 7)}`;

  const regimeLabelMap = {
    range: '真实震荡猴市',
    bear: '真实阴跌熊市',
    bull: '真实主升浪',
    rollercoaster: win.regimeVariant === 'deep_v' ? '真实深V反转' : '真实过山车',
  };

  return {
    id,
    symbol: meta.symbol,
    name: meta.name,
    market: meta.market,
    startDate: win.startDate,
    endDate: win.endDate,
    regime: win.regime,
    regimeLabel: regimeLabelMap[win.regime],
    buyHoldReturnPct: exactBuyHold,
    maxDrawdownPct: round4Pct(win.maxDrawdownPct),
    amplitudePct: round4Pct(win.amplitudePct),
    pre,
    bars,
  };
}

async function main() {
  console.log(`Fetching real daily OHLCV for ${UNIVERSE.length} symbols...`);
  const candidatesByRegime = {
    range: [],
    bear: [],
    bull: [],
    rollercoaster: [],
  };

  let fetchedSymbols = 0;
  for (const item of UNIVERSE) {
    try {
      const rawBars =
        item.source === 'eastmoney'
          ? await fetchEastmoneyDaily(item.secid)
          : await fetchBinanceDaily(item.binanceSym);
      fetchedSymbols += 1;
      console.log(
        `  ✓ ${item.symbol.padEnd(10)} (${item.name}) -> ${rawBars.length} bars [${rawBars[0]?.date}..${rawBars[rawBars.length - 1]?.date}]`,
      );

      // Scan with stride 30 days to collect diverse candidate windows
      for (let idx = PRE_LEN; idx + SLICE_LEN <= rawBars.length; idx += 30) {
        const win = analyzeWindow(rawBars, idx);
        if (win) {
          candidatesByRegime[win.regime].push({ meta: item, win });
        }
      }
    } catch (err) {
      console.warn(`  ✗ ${item.symbol} failed: ${err.message}`);
    }
  }

  console.log(`\nFetched ${fetchedSymbols}/${UNIVERSE.length} symbols.`);
  console.log(
    `Candidate pools: range=${candidatesByRegime.range.length}, bear=${candidatesByRegime.bear.length}, bull=${candidatesByRegime.bull.length}, rollercoaster=${candidatesByRegime.rollercoaster.length}`,
  );

  // Target quotas: 42 total -> 15 range (35.7%), 13 bear (31.0%), 8 bull (19.0%), 6 rollercoaster (14.3%)
  const QUOTAS = {
    rollercoaster: 6,
    bull: 8,
    bear: 13,
    range: 15,
  };

  // Market soft caps to keep great diversity across A股 / 美股 / 指数 / 加密
  const MARKET_CAPS = {
    A股: 14,
    美股: 16,
    指数: 6,
    加密: 6,
  };

  const selected = [];
  const usedSymbolCount = new Map();
  const usedSymbolRanges = new Map(); // symbol -> Array<[startIdx, endIdx]>
  const usedMarketCount = { A股: 0, 美股: 0, 指数: 0, 加密: 0 };

  function overlaps(symbol, startIdx) {
    const ranges = usedSymbolRanges.get(symbol) ?? [];
    const endIdx = startIdx + SLICE_LEN;
    for (const [s, e] of ranges) {
      if (startIdx < e + 40 && endIdx + 40 > s) return true;
    }
    return false;
  }

  function pickForRegime(regime, quota) {
    const pool = [...candidatesByRegime[regime]].sort((a, b) => b.win.score - a.win.score);
    let picked = 0;

    // Pass 1: max 1 per symbol, respect market caps, prefer deep_v + round_trip mix for rollercoaster
    // Pass 2: allow up to 2 per symbol (non-overlapping), respect market caps
    // Pass 3: relax market caps slightly if still short
    for (const pass of [1, 2, 3]) {
      const maxPerSym = pass === 1 ? 1 : pass === 2 ? 2 : 3;
      for (const cand of pool) {
        if (picked >= quota) break;
        const sym = cand.meta.symbol;
        const mkt = cand.meta.market;
        const symCnt = usedSymbolCount.get(sym) ?? 0;
        if (symCnt >= maxPerSym) continue;
        if (pass < 3 && usedMarketCount[mkt] >= MARKET_CAPS[mkt]) continue;
        if (overlaps(sym, cand.win.startIdx)) continue;

        // For rollercoaster, ensure at least 3 deep_v and 2 round_trip
        if (regime === 'rollercoaster' && pass === 1) {
          const curDeepV = selected.filter(
            (s) => s.regime === 'rollercoaster' && s._variant === 'deep_v',
          ).length;
          const curRound = selected.filter(
            (s) => s.regime === 'rollercoaster' && s._variant === 'round_trip',
          ).length;
          if (cand.win.regimeVariant === 'deep_v' && curDeepV >= 3 && curRound < 3) continue;
          if (cand.win.regimeVariant === 'round_trip' && curRound >= 3 && curDeepV < 3) continue;
        }

        const packed = normalizeAndPack(cand.meta, cand.win);
        packed._variant = cand.win.regimeVariant;
        selected.push(packed);
        usedSymbolCount.set(sym, symCnt + 1);
        const ranges = usedSymbolRanges.get(sym) ?? [];
        ranges.push([cand.win.startIdx, cand.win.startIdx + SLICE_LEN]);
        usedSymbolRanges.set(sym, ranges);
        usedMarketCount[mkt] += 1;
        picked += 1;
      }
    }
    if (picked < quota) {
      throw new Error(`Could only select ${picked}/${quota} slices for regime ${regime}`);
    }
  }

  pickForRegime('rollercoaster', QUOTAS.rollercoaster);
  pickForRegime('bull', QUOTAS.bull);
  pickForRegime('bear', QUOTAS.bear);
  pickForRegime('range', QUOTAS.range);

  // Strip helper _variant and interleave deterministically by symbol+startDate so IDs are stable & mixed
  const cleanSlices = selected
    .map(({ _variant, ...rest }) => rest)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.symbol.localeCompare(b.symbol));

  // Verify unique IDs
  const idSet = new Set();
  for (const s of cleanSlices) {
    if (idSet.has(s.id)) {
      s.id = `${s.id}-${s.endDate.slice(5, 7)}`;
    }
    idSet.add(s.id);
  }

  // Summary stats
  const byRegime = { range: 0, bear: 0, bull: 0, rollercoaster: 0 };
  const byMarket = { A股: 0, 美股: 0, 指数: 0, 加密: 0 };
  for (const s of cleanSlices) {
    byRegime[s.regime] += 1;
    byMarket[s.market] += 1;
  }

  console.log(`\n=== Curated ${cleanSlices.length} Real Historical 120-Day Slices ===`);
  console.log('Regime breakdown:', byRegime);
  console.log('Market breakdown:', byMarket);
  console.log('');
  for (const s of cleanSlices) {
    const bh = `${s.buyHoldReturnPct >= 0 ? '+' : ''}${(s.buyHoldReturnPct * 100).toFixed(1)}%`;
    const dd = `-${(s.maxDrawdownPct * 100).toFixed(1)}%`;
    const amp = `${(s.amplitudePct * 100).toFixed(1)}%`;
    console.log(
      `  ${s.id.padEnd(28)} | ${s.market} | ${s.name.padEnd(6)} (${s.symbol.padEnd(9)}) | ${s.startDate}~${s.endDate} | ${s.regimeLabel.padEnd(7)} | B&H ${bh.padStart(7)} | MaxDD ${dd.padStart(6)} | Amp ${amp.padStart(6)}`,
    );
  }

  const tsContent = `/* eslint-disable */
// AUTO-GENERATED by scripts/fetch-real-kline.mjs — DO NOT HAND-EDIT
// Data sources: Eastmoney Public Historical Daily K-Line API (A-shares / US Stocks / Indices / Gold ETF)
//               & Binance Public Market Data API (BTC / ETH / DOGE)
// Every slice contains 20 genuine prior trading days (pre) + 120 genuine trading days (bars),
// normalized by Day 1 open = 1.0000 as [open, high, low, close, volumeNorm].

export type RealMarketCategory = 'A股' | '美股' | '加密' | '指数';
export type RealMarketRegime = 'range' | 'bear' | 'bull' | 'rollercoaster';
export type CompactOhlcv = readonly [number, number, number, number, number];

export interface RealMarketSlice {
  id: string;
  symbol: string;
  name: string;
  market: RealMarketCategory;
  startDate: string;
  endDate: string;
  regime: RealMarketRegime;
  regimeLabel: string;
  /** Exact 120-day Buy & Hold return ratio from Day 1 open to Day 120 close */
  buyHoldReturnPct: number;
  /** Max peak-to-trough drawdown ratio inside the 120-day slice */
  maxDrawdownPct: number;
  /** (High - Low) / Low amplitude ratio inside the 120-day slice */
  amplitudePct: number;
  /** 20 genuine preceding trading days normalized by Day 1 open */
  pre: readonly CompactOhlcv[];
  /** 120 genuine trading days normalized by Day 1 open */
  bars: readonly CompactOhlcv[];
}

export const REAL_MARKET_SLICES: readonly RealMarketSlice[] = ${JSON.stringify(cleanSlices)};
`;

  fs.writeFileSync(OUT_FILE, tsContent, 'utf8');
  const sizeKb = (Buffer.byteLength(tsContent, 'utf8') / 1024).toFixed(1);
  console.log(`\nWrote ${OUT_FILE} (${sizeKb} KB raw).`);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
