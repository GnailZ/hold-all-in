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
 * Dynamically renders a crisp 9:16 (1080x1920) dark-terminal battle report poster (v4).
 * Showcases real historical stock reveal, 120-day K-line trajectory + B/S markers,
 * "Your Return vs Buy & Hold (躺平死拿)" Alpha PK card, and real-market friction bill.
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
  const padX = 76;
  let cursorY = 104;

  ctx.save();
  ctx.fillStyle = '#eef2f6';
  ctx.font = `800 42px ${FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('《满仓拿住！》', padX, cursorY);

  const modeLabel =
    summary.playMode === 'daily-real' && summary.dailyDate
      ? `每日真盘 #${summary.dailyDate}`
      : summary.playMode === 'real'
        ? '真实K线盲测 · 120日'
        : summary.playMode === 'history'
          ? '历史剧本盲盒'
          : '经典随机 · 真实盘口';

  ctx.font = `700 24px ${FONT_STACK}`;
  const modeW = ctx.measureText(modeLabel).width + 40;
  const pillX = POSTER_W - padX - modeW;
  roundRectPath(ctx, pillX, cursorY - 24, modeW, 48, 24);
  ctx.fillStyle = 'rgba(242, 201, 76, 0.14)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(242, 201, 76, 0.36)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#f5d266';
  ctx.textAlign = 'center';
  ctx.fillText(modeLabel, pillX + modeW / 2, cursorY + 1);
  ctx.restore();

  cursorY += 56;

  // 3. Real Stock Reveal Card OR Historical Scenario Reveal Card
  if (isRealMode) {
    const cardH = 172;
    ctx.save();
    roundRectPath(ctx, padX, cursorY, POSTER_W - padX * 2, cardH, 24);
    const revGrad = ctx.createLinearGradient(padX, cursorY, POSTER_W - padX, cursorY + cardH);
    revGrad.addColorStop(0, 'rgba(242, 201, 76, 0.14)');
    revGrad.addColorStop(1, 'rgba(239, 86, 86, 0.06)');
    ctx.fillStyle = revGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(242, 201, 76, 0.36)';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.fillStyle = '#f2c94c';
    ctx.font = `700 22px ${FONT_STACK}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const kicker =
      summary.playMode === 'daily-real' && summary.dailyDate
        ? `✦ 每日真盘揭晓 · #${summary.dailyDate}`
        : '✦ 真实历史实盘揭晓';
    ctx.fillText(kicker, padX + 28, cursorY + 20);

    if (summary.realUnlockedCount !== undefined && summary.totalRealSlices !== undefined) {
      ctx.fillStyle = '#cdd6e2';
      ctx.font = `700 21px ${FONT_STACK}`;
      ctx.textAlign = 'right';
      ctx.fillText(
        `真盘图鉴 ${summary.realUnlockedCount}/${summary.totalRealSlices}`,
        POSTER_W - padX - 28,
        cursorY + 21,
      );
      ctx.textAlign = 'left';
    }

    ctx.fillStyle = '#ffffff';
    ctx.font = `900 40px ${FONT_STACK}`;
    ctx.fillText(
      `${summary.realName} (${summary.realSymbol})`,
      padX + 28,
      cursorY + 56,
      POSTER_W - padX * 2 - 56,
    );

    const dateLine = `${summary.realStartDate} ~ ${summary.realEndDate} · 真实日K · ${summary.realMarket ?? ''} · ${summary.realRegimeLabel ?? ''}`;
    ctx.fillStyle = '#c5ceda';
    ctx.font = `600 22px ${FONT_STACK}`;
    ctx.fillText(dateLine, padX + 28, cursorY + 116, POSTER_W - padX * 2 - 56);
    ctx.restore();
    cursorY += cardH + 22;
  } else if (summary.scenarioTitle) {
    const cardH = 160;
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
    ctx.font = `700 22px ${FONT_STACK}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('✦ 历史名场面揭晓', padX + 28, cursorY + 20);

    if (summary.unlockedCount !== undefined && summary.totalScenarios !== undefined) {
      ctx.fillStyle = '#b9c2ce';
      ctx.font = `600 21px ${FONT_STACK}`;
      ctx.textAlign = 'right';
      ctx.fillText(
        `剧本图鉴 ${summary.unlockedCount}/${summary.totalScenarios}`,
        POSTER_W - padX - 28,
        cursorY + 21,
      );
      ctx.textAlign = 'left';
    }

    ctx.fillStyle = '#ffffff';
    ctx.font = `800 34px ${FONT_STACK}`;
    ctx.fillText(summary.scenarioTitle, padX + 28, cursorY + 56, POSTER_W - padX * 2 - 56);

    if (summary.scenarioComment) {
      ctx.fillStyle = '#b9c2ce';
      ctx.font = `500 22px ${FONT_STACK}`;
      ctx.fillText(`“${summary.scenarioComment}”`, padX + 28, cursorY + 110, POSTER_W - padX * 2 - 56);
    }
    ctx.restore();
    cursorY += cardH + 22;
  } else {
    cursorY += 8;
  }

  // 4. Persona Title + Status Pill
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';

  const statusPill = options?.pkBanner
    ? options.pkBanner
    : summary.pinbarLiquidated
      ? '💥 插针定点爆破 · 归零出局'
      : summary.overnightLiquidated
        ? '💥 跳空穿仓爆仓 · 归零'
        : summary.liquidated
          ? '💥 强平爆仓 · 归零出局'
          : `跑赢了 ${summary.beatPct}% 的散户`;
  ctx.font = `700 24px ${FONT_STACK}`;
  const spW = ctx.measureText(statusPill).width + 46;
  roundRectPath(ctx, (POSTER_W - spW) / 2, cursorY, spW, 44, 22);
  ctx.fillStyle = summary.liquidated ? 'rgba(255, 59, 92, 0.2)' : 'rgba(255, 255, 255, 0.08)';
  ctx.fill();
  ctx.strokeStyle = summary.liquidated ? 'rgba(255, 59, 92, 0.5)' : 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = summary.liquidated ? '#ff6f87' : '#eef2f6';
  ctx.textBaseline = 'middle';
  ctx.fillText(statusPill, POSTER_W / 2, cursorY + 22);
  cursorY += 58;

  ctx.textBaseline = 'top';
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 62px ${FONT_STACK}`;
  ctx.fillText(summary.personaTitle, POSTER_W / 2, cursorY);
  cursorY += 74;

  ctx.fillStyle = '#9aa4b2';
  ctx.font = `500 24px ${FONT_STACK}`;
  const quoteLines = wrapTextLines(ctx, summary.personaQuote, POSTER_W - padX * 2 - 40, 2);
  quoteLines.forEach((line, idx) => {
    ctx.fillText(line, POSTER_W / 2, cursorY + idx * 32);
  });
  cursorY += quoteLines.length * 32 + 20;
  ctx.restore();

  // 5. Full-Round K-Line Thumbnail Chart Box (120 real daily bars + B/S markers)
  const chartBoxH = 344;
  const chartX = padX;
  const chartY = cursorY;
  const chartW = POSTER_W - padX * 2;

  ctx.save();
  roundRectPath(ctx, chartX, chartY, chartW, chartBoxH, 24);
  ctx.fillStyle = 'rgba(13, 17, 23, 0.94)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  ctx.fillStyle = '#7c8694';
  ctx.font = `600 20px ${FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const chartCaption = isRealMode
    ? '120 根真实历史日 K 轨迹 · 买卖点与原生跳空复盘'
    : '4 交易日 K 线轨迹 · 隔夜跳空与买卖点复盘';
  ctx.fillText(chartCaption, chartX + 26, chartY + 18);

  if (snapshot && snapshot.candles.length >= 2) {
    drawMiniKLine(
      ctx,
      snapshot,
      chartX + 26,
      chartY + 52,
      chartW - 52,
      chartBoxH - 72,
    );
  }
  ctx.restore();

  cursorY += chartBoxH + 20;

  // 6. Dual-Column PK Card: Your Return vs Buy & Hold (开局躺平死拿) + Alpha Verdict!
  const pkH = 266;
  const bhRet = Number.isFinite(summary.buyHoldReturnPct) ? summary.buyHoldReturnPct : 0;
  const bhPnl = Number.isFinite(summary.buyHoldPnl)
    ? summary.buyHoldPnl
    : Math.round(summary.initialEquity * bhRet);
  const verdict = getBuyHoldVerdict(summary);

  ctx.save();
  roundRectPath(ctx, padX, cursorY, POSTER_W - padX * 2, pkH, 24);
  const pkBg = ctx.createLinearGradient(padX, cursorY, POSTER_W - padX, cursorY + pkH);
  pkBg.addColorStop(0, 'rgba(255, 255, 255, 0.042)');
  pkBg.addColorStop(1, 'rgba(255, 255, 255, 0.02)');
  ctx.fillStyle = pkBg;
  ctx.fill();
  ctx.strokeStyle =
    verdict.variant === 'lose'
      ? 'rgba(80, 200, 150, 0.34)'
      : verdict.variant === 'bear-win'
        ? 'rgba(242, 201, 76, 0.44)'
        : 'rgba(239, 86, 86, 0.36)';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // Header
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#9aa4b2';
  ctx.font = `700 21px ${FONT_STACK}`;
  ctx.fillText('你的收益  VS  开局躺平死拿（Buy & Hold）', POSTER_W / 2, cursorY + 18);

  // Center vertical divider
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(POSTER_W / 2, cursorY + 54);
  ctx.lineTo(POSTER_W / 2, cursorY + 162);
  ctx.stroke();

  const leftCenter = padX + (POSTER_W - padX * 2) * 0.25;
  const rightCenter = padX + (POSTER_W - padX * 2) * 0.75;

  // Left: Your Final Return & Equity
  ctx.fillStyle = '#8b95a3';
  ctx.font = `600 20px ${FONT_STACK}`;
  ctx.fillText('你的最终收益', leftCenter, cursorY + 54);
  ctx.fillStyle = accentColor;
  ctx.font = `900 54px ${FONT_STACK}`;
  ctx.fillText(formatSignedPct(summary.totalReturnPct), leftCenter, cursorY + 84);
  ctx.fillStyle = '#b9c2ce';
  ctx.font = `600 20px ${FONT_STACK}`;
  ctx.fillText(
    `资产 ${formatYuan(summary.finalEquity)} · ${summary.tradeCount}笔`,
    leftCenter,
    cursorY + 146,
  );

  // Right: Buy & Hold Return & PnL
  const bhColor = bhRet >= 0 ? '#ff645c' : '#4cd39a';
  ctx.fillStyle = '#8b95a3';
  ctx.font = `600 20px ${FONT_STACK}`;
  ctx.fillText('开局躺平死拿', rightCenter, cursorY + 54);
  ctx.fillStyle = bhColor;
  ctx.font = `900 54px ${FONT_STACK}`;
  ctx.fillText(formatSignedPct(bhRet), rightCenter, cursorY + 84);
  ctx.fillStyle = '#b9c2ce';
  ctx.font = `600 20px ${FONT_STACK}`;
  ctx.fillText(
    `0笔操作 · ${bhPnl >= 0 ? `躺赚 ${formatYuan(bhPnl)}` : `躺亏 ${formatYuan(Math.abs(bhPnl))}`}`,
    rightCenter,
    cursorY + 146,
  );

  // Bottom Alpha Badge + Comment inside PK Card
  const alphaPillY = cursorY + 184;
  ctx.font = `800 23px ${FONT_STACK}`;
  const abW = Math.min(POSTER_W - padX * 2 - 48, ctx.measureText(verdict.badgeText).width + 44);
  roundRectPath(ctx, (POSTER_W - abW) / 2, alphaPillY, abW, 38, 19);
  if (verdict.variant === 'bear-win') {
    ctx.fillStyle = 'rgba(242, 201, 76, 0.2)';
    ctx.strokeStyle = 'rgba(242, 201, 76, 0.55)';
  } else if (verdict.variant === 'win') {
    ctx.fillStyle = 'rgba(239, 86, 86, 0.22)';
    ctx.strokeStyle = 'rgba(239, 86, 86, 0.55)';
  } else if (verdict.variant === 'lose') {
    ctx.fillStyle = 'rgba(80, 200, 150, 0.18)';
    ctx.strokeStyle = 'rgba(80, 200, 150, 0.5)';
  } else {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  }
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.stroke();

  ctx.fillStyle =
    verdict.variant === 'bear-win'
      ? '#f7dc7d'
      : verdict.variant === 'win'
        ? '#ff857e'
        : verdict.variant === 'lose'
          ? '#7ce8bc'
          : '#eef2f6';
  ctx.textBaseline = 'middle';
  ctx.fillText(verdict.badgeText, POSTER_W / 2, alphaPillY + 19);

  ctx.textBaseline = 'top';
  ctx.fillStyle = '#dce3ec';
  ctx.font = `600 21px ${FONT_STACK}`;
  ctx.fillText(`“${verdict.comment}”`, POSTER_W / 2, alphaPillY + 46, POSTER_W - padX * 2 - 40);
  ctx.restore();

  cursorY += pkH + 18;

  // 7. 2x2 Compact Stats Grid
  const gap = 16;
  const cellW = (POSTER_W - padX * 2 - gap) / 2;
  const cellH = 98;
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
    roundRectPath(ctx, sx, sy, cellW, cellH, 18);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.032)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.065)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#788290';
    ctx.font = `600 19px ${FONT_STACK}`;
    ctx.fillText(st.label, sx + 22, sy + 14);

    ctx.fillStyle = st.color;
    ctx.font = `800 30px ${FONT_STACK}`;
    ctx.fillText(st.value, sx + 22, sy + 46, cellW - 44);
    ctx.restore();
  });

  cursorY += cellH * 2 + gap * 2;

  // 8. Reality Friction & Slippage Bill Strip
  const dragH = 98;
  const dragVal = summary.totalRealityDrag ?? 0;
  const frictionVal = summary.totalFrictionCost ?? 0;
  const slippageVal = summary.totalSlippageCost ?? 0;
  ctx.save();
  roundRectPath(ctx, padX, cursorY, POSTER_W - padX * 2, dragH, 18);
  ctx.fillStyle = 'rgba(245, 166, 35, 0.08)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(245, 166, 35, 0.28)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#c4a66a';
  ctx.font = `600 20px ${FONT_STACK}`;
  ctx.fillText('真实盘口摩擦与滑点账单', padX + 24, cursorY + 15);

  ctx.fillStyle = dragVal > 0 ? '#f5b841' : '#8b95a3';
  ctx.font = `800 30px ${FONT_STACK}`;
  ctx.fillText(dragVal > 0 ? `-${formatYuan(dragVal)}` : '¥0', padX + 24, cursorY + 46);

  ctx.textAlign = 'right';
  const rightHighlight = summary.pinbarLiquidated
    ? '📌 插针定点爆破'
    : summary.overnightLiquidated
      ? '💥 跳空穿仓爆仓'
      : `手续费 ${formatYuan(frictionVal)} · 滑点 ${formatYuan(slippageVal)}`;
  ctx.fillStyle = '#dce3ec';
  ctx.font = `700 21px ${FONT_STACK}`;
  ctx.fillText(rightHighlight, POSTER_W - padX - 24, cursorY + 22);

  const subDetail =
    summary.overnightTradesCount > 0
      ? `遭遇跳空 ${summary.overnightTradesCount} 次 · 净影响 ${formatSignedYuan(summary.overnightNetPnl)}`
      : summary.limitDownTrapCount > 0
        ? `遭遇跌停排队 ${summary.limitDownTrapCount} 次`
        : '0.25% 买卖摩擦 · 0.9s 锁仓 · 真实撮合滑点';
  ctx.fillStyle = '#8b95a3';
  ctx.font = `500 19px ${FONT_STACK}`;
  ctx.fillText(subDetail, POSTER_W - padX - 24, cursorY + 54);
  ctx.restore();

  // 9. Footer CTA
  const footerY = POSTER_H - 116;
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, footerY - 22);
  ctx.lineTo(POSTER_W - padX, footerY - 22);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#7c8694';
  ctx.font = `500 22px ${FONT_STACK}`;
  ctx.fillText(
    options?.footerTagline ?? '真实历史原生日K盲测 · 你能跑赢开局躺平死拿吗？',
    POSTER_W / 2,
    footerY - 4,
  );

  ctx.fillStyle = '#f2c94c';
  ctx.font = `700 28px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.fillText(options?.footerUrl ?? 'gnailz.github.io/hold-all-in', POSTER_W / 2, footerY + 30);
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

  // Gap markers (scripted overnight dividers or native real gaps)
  const visibleGaps = (overnightGaps ?? []).filter(
    (g) => g.candleIndex >= firstIdx && g.candleIndex <= lastIdx,
  );
  // Limit real gap text labels to top 4 biggest gaps to avoid poster clutter
  const topRealGapIds = new Set(
    [...visibleGaps]
      .filter((g) => g.isRealGap)
      .sort((a, b) => Math.abs(b.gapPct) - Math.abs(a.gapPct))
      .slice(0, 4)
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
      ctx.fillStyle = isUp ? 'rgba(239, 86, 86, 0.25)' : 'rgba(80, 200, 150, 0.25)';
      ctx.fillRect(gx - 3, Math.min(yPrev, yOpen), 6, Math.max(3, Math.abs(yOpen - yPrev)));
      if (topRealGapIds.has(g.candleIndex) && gx - lastRealGapLabelX >= 68) {
        lastRealGapLabelX = gx;
        ctx.fillStyle = isUp ? '#ff9b95' : '#85ecc0';
        ctx.font = `700 14px ${FONT_STACK}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(formatSignedPct(g.gapPct), gx, y + 4);
      }
    } else {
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
    }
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
    const color = isUp ? 'rgba(239, 86, 86, 0.58)' : 'rgba(80, 200, 150, 0.58)';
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

  // Close curve (breaks across gaps)
  ctx.save();
  ctx.beginPath();
  candles.forEach((c, i) => {
    const cx = toX(c.index);
    const cy = toY(c.close);
    if (i === 0 || c.isGapOpen) ctx.moveTo(cx, cy);
    else ctx.lineTo(cx, cy);
  });
  ctx.strokeStyle = 'rgba(238, 242, 246, 0.78)';
  ctx.lineWidth = 2.4;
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
    ctx.arc(mx, my, 11.5, 0, Math.PI * 2);
    if (m.type === 'B') {
      ctx.fillStyle = '#f2c94c';
    } else if (m.isLiquidation) {
      ctx.fillStyle = '#ff3b5c';
    } else {
      ctx.fillStyle = (m.returnPct ?? 0) >= 0 ? '#ef5656' : '#50c896';
    }
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = '#07090b';
    ctx.stroke();

    ctx.fillStyle = m.type === 'B' ? '#0c0e11' : '#ffffff';
    ctx.font = `800 13.5px ${FONT_STACK}`;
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
 * Builds concise plain-text battle report for clipboard sharing.
 */
export function buildShareText(summary: RoundSummary): string {
  const verdict = getBuyHoldVerdict(summary);
  const modeHeader =
    summary.playMode === 'daily-real' && summary.dailyDate
      ? `【满仓拿住！每日真盘 #${summary.dailyDate}】`
      : summary.playMode === 'real'
        ? '【满仓拿住！真实K线盲测】'
        : '【满仓拿住！真实盘口挑战】';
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
    ? `💥 强平爆仓归零！称号「${summary.personaTitle}」`
    : `最终资产 ${formatYuan(summary.finalEquity)} · 称号「${summary.personaTitle}」· 跑赢 ${summary.beatPct}% 散户`;

  return `${modeHeader}\n${revealLine}${bhLine}${status}${levLine}${dragLine}\n来盲测真实历史日K：https://gnailz.github.io/hold-all-in/`;
}
