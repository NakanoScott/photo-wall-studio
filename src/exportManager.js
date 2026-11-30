/**
 * Export Manager:
 * - In Native macOS .app (window.__PHOTOWALL_NATIVE__): delegates to Swift CoreGraphics + ImageIO
 *   native 64-bit 100MP renderer with NSSavePanel & Reveal-in-Finder.
 * - In Web Browser: runs off the main thread via Web Worker + OffscreenCanvas (with main-thread fallback).
 */

const FORMAT_CONFIG = {
  jpeg: { mime: 'image/jpeg', ext: 'jpg', label: 'JPEG' },
  webp: { mime: 'image/webp', ext: 'webp', label: 'WebP' },
  heic: { mime: 'image/heic', ext: 'heic', label: 'HEIC' },
  png: { mime: 'image/png', ext: 'png', label: 'PNG' },
};

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

function isNativeApp() {
  return Boolean(
    window.__PHOTOWALL_NATIVE__ &&
      window.webkit?.messageHandlers?.nativeApp
  );
}

function isTauriApp() {
  return Boolean(window.__TAURI__?.core?.invoke);
}

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export class ExportController {
  constructor() {
    this.activeWorker = null;
    this.encodeTimer = null;
    this.cancelled = false;
    this.jobSeq = 0;
    this.activeNativeJobId = null;
    this._nativeReject = null;
    this._nativeResolve = null;
    this._nativeEmit = null;
    this._nativeStartTime = 0;
    this._setupNativeHook();
  }

  _setupNativeHook() {
    window.__onNativeExportEvent = (event) => {
      if (!event || event.jobId !== this.activeNativeJobId) return;
      const elapsedMs = performance.now() - this._nativeStartTime;

      if (event.type === 'progress') {
        this._nativeEmit?.({
          stage: event.stage || 'render',
          percent: event.percent ?? 0,
          message: event.message || '',
          elapsedMs,
        });
      } else if (event.type === 'done') {
        const resolve = this._nativeResolve;
        this._clearNativeJob();
        this._nativeEmit?.({
          stage: 'done',
          percent: 100,
          message: `导出完成 · ${formatFileSize(event.fileSize || 0)} · 用时 ${(
            elapsedMs / 1000
          ).toFixed(1)}s`,
          elapsedMs,
        });
        resolve?.({
          filePath: event.filePath,
          sizeBytes: event.fileSize || 0,
          elapsedMs,
        });
      } else if (event.type === 'cancelled') {
        const reject = this._nativeReject;
        this._clearNativeJob();
        reject?.(new Error('CANCELLED'));
      } else if (event.type === 'error') {
        const reject = this._nativeReject;
        this._clearNativeJob();
        reject?.(new Error(event.message || '原生导出失败'));
      }
    };
  }

  _clearNativeJob() {
    this.activeNativeJobId = null;
    this._nativeResolve = null;
    this._nativeReject = null;
  }

  cancel() {
    this.cancelled = true;
    this._clearEncodeTimer();
    if (this.activeWorker) {
      this.activeWorker.terminate();
      this.activeWorker = null;
    }
    if (this.activeNativeJobId !== null && isNativeApp()) {
      window.webkit.messageHandlers.nativeApp.postMessage({
        action: 'cancelExport',
        jobId: this.activeNativeJobId,
      });
    }
  }

  _clearEncodeTimer() {
    if (this.encodeTimer) {
      clearInterval(this.encodeTimer);
      this.encodeTimer = null;
    }
  }

  async exportPhotoWall({
    solved,
    photos,
    exportDims,
    backgroundColor,
    cornerRadiusPx,
    format = 'jpeg',
    quality = 0.92,
    onProgress,
  }) {
    this.cancel();
    this.cancelled = false;
    const jobId = ++this.jobSeq;
    const startTime = performance.now();

    const fmt = FORMAT_CONFIG[format] || FORMAT_CONFIG.jpeg;
    const { width, height } = exportDims;
    const scaleX = width / solved.totalW;
    const scaleY = height / solved.totalH;
    const scaledCornerRadius = cornerRadiusPx * (Math.min(width, height) / 1000);

    const mpTag = `${Math.round((width * height) / 100_000) / 10}MP`;
    const qualTag = format === 'png' ? 'Lossless' : `Q${Math.round(quality * 100)}`;
    const now = new Date();
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
      now.getDate()
    ).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(
      now.getMinutes()
    ).padStart(2, '0')}`;
    const filename = `PhotoWall_${mpTag}_${width}x${height}_${qualTag}_${stamp}.${fmt.ext}`;

    const emit = (payload) => {
      if (this.cancelled) return;
      onProgress?.({
        ...payload,
        elapsedMs: payload.elapsedMs ?? performance.now() - startTime,
      });
    };

    // Route 1: Native macOS .app CoreGraphics + ImageIO 100MP Pipeline
    if (isNativeApp()) {
      const nativeItems = solved.rects.map((rect) => {
        const photo = photos[rect.index];
        return {
          nativeId: photo.nativeId,
          name: photo.name,
          x: rect.x * scaleX,
          y: rect.y * scaleY,
          w: rect.w * scaleX,
          h: rect.h * scaleY,
        };
      });

      this._nativeStartTime = startTime;
      this._nativeEmit = emit;
      this.activeNativeJobId = jobId;

      const res = await new Promise((resolve, reject) => {
        this._nativeResolve = resolve;
        this._nativeReject = reject;
        window.webkit.messageHandlers.nativeApp.postMessage({
          action: 'exportPhotoWall',
          jobId,
          suggestedName: filename,
          width,
          height,
          backgroundColor,
          cornerRadiusPx: scaledCornerRadius,
          format,
          quality,
          items: nativeItems,
        });
      });

      return {
        filename,
        filePath: res.filePath,
        width,
        height,
        elapsedMs: res.elapsedMs,
        sizeBytes: res.sizeBytes,
      };
    }

    // Route 2: Windows/Desktop Tauri v2 (WebView2 Chromium 100MP Worker + Native Save Dialog)
    //          or Standard Web Browser (Web Worker + OffscreenCanvas Download)
    let tauriSavePath = null;
    if (isTauriApp()) {
      tauriSavePath = await window.__TAURI__.core.invoke('pick_save_path', {
        suggestedName: filename,
        ext: fmt.ext,
        filterLabel: `${fmt.label} 图像`,
      });
      if (!tauriSavePath) {
        throw new Error('CANCELLED');
      }
    }

    const items = solved.rects.map((rect) => {
      const photo = photos[rect.index];
      return {
        name: photo.name,
        blob: photo.file,
        x: rect.x * scaleX,
        y: rect.y * scaleY,
        w: rect.w * scaleX,
        h: rect.h * scaleY,
      };
    });

    const canUseWorker =
      typeof Worker !== 'undefined' &&
      typeof OffscreenCanvas !== 'undefined' &&
      typeof OffscreenCanvas.prototype.convertToBlob === 'function';

    let blob;
    if (canUseWorker) {
      blob = await this._runWorkerExport({
        jobId,
        width,
        height,
        backgroundColor,
        cornerRadiusPx: scaledCornerRadius,
        mimeType: fmt.mime,
        formatLabel: fmt.label,
        quality,
        items,
        emit,
      });
    } else {
      blob = await this._runMainThreadFallback({
        width,
        height,
        backgroundColor,
        cornerRadiusPx: scaledCornerRadius,
        mimeType: fmt.mime,
        formatLabel: fmt.label,
        quality,
        items,
        emit,
      });
    }

    if (this.cancelled) {
      throw new Error('CANCELLED');
    }

    if (isTauriApp() && tauriSavePath) {
      emit({
        stage: 'encode',
        percent: 97,
        message: '正在写入本地磁盘文件...',
      });
      const rawBytes = new Uint8Array(await blob.arrayBuffer());
      await window.__TAURI__.core.invoke('write_export_file', rawBytes, {
        headers: { 'x-export-path-b64': utf8ToBase64(tauriSavePath) },
      });
    } else {
      triggerBlobDownload(blob, filename);
    }

    const elapsedMs = performance.now() - startTime;
    emit({
      stage: 'done',
      percent: 100,
      message: `导出完成 · ${formatFileSize(blob.size)} · 用时 ${(elapsedMs / 1000).toFixed(1)}s`,
    });

    return {
      blob,
      filename,
      filePath: tauriSavePath,
      width,
      height,
      elapsedMs,
      sizeBytes: blob.size,
    };
  }

  _runWorkerExport(params) {
    const { emit, ...payload } = params;

    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./exportWorker.js', import.meta.url), {
        type: 'module',
      });
      this.activeWorker = worker;

      let encodePct = 78;

      worker.onmessage = (event) => {
        const data = event.data;
        if (!data || data.jobId !== payload.jobId) return;

        if (data.type === 'progress') {
          emit({
            stage: data.stage,
            percent: data.percent,
            message: data.message,
          });

          if (data.stage === 'encode') {
            this._clearEncodeTimer();
            encodePct = data.percent;
            this.encodeTimer = setInterval(() => {
              if (this.cancelled) {
                this._clearEncodeTimer();
                return;
              }
              encodePct = Math.min(96, encodePct + (96 - encodePct) * 0.14);
              emit({
                stage: 'encode',
                percent: Math.round(encodePct),
                message: data.message,
              });
            }, 180);
          }
        } else if (data.type === 'done') {
          this._clearEncodeTimer();
          worker.terminate();
          if (this.activeWorker === worker) this.activeWorker = null;
          resolve(data.blob);
        } else if (data.type === 'error') {
          this._clearEncodeTimer();
          worker.terminate();
          if (this.activeWorker === worker) this.activeWorker = null;
          reject(new Error(data.message));
        }
      };

      worker.onerror = (err) => {
        this._clearEncodeTimer();
        worker.terminate();
        if (this.activeWorker === worker) this.activeWorker = null;
        reject(new Error(err?.message || '导出工作线程发生错误'));
      };

      worker.postMessage(payload);
    });
  }

  async _runMainThreadFallback({
    width,
    height,
    backgroundColor,
    cornerRadiusPx,
    mimeType,
    formatLabel,
    quality,
    items,
    emit,
  }) {
    const yieldFrame = () => new Promise((r) => setTimeout(r, 16));
    const mpLabel = ((width * height) / 1_000_000).toFixed(2);

    emit({
      stage: 'init',
      percent: 5,
      message: `正在创建画布 (${width.toLocaleString()} × ${height.toLocaleString()} px · ${mpLabel} MP)...`,
    });
    await yieldFrame();

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('浏览器无法创建目标分辨率画布，请适当降低导出分辨率。');
    }

    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, width, height);

    for (let i = 0; i < items.length; i++) {
      if (this.cancelled) throw new Error('CANCELLED');
      const item = items[i];
      emit({
        stage: 'render',
        percent: Math.round(10 + (i / items.length) * 65),
        message: `正在渲染第 ${i + 1}/${items.length} 张：${item.name}`,
      });
      await yieldFrame();

      const bitmap = await createImageBitmap(item.blob);
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      if (cornerRadiusPx > 0.5) {
        drawRoundedRectPath(ctx, item.x, item.y, item.w, item.h, cornerRadiusPx);
        ctx.clip();
      }
      ctx.drawImage(bitmap, item.x, item.y, item.w, item.h);
      ctx.restore();
      bitmap.close();
    }

    emit({
      stage: 'encode',
      percent: 82,
      message: `正在编码 ${formatLabel} (${mpLabel} MP)...`,
    });
    await yieldFrame();

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => {
          if (b && b.size > 0) resolve(b);
          else reject(new Error('编码失败，可能超出当前浏览器画布内存限制。'));
        },
        mimeType,
        mimeType === 'image/png' ? undefined : quality
      );
    });

    canvas.width = 1;
    canvas.height = 1;
    return blob;
  }
}
