import {
  generateLayouts,
  computeExportDimensions,
  estimateNativeMegapixels,
  parseResolutionInput,
  MAX_MEGAPIXELS,
} from './layoutEngine.js';
import { ExportController } from './exportManager.js';
import { generateSampleFiles } from './sampleGenerator.js';

function isNativeApp() {
  return Boolean(window.__PHOTOWALL_NATIVE__ && window.webkit?.messageHandlers?.nativeApp);
}

function isTauriApp() {
  return Boolean(window.__TAURI__?.core?.invoke);
}

function isDesktopApp() {
  return isNativeApp() || isTauriApp();
}

function postNative(payload) {
  if (!isNativeApp()) return;
  window.webkit.messageHandlers.nativeApp.postMessage(payload);
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const str = String(reader.result || '');
      const comma = str.indexOf(',');
      resolve(comma >= 0 ? str.slice(comma + 1) : str);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

// ============================================================================
// Application State
// ============================================================================

const state = {
  /** @type {Array<{id: string, nativeId?: string, name: string, file?: File, url: string, thumbUrl: string, img: HTMLImageElement, width: number, height: number}>} */
  photos: [],
  selectedPhotoId: null,
  workMode: 'staggered', // 'staggered' (错落排版) | 'classic' (规整排版)
  aspectMode: 'landscape', // 'landscape' (横向矩形) | 'square' (1:1) | 'portrait' (竖向)
  activeLayoutIndex: 0,
  layoutResult: {
    layouts: [],
    hasError: true,
    errorCode: 'NO_PHOTOS',
    errorMessage: '',
  },

  // Frame, Background & Spacing
  borderPercent: 14,
  backgroundColor: '#EBEBEB',
  backgroundName: '画廊白',
  gapPercent: 2.0,
  cornerRadiusPx: 0,

  // Export
  targetMP: 24,
  format: 'jpeg',
  quality: 92,
  isExporting: false,
  lastExportFilePath: null,

  // Viewport zoom
  zoomMode: 'fit',
  zoomScale: 1,
};

let photoIdCounter = 1;
const exportController = new ExportController();

// ============================================================================
// DOM References
// ============================================================================

const dom = {
  fileInput: document.getElementById('fileInput'),
  importBtn: document.getElementById('importBtn'),
  emptyImportBtn: document.getElementById('emptyImportBtn'),
  sampleBtn: document.getElementById('sampleBtn'),
  emptySampleBtn: document.getElementById('emptySampleBtn'),
  clearBtn: document.getElementById('clearBtn'),
  addMoreBtn: document.getElementById('addMoreBtn'),
  topExportBtn: document.getElementById('topExportBtn'),
  exportBtn: document.getElementById('exportBtn'),
  exportBtnLabel: document.getElementById('exportBtnLabel'),

  topDimsText: document.getElementById('topDimsText'),
  topMpText: document.getElementById('topMpText'),
  zoomOutBtn: document.getElementById('zoomOutBtn'),
  zoomFitBtn: document.getElementById('zoomFitBtn'),
  zoomInBtn: document.getElementById('zoomInBtn'),

  viewport: document.getElementById('viewport'),
  emptyState: document.getElementById('emptyState'),
  canvasStage: document.getElementById('canvasStage'),
  canvasFrame: document.getElementById('canvasFrame'),
  previewCanvas: document.getElementById('previewCanvas'),
  canvasOverlay: document.getElementById('canvasOverlay'),
  dropOverlay: document.getElementById('dropOverlay'),
  viewportHint: document.getElementById('viewportHint'),

  photoCountBadge: document.getElementById('photoCountBadge'),
  filmstripTrack: document.getElementById('filmstripTrack'),
  reverseOrderBtn: document.getElementById('reverseOrderBtn'),
  shuffleOrderBtn: document.getElementById('shuffleOrderBtn'),

  layoutCountTag: document.getElementById('layoutCountTag'),
  workModeHint: document.getElementById('workModeHint'),
  aspectModeHint: document.getElementById('aspectModeHint'),
  workModeBtns: Array.from(document.querySelectorAll('[data-work-mode]')),
  aspectModeBtns: Array.from(document.querySelectorAll('[data-aspect-mode]')),
  layoutGrid: document.getElementById('layoutGrid'),
  layoutErrorBox: document.getElementById('layoutErrorBox'),
  layoutErrorText: document.getElementById('layoutErrorText'),

  borderModeTag: document.getElementById('borderModeTag'),
  borderSlider: document.getElementById('borderSlider'),
  borderValueText: document.getElementById('borderValueText'),
  borderPresetBtns: Array.from(document.querySelectorAll('[data-border-preset]')),

  bgColorName: document.getElementById('bgColorName'),
  bgSwatches: Array.from(document.querySelectorAll('.lr-swatch')),
  bgColorPicker: document.getElementById('bgColorPicker'),
  bgColorPreviewDot: document.getElementById('bgColorPreviewDot'),
  bgHexInput: document.getElementById('bgHexInput'),

  gapPxTag: document.getElementById('gapPxTag'),
  gapSlider: document.getElementById('gapSlider'),
  gapValueText: document.getElementById('gapValueText'),
  radiusSlider: document.getElementById('radiusSlider'),
  radiusValueText: document.getElementById('radiusValueText'),

  targetMpReadout: document.getElementById('targetMpReadout'),
  resManualInput: document.getElementById('resManualInput'),
  applyResBtn: document.getElementById('applyResBtn'),
  resNotice: document.getElementById('resNotice'),
  resSlider: document.getElementById('resSlider'),
  resTicks: Array.from(document.querySelectorAll('.lr-tick')),
  exportDimsSummary: document.getElementById('exportDimsSummary'),
  nativeMpSummary: document.getElementById('nativeMpSummary'),

  formatBtns: Array.from(document.querySelectorAll('[data-format]')),
  qualityControlRow: document.getElementById('qualityControlRow'),
  qualitySlider: document.getElementById('qualitySlider'),
  qualityValueText: document.getElementById('qualityValueText'),

  exportProgressCard: document.getElementById('exportProgressCard'),
  progressStageText: document.getElementById('progressStageText'),
  progressPctText: document.getElementById('progressPctText'),
  progressBarFill: document.getElementById('progressBarFill'),
  progressDetailText: document.getElementById('progressDetailText'),
  revealFinderBtn: document.getElementById('revealFinderBtn'),
  cancelExportBtn: document.getElementById('cancelExportBtn'),
  dismissProgressBtn: document.getElementById('dismissProgressBtn'),
};

// ============================================================================
// Helpers
// ============================================================================

function formatAspectRatioLabel(w, h) {
  const r = w / h;
  const known = [
    [1, 1, '1:1'],
    [3, 2, '3:2'],
    [2, 3, '2:3'],
    [4, 3, '4:3'],
    [3, 4, '3:4'],
    [16, 9, '16:9'],
    [9, 16, '9:16'],
    [5, 4, '5:4'],
    [4, 5, '4:5'],
    [16, 10, '16:10'],
    [21, 9, '21:9'],
  ];
  for (const [a, b, label] of known) {
    if (Math.abs(r - a / b) < 0.045) return label;
  }
  return r >= 1 ? `${r.toFixed(1)}:1` : `1:${(1 / r).toFixed(1)}`;
}

function qualityTierLabel(q) {
  if (q >= 95) return '极高';
  if (q >= 88) return '高质量';
  if (q >= 74) return '标准';
  return '紧凑';
}

function updateSliderFill(slider) {
  const min = parseFloat(slider.min) || 0;
  const max = parseFloat(slider.max) || 100;
  const val = parseFloat(slider.value) || 0;
  const pct = ((val - min) / (max - min)) * 100;
  slider.style.background = `linear-gradient(to right, #2680eb 0%, #2680eb ${pct}%, #3d3d3d ${pct}%, #3d3d3d 100%)`;
}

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

function normalizeHex(val) {
  const cleaned = String(val || '').trim();
  const match = cleaned.match(/^#?([0-9a-fA-F]{6})$/);
  if (!match) return null;
  return `#${match[1].toUpperCase()}`;
}

function getActiveLayout() {
  const layouts = state.layoutResult.layouts;
  if (!layouts.length) return null;
  const idx = Math.min(state.activeLayoutIndex, layouts.length - 1);
  return layouts[idx];
}

// ============================================================================
// Image Loading (Browser Files + Native macOS File Store)
// ============================================================================

async function loadImageFile(file) {
  const id = `photo_${photoIdCounter++}`;
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  await img.decode();

  const maxThumb = 180;
  const scale = Math.min(1, maxThumb / Math.max(img.naturalWidth, img.naturalHeight));
  const tw = Math.max(1, Math.round(img.naturalWidth * scale));
  const th = Math.max(1, Math.round(img.naturalHeight * scale));
  const tCanvas = document.createElement('canvas');
  tCanvas.width = tw;
  tCanvas.height = th;
  const tCtx = tCanvas.getContext('2d');
  tCtx.drawImage(img, 0, 0, tw, th);
  const thumbUrl = tCanvas.toDataURL('image/jpeg', 0.84);

  let nativeId;
  if (isNativeApp()) {
    nativeId = `inline_${id}_${Date.now()}`;
    const base64 = await fileToBase64(file);
    postNative({
      action: 'registerInlinePhoto',
      nativeId,
      name: file.name || `Photo_${photoIdCounter}.jpg`,
      base64,
    });
  }

  return {
    id,
    nativeId,
    name: file.name || `Photo_${photoIdCounter}.jpg`,
    file,
    url,
    thumbUrl,
    img,
    width: img.naturalWidth,
    height: img.naturalHeight,
  };
}

async function importFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;

  const loaded = [];
  for (const file of files) {
    try {
      const item = await loadImageFile(file);
      loaded.push(item);
    } catch (err) {
      console.warn('Skipped unreadable image:', file.name, err);
    }
  }
  if (!loaded.length) return;

  state.photos.push(...loaded);
  if (!state.selectedPhotoId && state.photos.length) {
    state.selectedPhotoId = state.photos[0].id;
  }
  recomputeAndRender();
}

async function importNativePhotos(items) {
  if (!Array.isArray(items) || !items.length) return;
  const loaded = [];
  for (const meta of items) {
    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = meta.previewUrl;
      await img.decode();
      loaded.push({
        id: `photo_${photoIdCounter++}`,
        nativeId: meta.nativeId,
        name: meta.name,
        url: meta.previewUrl,
        thumbUrl: meta.thumbUrl,
        img,
        width: meta.width,
        height: meta.height,
      });
    } catch (err) {
      console.warn('Failed to load native preview:', meta.name, err);
    }
  }
  if (!loaded.length) return;
  state.photos.push(...loaded);
  if (!state.selectedPhotoId && state.photos.length) {
    state.selectedPhotoId = state.photos[0].id;
  }
  recomputeAndRender();
}

