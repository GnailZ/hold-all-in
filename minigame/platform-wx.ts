/**
 * WeChat Mini Game Platform Adapter.
 * Replaces src/platform.ts at bundle time via esbuild alias so dist-minigame/game.js
 * contains ZERO DOM/browser globals (document, window, localStorage, navigator, HTMLElement).
 */

import { getWx } from './wx-types';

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
  toTempFilePath?(options: {
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    destWidth?: number;
    destHeight?: number;
    fileType?: 'jpg' | 'png';
    quality?: number;
    success?: (res: { tempFilePath: string }) => void;
    fail?: (err: unknown) => void;
  }): void;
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

function resolveWindowInfo() {
  const runtime = getWx();
  if (typeof runtime.getWindowInfo === 'function') {
    try {
      return runtime.getWindowInfo();
    } catch {
      // fall back to getSystemInfoSync
    }
  }
  return runtime.getSystemInfoSync();
}

export const platform: PlatformAdapter = {
  isMiniGame: true,
  storage: {
    getItem(key: string): string | null {
      try {
        const val = getWx().getStorageSync(key);
        if (val === undefined || val === null || val === '') return null;
        return typeof val === 'string' ? val : JSON.stringify(val);
      } catch {
        return null;
      }
    },
    setItem(key: string, value: string): void {
      try {
        getWx().setStorageSync(key, value);
      } catch {
        // ignore storage quota errors
      }
    },
    removeItem(key: string): void {
      try {
        getWx().removeStorageSync(key);
      } catch {
        // ignore
      }
    },
  },
  now(): number {
    return Date.now();
  },
  raf(cb: (nowMs: number) => void): number {
    if (typeof requestAnimationFrame === 'function') {
      return requestAnimationFrame(() => cb(Date.now()));
    }
    return setTimeout(() => cb(Date.now()), 16) as unknown as number;
  },
  cancelRaf(id: number): void {
    if (typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(id);
    } else {
      clearTimeout(id);
    }
  },
  vibrate(pattern: number | number[]): void {
    try {
      const runtime = getWx();
      if (typeof runtime.vibrateShort !== 'function') return;
      const intensity = Array.isArray(pattern)
        ? Math.max(...pattern)
        : pattern;
      const type: 'light' | 'medium' | 'heavy' =
        intensity >= 40 ? 'heavy' : intensity >= 16 ? 'medium' : 'light';
      runtime.vibrateShort({ type });
    } catch {
      // ignore unsupported vibration
    }
  },
  createAudioContext(): AudioContext | null {
    try {
      const runtime = getWx();
      if (typeof runtime.createWebAudioContext === 'function') {
        return runtime.createWebAudioContext();
      }
      return null;
    } catch {
      return null;
    }
  },
  createOffscreenCanvas(width: number, height: number): Canvas2DLike {
    const c = getWx().createCanvas();
    c.width = width;
    c.height = height;
    return c;
  },
  getDevicePixelRatio(): number {
    try {
      return Math.min(resolveWindowInfo().pixelRatio || 2, 3);
    } catch {
      return 2;
    }
  },
  measureCanvasContainer(): { width: number; height: number } | null {
    try {
      const info = resolveWindowInfo();
      return {
        width: info.windowWidth || 390,
        height: info.windowHeight || 844,
      };
    } catch {
      return { width: 390, height: 844 };
    }
  },
};
