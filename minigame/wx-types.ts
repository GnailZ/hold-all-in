/**
 * Minimal ambient typings for the WeChat Mini Game (`wx`) runtime APIs used by《满仓拿住！》.
 * Keeps TypeScript strict without pulling in any DOM types.
 */

export interface WxTouch {
  identifier: number;
  clientX: number;
  clientY: number;
  pageX?: number;
  pageY?: number;
}

export interface WxTouchEvent {
  touches: WxTouch[];
  changedTouches: WxTouch[];
  timeStamp: number;
}

export interface WxWindowInfo {
  pixelRatio: number;
  screenWidth: number;
  screenHeight: number;
  windowWidth: number;
  windowHeight: number;
  statusBarHeight: number;
  safeArea?: {
    left: number;
    right: number;
    top: number;
    bottom: number;
    width: number;
    height: number;
  };
}

export interface WxMenuButtonRect {
  width: number;
  height: number;
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface WxCanvas {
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
}

export interface WxRewardedVideoAd {
  load(): Promise<void>;
  show(): Promise<void>;
  onLoad(cb: () => void): void;
  offLoad?(cb: () => void): void;
  onError(cb: (err: { errMsg?: string; errCode?: number }) => void): void;
  offError?(cb: (err: { errMsg?: string; errCode?: number }) => void): void;
  onClose(cb: (res: { isEnded?: boolean } | undefined) => void): void;
  offClose?(cb: (res: { isEnded?: boolean } | undefined) => void): void;
}

export interface WxLaunchOptions {
  scene?: number;
  query?: Record<string, string | undefined>;
  shareTicket?: string;
}

export interface WxSharePayload {
  title: string;
  query?: string;
  imageUrl?: string;
}

export interface WxRuntime {
  createCanvas(): WxCanvas;
  getWindowInfo?(): WxWindowInfo;
  getSystemInfoSync(): WxWindowInfo;
  getMenuButtonBoundingClientRect?(): WxMenuButtonRect;
  onTouchStart(cb: (e: WxTouchEvent) => void): void;
  onTouchMove(cb: (e: WxTouchEvent) => void): void;
  onTouchEnd(cb: (e: WxTouchEvent) => void): void;
  onTouchCancel(cb: (e: WxTouchEvent) => void): void;
  vibrateShort?(opts: { type?: 'heavy' | 'medium' | 'light' }): void;
  createWebAudioContext?(): AudioContext;
  createRewardedVideoAd?(opts: { adUnitId: string }): WxRewardedVideoAd;
  showShareMenu?(opts: { withShareTicket?: boolean; menus?: string[] }): void;
  onShareAppMessage?(cb: () => WxSharePayload): void;
  onShareTimeline?(cb: () => { title: string; query?: string; imageUrl?: string }): void;
  shareAppMessage?(opts: WxSharePayload): void;
  getLaunchOptionsSync?(): WxLaunchOptions;
  onShow?(cb: (res: WxLaunchOptions) => void): void;
  onHide?(cb: () => void): void;
  getStorageSync(key: string): unknown;
  setStorageSync(key: string, data: unknown): void;
  removeStorageSync(key: string): void;
  canvasToTempFilePath?(opts: {
    canvas?: WxCanvas;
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
  saveImageToPhotosAlbum?(opts: {
    filePath: string;
    success?: () => void;
    fail?: (err: { errMsg?: string }) => void;
  }): void;
  showModal?(opts: {
    title: string;
    content: string;
    confirmText?: string;
    cancelText?: string;
    showCancel?: boolean;
    success?: (res: { confirm: boolean; cancel: boolean }) => void;
  }): void;
  openSetting?(opts?: {
    success?: (res: { authSetting?: Record<string, boolean> }) => void;
  }): void;
  showToast?(opts: {
    title: string;
    icon?: 'success' | 'error' | 'loading' | 'none';
    duration?: number;
  }): void;
}

declare global {
  const wx: WxRuntime;
}

export function getWx(): WxRuntime {
  return wx;
}