function removePhoto(photoId) {
  const idx = state.photos.findIndex((p) => p.id === photoId);
  if (idx === -1) return;
  const [removed] = state.photos.splice(idx, 1);
  if (removed.url?.startsWith('blob:')) URL.revokeObjectURL(removed.url);
  if (removed.nativeId) postNative({ action: 'removePhoto', nativeId: removed.nativeId });
  if (state.selectedPhotoId === photoId) {
    state.selectedPhotoId = state.photos[Math.min(idx, state.photos.length - 1)]?.id || null;
  }
  recomputeAndRender();
}

function clearAllPhotos() {
  for (const p of state.photos) {
    if (p.url?.startsWith('blob:')) URL.revokeObjectURL(p.url);
  }
  state.photos = [];
  state.selectedPhotoId = null;
  state.activeLayoutIndex = 0;
  postNative({ action: 'clearPhotos' });
  recomputeAndRender();
}

function reorderPhoto(fromIdx, toIdx) {
  if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
  if (fromIdx >= state.photos.length || toIdx >= state.photos.length) return;
  const [moved] = state.photos.splice(fromIdx, 1);
  state.photos.splice(toIdx, 0, moved);
  state.selectedPhotoId = moved.id;
  recomputeAndRender();
}

function swapPhotos(idxA, idxB) {
  if (idxA === idxB || idxA < 0 || idxB < 0) return;
  if (idxA >= state.photos.length || idxB >= state.photos.length) return;
  const tmp = state.photos[idxA];
  state.photos[idxA] = state.photos[idxB];
  state.photos[idxB] = tmp;
  state.selectedPhotoId = state.photos[idxB].id;
  recomputeAndRender();
}

