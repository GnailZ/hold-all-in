import { platform, type Canvas2DLike } from './platform';
import type {
  ActivePosition,
  Candle,
  OvernightGapMarker,
  PostSellTracker,
  TradeMarker,
} from './types';

export interface ChartRenderState {
  candles: Candle[];
  currentCandle: Candle;
  candleProgress: number;
  basePrice: number;
  position: ActivePosition | null;
  postSell: PostSellTracker | null;
  markers: TradeMarker[];
  overnightGaps: OvernightGapMarker[];
  currentEquity: number;
  initialEquity: number;
  mode: 'demo' | 'playing' | 'ended';
  nowMs: number;
  newsImpactFlash: number; // [0, 1] subtle vertical pulse on news hit
}

interface InlineFloatText {
  text: string;
  color: string;
  createdAt: number;
  duration: number;
  price: number;
  offsetX: number;
}

const COLORS = {
  bg: '#080A0C',
  red: '#E05A5A',
  redBright: '#EE6B6B',
  green: '#4DBE94',
  greenBright: '#60CFA4',
  gold: '#D8B86A',
  white: '#ECEFF2',
  muted: '#7E8690',
  axisText: '#4B525B',
  grid: 'rgba(255, 255, 255, 0.025)',
  zeroLine: 'rgba(255, 255, 255, 0.08)',
  gapLine: 'rgba(255, 255, 255, 0.14)',
};

function formatSignedYuan(val: number): string {
  const abs = Math.round(Math.abs(val));
  const formatted = abs.toLocaleString('en-US');
  return val >= 0 ? `+¥${formatted}` : `-¥${formatted}`;
}

function formatSignedPct(val: number): string {
  const pct = val * 100;
  const sign = pct >= 0 ? '+' : '';
  return `${sign}${pct.toFixed(1)}%`;
}

/**
 * High-DPR 60fps Canvas 2D K-Line & Telemetry Renderer (v3: Overnight Gaps, Pinbars & Liquidation Line)
 */
export class KLineChart {
  private canvas: Canvas2DLike;
  private ctx: CanvasRenderingContext2D;
  private offsetX = 0;
  private offsetY = 0;
  private width = 390;
  private height = 520;
  private dpr = 1;
  private managed = false;

  private viewMinPct = -0.35;
  private viewMaxPct = 0.25;
  private axisInitialized = false;

  private inlineFloats: InlineFloatText[] = [];

