import './style.css';
import { HoldAllInGame } from './game';
import type { RoundSummary } from './types';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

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

function formatTimestamp(ts: number): string {
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

function bootstrap(): void {
  const viewport = byId<HTMLDivElement>('viewport');
  const ambientGlow = byId<HTMLDivElement>('ambientGlow');
  const canvas = byId<HTMLCanvasElement>('chartCanvas');
  const assetValue = byId<HTMLDivElement>('assetValue');
  const statusText = byId<HTMLSpanElement>('statusText');
  const progressTrack = byId<HTMLDivElement>('progressTrack');
  const progressFill = byId<HTMLDivElement>('progressFill');
  const topBannerLayer = byId<HTMLDivElement>('topBannerLayer');
  const calloutLayer = byId<HTMLDivElement>('calloutLayer');

  const holdBtnWrap = byId<HTMLButtonElement>('holdBtn').parentElement as HTMLDivElement;
  const holdBtn = byId<HTMLButtonElement>('holdBtn');
  const holdBtnMain = byId<HTMLSpanElement>('holdBtnMain');
  const controlHint = byId<HTMLDivElement>('controlHint');

  const btnHistory = byId<HTMLButtonElement>('btnHistory');
  const btnRestart = byId<HTMLButtonElement>('btnRestart');
  const btnSound = byId<HTMLButtonElement>('btnSound');
  const iconSoundOn = document.getElementById('iconSoundOn') as SVGElement | null;
  const iconSoundOff = document.getElementById('iconSoundOff') as SVGElement | null;
  const btnFullscreen = byId<HTMLButtonElement>('btnFullscreen');
  const iconFsEnter = document.getElementById('iconFsEnter') as SVGElement | null;
  const iconFsExit = document.getElementById('iconFsExit') as SVGElement | null;

  // Modals
  const resultModal = byId<HTMLDivElement>('resultModal');
  const resultTag = byId<HTMLDivElement>('resultTag');
  const resultTitle = byId<HTMLDivElement>('resultTitle');
  const resultQuote = byId<HTMLParagraphElement>('resultQuote');
  const resultEquity = byId<HTMLDivElement>('resultEquity');
  const resultReturn = byId<HTMLDivElement>('resultReturn');
  const statTrades = byId<HTMLSpanElement>('statTrades');
  const statWinRate = byId<HTMLSpanElement>('statWinRate');
  const statBestTrade = byId<HTMLSpanElement>('statBestTrade');
  const statMaxDodged = byId<HTMLSpanElement>('statMaxDodged');
  const btnPlayAgain = byId<HTMLButtonElement>('btnPlayAgain');
  const btnResultHistory = byId<HTMLButtonElement>('btnResultHistory');

  const historyModal = byId<HTMLDivElement>('historyModal');
  const historySummary = byId<HTMLParagraphElement>('historySummary');
  const historyList = byId<HTMLDivElement>('historyList');
  const btnCloseHistory = byId<HTMLButtonElement>('btnCloseHistory');
  const btnCloseHistoryBottom = byId<HTMLButtonElement>('btnCloseHistoryBottom');
  const btnClearHistory = byId<HTMLButtonElement>('btnClearHistory');

  // Sticky callouts map (e.g. live updating `完美躲过 ¥17,953`)
  const stickyCallouts = new Map<string, { el: HTMLDivElement; timer: number }>();
  let glowTimer: number | null = null;
  let shakeTimer: number | null = null;

  const clearStickyCallouts = () => {
    stickyCallouts.forEach(({ el, timer }) => {
      window.clearTimeout(timer);
      el.classList.add('is-fading');
      window.setTimeout(() => el.remove(), 350);
    });
    stickyCallouts.clear();
  };

  const triggerAtmosphere = (kind: 'surge' | 'escape' | 'crash' | 'dip', intensity: number) => {
    if (glowTimer !== null) window.clearTimeout(glowTimer);
    ambientGlow.classList.remove('glow-red', 'glow-green', 'glow-gold');
    if (kind === 'escape' || kind === 'dip') {
      ambientGlow.classList.add('glow-gold');
    } else if (kind === 'surge') {
      ambientGlow.classList.add('glow-red');
    } else {
      ambientGlow.classList.add('glow-green');
    }
    glowTimer = window.setTimeout(() => {
      ambientGlow.classList.remove('glow-red', 'glow-green', 'glow-gold');
    }, 950);

    if (intensity >= 0.45) {
      if (shakeTimer !== null) window.clearTimeout(shakeTimer);
      viewport.classList.remove('shake-soft', 'shake-hard');
      void viewport.offsetWidth; // restart animation
      viewport.classList.add(intensity >= 0.78 ? 'shake-hard' : 'shake-soft');
      shakeTimer = window.setTimeout(() => {
        viewport.classList.remove('shake-soft', 'shake-hard');
      }, 360);
    }
  };

  const showTopBanner = (text: string, variant: 'gold' | 'red' | 'green') => {
    const pill = document.createElement('div');
    pill.className = `top-pill-badge variant-${variant}`;
    pill.textContent = text;
    // Keep at most 2 banners stacked
    while (topBannerLayer.children.length >= 2) {
      topBannerLayer.firstElementChild?.remove();
    }
    topBannerLayer.appendChild(pill);
    window.setTimeout(() => pill.remove(), 2550);
  };

  const showCallout = (payload: {
    eyebrow?: string;
    value: string;
    variant: 'red' | 'green' | 'gold' | 'white';
    size?: 'md' | 'lg' | 'xl';
    stickyKey?: string;
  }) => {
    const size = payload.size ?? 'lg';

    if (payload.stickyKey) {
      const existing = stickyCallouts.get(payload.stickyKey);
      if (existing) {
        window.clearTimeout(existing.timer);
        existing.el.className = `callout-item is-sticky variant-${payload.variant} size-${size}`;
        const eyebrowEl = existing.el.querySelector('.callout-eyebrow');
        const valueEl = existing.el.querySelector('.callout-value');
        if (eyebrowEl) eyebrowEl.textContent = payload.eyebrow ?? '';
        if (valueEl) valueEl.textContent = payload.value;
        void existing.el.offsetWidth;
        existing.el.classList.add('is-bumping');
        const timer = window.setTimeout(() => {
          existing.el.classList.add('is-fading');
          window.setTimeout(() => existing.el.remove(), 350);
          stickyCallouts.delete(payload.stickyKey!);
        }, 4200);
        existing.timer = timer;
        return;
      }

      const el = document.createElement('div');
      el.className = `callout-item is-sticky variant-${payload.variant} size-${size}`;
      el.innerHTML = `${payload.eyebrow ? `<span class="callout-eyebrow"></span>` : ''}<span class="callout-value"></span>`;
      const eyebrowEl = el.querySelector('.callout-eyebrow');
      const valueEl = el.querySelector('.callout-value');
      if (eyebrowEl) eyebrowEl.textContent = payload.eyebrow ?? '';
      if (valueEl) valueEl.textContent = payload.value;
      calloutLayer.appendChild(el);

      const timer = window.setTimeout(() => {
        el.classList.add('is-fading');
        window.setTimeout(() => el.remove(), 350);
        stickyCallouts.delete(payload.stickyKey!);
      }, 4200);
      stickyCallouts.set(payload.stickyKey, { el, timer });
      return;
    }

    // Transient stacking callout
    const el = document.createElement('div');
    el.className = `callout-item variant-${payload.variant} size-${size}`;
    el.innerHTML = `${payload.eyebrow ? `<span class="callout-eyebrow"></span>` : ''}<span class="callout-value"></span>`;
    const eyebrowEl = el.querySelector('.callout-eyebrow');
    const valueEl = el.querySelector('.callout-value');
    if (eyebrowEl) eyebrowEl.textContent = payload.eyebrow ?? '';
    if (valueEl) valueEl.textContent = payload.value;

    // Insert above sticky hero counter if present
    const firstSticky = calloutLayer.querySelector('.is-sticky');
    if (firstSticky) {
      calloutLayer.insertBefore(el, firstSticky);
    } else {
      calloutLayer.appendChild(el);
    }

    // Limit transient clutter to keep readability razor-sharp
    const transients = Array.from(calloutLayer.querySelectorAll('.callout-item:not(.is-sticky)'));
    while (transients.length > 3) {
      const oldest = transients.shift();
      oldest?.remove();
    }

    window.setTimeout(() => el.remove(), 2200);
  };

  const renderResultModal = (summary: RoundSummary) => {
    resultTag.textContent = summary.busted ? '爆仓出局' : '本局结算';
    resultTitle.textContent = summary.personaTitle;
    resultQuote.textContent = summary.personaQuote;

    const isProfit = summary.totalPnl >= 0;
    resultEquity.textContent = formatYuan(summary.finalEquity);
    resultEquity.className = `result-hero-equity tabular-nums ${isProfit ? 'text-profit' : 'text-loss'}`;

    resultReturn.textContent = `${formatSignedPct(summary.totalReturnPct)} (${formatSignedYuan(summary.totalPnl)})`;
    resultReturn.className = `result-hero-return tabular-nums ${isProfit ? 'text-profit' : 'text-loss'}`;

    statTrades.textContent = `${summary.tradeCount} 笔`;
    statWinRate.textContent = summary.tradeCount > 0 ? `${Math.round(summary.winRate * 100)}%` : '--';

    if (summary.tradeCount > 0 && summary.bestTradePct > 0) {
      statBestTrade.textContent = `+${(summary.bestTradePct * 100).toFixed(1)}%`;
      statBestTrade.className = 'stat-val tabular-nums text-profit';
    } else {
      statBestTrade.textContent = '--';
      statBestTrade.className = 'stat-val tabular-nums';
    }

    if (summary.maxDodgedAmount >= 500) {
      statMaxDodged.textContent = `${formatYuan(summary.maxDodgedAmount)}`;
      statMaxDodged.className = 'stat-val tabular-nums text-gold';
    } else {
      statMaxDodged.textContent = '--';
      statMaxDodged.className = 'stat-val tabular-nums';
    }

    resultModal.hidden = false;
  };

  const renderHistoryModal = () => {
    const store = HoldAllInGame.loadHistory();
    historySummary.textContent = `历史最高 ${formatYuan(store.bestEquity)} · 共 ${store.totalRounds} 局`;
    historyList.innerHTML = '';

    if (store.records.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'history-empty';
      empty.textContent = '还没有完成过对局，按住底部按钮开启第一局吧。';
      historyList.appendChild(empty);
      return;
    }

    for (const r of store.records) {
      const row = document.createElement('div');
      row.className = 'history-row';
      const isProfit = r.totalPnl >= 0;
      const dodgedTxt = r.maxDodgedAmount >= 1000 ? ` · 躲过 ${formatYuan(r.maxDodgedAmount)}` : '';
      row.innerHTML = `
        <div class="history-left">
          <span class="history-persona"></span>
          <span class="history-meta"></span>
        </div>
        <div class="history-right tabular-nums">
          <div class="history-equity ${isProfit ? 'text-profit' : 'text-loss'}"></div>
          <div class="history-ret ${isProfit ? 'text-profit' : 'text-loss'}"></div>
        </div>
      `;
      row.querySelector('.history-persona')!.textContent = r.personaTitle;
      row.querySelector('.history-meta')!.textContent = `${formatTimestamp(r.timestamp)} · ${r.tradeCount}笔${dodgedTxt}`;
      row.querySelector('.history-equity')!.textContent = formatYuan(r.finalEquity);
      row.querySelector('.history-ret')!.textContent = formatSignedPct(r.totalReturnPct);
      historyList.appendChild(row);
    }
  };

  // Instantiate core game engine
  const game = new HoldAllInGame(canvas, {
    onHudUpdate: (hud) => {
      assetValue.textContent = formatYuan(hud.equity);
      assetValue.classList.remove('is-profit', 'is-loss');
      if (hud.mode !== 'demo') {
        if (hud.equity > hud.initialEquity + 0.5) {
          assetValue.classList.add('is-profit');
        } else if (hud.equity < hud.initialEquity - 0.5) {
          assetValue.classList.add('is-loss');
        }
      }

      if (hud.mode === 'demo') {
        statusText.textContent = '演示 · 按住下方按钮开一局';
        progressTrack.classList.remove('is-visible');
        progressFill.style.width = '0%';
      } else if (hud.mode === 'playing') {
        const secs = Math.ceil(hud.remainingSec);
        statusText.textContent = `剩余 ${secs}s · 已成交 ${hud.tradeCount} 笔`;
        progressTrack.classList.add('is-visible');
        progressFill.style.width = `${(hud.progress * 100).toFixed(1)}%`;
      } else {
        statusText.textContent = `本局已收盘 · 共成交 ${hud.tradeCount} 笔`;
        progressTrack.classList.add('is-visible');
        progressFill.style.width = '100%';
      }

      // Sync Hold Button state & colors
      holdBtn.classList.toggle('is-holding', hud.holding);
      holdBtn.classList.toggle('is-holding-profit', hud.holding && hud.holdingProfit);
      holdBtn.classList.toggle('is-holding-loss', hud.holding && !hud.holdingProfit);
      holdBtnWrap.classList.toggle('is-holding-profit', hud.holding && hud.holdingProfit);
      holdBtnWrap.classList.toggle('is-holding-loss', hud.holding && !hud.holdingProfit);
      holdBtnMain.textContent = hud.holding ? '持仓中' : '按住';

      controlHint.classList.toggle('is-holding', hud.holding);
      const hintSpan = controlHint.firstElementChild as HTMLSpanElement | null;
      if (hintSpan) {
        hintSpan.textContent = hud.holding ? '松手全部卖出' : '按住满仓买入 · 松手全部卖出';
      }
    },
    onTopBanner: showTopBanner,
    onCallout: showCallout,
    onClearStickyCallouts: clearStickyCallouts,
    onAtmosphere: triggerAtmosphere,
    onRoundEnded: (summary) => {
      renderResultModal(summary);
    },
  });

  // Sync mute icon
  const syncMuteIcon = () => {
    const muted = game.sound.isMuted();
    btnSound.classList.toggle('is-muted', muted);
    if (iconSoundOn) iconSoundOn.toggleAttribute('hidden', muted);
    if (iconSoundOff) iconSoundOff.toggleAttribute('hidden', !muted);
  };
  syncMuteIcon();

  // --- Pointer Capture Hold Interaction (zero misfire on mobile/desktop) ---
  let activePointerId: number | null = null;
  let spaceHeld = false;

  const endPointerHold = (pointerId?: number) => {
    if (activePointerId === null) return;
    if (pointerId !== undefined && pointerId !== activePointerId) return;
    activePointerId = null;
    if (!spaceHeld) {
      game.releaseHold();
    }
  };

  holdBtn.addEventListener('pointerdown', (e) => {
    if (!historyModal.hidden || !resultModal.hidden) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    activePointerId = e.pointerId;
    try {
      holdBtn.setPointerCapture(e.pointerId);
    } catch {
      // ignore if synthetic pointer event
    }
    game.pressHold();
  });

  holdBtn.addEventListener('pointerup', (e) => {
    e.preventDefault();
    endPointerHold(e.pointerId);
  });

  holdBtn.addEventListener('pointercancel', (e) => {
    endPointerHold(e.pointerId);
  });

  holdBtn.addEventListener('lostpointercapture', (e) => {
    endPointerHold(e.pointerId);
  });

  window.addEventListener('pointerup', (e) => {
    endPointerHold(e.pointerId);
  });

  window.addEventListener('blur', () => {
    activePointerId = null;
    spaceHeld = false;
    game.releaseHold();
  });

  // Prevent long-press context menu on mobile
  viewport.addEventListener('contextmenu', (e) => e.preventDefault());

  // Desktop Spacebar support
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space') {
      if (!resultModal.hidden) {
        e.preventDefault();
        resultModal.hidden = true;
        game.startNewRound(false);
        return;
      }
      if (!historyModal.hidden) return;
      e.preventDefault();
      if (e.repeat || spaceHeld) return;
      spaceHeld = true;
      game.pressHold();
    } else if (e.code === 'Escape') {
      if (!historyModal.hidden) {
        closeHistory();
      }
    } else if (e.code === 'Enter' && !resultModal.hidden) {
      e.preventDefault();
      resultModal.hidden = true;
      game.startNewRound(false);
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      if (!spaceHeld) return;
      e.preventDefault();
      spaceHeld = false;
      if (activePointerId === null) {
        game.releaseHold();
      }
    }
  });

  // Toolbar Actions
  const openHistory = () => {
    renderHistoryModal();
    historyModal.hidden = false;
    if (game.getMode() === 'playing' && !game.isHolding()) {
      game.setPaused(true);
    }
  };

  const closeHistory = () => {
    historyModal.hidden = true;
    game.setPaused(false);
  };

  btnHistory.addEventListener('click', () => {
    game.sound.unlock();
    game.sound.playSoftClick();
    openHistory();
  });

  btnCloseHistory.addEventListener('click', closeHistory);
  btnCloseHistoryBottom.addEventListener('click', closeHistory);
  historyModal.addEventListener('click', (e) => {
    if (e.target === historyModal) closeHistory();
  });

  btnClearHistory.addEventListener('click', () => {
    HoldAllInGame.clearHistory();
    renderHistoryModal();
  });

  btnRestart.addEventListener('click', () => {
    game.sound.unlock();
    game.sound.playSoftClick();
    resultModal.hidden = true;
    historyModal.hidden = true;
    game.setPaused(false);
    game.startNewRound(false);
  });

  btnPlayAgain.addEventListener('click', () => {
    game.sound.unlock();
    game.sound.playSoftClick();
    resultModal.hidden = true;
    game.startNewRound(false);
  });

  btnResultHistory.addEventListener('click', () => {
    game.sound.playSoftClick();
    resultModal.hidden = true;
    openHistory();
  });

  btnSound.addEventListener('click', () => {
    game.sound.toggleMute();
    syncMuteIcon();
  });

  // Fullscreen Toggle (native Fullscreen API + graceful CSS fallback)
  let fallbackFullscreen = false;
  const syncFullscreenUI = () => {
    const isFs = Boolean(document.fullscreenElement) || fallbackFullscreen;
    viewport.classList.toggle('is-fullscreen', isFs);
    if (iconFsEnter) iconFsEnter.toggleAttribute('hidden', isFs);
    if (iconFsExit) iconFsExit.toggleAttribute('hidden', !isFs);
    window.setTimeout(() => game.chart.resize(), 40);
  };

  btnFullscreen.addEventListener('click', async () => {
    game.sound.unlock();
    game.sound.playSoftClick();
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        fallbackFullscreen = false;
      } else if (viewport.requestFullscreen) {
        await viewport.requestFullscreen();
      } else {
        fallbackFullscreen = !fallbackFullscreen;
      }
    } catch {
      fallbackFullscreen = !fallbackFullscreen;
    }
    syncFullscreenUI();
  });

  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement) fallbackFullscreen = false;
    syncFullscreenUI();
  });

  // Responsive canvas sizing via ResizeObserver
  const ro = new ResizeObserver(() => game.chart.resize());
  ro.observe(byId<HTMLElement>('chartStage'));
  window.addEventListener('resize', () => game.chart.resize());

  // Start the 60fps simulation loop
  game.startLoop();

  // Lightweight state getter for automated verification
  (window as unknown as Record<string, unknown>).__HOLD_ALL_IN__ = {
    getState: () => ({
      mode: game.getMode(),
      holding: game.isHolding(),
      candles: game.market.candles.length,
      roundElapsed: game.market.roundCandlesElapsed,
      price: game.market.getCurrentPrice(),
      stockPct: game.market.getStockPct(),
    }),
    fastForwardSeconds: (sec: number) => {
      // Advances market cleanly in small ticks for quick E2E round-end testing
      const steps = Math.ceil(sec / 0.05);
      for (let i = 0; i < steps; i++) {
        (game as unknown as { update: (dt: number, now: number) => void }).update(0.05, performance.now());
      }
    },
  };
}

bootstrap();
