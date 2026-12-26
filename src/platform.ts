/**
 * Minimal Platform Adapter shared by Web and WeChat Mini Game.
 * In the Mini Game bundle, esbuild aliases this module to minigame/platform-wx.ts
 * so zero DOM/browser globals (window, document, localStorage, navigator) enter dist-minigame/game.js.
 */

export interface PlatformStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface Canvas2DLike {
  width: number;
  height: number;
  getContext(contextId: '2d', options?: unknown): CanvasRenderingContext2D | null;
  toDataURL(type?: string, quality?: number): string;
  style?: { width: string; height: string };
  parentElement?: { getBoundingClientRect(): { width: number; height: number } } | null;
}

export interface PlatformAdapter {
  readonly isMiniGame: boolean;
  readonly storage: PlatformStorage;
  now(): number;
  raf(cb: (nowMs: number) => void): number;
  cancelRaf(id: number): void;
  vibrate(pattern: number | number[]): void;
  createAudioContext(): AudioContext | null;
  createOffscreenCanvas(width: number, height: number): Canvas2DLike;
  getDevicePixelRatio(): number;
  measureCanvasContainer(canvas: Canvas2DLike): { width: number; height: number } | null;
}

export const platform: PlatformAdapter = {
  isMiniGame: false,
  storage: {
    getItem(key: string): string | null {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    setItem(key: string, value: string): void {
      try {
        localStorage.setItem(key, value);
      } catch {
        // ignore storage errors
      }
    },
    removeItem(key: string): void {
      try {
        localStorage.removeItem(key);
      } catch {
        // ignore storage errors
      }
    },
  },
  now(): number {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  },
  raf(cb: (nowMs: number) => void): number {
    return requestAnimationFrame(cb);
  },
  cancelRaf(id: number): void {
    cancelAnimationFrame(id);
  },
  vibrate(pattern: number | number[]): void {
    try {
      if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
      const ua = (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } })
        .userActivation;
      if (ua && !ua.hasBeenActive) return;
      navigator.vibrate(pattern);
    } catch {
      // ignore unsupported browsers
    }
  },
  createAudioContext(): AudioContext | null {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      return new AudioCtx();
    } catch {
      return null;
    }
  },
  createOffscreenCanvas(width: number, height: number): Canvas2DLike {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  },
  getDevicePixelRatio(): number {
    return typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 3) : 1;
  },
  measureCanvasContainer(canvas: Canvas2DLike): { width: number; height: number } | null {
    const parent = canvas.parentElement;
    if (!parent) return null;
    const rect = parent.getBoundingClientRect();
    return {
      width: Math.max(240, rect.width),
      height: Math.max(240, rect.height),
    };
  },
};
