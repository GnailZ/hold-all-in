import './style.css';
import { DiagnosisManager, renderDiagnosisPosterCanvas } from '../minigame/diagnosis';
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

function formatSignedPct(val: number): string {
  const pct = val * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

function formatDateDot(iso?: string): string {
  return iso ? iso.replace(/-/g, '.') : '';
}

function formatTimestamp(ts: number): string {
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

const MODE_NAMES: Record<PlayMode, string> = {
  real: '真实K线',
  'daily-real': '每日真盘',
  history: '历史剧本',
  classic: '经典随机',
};

const SWIPE_3X_PX = 38;
const SWIPE_5X_PX = 88;
const LOCK_RING_CIRCUMFERENCE = 2 * Math.PI * 50.5; // ~317.30

function bootstrap(): void {
  const viewport = byId<HTMLDivElement>('viewport');
  const liqFlash = byId<HTMLDivElement>('liqFlash');
  const canvas = byId<HTMLCanvasElement>('chartCanvas');

  // Top Minimal Header & Mode Trigger
  const btnModeTrigger = byId<HTMLButtonElement>('btnModeTrigger');
  const modeTriggerLabel = byId<HTMLSpanElement>('modeTriggerLabel');
  const dailyDoneDot = byId<HTMLSpanElement>('dailyDoneDot');
  const assetValue = byId<HTMLDivElement>('assetValue');
  const statusText = byId<HTMLSpanElement>('statusText');
  const progressTrack = byId<HTMLDivElement>('progressTrack');
  const progressFill = byId<HTMLDivElement>('progressFill');
  const topBannerLayer = byId<HTMLDivElement>('topBannerLayer');
  const calloutLayer = byId<HTMLDivElement>('calloutLayer');

  // Mode Bottom Sheet
  const modeSheetBackdrop = byId<HTMLDivElement>('modeSheetBackdrop');
  const modeSheetList = byId<HTMLDivElement>('modeSheetList');
  const sheetDailyFlag = byId<HTMLSpanElement>('sheetDailyFlag');
  const sheetButtons = Array.from(modeSheetList.querySelectorAll<HTMLButtonElement>('.sheet-item'));

  // News & Overnight Overlays
  const newsBanner = byId<HTMLDivElement>('newsBanner');
  const newsTag = byId<HTMLSpanElement>('newsTag');
  const newsTimer = byId<HTMLSpanElement>('newsTimer');
  const newsHeadline = byId<HTMLDivElement>('newsHeadline');
  const newsCountdownFill = byId<HTMLDivElement>('newsCountdownFill');
  const preCloseBanner = byId<HTMLDivElement>('preCloseBanner');
  const preCloseTimer = byId<HTMLSpanElement>('preCloseTimer');
  const overnightVeil = byId<HTMLDivElement>('overnightVeil');
  const overnightSub = byId<HTMLDivElement>('overnightSub');

  // Bottom Hold Button, Lock Ring & Minimal Leverage Rail
  const lockRingSvg = document.getElementById('lockRingSvg') as SVGSVGElement | null;
  const lockRingProgress = document.getElementById('lockRingProgress') as SVGCircleElement | null;
  const leverageRail = byId<HTMLDivElement>('leverageRail');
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

  // Result Modal
  const resultModal = byId<HTMLDivElement>('resultModal');
  const resultMetaLeft = byId<HTMLSpanElement>('resultMetaLeft');
  const resultMetaRight = byId<HTMLSpanElement>('resultMetaRight');
  const resultSubject = byId<HTMLHeadingElement>('resultSubject');
  const resultSymbol = byId<HTMLSpanElement>('resultSymbol');
  const resultSubjectNote = byId<HTMLParagraphElement>('resultSubjectNote');
  const resultReturn = byId<HTMLDivElement>('resultReturn');
  const resultHeroSub = byId<HTMLDivElement>('resultHeroSub');
  const resultQuote = byId<HTMLParagraphElement>('resultQuote');
  const pkYourReturn = byId<HTMLSpanElement>('pkYourReturn');
  const pkBhReturn = byId<HTMLSpanElement>('pkBhReturn');
  const pkVerdictLine = byId<HTMLDivElement>('pkVerdictLine');
  const statTrades = byId<HTMLSpanElement>('statTrades');
  const statBestTrade = byId<HTMLSpanElement>('statBestTrade');
  const statMaxDodged = byId<HTMLSpanElement>('statMaxDodged');
  const statRealityDrag = byId<HTMLSpanElement>('statRealityDrag');
  const btnPlayAgain = byId<HTMLButtonElement>('btnPlayAgain');
  const btnSavePoster = byId<HTMLButtonElement>('btnSavePoster');
  const btnCopyShare = byId<HTMLButtonElement>('btnCopyShare');
  const btnResultDiagnosis = byId<HTMLButtonElement>('btnResultDiagnosis');

  // History / Compendium / Diagnosis Modal
  const historyModal = byId<HTMLDivElement>('historyModal');
  const btnCloseHistory = byId<HTMLButtonElement>('btnCloseHistory');
  const tabRecords = byId<HTMLButtonElement>('tabRecords');
  const tabCompendium = byId<HTMLButtonElement>('tabCompendium');
  const tabDiagnosis = byId<HTMLButtonElement>('tabDiagnosis');
  const panelRecords = byId<HTMLDivElement>('panelRecords');
  const panelCompendium = byId<HTMLDivElement>('panelCompendium');
  const panelDiagnosis = byId<HTMLDivElement>('panelDiagnosis');
  const kpiBestEquity = byId<HTMLSpanElement>('kpiBestEquity');
  const kpiTotalRounds = byId<HTMLSpanElement>('kpiTotalRounds');
  const kpiBeatRate = byId<HTMLSpanElement>('kpiBeatRate');
  const dailyStatusBar = byId<HTMLDivElement>('dailyStatusBar');
  const historyList = byId<HTMLDivElement>('historyList');
  const btnClearHistory = byId<HTMLButtonElement>('btnClearHistory');
  const subCompReal = byId<HTMLButtonElement>('subCompReal');
  const subCompHistory = byId<HTMLButtonElement>('subCompHistory');
  const realCompendiumTabCount = byId<HTMLSpanElement>('realCompendiumTabCount');
  const compendiumTabCount = byId<HTMLSpanElement>('compendiumTabCount');
  const realCompendiumList = byId<HTMLDivElement>('realCompendiumList');
  const compendiumList = byId<HTMLDivElement>('compendiumList');
  const diagMeta = byId<HTMLDivElement>('diagMeta');
  const diagTitle = byId<HTMLDivElement>('diagTitle');
  const diagDisposition = byId<HTMLParagraphElement>('diagDisposition');
  const diagBars = byId<HTMLDivElement>('diagBars');
  const diagMetricsRow = byId<HTMLDivElement>('diagMetricsRow');
  const diagAdvice = byId<HTMLDivElement>('diagAdvice');
  const btnSaveDiagPoster = byId<HTMLButtonElement>('btnSaveDiagPoster');

  const stickyCallouts = new Map<string, { el: HTMLDivElement; timer: number }>();
  let shakeTimer: number | null = null;
  let lastNewsIdRendered: string | null = null;
  let currentResultSummary: RoundSummary | null = null;
  let currentPosterData: PosterRoundData | null = null;
  let historyTab: 'records' | 'compendium' | 'diagnosis' = 'records';
  let compendiumSub: 'real' | 'history' = 'real';
  let swipeDy = 0;

  const clearStickyCallouts = () => {
    stickyCallouts.forEach(({ el, timer }) => {
      window.clearTimeout(timer);
      el.classList.add('is-fading');
      window.setTimeout(() => el.remove(), 320);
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
      }, 480);
      return;
    }

    if (intensity >= 0.55) {
      if (shakeTimer !== null) window.clearTimeout(shakeTimer);
      viewport.classList.remove('shake-soft', 'shake-hard', 'shake-extreme');
      void viewport.offsetWidth;
      viewport.classList.add(intensity >= 0.82 ? 'shake-hard' : 'shake-soft');
      shakeTimer = window.setTimeout(() => {
        viewport.classList.remove('shake-soft', 'shake-hard');
      }, 320);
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
    window.setTimeout(() => pill.remove(), 2300);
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
          window.setTimeout(() => existing.el.remove(), 320);
          stickyCallouts.delete(payload.stickyKey!);
        }, 3800);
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
        window.setTimeout(() => el.remove(), 320);
        stickyCallouts.delete(payload.stickyKey!);
      }, 3800);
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
    while (transients.length > 2) {
      const oldest = transients.shift();
      oldest?.remove();
    }

    window.setTimeout(() => el.remove(), 2150);
  };

  const syncModeUI = (activeMode: PlayMode, dailyDone: boolean) => {
    modeTriggerLabel.textContent = MODE_NAMES[activeMode];
    dailyDoneDot.hidden = !dailyDone;
    sheetDailyFlag.hidden = !dailyDone;
    for (const btn of sheetButtons) {
      const m = btn.dataset.mode as PlayMode;
      btn.classList.toggle('is-active', m === activeMode);
    }
  };

  const openModeSheet = () => {
    modeSheetBackdrop.hidden = false;
    btnModeTrigger.setAttribute('aria-expanded', 'true');
    if (game.getMode() === 'playing' && !game.isHolding()) {
      game.setPaused(true);
    }
  };

  const closeModeSheet = () => {
    modeSheetBackdrop.hidden = true;
    btnModeTrigger.setAttribute('aria-expanded', 'false');
    if (historyModal.hidden && resultModal.hidden) {
      game.setPaused(false);
    }
  };

  const renderResultModal = (summary: RoundSummary, posterData: PosterRoundData) => {
    currentResultSummary = summary;
    currentPosterData = posterData;
    btnSavePoster.textContent = '保存海报';
    btnCopyShare.textContent = '复制战绩';

    const isRealRound = Boolean(summary.realSymbol && summary.realName);

    if (isRealRound) {
      const marketTxt = summary.realMarket ?? '';
      resultMetaLeft.textContent = `${formatDateDot(summary.realStartDate)} – ${formatDateDot(summary.realEndDate)} · ${marketTxt}`;
      const unlocked = summary.realUnlockedCount ?? 0;
      const total = summary.totalRealSlices ?? REAL_MARKET_SLICES.length;
      resultMetaRight.textContent = `真盘 ${unlocked}/${total}`;
      resultSubject.textContent = summary.realName ?? '';
      resultSymbol.textContent = summary.realSymbol ?? '';
      resultSymbol.hidden = false;
      resultSubjectNote.hidden = true;
    } else if (summary.scenarioTitle) {
      resultMetaLeft.textContent = '历史剧本揭晓';
      const unlocked = summary.unlockedCount ?? 0;
      const total = summary.totalScenarios ?? HISTORICAL_SCENARIOS.length;
      resultMetaRight.textContent = `剧本 ${unlocked}/${total}`;
      resultSubject.textContent = summary.scenarioTitle;
      resultSymbol.textContent = '';
      resultSymbol.hidden = true;
      resultSubjectNote.hidden = !summary.scenarioComment;
      resultSubjectNote.textContent = summary.scenarioComment ?? '';
    } else {
      resultMetaLeft.textContent = '经典随机盘口';
      resultMetaRight.textContent = `跑赢 ${summary.beatPct}% 散户`;
      resultSubject.textContent = summary.personaTitle;
      resultSymbol.textContent = '';
      resultSymbol.hidden = true;
      resultSubjectNote.hidden = true;
    }

    const isProfit = summary.totalPnl >= 0;
    const retTone = summary.liquidated ? 'text-profit' : isProfit ? 'text-profit' : 'text-loss';
    resultReturn.textContent = formatSignedPct(summary.totalReturnPct);
    resultReturn.className = `result-hero-return tabular-nums ${retTone}`;

    const liqNote = summary.liquidated ? '强平归零 · ' : '';
    resultHeroSub.textContent = `${liqNote}总资产 ${formatYuan(summary.finalEquity)} · ${summary.personaTitle}`;
    resultQuote.textContent = summary.personaQuote;

    // Borderless Comparison
    const bhRet = Number.isFinite(summary.buyHoldReturnPct) ? summary.buyHoldReturnPct : 0;
    const verdict = getBuyHoldVerdict(summary);

    pkYourReturn.textContent = formatSignedPct(summary.totalReturnPct);
    pkYourReturn.className = `compare-val tabular-nums ${retTone}`;

    pkBhReturn.textContent = formatSignedPct(bhRet);
    pkBhReturn.className = `compare-val tabular-nums ${bhRet >= 0 ? 'text-profit' : 'text-loss'}`;

    pkVerdictLine.textContent = `${verdict.badgeText} · ${verdict.comment}`;
    pkVerdictLine.className = `compare-verdict is-${verdict.variant}`;

    // Borderless 2x2 Metrics
    const levNote = summary.maxLeverageUsed > 1 ? ` · ${summary.maxLeverageUsed}x` : '';
    statTrades.textContent =
      summary.tradeCount > 0
        ? `${summary.tradeCount} 笔 · ${Math.round(summary.winRate * 100)}%${levNote}`
        : '0 笔';

    if (summary.tradeCount > 0 && summary.bestTradePct > 0) {
      statBestTrade.textContent = `+${(summary.bestTradePct * 100).toFixed(1)}%`;
      statBestTrade.className = 'metric-val tabular-nums text-profit';
    } else {
      statBestTrade.textContent = '--';
      statBestTrade.className = 'metric-val tabular-nums text-muted';
    }

    if (summary.maxDodgedAmount >= 500) {
      statMaxDodged.textContent = formatYuan(summary.maxDodgedAmount);
      statMaxDodged.className = 'metric-val tabular-nums text-gold';
    } else {
      statMaxDodged.textContent = '--';
      statMaxDodged.className = 'metric-val tabular-nums text-muted';
    }

    const drag = summary.totalRealityDrag ?? 0;
    statRealityDrag.textContent = drag > 0 ? `-${formatYuan(drag)}` : '¥0';
    statRealityDrag.className =
      drag > 0 ? 'metric-val tabular-nums' : 'metric-val tabular-nums text-muted';

    btnPlayAgain.textContent = summary.playMode === 'daily-real' ? '再战每日真盘' : '再来一局';
    resultModal.hidden = false;
  };

  const renderHistoryModal = () => {
    const store = HoldAllInGame.loadHistory();
    const realUnlockedCount = store.unlockedRealSliceIds.length;
    const totalReal = REAL_MARKET_SLICES.length;
    const unlockedScenarios = store.unlockedScenarioIds.length;
    const totalScenarios = HISTORICAL_SCENARIOS.length;

    const beatRatePct =
      store.realRoundsCount > 0
        ? Math.round((store.realBeatBuyHoldCount / store.realRoundsCount) * 100)
        : 0;

    kpiBestEquity.textContent = formatYuan(store.bestEquity);
    kpiTotalRounds.textContent = `${store.totalRounds} 局`;
    kpiBeatRate.textContent = store.realRoundsCount > 0 ? `${beatRatePct}%` : '--';

    realCompendiumTabCount.textContent = `${realUnlockedCount}/${totalReal}`;
    compendiumTabCount.textContent = `${unlockedScenarios}/${totalScenarios}`;

    const today = getTodayDateKey();
    const todayRec = store.dailyRealRecords[today];
    if (todayRec?.completed) {
      dailyStatusBar.hidden = false;
      dailyStatusBar.textContent = `今日真盘 #${today} · 最高 ${formatYuan(todayRec.bestEquity)} (${formatSignedPct(todayRec.bestReturnPct)})`;
    } else {
      dailyStatusBar.hidden = true;
    }

    // Tab states
    tabRecords.classList.toggle('is-active', historyTab === 'records');
    tabRecords.setAttribute('aria-selected', historyTab === 'records' ? 'true' : 'false');
    tabCompendium.classList.toggle('is-active', historyTab === 'compendium');
    tabCompendium.setAttribute('aria-selected', historyTab === 'compendium' ? 'true' : 'false');
    tabDiagnosis.classList.toggle('is-active', historyTab === 'diagnosis');
    tabDiagnosis.setAttribute('aria-selected', historyTab === 'diagnosis' ? 'true' : 'false');

    panelRecords.hidden = historyTab !== 'records';
    panelCompendium.hidden = historyTab !== 'compendium';
    panelDiagnosis.hidden = historyTab !== 'diagnosis';

    // Tab 1: Flat hairline records
    historyList.innerHTML = '';
    if (store.records.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'flat-empty';
      empty.textContent = '暂无对局记录，按住底部按钮开启第一局真实 K 线盲测。';
      historyList.appendChild(empty);
    } else {
      for (const r of store.records) {
        const row = document.createElement('div');
        row.className = 'flat-row';
        const isProfit = r.totalPnl >= 0;
        const subTitle =
          r.realName && r.realSymbol
            ? `${r.realName} (${r.realSymbol})`
            : r.scenarioTitle ?? '经典随机盘口';
        const levTxt = r.maxLeverageUsed > 1 ? ` · ${r.maxLeverageUsed}x` : '';
        row.innerHTML = `
          <div class="flat-row-left">
            <span class="flat-row-title"></span>
            <span class="flat-row-sub tabular-nums"></span>
          </div>
          <div class="flat-row-right tabular-nums">
            <span class="flat-row-primary ${isProfit ? 'text-profit' : 'text-loss'}"></span>
            <span class="flat-row-secondary"></span>
          </div>
        `;
        row.querySelector('.flat-row-title')!.textContent = subTitle;
        row.querySelector('.flat-row-sub')!.textContent =
          `${r.personaTitle} · ${r.tradeCount}笔${levTxt} · ${formatTimestamp(r.timestamp)}`;
        row.querySelector('.flat-row-primary')!.textContent = formatSignedPct(r.totalReturnPct);
        row.querySelector('.flat-row-secondary')!.textContent = formatYuan(r.finalEquity);
        historyList.appendChild(row);
      }
    }

    // Tab 2: Compendium
    subCompReal.classList.toggle('is-active', compendiumSub === 'real');
    subCompHistory.classList.toggle('is-active', compendiumSub === 'history');
    realCompendiumList.hidden = compendiumSub !== 'real';
    compendiumList.hidden = compendiumSub !== 'history';

    realCompendiumList.innerHTML = '';
    const realUnlockedSet = new Set(store.unlockedRealSliceIds);
    const sortedReal = [...REAL_MARKET_SLICES].sort((a, b) => {
      return (realUnlockedSet.has(a.id) ? 0 : 1) - (realUnlockedSet.has(b.id) ? 0 : 1);
    });
    for (const sl of sortedReal) {
      const isUnlocked = realUnlockedSet.has(sl.id);
      const row = document.createElement('div');
      row.className = `flat-row ${isUnlocked ? '' : 'is-locked'}`;
      row.innerHTML = `
        <div class="flat-row-left">
          <span class="flat-row-title"></span>
          <span class="flat-row-sub tabular-nums"></span>
        </div>
        <div class="flat-row-right tabular-nums">
          <span class="flat-row-primary"></span>
          <span class="flat-row-secondary"></span>
        </div>
      `;
      row.querySelector('.flat-row-title')!.textContent = isUnlocked
        ? `${sl.name} (${sl.symbol})`
        : `未解锁 · ${sl.market}标的`;
      row.querySelector('.flat-row-sub')!.textContent = isUnlocked
        ? `${formatDateDot(sl.startDate)} – ${formatDateDot(sl.endDate)} · ${sl.regimeLabel}`
        : `${sl.regimeLabel} · 完成真盘盲测解锁`;
      const prim = row.querySelector('.flat-row-primary')!;
      if (isUnlocked) {
        prim.textContent = formatSignedPct(sl.buyHoldReturnPct);
        prim.classList.add(sl.buyHoldReturnPct >= 0 ? 'text-profit' : 'text-loss');
        row.querySelector('.flat-row-secondary')!.textContent = '躺平收益';
      } else {
        prim.textContent = '--';
        prim.classList.add('text-muted');
      }
      realCompendiumList.appendChild(row);
    }

    compendiumList.innerHTML = '';
    const unlockedSet = new Set(store.unlockedScenarioIds);
    for (const sc of HISTORICAL_SCENARIOS) {
      const isUnlocked = unlockedSet.has(sc.id);
      const row = document.createElement('div');
      row.className = `flat-row ${isUnlocked ? '' : 'is-locked'}`;
      row.innerHTML = `
        <div class="flat-row-left">
          <span class="flat-row-title"></span>
          <span class="flat-row-sub"></span>
        </div>
        <div class="flat-row-right tabular-nums">
          <span class="flat-row-secondary"></span>
        </div>
      `;
      row.querySelector('.flat-row-title')!.textContent = isUnlocked
        ? sc.title
        : `未解锁 · ${sc.eraHint}`;
      row.querySelector('.flat-row-sub')!.textContent = isUnlocked
        ? sc.sharpComment
        : `${sc.summaryTag} · 在历史剧本模式中解锁`;
      row.querySelector('.flat-row-secondary')!.textContent = isUnlocked ? sc.yearLabel : '未解锁';
      compendiumList.appendChild(row);
    }

    // Tab 3: Trading Personality Diagnosis
    const report = DiagnosisManager.buildReport();
    diagMeta.textContent =
      report.realRounds > 0
        ? `基于 ${report.realRounds} 局真实日 K · ${report.totalTrades} 笔实盘成交`
        : '完成真实 K 线盲测自动生成画像';
    diagTitle.textContent = report.archetypeTitle;
    diagDisposition.textContent = report.dispositionSummary;

    diagBars.innerHTML = '';
    for (const dim of report.dimensions) {
      const item = document.createElement('div');
      item.className = 'diag-bar-item';
      const hasData = report.realRounds > 0;
      const pct = hasData ? dim.score : 0;
      item.innerHTML = `
        <div class="diag-bar-head">
          <div class="diag-bar-label-group">
            <span class="diag-bar-label"></span>
            <span class="diag-bar-note"></span>
          </div>
          <span class="diag-bar-score"></span>
        </div>
        <div class="diag-bar-track">
          <div class="diag-bar-fill"></div>
        </div>
      `;
      item.querySelector('.diag-bar-label')!.textContent = dim.label;
      item.querySelector('.diag-bar-note')!.textContent = hasData ? dim.note : '待测试';
      const scoreEl = item.querySelector('.diag-bar-score') as HTMLSpanElement;
      scoreEl.textContent = hasData ? String(dim.score) : '--';
      scoreEl.style.color = hasData ? dim.color : '#4B525B';
      const fillEl = item.querySelector('.diag-bar-fill') as HTMLDivElement;
      fillEl.style.width = `${pct}%`;
      fillEl.style.backgroundColor = dim.color;
      diagBars.appendChild(item);
    }

    diagMetricsRow.textContent =
      report.realRounds > 0
        ? `跑赢躺平 ${Math.round(report.beatBuyHoldRate * 100)}% · 追高 ${Math.round(report.chaseHighRate * 100)}% · 高杠杆 ${Math.round(report.highLevRate * 100)}% · 平均持仓 ${report.avgHoldDays.toFixed(1)} 天`
        : '先完成至少 1 局真实 K 线盲测即可查看完整处置效应与导出 9:16 诊断海报。';

    diagAdvice.innerHTML = '';
    for (const bullet of report.adviceBullets.slice(0, 2)) {
      const line = document.createElement('div');
      line.textContent = bullet.replace(/^•\s*/, '— ');
      diagAdvice.appendChild(line);
    }

    btnSaveDiagPoster.disabled = report.realRounds < 1;
    btnSaveDiagPoster.textContent = report.realRounds >= 1 ? '保存诊断海报' : '完成 1 局真盘后可导出海报';
  };

  // Instantiate core game engine
  const game = new HoldAllInGame(canvas, {
    onHudUpdate: (hud) => {
      syncModeUI(hud.playMode, hud.dailyCompletedToday);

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
        statusText.textContent = '按住下方按钮开一局';
        progressTrack.classList.remove('is-visible');
        progressFill.style.width = '0%';
      } else if (hud.mode === 'playing') {
        if (hud.playMode === 'real' || hud.playMode === 'daily-real') {
          statusText.textContent = `第 ${hud.currentDay} / ${hud.totalDays} 日`;
        } else {
          const secs = Math.ceil(hud.remainingSec);
          statusText.textContent = `Day ${hud.currentDay}/${hud.totalDays} · 剩余 ${secs}s`;
        }
        progressTrack.classList.add('is-visible');
        progressFill.style.width = `${(hud.progress * 100).toFixed(1)}%`;
      } else {
        statusText.textContent = `本局已收盘 · 成交 ${hud.tradeCount} 笔`;
        progressTrack.classList.add('is-visible');
        progressFill.style.width = '100%';
      }

      // Breaking News Strip sync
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
              ? `已抢跑 ${an.countdownRemaining.toFixed(1)}s`
              : `${an.countdownRemaining.toFixed(1)}s`;
          newsCountdownFill.style.width = `${(ratio * 100).toFixed(1)}%`;
        } else {
          newsTimer.textContent = an.spec.isTwist ? '反转兑现' : '盘口异动';
          newsCountdownFill.style.width = '0%';
        }
      } else {
        newsBanner.hidden = true;
        lastNewsIdRendered = null;
      }

      // Pre-close warning sync
      if (hud.preCloseWarningSec !== null && hud.overnightPauseRemaining <= 0) {
        preCloseBanner.hidden = false;
        preCloseBanner.classList.toggle('is-shifted', Boolean(hud.activeNews));
        preCloseTimer.textContent = `${hud.preCloseWarningSec.toFixed(1)}s`;
      } else {
        preCloseBanner.hidden = true;
      }

      // Overnight Auction Halt Veil sync
      if (hud.overnightPauseRemaining > 0) {
        overnightVeil.hidden = false;
        overnightSub.textContent = `Day ${hud.currentDay} → Day ${Math.min(hud.totalDays, hud.currentDay + 1)}`;
      } else {
        overnightVeil.hidden = true;
      }

      // Hairline 2px champagne gold 0.9s lock arc
      const showLockRing = hud.holding && hud.lockRemaining > 0 && !hud.pendingSell;
      if (lockRingSvg && lockRingProgress) {
        lockRingSvg.classList.toggle('is-visible', showLockRing);
        if (showLockRing) {
          const frac = Math.max(0, Math.min(1, hud.lockRemaining / hud.lockTotal));
          const offset = LOCK_RING_CIRCUMFERENCE * (1 - frac);
          lockRingProgress.style.strokeDashoffset = `${offset.toFixed(2)}`;
        }
      }

      // Matte Hold Button State Sync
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
      holdBtn.classList.toggle('is-sell-queued', isQueued);
      holdBtn.classList.toggle('is-matching', isMatching);
      holdBtn.classList.toggle('is-limit-down', isLimitDown);
      holdBtn.classList.toggle('is-overnight-halted', isOvernightHalted);

      // Minimal 1px Vertical Leverage Rail: visible ONLY while swiping up or leveraged
      const showLeverageRail = canAdjustLeverage && (swipeDy > 10 || lev > 1);
      leverageRail.classList.toggle('is-visible', showLeverageRail);
      for (const node of leverageNodes) {
        const tier = Number(node.dataset.tier) as LeverageTier;
        node.classList.toggle('is-active', tier === lev);
      }

      // Clean Minimal Button Labels
      if (isOvernightHalted) {
        holdBtnMain.textContent = '休市';
        holdBtnSub.textContent = '竞价中';
      } else if (isLimitDown) {
        holdBtnMain.textContent = '跌停排队';
        holdBtnSub.textContent = `${hud.pendingSell!.remaining.toFixed(1)}s`;
      } else if (isMatching) {
        holdBtnMain.textContent = '撮合中';
        holdBtnSub.textContent = '';
      } else if (isQueued) {
        holdBtnMain.textContent = '已挂卖单';
        holdBtnSub.textContent = `${hud.lockRemaining.toFixed(1)}s`;
      } else if (!hud.holding) {
        holdBtnMain.textContent = '按住';
        holdBtnSub.textContent = '买入';
      } else if (lev > 1) {
        holdBtnMain.textContent = `持仓中 · ${lev}x`;
        holdBtnSub.textContent = '';
      } else {
        holdBtnMain.textContent = '持仓中';
        holdBtnSub.textContent = '';
      }

      // Ultra-minimal bottom hint (4 chars while holding, 8 chars only in demo, blank during round idle)
      if (hud.holding && !isQueued && !isLimitDown && !isMatching) {
        controlHintText.textContent = '松手卖出';
        controlHint.classList.remove('is-empty');
      } else if (hud.mode === 'demo') {
        controlHintText.textContent = '按住买入 · 松手卖出';
        controlHint.classList.remove('is-empty');
      } else {
        controlHintText.textContent = '';
        controlHint.classList.add('is-empty');
      }
    },
    onTopBanner: showTopBanner,
    onCallout: showCallout,
    onClearStickyCallouts: clearStickyCallouts,
    onClearAllOverlays: clearAllOverlays,
    onAtmosphere: triggerAtmosphere,
    onRoundEnded: (summary, posterData) => {
      DiagnosisManager.recordRound(summary, game.getLastRoundTrades());
      renderResultModal(summary, posterData);
    },
  });

  // Mode Bottom Sheet Interactions
  btnModeTrigger.addEventListener('click', () => {
    game.sound.unlock();
    game.sound.playSoftClick();
    openModeSheet();
  });

  modeSheetBackdrop.addEventListener('click', (e) => {
    if (e.target === modeSheetBackdrop) closeModeSheet();
  });

  for (const btn of sheetButtons) {
    btn.addEventListener('click', () => {
      const targetMode = btn.dataset.mode as PlayMode;
      game.sound.unlock();
      game.sound.playSoftClick();
      closeModeSheet();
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
    swipeDy = 0;
    if (!spaceHeld) {
      game.releaseHold();
    }
  };

  holdBtn.addEventListener('pointerdown', (e) => {
    if (!historyModal.hidden || !resultModal.hidden || !modeSheetBackdrop.hidden) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    activePointerId = e.pointerId;
    pressStartY = e.clientY;
    swipeDy = 0;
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
    swipeDy = pressStartY - e.clientY; // positive when sliding UP
    const targetTier: LeverageTier = swipeDy >= SWIPE_5X_PX ? 5 : swipeDy >= SWIPE_3X_PX ? 3 : 1;
    game.setLeverage(targetTier);
    leverageRail.classList.toggle('is-visible', swipeDy > 10 || targetTier > 1);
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
    swipeDy = 0;
    game.releaseHold();
  });

  viewport.addEventListener('contextmenu', (e) => e.preventDefault());

  // Desktop Keyboard: Space to hold, W/ArrowUp/Shift to boost leverage, S/ArrowDown to reduce
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space') {
      if (!resultModal.hidden) {
        e.preventDefault();
        resultModal.hidden = true;
        game.startNewRound(false);
        return;
      }
      if (!historyModal.hidden || !modeSheetBackdrop.hidden) return;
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
      if (!modeSheetBackdrop.hidden) closeModeSheet();
      else if (!historyModal.hidden) closeHistory();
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
      btnSavePoster.textContent = '已保存海报';
      window.setTimeout(() => {
        btnSavePoster.textContent = '保存海报';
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
      btnCopyShare.textContent = '已复制';
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      btnCopyShare.textContent = '已复制';
    }
    window.setTimeout(() => {
      btnCopyShare.textContent = '复制战绩';
    }, 2000);
  });

  btnSaveDiagPoster.addEventListener('click', () => {
    const report = DiagnosisManager.buildReport();
    if (report.realRounds < 1) return;
    game.sound.playSoftClick();
    try {
      const diagCanvas = renderDiagnosisPosterCanvas(report) as HTMLCanvasElement;
      const dataUrl = diagCanvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `hold-all-in-diagnosis-${report.realRounds}r.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      btnSaveDiagPoster.textContent = '已保存诊断海报';
      window.setTimeout(() => {
        btnSaveDiagPoster.textContent = '保存诊断海报';
      }, 2000);
    } catch {
      btnSaveDiagPoster.textContent = '保存失败';
    }
  });

  // History / Compendium / Diagnosis Modal Actions
  const openHistory = (initialTab: 'records' | 'compendium' | 'diagnosis' = 'records') => {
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

  tabCompendium.addEventListener('click', () => {
    game.sound.playSoftClick();
    historyTab = 'compendium';
    renderHistoryModal();
  });

  tabDiagnosis.addEventListener('click', () => {
    game.sound.playSoftClick();
    historyTab = 'diagnosis';
    renderHistoryModal();
  });

  subCompReal.addEventListener('click', () => {
    game.sound.playSoftClick();
    compendiumSub = 'real';
    renderHistoryModal();
  });

  subCompHistory.addEventListener('click', () => {
    game.sound.playSoftClick();
    compendiumSub = 'history';
    renderHistoryModal();
  });

  btnHistory.addEventListener('click', () => {
    game.sound.unlock();
    game.sound.playSoftClick();
    openHistory('records');
  });

  btnCloseHistory.addEventListener('click', closeHistory);
  historyModal.addEventListener('click', (e) => {
    if (e.target === historyModal) closeHistory();
  });

  btnClearHistory.addEventListener('click', () => {
    HoldAllInGame.clearHistory();
    DiagnosisManager.clear();
    renderHistoryModal();
  });

  btnRestart.addEventListener('click', () => {
    game.sound.unlock();
    game.sound.playSoftClick();
    resultModal.hidden = true;
    historyModal.hidden = true;
    closeModeSheet();
    game.setPaused(false);
    game.startNewRound(false);
  });

  btnPlayAgain.addEventListener('click', () => {
    game.sound.unlock();
    game.sound.playSoftClick();
    resultModal.hidden = true;
    game.startNewRound(false);
  });

  btnResultDiagnosis.addEventListener('click', () => {
    game.sound.playSoftClick();
    resultModal.hidden = true;
    openHistory('diagnosis');
  });

  btnSound.addEventListener('click', () => {
    game.sound.toggleMute();
    syncMuteIcon();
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
        totalRealSlices: REAL_MARKET_SLICES.length,
        currentDay: game.market.currentDay,
        totalDays: game.market.getTotalDays(),
        isRealMode: game.market.isRealMode(),
        overnightPauseRemaining: game.market.overnightPauseRemaining,
        preCloseWarningSec: game.market.getPreCloseWarningSec(),
        lockRemaining: pos?.lockRemaining ?? 0,
        sellQueued: pos?.sellQueued ?? false,
        pendingSell: pos?.pendingSell ? { ...pos.pendingSell } : null,
        ...reality,
        lastSummary: game.lastSummary,
        diagnosis: DiagnosisManager.buildReport(),
      };
    },
    setPlayMode: (m: PlayMode) => game.setPlayMode(m),
    startNewRound: () => game.startNewRound(false),
    selectScenario: (id: string) => game.selectScenarioForTesting(id),
    selectRealSlice: (id: string) => game.selectRealSliceForTesting(id),
    pressHold: () => game.pressHold(),
    releaseHold: () => game.releaseHold(),
    setLeverage: (tier: LeverageTier) => {
      game.setLeverage(tier);
      leverageRail.classList.toggle('is-visible', tier > 1);
    },
    openModeSheet: () => openModeSheet(),
    closeModeSheet: () => closeModeSheet(),
    openHistoryTab: (tab: 'records' | 'compendium' | 'diagnosis') => openHistory(tab),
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
    renderDiagnosisPosterDataUrl: () => {
      const report = DiagnosisManager.buildReport();
      const c = renderDiagnosisPosterCanvas(report) as HTMLCanvasElement;
      return {
        width: c.width,
        height: c.height,
        dataUrl: c.toDataURL('image/png'),
      };
    },
  };
}

bootstrap();
