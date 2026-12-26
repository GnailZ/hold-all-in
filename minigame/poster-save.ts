/**
 * Unified 9:16 Poster Export & Album Save Helper for WeChat Mini Game.
 * Converts an offscreen Canvas to a temp PNG via wx.canvasToTempFilePath / canvas.toTempFilePath
 * and saves to the phone photo album via wx.saveImageToPhotosAlbum, with graceful permission-denied handling.
 */

import type { Canvas2DLike } from '../src/platform';
import { getWx, type WxCanvas } from './wx-types';

export interface SavePosterResult {
  ok: boolean;
  tempFilePath?: string;
  message: string;
}

function canvasToTempPng(canvas: Canvas2DLike): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const runtime = getWx();
    const wxCanvas = canvas as unknown as WxCanvas;

    if (typeof wxCanvas.toTempFilePath === 'function') {
      wxCanvas.toTempFilePath({
        x: 0,
        y: 0,
        width: canvas.width,
        height: canvas.height,
        destWidth: canvas.width,
        destHeight: canvas.height,
        fileType: 'png',
        quality: 1,
        success: (res) => resolve(res.tempFilePath),
        fail: (err) => reject(err),
      });
      return;
    }

    if (typeof runtime.canvasToTempFilePath === 'function') {
      runtime.canvasToTempFilePath({
        canvas: wxCanvas,
        x: 0,
        y: 0,
        width: canvas.width,
        height: canvas.height,
        destWidth: canvas.width,
        destHeight: canvas.height,
        fileType: 'png',
        quality: 1,
        success: (res) => resolve(res.tempFilePath),
        fail: (err) => reject(err),
      });
      return;
    }

    // Fallback for simulator environments that only provide toDataURL
    if (typeof canvas.toDataURL === 'function') {
      resolve(canvas.toDataURL('image/png'));
      return;
    }

    reject(new Error('当前环境不支持导出图片'));
  });
}

export async function saveCanvasToPhotosAlbum(
  canvas: Canvas2DLike,
): Promise<SavePosterResult> {
  const runtime = getWx();
  let tempFilePath: string;
  try {
    tempFilePath = await canvasToTempPng(canvas);
  } catch {
    return { ok: false, message: '海报生成失败，请重试' };
  }

  if (typeof runtime.saveImageToPhotosAlbum !== 'function') {
    return { ok: true, tempFilePath, message: '海报已生成（当前环境已保存预览）' };
  }

  return new Promise<SavePosterResult>((resolve) => {
    runtime.saveImageToPhotosAlbum!({
      filePath: tempFilePath,
      success: () => {
        resolve({ ok: true, tempFilePath, message: '9:16 海报已保存到手机相册！' });
      },
      fail: (err) => {
        const msg = String(err?.errMsg || '');
        if (msg.includes('auth deny') || msg.includes('authorize') || msg.includes('denied')) {
          runtime.showModal?.({
            title: '需要相册权限',
            content: '请开启「保存到相册」权限，以便保存 9:16 战绩与诊断海报。',
            confirmText: '去设置',
            cancelText: '暂不',
            showCancel: true,
            success: (modalRes) => {
              if (modalRes.confirm) {
                runtime.openSetting?.({});
              }
            },
          });
          resolve({ ok: false, tempFilePath, message: '请在设置中开启相册权限后重试' });
        } else {
          resolve({ ok: false, tempFilePath, message: '保存取消或失败，请稍后重试' });
        }
      },
    });
  });
}