// ============================================================================
// Layout Computation & UI Synchronization
// ============================================================================

function recomputeAndRender() {
  state.layoutResult = generateLayouts(state.photos, {
    gapPercent: state.gapPercent,
    borderPercent: state.borderPercent,
    workMode: state.workMode,
    aspectMode: state.aspectMode,
  });

  if (state.activeLayoutIndex >= state.layoutResult.layouts.length) {
    state.activeLayoutIndex = Math.max(0, state.layoutResult.layouts.length - 1);
  }

  renderLayoutCards();
  renderFilmstrip();
  updateExportReadouts();
  renderCanvasPreview();
  syncButtonsState();
}

function syncButtonsState() {
  const hasPhotos = state.photos.length > 0;
  const canExport = hasPhotos && Boolean(getActiveLayout()) && !state.isExporting;

  dom.clearBtn.disabled = !hasPhotos || state.isExporting;
  dom.reverseOrderBtn.disabled = state.photos.length < 2;
  dom.shuffleOrderBtn.disabled = state.photos.length < 2;
  dom.topExportBtn.disabled = !canExport;
  dom.exportBtn.disabled = !canExport;

  dom.emptyState.classList.toggle('hidden', hasPhotos);
  dom.canvasStage.classList.toggle('hidden', !hasPhotos);
  dom.viewportHint.classList.toggle('hidden', !hasPhotos);
}

// ============================================================================
// Render 4 Live Schematic Layout Cards (2x2 Grid) + <3 Error Banner
// ============================================================================

function createSchematicSVG(solved) {
  const pad = 4;
  const vw = solved.innerW;
  const vh = solved.innerH;
  const maxW = 72;
  const maxH = 38;
  const scale = Math.min(maxW / vw, maxH / vh);
  const svgW = Math.max(16, vw * scale);
  const svgH = Math.max(12, vh * scale);

  const rectsSvg = solved.rects
    .map((r) => {
      const rx = (r.x - solved.border) * scale;
      const ry = (r.y - solved.border) * scale;
      const rw = Math.max(1.6, r.w * scale);
      const rh = Math.max(1.6, r.h * scale);
      return `<rect x="${rx.toFixed(2)}" y="${ry.toFixed(2)}" width="${rw.toFixed(
        2
      )}" height="${rh.toFixed(2)}" rx="1" fill="currentColor" opacity="0.74"/>`;
    })
    .join('');

  return `<svg width="${(svgW + pad * 2).toFixed(1)}" height="${(svgH + pad * 2).toFixed(
    1
  )}" viewBox="${-pad} ${-pad} ${(svgW + pad * 2).toFixed(1)} ${(svgH + pad * 2).toFixed(
    1
  )}" xmlns="http://www.w3.org/2000/svg">${rectsSvg}</svg>`;
}

function renderLayoutCards() {
  const { layouts, hasError, errorMessage } = state.layoutResult;
  dom.layoutCountTag.textContent = `${layouts.length} / 3`;
  dom.layoutGrid.innerHTML = '';

  const slotDefaults =
    state.workMode === 'staggered'
      ? [
          { name: '错缝两列', sub: '两列错缝' },
          { name: '错缝多列', sub: '多列错落' },
          { name: '风车交错', sub: '自由错落' },
        ]
      : [
          { name: '等高分列', sub: '分列对齐' },
          { name: '等宽分行', sub: '分行对齐' },
          { name: '主次画册', sub: '焦点网格' },
        ];

  for (let i = 0; i < 3; i++) {
    const layout = layouts[i];
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'lr-layout-card';

    if (layout) {
      if (i === state.activeLayoutIndex) card.classList.add('is-active');
      const arStr = formatAspectRatioLabel(layout.solved.totalW, layout.solved.totalH);
      card.title = `${layout.label}：${layout.description}（画幅 ${arStr}）`;
      card.innerHTML = `
        <div class="lr-layout-preview" style="color:${
          i === state.activeLayoutIndex ? '#68afff' : '#8a8a8a'
        }">
          ${createSchematicSVG(layout.solved)}
        </div>
        <div class="lr-layout-name">${layout.label}</div>
        <div class="lr-layout-sub mono">${arStr}</div>
      `;
      card.addEventListener('click', () => {
        if (state.activeLayoutIndex === i) return;
        state.activeLayoutIndex = i;
        renderLayoutCards();
        updateExportReadouts();
        renderCanvasPreview();
      });
    } else {
      card.classList.add('is-disabled');
      card.disabled = true;
      card.innerHTML = `
        <div class="lr-layout-preview" style="color:#555">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="3 2"/>
            <line x1="8" y1="12" x2="16" y2="12"/>
          </svg>
        </div>
        <div class="lr-layout-name">${slotDefaults[i].name}</div>
        <div class="lr-layout-sub">不可用</div>
      `;
    }
    dom.layoutGrid.appendChild(card);
  }

  if (hasError && state.photos.length > 0) {
    dom.layoutErrorText.textContent = errorMessage;
    dom.layoutErrorBox.classList.remove('hidden');
  } else {
    dom.layoutErrorBox.classList.add('hidden');
  }
}

