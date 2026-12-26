/**
 * Pure IAA Rewarded Video Ad Module for《满仓拿住！》WeChat Mini Game.
 * Zero IAP / Zero intrusive interstitials — 100% compliant with license-free IAA Mini Game review.
 *
 * Replace the empty strings in AD_CONFIG with your WeChat Mini Game Traffic Master
 * (流量主) rewarded video ad unit IDs before production release.
 * When an adUnitId is empty (e.g. touristappid test mode), a 2-second Canvas simulated
 * rewarded video overlay runs automatically so the entire reward flow is verifiable end-to-end.
 */

import { getTodayDateKey } from '../src/scenarios';
import { platform } from '../src/platform';
import { getWx, type WxRewardedVideoAd } from './wx-types';

export const AD_CONFIG = {
  /** ⏳ 爆仓后时光倒流 5 秒复活 */
  rewindAdUnitId: '',
  /** 🔄 每日真盘完成后再战一次 */
  dailyRetryAdUnitId: '',
  /** 🎁 开局可选小增益（免佣券 / 强平护盾） */
  buffAdUnitId: '',
  /** 🔬 1~4 局时提前解锁深度交易性格诊断 */
  diagnosisAdUnitId: '',
};

export type AdPlacement = 'rewind' | 'daily-retry' | 'buff' | 'diagnosis';

export interface RewardedAdResult {
  rewarded: boolean;
  simulated: boolean;
  error?: string;
}

export interface SimulatedAdState {
  active: boolean;
  placement: AdPlacement;
  title: string;
  subtitle: string;
  durationSec: number;
  elapsedSec: number;
  completed: boolean;
}

const DAILY_RETRY_TICKET_KEY = 'hold_all_in_daily_retry_v1';
const SIMULATED_AD_DURATION_SEC = 2.0;

interface DailyRetryStore {
  date: string;
  tickets: number;
  usedRetries: number;
}

export class AdManager {
  private adInstances = new Map<string, WxRewardedVideoAd>();
  private simState: SimulatedAdState | null = null;
  private simResolver: ((res: RewardedAdResult) => void) | null = null;
  private onSimChange: (state: SimulatedAdState | null) => void;

  constructor(onSimChange: (state: SimulatedAdState | null) => void) {
    this.onSimChange = onSimChange;
  }

  public getSimulatedAdState(): SimulatedAdState | null {
    return this.simState;
  }

  public update(dt: number): void {
    if (!this.simState || !this.simState.active) return;
    if (!this.simState.completed) {
      this.simState.elapsedSec = Math.min(
        this.simState.durationSec,
        this.simState.elapsedSec + dt,
      );
      if (this.simState.elapsedSec >= this.simState.durationSec) {
        this.simState.completed = true;
      }
      this.onSimChange({ ...this.simState });
    }
  }

  /** Called when user taps Claim Reward (after countdown) or Skip (early = no reward) on simulated overlay */
  public finishSimulatedAd(claimReward: boolean): void {
    if (!this.simState || !this.simResolver) return;
    const rewarded = claimReward && this.simState.completed;
    const resolve = this.simResolver;
    this.simState = null;
    this.simResolver = null;
    this.onSimChange(null);
    resolve({ rewarded, simulated: true });
  }

  private getUnitId(placement: AdPlacement): string {
    switch (placement) {
      case 'rewind':
        return AD_CONFIG.rewindAdUnitId;
      case 'daily-retry':
        return AD_CONFIG.dailyRetryAdUnitId;
      case 'buff':
        return AD_CONFIG.buffAdUnitId;
      case 'diagnosis':
        return AD_CONFIG.diagnosisAdUnitId;
    }
  }

  public showRewardedAd(
    placement: AdPlacement,
    meta: { title: string; subtitle: string },
  ): Promise<RewardedAdResult> {
    const unitId = this.getUnitId(placement).trim();
    const runtime = getWx();

    // Test mode (touristappid / empty adUnitId) or runtime lacks rewarded video API
    if (!unitId || typeof runtime.createRewardedVideoAd !== 'function') {
      return this.runSimulatedAd(placement, meta);
    }

    return this.runRealWechatAd(unitId);
  }

