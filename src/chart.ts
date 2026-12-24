import type { ActivePosition, Candle, PostSellTracker, TradeMarker } from './types';

export interface ChartRenderState {
  candles: Candle[];
  currentCandle: Candle;
  candleProgress: number;
  basePrice: number;
  position: ActivePosition | null;
  postSell: PostSellTracker | null;
  markers: TradeMarker[];
  currentEquity: number;
  initialEquity: number;
  mode: 'demo' | 'playing' | 'ended';
  nowMs: number;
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
  white: '#eef2f6',
  muted: '#6e7681',
  axisText: '#555d68',
  grid: 'rgba(255, 255, 255, 0.035)',
  zeroLine: 'rgba(255, 255, 255, 0.09)',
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
 * High-DPR 60fps Canvas 2D K-Line & Telemetry Renderer
 */
export class KLineChart {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private width = 390;
  private height = 520;
  private dpr = 1;

  // Smooth spring Y-axis state (in percentage relative to basePrice)
  private viewMinPct = -0.35;
  private viewMaxPct = 0.25;
  private axisInitialized = false;

  // Lightweight chart-space floating texts (e.g., 浮盈 ¥20,000 / 浮亏 ¥5,000)
  private inlineFloats: InlineFloatText[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context');
    }
    this.ctx = ctx;
    this.resize();
  }

