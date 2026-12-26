import { getBuyHoldVerdict } from './game';
import { platform, type Canvas2DLike } from './platform';
import type { PosterRoundData, RoundSummary } from './types';

export interface PosterRenderOptions {
  footerTagline?: string;
  footerUrl?: string;
  pkBanner?: string;
}

const POSTER_W = 1080;
const POSTER_H = 1920;

const FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
const MONO_STACK =
  'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace';

const C = {
  bg: '#080A0C',
  rule: 'rgba(255, 255, 255, 0.08)',
  ruleSoft: 'rgba(255, 255, 255, 0.05)',
  white: '#ECEFF2',
  muted: '#7E8690',
  weak: '#4B525B',
  red: '#E05A5A',
  redBright: '#EE6B6B',
  green: '#4DBE94',
  greenBright: '#60CFA4',
  gold: '#D8B86A',
};

function formatYuan(val: number): string {
  return `¥${Math.round(val).toLocaleString('en-US')}`;
}

function formatSignedYuan(val: number): string {
  const abs = Math.round(Math.abs(val)).toLocaleString('en-US');
  return val >= 0 ? `+¥${abs}` : `-¥${abs}`;
}

function formatSignedPct(val: number): string {
  const pct = val * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

function formatDateDot(iso?: string): string {
  return iso ? iso.replace(/-/g, '.') : '';
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 2,
): string[] {
  const chars = Array.from(text);
  const lines: string[] = [];
  let current = '';

  for (const ch of chars) {
    const test = current + ch;
    if (ctx.measureText(test).width > maxWidth && current.length > 0) {
      lines.push(current);
      current = ch;
      if (lines.length >= maxLines) break;
    } else {
      current = test;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

function drawRule(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, color = C.rule): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.stroke();
  ctx.restore();
}

/**
 * Renders a 9:16 (1080x1920) minimalist matte charcoal-and-gold financial voucher poster.
 * Zero emojis, zero glowing boxes, zero nested cards — pure typographic hierarchy & 1.5px K-line replay.
 */
export function renderPosterCanvas(
  summary: RoundSummary,
  snapshot: PosterRoundData | null,
  options?: PosterRenderOptions,
): Canvas2DLike {
  const canvas = platform.createOffscreenCanvas(POSTER_W, POSTER_H);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not acquire 2D context for poster');
  }
  drawPosterToContext(ctx, summary, snapshot, options);
  return canvas;
}

export function drawPosterToContext(
  ctx: CanvasRenderingContext2D,
  summary: RoundSummary,
  snapshot: PosterRoundData | null,
  options?: PosterRenderOptions,
): void {
  const isRealMode = Boolean(summary.realSymbol && summary.realName);
  const isProfit = summary.totalPnl >= 0;
  const accentColor = summary.liquidated
    ? C.redBright
    : isProfit
      ? C.redBright
      : C.greenBright;

  // 1. Pure matte charcoal background + crisp hairline editorial frame
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, POSTER_W, POSTER_H);

  ctx.save();
  ctx.strokeStyle = C.rule;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(48, 48, POSTER_W - 96, POSTER_H - 96);
  ctx.restore();

  const padX = 96;
  const contentW = POSTER_W - padX * 2;
  let y = 118;

  // 2. Editorial Masthead
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = C.white;
  ctx.font = `700 32px ${FONT_STACK}`;
  ctx.fillText('满仓拿住', padX, y);

  const modeLabel =
    summary.playMode === 'daily-real' && summary.dailyDate
      ? `每日真盘  #${summary.dailyDate}`
      : summary.playMode === 'real'
        ? '真实K线盲测 · 120日'
        : summary.playMode === 'history'
          ? '历史剧本复盘'
          : '经典随机盘口';

  ctx.textAlign = 'right';
  ctx.fillStyle = C.muted;
  ctx.font = `500 22px ${FONT_STACK}`;
  ctx.fillText(modeLabel, POSTER_W - padX, y);
  ctx.restore();

  y += 42;
  drawRule(ctx, padX, y, contentW);
  y += 44;

  // 3. Subject Reveal Block (borderless editorial typography)
  ctx.save();
  ctx.textBaseline = 'top';
  if (isRealMode) {
    ctx.textAlign = 'left';
    ctx.fillStyle = C.muted;
    ctx.font = `500 22px ${FONT_STACK}`;
    const metaLeft = `${formatDateDot(summary.realStartDate)} – ${formatDateDot(summary.realEndDate)} · ${summary.realMarket ?? ''} · ${summary.realRegimeLabel ?? ''}`;
    ctx.fillText(metaLeft, padX, y, contentW - 180);

    if (summary.realUnlockedCount !== undefined && summary.totalRealSlices !== undefined) {
      ctx.textAlign = 'right';
      ctx.fillStyle = C.weak;
      ctx.font = `500 21px ${MONO_STACK}`;
      ctx.fillText(
        `${summary.realUnlockedCount} / ${summary.totalRealSlices}`,
        POSTER_W - padX,
        y + 1,
      );
    }

    y += 38;
    ctx.textAlign = 'left';
    ctx.fillStyle = C.white;
    ctx.font = `700 50px ${FONT_STACK}`;
    const nameText = summary.realName ?? '';
    ctx.fillText(nameText, padX, y);
    const nameW = ctx.measureText(nameText).width;

    ctx.fillStyle = C.muted;
    ctx.font = `500 26px ${MONO_STACK}`;
    ctx.fillText(summary.realSymbol ?? '', padX + nameW + 18, y + 18, contentW - nameW - 18);
    y += 74;
  } else if (summary.scenarioTitle) {
    ctx.textAlign = 'left';
    ctx.fillStyle = C.muted;
    ctx.font = `500 22px ${FONT_STACK}`;
    ctx.fillText('历史名场面揭晓', padX, y);

    if (summary.unlockedCount !== undefined && summary.totalScenarios !== undefined) {
      ctx.textAlign = 'right';
      ctx.fillStyle = C.weak;
      ctx.font = `500 21px ${MONO_STACK}`;
      ctx.fillText(`${summary.unlockedCount} / ${summary.totalScenarios}`, POSTER_W - padX, y + 1);
    }

    y += 36;
    ctx.textAlign = 'left';
    ctx.fillStyle = C.white;
    ctx.font = `700 44px ${FONT_STACK}`;
    ctx.fillText(summary.scenarioTitle, padX, y, contentW);
    y += 66;
  } else {
    ctx.textAlign = 'left';
    ctx.fillStyle = C.muted;
    ctx.font = `500 22px ${FONT_STACK}`;
    ctx.fillText('实时盘口复盘凭证', padX, y);
    y += 42;
  }
  ctx.restore();

  // Optional PK Banner line (borderless champagne gold text)
  if (options?.pkBanner) {
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = C.gold;
    ctx.font = `600 24px ${FONT_STACK}`;
    ctx.fillText(options.pkBanner, padX, y, contentW);
    ctx.restore();
    y += 42;
  }

  // 4. Giant Hero Return & Persona Readout
  y += 18;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  ctx.fillStyle = C.weak;
  ctx.font = `500 21px ${FONT_STACK}`;
  const statusLabel = summary.liquidated
    ? summary.pinbarLiquidated
      ? '本局收益率 · 插针定点强平'
      : summary.overnightLiquidated
        ? '本局收益率 · 跳空穿仓强平'
        : '本局收益率 · 强平归零'
    : summary.isRevived
      ? `本局收益率 · 复活局 · 跑赢 ${summary.beatPct}% 散户`
      : `本局收益率 · 跑赢 ${summary.beatPct}% 散户`;
  ctx.fillText(statusLabel, padX, y);
  y += 34;

  ctx.fillStyle = accentColor;
  ctx.font = `700 112px ${FONT_STACK}`;
  ctx.fillText(formatSignedPct(summary.totalReturnPct), padX, y);
  y += 126;

  ctx.fillStyle = C.white;
  ctx.font = `600 28px ${FONT_STACK}`;
  ctx.fillText(
    `总资产 ${formatYuan(summary.finalEquity)}   ·   ${summary.personaTitle}`,
    padX,
    y,
    contentW,
  );
  y += 44;

  ctx.fillStyle = C.muted;
  ctx.font = `400 23px ${FONT_STACK}`;
  const quoteLines = wrapTextLines(ctx, summary.personaQuote, contentW, 2);
  quoteLines.forEach((line, idx) => {
    ctx.fillText(line, padX, y + idx * 34);
  });
  y += quoteLines.length * 34 + 34;
  ctx.restore();

  // 5. Frameless 1.5px K-Line Replay Section
  drawRule(ctx, padX, y, contentW, C.ruleSoft);
  y += 22;

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = C.weak;
  ctx.font = `500 20px ${FONT_STACK}`;
  ctx.fillText(
    isRealMode ? '120 日真实日 K 轨迹与买卖点复盘' : '本局 K 线轨迹与买卖点复盘',
    padX,
    y,
  );
  ctx.restore();

  const chartH = 384;
  if (snapshot && snapshot.candles.length >= 2) {
    drawMiniKLine(ctx, snapshot, padX, y + 36, contentW, chartH - 40);
  }
  y += chartH + 22;
  drawRule(ctx, padX, y, contentW);
  y += 38;

  // 6. Borderless Comparison: Your Return vs Buy & Hold
  const bhRet = Number.isFinite(summary.buyHoldReturnPct) ? summary.buyHoldReturnPct : 0;
  const bhPnl = Number.isFinite(summary.buyHoldPnl)
    ? summary.buyHoldPnl
    : Math.round(summary.initialEquity * bhRet);
  const verdict = getBuyHoldVerdict(summary);

  ctx.save();
  ctx.textBaseline = 'top';
  const colMid = padX + contentW * 0.5;

  // Vertical hairline divider between the two columns
  ctx.strokeStyle = C.ruleSoft;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(colMid, y + 4);
  ctx.lineTo(colMid, y + 126);
  ctx.stroke();

  // Left: Your Trade
  ctx.textAlign = 'left';
  ctx.fillStyle = C.muted;
  ctx.font = `500 21px ${FONT_STACK}`;
  ctx.fillText('你的操作', padX, y);

  ctx.fillStyle = accentColor;
  ctx.font = `700 54px ${FONT_STACK}`;
  ctx.fillText(formatSignedPct(summary.totalReturnPct), padX, y + 34);

  ctx.fillStyle = C.weak;
  ctx.font = `500 20px ${FONT_STACK}`;
  ctx.fillText(
    `${summary.tradeCount} 笔交易 · ${formatSignedYuan(summary.totalPnl)}`,
    padX,
    y + 102,
  );

  // Right: Buy & Hold
  const bhX = colMid + 44;
  ctx.fillStyle = C.muted;
  ctx.font = `500 21px ${FONT_STACK}`;
  ctx.fillText('开局躺平死拿', bhX, y);

  ctx.fillStyle = bhRet >= 0 ? C.redBright : C.greenBright;
  ctx.font = `700 54px ${FONT_STACK}`;
  ctx.fillText(formatSignedPct(bhRet), bhX, y + 34);

  ctx.fillStyle = C.weak;
  ctx.font = `500 20px ${FONT_STACK}`;
  ctx.fillText(
    `0 笔操作 · ${bhPnl >= 0 ? `躺赚 ${formatYuan(bhPnl)}` : `躺亏 ${formatYuan(Math.abs(bhPnl))}`}`,
    bhX,
    y + 102,
  );

  y += 150;

  // Sharp Alpha Verdict line
  const verdictColor =
    verdict.variant === 'bear-win'
      ? C.gold
      : verdict.variant === 'win'
        ? C.redBright
        : verdict.variant === 'lose'
          ? C.greenBright
          : C.white;
  ctx.fillStyle = verdictColor;
  ctx.font = `600 24px ${FONT_STACK}`;
  ctx.fillText(verdict.badgeText, padX, y);

  ctx.fillStyle = C.muted;
  ctx.font = `400 22px ${FONT_STACK}`;
  const vLines = wrapTextLines(ctx, verdict.comment, contentW, 2);
  vLines.forEach((line, i) => {
    ctx.fillText(line, padX, y + 36 + i * 32);
  });
  y += 42 + vLines.length * 32 + 26;
  ctx.restore();

  drawRule(ctx, padX, y, contentW);
  y += 38;

  // 7. Borderless 2x2 Key Metrics
  const dragVal = summary.totalRealityDrag ?? 0;
  const frictionVal = summary.totalFrictionCost ?? 0;
  const slippageVal = summary.totalSlippageCost ?? 0;

  const stats: Array<{ label: string; value: string; sub?: string; color: string }> = [
    {
      label: '交易 / 胜率',
      value:
        summary.tradeCount > 0
          ? `${summary.tradeCount} 笔 · ${Math.round(summary.winRate * 100)}%`
          : '0 笔空仓',
      sub: summary.maxLeverageUsed > 1 ? `最高杠杆 ${summary.maxLeverageUsed}x` : '全程 1x 现货',
      color: C.white,
    },
    {
      label: '单笔最高',
      value: summary.bestTradePct > 0 ? `+${(summary.bestTradePct * 100).toFixed(1)}%` : '--',
      sub: summary.bestTradePnl > 0 ? formatSignedYuan(summary.bestTradePnl) : '暂无盈利单',
      color: summary.bestTradePct > 0 ? C.redBright : C.muted,
    },
    {
      label: '完美躲过',
      value: summary.maxDodgedAmount >= 500 ? formatYuan(summary.maxDodgedAmount) : '--',
      sub: summary.maxEscapePct >= 0.02 ? `最大逃顶 +${(summary.maxEscapePct * 100).toFixed(1)}%` : '无大跌逃顶',
      color: summary.maxDodgedAmount >= 500 ? C.gold : C.muted,
    },
    {
      label: '摩擦损耗',
      value: dragVal > 0 ? `-${formatYuan(dragVal)}` : '¥0',
      sub: `手续费 ${formatYuan(frictionVal)} · 滑点 ${formatYuan(slippageVal)}`,
      color: dragVal > 0 ? C.white : C.muted,
    },
  ];

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const cellW = contentW * 0.5;
  stats.forEach((st, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const sx = padX + col * cellW + (col === 1 ? 44 : 0);
    const sy = y + row * 124;

    ctx.fillStyle = C.weak;
    ctx.font = `500 20px ${FONT_STACK}`;
    ctx.fillText(st.label, sx, sy);

    ctx.fillStyle = st.color;
    ctx.font = `700 34px ${FONT_STACK}`;
    ctx.fillText(st.value, sx, sy + 30, cellW - 44);

    if (st.sub) {
      ctx.fillStyle = C.muted;
      ctx.font = `400 19px ${FONT_STACK}`;
      ctx.fillText(st.sub, sx, sy + 76, cellW - 44);
    }
  });
  ctx.restore();

  // 8. Editorial Footer
  const footerY = POSTER_H - 144;
  drawRule(ctx, padX, footerY - 26, contentW);

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = C.muted;
  ctx.font = `400 21px ${FONT_STACK}`;
  ctx.fillText(
    options?.footerTagline ?? '真实历史原生日K盲测 · 你能跑赢开局躺平吗',
    padX,
    footerY,
  );

  ctx.fillStyle = C.gold;
  ctx.font = `500 24px ${MONO_STACK}`;
  ctx.fillText(options?.footerUrl ?? 'gnailz.github.io/hold-all-in', padX, footerY + 36);
  ctx.restore();
}

function drawMiniKLine(
  ctx: CanvasRenderingContext2D,
  snapshot: PosterRoundData,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const { candles, markers, overnightGaps, basePrice } = snapshot;
  if (candles.length < 2) return;

  let minP = Infinity;
  let maxP = -Infinity;
  for (const c of candles) {
    if (c.low < minP) minP = c.low;
    if (c.high > maxP) maxP = c.high;
  }
  const span = Math.max(basePrice * 0.15, maxP - minP);
  const lo = minP - span * 0.12;
  const hi = maxP + span * 0.12;
  const pSpan = Math.max(0.01, hi - lo);

  const firstIdx = candles[0].index;
  const lastIdx = candles[candles.length - 1].index;
  const idxSpan = Math.max(1, lastIdx - firstIdx);

  const toX = (idx: number) => x + ((idx - firstIdx) / idxSpan) * w;
  const toY = (p: number) => y + ((hi - p) / pSpan) * h;

  // Subtle gap markers
  const visibleGaps = (overnightGaps ?? []).filter(
    (g) => g.candleIndex >= firstIdx && g.candleIndex <= lastIdx,
  );
  const topRealGapIds = new Set(
    [...visibleGaps]
      .filter((g) => g.isRealGap)
      .sort((a, b) => Math.abs(b.gapPct) - Math.abs(a.gapPct))
      .slice(0, 3)
      .map((g) => g.candleIndex),
  );

  let lastRealGapLabelX = -999;
  for (const g of visibleGaps) {
    const gx = toX(g.candleIndex - 0.5);
    const isUp = g.gapPct >= 0;
    ctx.save();
    if (g.isRealGap) {
      const yPrev = toY(g.prevClose);
      const yOpen = toY(g.openPrice);
      ctx.fillStyle = isUp ? 'rgba(224, 90, 90, 0.22)' : 'rgba(77, 190, 148, 0.22)';
      ctx.fillRect(gx - 2.5, Math.min(yPrev, yOpen), 5, Math.max(3, Math.abs(yOpen - yPrev)));
      if (topRealGapIds.has(g.candleIndex) && gx - lastRealGapLabelX >= 84) {
        lastRealGapLabelX = gx;
        ctx.fillStyle = isUp ? C.redBright : C.greenBright;
        ctx.font = `500 15px ${MONO_STACK}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(formatSignedPct(g.gapPct), gx, y + 2);
      }
    } else {
      ctx.setLineDash([4, 5]);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(gx, y);
      ctx.lineTo(gx, y + h);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = isUp ? C.redBright : C.greenBright;
      ctx.font = `500 15px ${MONO_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(`D${g.day} ${formatSignedPct(g.gapPct)}`, gx, y + 2);
    }
    ctx.restore();
  }

  // Zero baseline
  const zeroY = toY(basePrice);
  if (zeroY >= y && zeroY <= y + h) {
    ctx.save();
    ctx.setLineDash([4, 6]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x, zeroY);
    ctx.lineTo(x + w, zeroY);
    ctx.stroke();
    ctx.restore();
  }

  // Candlesticks
  const stepX = w / candles.length;
  const bodyW = Math.max(2, Math.min(6, stepX * 0.5));
  for (const c of candles) {
    const cx = toX(c.index);
    const isUp = c.close >= c.open;
    const color = isUp ? 'rgba(224, 90, 90, 0.52)' : 'rgba(77, 190, 148, 0.52)';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1.2;

    ctx.beginPath();
    ctx.moveTo(cx, toY(c.high));
    ctx.lineTo(cx, toY(c.low));
    ctx.stroke();

    const y1 = toY(c.open);
    const y2 = toY(c.close);
    ctx.fillRect(cx - bodyW / 2, Math.min(y1, y2), bodyW, Math.max(1.8, Math.abs(y2 - y1)));
  }

  // Sharp close curve
  ctx.save();
  ctx.beginPath();
  candles.forEach((c, i) => {
    const cx = toX(c.index);
    const cy = toY(c.close);
    if (i === 0 || c.isGapOpen) ctx.moveTo(cx, cy);
    else ctx.lineTo(cx, cy);
  });
  ctx.strokeStyle = 'rgba(236, 239, 242, 0.78)';
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();

  // Trade markers (B / S)
  for (const m of markers) {
    if (m.candleIndex < firstIdx - 1 || m.candleIndex > lastIdx + 1) continue;
    const mx = Math.max(x + 10, Math.min(x + w - 10, toX(m.candleIndex + m.progress)));
    const my = Math.max(y + 10, Math.min(y + h - 10, toY(m.price)));

    ctx.save();
    ctx.beginPath();
    ctx.arc(mx, my, 11, 0, Math.PI * 2);
    if (m.type === 'B') {
      ctx.fillStyle = C.gold;
    } else if (m.isLiquidation) {
      ctx.fillStyle = C.red;
    } else {
      ctx.fillStyle = (m.returnPct ?? 0) >= 0 ? C.red : C.green;
    }
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = C.bg;
    ctx.stroke();

    ctx.fillStyle = C.bg;
    ctx.font = `700 13px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(m.isLiquidation ? '!' : m.type, mx, my + 0.5);
    ctx.restore();
  }
}

/**
 * Generates PNG data URL & triggers clean browser download.
 */
export async function downloadPosterPng(
  summary: RoundSummary,
  snapshot: PosterRoundData | null,
): Promise<{ dataUrl: string; filename: string }> {
  const canvas = renderPosterCanvas(summary, snapshot) as HTMLCanvasElement;
  const dataUrl = canvas.toDataURL('image/png');
  const tag =
    summary.playMode === 'daily-real' && summary.dailyDate
      ? `daily-real-${summary.dailyDate}`
      : summary.realSliceId ?? summary.scenarioId ?? 'classic';
  const filename = `hold-all-in-${tag}-${Math.round(summary.finalEquity)}.png`;

  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  return { dataUrl, filename };
}

/**
 * Builds concise plain-text battle report for clipboard sharing (zero emojis).
 */
export function buildShareText(summary: RoundSummary): string {
  const verdict = getBuyHoldVerdict(summary);
  const modeHeader =
    summary.playMode === 'daily-real' && summary.dailyDate
      ? `【满仓拿住 · 每日真盘 #${summary.dailyDate}】`
      : summary.playMode === 'real'
        ? '【满仓拿住 · 真实K线盲测】'
        : '【满仓拿住 · 真实盘口挑战】';
  const revealLine =
    summary.realName && summary.realSymbol
      ? `真实标的：${summary.realName} (${summary.realSymbol}) · ${summary.realStartDate}~${summary.realEndDate} [${summary.realRegimeLabel ?? ''}]\n`
      : summary.scenarioTitle
        ? `历史名场面：${summary.scenarioTitle}\n`
        : '';
  const bhLine = `你的收益 ${formatSignedPct(summary.totalReturnPct)} vs 开局躺平死拿 ${formatSignedPct(summary.buyHoldReturnPct)}（${verdict.badgeText}）\n`;
  const levLine = summary.maxLeverageUsed > 1 ? ` · 最高杠杆 ${summary.maxLeverageUsed}x` : '';
  const dragLine =
    (summary.totalRealityDrag ?? 0) >= 100
      ? ` · 摩擦滑点 -${formatYuan(summary.totalRealityDrag)}`
      : '';
  const status = summary.liquidated
    ? `强平爆仓归零 · 称号「${summary.personaTitle}」`
    : `最终资产 ${formatYuan(summary.finalEquity)} · 称号「${summary.personaTitle}」· 跑赢 ${summary.beatPct}% 散户`;

  return `${modeHeader}\n${revealLine}${bhLine}${status}${levLine}${dragLine}\n来盲测真实历史日K：https://gnailz.github.io/hold-all-in/`;
}
