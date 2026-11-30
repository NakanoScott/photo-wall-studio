import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateLayouts,
  hasFullInternalCut,
  measureSeamAlignment,
  computeExportDimensions,
  parseResolutionInput,
  MAX_TOTAL_PIXELS,
} from '../src/layoutEngine.js';

function makeMockPhotos(specs) {
  return specs.map(([w, h], i) => ({ id: `p${i}`, width: w, height: h }));
}

function assertRectsNonOverlappingAndExact(solved, photos) {
  assert.equal(solved.rects.length, photos.length);

  for (const rect of solved.rects) {
    const expectedRatio = photos[rect.index].width / photos[rect.index].height;
    const actualRatio = rect.w / rect.h;
    assert.ok(
      Math.abs(actualRatio - expectedRatio) < 1e-5,
      `Aspect ratio drift on photo ${rect.index}: ${actualRatio} vs ${expectedRatio}`
    );
  }

  const minX = Math.min(...solved.rects.map((r) => r.x));
  const minY = Math.min(...solved.rects.map((r) => r.y));
  const maxX = Math.max(...solved.rects.map((r) => r.x + r.w));
  const maxY = Math.max(...solved.rects.map((r) => r.y + r.h));

  assert.ok(Math.abs(minX - solved.border) < 1e-4);
  assert.ok(Math.abs(minY - solved.border) < 1e-4);
  assert.ok(Math.abs(maxX - (solved.border + solved.innerW)) < 1e-4);
  assert.ok(Math.abs(maxY - (solved.border + solved.innerH)) < 1e-4);

  for (let i = 0; i < solved.rects.length; i++) {
    for (let j = i + 1; j < solved.rects.length; j++) {
      const a = solved.rects[i];
      const b = solved.rects[j];
      const dx = Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w));
      const dy = Math.max(a.y - (b.y + b.h), b.y - (a.y + a.h));
      const sep = Math.max(dx, dy);
      assert.ok(sep >= solved.gap - 1e-3, `Overlap between #${a.index} and #${b.index}`);
    }
  }
}

const SAMPLE_6_PHOTOS = makeMockPhotos([
  [1400, 2100], // 2:3 portrait
  [1920, 1440], // 4:3 landscape
  [2100, 1400], // 3:2 landscape
  [1600, 1600], // 1:1 square
  [1500, 1450], // near square
  [1400, 2050], // 2:3 portrait
]);

test('0, 1, 2 photos trigger insufficient layouts error in both work modes', () => {
  for (const workMode of ['staggered', 'classic']) {
    assert.equal(generateLayouts([], { workMode }).hasError, true);
    const r1 = generateLayouts(makeMockPhotos([[3000, 2000]]), { workMode });
    assert.equal(r1.hasError, true);
    assert.equal(r1.layouts.length, 1);

    const r2 = generateLayouts(
      makeMockPhotos([
        [3000, 2000],
        [2000, 3000],
      ]),
      { workMode }
    );
    assert.equal(r2.hasError, true);
    assert.equal(r2.layouts.length, 2);
  }
});

test('Staggered work mode (landscape) produces 3 distinct horizontal staggered layouts', () => {
  const res = generateLayouts(SAMPLE_6_PHOTOS, {
    gapPercent: 2.0,
    borderPercent: 14,
    workMode: 'staggered',
    aspectMode: 'landscape',
  });
  assert.equal(res.hasError, false);
  assert.equal(res.layouts.length, 3);

  const sigs = new Set(res.layouts.map((l) => l.solved.signature));
  assert.equal(sigs.size, 3);

  for (const layout of res.layouts) {
    assertRectsNonOverlappingAndExact(layout.solved, SAMPLE_6_PHOTOS);
    // Must be clearly horizontal rectangle (NOT square 1:1!)
    assert.ok(
      layout.solved.innerAspectRatio >= 1.25,
      `Expected landscape ratio >= 1.25 for ${layout.label} (${layout.solved.signature}), got ${layout.solved.innerAspectRatio.toFixed(3)}`
    );
  }

  // Slot 0: 错缝两列 should be a 2-column staggered layout with zero aligned crosshairs
  const twoCol = res.layouts[0];
  assert.equal(twoCol.id, 'staggered-2col');
  assert.equal(twoCol.solved.tree.type, 'H');
  assert.equal(twoCol.solved.tree.children.length, 2);
  const seam = measureSeamAlignment(twoCol.solved);
  assert.equal(seam.alignedCrosshairs, 0, '2-column staggered horizontal seams should NOT align!');

  // All 3 staggered landscape layouts must have zero aligned grid crosshairs!
  for (const l of res.layouts) {
    assert.equal(
      measureSeamAlignment(l.solved).alignedCrosshairs,
      0,
      `Expected 0 aligned crosshairs for ${l.label} (${l.solved.signature})`
    );
  }
});

