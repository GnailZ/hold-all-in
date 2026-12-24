import type { PosterRoundData, RoundSummary } from './types';

const POSTER_W = 1080;
const POSTER_H = 1920;

const FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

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

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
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

/**
 * Dynamically renders a crisp 9:16 (1080x1920) dark-terminal battle report poster (v3).
 * Displays friction & slippage drag, overnight gap markers, and liquidation highlights.
 */
export function renderPosterCanvas(
  summary: RoundSummary,
  snapshot: PosterRoundData | null,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = POSTER_W;
  canvas.height = POSTER_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not acquire 2D context for poster');
  }

  const isProfit = summary.totalPnl >= 0;
  const accentColor = summary.liquidated
    ? '#ff3b5c'
    : isProfit
      ? '#ff5e57'
      : '#4cd39a';
  const accentGlow = summary.liquidated
    ? 'rgba(255, 59, 92, 0.24)'
    : isProfit
      ? 'rgba(239, 86, 86, 0.22)'
      : 'rgba(80, 200, 150, 0.18)';

  // 1. Background dark gradient + atmospheric glow
  const bgGrad = ctx.createLinearGradient(0, 0, 0, POSTER_H);
  bgGrad.addColorStop(0, '#070a0e');
  bgGrad.addColorStop(0.5, '#090c11');
  bgGrad.addColorStop(1, '#05070a');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, POSTER_W, POSTER_H);

  const topGlow = ctx.createRadialGradient(POSTER_W * 0.5, 360, 40, POSTER_W * 0.5, 360, 620);
  topGlow.addColorStop(0, accentGlow);
  topGlow.addColorStop(1, 'rgba(7, 9, 11, 0)');
  ctx.fillStyle = topGlow;
  ctx.fillRect(0, 0, POSTER_W, 1080);

  const goldGlow = ctx.createRadialGradient(POSTER_W * 0.82, 180, 20, POSTER_W * 0.82, 180, 420);
  goldGlow.addColorStop(0, 'rgba(242, 201, 76, 0.10)');
  goldGlow.addColorStop(1, 'rgba(7, 9, 11, 0)');
  ctx.fillStyle = goldGlow;
  ctx.fillRect(0, 0, POSTER_W, 700);

  // Outer fine terminal frame
  ctx.save();
  roundRectPath(ctx, 36, 36, POSTER_W - 72, POSTER_H - 72, 36);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // 2. Top Header: Brand + Mode Badge
  const padX = 84;
  let cursorY = 116;

  ctx.save();
  ctx.fillStyle = '#eef2f6';
  ctx.font = `800 44px ${FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('《满仓拿住！》', padX, cursorY);

  const modeLabel =
    summary.playMode === 'daily' && summary.dailyDate
      ? `每日挑战 #${summary.dailyDate}`
      : summary.playMode === 'history'
        ? '历史名场面盲盒'
        : '经典随机 · 真实盘口';

  ctx.font = `700 25px ${FONT_STACK}`;
  const modeW = ctx.measureText(modeLabel).width + 42;
  const pillX = POSTER_W - padX - modeW;
  roundRectPath(ctx, pillX, cursorY - 25, modeW, 50, 25);
  ctx.fillStyle = 'rgba(242, 201, 76, 0.14)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(242, 201, 76, 0.36)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#f5d266';
  ctx.textAlign = 'center';
  ctx.fillText(modeLabel, pillX + modeW / 2, cursorY + 1);
  ctx.restore();

  cursorY += 68;

  // 3. Historical Scenario Reveal Card (if history or daily)
  if (summary.scenarioTitle) {
    const cardH = 176;
    ctx.save();
    roundRectPath(ctx, padX, cursorY, POSTER_W - padX * 2, cardH, 24);
    const revGrad = ctx.createLinearGradient(padX, cursorY, POSTER_W - padX, cursorY + cardH);
    revGrad.addColorStop(0, 'rgba(242, 201, 76, 0.12)');
    revGrad.addColorStop(1, 'rgba(239, 86, 86, 0.06)');
    ctx.fillStyle = revGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(242, 201, 76, 0.32)';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.fillStyle = '#f2c94c';
    ctx.font = `700 23px ${FONT_STACK}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('✦ 历史名场面揭晓', padX + 30, cursorY + 24);

    if (summary.unlockedCount !== undefined && summary.totalScenarios !== undefined) {
      ctx.fillStyle = '#b9c2ce';
      ctx.font = `600 21px ${FONT_STACK}`;
      ctx.textAlign = 'right';
      ctx.fillText(
        `图鉴 ${summary.unlockedCount}/${summary.totalScenarios}`,
        POSTER_W - padX - 30,
        cursorY + 25,
      );
      ctx.textAlign = 'left';
    }

    ctx.fillStyle = '#ffffff';
    ctx.font = `800 36px ${FONT_STACK}`;
    ctx.fillText(summary.scenarioTitle, padX + 30, cursorY + 62, POSTER_W - padX * 2 - 60);

    if (summary.scenarioComment) {
      ctx.fillStyle = '#b9c2ce';
      ctx.font = `500 23px ${FONT_STACK}`;
      ctx.fillText(`“${summary.scenarioComment}”`, padX + 30, cursorY + 118, POSTER_W - padX * 2 - 60);
    }
    ctx.restore();
    cursorY += cardH + 28;
  } else {
    cursorY += 10;
  }

  // 4. Persona Title + Status Pill
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';

  const statusPill = summary.pinbarLiquidated
    ? '💥 插针定点爆破 · 归零出局'
    : summary.overnightLiquidated
      ? '💥 隔夜跳空穿仓爆仓 · 归零'
      : summary.liquidated
        ? '💥 强平爆仓 · 归零出局'
        : `跑赢了 ${summary.beatPct}% 的散户`;
  ctx.font = `700 25px ${FONT_STACK}`;
  const spW = ctx.measureText(statusPill).width + 50;
  roundRectPath(ctx, (POSTER_W - spW) / 2, cursorY, spW, 48, 24);
  ctx.fillStyle = summary.liquidated ? 'rgba(255, 59, 92, 0.2)' : 'rgba(255, 255, 255, 0.08)';
  ctx.fill();
  ctx.strokeStyle = summary.liquidated ? 'rgba(255, 59, 92, 0.5)' : 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = summary.liquidated ? '#ff6f87' : '#eef2f6';
  ctx.textBaseline = 'middle';
  ctx.fillText(statusPill, POSTER_W / 2, cursorY + 24);
  cursorY += 68;

  ctx.textBaseline = 'top';
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 68px ${FONT_STACK}`;
  ctx.fillText(summary.personaTitle, POSTER_W / 2, cursorY);
  cursorY += 84;

  ctx.fillStyle = '#9aa4b2';
  ctx.font = `500 26px ${FONT_STACK}`;
  const quoteLines = wrapTextLines(ctx, summary.personaQuote, POSTER_W - padX * 2 - 40, 2);
  quoteLines.forEach((line, idx) => {
    ctx.fillText(line, POSTER_W / 2, cursorY + idx * 36);
  });
  cursorY += quoteLines.length * 36 + 26;
  ctx.restore();

  // 5. Full-Round K-Line Thumbnail Chart Box (with Overnight Gaps + B/S markers)
  const chartBoxH = 372;
  const chartX = padX;
  const chartY = cursorY;
  const chartW = POSTER_W - padX * 2;

  ctx.save();
  roundRectPath(ctx, chartX, chartY, chartW, chartBoxH, 26);
  ctx.fillStyle = 'rgba(13, 17, 23, 0.94)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  ctx.fillStyle = '#737d8a';
  ctx.font = `600 21px ${FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('4 交易日 K 线轨迹 · 隔夜跳空与买卖点复盘', chartX + 28, chartY + 20);

  if (snapshot && snapshot.candles.length >= 2) {
    drawMiniKLine(
      ctx,
      snapshot,
      chartX + 28,
      chartY + 58,
      chartW - 56,
      chartBoxH - 82,
    );
  }
  ctx.restore();

  cursorY += chartBoxH + 26;

  // 6. Hero Equity & Return Box
  const heroH = 204;
  ctx.save();
  roundRectPath(ctx, padX, cursorY, POSTER_W - padX * 2, heroH, 26);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#8b95a3';
  ctx.font = `600 25px ${FONT_STACK}`;
  ctx.fillText('最终总资产', POSTER_W / 2, cursorY + 24);

  ctx.fillStyle = accentColor;
  ctx.font = `800 80px ${FONT_STACK}`;
  ctx.fillText(formatYuan(summary.finalEquity), POSTER_W / 2, cursorY + 58);

  ctx.fillStyle = accentColor;
  ctx.font = `700 32px ${FONT_STACK}`;
  ctx.fillText(
    `${formatSignedPct(summary.totalReturnPct)} (${formatSignedYuan(summary.totalPnl)})`,
    POSTER_W / 2,
    cursorY + 150,
  );
  ctx.restore();

  cursorY += heroH + 20;

  // 7. 2x2 Stats Grid
  const gap = 18;
  const cellW = (POSTER_W - padX * 2 - gap) / 2;
  const cellH = 112;
  const stats: Array<{ label: string; value: string; color: string }> = [
    {
      label: '交易笔数 / 胜率',
      value:
        summary.tradeCount > 0
          ? `${summary.tradeCount} 笔 · ${Math.round(summary.winRate * 100)}%`
          : '0 笔 · 空仓观望',
      color: '#eef2f6',
    },
    {
      label: '单笔最高收益',
      value: summary.bestTradePct > 0 ? `+${(summary.bestTradePct * 100).toFixed(1)}%` : '--',
      color: summary.bestTradePct > 0 ? '#ff645c' : '#8b95a3',
    },
    {
      label: '完美躲过暴跌',
      value: summary.maxDodgedAmount >= 500 ? formatYuan(summary.maxDodgedAmount) : '--',
      color: summary.maxDodgedAmount >= 500 ? '#f2c94c' : '#8b95a3',
    },
    {
      label: '最高使用杠杆',
      value:
        summary.maxLeverageUsed === 5
          ? '5x ⚡ 狂暴'
          : summary.maxLeverageUsed === 3
            ? '3x 🔥 杠杆'
            : '1x 现货',
      color:
        summary.maxLeverageUsed === 5
          ? '#ff4d8d'
          : summary.maxLeverageUsed === 3
            ? '#f5a623'
            : '#eef2f6',
    },
  ];

  stats.forEach((st, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const sx = padX + col * (cellW + gap);
    const sy = cursorY + row * (cellH + gap);

    ctx.save();
    roundRectPath(ctx, sx, sy, cellW, cellH, 20);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.032)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.065)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#788290';
    ctx.font = `600 21px ${FONT_STACK}`;
    ctx.fillText(st.label, sx + 24, sy + 18);

    ctx.fillStyle = st.color;
    ctx.font = `800 32px ${FONT_STACK}`;
    ctx.fillText(st.value, sx + 24, sy + 54, cellW - 48);
    ctx.restore();
  });

  cursorY += cellH * 2 + gap * 2;

  // 8. v3 Reality Friction & Overnight Highlight Strip
  const dragH = 104;
  const dragVal = summary.totalRealityDrag ?? 0;
  const frictionVal = summary.totalFrictionCost ?? 0;
  const slippageVal = summary.totalSlippageCost ?? 0;
  ctx.save();
  roundRectPath(ctx, padX, cursorY, POSTER_W - padX * 2, dragH, 20);
  ctx.fillStyle = 'rgba(245, 166, 35, 0.08)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(245, 166, 35, 0.28)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#c4a66a';
  ctx.font = `600 21px ${FONT_STACK}`;
  ctx.fillText('真实盘口损耗（摩擦 + 滑点）', padX + 26, cursorY + 18);

  ctx.fillStyle = dragVal > 0 ? '#f5b841' : '#8b95a3';
  ctx.font = `800 32px ${FONT_STACK}`;
  ctx.fillText(dragVal > 0 ? `-${formatYuan(dragVal)}` : '¥0', padX + 26, cursorY + 52);

  // Right-side breakdown + overnight/liquidation highlight
  ctx.textAlign = 'right';
  const rightHighlight = summary.pinbarLiquidated
    ? '📌 插针定点爆破'
    : summary.overnightLiquidated
      ? '🌙 隔夜跳空穿仓'
      : summary.overnightTradesCount > 0
        ? `🌙 隔夜 ${summary.overnightTradesCount} 次 · ${formatSignedYuan(summary.overnightNetPnl)}`
        : `手续费 ${formatYuan(frictionVal)} · 滑点 ${formatYuan(slippageVal)}`;
  ctx.fillStyle = '#dce3ec';
  ctx.font = `700 22px ${FONT_STACK}`;
  ctx.fillText(rightHighlight, POSTER_W - padX - 26, cursorY + 24);

  const subDetail =
    summary.overnightTradesCount > 0 || summary.pinbarLiquidated || summary.overnightLiquidated
      ? `手续费 ${formatYuan(frictionVal)} · 滑点 ${formatYuan(slippageVal)}`
      : summary.limitDownTrapCount > 0
        ? `遭遇跌停封死排队 ${summary.limitDownTrapCount} 次`
        : 'T+1 锁仓 · 真实撮合滑点';
  ctx.fillStyle = '#8b95a3';
  ctx.font = `500 20px ${FONT_STACK}`;
  ctx.fillText(subDetail, POSTER_W - padX - 26, cursorY + 58);
  ctx.restore();

  // 9. Footer CTA
  const footerY = POSTER_H - 126;
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, footerY - 26);
  ctx.lineTo(POSTER_W - padX, footerY - 26);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#7c8694';
  ctx.font = `500 23px ${FONT_STACK}`;
  ctx.fillText('真实交易摩擦 · 隔夜跳空 · 跌停排队 · 来挑战你的真实盘感', POSTER_W / 2, footerY - 4);

  ctx.fillStyle = '#f2c94c';
  ctx.font = `700 29px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.fillText('gnailz.github.io/hold-all-in', POSTER_W / 2, footerY + 32);
  ctx.restore();

  return canvas;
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

  // Overnight gap vertical markers
  for (const g of overnightGaps ?? []) {
    if (g.candleIndex < firstIdx || g.candleIndex > lastIdx) continue;
    const gx = toX(g.candleIndex - 0.5);
    const isUp = g.gapPct >= 0;
    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = 'rgba(165, 190, 232, 0.34)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(gx, y);
    ctx.lineTo(gx, y + h);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = isUp ? '#ff8b85' : '#7ae4b6';
    ctx.font = `700 16px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`D${g.day} ${formatSignedPct(g.gapPct)}`, gx, y + 4);
    ctx.restore();
  }

  // Zero baseline
  const zeroY = toY(basePrice);
  if (zeroY >= y && zeroY <= y + h) {
    ctx.save();
    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, zeroY);
    ctx.lineTo(x + w, zeroY);
    ctx.stroke();
    ctx.restore();
  }

  // Candlesticks
  const stepX = w / candles.length;
  const bodyW = Math.max(2.2, Math.min(7, stepX * 0.56));
  for (const c of candles) {
    const cx = toX(c.index);
    const isUp = c.close >= c.open;
    const color = isUp ? 'rgba(239, 86, 86, 0.56)' : 'rgba(80, 200, 150, 0.56)';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1.4;

    ctx.beginPath();
    ctx.moveTo(cx, toY(c.high));
    ctx.lineTo(cx, toY(c.low));
    ctx.stroke();

    const y1 = toY(c.open);
    const y2 = toY(c.close);
    ctx.fillRect(cx - bodyW / 2, Math.min(y1, y2), bodyW, Math.max(2, Math.abs(y2 - y1)));
  }

  // Close curve (breaks across overnight gaps)
  ctx.save();
  ctx.beginPath();
  candles.forEach((c, i) => {
    const cx = toX(c.index);
    const cy = toY(c.close);
    if (i === 0 || c.isGapOpen) ctx.moveTo(cx, cy);
    else ctx.lineTo(cx, cy);
  });
  ctx.strokeStyle = 'rgba(238, 242, 246, 0.78)';
  ctx.lineWidth = 2.6;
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
    ctx.arc(mx, my, 12, 0, Math.PI * 2);
    if (m.type === 'B') {
      ctx.fillStyle = '#f2c94c';
    } else if (m.isLiquidation) {
      ctx.fillStyle = '#ff3b5c';
    } else {
      ctx.fillStyle = (m.returnPct ?? 0) >= 0 ? '#ef5656' : '#50c896';
    }
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#07090b';
    ctx.stroke();

    ctx.fillStyle = m.type === 'B' ? '#0c0e11' : '#ffffff';
    ctx.font = `800 14px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(m.isLiquidation ? '!' : m.type, mx, my + 1);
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
  const canvas = renderPosterCanvas(summary, snapshot);
  const dataUrl = canvas.toDataURL('image/png');
  const tag =
    summary.playMode === 'daily' && summary.dailyDate
      ? `daily-${summary.dailyDate}`
      : summary.scenarioId ?? 'classic';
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
 * Builds concise plain-text battle report for clipboard sharing.
 */
export function buildShareText(summary: RoundSummary): string {
  const modeHeader =
    summary.playMode === 'daily' && summary.dailyDate
      ? `【满仓拿住！每日挑战 #${summary.dailyDate}】`
      : '【满仓拿住！真实盘口挑战】';
  const revealLine = summary.scenarioTitle ? `历史名场面：${summary.scenarioTitle}\n` : '';
  const levLine = summary.maxLeverageUsed > 1 ? ` · 最高杠杆 ${summary.maxLeverageUsed}x` : '';
  const dragLine =
    (summary.totalRealityDrag ?? 0) >= 100
      ? ` · 摩擦滑点 -${formatYuan(summary.totalRealityDrag)}`
      : '';
  const dodgedLine =
    summary.maxDodgedAmount >= 500 ? ` · 完美躲过 ${formatYuan(summary.maxDodgedAmount)}` : '';
  const status = summary.liquidated
    ? `💥 强平爆仓归零！称号「${summary.personaTitle}」`
    : `最终资产 ${formatYuan(summary.finalEquity)} (${formatSignedPct(summary.totalReturnPct)}) · 称号「${summary.personaTitle}」· 跑赢 ${summary.beatPct}% 散户`;

  return `${modeHeader}\n${revealLine}${status}${levLine}${dragLine}${dodgedLine}\n来挑战同一段真实行情：https://gnailz.github.io/hold-all-in/`;
}
