/**
 * 《满仓拿住！》WeChat Mini Game Entry Point (Pure IAA / License-Free Compliant).
 * Zero DOM APIs — exclusively uses wx.* runtime APIs + Canvas 2D + shared src/ core engine.
 */

import { HoldAllInGame } from '../src/game';
import { platform } from '../src/platform';
import { renderPosterCanvas } from '../src/poster';
import { getTodayDateKey } from '../src/scenarios';
import type { PlayMode, PosterRoundData, RoundSummary } from '../src/types';
import { AdManager } from './ads';
import { MiniGameCanvasUI } from './canvas-ui';
import { DiagnosisManager, renderDiagnosisPosterCanvas } from './diagnosis';
import { saveCanvasToPhotosAlbum } from './poster-save';
import {
  SharePkManager,
  buildChallengeSharePayload,
  evaluatePkOutcome,
  type PkChallengeSpec,
} from './share';
import { getWx } from './wx-types';

function bootstrapMiniGame(): void {
  const runtime = getWx();
  const mainCanvas = runtime.createCanvas();

  let game!: HoldAllInGame;
  let ui!: MiniGameCanvasUI;
  let share!: SharePkManager;

  const ads = new AdManager((simState) => {
    ui.setSimulatedAd(simState);
    if (game) {
      game.setPaused(Boolean(simState?.active));
    }
  });

  const canStartDailyRealNow = (): boolean => {
    const today = getTodayDateKey();
    const store = HoldAllInGame.loadHistory();
    const completedToday = Boolean(store.dailyRealRecords[today]?.completed);
    if (!completedToday) return true;
    return AdManager.getDailyRetryTickets(today) > 0;
  };

  const startDailyWithTicketIfNeeded = (): boolean => {
    const today = getTodayDateKey();
    const store = HoldAllInGame.loadHistory();
    const completedToday = Boolean(store.dailyRealRecords[today]?.completed);
    if (!completedToday) return true;
    return AdManager.consumeDailyRetryTicket(today);
  };

  const applyIncomingChallenge = (spec: PkChallengeSpec) => {
    ui.closeModal();
    ui.setChallenge(spec);
    game.setChallengeLock({
      playMode: spec.mode,
      sliceId: spec.sliceId,
      scenarioId: spec.scenarioId,
      seed: spec.seed,
    });
    ui.showToast(`已锁定同盘 PK · 目标 ${spec.challengerRet >= 0 ? '+' : ''}${(spec.challengerRet * 100).toFixed(1)}%`);
  };

  ui = new MiniGameCanvasUI(mainCanvas, {
    onSelectMode(mode: PlayMode) {
      if (share.getActiveChallenge()) {
        share.clearChallenge();
        ui.setChallenge(null);
        game.setChallengeLock(null);
      }
      game.setPlayMode(mode);
      ui.showToast(
        mode === 'real'
          ? '已切换：真实K线盲测'
          : mode === 'daily-real'
            ? '已切换：每日真盘挑战'
            : mode === 'history'
              ? '已切换：历史剧本盲盒'
              : '已切换：经典随机盘口',
        1400,
      );
    },

    onRestart() {
      if (game.getPlayMode() === 'daily-real' && !canStartDailyRealNow()) {
        ui.openDailyRetryModal();
        return;
      }
      if (game.getPlayMode() === 'daily-real') {
        startDailyWithTicketIfNeeded();
      }
      ui.closeModal();
      game.setPlayMode(game.getPlayMode());
      game.startNewRound(false);
    },

    onToggleSound() {
      const muted = game.sound.toggleMute();
      ui.showToast(muted ? '音效已静音' : '音效已开启', 1200);
    },

    onSharePk() {
      const payload = share.shareCurrentChallenge(game.lastSummary, game.getActiveSeed());
      ui.showToast('已拉起微信群同盘 PK 分享', 2000);
      void payload;
    },

    onExitPkChallenge() {
      share.clearChallenge();
      ui.setChallenge(null);
      game.setChallengeLock(null);
      game.setPlayMode(game.getPlayMode());
      ui.showToast('已退出同盘 PK 模式', 1400);
    },

    async onArmBuff(buff: 'feeFree' | 'liqShield') {
      const armed = game.getArmedBuffs();
      if (armed[buff]) {
        ui.showToast('该增益已装备，按住底部按钮立即开局！', 1600);
        return;
      }
      const res = await ads.showRewardedAd('buff', {
        title: buff === 'feeFree' ? '领取本局免佣券' : '领取本局强平护盾',
        subtitle:
          buff === 'feeFree'
            ? '本局买卖零手续费，高频做 T 无负担'
            : '抵挡 1 次爆仓强平，自动平仓保住 15% 残血',
      });
      if (res.rewarded) {
        game.setRoundBuffs(buff === 'feeFree' ? { feeFree: true } : { liqShield: true });
        ui.showToast(buff === 'feeFree' ? '本局免佣券已装备' : '本局强平护盾已装备', 1800);
      } else if (res.error) {
        ui.showToast(res.error, 2000);
      } else {
        ui.showToast('需完整观看激励视频才能领取增益', 1800);
      }
    },

    onHoldButtonPress() {
      if (game.getMode() === 'demo' && game.getPlayMode() === 'daily-real') {
        if (!canStartDailyRealNow()) {
          ui.openDailyRetryModal();
          return;
        }
        startDailyWithTicketIfNeeded();
      }
      game.pressHold();
    },

    async onAcceptRewind() {
      const res = await ads.showRewardedAd('rewind', {
        title: '时光倒流 5 秒复活',
        subtitle: '回溯至 5 秒前 K 线与净值重新抉择',
      });
      if (res.rewarded) {
        ui.closeModal();
        const ok = game.rewindFiveSeconds();
        if (!ok) {
          game.declineRewindAndFinish();
        }
      } else {
        ui.showToast(res.error || '未看完视频，未能时光倒流', 1800);
      }
    },

    onDeclineRewind() {
      ui.closeModal();
      game.declineRewindAndFinish();
    },

    async onDailyRetryWatchAd() {
      const res = await ads.showRewardedAd('daily-retry', {
        title: '每日真盘再战一次',
        subtitle: '看完激励视频立即获得 1 次今日真盘挑战机会',
      });
      if (res.rewarded) {
        AdManager.grantDailyRetryTicket();
        startDailyWithTicketIfNeeded();
        ui.closeModal();
        game.startNewRound(false);
        ui.showToast('已开启每日真盘再战', 1800);
      } else {
        ui.showToast(res.error || '未看完视频，未能获得再战次数', 1800);
      }
    },

    onDailyRetryShare() {
      const slice = game.getActiveRealSlice();
      share.shareForDailyRetry(getTodayDateKey(), slice?.id);
      AdManager.grantDailyRetryTicket();
      startDailyWithTicketIfNeeded();
      ui.closeModal();
      game.startNewRound(false);
      ui.showToast('转发群聊成功 · 免费再战每日真盘', 2000);
    },

    onPlayAgain() {
      if (game.getPlayMode() === 'daily-real' && !canStartDailyRealNow()) {
        ui.openDailyRetryModal();
        return;
      }
      if (game.getPlayMode() === 'daily-real') {
        startDailyWithTicketIfNeeded();
      }
      ui.closeModal();
      game.startNewRound(false);
    },

    async onSaveBattlePoster() {
      if (!game.lastSummary) return;
      const pk = share.getActiveChallenge();
      const pkBanner = pk ? evaluatePkOutcome(game.lastSummary, pk).badgeText : undefined;
      const posterCanvas = renderPosterCanvas(game.lastSummary, game.lastPosterData, {
        footerTagline: '微信搜《满仓拿住！》· 真实历史原生日K盲测',
        footerUrl: '零内购纯实力 · 你能跑赢躺平死拿吗？',
        pkBanner,
      });
      const res = await saveCanvasToPhotosAlbum(posterCanvas);
      ui.showToast(res.message, 2400);
    },

    async onSaveDiagnosisPoster() {
      const report = DiagnosisManager.buildReport();
      const posterCanvas = renderDiagnosisPosterCanvas(report);
      const res = await saveCanvasToPhotosAlbum(posterCanvas);
      ui.showToast(res.message, 2400);
    },

    async onUnlockDiagnosisByAd() {
      const res = await ads.showRewardedAd('diagnosis', {
        title: '提前解锁深度交易性格诊断',
        subtitle: '立即查看你的真实处置效应实测与盘感复盘建议',
      });
      if (res.rewarded) {
        DiagnosisManager.unlockDeepByAd();
        ui.showToast('深度交易性格诊断已解锁', 2000);
      } else {
        ui.showToast(res.error || '需完整观看视频才能提前解锁', 1800);
      }
    },

    onFinishSimulatedAd(claim: boolean) {
      ads.finishSimulatedAd(claim);
    },
  });

  game = new HoldAllInGame(
    mainCanvas,
    {
      onHudUpdate(hud) {
        ui.setHud(hud);
      },
      onTopBanner(text, variant) {
        ui.pushTopBanner(text, variant);
      },
      onCallout(payload) {
        ui.pushCallout(payload);
      },
      onClearStickyCallouts() {
        ui.clearStickyCallouts();
      },
      onClearAllOverlays() {
        ui.clearAllOverlays();
      },
      onAtmosphere(kind, intensity) {
        ui.triggerAtmosphere(kind, intensity);
      },
      onLiquidationOfferRewind(info) {
        ui.openRewindModal(info.cause, info.rewindSecAvailable);
        return true;
      },
      onRoundEnded(summary: RoundSummary, posterData: PosterRoundData) {
        DiagnosisManager.recordRound(summary, game.getLastRoundTrades());
        ui.openResultModal(summary, posterData);
      },
    },
    { managedChart: true },
  );

  ui.attachGame(game);

  share = new SharePkManager(
    () => buildChallengeSharePayload(game.lastSummary, game.getActiveSeed()),
    (incoming) => applyIncomingChallenge(incoming),
  );

  const initialPk = share.init();
  if (initialPk) {
    applyIncomingChallenge(initialPk);
  }

  // Pause simulation cleanly when Mini Game goes to background
  runtime.onHide?.(() => {
    game.setPaused(true);
  });
  runtime.onShow?.(() => {
    if (!ads.getSimulatedAdState()?.active) {
      game.setPaused(false);
    }
  });

  // Unified 60fps Main Loop
  let lastMs = platform.now();
  const loop = (nowMs: number) => {
    const dt = Math.min(0.06, Math.max(0.001, (nowMs - lastMs) / 1000));
    lastMs = nowMs;

    ads.update(dt);
    ui.updateEffects(dt);
    if (!ads.getSimulatedAdState()?.active) {
      game.updateLogic(dt, nowMs);
    }
    ui.renderFrame(dt, nowMs);
    platform.raf(loop);
  };
  platform.raf(loop);

  // Lightweight inspection handle for preview / automated verification (zero DOM)
  (globalThis as Record<string, unknown>).__HOLD_ALL_IN_MG__ = {
    getState: () => ({
      mode: game.getMode(),
      playMode: game.getPlayMode(),
      equity: game.getRealityStats().equity,
      leverage: game.getCurrentLeverage(),
      liquidationPrice: game.getLiquidationPrice(),
      holding: game.isHolding(),
      awaitingRewind: game.isAwaitingRewind(),
      modal: ui.getModal()?.kind ?? null,
      simAd: ads.getSimulatedAdState(),
      challenge: share.getActiveChallenge(),
      realSliceId: game.getActiveRealSlice()?.id ?? null,
      day: game.market.currentDay,
      candlesCount: game.market.candles.length,
      layout: ui.layout,
      diagnosis: DiagnosisManager.buildReport(),
      armedBuffs: game.getArmedBuffs(),
      hitBoxes: ui.listHitBoxIds(),
    }),
    getHitBox: (id: string) => ui.getHitBoxRect(id),
    selectRealSlice: (sliceId: string) => game.selectRealSliceForTesting(sliceId),
    selectScenario: (scenarioId: string) => game.selectScenarioForTesting(scenarioId),
    applyPkChallenge: (spec: PkChallengeSpec) => applyIncomingChallenge(spec),
    openModeSheet: () => ui.openModeSheet(),
    openHistoryTab: (tab: 'records' | 'compendium' | 'diagnosis') => ui.openHistoryModal(tab),
    fastForwardSeconds: (sec: number) => {
      const steps = Math.ceil(sec / 0.05);
      let now = platform.now();
      for (let i = 0; i < steps; i++) {
        now += 50;
        if (game.isAwaitingRewind() || game.getMode() === 'ended') break;
        game.updateLogic(0.05, now);
      }
      ui.renderFrame(0.016, now);
    },
    renderPostersCheck: () => {
      const report = DiagnosisManager.buildReport();
      const diagCanvas = renderDiagnosisPosterCanvas(report);
      const battleCanvas = game.lastSummary
        ? renderPosterCanvas(game.lastSummary, game.lastPosterData)
        : null;
      return {
        diagnosisPoster: {
          width: diagCanvas.width,
          height: diagCanvas.height,
          dataUrl: typeof diagCanvas.toDataURL === 'function' ? diagCanvas.toDataURL('image/png') : null,
        },
        battlePoster: battleCanvas
          ? {
              width: battleCanvas.width,
              height: battleCanvas.height,
              dataUrl: typeof battleCanvas.toDataURL === 'function' ? battleCanvas.toDataURL('image/png') : null,
            }
          : null,
      };
    },
  };
}

bootstrapMiniGame();