test('Staggered work mode (1:1 square & portrait) adapts overall canvas aspect ratio', () => {
  const sq = generateLayouts(SAMPLE_6_PHOTOS, {
    gapPercent: 2.0,
    borderPercent: 14,
    workMode: 'staggered',
    aspectMode: 'square',
  });
  assert.equal(sq.hasError, false);
  assert.equal(sq.layouts.length, 3);
  for (const l of sq.layouts) {
    assertRectsNonOverlappingAndExact(l.solved, SAMPLE_6_PHOTOS);
    assert.ok(
      l.solved.innerAspectRatio >= 0.80 && l.solved.innerAspectRatio <= 1.22,
      `Expected near 1:1 for ${l.label}, got ${l.solved.innerAspectRatio.toFixed(3)}`
    );
  }
  // In 1:1 mode, Slot 2 should be a true non-guillotine Pinwheel!
  assert.equal(hasFullInternalCut(sq.layouts[2].solved), false);

  const pt = generateLayouts(SAMPLE_6_PHOTOS, {
    gapPercent: 2.0,
    borderPercent: 14,
    workMode: 'staggered',
    aspectMode: 'portrait',
  });
  assert.equal(pt.hasError, false);
  assert.equal(pt.layouts.length, 3);
  for (const l of pt.layouts) {
    assertRectsNonOverlappingAndExact(l.solved, SAMPLE_6_PHOTOS);
    assert.ok(
      l.solved.innerAspectRatio <= 0.95,
      `Expected portrait ratio <= 0.95 for ${l.label}, got ${l.solved.innerAspectRatio.toFixed(3)}`
    );
  }
});

test('Classic work mode produces 3 distinct structured layouts for 3, 4, 6, 9 photos', () => {
  const sets = [
    [[2000, 3000], [3000, 2000], [2500, 2500]],
    [[2000, 3000], [3000, 2000], [2500, 2500], [4000, 2250]],
    [[1400, 2100], [1920, 1440], [2100, 1400], [1600, 1600], [1500, 1450], [1400, 2050]],
    [[3000, 2000], [2000, 3000], [2400, 2400], [3200, 1800], [2100, 2800], [3000, 2000], [2000, 3000], [2800, 2100], [2400, 2400]],
  ];
  for (const spec of sets) {
    const photos = makeMockPhotos(spec);
    for (const workMode of ['staggered', 'classic']) {
      const res = generateLayouts(photos, {
        gapPercent: 2.0,
        borderPercent: 14,
        workMode,
        aspectMode: 'landscape',
      });
      assert.equal(res.hasError, false);
      assert.equal(res.layouts.length, 3);
      assert.equal(new Set(res.layouts.map((l) => l.solved.signature)).size, 3);
      for (const l of res.layouts) {
        assertRectsNonOverlappingAndExact(l.solved, photos);
      }
    }
  }
});

test('100MP export dimension calculation & manual resolution parser', () => {
  const res = generateLayouts(SAMPLE_6_PHOTOS, { workMode: 'staggered', aspectMode: 'landscape' });
  for (const mp of [1, 12, 24, 45, 60, 100, 150]) {
    const dim = computeExportDimensions(res.layouts[0].solved, mp);
    assert.ok(dim.totalPixels <= MAX_TOTAL_PIXELS);
  }
  assert.equal(parseResolutionInput('45mp').mp, 45);
  assert.equal(parseResolutionInput('24 MP').mp, 24);
  assert.equal(parseResolutionInput('1亿').mp, 100);
  assert.equal(parseResolutionInput('150mp').mp, 100);
});
