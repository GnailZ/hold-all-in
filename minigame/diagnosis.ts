/**
 * Personal Trading Personality Diagnosis Module (个人交易性格诊断报告).
 * Persists cumulative real-K-line round & trade behavior in WeChat storage,
 * computes 5-dimension trader attributes, real Disposition Effect (处置效应) anatomy,
 * tailored trading advice, and renders a 9:16 (1080x1920) shareable Diagnosis Poster PNG.
 */

import { platform, type Canvas2DLike } from '../src/platform';
import type { CompletedTrade, RoundSummary } from '../src/types';

const DIAGNOSIS_STORAGE_KEY = 'hold_all_in_diagnosis_v1';
const FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", "Hiragino Sans GB", sans-serif';

export interface DiagnosisStoreData {
  realRounds: number;
  totalTrades: number;
  winTrades: number;
  lossTrades: number;
  sumWinReturnPct: number;
  sumLossReturnPct: number; // stored as positive magnitude sum
  totalHoldCandles: number;
  chaseHighBuys: number;
  highLevTrades: number;
  liquidationCount: number;
  totalFrictionYuan: number;
  totalSlippageYuan: number;
  totalInitialEquitySum: number;
  beatBuyHoldCount: number;
  sumTotalReturnPct: number;
  deepUnlockedByAd: boolean;
}

export interface DiagnosisDimension {
  key: 'discipline' | 'greed' | 'itchy' | 'alpha' | 'composure';
  label: string;
  score: number; // 0..100
  color: string;
  note: string;
}

export interface DiagnosisReport {
  realRounds: number;
  totalTrades: number;
  coreUnlocked: boolean; // >= 3 real rounds
  deepUnlocked: boolean; // >= 5 real rounds OR unlocked by ad
  canAdUnlockDeep: boolean; // 1..4 real rounds && not yet unlocked
  archetypeTitle: string;
  archetypeTagline: string;
  dimensions: DiagnosisDimension[];
  avgWinPct: number;
  avgLossPct: number; // positive magnitude, e.g. 0.138 for -13.8%
  avgHoldDays: number;
  chaseHighRate: number;
  highLevRate: number;
  liquidationCount: number;
  dragRatioPct: number;
  beatBuyHoldRate: number;
  dispositionSummary: string;
  adviceBullets: string[];
}

