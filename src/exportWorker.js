/**
 * High-Resolution Photo Wall Export Worker (up to 100 MP / 1亿像素)
 * Runs off the main thread using OffscreenCanvas so UI & progress bar stay 60fps.
 */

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

async function decodeBitmap(blob) {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    return await createImageBitmap(blob);
  }
}

self.onmessage = async (event) => {
  const {
    jobId,
    width,
    height,
    backgroundColor,
    cornerRadiusPx,
    mimeType,
    formatLabel,
    quality,
    items,
  } = event.data;

  let canvas = null;

  try {
    const mpLabel = ((width * height) / 1_000_000).toFixed(2);
    self.postMessage({
      type: 'progress',
      jobId,
      stage: 'init',
      percent: 4,
      message: `正在创建高分辨率画布 (${width.toLocaleString()} × ${height.toLocaleString()} px · ${mpLabel} MP)...`,
    });

    canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('浏览器无法分配当前分辨率的画布内存，请尝试适当降低目标分辨率。');
    }

    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, width, height);

    self.postMessage({
      type: 'progress',
      jobId,
      stage: 'background',
      percent: 10,
      message: '画布背景与外边框已就绪',
    });

    const total = items.length;
    for (let i = 0; i < total; i++) {
      const item = items[i];
      const pctStart = 10 + (i / total) * 65;
      self.postMessage({
        type: 'progress',
        jobId,
        stage: 'render',
        percent: Math.round(pctStart),
        current: i + 1,
        total,
        message: `正在解码并渲染第 ${i + 1}/${total} 张：${item.name}`,
      });

      const bitmap = await decodeBitmap(item.blob);

      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      if (cornerRadiusPx > 0.5) {
        drawRoundedRectPath(ctx, item.x, item.y, item.w, item.h, cornerRadiusPx);
        ctx.clip();
      }

      ctx.drawImage(bitmap, item.x, item.y, item.w, item.h);
      ctx.restore();

      // Immediately release decoded bitmap memory
      bitmap.close();

      const pctDone = 10 + ((i + 1) / total) * 65;
      self.postMessage({
        type: 'progress',
        jobId,
        stage: 'render',
        percent: Math.round(pctDone),
        current: i + 1,
        total,
        message: `已完成渲染 ${i + 1}/${total} 张照片`,
      });
    }

    self.postMessage({
      type: 'progress',
      jobId,
      stage: 'encode',
      percent: 78,
      message:
        mimeType === 'image/png'
          ? `正在进行 ${formatLabel} 无损编码 (${mpLabel} MP)...`
          : `正在编码 ${formatLabel} (质量 ${Math.round(quality * 100)}%, ${mpLabel} MP)...`,
    });

    const blobOptions =
      mimeType === 'image/png' ? { type: mimeType } : { type: mimeType, quality };
    const blob = await canvas.convertToBlob(blobOptions);

    if (!blob || blob.size === 0) {
      throw new Error('图像编码失败：输出文件为空，可能是当前浏览器内存限制所致。');
    }

    // Release canvas backing buffer promptly
    canvas.width = 1;
    canvas.height = 1;
    canvas = null;

    self.postMessage({
      type: 'done',
      jobId,
      blob,
    });
  } catch (err) {
    if (canvas) {
      try {
        canvas.width = 1;
        canvas.height = 1;
      } catch {
        // ignore cleanup error
      }
    }
    self.postMessage({
      type: 'error',
      jobId,
      message: err?.message || '导出过程中发生未知错误',
    });
  }
};