  constructor(canvas: Canvas2DLike, opts?: { managed?: boolean }) {
    this.canvas = canvas;
    this.managed = Boolean(opts?.managed);
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context');
    }
    this.ctx = ctx;
    if (!this.managed) {
      this.resize();
    }
  }

  public setViewport(x: number, y: number, width: number, height: number, dpr: number): void {
    this.offsetX = x;
    this.offsetY = y;
    this.width = Math.max(180, width);
    this.height = Math.max(180, height);
    this.dpr = Math.max(1, dpr);
  }

  public resize(): void {
    if (this.managed) return;
    const measured = platform.measureCanvasContainer(this.canvas);
    if (!measured) return;
    this.width = measured.width;
    this.height = measured.height;
    this.dpr = platform.getDevicePixelRatio();

    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    if (this.canvas.style) {
      this.canvas.style.width = `${this.width}px`;
      this.canvas.style.height = `${this.height}px`;
    }
  }

  public resetAxis(): void {
    this.axisInitialized = false;
    this.inlineFloats = [];
  }

  public pushInlineFloat(text: string, color: 'red' | 'green' | 'gold', price: number): void {
    const hex = color === 'red' ? COLORS.redBright : color === 'green' ? COLORS.greenBright : COLORS.gold;
    const now = platform.now();
    const recentCount = this.inlineFloats.filter((f) => now - f.createdAt < 750).length;
    this.inlineFloats.push({
      text,
      color: hex,
      createdAt: now,
      duration: 1850,
      price,
      offsetX: recentCount * 22,
    });
    if (this.inlineFloats.length > 10) {
      this.inlineFloats.shift();
    }
  }

  public render(state: ChartRenderState, dt: number): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    ctx.save();
    if (this.managed) {
      ctx.setTransform(this.dpr, 0, 0, this.dpr, this.offsetX * this.dpr, this.offsetY * this.dpr);
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.clip();
    } else {
      ctx.scale(this.dpr, this.dpr);
      ctx.clearRect(0, 0, w, h);
    }

    const padTop = 58;
    const padBottom = 56;
    const chartHeight = Math.max(120, h - padTop - padBottom);
    const headX = Math.round(w * 0.57);
    const stepX = Math.max(6.2, Math.min(8.4, w / 54));
    const rightAxisX = w - 10;

    const headCandleIdx = state.currentCandle.index + state.candleProgress;
    const indexToX = (idx: number) => headX - (headCandleIdx - idx) * stepX;

    const minVisibleIdx = headCandleIdx - (headX + 24) / stepX;
    const visible: Candle[] = [];
    for (let i = state.candles.length - 1; i >= 0; i--) {
      const c = state.candles[i];
      if (c.index < minVisibleIdx) break;
      visible.push(c);
    }
    visible.reverse();
    visible.push(state.currentCandle);

    const toPct = (price: number) => (price - state.basePrice) / state.basePrice;
    let rawMin = Infinity;
    let rawMax = -Infinity;
    for (const c of visible) {
      const lo = toPct(c.low);
      const hi = toPct(c.high);
      if (lo < rawMin) rawMin = lo;
      if (hi > rawMax) rawMax = hi;
    }
    if (state.position) {
      const bp = toPct(state.position.buyPrice);
      rawMin = Math.min(rawMin, bp);
      rawMax = Math.max(rawMax, bp);
      if (state.position.liquidationPrice !== null && state.position.leverage > 1) {
        const liqPct = toPct(state.position.liquidationPrice);
        const headPct = toPct(state.currentCandle.close);
        if (headPct - liqPct <= 0.65) {
          rawMin = Math.min(rawMin, liqPct - 0.04);
        }
      }
    }
    if (state.postSell) {
      const sp = toPct(state.postSell.sellPrice);
      rawMin = Math.min(rawMin, sp);
      rawMax = Math.max(rawMax, sp);
    }

    if (!Number.isFinite(rawMin) || !Number.isFinite(rawMax)) {
      rawMin = -0.2;
      rawMax = 0.2;
    }

    const span = Math.max(0.32, rawMax - rawMin);
    const targetMin = rawMin - span * 0.2;
    const targetMax = rawMax + span * 0.22;

    if (!this.axisInitialized) {
      this.viewMinPct = targetMin;
      this.viewMaxPct = targetMax;
      this.axisInitialized = true;
    } else {
      const smooth = 1 - Math.exp(-6.5 * Math.min(0.05, dt));
      this.viewMinPct += (targetMin - this.viewMinPct) * smooth;
      this.viewMaxPct += (targetMax - this.viewMaxPct) * smooth;
    }

    const pctSpan = Math.max(0.15, this.viewMaxPct - this.viewMinPct);
    const pctToY = (pct: number) => padTop + ((this.viewMaxPct - pct) / pctSpan) * chartHeight;
    const priceToY = (price: number) => pctToY(toPct(price));

    // 1. Horizontal grid & Y-axis labels
    this.drawGridAndAxis(ctx, w, rightAxisX, padTop, padTop + chartHeight, pctToY, pctSpan);

    // 1a. Overnight Gap vertical dashed dividers + labels (Day 2 跳空 +9.2% / Day 2 低开 -10.4%)
    this.drawOvernightGaps(
      ctx,
      state.overnightGaps,
      indexToX,
      priceToY,
      stepX,
      padTop,
      padTop + chartHeight,
      w,
    );

    // 1b. Subtle vertical hairline flash on breaking news impact
    if (state.newsImpactFlash > 0.01) {
      ctx.save();
      ctx.strokeStyle = `rgba(216, 184, 106, ${(state.newsImpactFlash * 0.22).toFixed(3)})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(headX, padTop);
      ctx.lineTo(headX, padTop + chartHeight);
      ctx.stroke();
      ctx.restore();
    }

    // 2. Restrained volume bars along bottom (<= 10% chart height, very low opacity)
    const volBaseY = h - 14;
    const volMaxH = Math.min(30, chartHeight * 0.095);
    for (const c of visible) {
      const isLive = c === state.currentCandle;
      const cx = isLive ? headX : indexToX(c.index);
      if (cx < -10 || cx > headX + 4) continue;
      const isUp = c.close >= c.open;
      const barH = Math.max(1.5, c.volume * volMaxH);
      ctx.fillStyle = isUp ? 'rgba(224, 90, 90, 0.12)' : 'rgba(77, 190, 148, 0.12)';
      const barW = Math.max(2, stepX * 0.4);
      ctx.fillRect(cx - barW / 2, volBaseY - barH, barW, barH);
    }

    // 3. Sharp matte candlesticks
    const bodyW = Math.max(2.2, Math.min(3.8, stepX * 0.44));
    for (const c of visible) {
      const isLive = c === state.currentCandle;
      const cx = isLive ? headX : indexToX(c.index);
      if (cx < -12 || cx > headX + 4) continue;

      const isUp = c.close >= c.open;
      const yOpen = priceToY(c.open);
      const yClose = priceToY(c.close);
      const yHigh = priceToY(c.high);
      const yLow = priceToY(c.low);

      const alpha = isLive ? 0.72 : c.isPinbar ? 0.62 : 0.44;
      const color = isUp ? `rgba(224, 90, 90, ${alpha})` : `rgba(77, 190, 148, ${alpha})`;
      ctx.strokeStyle = c.isPinbar ? 'rgba(216, 184, 106, 0.68)' : color;
      ctx.fillStyle = color;
      ctx.lineWidth = 1;

      ctx.beginPath();
      ctx.moveTo(cx, yHigh);
      ctx.lineTo(cx, yLow);
      ctx.stroke();

      const topY = Math.min(yOpen, yClose);
      const bodyH = Math.max(1.2, Math.abs(yClose - yOpen));
      ctx.fillRect(cx - bodyW / 2, topY, bodyW, bodyH);
    }

    // 4. Historical close line (sharp 1.5px, breaks cleanly across gaps)
    if (visible.length >= 2) {
      ctx.save();
      ctx.strokeStyle = 'rgba(236, 239, 242, 0.30)';
      ctx.lineWidth = 1.5;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      visible.forEach((c, i) => {
        const x = c === state.currentCandle ? headX : indexToX(c.index);
        const y = priceToY(c.close);
        if (i === 0 || c.isGapOpen) {
          ctx.moveTo(x, y);
        } else {
          ctx.lineTo(x, y);
        }
      });
      ctx.stroke();
      ctx.restore();
    }

    const headPrice = state.currentCandle.close;
    const headY = priceToY(headPrice);

    // 5. Active position highlight + minimal Liquidation Line
    if (state.position) {
      const pos = state.position;
      const buyCoord = pos.buyIndex + pos.buyProgress;
      const buyX = indexToX(buyCoord);
      const buyY = priceToY(pos.buyPrice);
      const isProfit = pos.liveEquity >= pos.buyEquity;
      const activeColor =
        pos.pendingSell?.mode === 'limit_down'
          ? COLORS.red
          : isProfit
            ? COLORS.red
            : COLORS.green;

      // Subtle dashed cost baseline
      ctx.save();
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = isProfit ? 'rgba(216, 184, 106, 0.34)' : 'rgba(77, 190, 148, 0.30)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.max(0, buyX), buyY);
      ctx.lineTo(headX, buyY);
      ctx.stroke();
      ctx.restore();

      // Clean matte trajectory from buy to head (no heavy neon halo)
      const pts: Array<{ x: number; y: number }> = [{ x: buyX, y: buyY }];
      for (const c of visible) {
        if (c === state.currentCandle) continue;
        if (c.index > pos.buyIndex) {
          pts.push({ x: indexToX(c.index), y: priceToY(c.close) });
        }
      }
      pts.push({ x: headX, y: headY });

      if (pts.length >= 2) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.lineTo(headX, buyY);
        ctx.lineTo(pts[0].x, buyY);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, Math.min(headY, buyY), 0, Math.max(headY, buyY) + 1);
        grad.addColorStop(0, isProfit ? 'rgba(224, 90, 90, 0.10)' : 'rgba(77, 190, 148, 0.02)');
        grad.addColorStop(1, isProfit ? 'rgba(224, 90, 90, 0.01)' : 'rgba(77, 190, 148, 0.10)');
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.restore();

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.strokeStyle = activeColor;
        ctx.lineWidth = pos.leverage > 1 ? 2.2 : 1.9;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.restore();
      }

      if (pos.leverage > 1 && pos.liquidationPrice !== null) {
        this.drawLiquidationLine(
          ctx,
          w,
          padTop,
          padTop + chartHeight,
          priceToY(pos.liquidationPrice),
          headPrice,
          pos.liquidationPrice,
          state.nowMs,
        );
      }
    } else if (state.postSell) {
      const ps = state.postSell;
      const sellCoord = ps.sellIndex + ps.sellProgress;
      const sellX = indexToX(sellCoord);
      const sellY = priceToY(ps.sellPrice);

      ctx.save();
      ctx.setLineDash([3, 4]);
      const isEscaping = headPrice < ps.sellPrice;
      ctx.strokeStyle = isEscaping ? 'rgba(224, 90, 90, 0.36)' : 'rgba(77, 190, 148, 0.30)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.max(0, sellX), sellY);
      ctx.lineTo(headX + 22, sellY);
      ctx.stroke();
      ctx.restore();

      if (Math.abs(headY - sellY) > 6) {
        ctx.save();
        ctx.strokeStyle = isEscaping ? 'rgba(224, 90, 90, 0.22)' : 'rgba(77, 190, 148, 0.20)';
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(headX, sellY);
        ctx.lineTo(headX, headY);
        ctx.stroke();
        ctx.restore();
      }

      const pts: Array<{ x: number; y: number }> = [{ x: sellX, y: sellY }];
      for (const c of visible) {
        if (c === state.currentCandle) continue;
        if (c.index > ps.sellIndex) {
          pts.push({ x: indexToX(c.index), y: priceToY(c.close) });
        }
      }
      pts.push({ x: headX, y: headY });

      if (pts.length >= 2) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.strokeStyle = 'rgba(236, 239, 242, 0.78)';
        ctx.lineWidth = 1.7;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.restore();
      }
    }

    // 7. Draw B / S trade markers (minimal matte circles)
    for (const m of state.markers) {
      const mx = indexToX(m.candleIndex + m.progress);
      if (mx < -24 || mx > headX + 8) continue;
      const my = priceToY(m.price);

      if (m.type === 'B') {
        ctx.save();
        ctx.beginPath();
        ctx.arc(mx, my, 6.8, 0, Math.PI * 2);
        ctx.fillStyle = COLORS.gold;
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = COLORS.bg;
        ctx.stroke();

        ctx.fillStyle = '#080A0C';
        ctx.font = '700 9px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('B', mx, my + 0.5);
        ctx.restore();
      } else {
        const ret = m.returnPct ?? 0;
        const isWin = ret >= 0;
        const badgeColor = m.isLiquidation ? COLORS.red : isWin ? COLORS.red : COLORS.green;

        ctx.save();
        ctx.beginPath();
        ctx.arc(mx, my, m.isLiquidation ? 7.6 : 6.8, 0, Math.PI * 2);
        ctx.fillStyle = badgeColor;
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = COLORS.bg;
        ctx.stroke();

        ctx.fillStyle = '#080A0C';
        ctx.font = '700 9px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(m.isLiquidation ? '!' : 'S', mx, my + 0.5);

        const pctLabel = m.isLiquidation ? '爆仓' : formatSignedPct(ret);
        ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = badgeColor;
        ctx.fillText(pctLabel, mx - 10, my);
        ctx.restore();
      }
    }

    // 8. Solid endpoint dot + single restrained pulse ring
    const dotColor = state.position
      ? headPrice >= state.position.buyPrice
        ? COLORS.redBright
        : COLORS.greenBright
      : COLORS.white;

    const pulseSpeed = state.position?.leverage === 5 ? 900 : 1400;
    const pulsePhase = (state.nowMs % pulseSpeed) / pulseSpeed;
    const pulseRadius = 4.5 + pulsePhase * 11;
    const pulseAlpha = (1 - pulsePhase) * 0.34;

    ctx.save();
    ctx.beginPath();
    ctx.arc(headX, headY, pulseRadius, 0, Math.PI * 2);
    ctx.strokeStyle = dotColor;
    ctx.globalAlpha = pulseAlpha;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(headX, headY, 3.8, 0, Math.PI * 2);
    ctx.fillStyle = dotColor;
    ctx.fill();
    ctx.restore();

    // 9. Live Floating Readout
    this.drawHeadReadout(ctx, state, headX, headY, w, padTop, padTop + chartHeight);

    // 10. Inline floating milestone texts
    this.drawInlineFloats(ctx, state.nowMs, headX, priceToY);

    ctx.restore();
  }

  private drawOvernightGaps(
    ctx: CanvasRenderingContext2D,
    gaps: OvernightGapMarker[],
    indexToX: (idx: number) => number,
    priceToY: (p: number) => number,
    stepX: number,
    topY: number,
    bottomY: number,
    canvasW: number,
  ): void {
    if (gaps.length === 0) return;

    for (const gap of gaps) {
      const gx = indexToX(gap.candleIndex) - stepX * 0.5;
      if (gx < -60 || gx > canvasW - 44) continue;

      const isUp = gap.gapPct >= 0;
      const yPrev = priceToY(gap.prevClose);
      const yOpen = priceToY(gap.openPrice);

      ctx.save();
      if (gap.isRealGap) {
        // Minimal gap band + borderless micro-label
        const bandTop = Math.min(yPrev, yOpen);
        const bandH = Math.max(2, Math.abs(yOpen - yPrev));
        ctx.fillStyle = isUp ? 'rgba(224, 90, 90, 0.16)' : 'rgba(77, 190, 148, 0.16)';
        ctx.fillRect(gx - 2.5, bandTop, 5, bandH);

        const label = isUp
          ? `跳空 +${(gap.gapPct * 100).toFixed(1)}%`
          : `低开 ${(gap.gapPct * 100).toFixed(1)}%`;
        ctx.font = '500 9.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        const labelX = Math.max(28, Math.min(canvasW - 58, gx));
        const rawY = isUp ? bandTop - 10 : bandTop + bandH + 10;
        const labelY = Math.max(topY, Math.min(bottomY - 8, rawY));
        ctx.fillStyle = isUp ? 'rgba(238, 107, 107, 0.85)' : 'rgba(96, 207, 164, 0.85)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, labelX, labelY);
      } else {
        // Scripted 4-day overnight vertical dashed hairline + borderless text
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = COLORS.gapLine;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(gx, topY - 8);
        ctx.lineTo(gx, bottomY);
        ctx.stroke();

        ctx.setLineDash([]);
        const bandTop = Math.min(yPrev, yOpen);
        const bandH = Math.max(2, Math.abs(yOpen - yPrev));
        ctx.fillStyle = isUp ? 'rgba(224, 90, 90, 0.14)' : 'rgba(77, 190, 148, 0.14)';
        ctx.fillRect(gx - 2.5, bandTop, 5, bandH);

        const label = isUp
          ? `Day ${gap.day} +${(gap.gapPct * 100).toFixed(1)}%`
          : `Day ${gap.day} ${(gap.gapPct * 100).toFixed(1)}%`;
        ctx.font = '500 10px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        const labelX = Math.max(36, Math.min(canvasW - 56, gx));
        ctx.fillStyle = isUp ? 'rgba(238, 107, 107, 0.85)' : 'rgba(96, 207, 164, 0.85)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, labelX, topY - 12);
      }
      ctx.restore();
    }
  }

  private drawLiquidationLine(
    ctx: CanvasRenderingContext2D,
    w: number,
    topY: number,
    bottomY: number,
    rawLiqY: number,
    headPrice: number,
    liqPrice: number,
    nowMs: number,
  ): void {
    const clampedY = Math.max(topY + 14, Math.min(bottomY - 12, rawLiqY));
    const isOffBottom = rawLiqY > bottomY - 12;
    const distPct = headPrice > 0 ? Math.max(0, (headPrice - liqPrice) / headPrice) : 0;
    const dangerAlpha = distPct < 0.08 ? 0.65 + 0.35 * Math.sin(nowMs / 160) : 0.72;

    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = `rgba(224, 90, 90, ${dangerAlpha.toFixed(3)})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, clampedY);
    ctx.lineTo(w - 54, clampedY);
    ctx.stroke();

    ctx.setLineDash([]);
    const label = isOffBottom ? '↓ 强平线' : '强平线';
    ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    ctx.fillStyle = `rgba(238, 107, 107, ${Math.min(1, dangerAlpha + 0.15).toFixed(3)})`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, w - 10, clampedY + 0.5);
    ctx.restore();
  }

  private drawGridAndAxis(
    ctx: CanvasRenderingContext2D,
    w: number,
    rightAxisX: number,
    topY: number,
    bottomY: number,
    pctToY: (pct: number) => number,
    pctSpan: number,
  ): void {
    let step = 0.1;
    if (pctSpan > 1.8) step = 0.5;
    else if (pctSpan > 0.9) step = 0.25;
    else if (pctSpan > 0.55) step = 0.2;
    else if (pctSpan > 0.34) step = 0.1;
    else step = 0.05;

    const firstTick = Math.ceil(this.viewMinPct / step) * step;
    ctx.save();
    ctx.font = '500 10px -apple-system, BlinkMacSystemFont, "SF Pro Text", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    for (let pct = firstTick; pct <= this.viewMaxPct + 0.0001; pct += step) {
      const rounded = Math.round(pct * 1000) / 1000;
      const y = pctToY(rounded);
      if (y < topY - 8 || y > bottomY + 10) continue;

      const isZero = Math.abs(rounded) < 0.001;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w - 42, y);
      ctx.strokeStyle = isZero ? COLORS.zeroLine : COLORS.grid;
      ctx.lineWidth = 1;
      if (isZero) ctx.setLineDash([3, 4]);
      else ctx.setLineDash([]);
      ctx.stroke();

      const labelPct = Math.round(rounded * 100);
      const label = labelPct > 0 ? `+${labelPct}%` : `${labelPct}%`;
      ctx.fillStyle = isZero ? COLORS.muted : COLORS.axisText;
      ctx.fillText(label, rightAxisX, y);
    }
    ctx.restore();
  }

  private drawHeadReadout(
    ctx: CanvasRenderingContext2D,
    state: ChartRenderState,
    headX: number,
    headY: number,
    canvasW: number,
    topY: number,
    bottomY: number,
  ): void {
    const x = headX + 14;
    const clampedY = Math.max(topY + 26, Math.min(bottomY - 22, headY));
    const stockPct = (state.currentCandle.close - state.basePrice) / state.basePrice;

    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(7, 9, 11, 0.9)';
    ctx.shadowBlur = 8;

    const maxLabelWidth = Math.max(84, canvasW - x - 44);

    if (state.position) {
      const pos = state.position;
      const totalPnl = state.currentEquity - state.initialEquity;
      const isProfit = totalPnl >= 0;
      const mainColor = isProfit ? COLORS.redBright : COLORS.greenBright;

      // Borderless status micro-line above PnL
      if (pos.pendingSell?.mode === 'limit_down') {
        ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        ctx.fillStyle = COLORS.redBright;
        ctx.fillText('跌停排队中', x, clampedY - 22, maxLabelWidth);
      } else if (pos.pendingSell) {
        ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        ctx.fillStyle = COLORS.gold;
        ctx.fillText('撮合卖出中', x, clampedY - 22, maxLabelWidth);
      } else if (pos.leverage > 1) {
        ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        ctx.fillStyle = COLORS.gold;
        ctx.fillText(`${pos.leverage}x 杠杆`, x, clampedY - 22, maxLabelWidth);
      }

      const mainText = formatSignedYuan(totalPnl);
      ctx.font = '700 20px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
      ctx.fillStyle = mainColor;
      ctx.fillText(mainText, x, clampedY - 3, maxLabelWidth);

      ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      ctx.fillStyle = COLORS.muted;
      ctx.fillText(`股价 ${formatSignedPct(stockPct)}`, x, clampedY + 15, maxLabelWidth);
    } else if (state.postSell && state.mode === 'playing') {
      const ps = state.postSell;
      if (ps.currentEscapePct >= 0.015) {
        ctx.font = '700 11.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        ctx.fillStyle = COLORS.redBright;
        ctx.fillText(`逃顶 +${(ps.currentEscapePct * 100).toFixed(1)}%`, x, clampedY - 19, maxLabelWidth);
      } else if (ps.currentSoldEarlyPct >= 0.015) {
        ctx.font = '700 11.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        ctx.fillStyle = COLORS.greenBright;
        ctx.fillText(`卖飞 +${(ps.currentSoldEarlyPct * 100).toFixed(1)}%`, x, clampedY - 19, maxLabelWidth);
      }

      ctx.font = '700 16px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
      ctx.fillStyle = COLORS.white;
      ctx.fillText(formatSignedPct(stockPct), x, clampedY, maxLabelWidth);
    } else {
      ctx.font = '700 15px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
      ctx.fillStyle = COLORS.white;
      ctx.fillText(formatSignedPct(stockPct), x, clampedY, maxLabelWidth);
    }

    ctx.restore();
  }

  private drawInlineFloats(
    ctx: CanvasRenderingContext2D,
    nowMs: number,
    headX: number,
    priceToY: (p: number) => number,
  ): void {
    const next: InlineFloatText[] = [];
    for (const f of this.inlineFloats) {
      const age = nowMs - f.createdAt;
      if (age >= f.duration) continue;
      next.push(f);

      const t = age / f.duration;
      const alpha = t < 0.15 ? t / 0.15 : t > 0.7 ? (1 - t) / 0.3 : 1;
      const rise = t * 40;
      const y = Math.max(26, priceToY(f.price) - 56 - f.offsetX - rise);
      const x = headX + 14;

      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha * 0.88));
      ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = f.color;
      ctx.shadowColor = 'rgba(7, 9, 11, 0.9)';
      ctx.shadowBlur = 6;
      ctx.fillText(f.text, x, y);
      ctx.restore();
    }
    this.inlineFloats = next;
  }
}