  private runSimulatedAd(
    placement: AdPlacement,
    meta: { title: string; subtitle: string },
  ): Promise<RewardedAdResult> {
    if (this.simResolver) {
      this.finishSimulatedAd(false);
    }
    return new Promise<RewardedAdResult>((resolve) => {
      this.simResolver = resolve;
      this.simState = {
        active: true,
        placement,
        title: meta.title,
        subtitle: meta.subtitle,
        durationSec: SIMULATED_AD_DURATION_SEC,
        elapsedSec: 0,
        completed: false,
      };
      this.onSimChange({ ...this.simState });
    });
  }

  private runRealWechatAd(adUnitId: string): Promise<RewardedAdResult> {
    return new Promise<RewardedAdResult>((resolve) => {
      const runtime = getWx();
      let videoAd = this.adInstances.get(adUnitId);
      if (!videoAd && typeof runtime.createRewardedVideoAd === 'function') {
        videoAd = runtime.createRewardedVideoAd({ adUnitId });
        this.adInstances.set(adUnitId, videoAd);
      }
      if (!videoAd) {
        resolve({ rewarded: false, simulated: false, error: '激励视频组件不可用' });
        return;
      }

      let settled = false;
      const cleanup = () => {
        if (videoAd?.offClose) videoAd.offClose(handleClose);
        if (videoAd?.offError) videoAd.offError(handleError);
      };

      const finish = (res: RewardedAdResult) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(res);
      };

      const handleClose = (res: { isEnded?: boolean } | undefined) => {
        // Strictly check res.isEnded (true when finished watching, or older versions returning undefined)
        const isEnded = Boolean(res && res.isEnded);
        finish({ rewarded: isEnded, simulated: false });
      };

      const handleError = (err: { errMsg?: string; errCode?: number }) => {
        finish({
          rewarded: false,
          simulated: false,
          error: err?.errMsg || '广告加载失败，请稍后重试',
        });
      };

      videoAd.onClose(handleClose);
      videoAd.onError(handleError);

      videoAd
        .show()
        .catch(() =>
          videoAd!
            .load()
            .then(() => videoAd!.show())
            .catch((err: { errMsg?: string }) => {
              finish({
                rewarded: false,
                simulated: false,
                error: err?.errMsg || '暂无可用激励视频',
              });
            }),
        );
    });
  }

  // ---- Daily Real-Market Retry Ticket Persistence ----

  private static loadRetryStore(today = getTodayDateKey()): DailyRetryStore {
    try {
      const raw = platform.storage.getItem(DAILY_RETRY_TICKET_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<DailyRetryStore>;
        if (parsed.date === today) {
          return {
            date: today,
            tickets: typeof parsed.tickets === 'number' ? parsed.tickets : 0,
            usedRetries: typeof parsed.usedRetries === 'number' ? parsed.usedRetries : 0,
          };
        }
      }
    } catch {
      // ignore
    }
    return { date: today, tickets: 0, usedRetries: 0 };
  }

  private static saveRetryStore(store: DailyRetryStore): void {
    platform.storage.setItem(DAILY_RETRY_TICKET_KEY, JSON.stringify(store));
  }

  public static getDailyRetryTickets(today = getTodayDateKey()): number {
    return AdManager.loadRetryStore(today).tickets;
  }

  public static grantDailyRetryTicket(today = getTodayDateKey()): void {
    const store = AdManager.loadRetryStore(today);
    store.tickets += 1;
    AdManager.saveRetryStore(store);
  }

  public static consumeDailyRetryTicket(today = getTodayDateKey()): boolean {
    const store = AdManager.loadRetryStore(today);
    if (store.tickets <= 0) return false;
    store.tickets -= 1;
    store.usedRetries += 1;
    AdManager.saveRetryStore(store);
    return true;
  }
}
