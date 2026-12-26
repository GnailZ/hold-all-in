/**
 * WeChat Group "Same-Tape PK" (同盘 PK) Viral Sharing Module.
 * - Enables WeChat share menu with shareTicket & Timeline support.
 * - Crafts provocative share titles and serializes exact tape lock params
 *   (mode, sliceId/scenarioId/seed, challengerRet, challengerAsset, challengerTrades, challengerTitle).
 * - Parses incoming challenge query via wx.getLaunchOptionsSync() and wx.onShow().
 * - Evaluates 3-way PK outcome: You vs Challenger vs Buy & Hold.
 */

import type { PlayMode, RoundSummary } from '../src/types';
import { getWx, type WxLaunchOptions, type WxSharePayload } from './wx-types';

export interface PkChallengeSpec {
  mode: PlayMode;
  sliceId?: string;
  scenarioId?: string;
  seed?: number;
  challengerRet: number; // ratio, e.g. 0.342 for +34.2%
  challengerAsset: number;
  challengerTrades: number;
  challengerTitle: string;
}

export interface PkOutcome {
  status: 'win' | 'lose' | 'tie';
  badgeText: string;
  headline: string;
  diffPct: number;
}

function formatSignedPct(val: number): string {
  const pct = val * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

function encodeQuery(params: Record<string, string | number | undefined>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === '') continue;
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return parts.join('&');
}

export function buildChallengeSharePayload(
  summary: RoundSummary | null,
  activeSeed?: number | null,
): WxSharePayload {
  if (!summary) {
    return {
      title: '10万元实盘盲测！你能在这根真实历史K线里跑赢躺平死拿吗？',
      query: '',
    };
  }

  const mode: PlayMode =
    summary.playMode === 'daily' ? 'daily-real' : summary.playMode;
  const retStr = formatSignedPct(summary.totalReturnPct);
  const alphaStr = formatSignedPct(summary.alphaPct);

  let title: string;
  if (summary.liquidated) {
    title = `${summary.maxLeverageUsed}x 杠杆直接爆仓归零！这根真实K线你能活过第40天吗？`;
  } else if (summary.totalReturnPct >= 0.25 && summary.beatBuyHold) {
    title = `我在这只隐藏真盘赚了 ${retStr}（跑赢躺平 ${alphaStr}），敢来打同一根K线吗？`;
  } else if (summary.beatBuyHold && summary.buyHoldReturnPct <= -0.1) {
    title = `大盘暴跌 ${formatSignedPct(summary.buyHoldReturnPct)} 我全身而退（${retStr}）！敢来同盘PK？`;
  } else if (summary.totalReturnPct >= 0) {
    title = `实盘盲测拿下 ${retStr}「${summary.personaTitle}」，来同一根K线比比盘感！`;
  } else {
    title = `在这根真实历史K线亏成「${summary.personaTitle}」(${retStr})，不服你来试试！`;
  }

  const query = encodeQuery({
    mode,
    sliceId: summary.realSliceId,
    scenarioId: summary.scenarioId,
    seed: activeSeed ?? undefined,
    challengerRet: summary.totalReturnPct.toFixed(4),
    challengerAsset: Math.round(summary.finalEquity),
    challengerTrades: summary.tradeCount,
    challengerTitle: summary.personaTitle,
  });

  return { title, query };
}

export function parseChallengeFromLaunch(
  opts?: WxLaunchOptions | null,
): PkChallengeSpec | null {
  const q = opts?.query;
  if (!q) return null;

  const rawMode = q.mode;
  if (
    rawMode !== 'real' &&
    rawMode !== 'daily-real' &&
    rawMode !== 'history' &&
    rawMode !== 'classic'
  ) {
    return null;
  }

  const sliceId = q.sliceId ? String(q.sliceId) : undefined;
  const scenarioId = q.scenarioId ? String(q.scenarioId) : undefined;
  const seedNum = q.seed !== undefined && q.seed !== '' ? Number(q.seed) : undefined;
  const seed = seedNum !== undefined && Number.isFinite(seedNum) ? seedNum : undefined;

  if ((rawMode === 'real' || rawMode === 'daily-real') && !sliceId) {
    return null;
  }
  if (rawMode === 'history' && !scenarioId) {
    return null;
  }

  const rawRet = Number(q.challengerRet);
  const challengerRet = Number.isFinite(rawRet) ? rawRet : 0;
  const rawAsset = Number(q.challengerAsset);
  const challengerAsset = Number.isFinite(rawAsset)
    ? rawAsset
    : Math.max(0, Math.round(100_000 * (1 + challengerRet)));
  const rawTrades = Number(q.challengerTrades);
  const challengerTrades = Number.isFinite(rawTrades) ? Math.max(0, Math.round(rawTrades)) : 0;
  const challengerTitle = q.challengerTitle ? decodeURIComponent(String(q.challengerTitle)) : '神秘操盘手';

  return {
    mode: rawMode,
    sliceId,
    scenarioId,
    seed,
    challengerRet,
    challengerAsset,
    challengerTrades,
    challengerTitle,
  };
}

