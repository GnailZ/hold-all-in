import './style.css';
import { HoldAllInGame, getBuyHoldVerdict } from './game';
import { buildShareText, downloadPosterPng, renderPosterCanvas } from './poster';
import { REAL_MARKET_SLICES } from './realMarket';
import { HISTORICAL_SCENARIOS, getTodayDateKey } from './scenarios';
import type { LeverageTier, PlayMode, PosterRoundData, RoundSummary } from './types';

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

const SWIPE_3X_PX = 38;
const SWIPE_5X_PX = 88;
const LOCK_RING_CIRCUMFERENCE = 2 * Math.PI * 52; // ~326.73

function bootstrap(): void {
  const viewport = byId<HTMLDivElement>('viewport');
  const ambientGlow = byId<HTMLDivElement>('ambientGlow');
  const leverageVignette = byId<HTMLDivElement>('leverageVignette');
  const liqFlash = byId<HTMLDivElement>('liqFlash');
  const canvas = byId<HTMLCanvasElement>('chartCanvas');

  // Mode bar
  const modeSegmented = byId<HTMLDivElement>('modeSegmented');
  const modeButtons = Array.from(modeSegmented.querySelectorAll<HTMLButtonElement>('.mode-pill'));
  const dailyDoneDot = byId<HTMLSpanElement>('dailyDoneDot');

  // Top HUD
  const clueChip = byId<HTMLSpanElement>('clueChip');
  const assetValue = byId<HTMLDivElement>('assetValue');
  const dayBadge = byId<HTMLSpanElement>('dayBadge');
  const statusText = byId<HTMLSpanElement>('statusText');
  const progressTrack = byId<HTMLDivElement>('progressTrack');
  const progressFill = byId<HTMLDivElement>('progressFill');
  const topBannerLayer = byId<HTMLDivElement>('topBannerLayer');
  const calloutLayer = byId<HTMLDivElement>('calloutLayer');

  // Breaking News Banner & Overnight Overlays
  const newsBanner = byId<HTMLDivElement>('newsBanner');
  const newsTag = byId<HTMLSpanElement>('newsTag');
  const newsTimer = byId<HTMLSpanElement>('newsTimer');
  const newsHeadline = byId<HTMLDivElement>('newsHeadline');
  const newsCountdownFill = byId<HTMLDivElement>('newsCountdownFill');
  const preCloseBanner = byId<HTMLDivElement>('preCloseBanner');
  const preCloseTimer = byId<HTMLSpanElement>('preCloseTimer');
  const overnightVeil = byId<HTMLDivElement>('overnightVeil');
  const overnightSub = byId<HTMLDivElement>('overnightSub');

  // Bottom Control, Lock Ring & Leverage Rail
  const holdBtnWrap = byId<HTMLDivElement>('holdBtnWrap');
  const lockRingSvg = document.getElementById('lockRingSvg') as SVGSVGElement | null;
  const lockRingProgress = document.getElementById('lockRingProgress') as SVGCircleElement | null;
  const leverageRail = byId<HTMLDivElement>('leverageRail');
  const leverageRailFill = byId<HTMLDivElement>('leverageRailFill');
  const leverageNodes = Array.from(leverageRail.querySelectorAll<HTMLDivElement>('.leverage-node'));
  const holdBtn = byId<HTMLButtonElement>('holdBtn');
  const holdBtnMain = byId<HTMLSpanElement>('holdBtnMain');
  const holdBtnSub = byId<HTMLSpanElement>('holdBtnSub');
  const controlHint = byId<HTMLDivElement>('controlHint');
  const controlHintText = byId<HTMLSpanElement>('controlHintText');

  const btnHistory = byId<HTMLButtonElement>('btnHistory');
  const btnRestart = byId<HTMLButtonElement>('btnRestart');
  const btnSound = byId<HTMLButtonElement>('btnSound');
  const iconSoundOn = document.getElementById('iconSoundOn') as SVGElement | null;
  const iconSoundOff = document.getElementById('iconSoundOff') as SVGElement | null;
  const btnFullscreen = byId<HTMLButtonElement>('btnFullscreen');
  const iconFsEnter = document.getElementById('iconFsEnter') as SVGElement | null;
  const iconFsExit = document.getElementById('iconFsExit') as SVGElement | null;

  // Result Modal
  const resultModal = byId<HTMLDivElement>('resultModal');
  const revealBox = byId<HTMLDivElement>('revealBox');
  const revealKicker = byId<HTMLSpanElement>('revealKicker');
  const revealProgress = byId<HTMLSpanElement>('revealProgress');
  const revealTitle = byId<HTMLDivElement>('revealTitle');
  const revealSubDate = byId<HTMLDivElement>('revealSubDate');
  const revealTags = byId<HTMLDivElement>('revealTags');
  const revealComment = byId<HTMLDivElement>('revealComment');
  const resultTag = byId<HTMLSpanElement>('resultTag');
  const resultBeatPill = byId<HTMLSpanElement>('resultBeatPill');
  const resultTitle = byId<HTMLDivElement>('resultTitle');
  const resultQuote = byId<HTMLParagraphElement>('resultQuote');
  const resultEquity = byId<HTMLDivElement>('resultEquity');
  const resultReturn = byId<HTMLDivElement>('resultReturn');
  const buyHoldPkBox = byId<HTMLDivElement>('buyHoldPkBox');
  const pkYourReturn = byId<HTMLSpanElement>('pkYourReturn');
  const pkYourSub = byId<HTMLSpanElement>('pkYourSub');
  const pkBhReturn = byId<HTMLSpanElement>('pkBhReturn');
  const pkBhSub = byId<HTMLSpanElement>('pkBhSub');
  const pkVerdict = byId<HTMLDivElement>('pkVerdict');
  const pkAlphaBadge = byId<HTMLSpanElement>('pkAlphaBadge');
  const pkAlphaComment = byId<HTMLParagraphElement>('pkAlphaComment');
  const statTrades = byId<HTMLSpanElement>('statTrades');
  const statBestTrade = byId<HTMLSpanElement>('statBestTrade');
  const statMaxDodged = byId<HTMLSpanElement>('statMaxDodged');
  const statMaxLeverage = byId<HTMLSpanElement>('statMaxLeverage');
  const statRealityDrag = byId<HTMLSpanElement>('statRealityDrag');
  const statRealityBreakdown = byId<HTMLSpanElement>('statRealityBreakdown');
  const btnPlayAgain = byId<HTMLButtonElement>('btnPlayAgain');
  const btnSavePoster = byId<HTMLButtonElement>('btnSavePoster');
  const btnCopyShare = byId<HTMLButtonElement>('btnCopyShare');
  const btnResultHistory = byId<HTMLButtonElement>('btnResultHistory');

  // History & Compendium Modal
  const historyModal = byId<HTMLDivElement>('historyModal');
  const historySummary = byId<HTMLParagraphElement>('historySummary');
  const realBeatStatsBar = byId<HTMLDivElement>('realBeatStatsBar');
  const tabRecords = byId<HTMLButtonElement>('tabRecords');
  const tabRealCompendium = byId<HTMLButtonElement>('tabRealCompendium');
  const realCompendiumTabCount = byId<HTMLSpanElement>('realCompendiumTabCount');
  const tabCompendium = byId<HTMLButtonElement>('tabCompendium');
  const compendiumTabCount = byId<HTMLSpanElement>('compendiumTabCount');
  const dailyStatusBar = byId<HTMLDivElement>('dailyStatusBar');
  const historyList = byId<HTMLDivElement>('historyList');
  const realCompendiumList = byId<HTMLDivElement>('realCompendiumList');
  const compendiumList = byId<HTMLDivElement>('compendiumList');
  const btnCloseHistory = byId<HTMLButtonElement>('btnCloseHistory');
  const btnCloseHistoryBottom = byId<HTMLButtonElement>('btnCloseHistoryBottom');
  const btnClearHistory = byId<HTMLButtonElement>('btnClearHistory');

  const stickyCallouts = new Map<string, { el: HTMLDivElement; timer: number }>();
  let glowTimer: number | null = null;
  let shakeTimer: number | null = null;
  let lastNewsIdRendered: string | null = null;
  let currentResultSummary: RoundSummary | null = null;
  let currentPosterData: PosterRoundData | null = null;
  let historyTab: 'records' | 'real-compendium' | 'compendium' = 'records';

  const clearStickyCallouts = () => {
    stickyCallouts.forEach(({ el, timer }) => {
      window.clearTimeout(timer);
      el.classList.add('is-fading');
      window.setTimeout(() => el.remove(), 350);
    });
    stickyCallouts.clear();
  };

  const clearAllOverlays = () => {
    clearStickyCallouts();
    calloutLayer.innerHTML = '';
    topBannerLayer.innerHTML = '';
  };

  const triggerAtmosphere = (
    kind: 'surge' | 'escape' | 'crash' | 'dip' | 'liquidation',
    intensity: number,
  ) => {
    if (kind === 'liquidation') {
      liqFlash.classList.remove('is-flashing');
      void liqFlash.offsetWidth;
      liqFlash.classList.add('is-flashing');

      if (shakeTimer !== null) window.clearTimeout(shakeTimer);
      viewport.classList.remove('shake-soft', 'shake-hard', 'shake-extreme');
      void viewport.offsetWidth;
      viewport.classList.add('shake-extreme');
      shakeTimer = window.setTimeout(() => {
        viewport.classList.remove('shake-extreme');
      }, 540);
      return;
    }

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
      viewport.classList.remove('shake-soft', 'shake-hard', 'shake-extreme');
      void viewport.offsetWidth;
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
    while (topBannerLayer.children.length >= 1) {
      topBannerLayer.firstElementChild?.remove();
    }
    topBannerLayer.appendChild(pill);
    window.setTimeout(() => pill.remove(), 2400);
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

    const el = document.createElement('div');
    el.className = `callout-item variant-${payload.variant} size-${size}`;
    el.innerHTML = `${payload.eyebrow ? `<span class="callout-eyebrow"></span>` : ''}<span class="callout-value"></span>`;
    const eyebrowEl = el.querySelector('.callout-eyebrow');
    const valueEl = el.querySelector('.callout-value');
    if (eyebrowEl) eyebrowEl.textContent = payload.eyebrow ?? '';
    if (valueEl) valueEl.textContent = payload.value;

    const firstSticky = calloutLayer.querySelector('.is-sticky');
    if (firstSticky) {
      calloutLayer.insertBefore(el, firstSticky);
    } else {
      calloutLayer.appendChild(el);
    }

    const transients = Array.from(calloutLayer.querySelectorAll('.callout-item:not(.is-sticky)'));
    while (transients.length > 3) {
      const oldest = transients.shift();
      oldest?.remove();
    }

    window.setTimeout(() => el.remove(), 2200);
  };

  const syncModeButtons = (activeMode: PlayMode) => {
    for (const btn of modeButtons) {
      const m = btn.dataset.mode as PlayMode;
      const active = m === activeMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
  };

  const renderResultModal = (summary: RoundSummary, posterData: PosterRoundData) => {
    currentResultSummary = summary;
    currentPosterData = posterData;
    btnSavePoster.textContent = '保存战绩图';
    btnCopyShare.textContent = '复制战绩';

    const isRealRound = Boolean(summary.realSymbol && summary.realName);

    if (isRealRound) {
      revealBox.hidden = false;
      revealBox.classList.add('is-real-reveal');
      revealKicker.textContent =
        summary.playMode === 'daily-real' && summary.dailyDate
          ? `✦ 每日真盘 #${summary.dailyDate}`
          : '✦ 真实历史实盘揭晓';
      const realUnlocked = summary.realUnlockedCount ?? 0;
      const realTotal = summary.totalRealSlices ?? REAL_MARKET_SLICES.length;
      revealProgress.textContent = summary.isNewUnlock
        ? `NEW · 真盘图鉴 ${realUnlocked}/${realTotal}`
        : `真盘图鉴 ${realUnlocked}/${realTotal}`;
      revealTitle.textContent = `${summary.realName} (${summary.realSymbol})`;
      revealSubDate.hidden = false;
      revealSubDate.textContent = `${summary.realStartDate} ~ ${summary.realEndDate} · 真实日K`;

      revealTags.hidden = false;
      revealTags.innerHTML = '';
      const addChip = (text: string, cls: string) => {
        const span = document.createElement('span');
        span.className = `reveal-chip ${cls}`;
        span.textContent = text;
        revealTags.appendChild(span);
      };
      if (summary.realMarket) addChip(summary.realMarket, 'chip-market');
      if (summary.realRegimeLabel) {
        addChip(summary.realRegimeLabel, `chip-regime-${summary.realRegime ?? 'range'}`);
      }
      if (typeof summary.realMaxDrawdownPct === 'number') {
        addChip(`最大回撤 -${(summary.realMaxDrawdownPct * 100).toFixed(1)}%`, 'chip-meta');
      }
      revealComment.hidden = true;
      revealComment.textContent = '';
    } else if (summary.scenarioTitle) {
      revealBox.hidden = false;
      revealBox.classList.remove('is-real-reveal');
      revealKicker.textContent = '✦ 历史名场面揭晓';
      const unlocked = summary.unlockedCount ?? 0;
      const total = summary.totalScenarios ?? HISTORICAL_SCENARIOS.length;
      revealProgress.textContent = summary.isNewUnlock
        ? `NEW · 剧本 ${unlocked}/${total}`
        : `已解锁 ${unlocked}/${total}`;
      revealTitle.textContent = summary.scenarioTitle;
      revealSubDate.hidden = true;
      revealTags.hidden = true;
      revealComment.hidden = false;
      revealComment.textContent = summary.scenarioComment ? `“${summary.scenarioComment}”` : '';
    } else {
      revealBox.hidden = true;
      revealBox.classList.remove('is-real-reveal');
    }

    resultTag.textContent = summary.pinbarLiquidated
      ? '💥 插针定点爆破'
      : summary.overnightLiquidated
        ? isRealRound
          ? '💥 真实跳空穿仓'
          : '💥 隔夜跳空穿仓'
        : summary.liquidated
          ? '💥 强平爆仓'
          : summary.busted
            ? '爆仓出局'
            : summary.playMode === 'daily-real' && summary.dailyDate
              ? `每日真盘 #${summary.dailyDate}`
              : isRealRound
                ? '120日真盘结算'
                : '本局结算';
    resultTag.classList.toggle('is-liquidated', summary.liquidated);
    resultBeatPill.textContent = `跑赢 ${summary.beatPct}% 散户`;

    resultTitle.textContent = summary.personaTitle;
    resultQuote.textContent = summary.personaQuote;

    const isProfit = summary.totalPnl >= 0;
    const equityTone = summary.liquidated
      ? 'text-crimson'
      : isProfit
        ? 'text-profit'
        : 'text-loss';
    resultEquity.textContent = formatYuan(summary.finalEquity);
    resultEquity.className = `result-hero-equity tabular-nums ${equityTone}`;

    resultReturn.textContent = `${formatSignedPct(summary.totalReturnPct)} (${formatSignedYuan(summary.totalPnl)})`;
    resultReturn.className = `result-hero-return tabular-nums ${equityTone}`;

    // Core PK: Your Return vs Buy & Hold (开局躺平死拿)
    const drag = summary.totalRealityDrag ?? 0;
    const bhRet = Number.isFinite(summary.buyHoldReturnPct) ? summary.buyHoldReturnPct : 0;
    const bhPnl = Number.isFinite(summary.buyHoldPnl)
      ? summary.buyHoldPnl
      : Math.round(summary.initialEquity * bhRet);
    const verdict = getBuyHoldVerdict(summary);

    buyHoldPkBox.className = `pk-box is-${verdict.variant} ${isRealRound ? 'is-real-pk' : ''}`;
    pkYourReturn.textContent = formatSignedPct(summary.totalReturnPct);
    pkYourReturn.className = `pk-col-val tabular-nums ${equityTone}`;
    pkYourSub.textContent = `交易 ${summary.tradeCount} 笔 · 摩擦 ${drag > 0 ? `-${formatYuan(drag)}` : '¥0'}`;

    pkBhReturn.textContent = formatSignedPct(bhRet);
    pkBhReturn.className = `pk-col-val tabular-nums ${bhRet >= 0 ? 'text-profit' : 'text-loss'}`;
    pkBhSub.textContent =
      bhPnl >= 0
        ? `0 笔操作 · 躺着赚 ${formatYuan(bhPnl)}`
        : `0 笔操作 · 躺亏 ${formatYuan(Math.abs(bhPnl))}`;

    pkVerdict.className = `pk-verdict is-${verdict.variant}`;
    pkAlphaBadge.textContent = verdict.badgeText;
    pkAlphaComment.textContent = `“${verdict.comment}”`;

    statTrades.textContent =
      summary.tradeCount > 0
        ? `${summary.tradeCount} 笔 · ${Math.round(summary.winRate * 100)}%`
        : '0 笔';

    if (summary.tradeCount > 0 && summary.bestTradePct > 0) {
      statBestTrade.textContent = `+${(summary.bestTradePct * 100).toFixed(1)}%`;
      statBestTrade.className = 'stat-val tabular-nums text-profit';
    } else {
      statBestTrade.textContent = '--';
      statBestTrade.className = 'stat-val tabular-nums';
    }

    if (summary.maxDodgedAmount >= 500) {
      statMaxDodged.textContent = formatYuan(summary.maxDodgedAmount);
      statMaxDodged.className = 'stat-val tabular-nums text-gold';
    } else {
      statMaxDodged.textContent = '--';
      statMaxDodged.className = 'stat-val tabular-nums';
    }

    if (summary.maxLeverageUsed === 5) {
      statMaxLeverage.textContent = '5x ⚡ 狂暴';
      statMaxLeverage.className = 'stat-val tabular-nums text-magenta';
    } else if (summary.maxLeverageUsed === 3) {
      statMaxLeverage.textContent = '3x 🔥 杠杆';
      statMaxLeverage.className = 'stat-val tabular-nums text-amber';
    } else {
      statMaxLeverage.textContent = '1x 现货';
      statMaxLeverage.className = 'stat-val tabular-nums';
    }

    // Reality Friction & Slippage Cost cell
    const fee = summary.totalFrictionCost ?? 0;
    const slip = summary.totalSlippageCost ?? 0;
    statRealityDrag.textContent = drag > 0 ? `-${formatYuan(drag)}` : '¥0';
    statRealityDrag.className =
      drag > 0 ? 'stat-val tabular-nums text-amber' : 'stat-val tabular-nums';
    const overnightSuffix =
      summary.overnightTradesCount > 0
        ? ` · 跳空 ${formatSignedYuan(summary.overnightNetPnl)}`
        : '';
    statRealityBreakdown.textContent = `手续费 ${formatYuan(fee)} · 滑点 ${formatYuan(slip)}${overnightSuffix}`;

    resultModal.hidden = false;
  };

  const renderHistoryModal = () => {
    const store = HoldAllInGame.loadHistory();
    const unlockedCount = store.unlockedScenarioIds.length;
    const totalScenarios = HISTORICAL_SCENARIOS.length;
    const realUnlockedCount = store.unlockedRealSliceIds.length;
    const totalReal = REAL_MARKET_SLICES.length;
    historySummary.textContent = `历史最高 ${formatYuan(store.bestEquity)} · 共 ${store.totalRounds} 局 · 真盘 ${realUnlockedCount}/${totalReal}`;
    realCompendiumTabCount.textContent = `(${realUnlockedCount}/${totalReal})`;
    compendiumTabCount.textContent = `(${unlockedCount}/${totalScenarios})`;

    const beatRatePct =
      store.realRoundsCount > 0
        ? Math.round((store.realBeatBuyHoldCount / store.realRoundsCount) * 100)
        : 0;
    realBeatStatsBar.textContent = `真盘盲测 ${store.realRoundsCount} 局 · 跑赢躺平死拿 ${store.realBeatBuyHoldCount} 局（${beatRatePct}%）`;

    const today = getTodayDateKey();
    const todayRec = store.dailyRealRecords[today];
    if (todayRec?.completed) {
      dailyStatusBar.hidden = false;
      dailyStatusBar.textContent = `今日真盘 #${today} 已完成 · 最高 ${formatYuan(todayRec.bestEquity)} (${formatSignedPct(todayRec.bestReturnPct)}) · 已战 ${todayRec.attempts} 次`;
    } else {
      dailyStatusBar.hidden = true;
    }

    const showRecords = historyTab === 'records';
    const showRealComp = historyTab === 'real-compendium';
    const showComp = historyTab === 'compendium';

    tabRecords.classList.toggle('is-active', showRecords);
    tabRecords.setAttribute('aria-selected', showRecords ? 'true' : 'false');
    tabRealCompendium.classList.toggle('is-active', showRealComp);
    tabRealCompendium.setAttribute('aria-selected', showRealComp ? 'true' : 'false');
    tabCompendium.classList.toggle('is-active', showComp);
    tabCompendium.setAttribute('aria-selected', showComp ? 'true' : 'false');

    historyList.hidden = !showRecords;
    realCompendiumList.hidden = !showRealComp;
    compendiumList.hidden = !showComp;

    historyList.innerHTML = '';
    if (store.records.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'history-empty';
      empty.textContent = '还没有完成过对局，按住底部按钮开启第一局真实K线盲测吧。';
      historyList.appendChild(empty);
    } else {
      for (const r of store.records) {
        const row = document.createElement('div');
        row.className = 'history-row';
        const isProfit = r.totalPnl >= 0;
        const levTxt = r.maxLeverageUsed && r.maxLeverageUsed > 1 ? ` · ${r.maxLeverageUsed}x` : '';
        const modeTxt =
          r.playMode === 'daily-real' && r.dailyDate
            ? `每日真盘#${r.dailyDate}`
            : r.playMode === 'real'
              ? '真实K线'
              : r.playMode === 'daily' && r.dailyDate
                ? `每日#${r.dailyDate}`
                : r.playMode === 'classic'
                  ? '经典'
                  : '历史剧本';
        const hasAlpha = typeof r.buyHoldReturnPct === 'number' && Number.isFinite(r.buyHoldReturnPct);
        const alphaVal = hasAlpha ? (r.alphaPct ?? r.totalReturnPct - r.buyHoldReturnPct) : null;
        const alphaTxt =
          alphaVal !== null
            ? ` · ${alphaVal >= 0 ? '跑赢躺平' : '跑输躺平'}${formatSignedPct(alphaVal)}`
            : '';

        const subTitle =
          r.realName && r.realSymbol
            ? `${r.realName} (${r.realSymbol}) · ${r.realStartDate?.slice(0, 7) ?? ''}`
            : r.scenarioTitle ?? '';

        row.innerHTML = `
          <div class="history-left">
            <span class="history-persona"></span>
            ${subTitle ? `<span class="history-scenario"></span>` : ''}
            <span class="history-meta"></span>
          </div>
          <div class="history-right tabular-nums">
            <div class="history-equity ${isProfit ? 'text-profit' : 'text-loss'}"></div>
            <div class="history-ret ${isProfit ? 'text-profit' : 'text-loss'}"></div>
          </div>
        `;
        row.querySelector('.history-persona')!.textContent = r.personaTitle;
        if (subTitle) {
          row.querySelector('.history-scenario')!.textContent = subTitle;
        }
        row.querySelector('.history-meta')!.textContent =
          `${formatTimestamp(r.timestamp)} · ${modeTxt} · ${r.tradeCount}笔${levTxt}${alphaTxt}`;
        row.querySelector('.history-equity')!.textContent = formatYuan(r.finalEquity);
        row.querySelector('.history-ret')!.textContent = formatSignedPct(r.totalReturnPct);
        historyList.appendChild(row);
      }
    }

    // Real K-Line 42-Slice Compendium (unlocked cards floated to top for immediate showcase)
    realCompendiumList.innerHTML = '';
    const realUnlockedSet = new Set(store.unlockedRealSliceIds);
    const sortedRealSlices = [...REAL_MARKET_SLICES].sort((a, b) => {
      const au = realUnlockedSet.has(a.id) ? 0 : 1;
      const bu = realUnlockedSet.has(b.id) ? 0 : 1;
      return au - bu;
    });
    for (const sl of sortedRealSlices) {
      const isUnlocked = realUnlockedSet.has(sl.id);
      const card = document.createElement('div');
      card.className = `compendium-card ${isUnlocked ? 'is-unlocked' : ''}`;
      card.innerHTML = `
        <div class="compendium-top">
          <span class="compendium-title"></span>
          <span class="compendium-badge"></span>
        </div>
        <div class="compendium-desc"></div>
      `;
      card.querySelector('.compendium-title')!.textContent = isUnlocked
        ? `${sl.name} (${sl.symbol})`
        : `??? · 未解锁真实历史切片`;
      const badgeEl = card.querySelector('.compendium-badge')!;
      if (isUnlocked) {
        badgeEl.textContent = `${sl.market} · 躺平 ${formatSignedPct(sl.buyHoldReturnPct)}`;
      } else {
        badgeEl.textContent = `${sl.market} · 未解锁`;
      }
      card.querySelector('.compendium-desc')!.textContent = isUnlocked
        ? `${sl.startDate} ~ ${sl.endDate} · ${sl.regimeLabel} · 最大回撤 -${(sl.maxDrawdownPct * 100).toFixed(1)}%`
        : `类型：${sl.regimeLabel}（在「真实K线」或「每日真盘」完成对局即可解锁）`;
      realCompendiumList.appendChild(card);
    }

    // Scripted Historical Scenarios 14 Compendium
    compendiumList.innerHTML = '';
    const unlockedSet = new Set(store.unlockedScenarioIds);
    for (const sc of HISTORICAL_SCENARIOS) {
      const isUnlocked = unlockedSet.has(sc.id);
      const card = document.createElement('div');
      card.className = `compendium-card ${isUnlocked ? 'is-unlocked' : ''}`;
      card.innerHTML = `
        <div class="compendium-top">
          <span class="compendium-title"></span>
          <span class="compendium-badge"></span>
        </div>
        <div class="compendium-desc"></div>
      `;
      card.querySelector('.compendium-title')!.textContent = isUnlocked
        ? sc.title
        : `??? · 未解锁历史剧本`;
      card.querySelector('.compendium-badge')!.textContent = isUnlocked
        ? `${sc.yearLabel} · ${sc.summaryTag}`
        : '未解锁';
      card.querySelector('.compendium-desc')!.textContent = isUnlocked
        ? `“${sc.sharpComment}”`
        : `线索：${sc.eraHint}（在「历史剧本」模式完成对局即可解锁）`;
      compendiumList.appendChild(card);
    }
  };

  // Instantiate core game engine
  const game = new HoldAllInGame(canvas, {
    onHudUpdate: (hud) => {
      syncModeButtons(hud.playMode);
      dailyDoneDot.hidden = !hud.dailyCompletedToday;
      clueChip.textContent = hud.clueLabel;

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
        dayBadge.hidden = true;
        statusText.textContent = '演示 · 按住下方按钮开一局';
        progressTrack.classList.remove('is-visible');
        progressFill.style.width = '0%';
      } else if (hud.mode === 'playing') {
        dayBadge.hidden = false;
        dayBadge.textContent = `Day ${hud.currentDay}/${hud.totalDays}`;
        const secs = Math.ceil(hud.remainingSec);
        const levTag = hud.holding && hud.leverage > 1 ? ` · ${hud.leverage}x` : '';
        statusText.textContent = `剩余 ${secs}s · ${hud.tradeCount}笔${levTag}`;
        progressTrack.classList.add('is-visible');
        progressFill.style.width = `${(hud.progress * 100).toFixed(1)}%`;
      } else {
        dayBadge.hidden = false;
        dayBadge.textContent = `Day ${hud.currentDay}/${hud.totalDays}`;
        statusText.textContent = `本局已收盘 · 共成交 ${hud.tradeCount} 笔`;
        progressTrack.classList.add('is-visible');
        progressFill.style.width = '100%';
      }

      // Breaking News Banner sync
      if (hud.activeNews) {
        const an = hud.activeNews;
        newsBanner.hidden = false;
        if (lastNewsIdRendered !== an.spec.id) {
          lastNewsIdRendered = an.spec.id;
          newsTag.textContent = an.spec.tagLabel;
          newsHeadline.textContent = an.spec.headline;
        }
        newsBanner.className = `news-banner type-${an.spec.tagType} ${an.phase === 'impact' ? 'is-impact' : ''}`;
        if (an.phase === 'countdown') {
          const ratio = Math.max(0, Math.min(1, an.countdownRemaining / an.totalCountdown));
          newsTimer.textContent =
            an.spec.newsKind === 'lagged'
              ? `已抢跑 · ${an.countdownRemaining.toFixed(1)}s`
              : `${an.countdownRemaining.toFixed(1)}s`;
          newsCountdownFill.style.width = `${(ratio * 100).toFixed(1)}%`;
        } else {
          newsTimer.textContent = an.spec.isTwist ? '反转兑现!' : '盘口异动!';
          newsCountdownFill.style.width = '0%';
        }
      } else {
        newsBanner.hidden = true;
        lastNewsIdRendered = null;
      }

      // Pre-close 2.5s warning banner sync
      if (hud.preCloseWarningSec !== null && hud.overnightPauseRemaining <= 0) {
        preCloseBanner.hidden = false;
        preCloseBanner.classList.toggle('is-shifted', Boolean(hud.activeNews));
        preCloseTimer.textContent = `${hud.preCloseWarningSec.toFixed(1)}s`;
      } else {
        preCloseBanner.hidden = true;
      }

      // 0.5s Overnight Auction Halt Veil sync
      if (hud.overnightPauseRemaining > 0) {
        overnightVeil.hidden = false;
        overnightSub.textContent = `Day ${hud.currentDay} 收盘 → Day ${Math.min(hud.totalDays, hud.currentDay + 1)} 集合竞价`;
      } else {
        overnightVeil.hidden = true;
      }

      // Ultra-thin golden 0.9s Lock Countdown Ring sync
      const showLockRing = hud.holding && hud.lockRemaining > 0 && !hud.pendingSell;
      if (lockRingSvg && lockRingProgress) {
        lockRingSvg.classList.toggle('is-visible', showLockRing);
        if (showLockRing) {
          const frac = Math.max(0, Math.min(1, hud.lockRemaining / hud.lockTotal));
          const offset = LOCK_RING_CIRCUMFERENCE * (1 - frac);
          lockRingProgress.style.strokeDashoffset = `${offset.toFixed(2)}`;
        }
      }

      // Hold Button & Leverage Aura Sync
      const lev = hud.holding ? hud.leverage : 1;
      const isQueued = hud.holding && hud.sellQueued && !hud.pendingSell;
      const isMatching = hud.holding && hud.pendingSell !== null && hud.pendingSell.mode !== 'limit_down';
      const isLimitDown = hud.holding && hud.pendingSell?.mode === 'limit_down';
      const isOvernightHalted = hud.overnightPauseRemaining > 0;
      const canAdjustLeverage = hud.holding && !isQueued && !hud.pendingSell && !isOvernightHalted;

      holdBtn.classList.toggle('is-holding', hud.holding);
      holdBtn.classList.toggle(
        'is-holding-profit',
        hud.holding && hud.holdingProfit && !isQueued && !hud.pendingSell,
      );
      holdBtn.classList.toggle(
        'is-holding-loss',
        hud.holding && !hud.holdingProfit && !isQueued && !hud.pendingSell,
      );
      holdBtn.classList.toggle('is-lev-3x', canAdjustLeverage && lev === 3);
      holdBtn.classList.toggle('is-lev-5x', canAdjustLeverage && lev === 5);
      holdBtn.classList.toggle('is-sell-queued', isQueued);
      holdBtn.classList.toggle('is-matching', isMatching);
      holdBtn.classList.toggle('is-limit-down', isLimitDown);
      holdBtn.classList.toggle('is-overnight-halted', isOvernightHalted);

      holdBtnWrap.classList.toggle('is-holding-profit', canAdjustLeverage && hud.holdingProfit);
      holdBtnWrap.classList.toggle('is-holding-loss', canAdjustLeverage && !hud.holdingProfit);
      holdBtnWrap.classList.toggle('is-lev-3x', canAdjustLeverage && lev === 3);
      holdBtnWrap.classList.toggle('is-lev-5x', canAdjustLeverage && lev === 5);

      leverageVignette.classList.toggle('is-3x', hud.holding && lev === 3);
      leverageVignette.classList.toggle('is-5x', hud.holding && lev === 5);

      // Vertical Leverage Rail Sync
      leverageRail.classList.toggle('is-visible', canAdjustLeverage);
      leverageRail.classList.toggle('is-lev-3x', canAdjustLeverage && lev === 3);
      leverageRail.classList.toggle('is-lev-5x', canAdjustLeverage && lev === 5);
      leverageRailFill.style.height = lev === 5 ? '100%' : lev === 3 ? '58%' : '22%';
      for (const node of leverageNodes) {
        const tier = Number(node.dataset.tier) as LeverageTier;
        node.classList.toggle('is-active', tier === lev);
      }

      // Button Labels Priority
      if (isOvernightHalted) {
        holdBtnMain.textContent = '隔夜休市';
        holdBtnSub.textContent = hud.holding ? '持仓过夜竞价' : '空仓等待开盘';
      } else if (isLimitDown) {
        holdBtnMain.textContent = '跌停排队';
        holdBtnSub.textContent = `排队中 ${hud.pendingSell!.remaining.toFixed(1)}s`;
      } else if (isMatching) {
        holdBtnMain.textContent = '撮合中...';
        holdBtnSub.textContent =
          hud.pendingSell!.mode === 'waterfall' ? '急跌高滑点' : '按市价成交';
      } else if (isQueued) {
        holdBtnMain.textContent = '已挂卖单';
        holdBtnSub.textContent = `等锁仓结束 ${hud.lockRemaining.toFixed(1)}s`;
      } else if (!hud.holding) {
        holdBtnMain.textContent = '按住';
        holdBtnSub.textContent = '买入';
      } else if (hud.lockRemaining > 0) {
        holdBtnMain.textContent = lev === 5 ? '5x ⚡' : lev === 3 ? '3x 🔥' : '持仓中';
        holdBtnSub.textContent = `锁仓 ${hud.lockRemaining.toFixed(1)}s`;
      } else if (lev === 5) {
        holdBtnMain.textContent = '5x ⚡';
        holdBtnSub.textContent = '狂暴杠杆';
      } else if (lev === 3) {
        holdBtnMain.textContent = '3x 🔥';
        holdBtnSub.textContent = '杠杆持仓';
      } else {
        holdBtnMain.textContent = '持仓中';
        holdBtnSub.textContent = '↑ 上滑加杠杆';
      }

      controlHint.classList.toggle('is-holding', hud.holding);
      if (isLimitDown) {
        controlHintText.textContent = '跌停封死排队卖出中 · 撬板瞬间按市价成交';
      } else if (isQueued) {
        controlHintText.textContent = '已挂卖单 · 0.9s 锁仓结束自动触发卖出撮合';
      } else if (isMatching) {
        controlHintText.textContent = '卖单撮合确认中 · 急跌将产生真实滑点';
      } else if (hud.holding) {
        controlHintText.textContent =
          lev > 1
            ? `松手卖出 · 下滑可降杠杆 (${lev}x)`
            : '松手卖出 · 上滑开 3x / 5x 杠杆';
      } else {
        controlHintText.textContent = '0.25% 交易摩擦 · 0.9s 锁仓 · 上滑开 3x/5x 杠杆';
      }
    },
    onTopBanner: showTopBanner,
    onCallout: showCallout,
    onClearStickyCallouts: clearStickyCallouts,
    onClearAllOverlays: clearAllOverlays,
    onAtmosphere: triggerAtmosphere,
    onRoundEnded: (summary, posterData) => {
      renderResultModal(summary, posterData);
    },
  });

  // Mode capsule switching
  for (const btn of modeButtons) {
    btn.addEventListener('click', () => {
      const targetMode = btn.dataset.mode as PlayMode;
      game.sound.unlock();
      game.sound.playSoftClick();
      resultModal.hidden = true;
      historyModal.hidden = true;
      game.setPaused(false);
      game.setPlayMode(targetMode);
    });
  }

  // Sync mute icon
  const syncMuteIcon = () => {
    const muted = game.sound.isMuted();
    btnSound.classList.toggle('is-muted', muted);
    if (iconSoundOn) iconSoundOn.toggleAttribute('hidden', muted);
    if (iconSoundOff) iconSoundOff.toggleAttribute('hidden', !muted);
  };
  syncMuteIcon();

  // --- Pointer Capture Hold + Upward-Swipe Leverage Interaction ---
  let activePointerId: number | null = null;
  let pressStartY = 0;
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
    pressStartY = e.clientY;
    try {
      holdBtn.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }
    game.pressHold();
  });

  holdBtn.addEventListener('pointermove', (e) => {
    if (activePointerId === null || e.pointerId !== activePointerId) return;
    if (!game.isActiveFingerHoldAllowed()) return;
    e.preventDefault();
    const dy = pressStartY - e.clientY; // positive when sliding UP
    const targetTier: LeverageTier = dy >= SWIPE_5X_PX ? 5 : dy >= SWIPE_3X_PX ? 3 : 1;
    game.setLeverage(targetTier);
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

  viewport.addEventListener('contextmenu', (e) => e.preventDefault());

  // Desktop Keyboard: Space to hold, W / ArrowUp / Shift to boost leverage, S / ArrowDown to reduce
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
    } else if (
      (e.code === 'KeyW' || e.code === 'ArrowUp' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') &&
      game.isActiveFingerHoldAllowed()
    ) {
      e.preventDefault();
      if (e.repeat) return;
      game.stepLeverage(1);
    } else if ((e.code === 'KeyS' || e.code === 'ArrowDown') && game.isActiveFingerHoldAllowed()) {
      e.preventDefault();
      if (e.repeat) return;
      game.stepLeverage(-1);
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

  // Poster Save & Copy Share Text
  btnSavePoster.addEventListener('click', async () => {
    if (!currentResultSummary) return;
    game.sound.playSoftClick();
    try {
      await downloadPosterPng(currentResultSummary, currentPosterData);
      btnSavePoster.textContent = '已保存战绩图 ✓';
      window.setTimeout(() => {
        btnSavePoster.textContent = '保存战绩图';
      }, 2000);
    } catch {
      btnSavePoster.textContent = '保存失败';
    }
  });

  btnCopyShare.addEventListener('click', async () => {
    if (!currentResultSummary) return;
    game.sound.playSoftClick();
    const text = buildShareText(currentResultSummary);
    try {
      await navigator.clipboard.writeText(text);
      btnCopyShare.textContent = '已复制战绩 ✓';
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      btnCopyShare.textContent = '已复制战绩 ✓';
    }
    window.setTimeout(() => {
      btnCopyShare.textContent = '复制战绩';
    }, 2000);
  });

  // History & Compendium Modal Actions
  const openHistory = (
    initialTab: 'records' | 'real-compendium' | 'compendium' = 'records',
  ) => {
    historyTab = initialTab;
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

  tabRecords.addEventListener('click', () => {
    game.sound.playSoftClick();
    historyTab = 'records';
    renderHistoryModal();
  });

  tabRealCompendium.addEventListener('click', () => {
    game.sound.playSoftClick();
    historyTab = 'real-compendium';
    renderHistoryModal();
  });

  tabCompendium.addEventListener('click', () => {
    game.sound.playSoftClick();
    historyTab = 'compendium';
    renderHistoryModal();
  });

  btnHistory.addEventListener('click', () => {
    game.sound.unlock();
    game.sound.playSoftClick();
    openHistory('records');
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
    const isReal =
      currentResultSummary?.playMode === 'real' || currentResultSummary?.playMode === 'daily-real';
    openHistory(isReal ? 'real-compendium' : 'compendium');
  });

  btnSound.addEventListener('click', () => {
    game.sound.toggleMute();
    syncMuteIcon();
  });

  // Fullscreen Toggle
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

  const ro = new ResizeObserver(() => game.chart.resize());
  ro.observe(byId<HTMLElement>('chartStage'));
  window.addEventListener('resize', () => game.chart.resize());

  // Start 60fps simulation loop
  game.startLoop();

  // Verification & automation hooks
  (window as unknown as Record<string, unknown>).__HOLD_ALL_IN__ = {
    getState: () => {
      const pos = game.getPositionSnapshot();
      const reality = game.getRealityStats();
      return {
        mode: game.getMode(),
        playMode: game.getPlayMode(),
        holding: game.isHolding(),
        leverage: game.getCurrentLeverage(),
        liquidationPrice: game.getLiquidationPrice(),
        candles: game.market.candles.length,
        roundElapsed: game.market.roundCandlesElapsed,
        price: game.market.getCurrentPrice(),
        stockPct: game.market.getStockPct(),
        scenarioId: game.getActiveScenario()?.id ?? null,
        totalScenarios: HISTORICAL_SCENARIOS.length,
        realSliceId: game.getActiveRealSlice()?.id ?? null,
        realSliceMeta: game.getActiveRealSlice()
          ? {
              id: game.getActiveRealSlice()!.id,
              symbol: game.getActiveRealSlice()!.symbol,
              name: game.getActiveRealSlice()!.name,
              market: game.getActiveRealSlice()!.market,
              startDate: game.getActiveRealSlice()!.startDate,
              endDate: game.getActiveRealSlice()!.endDate,
              regime: game.getActiveRealSlice()!.regime,
              buyHoldReturnPct: game.getActiveRealSlice()!.buyHoldReturnPct,
            }
          : null,
        totalRealSlices: REAL_MARKET_SLICES.length,
        currentDay: game.market.currentDay,
        totalDays: game.market.getTotalDays(),
        isRealMode: game.market.isRealMode(),
        overnightPauseRemaining: game.market.overnightPauseRemaining,
        preCloseWarningSec: game.market.getPreCloseWarningSec(),
        overnightGaps: game.market.overnightGaps,
        lockRemaining: pos?.lockRemaining ?? 0,
        sellQueued: pos?.sellQueued ?? false,
        pendingSell: pos?.pendingSell ? { ...pos.pendingSell } : null,
        isLimitDownPanic: game.market.isLimitDownPanic(),
        recentDrop15s: game.market.getRecentDropPct(1.5),
        activeFakeoutPhase: game.market.getActiveFakeoutPhase(),
        isPinbar: game.market.isCurrentCandlePinbar(),
        ...reality,
        activeNews: game.getActiveNews()
          ? {
              id: game.getActiveNews()!.spec.id,
              newsKind: game.getActiveNews()!.spec.newsKind,
              tagLabel: game.getActiveNews()!.spec.tagLabel,
              phase: game.getActiveNews()!.phase,
              countdownRemaining: game.getActiveNews()!.countdownRemaining,
              headline: game.getActiveNews()!.spec.headline,
            }
          : null,
        lastSummary: game.lastSummary,
      };
    },
    setPlayMode: (m: PlayMode) => game.setPlayMode(m),
    startNewRound: () => game.startNewRound(false),
    selectScenario: (id: string) => game.selectScenarioForTesting(id),
    selectRealSlice: (id: string) => game.selectRealSliceForTesting(id),
    pressHold: () => game.pressHold(),
    releaseHold: () => game.releaseHold(),
    setLeverage: (tier: LeverageTier) => game.setLeverage(tier),
    fastForwardSeconds: (sec: number, stepSec = 0.05) => {
      const steps = Math.max(1, Math.ceil(sec / stepSec));
      const dt = sec / steps;
      for (let i = 0; i < steps; i++) {
        game.update(dt, performance.now());
      }
    },
    renderPosterPreviewDataUrl: () => {
      if (!game.lastSummary) return null;
      const c = renderPosterCanvas(game.lastSummary, game.lastPosterData);
      return {
        width: c.width,
        height: c.height,
        dataUrl: c.toDataURL('image/png'),
      };
    },
  };
}

bootstrap();
