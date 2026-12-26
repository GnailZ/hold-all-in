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

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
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
        color: '#50c896',
        note: discipline >= 70 ? '止损果断' : discipline >= 45 ? '偶有扛单' : '亏了就装死',
      },
      {
        key: 'greed',
        label: '贪婪度',
        score: greed,
        color: '#ff645c',
        note: greed >= 72 ? '杠杆拉满' : greed >= 45 ? '适度激进' : '极度克制',
      },
      {
        key: 'itchy',
        label: '手痒指数',
        score: itchy,
        color: '#f5a623',
        note: itchy >= 70 ? '券商最爱' : itchy >= 42 ? '短线高频' : '耐心狙击',
      },
      {
        key: 'alpha',
        label: '择时 Alpha',
        score: alpha,
        color: '#f2c94c',
        note: alpha >= 70 ? '真·择时大师' : alpha >= 45 ? '小胜大盘' : '不如躺平',
      },
      {
        key: 'composure',
        label: '抗压心率',
        score: composure,
        color: '#7aa7ff',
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
 * Renders a 9:16 (1080x1920) dark-terminal Personal Trading Personality Diagnosis Poster.
 */
export function renderDiagnosisPosterCanvas(report: DiagnosisReport): Canvas2DLike {
  const W = 1080;
  const H = 1920;
  const canvas = platform.createOffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not acquire 2D context for diagnosis poster');

  // Background
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#070a0f');
  bg.addColorStop(0.5, '#0a0e16');
  bg.addColorStop(1, '#05070a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glow1 = ctx.createRadialGradient(W * 0.5, 320, 40, W * 0.5, 320, 560);
  glow1.addColorStop(0, 'rgba(242, 201, 76, 0.2)');
  glow1.addColorStop(1, 'rgba(7, 9, 11, 0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, W, 960);

  const glow2 = ctx.createRadialGradient(W * 0.85, 1300, 30, W * 0.85, 1300, 480);
  glow2.addColorStop(0, 'rgba(239, 86, 86, 0.14)');
  glow2.addColorStop(1, 'rgba(7, 9, 11, 0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 800, W, 1120);

  // Outer terminal border
  roundRectPath(ctx, 36, 36, W - 72, H - 72, 36);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.lineWidth = 2;
  ctx.stroke();

  const padX = 76;
  let y = 106;

  // Header
  ctx.fillStyle = '#eef2f6';
  ctx.font = `800 42px ${FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('《满仓拿住！》', padX, y);

  const badge = '个人交易性格诊断';
  ctx.font = `700 24px ${FONT_STACK}`;
  const bw = ctx.measureText(badge).width + 44;
  roundRectPath(ctx, W - padX - bw, y - 24, bw, 48, 24);
  ctx.fillStyle = 'rgba(242, 201, 76, 0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(242, 201, 76, 0.42)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.fillStyle = '#f5d266';
  ctx.textAlign = 'center';
  ctx.fillText(badge, W - padX - bw / 2, y + 1);

  y += 84;

  // Archetype Hero Card
  const heroH = 264;
  roundRectPath(ctx, padX, y, W - padX * 2, heroH, 28);
  const heroGrad = ctx.createLinearGradient(padX, y, W - padX, y + heroH);
  heroGrad.addColorStop(0, 'rgba(242, 201, 76, 0.14)');
  heroGrad.addColorStop(1, 'rgba(239, 86, 86, 0.08)');
  ctx.fillStyle = heroGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(242, 201, 76, 0.38)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#f2c94c';
  ctx.font = `700 24px ${FONT_STACK}`;
  ctx.fillText(
    `基于 ${report.realRounds} 局真实日 K · ${report.totalTrades} 笔实盘成交诊断`,
    W / 2,
    y + 28,
  );

  ctx.fillStyle = '#ffffff';
  ctx.font = `900 66px ${FONT_STACK}`;
  ctx.fillText(report.archetypeTitle, W / 2, y + 78, W - padX * 2 - 48);

  ctx.fillStyle = '#cfd8e4';
  ctx.font = `500 26px ${FONT_STACK}`;
  const tagLines = wrapText(ctx, report.archetypeTagline, W - padX * 2 - 64, 2);
  tagLines.forEach((line, i) => {
    ctx.fillText(line, W / 2, y + 170 + i * 36);
  });

  y += heroH + 34;

  // 5-Dimension Capability Bars Card
  const dimH = 510;
  roundRectPath(ctx, padX, y, W - padX * 2, dimH, 26);
  ctx.fillStyle = 'rgba(15, 20, 28, 0.94)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#eef2f6';
  ctx.font = `800 30px ${FONT_STACK}`;
  ctx.fillText('五维交易性格雷达指标', padX + 34, y + 28);

  let rowY = y + 92;
  const barX = padX + 34;
  const barW = W - padX * 2 - 68;
  for (const dim of report.dimensions) {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#e5ebf2';
    ctx.font = `700 25px ${FONT_STACK}`;
    ctx.fillText(dim.label, barX, rowY);

    ctx.fillStyle = '#8b95a3';
    ctx.font = `600 22px ${FONT_STACK}`;
    ctx.fillText(dim.note, barX + 165, rowY + 3);

    ctx.textAlign = 'right';
    ctx.fillStyle = dim.color;
    ctx.font = `900 28px ${FONT_STACK}`;
    ctx.fillText(`${dim.score}`, barX + barW, rowY - 2);

    // Track
    const trackY = rowY + 38;
    roundRectPath(ctx, barX, trackY, barW, 18, 9);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.fill();

    // Fill
    const fillW = Math.max(18, (barW * dim.score) / 100);
    roundRectPath(ctx, barX, trackY, fillW, 18, 9);
    ctx.fillStyle = dim.color;
    ctx.fill();

    rowY += 80;
  }

  y += dimH + 30;

  // Deep Behavioral Anatomy Card
  const deepH = 590;
  roundRectPath(ctx, padX, y, W - padX * 2, deepH, 26);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.032)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#f2c94c';
  ctx.font = `800 28px ${FONT_STACK}`;
  ctx.fillText('🔬 深度行为解剖 · 处置效应实测', padX + 34, y + 28);

  // Disposition summary box
  roundRectPath(ctx, padX + 34, y + 80, W - padX * 2 - 68, 96, 18);
  ctx.fillStyle = 'rgba(239, 86, 86, 0.12)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(239, 86, 86, 0.36)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#ffd0cc';
  ctx.font = `700 25px ${FONT_STACK}`;
  const dispLines = wrapText(ctx, report.dispositionSummary, W - padX * 2 - 116, 2);
  dispLines.forEach((line, i) => {
    ctx.fillText(line, padX + 58, y + 98 + i * 34);
  });

  // 2x2 Key Metrics
  const mGridY = y + 198;
  const mGap = 18;
  const mW = (W - padX * 2 - 68 - mGap) / 2;
  const mH = 92;
  const metrics = [
    {
      label: '跑赢躺平胜率',
      value: `${Math.round(report.beatBuyHoldRate * 100)}%`,
      color: report.beatBuyHoldRate >= 0.5 ? '#ff645c' : '#50c896',
    },
    {
      label: '追高买入比例',
      value: `${Math.round(report.chaseHighRate * 100)}%`,
      color: report.chaseHighRate >= 0.4 ? '#f5a623' : '#eef2f6',
    },
    {
      label: '高杠杆使用 / 爆仓',
      value: `${Math.round(report.highLevRate * 100)}% · ${report.liquidationCount}次`,
      color: report.liquidationCount > 0 ? '#ff4d6d' : '#eef2f6',
    },
    {
      label: '平均持仓 / 摩擦损耗',
      value: `${report.avgHoldDays.toFixed(1)}天 · ${(report.dragRatioPct * 100).toFixed(1)}%`,
      color: '#f2c94c',
    },
  ];
  metrics.forEach((m, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const mx = padX + 34 + col * (mW + mGap);
    const my = mGridY + row * (mH + 14);
    roundRectPath(ctx, mx, my, mW, mH, 16);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
    ctx.fill();
    ctx.fillStyle = '#8b95a3';
    ctx.font = `600 20px ${FONT_STACK}`;
    ctx.fillText(m.label, mx + 20, my + 14);
    ctx.fillStyle = m.color;
    ctx.font = `800 28px ${FONT_STACK}`;
    ctx.fillText(m.value, mx + 20, my + 46);
  });

  // Advice bullets
  let advY = mGridY + mH * 2 + 40;
  ctx.fillStyle = '#9aa4b2';
  ctx.font = `700 22px ${FONT_STACK}`;
  ctx.fillText('定制盘感进化建议', padX + 34, advY);
  advY += 36;
  ctx.fillStyle = '#dce3ec';
  ctx.font = `500 21px ${FONT_STACK}`;
  for (const bullet of report.adviceBullets.slice(0, 2)) {
    const lines = wrapText(ctx, bullet, W - padX * 2 - 68, 2);
    for (const l of lines) {
      ctx.fillText(l, padX + 34, advY);
      advY += 30;
    }
    advY += 6;
  }

  // Footer
  const footerY = H - 122;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, footerY - 22);
  ctx.lineTo(W - padX, footerY - 22);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#8b95a3';
  ctx.font = `500 23px ${FONT_STACK}`;
  ctx.fillText('微信搜《满仓拿住！》· 真实历史原生日K盲测，测测你的真实交易性格', W / 2, footerY);
  ctx.fillStyle = '#f2c94c';
  ctx.font = `700 26px ${FONT_STACK}`;
  ctx.fillText('42 段真实历史日 K · 零内购纯实力较量', W / 2, footerY + 38);

  return canvas;
}