export function evaluatePkOutcome(
  summary: RoundSummary,
  challenge: PkChallengeSpec,
): PkOutcome {
  const diffPct = summary.totalReturnPct - challenge.challengerRet;
  if (diffPct > 0.001) {
    return {
      status: 'win',
      badgeText: `⚔️ 同盘 PK 胜出！领先 ${formatSignedPct(diffPct)}`,
      headline: `成功碾压「${challenge.challengerTitle}」，快把战绩甩回群里！`,
      diffPct,
    };
  }
  if (diffPct < -0.001) {
    return {
      status: 'lose',
      badgeText: `⚔️ 同盘 PK 惜败 (${formatSignedPct(diffPct)})`,
      headline: `被「${challenge.challengerTitle}」压制，再来一局还是换盘反杀？`,
      diffPct,
    };
  }
  return {
    status: 'tie',
    badgeText: '⚔️ 同盘 PK 旗鼓相当！',
    headline: `和「${challenge.challengerTitle}」打成平手，再来一盘分胜负！`,
    diffPct: 0,
  };
}

export class SharePkManager {
  private activeChallenge: PkChallengeSpec | null = null;
  private getSharePayloadFn: () => WxSharePayload;
  private onChallengeIncoming: (spec: PkChallengeSpec) => void;

  constructor(
    getSharePayloadFn: () => WxSharePayload,
    onChallengeIncoming: (spec: PkChallengeSpec) => void,
  ) {
    this.getSharePayloadFn = getSharePayloadFn;
    this.onChallengeIncoming = onChallengeIncoming;
  }

  public init(): PkChallengeSpec | null {
    const runtime = getWx();
    try {
      runtime.showShareMenu?.({
        withShareTicket: true,
        menus: ['shareAppMessage', 'shareTimeline'],
      });
    } catch {
      // ignore on unsupported clients
    }

    try {
      runtime.onShareAppMessage?.(() => this.getSharePayloadFn());
      runtime.onShareTimeline?.(() => {
        const p = this.getSharePayloadFn();
        return { title: p.title, query: p.query };
      });
    } catch {
      // ignore
    }

    let initialChallenge: PkChallengeSpec | null = null;
    try {
      if (typeof runtime.getLaunchOptionsSync === 'function') {
        initialChallenge = parseChallengeFromLaunch(runtime.getLaunchOptionsSync());
      }
    } catch {
      // ignore
    }

    if (initialChallenge) {
      this.activeChallenge = initialChallenge;
    }

    try {
      runtime.onShow?.((res) => {
        const incoming = parseChallengeFromLaunch(res);
        if (incoming) {
          this.activeChallenge = incoming;
          this.onChallengeIncoming(incoming);
        }
      });
    } catch {
      // ignore
    }

    return initialChallenge;
  }

  public getActiveChallenge(): PkChallengeSpec | null {
    return this.activeChallenge;
  }

  public setActiveChallenge(spec: PkChallengeSpec | null): void {
    this.activeChallenge = spec;
  }

  public clearChallenge(): void {
    this.activeChallenge = null;
  }

  public shareCurrentChallenge(summary: RoundSummary | null, seed?: number | null): WxSharePayload {
    const payload = buildChallengeSharePayload(summary, seed);
    try {
      getWx().shareAppMessage?.(payload);
    } catch {
      // ignore
    }
    return payload;
  }

  /** Group share for free Daily Real-Market retry */
  public shareForDailyRetry(todayDate: string, sliceId?: string): void {
    const payload: WxSharePayload = {
      title: `今日真盘 #${todayDate} 太离谱了！谁能在这根隐藏日K里跑赢躺平死拿？`,
      query: sliceId ? `mode=daily-real&sliceId=${encodeURIComponent(sliceId)}` : '',
    };
    try {
      getWx().shareAppMessage?.(payload);
    } catch {
      // ignore
    }
  }
}
