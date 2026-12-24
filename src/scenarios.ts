import type { HistoricalScenario, NewsEventSpec } from './types';

/** Deterministic PRNG (Mulberry32) */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a 32-bit string hash */
export function hashStringToSeed(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Returns local calendar date as YYYY-MM-DD */
export function getTodayDateKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * 10 Iconic Historical Market Scenarios (~122-128 candles each, ~55-58s per round)
 * IMPORTANT: In-round headlines and eraHints NEVER reveal real ticker/company names.
 */
export const HISTORICAL_SCENARIOS: HistoricalScenario[] = [
  {
    id: 'gme-2021',
    title: '2021 GameStop（GME）世纪逼空',
    shortName: 'GameStop 逼空',
    eraHint: '神秘标的 · 2021 年冬',
    yearLabel: '2021',
    summaryTag: '美股史诗逼空',
    sharpComment: '在拔网线前松手的，才是传奇。',
    baseSeed: 20210128,
    roundCandles: 124,
    priceFloorRatio: 0.28,
    priceCeilingRatio: 5.5,
    segments: [
      { phase: 'consolidation', candles: 10, driftPerCandle: 0.004, volatility: 0.02, volumeBoost: 0.38 },
      { phase: 'shakeout', candles: 6, driftPerCandle: -0.014, volatility: 0.024, volumeBoost: 0.5 },
      { phase: 'rally', candles: 14, driftPerCandle: 0.044, volatility: 0.032, volumeBoost: 0.8 },
      { phase: 'parabolic', candles: 18, driftPerCandle: 0.068, volatility: 0.048, volumeBoost: 1.0 },
      { phase: 'divergence', candles: 6, driftPerCandle: 0.004, volatility: 0.062, volumeBoost: 1.0 },
      { phase: 'crash', candles: 15, driftPerCandle: -0.064, volatility: 0.048, volumeBoost: 0.98 },
      { phase: 'consolidation', candles: 11, driftPerCandle: -0.008, volatility: 0.034, volumeBoost: 0.55 },
      { phase: 'rebound', candles: 14, driftPerCandle: 0.056, volatility: 0.042, volumeBoost: 0.92 },
      { phase: 'parabolic', candles: 10, driftPerCandle: 0.052, volatility: 0.048, volumeBoost: 0.96 },
      { phase: 'divergence', candles: 6, driftPerCandle: -0.012, volatility: 0.054, volumeBoost: 0.9 },
      { phase: 'crash', candles: 14, driftPerCandle: -0.042, volatility: 0.04, volumeBoost: 0.84 },
    ],
    newsEvents: [
      {
        id: 'gme-n1',
        triggerCandle: 16,
        tagType: 'flash',
        tagLabel: '⚡ 盘中急电',
        headline: '海外散户社区百万用户齐喊“钻石手”，看涨期权被一扫而空',
        isTwist: false,
        impactCandles: 5,
        impactDriftPerCandle: 0.072,
        impactVolatility: 0.042,
        impactVolumeBoost: 1.0,
      },
      {
        id: 'gme-n2',
        triggerCandle: 51,
        tagType: 'bear',
        tagLabel: '🔴 突发利空',
        headline: '多家主流互联网券商突发通知：拔掉买单网线，仅允许平仓卖出！',
        isTwist: false,
        impactCandles: 6,
        impactDriftPerCandle: -0.088,
        impactVolatility: 0.052,
        impactVolumeBoost: 1.0,
      },
      {
        id: 'gme-n3',
        triggerCandle: 78,
        tagType: 'rumor',
        tagLabel: '🟡 小道消息',
        headline: '华尔街传空头机构已全部认输平仓，世纪逼空闹剧彻底落幕',
        isTwist: true,
        twistCallout: '假利空洗盘！二波暴力逼空再起',
        impactCandles: 6,
        impactDriftPerCandle: 0.078,
        impactVolatility: 0.046,
        impactVolumeBoost: 1.0,
      },
    ],
  },
  {
    id: 'luna-2022',
    title: '2022 LUNA 死亡螺旋归零',
    shortName: 'LUNA 归零',
    eraHint: '神秘标的 · 2022 年春',
    yearLabel: '2022',
    summaryTag: '加密史诗归零',
    sharpComment: '抄底一时爽，归零火葬场——跌了90%后还能再腰斩三次。',
    baseSeed: 20220509,
    roundCandles: 122,
    priceFloorRatio: 0.03,
    priceCeilingRatio: 2.6,
    segments: [
      { phase: 'consolidation', candles: 12, driftPerCandle: 0.012, volatility: 0.018, volumeBoost: 0.4 },
      { phase: 'rally', candles: 10, driftPerCandle: 0.024, volatility: 0.024, volumeBoost: 0.58 },
      { phase: 'crash', candles: 14, driftPerCandle: -0.038, volatility: 0.038, volumeBoost: 0.86 },
      { phase: 'rebound', candles: 11, driftPerCandle: 0.032, volatility: 0.036, volumeBoost: 0.8 },
      { phase: 'divergence', candles: 5, driftPerCandle: -0.014, volatility: 0.046, volumeBoost: 0.9 },
      { phase: 'crash', candles: 18, driftPerCandle: -0.068, volatility: 0.05, volumeBoost: 1.0 },
      { phase: 'rebound', candles: 7, driftPerCandle: 0.026, volatility: 0.048, volumeBoost: 0.84 },
      { phase: 'crash', candles: 25, driftPerCandle: -0.088, volatility: 0.056, volumeBoost: 1.0 },
      { phase: 'crash', candles: 20, driftPerCandle: -0.072, volatility: 0.048, volumeBoost: 0.94 },
    ],
    newsEvents: [
      {
        id: 'luna-n1',
        triggerCandle: 20,
        tagType: 'bear',
        tagLabel: '🔴 突发利空',
        headline: '链上巨鲸连续砸盘数亿美元，核心算法锚定汇率跌破 0.98！',
        isTwist: false,
        impactCandles: 5,
        impactDriftPerCandle: -0.062,
        impactVolatility: 0.044,
        impactVolumeBoost: 0.96,
      },
      {
        id: 'luna-n2',
        triggerCandle: 47,
        tagType: 'rumor',
        tagLabel: '🟡 小道消息',
        headline: '创始人发推“正在部署巨额护盘资金，稳住别慌”，抄底盘涌入',
        isTwist: true,
        twistCallout: '护盘失败！死亡螺旋全面失控',
        impactCandles: 7,
        impactDriftPerCandle: -0.085,
        impactVolatility: 0.055,
        impactVolumeBoost: 1.0,
      },
      {
        id: 'luna-n3',
        triggerCandle: 75,
        tagType: 'bear',
        tagLabel: '🔴 突发利空',
        headline: '铸造套利机制彻底崩溃，流通供应量单日暴增百倍奔向归零！',
        isTwist: false,
        impactCandles: 8,
        impactDriftPerCandle: -0.105,
        impactVolatility: 0.058,
        impactVolumeBoost: 1.0,
      },
    ],
  },
  {
    id: 'ashare-924',
    title: '2024 A 股「924」史诗暴涨',
    shortName: 'A股 924 行情',
    eraHint: '神秘标的 · 2024 年秋',
    yearLabel: '2024',
    summaryTag: '史诗级政策牛',
    sharpComment: '牛市最怕的不是踏空，是国庆归来那根天量长上影。',
    baseSeed: 20240924,
    roundCandles: 124,
    priceFloorRatio: 0.4,
    priceCeilingRatio: 4.5,
    segments: [
      { phase: 'shakeout', candles: 14, driftPerCandle: -0.015, volatility: 0.018, volumeBoost: 0.34 },
      { phase: 'consolidation', candles: 6, driftPerCandle: -0.004, volatility: 0.016, volumeBoost: 0.32 },
      { phase: 'rally', candles: 16, driftPerCandle: 0.042, volatility: 0.028, volumeBoost: 0.82 },
      { phase: 'parabolic', candles: 18, driftPerCandle: 0.058, volatility: 0.036, volumeBoost: 1.0 },
      { phase: 'rally', candles: 14, driftPerCandle: 0.038, volatility: 0.034, volumeBoost: 0.96 },
      { phase: 'parabolic', candles: 14, driftPerCandle: 0.054, volatility: 0.044, volumeBoost: 1.0 },
      { phase: 'divergence', candles: 6, driftPerCandle: -0.008, volatility: 0.066, volumeBoost: 1.0 },
      { phase: 'crash', candles: 14, driftPerCandle: -0.052, volatility: 0.046, volumeBoost: 0.96 },
      { phase: 'rebound', candles: 10, driftPerCandle: 0.028, volatility: 0.036, volumeBoost: 0.82 },
      { phase: 'consolidation', candles: 12, driftPerCandle: 0.006, volatility: 0.028, volumeBoost: 0.65 },
    ],
    newsEvents: [
      {
        id: '924-n1',
        triggerCandle: 18,
        tagType: 'bull',
        tagLabel: '🟢 突发消息',
        headline: '重磅金融发布会打出降准降息组合拳，创设专项流动性支持工具！',
        isTwist: false,
        impactCandles: 6,
        impactDriftPerCandle: 0.068,
        impactVolatility: 0.035,
        impactVolumeBoost: 1.0,
      },
      {
        id: '924-n2',
        triggerCandle: 55,
        tagType: 'flash',
        tagLabel: '⚡ 盘中急电',
        headline: '多地券商周末加班开户排长队，交易所罕见出现成交拥堵！',
        isTwist: false,
        impactCandles: 5,
        impactDriftPerCandle: 0.064,
        impactVolatility: 0.042,
        impactVolumeBoost: 1.0,
      },
      {
        id: '924-n3',
        triggerCandle: 84,
        tagType: 'rumor',
        tagLabel: '🟡 小道消息',
        headline: '万亿场外新股民开盘排队进场，全网刷屏“十年大牛市才刚起步”',
        isTwist: true,
        twistCallout: '利好出尽！天量获利盘反手砸盘',
        impactCandles: 7,
        impactDriftPerCandle: -0.072,
        impactVolatility: 0.054,
        impactVolumeBoost: 1.0,
      },
    ],
  },
  {
    id: 'ashare-2015',
    title: '2015 A 股杠杆牛与股灾',
    shortName: '2015 杠杆牛',
    eraHint: '神秘标的 · 2015 年夏',
    yearLabel: '2015',
    summaryTag: '疯牛与去杠杆',
    sharpComment: '借来的子弹打出去最爽，爆仓时连本带利一起还。',
    baseSeed: 20150615,
    roundCandles: 125,
    priceFloorRatio: 0.25,
    priceCeilingRatio: 4.0,
    segments: [
      { phase: 'rally', candles: 18, driftPerCandle: 0.028, volatility: 0.022, volumeBoost: 0.65 },
      { phase: 'parabolic', candles: 22, driftPerCandle: 0.054, volatility: 0.036, volumeBoost: 0.96 },
      { phase: 'divergence', candles: 6, driftPerCandle: -0.006, volatility: 0.052, volumeBoost: 1.0 },
      { phase: 'crash', candles: 16, driftPerCandle: -0.056, volatility: 0.042, volumeBoost: 0.96 },
      { phase: 'consolidation', candles: 6, driftPerCandle: -0.012, volatility: 0.036, volumeBoost: 0.78 },
      { phase: 'crash', candles: 16, driftPerCandle: -0.058, volatility: 0.044, volumeBoost: 0.98 },
      { phase: 'rebound', candles: 17, driftPerCandle: 0.048, volatility: 0.038, volumeBoost: 0.92 },
      { phase: 'divergence', candles: 6, driftPerCandle: -0.008, volatility: 0.044, volumeBoost: 0.85 },
      { phase: 'crash', candles: 18, driftPerCandle: -0.036, volatility: 0.034, volumeBoost: 0.82 },
    ],
    newsEvents: [
      {
        id: '15-n1',
        triggerCandle: 18,
        tagType: 'flash',
        tagLabel: '⚡ 盘中急电',
        headline: '场外配资情绪沸腾，两融余额突破两万亿刷新历史纪录！',
        isTwist: false,
        impactCandles: 5,
        impactDriftPerCandle: 0.064,
        impactVolatility: 0.036,
        impactVolumeBoost: 0.98,
      },
      {
        id: '15-n2',
        triggerCandle: 43,
        tagType: 'bear',
        tagLabel: '🔴 突发利空',
        headline: '监管紧急发文严查场外配资，要求限期清理违规伞形信托接口！',
        isTwist: false,
        impactCandles: 7,
        impactDriftPerCandle: -0.075,
        impactVolatility: 0.048,
        impactVolumeBoost: 1.0,
      },
      {
        id: '15-n3',
        triggerCandle: 82,
        tagType: 'bull',
        tagLabel: '🟢 突发消息',
        headline: '神秘巨量护盘资金盘中暴力扫货权重板块，千股跌停瞬间翘板！',
        isTwist: false,
        impactCandles: 6,
        impactDriftPerCandle: 0.072,
        impactVolatility: 0.042,
        impactVolumeBoost: 1.0,
      },
    ],
  },
  {
    id: 'btc-312',
    title: '2020 比特币「312」血洗插针',
    shortName: 'BTC 312 血洗',
    eraHint: '神秘标的 · 2020 年春',
    yearLabel: '2020',
    summaryTag: '史诗插针深V',
    sharpComment: '高倍杠杆死在黎明前五分钟，现货党醒来以为行情软件坏了。',
    baseSeed: 20200312,
    roundCandles: 124,
    priceFloorRatio: 0.24,
    priceCeilingRatio: 3.8,
    segments: [
      { phase: 'consolidation', candles: 20, driftPerCandle: 0.002, volatility: 0.02, volumeBoost: 0.42 },
      { phase: 'crash', candles: 14, driftPerCandle: -0.062, volatility: 0.048, volumeBoost: 0.98 },
      { phase: 'crash', candles: 12, driftPerCandle: -0.058, volatility: 0.056, volumeBoost: 1.0 },
      { phase: 'divergence', candles: 6, driftPerCandle: -0.01, volatility: 0.064, volumeBoost: 1.0 },
      { phase: 'rebound', candles: 16, driftPerCandle: 0.058, volatility: 0.046, volumeBoost: 0.96 },
      { phase: 'rally', candles: 18, driftPerCandle: 0.038, volatility: 0.034, volumeBoost: 0.84 },
      { phase: 'shakeout', candles: 8, driftPerCandle: -0.022, volatility: 0.032, volumeBoost: 0.68 },
      { phase: 'parabolic', candles: 18, driftPerCandle: 0.048, volatility: 0.038, volumeBoost: 0.94 },
      { phase: 'consolidation', candles: 12, driftPerCandle: 0.008, volatility: 0.026, volumeBoost: 0.58 },
    ],
    newsEvents: [
      {
        id: '312-n1',
        triggerCandle: 19,
        tagType: 'bear',
        tagLabel: '🔴 突发利空',
        headline: '海外股市触发史上罕见熔断，全球美元流动性瞬间枯竭！',
        isTwist: false,
        impactCandles: 7,
        impactDriftPerCandle: -0.084,
        impactVolatility: 0.056,
        impactVolumeBoost: 1.0,
      },
      {
        id: '312-n2',
        triggerCandle: 48,
        tagType: 'rumor',
        tagLabel: '🟡 小道消息',
        headline: '全网单日多头爆仓创纪录，买盘深度被击穿，圈内高呼“彻底归零”',
        isTwist: true,
        twistCallout: '假利空洗盘！黄金坑暴力深V起飞',
        impactCandles: 7,
        impactDriftPerCandle: 0.082,
        impactVolatility: 0.05,
        impactVolumeBoost: 1.0,
      },
      {
        id: '312-n3',
        triggerCandle: 90,
        tagType: 'bull',
        tagLabel: '🟢 突发消息',
        headline: '海外央行紧急祭出史无前例无限量流动性宽松大招！',
        isTwist: false,
        impactCandles: 6,
        impactDriftPerCandle: 0.066,
        impactVolatility: 0.04,
        impactVolumeBoost: 0.96,
      },
    ],
  },
  {
    id: 'nvda-ai',
    title: '2023-2024 英伟达（NVDA）AI 狂飙',
    shortName: '英伟达 AI 狂飙',
    eraHint: '神秘标的 · 2023 年夏',
    yearLabel: '2023',
    summaryTag: '算力核爆主升浪',
    sharpComment: '卖飞算力铲子的人，后来每天都在看别人的收益截图。',
    baseSeed: 20230525,
    roundCandles: 124,
    priceFloorRatio: 0.45,
    priceCeilingRatio: 5.2,
    segments: [
      { phase: 'shakeout', candles: 14, driftPerCandle: -0.014, volatility: 0.022, volumeBoost: 0.5 },
      { phase: 'parabolic', candles: 16, driftPerCandle: 0.054, volatility: 0.036, volumeBoost: 0.95 },
      { phase: 'rally', candles: 20, driftPerCandle: 0.032, volatility: 0.028, volumeBoost: 0.78 },
      { phase: 'consolidation', candles: 8, driftPerCandle: 0.004, volatility: 0.024, volumeBoost: 0.54 },
      { phase: 'crash', candles: 13, driftPerCandle: -0.036, volatility: 0.038, volumeBoost: 0.88 },
      { phase: 'rebound', candles: 15, driftPerCandle: 0.046, volatility: 0.034, volumeBoost: 0.9 },
      { phase: 'parabolic', candles: 18, driftPerCandle: 0.052, volatility: 0.04, volumeBoost: 0.98 },
      { phase: 'divergence', candles: 6, driftPerCandle: -0.006, volatility: 0.044, volumeBoost: 0.9 },
      { phase: 'rally', candles: 14, driftPerCandle: 0.024, volatility: 0.03, volumeBoost: 0.78 },
    ],
    newsEvents: [
      {
        id: 'nvda-n1',
        triggerCandle: 13,
        tagType: 'bull',
        tagLabel: '🟢 突发消息',
        headline: '算力芯片龙头业绩指引暴超华尔街预期 50%，云大厂排队扫货！',
        isTwist: false,
        impactCandles: 6,
        impactDriftPerCandle: 0.074,
        impactVolatility: 0.038,
        impactVolumeBoost: 1.0,
      },
      {
        id: 'nvda-n2',
        triggerCandle: 66,
        tagType: 'rumor',
        tagLabel: '🟡 小道消息',
        headline: '供应链传新一代 AI 机柜过热延期，机构唱空“资本开支已见顶”',
        isTwist: true,
        twistCallout: '假利空洗盘！算力多头暴力反包',
        impactCandles: 6,
        impactDriftPerCandle: 0.068,
        impactVolatility: 0.042,
        impactVolumeBoost: 0.98,
      },
      {
        id: 'nvda-n3',
        triggerCandle: 90,
        tagType: 'flash',
        tagLabel: '⚡ 盘中急电',
        headline: '数据中心单季营收同比狂飙 200%，总市值冲刺全球第一！',
        isTwist: false,
        impactCandles: 5,
        impactDriftPerCandle: 0.062,
        impactVolatility: 0.038,
        impactVolumeBoost: 0.96,
      },
    ],
  },
  {
    id: 'luckin-2020',
    title: '2020 瑞幸咖啡（LK）造假闪崩',
    shortName: '瑞幸造假闪崩',
    eraHint: '神秘标的 · 2020 年春',
    yearLabel: '2020',
    summaryTag: '财务造假断头铡',
    sharpComment: '早知道那杯拿铁的账单有问题，就不该在慢牛时偷偷加杠杆。',
    baseSeed: 20200402,
    roundCandles: 122,
    priceFloorRatio: 0.1,
    priceCeilingRatio: 2.8,
    segments: [
      { phase: 'rally', candles: 22, driftPerCandle: 0.018, volatility: 0.018, volumeBoost: 0.52 },
      { phase: 'consolidation', candles: 14, driftPerCandle: 0.012, volatility: 0.02, volumeBoost: 0.56 },
      { phase: 'crash', candles: 16, driftPerCandle: -0.098, volatility: 0.056, volumeBoost: 1.0 },
      { phase: 'divergence', candles: 8, driftPerCandle: -0.018, volatility: 0.054, volumeBoost: 0.94 },
      { phase: 'rebound', candles: 16, driftPerCandle: 0.042, volatility: 0.042, volumeBoost: 0.88 },
      { phase: 'consolidation', candles: 8, driftPerCandle: 0.008, volatility: 0.036, volumeBoost: 0.72 },
      { phase: 'crash', candles: 20, driftPerCandle: -0.048, volatility: 0.042, volumeBoost: 0.9 },
      { phase: 'consolidation', candles: 18, driftPerCandle: -0.008, volatility: 0.03, volumeBoost: 0.58 },
    ],
    newsEvents: [
      {
        id: 'lk-n1',
        triggerCandle: 14,
        tagType: 'bull',
        tagLabel: '🟢 突发消息',
        headline: '全国直营门店突破四千家大关，单店杯量数据再创历史新高',
        isTwist: false,
        impactCandles: 4,
        impactDriftPerCandle: 0.036,
        impactVolatility: 0.024,
        impactVolumeBoost: 0.74,
      },
      {
        id: 'lk-n2',
        triggerCandle: 34,
        tagType: 'bear',
        tagLabel: '🔴 突发利空',
        headline: '突发公告自爆内部财务造假 22 亿元！盘前连续触发六次熔断！',
        isTwist: false,
        impactCandles: 8,
        impactDriftPerCandle: -0.115,
        impactVolatility: 0.06,
        impactVolumeBoost: 1.0,
      },
      {
        id: 'lk-n3',
        triggerCandle: 78,
        tagType: 'rumor',
        tagLabel: '🟡 小道消息',
        headline: '市场疯传神秘白衣骑士欲溢价私有化接盘，短线资金火速撬板',
        isTwist: true,
        twistCallout: '死猫跳诱多！主力借利好全线派发',
        impactCandles: 6,
        impactDriftPerCandle: -0.068,
        impactVolatility: 0.048,
        impactVolumeBoost: 0.96,
      },
    ],
  },
  {
    id: 'eastcom-5g',
    title: '2018-2019 东方通信 5G 妖王',
    shortName: '东方通信 5G 妖王',
    eraHint: '神秘标的 · 2019 年春',
    yearLabel: '2019',
    summaryTag: 'A股十倍总龙头',
    sharpComment: '三浪成妖十倍神话，高位天地板接最后一棒的人站了五年岗。',
    baseSeed: 20190226,
    roundCandles: 126,
    priceFloorRatio: 0.35,
    priceCeilingRatio: 5.2,
    segments: [
      { phase: 'consolidation', candles: 14, driftPerCandle: 0.005, volatility: 0.018, volumeBoost: 0.36 },
      { phase: 'rally', candles: 15, driftPerCandle: 0.042, volatility: 0.03, volumeBoost: 0.8 },
      { phase: 'shakeout', candles: 9, driftPerCandle: -0.024, volatility: 0.032, volumeBoost: 0.68 },
      { phase: 'rally', candles: 16, driftPerCandle: 0.048, volatility: 0.036, volumeBoost: 0.88 },
      { phase: 'shakeout', candles: 7, driftPerCandle: -0.018, volatility: 0.034, volumeBoost: 0.72 },
      { phase: 'parabolic', candles: 22, driftPerCandle: 0.056, volatility: 0.042, volumeBoost: 1.0 },
      { phase: 'divergence', candles: 7, driftPerCandle: -0.004, volatility: 0.062, volumeBoost: 1.0 },
      { phase: 'crash', candles: 18, driftPerCandle: -0.058, volatility: 0.048, volumeBoost: 0.98 },
      { phase: 'rebound', candles: 8, driftPerCandle: 0.024, volatility: 0.038, volumeBoost: 0.78 },
      { phase: 'crash', candles: 10, driftPerCandle: -0.032, volatility: 0.034, volumeBoost: 0.74 },
    ],
    newsEvents: [
      {
        id: '5g-n1',
        triggerCandle: 14,
        tagType: 'flash',
        tagLabel: '⚡ 盘中急电',
        headline: '新一代通信牌照发放全面提速，顶级游资席位集体锁仓龙虎榜！',
        isTwist: false,
        impactCandles: 5,
        impactDriftPerCandle: 0.062,
        impactVolatility: 0.036,
        impactVolumeBoost: 0.96,
      },
      {
        id: '5g-n2',
        triggerCandle: 55,
        tagType: 'rumor',
        tagLabel: '🟡 小道消息',
        headline: '公司连发异动风险提示：主营与热门 5G 商用核心业务无直接关联',
        isTwist: true,
        twistCallout: '越提示越妖！游资无视利空爆拉三浪',
        impactCandles: 6,
        impactDriftPerCandle: 0.072,
        impactVolatility: 0.044,
        impactVolumeBoost: 1.0,
      },
      {
        id: '5g-n3',
        triggerCandle: 86,
        tagType: 'bear',
        tagLabel: '🔴 突发利空',
        headline: '高位放出历史天量换手，涨停板数万手封单瞬间撤单，天地板核按钮！',
        isTwist: false,
        impactCandles: 7,
        impactDriftPerCandle: -0.076,
        impactVolatility: 0.052,
        impactVolumeBoost: 1.0,
      },
    ],
  },
  {
    id: 'doge-snl',
    title: '2021 狗狗币（DOGE）喊单之夜',
    shortName: 'DOGE 喊单之夜',
    eraHint: '神秘标的 · 2021 年春',
    yearLabel: '2021',
    summaryTag: '买预期卖事实',
    sharpComment: '买预期卖事实，硅谷顶流亲自在直播间给你上了一节金融课。',
    baseSeed: 20210508,
    roundCandles: 124,
    priceFloorRatio: 0.28,
    priceCeilingRatio: 4.8,
    segments: [
      { phase: 'consolidation', candles: 12, driftPerCandle: 0.008, volatility: 0.022, volumeBoost: 0.44 },
      { phase: 'rally', candles: 16, driftPerCandle: 0.044, volatility: 0.034, volumeBoost: 0.84 },
      { phase: 'shakeout', candles: 9, driftPerCandle: -0.024, volatility: 0.034, volumeBoost: 0.68 },
      { phase: 'rally', candles: 14, driftPerCandle: 0.048, volatility: 0.038, volumeBoost: 0.9 },
      { phase: 'parabolic', candles: 18, driftPerCandle: 0.062, volatility: 0.046, volumeBoost: 1.0 },
      { phase: 'divergence', candles: 6, driftPerCandle: 0.002, volatility: 0.058, volumeBoost: 1.0 },
      { phase: 'crash', candles: 20, driftPerCandle: -0.062, volatility: 0.048, volumeBoost: 0.98 },
      { phase: 'rebound', candles: 11, driftPerCandle: 0.032, volatility: 0.04, volumeBoost: 0.8 },
      { phase: 'crash', candles: 18, driftPerCandle: -0.036, volatility: 0.036, volumeBoost: 0.82 },
    ],
    newsEvents: [
      {
        id: 'doge-n1',
        triggerCandle: 12,
        tagType: 'flash',
        tagLabel: '⚡ 盘中急电',
        headline: '硅谷顶流富豪深夜晒出一张萌犬梗图，配文“直冲月球”！',
        isTwist: false,
        impactCandles: 5,
        impactDriftPerCandle: 0.068,
        impactVolatility: 0.04,
        impactVolumeBoost: 0.98,
      },
      {
        id: 'doge-n2',
        triggerCandle: 48,
        tagType: 'bull',
        tagLabel: '🟢 突发消息',
        headline: '顶流富豪官宣主持周末国民级直播秀，社区狂热喊单冲破 1 美元！',
        isTwist: false,
        impactCandles: 6,
        impactDriftPerCandle: 0.072,
        impactVolatility: 0.045,
        impactVolumeBoost: 1.0,
      },
      {
        id: 'doge-n3',
        triggerCandle: 72,
        tagType: 'rumor',
        tagLabel: '🟡 小道消息',
        headline: '万众瞩目的直播秀终于开播，全网死盯屏幕等待“教父”现场带货',
        isTwist: true,
        twistCallout: '利好出尽！一句“就是个玩笑”砸穿盘口',
        impactCandles: 7,
        impactDriftPerCandle: -0.082,
        impactVolatility: 0.054,
        impactVolumeBoost: 1.0,
      },
    ],
  },
  {
    id: 'tsla-2020',
    title: '2020 特斯拉（TSLA）空头屠杀',
    shortName: '特斯拉空头屠杀',
    eraHint: '神秘标的 · 2020 年冬',
    yearLabel: '2020',
    summaryTag: '史诗轧空主升浪',
    sharpComment: '敢逆势做空信仰股的人，保证金全烧成了火箭燃料。',
    baseSeed: 20201117,
    roundCandles: 124,
    priceFloorRatio: 0.42,
    priceCeilingRatio: 4.8,
    segments: [
      { phase: 'shakeout', candles: 14, driftPerCandle: -0.015, volatility: 0.024, volumeBoost: 0.52 },
      { phase: 'consolidation', candles: 6, driftPerCandle: 0.005, volatility: 0.022, volumeBoost: 0.48 },
      { phase: 'rally', candles: 16, driftPerCandle: 0.042, volatility: 0.032, volumeBoost: 0.84 },
      { phase: 'parabolic', candles: 16, driftPerCandle: 0.054, volatility: 0.038, volumeBoost: 0.96 },
      { phase: 'crash', candles: 12, driftPerCandle: -0.036, volatility: 0.04, volumeBoost: 0.88 },
      { phase: 'rebound', candles: 14, driftPerCandle: 0.044, volatility: 0.036, volumeBoost: 0.9 },
      { phase: 'parabolic', candles: 20, driftPerCandle: 0.05, volatility: 0.04, volumeBoost: 0.98 },
      { phase: 'divergence', candles: 8, driftPerCandle: -0.006, volatility: 0.046, volumeBoost: 0.9 },
      { phase: 'rally', candles: 18, driftPerCandle: 0.022, volatility: 0.032, volumeBoost: 0.8 },
    ],
    newsEvents: [
      {
        id: 'tsla-n1',
        triggerCandle: 18,
        tagType: 'bull',
        tagLabel: '🟢 突发消息',
        headline: '标普指数委员会正式官宣：下月将该电动车龙头纳入基准大盘指数！',
        isTwist: false,
        impactCandles: 6,
        impactDriftPerCandle: 0.07,
        impactVolatility: 0.038,
        impactVolumeBoost: 1.0,
      },
      {
        id: 'tsla-n2',
        triggerCandle: 58,
        tagType: 'rumor',
        tagLabel: '🟡 小道消息',
        headline: '华尔街知名空头基金高调晒出加仓空单，炮轰估值已彻底泡沫化',
        isTwist: true,
        twistCallout: '假利空洗盘！空头被暴力轧爆再创新高',
        impactCandles: 6,
        impactDriftPerCandle: 0.068,
        impactVolatility: 0.042,
        impactVolumeBoost: 0.98,
      },
      {
        id: 'tsla-n3',
        triggerCandle: 88,
        tagType: 'flash',
        tagLabel: '⚡ 盘中急电',
        headline: '千亿级被动指数基金尾盘集中扫货调仓，空头踩踏式回补！',
        isTwist: false,
        impactCandles: 5,
        impactDriftPerCandle: 0.06,
        impactVolatility: 0.038,
        impactVolumeBoost: 0.96,
      },
    ],
  },
];

export function getScenarioById(id: string): HistoricalScenario | undefined {
  return HISTORICAL_SCENARIOS.find((s) => s.id === id);
}

/**
 * Deterministic Daily Challenge specification for a given YYYY-MM-DD date.
 * Ensures 100% identical K-line trajectory, news timing, and copy for every player on the same day.
 */
export function getDailyChallengeSpec(dateKey = getTodayDateKey()): {
  dateKey: string;
  seed: number;
  scenario: HistoricalScenario;
} {
  const seed = hashStringToSeed(`hold-all-in-daily-v2:${dateKey}`);
  const rng = createRng(seed);
  const idx = Math.floor(rng() * HISTORICAL_SCENARIOS.length);
  const scenario = HISTORICAL_SCENARIOS[idx];
  return { dateKey, seed, scenario };
}

/**
 * Pick next blind-box scenario, preferring scenarios the player hasn't unlocked yet
 * and avoiding back-to-back repeats.
 */
export function pickBlindBoxScenario(
  unlockedIds: string[],
  lastScenarioId?: string,
): HistoricalScenario {
  const unlockedSet = new Set(unlockedIds);
  const unseen = HISTORICAL_SCENARIOS.filter((s) => !unlockedSet.has(s.id) && s.id !== lastScenarioId);
  if (unseen.length > 0) {
    return unseen[Math.floor(Math.random() * unseen.length)];
  }
  const pool = HISTORICAL_SCENARIOS.filter((s) => s.id !== lastScenarioId);
  return pool[Math.floor(Math.random() * pool.length)] ?? HISTORICAL_SCENARIOS[0];
}

/** Random breaking news pool for Classic Random mode (~70% trend / ~30% twist) */
const CLASSIC_NEWS_TEMPLATES: Omit<NewsEventSpec, 'id' | 'triggerCandle'>[] = [
  {
    tagType: 'bull',
    tagLabel: '🟢 突发消息',
    headline: '神秘顶级游资席位暴力封板，大单连续扫货吃掉全部抛压！',
    isTwist: false,
    impactCandles: 5,
    impactDriftPerCandle: 0.072,
    impactVolatility: 0.04,
    impactVolumeBoost: 1.0,
  },
  {
    tagType: 'bear',
    tagLabel: '🔴 突发利空',
    headline: '盘中突发大股东清仓式减持公告，卖一挂出十万手核按钮！',
    isTwist: false,
    impactCandles: 6,
    impactDriftPerCandle: -0.078,
    impactVolatility: 0.048,
    impactVolumeBoost: 1.0,
  },
  {
    tagType: 'flash',
    tagLabel: '⚡ 盘中急电',
    headline: '行业突传重磅扶持政策落地，资金疯狂抢筹板块龙头！',
    isTwist: false,
    impactCandles: 5,
    impactDriftPerCandle: 0.065,
    impactVolatility: 0.038,
    impactVolumeBoost: 0.96,
  },
  {
    tagType: 'bear',
    tagLabel: '🔴 突发利空',
    headline: '监管突发问询函质疑核心业绩真实性，机构资金夺路而逃！',
    isTwist: false,
    impactCandles: 6,
    impactDriftPerCandle: -0.072,
    impactVolatility: 0.046,
    impactVolumeBoost: 0.98,
  },
  {
    tagType: 'rumor',
    tagLabel: '🟡 小道消息',
    headline: '小作文疯传“百亿战略入股今晚官宣”，散户情绪瞬间拉满',
    isTwist: true,
    twistCallout: '利好出尽！主力反手出货砸盘',
    impactCandles: 6,
    impactDriftPerCandle: -0.076,
    impactVolatility: 0.05,
    impactVolumeBoost: 1.0,
  },
  {
    tagType: 'rumor',
    tagLabel: '🟡 小道消息',
    headline: '市场传核心大客户突然砍单，恐慌盘瞬间涌出砸穿均线',
    isTwist: true,
    twistCallout: '假利空洗盘！主力深V暴力反包',
    impactCandles: 6,
    impactDriftPerCandle: 0.075,
    impactVolatility: 0.046,
    impactVolumeBoost: 1.0,
  },
];

export function generateClassicNewsEvents(rng: () => number): NewsEventSpec[] {
  const count = 3;
  const slots = [
    Math.floor(18 + rng() * 12),
    Math.floor(50 + rng() * 14),
    Math.floor(86 + rng() * 14),
  ];
  const pool = [...CLASSIC_NEWS_TEMPLATES];
  const chosen: NewsEventSpec[] = [];

  for (let i = 0; i < count; i++) {
    const pickIdx = Math.floor(rng() * pool.length);
    const tpl = pool.splice(pickIdx, 1)[0];
    chosen.push({
      ...tpl,
      id: `classic-n${i + 1}`,
      triggerCandle: slots[i],
    });
  }
  return chosen;
}