// ============================================================================
// Render Interactive Canvas Preview (DPR-crisp + Direct Drag-to-Swap)
// ============================================================================

let canvasDragFromIndex = null;

function renderCanvasPreview() {
  const active = getActiveLayout();
  if (!active || !state.photos.length) return;

  const { solved } = active;
  const vpRect = dom.viewport.getBoundingClientRect();
  const availW = Math.max(240, vpRect.width - 76);
  const availH = Math.max(180, vpRect.height - 76);

  const fitScale = Math.min(availW / solved.totalW, availH / solved.totalH);
  const scale = state.zoomMode === 'fit' ? fitScale : fitScale * state.zoomScale;

  const cssW = Math.max(120, Math.round(solved.totalW * scale));
  const cssH = Math.max(100, Math.round(solved.totalH * scale));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const canvas = dom.previewCanvas;
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);

  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.save();
  ctx.scale(dpr, dpr);

  ctx.fillStyle = state.backgroundColor;
  ctx.fillRect(0, 0, cssW, cssH);

  const sx = cssW / solved.totalW;
  const sy = cssH / solved.totalH;
  const radiusCss = state.cornerRadiusPx * (Math.min(cssW, cssH) / 1000);

  for (const rect of solved.rects) {
    const photo = state.photos[rect.index];
    if (!photo) continue;

    const dx = rect.x * sx;
    const dy = rect.y * sy;
    const dw = rect.w * sx;
    const dh = rect.h * sy;

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (radiusCss > 0.4) {
      drawRoundedRectPath(ctx, dx, dy, dw, dh, radiusCss);
      ctx.clip();
    }
    ctx.drawImage(photo.img, dx, dy, dw, dh);
    ctx.restore();
  }
  ctx.restore();

  dom.canvasOverlay.innerHTML = '';
  for (const rect of solved.rects) {
    const photo = state.photos[rect.index];
    if (!photo) continue;

    const hotspot = document.createElement('div');
    hotspot.className = 'lr-photo-hotspot';
    if (photo.id === state.selectedPhotoId) hotspot.classList.add('is-selected');
    hotspot.draggable = true;
    hotspot.style.left = `${rect.x * sx}px`;
    hotspot.style.top = `${rect.y * sy}px`;
    hotspot.style.width = `${rect.w * sx}px`;
    hotspot.style.height = `${rect.h * sy}px`;
    hotspot.title = `#${rect.index + 1} ${photo.name} (${photo.width}×${photo.height}) — 拖到其他照片上交换位置`;

    const badge = document.createElement('span');
    badge.className = 'lr-hotspot-badge';
    badge.textContent = `#${rect.index + 1} · ${formatAspectRatioLabel(photo.width, photo.height)}`;
    hotspot.appendChild(badge);

    hotspot.addEventListener('click', () => {
      state.selectedPhotoId = photo.id;
      syncSelectionHighlight();
    });

    hotspot.addEventListener('dragstart', (e) => {
      canvasDragFromIndex = rect.index;
      hotspot.classList.add('is-dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(rect.index));
    });

    hotspot.addEventListener('dragend', () => {
      canvasDragFromIndex = null;
      hotspot.classList.remove('is-dragging');
      dom.canvasOverlay
        .querySelectorAll('.is-drag-over')
        .forEach((el) => el.classList.remove('is-drag-over'));
    });

    hotspot.addEventListener('dragover', (e) => {
      if (canvasDragFromIndex === null || canvasDragFromIndex === rect.index) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      hotspot.classList.add('is-drag-over');
    });

    hotspot.addEventListener('dragleave', () => {
      hotspot.classList.remove('is-drag-over');
    });

    hotspot.addEventListener('drop', (e) => {
      e.preventDefault();
      hotspot.classList.remove('is-drag-over');
      if (canvasDragFromIndex !== null && canvasDragFromIndex !== rect.index) {
        swapPhotos(canvasDragFromIndex, rect.index);
      }
      canvasDragFromIndex = null;
    });

    dom.canvasOverlay.appendChild(hotspot);
  }

  dom.zoomFitBtn.textContent =
    state.zoomMode === 'fit' ? '适应' : `${Math.round(state.zoomScale * 100)}%`;
}

function syncSelectionHighlight() {
  const hotspots = dom.canvasOverlay.querySelectorAll('.lr-photo-hotspot');
  const active = getActiveLayout();
  if (active) {
    active.solved.rects.forEach((r, idx) => {
      const photo = state.photos[r.index];
      hotspots[idx]?.classList.toggle('is-selected', photo?.id === state.selectedPhotoId);
    });
  }
  const thumbs = dom.filmstripTrack.querySelectorAll('.lr-thumb');
  thumbs.forEach((el) => {
    el.classList.toggle('is-selected', el.dataset.photoId === state.selectedPhotoId);
  });
}

