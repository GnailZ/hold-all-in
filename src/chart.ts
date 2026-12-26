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
  bg: '#07090b',
  red: '#ef5656',
  redBright: '#ff645c',
  green: '#50c896',
  greenBright: '#5cdba5',
  gold: '#f2c94c',
  amber: '#f5a623',
  crimson: '#ff3b5c',
  magenta: '#ff4d94',
  white: '#eef2f6',
  muted: '#6e7681',
  axisText: '#555d68',
  grid: 'rgba(255, 255, 255, 0.035)',
  zeroLine: 'rgba(255, 255, 255, 0.09)',
  gapLine: 'rgba(165, 190, 232, 0.28)',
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

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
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

    // 1b. Subtle vertical shock beam on breaking news impact
    if (state.newsImpactFlash > 0.01) {
      ctx.save();
      const grad = ctx.createLinearGradient(headX - 24, 0, headX + 24, 0);
      grad.addColorStop(0, 'rgba(242, 201, 76, 0)');
      grad.addColorStop(0.5, `rgba(242, 201, 76, ${(state.newsImpactFlash * 0.2).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(242, 201, 76, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(headX - 24, padTop, 48, chartHeight);
      ctx.restore();
    }

    // 2. Volume bars along bottom
    const volBaseY = h - 18;
    const volMaxH = Math.min(46, chartHeight * 0.14);
    for (const c of visible) {
      const isLive = c === state.currentCandle;
      const cx = isLive ? headX : indexToX(c.index);
      if (cx < -10 || cx > headX + 4) continue;
      const isUp = c.close >= c.open;
      const barH = Math.max(2, c.volume * volMaxH);
      ctx.fillStyle = isUp ? 'rgba(239, 86, 86, 0.22)' : 'rgba(80, 200, 150, 0.22)';
      const barW = Math.max(2.2, stepX * 0.44);
      ctx.fillRect(cx - barW / 2, volBaseY - barH, barW, barH);
    }

    // 3. Candlesticks (with slightly crisper lower wick emphasis on Pin Bar washouts)
    const bodyW = Math.max(2.4, Math.min(4.2, stepX * 0.46));
    for (const c of visible) {
      const isLive = c === state.currentCandle;
      const cx = isLive ? headX : indexToX(c.index);
      if (cx < -12 || cx > headX + 4) continue;

      const isUp = c.close >= c.open;
      const yOpen = priceToY(c.open);
      const yClose = priceToY(c.close);
      const yHigh = priceToY(c.high);
      const yLow = priceToY(c.low);

      const alpha = isLive ? 0.68 : c.isPinbar ? 0.62 : 0.42;
      const color = isUp ? `rgba(239, 86, 86, ${alpha})` : `rgba(80, 200, 150, ${alpha})`;
      ctx.strokeStyle = c.isPinbar ? 'rgba(242, 201, 76, 0.72)' : color;
      ctx.fillStyle = color;
      ctx.lineWidth = c.isPinbar ? 1.35 : 1;

      ctx.beginPath();
      ctx.moveTo(cx, yHigh);
      ctx.lineTo(cx, yLow);
      ctx.stroke();

      const topY = Math.min(yOpen, yClose);
      const bodyH = Math.max(1.4, Math.abs(yClose - yOpen));
      ctx.fillRect(cx - bodyW / 2, topY, bodyW, bodyH);
    }

    // 4. Historical close line (breaks cleanly across overnight gaps!)
    if (visible.length >= 2) {
      ctx.save();
      ctx.strokeStyle = 'rgba(218, 224, 232, 0.36)';
      ctx.lineWidth = 1.4;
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

    // 5. Active position highlight + Leverage Liquidation Line (⚠ 强平线)
    if (state.position) {
      const pos = state.position;
      const buyCoord = pos.buyIndex + pos.buyProgress;
      const buyX = indexToX(buyCoord);
      const buyY = priceToY(pos.buyPrice);
      const isProfit = pos.liveEquity >= pos.buyEquity;
      const activeColor =
        pos.pendingSell?.mode === 'limit_down'
          ? COLORS.crimson
          : pos.leverage === 5
            ? isProfit
              ? COLORS.magenta
              : COLORS.crimson
            : pos.leverage === 3
              ? isProfit
                ? COLORS.amber
                : COLORS.green
              : isProfit
                ? COLORS.red
                : COLORS.green;
      const glowColor =
        pos.pendingSell?.mode === 'limit_down'
          ? 'rgba(255, 59, 92, 0.42)'
          : pos.leverage === 5
            ? 'rgba(255, 59, 120, 0.38)'
            : pos.leverage === 3
              ? 'rgba(245, 166, 35, 0.34)'
              : isProfit
                ? 'rgba(239, 86, 86, 0.32)'
                : 'rgba(80, 200, 150, 0.30)';

      // Dashed cost baseline
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = isProfit ? 'rgba(242, 201, 76, 0.42)' : 'rgba(80, 200, 150, 0.38)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.max(0, buyX), buyY);
      ctx.lineTo(headX, buyY);
      ctx.stroke();
      ctx.restore();

      // Glowing trajectory from buy to head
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
        grad.addColorStop(0, isProfit ? 'rgba(239, 86, 86, 0.16)' : 'rgba(80, 200, 150, 0.04)');
        grad.addColorStop(1, isProfit ? 'rgba(239, 86, 86, 0.02)' : 'rgba(80, 200, 150, 0.16)');
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.restore();

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.strokeStyle = glowColor;
        ctx.lineWidth = pos.leverage === 5 ? 8 : 6.5;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();

        ctx.strokeStyle = activeColor;
        ctx.lineWidth = pos.leverage === 5 ? 2.8 : 2.4;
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
      ctx.setLineDash([4, 4]);
      const isEscaping = headPrice < ps.sellPrice;
      ctx.strokeStyle = isEscaping ? 'rgba(239, 86, 86, 0.42)' : 'rgba(80, 200, 150, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.max(0, sellX), sellY);
      ctx.lineTo(headX + 26, sellY);
      ctx.stroke();
      ctx.restore();

      if (Math.abs(headY - sellY) > 6) {
        ctx.save();
        ctx.strokeStyle = isEscaping ? 'rgba(239, 86, 86, 0.25)' : 'rgba(80, 200, 150, 0.22)';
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
        ctx.strokeStyle = 'rgba(240, 244, 250, 0.88)';
        ctx.lineWidth = 2;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.restore();
      }
    }

    // 7. Draw B / S trade markers
    for (const m of state.markers) {
      const mx = indexToX(m.candleIndex + m.progress);
      if (mx < -24 || mx > headX + 8) continue;
      const my = priceToY(m.price);

      if (m.type === 'B') {
        ctx.save();
        ctx.beginPath();
        ctx.arc(mx, my, 7.2, 0, Math.PI * 2);
        ctx.fillStyle = COLORS.gold;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(7, 9, 11, 0.85)';
        ctx.stroke();

        ctx.fillStyle = '#0c0e11';
        ctx.font = '700 9.5px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('B', mx, my + 0.5);
        ctx.restore();
      } else {
        const ret = m.returnPct ?? 0;
        const isWin = ret >= 0;
        const badgeColor = m.isLiquidation ? COLORS.crimson : isWin ? COLORS.red : COLORS.green;

        ctx.save();
        ctx.beginPath();
        ctx.arc(mx, my, m.isLiquidation ? 8.5 : 7.2, 0, Math.PI * 2);
        ctx.fillStyle = badgeColor;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = 'rgba(7, 9, 11, 0.9)';
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = '700 9.5px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(m.isLiquidation ? '!' : 'S', mx, my + 0.5);

        const pctLabel = m.isLiquidation ? '爆仓 -100%' : formatSignedPct(ret);
        ctx.font = '700 10.5px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = badgeColor;
        ctx.fillText(pctLabel, mx - 11, my);
        ctx.restore();
      }
    }

    // 8. Pulsing current price dot
    const dotColor = state.position
      ? state.position.pendingSell?.mode === 'limit_down'
        ? COLORS.crimson
        : state.position.leverage === 5
          ? COLORS.magenta
          : state.position.leverage === 3
            ? COLORS.amber
            : headPrice >= state.position.buyPrice
              ? COLORS.redBright
              : COLORS.greenBright
      : COLORS.white;

    const pulseSpeed = state.position?.leverage === 5 ? 650 : state.position?.leverage === 3 ? 920 : 1300;
    const pulsePhase = (state.nowMs % pulseSpeed) / pulseSpeed;
    const pulseRadius = 5 + pulsePhase * (state.position?.leverage === 5 ? 18 : 13);
    const pulseAlpha = (1 - pulsePhase) * (state.position?.leverage === 5 ? 0.65 : 0.45);

    ctx.save();
    ctx.beginPath();
    ctx.arc(headX, headY, pulseRadius, 0, Math.PI * 2);
    ctx.strokeStyle = dotColor;
    ctx.globalAlpha = pulseAlpha;
    ctx.lineWidth = state.position?.leverage === 5 ? 2.2 : 1.6;
    ctx.stroke();

    ctx.globalAlpha = 0.25;
    ctx.beginPath();
    ctx.arc(headX, headY, 8.5, 0, Math.PI * 2);
    ctx.fillStyle = dotColor;
    ctx.fill();

    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(headX, headY, 4.2, 0, Math.PI * 2);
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
      if (gx < -60 || gx > canvasW - 36) continue;

      const isUp = gap.gapPct >= 0;
      const yPrev = priceToY(gap.prevClose);
      const yOpen = priceToY(gap.openPrice);

      ctx.save();
      if (gap.isRealGap) {
        // Native real historical gap band + crisp inline gap pill
        const bandTop = Math.min(yPrev, yOpen);
        const bandH = Math.max(2.5, Math.abs(yOpen - yPrev));
        ctx.fillStyle = isUp ? 'rgba(239, 86, 86, 0.22)' : 'rgba(80, 200, 150, 0.22)';
        ctx.fillRect(gx - 3.5, bandTop, 7, bandH);
        ctx.strokeStyle = isUp ? 'rgba(255, 110, 102, 0.52)' : 'rgba(92, 219, 165, 0.52)';
        ctx.lineWidth = 1;
        ctx.strokeRect(gx - 3.5, bandTop, 7, bandH);

        // Compact gap badge positioned near the gap (avoiding top clutter)
        const label = isUp
          ? `跳空 +${(gap.gapPct * 100).toFixed(1)}%`
          : `低开 ${(gap.gapPct * 100).toFixed(1)}%`;
        ctx.font = '700 9.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        const tw = ctx.measureText(label).width;
        const pillW = tw + 10;
        const pillH = 16;
        const clampedX = Math.max(8, Math.min(canvasW - 52 - pillW, gx - pillW / 2));
        const rawPillY = isUp ? bandTop - pillH - 4 : bandTop + bandH + 4;
        const pillY = Math.max(topY - 6, Math.min(bottomY - pillH - 4, rawPillY));

        roundRectPath(ctx, clampedX, pillY, pillW, pillH, 5);
        ctx.fillStyle = isUp ? 'rgba(239, 86, 86, 0.24)' : 'rgba(80, 200, 150, 0.24)';
        ctx.fill();
        ctx.strokeStyle = isUp ? 'rgba(255, 110, 102, 0.55)' : 'rgba(92, 219, 165, 0.55)';
        ctx.lineWidth = 0.9;
        ctx.stroke();

        ctx.fillStyle = isUp ? '#ffa49e' : '#8ef0c7';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, clampedX + pillW / 2, pillY + pillH / 2 + 0.5);
      } else {
        // Scripted 4-day overnight vertical dashed divider
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = COLORS.gapLine;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(gx, topY - 10);
        ctx.lineTo(gx, bottomY);
        ctx.stroke();

        // Highlighted gap jump band between prevClose and openPrice
        ctx.setLineDash([]);
        const bandTop = Math.min(yPrev, yOpen);
        const bandH = Math.max(2, Math.abs(yOpen - yPrev));
        ctx.fillStyle = isUp ? 'rgba(239, 86, 86, 0.14)' : 'rgba(80, 200, 150, 0.14)';
        ctx.fillRect(gx - 3, bandTop, 6, bandH);

        // Pill tag: Day 2 跳空 +9.2% / Day 2 低开 -10.4%
        const label = isUp
          ? `Day ${gap.day} 跳空 +${(gap.gapPct * 100).toFixed(1)}%`
          : `Day ${gap.day} 低开 ${(gap.gapPct * 100).toFixed(1)}%`;
        ctx.font = '700 10px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        const tw = ctx.measureText(label).width;
        const pillW = tw + 12;
        const pillH = 18;
        const clampedX = Math.max(8, Math.min(canvasW - 50 - pillW, gx - pillW / 2));
        const pillY = topY - 12;

        roundRectPath(ctx, clampedX, pillY, pillW, pillH, 6);
        ctx.fillStyle = isUp ? 'rgba(239, 86, 86, 0.22)' : 'rgba(80, 200, 150, 0.22)';
        ctx.fill();
        ctx.strokeStyle = isUp ? 'rgba(255, 110, 102, 0.5)' : 'rgba(92, 219, 165, 0.5)';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = isUp ? '#ff9690' : '#85ecc0';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, clampedX + pillW / 2, pillY + pillH / 2 + 0.5);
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
    const dangerPulse = distPct < 0.08 ? 0.68 + 0.32 * Math.sin(nowMs / 110) : 0.85;

    ctx.save();
    if (!isOffBottom && bottomY > clampedY) {
      const dangerGrad = ctx.createLinearGradient(0, clampedY, 0, Math.min(bottomY, clampedY + 46));
      dangerGrad.addColorStop(0, `rgba(255, 59, 92, ${(0.18 * dangerPulse).toFixed(3)})`);
      dangerGrad.addColorStop(1, 'rgba(255, 59, 92, 0)');
      ctx.fillStyle = dangerGrad;
      ctx.fillRect(0, clampedY, w, Math.min(46, bottomY - clampedY));
    }

    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = `rgba(255, 59, 92, ${dangerPulse.toFixed(3)})`;
    ctx.lineWidth = distPct < 0.08 ? 2 : 1.5;
    ctx.beginPath();
    ctx.moveTo(0, clampedY);
    ctx.lineTo(w - 86, clampedY);
    ctx.stroke();

    ctx.setLineDash([]);
    const label = isOffBottom ? `↓ ⚠ 强平线` : `⚠ 强平线`;
    ctx.font = '700 10.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    const textW = ctx.measureText(label).width;
    const pillW = textW + 14;
    const pillH = 20;
    const pillX = w - pillW - 8;
    const pillY = clampedY - pillH / 2;

    roundRectPath(ctx, pillX, pillY, pillW, pillH, 6);
    ctx.fillStyle = `rgba(255, 45, 85, ${(0.88 * dangerPulse).toFixed(3)})`;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 190, 200, 0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, pillX + pillW / 2, clampedY + 0.5);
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
      ctx.fillStyle = isZero ? '#7c8591' : COLORS.axisText;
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

      // Status chip above PnL: limit-down / matching / lock / leverage
      if (pos.pendingSell?.mode === 'limit_down') {
        ctx.font = '800 10.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        ctx.fillStyle = COLORS.crimson;
        ctx.fillText('⚠ 跌停排队中', x, clampedY - 22, maxLabelWidth);
      } else if (pos.pendingSell) {
        ctx.font = '800 10.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        ctx.fillStyle = COLORS.gold;
        ctx.fillText('撮合卖出中...', x, clampedY - 22, maxLabelWidth);
      } else if (pos.leverage > 1) {
        const is5x = pos.leverage === 5;
        const levText = is5x ? '5x ⚡ 狂暴' : '3x 🔥 杠杆';
        ctx.font = '800 10.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        ctx.fillStyle = is5x ? COLORS.magenta : COLORS.amber;
        ctx.fillText(levText, x, clampedY - 22, maxLabelWidth);
      }

      const mainText = formatSignedYuan(totalPnl);
      ctx.font = '700 20px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
      ctx.fillStyle = mainColor;
      ctx.fillText(mainText, x, clampedY - 3, maxLabelWidth);

      ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      ctx.fillStyle = '#8b949e';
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