  public resize(): void {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    this.width = Math.max(240, rect.width);
    this.height = Math.max(240, rect.height);
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);

    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
  }

  public resetAxis(): void {
    this.axisInitialized = false;
    this.inlineFloats = [];
  }

  public pushInlineFloat(text: string, color: 'red' | 'green' | 'gold', price: number): void {
    const hex = color === 'red' ? COLORS.redBright : color === 'green' ? COLORS.greenBright : COLORS.gold;
    this.inlineFloats.push({
      text,
      color: hex,
      createdAt: performance.now(),
      duration: 1850,
      price,
      offsetX: (Math.random() - 0.5) * 26,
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
    ctx.scale(this.dpr, this.dpr);
    ctx.clearRect(0, 0, w, h);

    // Chart layout metrics (matching《满仓拿住！》proportions)
    const padTop = 44;
    const padBottom = 56;
    const chartHeight = Math.max(120, h - padTop - padBottom);
    const headX = Math.round(w * 0.57);
    const stepX = Math.max(6.2, Math.min(8.4, w / 54));
    const rightAxisX = w - 10;

    // Continuous head index in candle coordinates
    const headCandleIdx = state.currentCandle.index + state.candleProgress;
    const indexToX = (idx: number) => headX - (headCandleIdx - idx) * stepX;

    // Collect visible candles
    const minVisibleIdx = headCandleIdx - (headX + 24) / stepX;
    const visible: Candle[] = [];
    for (let i = state.candles.length - 1; i >= 0; i--) {
      const c = state.candles[i];
      if (c.index < minVisibleIdx) break;
      visible.push(c);
    }
    visible.reverse();
    visible.push(state.currentCandle);

    // Compute target Y-axis bounds (in % relative to basePrice)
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
    const targetMin = rawMin - span * 0.22;
    const targetMax = rawMax + span * 0.24;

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

    // 1. Subtle horizontal grid & dynamic Y-axis percentage labels
    this.drawGridAndAxis(ctx, w, rightAxisX, padTop, padTop + chartHeight, pctToY, pctSpan);

    // 2. Subtle volume bars along bottom of chart stage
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

    // 3. Candlesticks (subtle dark-terminal K-line bodies + wicks)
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

      const alpha = isLive ? 0.65 : 0.42;
      const color = isUp ? `rgba(239, 86, 86, ${alpha})` : `rgba(80, 200, 150, ${alpha})`;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 1;

      // Wick
      ctx.beginPath();
      ctx.moveTo(cx, yHigh);
      ctx.lineTo(cx, yLow);
      ctx.stroke();

      // Body
      const topY = Math.min(yOpen, yClose);
      const bodyH = Math.max(1.4, Math.abs(yClose - yOpen));
      ctx.fillRect(cx - bodyW / 2, topY, bodyW, bodyH);
    }

    // 4. Base historical close-price line
    if (visible.length >= 2) {
      ctx.save();
      ctx.beginPath();
      visible.forEach((c, i) => {
        const x = c === state.currentCandle ? headX : indexToX(c.index);
        const y = priceToY(c.close);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = 'rgba(218, 224, 232, 0.36)';
      ctx.lineWidth = 1.4;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();
    }

    const headPrice = state.currentCandle.close;
    const headY = priceToY(headPrice);

    // 5. Active position highlight: dashed cost line + glowing red/green segment from B to head
    if (state.position) {
      const pos = state.position;
      const buyCoord = pos.buyIndex + pos.buyProgress;
      const buyX = indexToX(buyCoord);
      const buyY = priceToY(pos.buyPrice);
      const isProfit = headPrice >= pos.buyPrice;
      const activeColor = isProfit ? COLORS.red : COLORS.green;
      const glowColor = isProfit ? 'rgba(239, 86, 86, 0.32)' : 'rgba(80, 200, 150, 0.30)';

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

      // Glowing highlighted trajectory from buy point to current price
      const pts: Array<{ x: number; y: number }> = [{ x: buyX, y: buyY }];
      for (const c of visible) {
        if (c === state.currentCandle) continue;
        if (c.index > pos.buyIndex) {
          pts.push({ x: indexToX(c.index), y: priceToY(c.close) });
        }
      }
      pts.push({ x: headX, y: headY });

      // Soft translucent area under active segment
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

        // Outer glow stroke
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.strokeStyle = glowColor;
        ctx.lineWidth = 6.5;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();

        // Crisp core stroke
        ctx.strokeStyle = activeColor;
        ctx.lineWidth = 2.4;
        ctx.stroke();
        ctx.restore();
      }
    } else if (state.postSell) {
      // 6. Post-Sell trajectory: dashed sell reference line + bright white path showing escape/miss
      const ps = state.postSell;
      const sellCoord = ps.sellIndex + ps.sellProgress;
      const sellX = indexToX(sellCoord);
      const sellY = priceToY(ps.sellPrice);

      // Dashed sell reference line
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

      // Subtle vertical distance guide between sell price and current price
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

      // Bright white post-sell trajectory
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

    // 7. Draw B / S trade markers anchored to candles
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
        const badgeColor = isWin ? COLORS.red : COLORS.green;

        ctx.save();
        // Sell circle S
        ctx.beginPath();
        ctx.arc(mx, my, 7.2, 0, Math.PI * 2);
        ctx.fillStyle = badgeColor;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(7, 9, 11, 0.9)';
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = '700 9.5px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('S', mx, my + 0.5);

        // Return % tag to the left of S marker (matching frames 10-12: `+68.0% S`)
        const pctLabel = formatSignedPct(ret);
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
      ? headPrice >= state.position.buyPrice
        ? COLORS.redBright
        : COLORS.greenBright
      : COLORS.white;

    const pulsePhase = (state.nowMs % 1300) / 1300;
    const pulseRadius = 5 + pulsePhase * 13;
    const pulseAlpha = (1 - pulsePhase) * 0.45;

    ctx.save();
    // Outer breathing halo
    ctx.beginPath();
    ctx.arc(headX, headY, pulseRadius, 0, Math.PI * 2);
    ctx.strokeStyle = dotColor;
    ctx.globalAlpha = pulseAlpha;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Soft glow behind dot
    ctx.globalAlpha = 0.25;
    ctx.beginPath();
    ctx.arc(headX, headY, 8.5, 0, Math.PI * 2);
    ctx.fillStyle = dotColor;
    ctx.fill();

    // Solid inner dot
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(headX, headY, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = dotColor;
    ctx.fill();
    ctx.restore();

    // 9. Live Floating Readout next to the current price dot
    this.drawHeadReadout(ctx, state, headX, headY, w, padTop, padTop + chartHeight);

    // 10. Inline chart-space floating milestones (浮盈 ¥20,000 / 浮亏 ¥5,000)
    this.drawInlineFloats(ctx, state.nowMs, headX, priceToY);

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
    // Choose a clean tick interval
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
      // Holding state: Big colored PnL (round total or trade PnL — in storyboard Frame 1-8 it's live round PnL!)
      const totalPnl = state.currentEquity - state.initialEquity;
      const isProfit = totalPnl >= 0;
      const mainColor = isProfit ? COLORS.redBright : COLORS.greenBright;

      const mainText = formatSignedYuan(totalPnl);
      ctx.font = '700 20px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
      ctx.fillStyle = mainColor;
      ctx.fillText(mainText, x, clampedY - 4, maxLabelWidth);

      ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      ctx.fillStyle = '#8b949e';
      ctx.fillText(`股价 ${formatSignedPct(stockPct)}`, x, clampedY + 14, maxLabelWidth);
    } else if (state.postSell && state.mode === 'playing') {
      // Empty after sell: show 逃顶 / 卖飞 micro-tag above white stock %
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
      // Demo or before first trade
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
      const rise = t * 38;
      const y = Math.max(26, priceToY(f.price) - 42 - rise);
      const x = headX + 14 + f.offsetX * 0.4;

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