// ============================================================================
// Render Bottom Lightroom Filmstrip (Drag-and-Drop Custom Reordering)
// ============================================================================

let filmDragFromIndex = null;

function renderFilmstrip() {
  const count = state.photos.length;
  dom.photoCountBadge.textContent = `${count} 张`;
  dom.filmstripTrack.innerHTML = '';

  if (count === 0) {
    dom.filmstripTrack.innerHTML =
      '<div class="lr-filmstrip-empty">导入照片后将在此显示缩略图序列，支持自由拖拽自定义顺序</div>';
    return;
  }

  state.photos.forEach((photo, index) => {
    const thumb = document.createElement('div');
    thumb.className = 'lr-thumb';
    if (photo.id === state.selectedPhotoId) thumb.classList.add('is-selected');
    thumb.dataset.photoId = photo.id;
    thumb.draggable = true;
    thumb.title = `#${index + 1} ${photo.name} (${photo.width}×${photo.height})`;

    thumb.innerHTML = `
      <img src="${photo.thumbUrl}" alt="${photo.name}" />
      <span class="lr-thumb-index">${index + 1}</span>
      <span class="lr-thumb-ratio">${formatAspectRatioLabel(photo.width, photo.height)}</span>
      <div class="lr-thumb-actions">
        <button type="button" class="lr-thumb-btn del" title="移除此照片">×</button>
        <div class="lr-thumb-move-pair">
          <button type="button" class="lr-thumb-btn prev" title="前移一位">‹</button>
          <button type="button" class="lr-thumb-btn next" title="后移一位">›</button>
        </div>
      </div>
    `;

    thumb.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      state.selectedPhotoId = photo.id;
      syncSelectionHighlight();
    });

    thumb.querySelector('.del').addEventListener('click', (e) => {
      e.stopPropagation();
      removePhoto(photo.id);
    });

    const prevBtn = thumb.querySelector('.prev');
    prevBtn.disabled = index === 0;
    prevBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (index > 0) reorderPhoto(index, index - 1);
    });

    const nextBtn = thumb.querySelector('.next');
    nextBtn.disabled = index === count - 1;
    nextBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (index < count - 1) reorderPhoto(index, index + 1);
    });

    thumb.addEventListener('dragstart', (e) => {
      filmDragFromIndex = index;
      thumb.classList.add('is-dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(index));
    });

    thumb.addEventListener('dragend', () => {
      filmDragFromIndex = null;
      thumb.classList.remove('is-dragging');
      dom.filmstripTrack
        .querySelectorAll('.drag-before, .drag-after')
        .forEach((el) => el.classList.remove('drag-before', 'drag-after'));
    });

    thumb.addEventListener('dragover', (e) => {
      if (filmDragFromIndex === null || filmDragFromIndex === index) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const rect = thumb.getBoundingClientRect();
      const isRightHalf = e.clientX > rect.left + rect.width / 2;
      thumb.classList.toggle('drag-before', !isRightHalf);
      thumb.classList.toggle('drag-after', isRightHalf);
    });

    thumb.addEventListener('dragleave', () => {
      thumb.classList.remove('drag-before', 'drag-after');
    });

    thumb.addEventListener('drop', (e) => {
      e.preventDefault();
      const rect = thumb.getBoundingClientRect();
      const isRightHalf = e.clientX > rect.left + rect.width / 2;
      thumb.classList.remove('drag-before', 'drag-after');
      if (filmDragFromIndex === null || filmDragFromIndex === index) return;

      let targetIndex = isRightHalf ? index + 1 : index;
      if (filmDragFromIndex < targetIndex) targetIndex -= 1;
      reorderPhoto(filmDragFromIndex, Math.max(0, Math.min(state.photos.length - 1, targetIndex)));
      filmDragFromIndex = null;
    });

    dom.filmstripTrack.appendChild(thumb);
  });
}

// ============================================================================
// Export Readouts, Resolution Controls & Progress Bar
// ============================================================================

function updateExportReadouts() {
  const active = getActiveLayout();
  const mpStr = `${Number(state.targetMP).toFixed(1)} MP`;
  dom.targetMpReadout.textContent = mpStr;
  dom.topMpText.textContent = mpStr;

  dom.resTicks.forEach((btn) => {
    const tickMp = parseFloat(btn.dataset.mp);
    btn.classList.toggle('active', Math.abs(tickMp - state.targetMP) < 0.25);
  });

  if (!active || !state.photos.length) {
    dom.topDimsText.textContent = '未导入照片';
    dom.exportDimsSummary.textContent = '—';
    dom.nativeMpSummary.textContent = '—';
    dom.gapPxTag.textContent = '—';
    dom.exportBtnLabel.textContent = '导出照片墙';
    return;
  }

  const { solved } = active;
  const dims = computeExportDimensions(solved, state.targetMP);
  const nativeMP = estimateNativeMegapixels(solved, state.photos);
  const scale = dims.width / solved.totalW;
  const gapPx = Math.round(solved.gap * scale);
  const borderPx = Math.round(solved.border * scale);

  const dimsFormatted = `${dims.width.toLocaleString()} × ${dims.height.toLocaleString()} px`;
  dom.topDimsText.textContent = dimsFormatted;
  dom.topMpText.textContent = `${dims.megapixels.toFixed(2)} MP`;
  dom.exportDimsSummary.textContent = dimsFormatted;
  dom.nativeMpSummary.textContent = `约 ${nativeMP.toFixed(1)} MP`;
  dom.gapPxTag.textContent = `${gapPx} px`;
  dom.borderValueText.textContent = `${state.borderPercent.toFixed(1)}% · ${borderPx} px`;
  dom.gapValueText.textContent = `${state.gapPercent.toFixed(1)}%`;
  dom.exportBtnLabel.textContent = `导出照片墙 (${dims.megapixels.toFixed(1)} MP)`;
}

