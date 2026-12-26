import { platform } from './platform';
import type { LeverageTier, NewsTagType } from './types';

/**
 * Zero-dependency Web Audio API synthesizer for《满仓拿住！》v3
 * Tactile financial terminal audio: trade clicks, leverage power-ups,
 * breaking news telegraph chime, overnight bell & gap stings,
 * limit-down queue alarm, high-leverage heartbeat, and liquidation shatter.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private lastTickTime = 0;
  private lastHeartbeatTime = 0;

  constructor() {
    const saved = platform.storage.getItem('hold_all_in_muted');
    if (saved === '1') this.muted = true;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    platform.storage.setItem('hold_all_in_muted', muted ? '1' : '0');
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    if (!this.muted) {
      this.unlock();
      this.playSoftClick();
    }
    return this.muted;
  }

  public unlock(): void {
    if (this.muted) return;
    if (!this.ctx) {
      this.ctx = platform.createAudioContext();
      if (!this.ctx) return;
    }
    if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
      try {
        const res = this.ctx.resume();
        if (res && typeof (res as Promise<void>).catch === 'function') {
          (res as Promise<void>).catch(() => {});
        }
      } catch {
        // ignore audio resume failures
      }
    }
  }

  private getReadyCtx(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) this.unlock();
    if (!this.ctx) return null;
    if (this.ctx.state && this.ctx.state !== 'running') return null;
    return this.ctx;
  }

  private playTone(
    freq: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    delay = 0,
    endFreq?: number,
  ): void {
    const ctx = this.getReadyCtx();
    if (!ctx) return;
    try {
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
      }

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(volume, now + Math.min(0.012, duration * 0.25));
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + duration + 0.02);
    } catch {
      // safe degrade if WebAudio node method unsupported
    }
  }

  private playNoiseBurst(duration: number, volume: number, delay = 0): void {
    const ctx = this.getReadyCtx();
    if (!ctx) return;
    try {
      if (typeof ctx.createBuffer !== 'function' || typeof ctx.createBufferSource !== 'function') {
        return;
      }
      const now = ctx.currentTime + delay;
      const sampleCount = Math.max(1, Math.floor((ctx.sampleRate || 44100) * duration));
      const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate || 44100);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / sampleCount);
      }

      const src = ctx.createBufferSource();
      src.buffer = buffer;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(volume, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      if (typeof ctx.createBiquadFilter === 'function') {
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1400, now);
        filter.Q.setValueAtTime(0.9, now);
        src.connect(filter);
        filter.connect(gain);
      } else {
        src.connect(gain);
      }
      gain.connect(ctx.destination);

      src.start(now);
      src.stop(now + duration + 0.02);
    } catch {
      // safe degrade
    }
  }

  public playSoftClick(): void {
    this.playTone(540, 0.045, 'triangle', 0.05, 0, 680);
  }

  /** Crisp low mechanical click when pressing to buy all-in */
  public playBuy(): void {
    this.unlock();
    this.playTone(170, 0.075, 'triangle', 0.14, 0, 115);
    this.playTone(420, 0.055, 'sine', 0.08, 0.01, 560);
  }

  /** Breaking financial news telegraph double-tone alert */
  public playNewsAlert(tagType: NewsTagType): void {
    if (tagType === 'bear') {
      this.playTone(920, 0.065, 'square', 0.045, 0);
      this.playTone(690, 0.09, 'square', 0.045, 0.085);
    } else if (tagType === 'bull' || tagType === 'flash') {
      this.playTone(880, 0.06, 'triangle', 0.07, 0);
      this.playTone(1174.66, 0.1, 'sine', 0.075, 0.075);
    } else if (tagType === 'lagged') {
      // Muted telegraph chirp signaling slightly delayed wire
      this.playTone(620, 0.055, 'sine', 0.055, 0);
      this.playTone(740, 0.075, 'sine', 0.055, 0.07);
    } else {
      // rumor
      this.playTone(740, 0.055, 'triangle', 0.06, 0);
      this.playTone(830, 0.08, 'triangle', 0.06, 0.075);
    }
  }

  /** Soft exchange closing bell when market pauses for overnight auction */
  public playOvernightClose(): void {
    this.playTone(587.33, 0.22, 'sine', 0.075, 0);
    this.playTone(440.0, 0.28, 'sine', 0.065, 0.11);
  }

  /** Overnight open gap chord: golden jackpot, nuclear thud, dodged relief, or missed slide */
  public playOvernightGap(isGapUp: boolean, wasHolding: boolean): void {
    if (wasHolding && isGapUp) {
      // Golden coin chord jackpot!
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
      notes.forEach((n, i) => {
        this.playTone(n, 0.24, 'triangle', 0.09, i * 0.045);
      });
    } else if (wasHolding && !isGapUp) {
      // Heavy brutal nuclear gap-down thud
      this.playTone(210, 0.2, 'sawtooth', 0.09, 0, 82);
      this.playTone(130, 0.34, 'triangle', 0.12, 0.04, 58);
      this.playNoiseBurst(0.14, 0.06, 0.02);
    } else if (!wasHolding && !isGapUp) {
      // Relief chime for dodging a nuclear gap-down while flat
      this.playTone(659.25, 0.14, 'sine', 0.08, 0);
      this.playTone(987.77, 0.2, 'sine', 0.085, 0.06);
    } else {
      // Missed gap-up slide
      this.playSoldEarly();
    }
  }

  /** Urgent low double-beep when stuck in Limit-Down sell queue */
  public playLimitDownQueue(): void {
    this.playTone(340, 0.09, 'sawtooth', 0.065, 0, 260);
    this.playTone(300, 0.12, 'sawtooth', 0.07, 0.12, 210);
  }

  /** Crisp ascending/descending shift when swiping between 1x / 3x / 5x */
  public playLeverageShift(newTier: LeverageTier, prevTier: LeverageTier): void {
    const up = newTier > prevTier;
    if (newTier === 5) {
      this.playTone(440, 0.08, 'sawtooth', 0.055, 0, 880);
      this.playTone(880, 0.13, 'triangle', 0.075, 0.045, 1180);
    } else if (newTier === 3) {
      if (up) {
        this.playTone(340, 0.07, 'triangle', 0.07, 0, 620);
        this.playTone(620, 0.09, 'sine', 0.065, 0.04);
      } else {
        this.playTone(620, 0.07, 'triangle', 0.055, 0, 440);
      }
    } else {
      this.playTone(420, 0.07, 'sine', 0.05, 0, 280);
    }
  }

  /** Restrained rhythmic price-movement pulse + high-leverage heartbeat */
  public playHoldTick(returnPct: number, stepDeltaPct: number, leverage: LeverageTier = 1): void {
    const ctx = this.getReadyCtx();
    if (!ctx) return;
    const nowMs = platform.now();

    if (leverage >= 3) {
      const hbInterval = leverage === 5 ? 340 : 540;
      if (nowMs - this.lastHeartbeatTime >= hbInterval) {
        this.lastHeartbeatTime = nowMs;
        const baseVol = leverage === 5 ? 0.085 : 0.055;
        this.playTone(leverage === 5 ? 74 : 62, 0.08, 'sine', baseVol, 0, 40);
        this.playTone(leverage === 5 ? 92 : 76, 0.065, 'sine', baseVol * 0.72, 0.095, 48);
      }
    }

    const minGap = leverage === 5 ? 105 : leverage === 3 ? 125 : 145;
    if (nowMs - this.lastTickTime < minGap) return;
    this.lastTickTime = nowMs;

    const absStep = Math.abs(stepDeltaPct);
    if (absStep < 0.0035) return;

    const isUp = stepDeltaPct >= 0;
    const clampedRet = Math.max(-0.5, Math.min(1.5, returnPct));
    const levPitch = leverage === 5 ? 1.18 : leverage === 3 ? 1.08 : 1;
    const baseFreq =
      (isUp ? 360 + Math.max(0, clampedRet) * 320 : 230 + Math.min(0, clampedRet) * 90) * levPitch;
    const vol = Math.min(0.06, 0.02 + absStep * 1.45);

    this.playTone(
      Math.max(140, Math.min(1100, baseFreq)),
      0.046,
      isUp ? 'sine' : 'triangle',
      vol,
      0,
      isUp ? baseFreq * 1.07 : baseFreq * 0.92,
    );
  }

  /** Sell release: coin chime for profit, muted low thud for loss */
  public playSell(isProfit: boolean, returnPct: number): void {
    if (isProfit) {
      const boost = Math.min(1.25, 1 + Math.max(0, returnPct) * 0.45);
      this.playTone(523.25 * boost, 0.14, 'triangle', 0.11, 0);
      this.playTone(659.25 * boost, 0.16, 'sine', 0.1, 0.045);
      this.playTone(783.99 * boost, 0.24, 'sine', 0.11, 0.09);
      if (returnPct >= 0.25) {
        this.playTone(1046.5 * boost, 0.3, 'sine', 0.09, 0.14);
      }
    } else {
      this.playTone(195, 0.14, 'triangle', 0.11, 0, 118);
      this.playTone(145, 0.18, 'sine', 0.09, 0.05, 92);
    }
  }

  /** Dramatic liquidation alarm + glass shatter + sub-bass drop */
  public playLiquidation(): void {
    this.playTone(780, 0.14, 'sawtooth', 0.095, 0, 180);
    this.playTone(520, 0.18, 'square', 0.08, 0.07, 110);
    this.playTone(150, 0.45, 'sawtooth', 0.13, 0.05, 36);
    this.playNoiseBurst(0.28, 0.12, 0.03);
    this.playNoiseBurst(0.18, 0.08, 0.14);
  }

  /** Escalating chord fanfare for 逃顶 / 超额达标 tiers (0..4) */
  public playEscapeTier(tierIndex: number): void {
    const semitoneShift = Math.pow(2, (Math.min(tierIndex, 5) * 2) / 12);
    const root = 523.25 * semitoneShift;
    this.playTone(root, 0.13, 'triangle', 0.09, 0);
    this.playTone(root * 1.25, 0.16, 'sine', 0.09, 0.04);
    this.playTone(root * 1.5, 0.24, 'sine', 0.1, 0.08);
  }

  /** Golden sparkle arpeggio for「卖在最高点」/「精准抄底」 */
  public playTopBadge(): void {
    const notes = [659.25, 783.99, 987.77, 1318.51];
    notes.forEach((n, i) => {
      this.playTone(n, 0.22, 'sine', 0.085, i * 0.045);
    });
  }

  /** Playful downward slide for 卖飞 (sold too early) */
  public playSoldEarly(): void {
    this.playTone(520, 0.18, 'triangle', 0.075, 0, 310);
    this.playTone(370, 0.22, 'sine', 0.065, 0.09, 220);
  }

  /** Milestone ping while holding */
  public playMilestone(isProfit: boolean): void {
    if (isProfit) {
      this.playTone(740, 0.12, 'sine', 0.07, 0);
      this.playTone(987.77, 0.18, 'sine', 0.075, 0.05);
    } else {
      this.playTone(250, 0.12, 'triangle', 0.07, 0, 190);
    }
  }

  /** Round completion sting */
  public playRoundEnd(isProfit: boolean): void {
    if (isProfit) {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((n, i) => this.playTone(n, 0.32, 'triangle', 0.09, i * 0.07));
    } else {
      const notes = [392.0, 349.23, 293.66];
      notes.forEach((n, i) => this.playTone(n, 0.28, 'sine', 0.08, i * 0.09));
    }
  }
}
