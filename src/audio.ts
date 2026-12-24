/**
 * Zero-dependency Web Audio API synthesizer for《满仓拿住！》
 * Tactile, restrained financial terminal audio feedback.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private lastTickTime = 0;

  constructor() {
    try {
      const saved = localStorage.getItem('hold_all_in_muted');
      if (saved === '1') this.muted = true;
    } catch {
      // ignore storage errors
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    try {
      localStorage.setItem('hold_all_in_muted', muted ? '1' : '0');
    } catch {
      // ignore
    }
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
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private getReadyCtx(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) this.unlock();
    if (!this.ctx || this.ctx.state !== 'running') return null;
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

  /** Restrained rhythmic price-movement pulse while holding */
  public playHoldTick(returnPct: number, stepDeltaPct: number): void {
    const ctx = this.getReadyCtx();
    if (!ctx) return;
    const nowMs = performance.now();
    if (nowMs - this.lastTickTime < 145) return;
    this.lastTickTime = nowMs;

    const absStep = Math.abs(stepDeltaPct);
    if (absStep < 0.0035) return;

    const isUp = stepDeltaPct >= 0;
    const clampedRet = Math.max(-0.5, Math.min(1.2, returnPct));
    // Pitch rises gently with overall profit
    const baseFreq = isUp ? 360 + Math.max(0, clampedRet) * 340 : 230 + Math.min(0, clampedRet) * 90;
    const vol = Math.min(0.055, 0.02 + absStep * 1.4);

    this.playTone(
      Math.max(140, Math.min(980, baseFreq)),
      0.048,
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

  /** Escalating chord fanfare for 逃顶 / 超额达标 tiers (0..4) */
  public playEscapeTier(tierIndex: number): void {
    const semitoneShift = Math.pow(2, Math.min(tierIndex, 5) * 2 / 12);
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