function emptyStore(): DiagnosisStoreData {
  return {
    realRounds: 0,
    totalTrades: 0,
    winTrades: 0,
    lossTrades: 0,
    sumWinReturnPct: 0,
    sumLossReturnPct: 0,
    totalHoldCandles: 0,
    chaseHighBuys: 0,
    highLevTrades: 0,
    liquidationCount: 0,
    totalFrictionYuan: 0,
    totalSlippageYuan: 0,
    totalInitialEquitySum: 0,
    beatBuyHoldCount: 0,
    sumTotalReturnPct: 0,
    deepUnlockedByAd: false,
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 3,
): string[] {
  const chars = Array.from(text);
  const lines: string[] = [];
  let cur = '';
  for (const ch of chars) {
    const test = cur + ch;
    if (ctx.measureText(test).width > maxWidth && cur.length > 0) {
      lines.push(cur);
      cur = ch;
      if (lines.length >= maxLines) break;
    } else {
      cur = test;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines;
}

export class DiagnosisManager {
  public static load(): DiagnosisStoreData {
    try {
      const raw = platform.storage.getItem(DIAGNOSIS_STORAGE_KEY);
      if (!raw) return emptyStore();
      const parsed = JSON.parse(raw) as Partial<DiagnosisStoreData>;
      return { ...emptyStore(), ...parsed };
    } catch {
      return emptyStore();
    }
  }

  public static save(data: DiagnosisStoreData): void {
    platform.storage.setItem(DIAGNOSIS_STORAGE_KEY, JSON.stringify(data));
  }

  public static clear(): void {
    platform.storage.removeItem(DIAGNOSIS_STORAGE_KEY);
  }

  public static unlockDeepByAd(): void {
    const data = DiagnosisManager.load();
    data.deepUnlockedByAd = true;
    DiagnosisManager.save(data);
  }

  /** Record a completed round & its individual trades (tracks real-K-line behavior primarily, also counts any round if realRounds==0? Strictly tracks real/daily-real rounds per spec, while also recording trades cleanly). */
  public static recordRound(summary: RoundSummary, trades: CompletedTrade[]): void {
    // Only count real native K-line modes ('real' and 'daily-real') toward real-tape personality diagnosis
    if (summary.playMode !== 'real' && summary.playMode !== 'daily-real') {
      return;
    }
    const data = DiagnosisManager.load();
    data.realRounds += 1;
    data.totalInitialEquitySum += summary.initialEquity || 100_000;
    data.totalFrictionYuan += summary.totalFrictionCost || 0;
    data.totalSlippageYuan += summary.totalSlippageCost || 0;
    data.sumTotalReturnPct += summary.totalReturnPct || 0;
    if (summary.beatBuyHold) data.beatBuyHoldCount += 1;
    if (summary.liquidated) data.liquidationCount += 1;

    for (const t of trades) {
      data.totalTrades += 1;
      const hold = t.holdCandles ?? Math.max(1, t.sellIndex - t.buyIndex);
      data.totalHoldCandles += hold;
      if (t.returnPct > 0) {
        data.winTrades += 1;
        data.sumWinReturnPct += t.returnPct;
      } else {
        data.lossTrades += 1;
        data.sumLossReturnPct += Math.abs(t.returnPct);
      }
      if ((t.entryTrendPct ?? 0) >= 0.04) {
        data.chaseHighBuys += 1;
      }
      if (t.maxLeverage >= 3) {
        data.highLevTrades += 1;
      }
    }

    DiagnosisManager.save(data);
  }

  public static buildReport(): DiagnosisReport {
    const d = DiagnosisManager.load();
    const rounds = d.realRounds;
    const trades = d.totalTrades;

    const avgWinPct = d.winTrades > 0 ? d.sumWinReturnPct / d.winTrades : 0;
    const avgLossPct = d.lossTrades > 0 ? d.sumLossReturnPct / d.lossTrades : 0;
    const avgHoldDays = trades > 0 ? d.totalHoldCandles / trades : 0;
    const chaseHighRate = trades > 0 ? d.chaseHighBuys / trades : 0;
    const highLevRate = trades > 0 ? d.highLevTrades / trades : 0;
    const beatBuyHoldRate = rounds > 0 ? d.beatBuyHoldCount / rounds : 0;
    const dragRatioPct =
      d.totalInitialEquitySum > 0
        ? (d.totalFrictionYuan + d.totalSlippageYuan) / d.totalInitialEquitySum
        : 0;
    const avgTradesPerRound = rounds > 0 ? trades / rounds : 0;
    const avgRoundRet = rounds > 0 ? d.sumTotalReturnPct / rounds : 0;

    // 5 Dimensions (0..100)
    // 1. 纪律性: high when avgLoss is tight, low liquidations, win/loss ratio >= 1
    const lossPenalty = avgLossPct * 220;
    const liqPenalty = rounds > 0 ? (d.liquidationCount / rounds) * 45 : 0;
    const discipline = Math.round(
      clamp(82 - lossPenalty - liqPenalty + (avgWinPct > avgLossPct ? 10 : -8), 12, 98),
    );

    // 2. 贪婪度: driven by leverage usage + holding big swings + chasing highs
    const greed = Math.round(
      clamp(26 + highLevRate * 55 + chaseHighRate * 25 + Math.min(20, avgWinPct * 70), 15, 99),
    );

    // 3. 手痒指数: driven by trades per round + friction drag
    const itchy = Math.round(
      clamp(14 + avgTradesPerRound * 10.5 + dragRatioPct * 420, 8, 99),
    );

    // 4. 择时 Alpha: Buy & Hold beat rate + average round return
    const alpha = Math.round(
      clamp(22 + beatBuyHoldRate * 58 + clamp(avgRoundRet * 65, -22, 24), 10, 99),
    );

    // 5. 抗压心率: holding duration stability + survival rate without liquidation
    const survival = rounds > 0 ? 1 - d.liquidationCount / rounds : 1;
    const composure = Math.round(
      clamp(28 + Math.min(40, avgHoldDays * 2.1) + survival * 28 - highLevRate * 16, 12, 98),
    );

    const dimensions: DiagnosisDimension[] = [
      {
        key: 'discipline',
        label: '纪律性',
        score: discipline,
        color: '#ECEFF2',
        note: discipline >= 70 ? '止损果断' : discipline >= 45 ? '偶有扛单' : '亏了就装死',
      },
      {
        key: 'greed',
        label: '贪婪度',
        score: greed,
        color: '#E05A5A',
        note: greed >= 72 ? '杠杆拉满' : greed >= 45 ? '适度激进' : '极度克制',
      },
      {
        key: 'itchy',
        label: '手痒指数',
        score: itchy,
        color: '#ECEFF2',
        note: itchy >= 70 ? '券商最爱' : itchy >= 42 ? '短线高频' : '耐心狙击',
      },
      {
        key: 'alpha',
        label: '择时 Alpha',
        score: alpha,
        color: '#D8B86A',
        note: alpha >= 70 ? '真·择时大师' : alpha >= 45 ? '小胜大盘' : '不如躺平',
      },
      {
        key: 'composure',
        label: '抗压心率',
        score: composure,
        color: '#ECEFF2',
        note: composure >= 70 ? '泰山崩不变色' : composure >= 45 ? '波动微慌' : '见绿就抖',
      },
    ];

    // Archetype diagnosis
    let archetypeTitle = '待测新晋交易员';
    let archetypeTagline = '完成 3 局真实 K 线盲测即可解锁你的完整交易性格标签。';
    if (rounds >= 1) {
      if (d.liquidationCount >= Math.max(2, Math.ceil(rounds * 0.4)) || highLevRate >= 0.45) {
        archetypeTitle = '多巴胺杠杆狂徒';
        archetypeTagline = '1x 现货提不起兴趣，非要在 3x/5x 强平线边缘找心跳。';
      } else if (avgLossPct > avgWinPct * 1.45 && d.lossTrades > 0) {
        archetypeTitle = '典型处置效应患者';
        archetypeTagline = '赚一点就怕回撤秒跑，亏大了反而开启长期价值投资。';
      } else if (itchy >= 72) {
        archetypeTitle = '高频送佣闪电侠';
        archetypeTagline = '行情还没走出方向，你已经帮券商完成了本月 KPI。';
      } else if (chaseHighRate >= 0.45) {
        archetypeTitle = '追涨接盘冲锋队';
        archetypeTagline = '看见大阳线就忍不住按住满仓，专接主力派发最后一棒。';
      } else if (alpha >= 72 && discipline >= 65) {
        archetypeTitle = '冷血择时狙击手';
        archetypeTagline = '在真实噪音里只吃确定性主升浪，跑赢躺平死拿的稀缺物种。';
      } else if (composure >= 72 && avgTradesPerRound <= 3) {
        archetypeTitle = '铁血波段猎手';
        archetypeTagline = '不轻易出手，出手就能扛住洗盘吃满整段趋势。';
      } else {
        archetypeTitle = '实战磨炼交易员';
        archetypeTagline = '在真实盘口摩擦与震荡中稳步进化，离稳定超额只差一步纪律。';
      }
    }

    // Disposition effect exact copy
    let dispositionSummary: string;
    if (d.winTrades > 0 && d.lossTrades > 0) {
      const winStr = `+${(avgWinPct * 100).toFixed(1)}%`;
      const lossStr = `-${(avgLossPct * 100).toFixed(1)}%`;
      if (avgLossPct > avgWinPct * 1.25) {
        dispositionSummary = `明显处置效应：平均浮盈 ${winStr} 就跑，平均浮亏 ${lossStr} 才割`;
      } else if (avgWinPct >= avgLossPct * 1.2) {
        dispositionSummary = `优秀截断亏损让利润奔跑：平均止盈 ${winStr}，平均止损 ${lossStr}`;
      } else {
        dispositionSummary = `盈亏对称拉锯：平均止盈 ${winStr} vs 平均止损 ${lossStr}`;
      }
    } else if (d.winTrades > 0) {
      dispositionSummary = `目前全是盈利单：平均止盈 +${(avgWinPct * 100).toFixed(1)}%，继续保持风控`;
    } else if (d.lossTrades > 0) {
      dispositionSummary = `止损偏迟：平均单笔亏损 -${(avgLossPct * 100).toFixed(1)}%，尚无盈利落袋`;
    } else {
      dispositionSummary = '暂无足够成交记录，先在真实 K 线里打几笔交易看看盘感！';
    }

    // Tailored short-board advice
    const adviceBullets: string[] = [];
    if (avgLossPct > avgWinPct * 1.25 && d.lossTrades > 0) {
      adviceBullets.push(
        `• 破除「赚小钱亏大钱」：把单笔止损收紧到 -${Math.max(4, Math.round(avgWinPct * 80))}% 以内，盈利单多拿 3~5 根日K。`,
      );
    }
    if (chaseHighRate >= 0.35) {
      adviceBullets.push(
        `• 追高比例偏高（${Math.round(chaseHighRate * 100)}%）：连涨后宁可踏空，等回踩放量再按住进场。`,
      );
    }
    if (highLevRate >= 0.3 || d.liquidationCount > 0) {
      adviceBullets.push(
        `• 杠杆风控告警（高杠杆占比 ${Math.round(highLevRate * 100)}%，爆仓 ${d.liquidationCount} 次）：真实日K跳空凶险，仅在突破确认时短用 3x。`,
      );
    }
    if (dragRatioPct >= 0.02 || avgTradesPerRound >= 5.5) {
      adviceBullets.push(
        `• 减少无效手痒：平均每局 ${avgTradesPerRound.toFixed(1)} 笔、摩擦吞噬 ${(dragRatioPct * 100).toFixed(1)}% 本金，少做震荡区假突破。`,
      );
    }
    if (adviceBullets.length < 2) {
      adviceBullets.push(
        `• 跑赢躺平胜率 ${Math.round(beatBuyHoldRate * 100)}%，平均持仓 ${avgHoldDays.toFixed(1)} 天：保持顺势拿单与熊市空仓纪律。`,
      );
    }
    if (adviceBullets.length < 2) {
      adviceBullets.push(
        '• 每日挑战同盘真K，对比 Buy & Hold 检验择时是否真的创造正 Alpha。',
      );
    }

    const coreUnlocked = rounds >= 3;
    const deepUnlocked = rounds >= 5 || d.deepUnlockedByAd;
    const canAdUnlockDeep = rounds >= 1 && rounds < 5 && !d.deepUnlockedByAd;

    return {
      realRounds: rounds,
      totalTrades: trades,
      coreUnlocked,
      deepUnlocked,
      canAdUnlockDeep,
      archetypeTitle,
      archetypeTagline,
      dimensions,
      avgWinPct,
      avgLossPct,
      avgHoldDays,
      chaseHighRate,
      highLevRate,
      liquidationCount: d.liquidationCount,
      dragRatioPct,
      beatBuyHoldRate,
      dispositionSummary,
      adviceBullets: adviceBullets.slice(0, 3),
    };
  }
}

/**
 * Renders a 9:16 (1080x1920) minimalist matte financial report style Trading Personality Poster.
 * Zero emojis, zero glowing blobs, zero nested rounded cards.
 */
export function renderDiagnosisPosterCanvas(report: DiagnosisReport): Canvas2DLike {
  const W = 1080;
  const H = 1920;
  const canvas = platform.createOffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not acquire 2D context for diagnosis poster');

  const MONO = 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace';
  const C = {
    bg: '#080A0C',
    rule: 'rgba(255, 255, 255, 0.08)',
    ruleSoft: 'rgba(255, 255, 255, 0.05)',
    track: 'rgba(255, 255, 255, 0.08)',
    white: '#ECEFF2',
    muted: '#7E8690',
    weak: '#4B525B',
    red: '#EE6B6B',
    green: '#60CFA4',
    gold: '#D8B86A',
  };

  const rule = (x: number, yPos: number, w: number, color = C.rule) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, yPos);
    ctx.lineTo(x + w, yPos);
    ctx.stroke();
    ctx.restore();
  };

  // Pure matte charcoal background + editorial frame
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = C.rule;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(48, 48, W - 96, H - 96);

  const padX = 96;
  const contentW = W - padX * 2;
  let y = 118;

  // Header
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = C.white;
  ctx.font = `700 32px ${FONT_STACK}`;
  ctx.fillText('满仓拿住', padX, y);

  ctx.textAlign = 'right';
  ctx.fillStyle = C.muted;
  ctx.font = `500 22px ${FONT_STACK}`;
  ctx.fillText('个人交易性格诊断报告', W - padX, y);

  y += 42;
  rule(padX, y, contentW);
  y += 54;

  // Archetype Hero (borderless)
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = C.gold;
  ctx.font = `500 22px ${FONT_STACK}`;
  ctx.fillText(
    `基于 ${report.realRounds} 局真实日 K · ${report.totalTrades} 笔实盘成交`,
    padX,
    y,
  );
  y += 42;

  ctx.fillStyle = C.white;
  ctx.font = `700 72px ${FONT_STACK}`;
  ctx.fillText(report.archetypeTitle, padX, y, contentW);
  y += 96;

  ctx.fillStyle = C.muted;
  ctx.font = `400 26px ${FONT_STACK}`;
  const tagLines = wrapText(ctx, report.archetypeTagline, contentW, 2);
  tagLines.forEach((line, i) => {
    ctx.fillText(line, padX, y + i * 38);
  });
  y += tagLines.length * 38 + 44;

  rule(padX, y, contentW);
  y += 46;

  // 5-Dimension Minimalist Thin Bars (6px high on 1080w)
  ctx.fillStyle = C.weak;
  ctx.font = `500 21px ${FONT_STACK}`;
  ctx.fillText('五维实盘指标', padX, y);
  y += 48;

  for (const dim of report.dimensions) {
    ctx.textAlign = 'left';
    ctx.fillStyle = C.white;
    ctx.font = `600 26px ${FONT_STACK}`;
    ctx.fillText(dim.label, padX, y);

    ctx.fillStyle = C.muted;
    ctx.font = `400 22px ${FONT_STACK}`;
    ctx.fillText(dim.note, padX + 168, y + 3);

    ctx.textAlign = 'right';
    ctx.fillStyle = dim.color;
    ctx.font = `700 28px ${MONO}`;
    ctx.fillText(`${dim.score}`, padX + contentW, y - 1);

    const trackY = y + 42;
    ctx.fillStyle = C.track;
    ctx.fillRect(padX, trackY, contentW, 6);

    const fillW = Math.max(8, (contentW * dim.score) / 100);
    ctx.fillStyle = dim.color;
    ctx.fillRect(padX, trackY, fillW, 6);

    y += 90;
  }

  y += 14;
  rule(padX, y, contentW);
  y += 46;

  // Disposition Effect Anatomy (left 3px champagne gold accent bar, no box)
  ctx.textAlign = 'left';
  ctx.fillStyle = C.weak;
  ctx.font = `500 21px ${FONT_STACK}`;
  ctx.fillText('处置效应实测', padX, y);
  y += 40;

  ctx.fillStyle = C.white;
  ctx.font = `600 28px ${FONT_STACK}`;
  const dispLines = wrapText(ctx, report.dispositionSummary, contentW - 28, 2);
  const barH = Math.max(38, dispLines.length * 40 - 6);
  ctx.fillStyle = C.gold;
  ctx.fillRect(padX, y + 2, 4, barH);
  ctx.fillStyle = C.white;
  dispLines.forEach((line, i) => {
    ctx.fillText(line, padX + 24, y + i * 40);
  });
  y += dispLines.length * 40 + 40;

  // 2x2 Borderless Key Metrics
  const cellW = contentW * 0.5;
  const metrics = [
    {
      label: '跑赢躺平胜率',
      value: `${Math.round(report.beatBuyHoldRate * 100)}%`,
      color: report.beatBuyHoldRate >= 0.5 ? C.red : C.green,
    },
    {
      label: '追高买入比例',
      value: `${Math.round(report.chaseHighRate * 100)}%`,
      color: report.chaseHighRate >= 0.4 ? C.gold : C.white,
    },
    {
      label: '高杠杆 / 爆仓',
      value: `${Math.round(report.highLevRate * 100)}% · ${report.liquidationCount} 次`,
      color: report.liquidationCount > 0 ? C.red : C.white,
    },
    {
      label: '平均持仓 / 摩擦损耗',
      value: `${report.avgHoldDays.toFixed(1)} 天 · ${(report.dragRatioPct * 100).toFixed(1)}%`,
      color: C.white,
    },
  ];
  metrics.forEach((m, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const mx = padX + col * cellW + (col === 1 ? 40 : 0);
    const my = y + row * 104;
    ctx.fillStyle = C.weak;
    ctx.font = `500 20px ${FONT_STACK}`;
    ctx.fillText(m.label, mx, my);
    ctx.fillStyle = m.color;
    ctx.font = `700 32px ${FONT_STACK}`;
    ctx.fillText(m.value, mx, my + 30);
  });
  y += 224;

  rule(padX, y, contentW, C.ruleSoft);
  y += 32;

  // Tailored Advice
  ctx.fillStyle = C.weak;
  ctx.font = `500 20px ${FONT_STACK}`;
  ctx.fillText('盘感复盘建议', padX, y);
  y += 36;
  ctx.fillStyle = C.muted;
  ctx.font = `400 22px ${FONT_STACK}`;
  for (const bullet of report.adviceBullets.slice(0, 2)) {
    const clean = bullet.replace(/^•\s*/, '');
    const lines = wrapText(ctx, `—  ${clean}`, contentW, 2);
    for (const l of lines) {
      ctx.fillText(l, padX, y);
      y += 34;
    }
    y += 10;
  }

  // Editorial Footer
  const footerY = H - 144;
  rule(padX, footerY - 26, contentW);
  ctx.textAlign = 'left';
  ctx.fillStyle = C.muted;
  ctx.font = `400 21px ${FONT_STACK}`;
  ctx.fillText('真实历史原生日 K 盲测 · 42 段历史行情', padX, footerY);
  ctx.fillStyle = C.gold;
  ctx.font = `500 23px ${MONO}`;
  ctx.fillText('gnailz.github.io/hold-all-in', padX, footerY + 36);

  return canvas;
}