function setTargetMP(mp, { syncInput = true, notice = null, noticeType = 'warn' } = {}) {
  const clamped = Math.max(0.5, Math.min(MAX_MEGAPIXELS, mp));
  state.targetMP = Math.round(clamped * 100) / 100;
  dom.resSlider.value = String(Math.max(1, Math.min(100, state.targetMP)));
  updateSliderFill(dom.resSlider);

  if (syncInput) {
    const cleanNum = Number.isInteger(state.targetMP)
      ? String(state.targetMP)
      : state.targetMP.toFixed(1);
    dom.resManualInput.value = `${cleanNum}mp`;
  }

  if (notice) {
    dom.resNotice.textContent = notice;
    dom.resNotice.className = `lr-inline-notice ${noticeType}`;
    dom.resNotice.classList.remove('hidden');
  } else {
    dom.resNotice.classList.add('hidden');
  }

  updateExportReadouts();
}

function applyManualResolution() {
  const parsed = parseResolutionInput(dom.resManualInput.value);
  if (!parsed.valid) {
    dom.resNotice.textContent = parsed.error;
    dom.resNotice.className = 'lr-inline-notice error';
    dom.resNotice.classList.remove('hidden');
    return;
  }
  setTargetMP(parsed.mp, {
    syncInput: true,
    notice: parsed.notice,
    noticeType: 'warn',
  });
}

function setBackgroundColor(hex, labelName = '自定义') {
  const normalized = normalizeHex(hex);
  if (!normalized) return;
  state.backgroundColor = normalized;
  state.backgroundName = labelName;

  dom.bgColorName.textContent = labelName;
  dom.bgColorPicker.value = normalized;
  dom.bgColorPreviewDot.style.background = normalized;
  dom.bgHexInput.value = normalized;

  dom.bgSwatches.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.color.toUpperCase() === normalized);
  });

  syncBorderPresetButtons();
  renderCanvasPreview();
}

function syncBorderPresetButtons() {
  const b = state.borderPercent;
  let preset = 'custom';
  if (b === 0) preset = 'none';
  else if (b > 0 && b <= 5) preset = 'thin';
  else if (b >= 10 && (state.backgroundColor === '#FFFFFF' || state.backgroundColor === '#EBEBEB')) {
    preset = 'white-large';
  }

  dom.borderPresetBtns.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.borderPreset === preset);
  });

  if (preset === 'none') dom.borderModeTag.textContent = '无边框';
  else if (preset === 'thin') dom.borderModeTag.textContent = '细边框';
  else if (preset === 'white-large') dom.borderModeTag.textContent = '白色大边框';
  else dom.borderModeTag.textContent = `自定义 ${b.toFixed(1)}%`;
}

// ============================================================================
// Export Execution & Progress UI
// ============================================================================

async function startExport() {
  const active = getActiveLayout();
  if (!active || !state.photos.length || state.isExporting) return;

  state.isExporting = true;
  state.lastExportFilePath = null;
  syncButtonsState();

  const dims = computeExportDimensions(active.solved, state.targetMP);

  dom.exportProgressCard.classList.remove('hidden', 'is-done', 'is-error');
  dom.revealFinderBtn.classList.add('hidden');
  dom.cancelExportBtn.classList.remove('hidden');
  dom.dismissProgressBtn.classList.add('hidden');
  dom.progressStageText.textContent = isDesktopApp() ? '请选择保存位置...' : '正在准备导出...';
  dom.progressPctText.textContent = '0%';
  dom.progressBarFill.style.width = '0%';
  dom.progressDetailText.textContent = `${dims.width.toLocaleString()} × ${dims.height.toLocaleString()} px`;

  try {
    const res = await exportController.exportPhotoWall({
      solved: active.solved,
      photos: state.photos,
      exportDims: dims,
      backgroundColor: state.backgroundColor,
      cornerRadiusPx: state.cornerRadiusPx,
      format: state.format,
      quality: state.quality / 100,
      onProgress: ({ stage, percent, message, elapsedMs }) => {
        const clampedPct = Math.max(0, Math.min(100, percent));
        dom.progressBarFill.style.width = `${clampedPct}%`;
        dom.progressPctText.textContent = `${clampedPct}%`;

        if (stage === 'init' || stage === 'background') {
          dom.progressStageText.textContent = '初始化画布';
        } else if (stage === 'render') {
          dom.progressStageText.textContent = '渲染高分辨率照片';
        } else if (stage === 'encode') {
          dom.progressStageText.textContent = '编码输出图像';
        } else if (stage === 'done') {
          dom.progressStageText.textContent = isDesktopApp() ? '导出完成，已保存到本地' : '导出完成，已开始下载';
        }

        const sec = (elapsedMs / 1000).toFixed(1);
        dom.progressDetailText.textContent =
          stage === 'done' ? message : `${message} (${sec}s)`;
      },
    });

    dom.exportProgressCard.classList.add('is-done');
    dom.cancelExportBtn.classList.add('hidden');
    dom.dismissProgressBtn.classList.remove('hidden');
    if (res?.filePath) {
      state.lastExportFilePath = res.filePath;
      dom.revealFinderBtn.classList.remove('hidden');
    }
  } catch (err) {
    if (err?.message === 'CANCELLED') {
      dom.progressStageText.textContent = '已取消导出';
      dom.progressDetailText.textContent = '导出任务已中止';
      dom.progressBarFill.style.width = '0%';
      dom.progressPctText.textContent = '0%';
    } else {
      dom.exportProgressCard.classList.add('is-error');
      dom.progressStageText.textContent = '导出失败';
      dom.progressDetailText.textContent = err?.message || '未知错误';
    }
    dom.cancelExportBtn.classList.add('hidden');
    dom.dismissProgressBtn.classList.remove('hidden');
  } finally {
    state.isExporting = false;
    syncButtonsState();
  }
}

// ============================================================================
// Sample Loader & Native Menu Hooks
// ============================================================================

async function loadSampleSet() {
  dom.sampleBtn.disabled = true;
  dom.emptySampleBtn.disabled = true;
  const prevLabel = dom.emptySampleBtn.textContent;
  dom.emptySampleBtn.textContent = '正在生成示例照片...';
  try {
    const files = await generateSampleFiles();
    clearAllPhotos();
    await importFiles(files);
  } finally {
    dom.sampleBtn.disabled = false;
    dom.emptySampleBtn.disabled = false;
    dom.emptySampleBtn.textContent = prevLabel;
  }
}

function openFileImporter() {
  if (isNativeApp()) {
    postNative({ action: 'openFiles' });
  } else {
    dom.fileInput.click();
  }
}

function registerNativeCallbacks() {
  window.__onNativePhotosAdded = (items) => {
    importNativePhotos(items);
  };
  window.__onNativeMenuAction = (action) => {
    if (action === 'import') openFileImporter();
    else if (action === 'samples') loadSampleSet();
    else if (action === 'export') startExport();
    else if (action === 'zoomIn') dom.zoomInBtn.click();
    else if (action === 'zoomOut') dom.zoomOutBtn.click();
    else if (action === 'zoomFit') dom.zoomFitBtn.click();
  };
  window.__onNativeDropHover = (active) => {
    dom.dropOverlay.classList.toggle('hidden', !active);
  };
}

// ============================================================================
// Event Wiring
// ============================================================================

function bindEvents() {
  dom.importBtn.addEventListener('click', openFileImporter);
  dom.emptyImportBtn.addEventListener('click', openFileImporter);
  dom.addMoreBtn.addEventListener('click', openFileImporter);
  dom.fileInput.addEventListener('change', (e) => {
    importFiles(e.target.files);
    dom.fileInput.value = '';
  });

  dom.sampleBtn.addEventListener('click', loadSampleSet);
  dom.emptySampleBtn.addEventListener('click', loadSampleSet);
  dom.clearBtn.addEventListener('click', clearAllPhotos);

  // External drag-and-drop import on viewport (Browser mode; native mode also handles Finder drags)
  let dragDepth = 0;
  dom.viewport.addEventListener('dragenter', (e) => {
    if (canvasDragFromIndex !== null || filmDragFromIndex !== null) return;
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepth++;
    dom.dropOverlay.classList.remove('hidden');
  });

  dom.viewport.addEventListener('dragover', (e) => {
    if (canvasDragFromIndex !== null || filmDragFromIndex !== null) return;
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });

  dom.viewport.addEventListener('dragleave', () => {
    if (dragDepth <= 0) return;
    dragDepth--;
    if (dragDepth === 0) dom.dropOverlay.classList.add('hidden');
  });

  dom.viewport.addEventListener('drop', (e) => {
    if (canvasDragFromIndex !== null || filmDragFromIndex !== null) return;
    dragDepth = 0;
    dom.dropOverlay.classList.add('hidden');
    if (e.dataTransfer?.files?.length) {
      e.preventDefault();
      importFiles(e.dataTransfer.files);
    }
  });

  dom.reverseOrderBtn.addEventListener('click', () => {
    state.photos.reverse();
    recomputeAndRender();
  });

  dom.shuffleOrderBtn.addEventListener('click', () => {
    for (let i = state.photos.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [state.photos[i], state.photos[j]] = [state.photos[j], state.photos[i]];
    }
    recomputeAndRender();
  });

  dom.zoomOutBtn.addEventListener('click', () => {
    state.zoomMode = 'manual';
    state.zoomScale = Math.max(0.4, Math.round((state.zoomScale - 0.15) * 100) / 100);
    renderCanvasPreview();
  });

  dom.zoomInBtn.addEventListener('click', () => {
    state.zoomMode = 'manual';
    state.zoomScale = Math.min(2.5, Math.round((state.zoomScale + 0.15) * 100) / 100);
    renderCanvasPreview();
  });

  dom.zoomFitBtn.addEventListener('click', () => {
    state.zoomMode = 'fit';
    state.zoomScale = 1;
    renderCanvasPreview();
  });

  // Work mode switcher (错落排版 / 规整排版)
  const workModeLabels = {
    staggered: '内缝错落非对齐',
    classic: '工整行列与画册',
  };
  dom.workModeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.workMode;
      if (state.workMode === next) return;
      state.workMode = next;
      state.activeLayoutIndex = 0;
      dom.workModeBtns.forEach((b) => b.classList.toggle('active', b === btn));
      dom.workModeHint.textContent = workModeLabels[next] || '';
      recomputeAndRender();
    });
  });

  // Aspect orientation switcher (横向矩形 / 1:1 方画幅 / 竖向画幅)
  const aspectLabels = {
    landscape: '横向 ~3:2',
    square: '方形 1:1',
    portrait: '竖向 ~3:4',
  };
  dom.aspectModeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.aspectMode;
      if (state.aspectMode === next) return;
      state.aspectMode = next;
      dom.aspectModeBtns.forEach((b) => b.classList.toggle('active', b === btn));
      dom.aspectModeHint.textContent = aspectLabels[next] || '';
      recomputeAndRender();
    });
  });

  // Border presets
  dom.borderPresetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = btn.dataset.borderPreset;
      if (preset === 'none') {
        state.borderPercent = 0;
      } else if (preset === 'thin') {
        state.borderPercent = 4;
      } else if (preset === 'white-large') {
        state.borderPercent = 14;
        setBackgroundColor('#FFFFFF', '纯白');
      }
      dom.borderSlider.value = String(state.borderPercent);
      updateSliderFill(dom.borderSlider);
      syncBorderPresetButtons();
      recomputeAndRender();
    });
  });

  dom.borderSlider.addEventListener('input', () => {
    state.borderPercent = parseFloat(dom.borderSlider.value);
    updateSliderFill(dom.borderSlider);
    syncBorderPresetButtons();
    recomputeAndRender();
  });

  dom.bgSwatches.forEach((btn) => {
    btn.addEventListener('click', () => {
      setBackgroundColor(btn.dataset.color, btn.dataset.name);
    });
  });

  dom.bgColorPicker.addEventListener('input', () => {
    setBackgroundColor(dom.bgColorPicker.value, '自定义');
  });

  dom.bgHexInput.addEventListener('change', () => {
    const normalized = normalizeHex(dom.bgHexInput.value);
    if (normalized) {
      setBackgroundColor(normalized, '自定义');
    } else {
      dom.bgHexInput.value = state.backgroundColor;
    }
  });

  dom.gapSlider.addEventListener('input', () => {
    state.gapPercent = parseFloat(dom.gapSlider.value);
    dom.gapValueText.textContent = `${state.gapPercent.toFixed(1)}%`;
    updateSliderFill(dom.gapSlider);
    recomputeAndRender();
  });

  dom.radiusSlider.addEventListener('input', () => {
    state.cornerRadiusPx = parseInt(dom.radiusSlider.value, 10);
    dom.radiusValueText.textContent = `${state.cornerRadiusPx} px`;
    updateSliderFill(dom.radiusSlider);
    renderCanvasPreview();
  });

  dom.resSlider.addEventListener('input', () => {
    setTargetMP(parseFloat(dom.resSlider.value), { syncInput: true });
  });

  dom.resTicks.forEach((btn) => {
    btn.addEventListener('click', () => {
      setTargetMP(parseFloat(btn.dataset.mp), { syncInput: true });
    });
  });

  dom.applyResBtn.addEventListener('click', applyManualResolution);
  dom.resManualInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyManualResolution();
    }
  });
  dom.resManualInput.addEventListener('blur', () => {
    if (dom.resManualInput.value.trim()) applyManualResolution();
  });

  dom.formatBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.format = btn.dataset.format;
      dom.formatBtns.forEach((b) => b.classList.toggle('active', b === btn));
      const isPng = state.format === 'png';
      dom.qualitySlider.disabled = isPng;
      dom.qualityControlRow.style.opacity = isPng ? '0.45' : '1';
      dom.qualityValueText.textContent = isPng
        ? '无损压缩 (100%)'
        : `${state.quality}% · ${qualityTierLabel(state.quality)}`;
    });
  });

  dom.qualitySlider.addEventListener('input', () => {
    state.quality = parseInt(dom.qualitySlider.value, 10);
    dom.qualityValueText.textContent = `${state.quality}% · ${qualityTierLabel(state.quality)}`;
    updateSliderFill(dom.qualitySlider);
  });

  dom.topExportBtn.addEventListener('click', startExport);
  dom.exportBtn.addEventListener('click', startExport);
  dom.cancelExportBtn.addEventListener('click', () => exportController.cancel());
  dom.dismissProgressBtn.addEventListener('click', () => {
    dom.exportProgressCard.classList.add('hidden');
  });
  dom.revealFinderBtn.addEventListener('click', () => {
    if (!state.lastExportFilePath) return;
    if (isNativeApp()) {
      postNative({ action: 'revealInFinder', filePath: state.lastExportFilePath });
    } else if (isTauriApp()) {
      window.__TAURI__.core.invoke('reveal_in_explorer', { path: state.lastExportFilePath });
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (!state.selectedPhotoId) return;
    const idx = state.photos.findIndex((p) => p.id === state.selectedPhotoId);
    if (idx === -1) return;

    if (e.key === 'Backspace' || e.key === 'Delete') {
      removePhoto(state.selectedPhotoId);
    } else if (e.altKey && e.key === 'ArrowLeft' && idx > 0) {
      e.preventDefault();
      reorderPhoto(idx, idx - 1);
    } else if (e.altKey && e.key === 'ArrowRight' && idx < state.photos.length - 1) {
      e.preventDefault();
      reorderPhoto(idx, idx + 1);
    }
  });

  const ro = new ResizeObserver(() => {
    if (state.photos.length) renderCanvasPreview();
  });
  ro.observe(dom.viewport);
}

// ============================================================================
// Initialize
// ============================================================================

function init() {
  registerNativeCallbacks();
  if (isNativeApp()) {
    const webpBtn = dom.formatBtns.find((b) => b.dataset.format === 'webp');
    if (webpBtn) {
      webpBtn.dataset.format = 'heic';
      webpBtn.textContent = 'HEIC';
    }
  }
  if (isTauriApp()) {
    dom.revealFinderBtn.textContent = '在文件夹中显示';
  }
  [dom.borderSlider, dom.gapSlider, dom.radiusSlider, dom.resSlider, dom.qualitySlider].forEach(
    updateSliderFill
  );
  syncBorderPresetButtons();
  bindEvents();
  recomputeAndRender();
}

init();
