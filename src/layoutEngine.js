/**
 * Exact-Aspect-Ratio Photo Wall Layout Engine
 *
 * Unified Closed-Form Linear Solver:
 * Both standard BSP splits ('H' / 'V') AND Non-Guillotine Pinwheel nodes ('pinwheel')
 * satisfy the exact linear relation W = a * H + b * g for arbitrary uniform gap g.
 * This allows standalone pinwheels AND composed landscape/portrait pinwheels
 * (e.g. H(Pinwheel, Side), V(Pinwheel, Bottom)) to solve in exact closed form!
 *
 * Work Modes (工作模式):
 * - 'staggered' (错落排版): 3 distinct non-aligned staggered arrangements
 *     1. 错缝两列 (Staggered 2-Column — misaligned middle horizontal seams!)
 *     2. 错缝多列 (Staggered Multi-Column / Staggered Gallery)
 *     3. 风车交错 (Interlocking Non-Guillotine Pinwheel, aspect-adapted!)
 * - 'classic' (规整排版): 3 distinct structured arrangements
 *     1. 等高分列 (Balanced Columns)
 *     2. 等宽分行 (Balanced Rows)
 *     3. 主次画册 (Hero + Nested Grid)
 *
 * Aspect Ratio Directions (画幅方向):
 * - 'landscape' (横向矩形): targets ~1.52:1 (3:2 horizontal gallery wall)
 * - 'square'    (1:1 方画幅): targets ~1.00:1
 * - 'portrait'  (竖向画幅): targets ~0.72:1
 */

export const MAX_MEGAPIXELS = 100; // 1亿像素
export const MIN_MEGAPIXELS = 0.5;
export const MAX_TOTAL_PIXELS = 100_000_000;

export const ASPECT_TARGETS = {
  landscape: 1.52,
  square: 1.0,
  portrait: 0.72,
};

/**
 * Normalize a layout tree (flattens nested same-direction H/V splits, preserves pinwheel nodes).
 */
export function normalizeTree(node) {
  if (node.type === 'leaf') return node;
  if (node.type === 'pinwheel') {
    return {
      type: 'pinwheel',
      mirror: Boolean(node.mirror),
      blocks: node.blocks.map(normalizeTree),
    };
  }
  const flattened = [];
  for (const child of node.children) {
    const norm = normalizeTree(child);
    if (norm.type === node.type) {
      flattened.push(...norm.children);
    } else {
      flattened.push(norm);
    }
  }
  if (flattened.length === 1) return flattened[0];
  return { type: node.type, children: flattened };
}

/**
 * Canonical structural signature for strict topology deduplication.
 */
export function canonicalSignature(node) {
  const norm = normalizeTree(node);
  if (norm.type === 'leaf') return String(norm.index);
  if (norm.type === 'pinwheel') {
    const dir = norm.mirror ? 'CCW' : 'CW';
    return `PIN_${dir}(${norm.blocks.map(canonicalSignature).join('|')})`;
  }
  return `${norm.type}(${norm.children.map(canonicalSignature).join(',')})`;
}

/**
 * Compute exact linear coefficients (a, b) such that W = a * H + b * g
 * for any leaf, 'H', 'V', or 'pinwheel' subtree! Returns null if a pinwheel is degenerate.
 */
function computeLinearCoeffs(node) {
  if (node.type === 'leaf') {
    return { a: node.ratio, b: 0, node };
  }

  if (node.type === 'pinwheel') {
    if (!node.blocks || node.blocks.length !== 5) return null;
    const mirror = Boolean(node.mirror);
    const arranged = mirror
      ? [node.blocks[1], node.blocks[0], node.blocks[3], node.blocks[2], node.blocks[4]]
      : node.blocks;

    const solvedBlocks = arranged.map(computeLinearCoeffs);
    if (solvedBlocks.some((c) => !c)) return null;

    const [c1, c2, c3, c4, c5] = solvedBlocks;
    const { a: a1, b: b1 } = c1;
    const { a: a2, b: b2 } = c2;
    const { a: a3, b: b3 } = c3;
    const { a: a4, b: b4 } = c4;
    const { a: a5, b: b5 } = c5;

    // Necessary condition for positive center pocket at g = 0
    if (a2 * a4 <= a1 * a3 * 1.06) return null;

    const m11 = a1 + a4;
    const m12 = a2 + a3;
    const m21 = a1 + a4 + a5;
    const m22 = -a5;
    const det = m11 * m22 - m12 * m21;
    if (Math.abs(det) < 1e-12) return null;

    const p1 = a3 + a4;
    const q1 = b3 + b4 - b1 - b2 - a3 - a4;
    const p2 = a4;
    const q2 = b4 - b1 - b5 - 1 - a4 + a5;

    const alpha1 = (p1 * m22 - m12 * p2) / det;
    const beta1 = (q1 * m22 - m12 * q2) / det;
    const alpha2 = (m11 * p2 - p1 * m21) / det;
    const beta2 = (m11 * q2 - q1 * m21) / det;

    const Apin = a1 * alpha1 + a2 * alpha2;
    const Bpin = a1 * beta1 + a2 * beta2 + b1 + b2 + 1;
    if (Apin <= 0) return null;

    return {
      a: Apin,
      b: Bpin,
      node,
      mirror,
      blocks: solvedBlocks,
      alpha1,
      beta1,
      alpha2,
      beta2,
    };
  }

  const childResults = node.children.map(computeLinearCoeffs);
  if (childResults.some((c) => !c)) return null;
  const m = childResults.length;

  if (node.type === 'H') {
    let a = 0;
    let b = m - 1;
    for (const c of childResults) {
      a += c.a;
      b += c.b;
    }
    return { a, b, node, children: childResults };
  }

  // 'V' container
  let S = 0;
  let C = m - 1;
  for (const c of childResults) {
    S += 1 / c.a;
    C -= c.b / c.a;
  }
  const a = 1 / S;
  const b = -C / S;
  return { a, b, node, children: childResults };
}

/**
 * Recursively assign exact (x, y, w, h) coordinates to every leaf.
 * Returns false if any pinwheel sub-block collapses to non-positive size.
 */
function assignRects(solved, x, y, W, H, gap, outRects) {
  const { node } = solved;

  if (node.type === 'leaf') {
    if (!Number.isFinite(W) || !Number.isFinite(H) || W <= 0 || H <= 0) return false;
    outRects.push({
      index: node.index,
      photoId: node.photoId,
      ratio: node.ratio,
      x,
      y,
      w: W,
      h: H,
    });
    return true;
  }

  if (node.type === 'pinwheel') {
    const [c1, c2, c3, c4, c5] = solved.blocks;
    const H1 = solved.alpha1 * H + solved.beta1 * gap;
    const H2 = solved.alpha2 * H + solved.beta2 * gap;
    const H3 = H - H2 - gap;
    const H4 = H - H1 - gap;
    const H5 = H1 - H2 - gap;

    const W1 = c1.a * H1 + c1.b * gap;
    const W2 = c2.a * H2 + c2.b * gap;
    const W3 = c3.a * H3 + c3.b * gap;
    const W4 = c4.a * H4 + c4.b * gap;
    const W5 = c5.a * H5 + c5.b * gap;

    const dims = [W1, H1, W2, H2, W3, H3, W4, H4, W5, H5];
    if (dims.some((d) => !Number.isFinite(d) || d <= 20)) return false;

    const localRects = [];
    if (!assignRects(c1, 0, 0, W1, H1, gap, localRects)) return false;
    if (!assignRects(c2, W1 + gap, 0, W2, H2, gap, localRects)) return false;
    if (!assignRects(c3, W - W3, H2 + gap, W3, H3, gap, localRects)) return false;
    if (!assignRects(c4, 0, H1 + gap, W4, H4, gap, localRects)) return false;
    if (!assignRects(c5, W1 + gap, H2 + gap, W5, H5, gap, localRects)) return false;

    for (const r of localRects) {
      const rx = solved.mirror ? W - (r.x + r.w) : r.x;
      outRects.push({
        ...r,
        x: x + rx,
        y: y + r.y,
      });
    }
    return true;
  }

  const { children } = solved;
  if (node.type === 'H') {
    let cursorX = x;
    for (let i = 0; i < children.length; i++) {
      const c = children[i];
      const cw = c.a * H + c.b * gap;
      if (!assignRects(c, cursorX, y, cw, H, gap, outRects)) return false;
      cursorX += cw + gap;
    }
    return true;
  }

  let cursorY = y;
  for (let i = 0; i < children.length; i++) {
    const c = children[i];
    const ch = (W - c.b * gap) / c.a;
    if (!assignRects(c, x, cursorY, W, ch, gap, outRects)) return false;
    cursorY += ch + gap;
  }
  return true;
}

/**
 * Solve ANY unified layout tree (BSP, standalone Pinwheel, or composed H/V + Pinwheel)
 * in normalized coordinates (inner area = 1000^2) with exact aspect ratios & uniform gap.
 */
export function solveLayoutTree(rawTree, { gapPercent = 1.8, borderPercent = 12 } = {}) {
  const tree = normalizeTree(rawTree);
  const solvedRoot = computeLinearCoeffs(tree);
  if (!solvedRoot) return null;

  const BASE = 1000;
  const targetArea = BASE * BASE;

  const trySolveWithGap = (gapVal) => {
    const { a, b } = solvedRoot;
    const disc = b * gapVal * (b * gapVal) + 4 * a * targetArea;
    if (disc <= 0 || a <= 0) return null;
    const innerH = (-b * gapVal + Math.sqrt(disc)) / (2 * a);
    const innerW = a * innerH + b * gapVal;
    if (innerW <= 0 || innerH <= 0) return null;

    const rects = [];
    if (!assignRects(solvedRoot, 0, 0, innerW, innerH, gapVal, rects)) return null;

    let minDim = Infinity;
    for (const r of rects) {
      if (!Number.isFinite(r.w) || !Number.isFinite(r.h) || r.w <= 0 || r.h <= 0) return null;
      minDim = Math.min(minDim, r.w, r.h);
    }
    return { innerW, innerH, gap: gapVal, rects, minDim };
  };

  const requestedGap = Math.max(0, gapPercent / 100) * BASE;
  let result = trySolveWithGap(requestedGap);

  if (!result || result.minDim < 18) {
    const zeroCheck = trySolveWithGap(0);
    if (!zeroCheck || zeroCheck.minDim < 28) return null;

    let lo = 0;
    let hi = requestedGap;
    let best = zeroCheck;
    for (let iter = 0; iter < 16; iter++) {
      const mid = (lo + hi) / 2;
      const cand = trySolveWithGap(mid);
      if (cand && cand.minDim >= 18) {
        best = cand;
        lo = mid;
      } else {
        hi = mid;
      }
    }
    result = best;
  }

  return finalizeSolvedLayout(tree, result, borderPercent);
}

/**
 * Convenience wrapper for standalone Pinwheel trees.
 */
export function solvePinwheelLayout(
  blocks,
  { gapPercent = 1.8, borderPercent = 12, mirror = false } = {}
) {
  return solveLayoutTree(
    { type: 'pinwheel', mirror, blocks },
    { gapPercent, borderPercent }
  );
}

function finalizeSolvedLayout(tree, result, borderPercent) {
  const { innerW, innerH, gap, rects } = result;
  const shortSide = Math.min(innerW, innerH);
  const border = Math.max(0, borderPercent / 100) * shortSide;

  const totalW = innerW + border * 2;
  const totalH = innerH + border * 2;

  const placedRects = rects.map((r) => ({
    ...r,
    x: r.x + border,
    y: r.y + border,
  }));

  placedRects.sort((a, b) => a.index - b.index);

  return {
    tree,
    signature: canonicalSignature(tree),
    innerW,
    innerH,
    border,
    gap,
    totalW,
    totalH,
    aspectRatio: totalW / totalH,
    innerAspectRatio: innerW / innerH,
    rects: placedRects,
  };
}

function makeLeaf(photo, index) {
  const ratio = Math.max(0.12, Math.min(8.5, photo.width / photo.height));
  return {
    type: 'leaf',
    index,
    photoId: photo.id,
    ratio,
  };
}

function partitionContiguousDP(weights, K) {
  const n = weights.length;
  if (K <= 1) return [[0, n]];
  if (K >= n) return weights.map((_, i) => [i, i + 1]);

  const prefix = new Array(n + 1).fill(0);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + weights[i];
  const total = prefix[n];
  const target = total / K;

  const dp = Array.from({ length: K + 1 }, () => new Array(n + 1).fill(Infinity));
  const split = Array.from({ length: K + 1 }, () => new Array(n + 1).fill(0));
  dp[0][0] = 0;

  for (let k = 1; k <= K; k++) {
    for (let i = k; i <= n - (K - k); i++) {
      for (let j = k - 1; j < i; j++) {
        const groupSum = prefix[i] - prefix[j];
        const diff = (groupSum - target) / (target || 1);
        const cost = dp[k - 1][j] + diff * diff;
        if (cost < dp[k][i]) {
          dp[k][i] = cost;
          split[k][i] = j;
        }
      }
    }
  }

  const ranges = [];
  let cur = n;
  for (let k = K; k >= 1; k--) {
    const prev = split[k][cur];
    ranges.push([prev, cur]);
    cur = prev;
  }
  ranges.reverse();
  return ranges;
}

function buildColumnsTree(leaves, numCols) {
  const invRatios = leaves.map((l) => 1 / l.ratio);
  const ranges = partitionContiguousDP(invRatios, numCols);
  const cols = ranges.map(([s, e]) => {
    const slice = leaves.slice(s, e);
    return slice.length === 1 ? slice[0] : { type: 'V', children: slice };
  });
  return normalizeTree({ type: 'H', children: cols });
}

function buildRowsTree(leaves, numRows) {
  const ratios = leaves.map((l) => l.ratio);
  const ranges = partitionContiguousDP(ratios, numRows);
  const rows = ranges.map(([s, e]) => {
    const slice = leaves.slice(s, e);
    return slice.length === 1 ? slice[0] : { type: 'H', children: slice };
  });
  return normalizeTree({ type: 'V', children: rows });
}

/**
 * Check whether a layout has any full-length straight internal guillotine cut.
 */
export function hasFullInternalCut(solved) {
  const { innerW, innerH, border, gap, rects } = solved;
  if (rects.length < 2) return false;
  const eps = Math.max(1.5, gap * 0.25);

  for (const r of rects) {
    const cutX = r.x + r.w + gap / 2;
    if (cutX <= border + eps || cutX >= border + innerW - eps) continue;
    const crossed = rects.some((other) => other.x < cutX - eps && other.x + other.w > cutX + eps);
    if (!crossed) return true;
  }

  for (const r of rects) {
    const cutY = r.y + r.h + gap / 2;
    if (cutY <= border + eps || cutY >= border + innerH - eps) continue;
    const crossed = rects.some((other) => other.y < cutY - eps && other.y + other.h > cutY + eps);
    if (!crossed) return true;
  }

  return false;
}

/**
 * Detect TRUE aligned grid crosshairs ("十字对齐缝"):
 * A true `+` crosshair (or near-crosshair) exists across a vertical divider `vx` ONLY when:
 * - the LEFT side of `vx` has a horizontal seam `ly` (rect above `ly` AND rect below `ly` both touch `vx`)
 * - AND the RIGHT side of `vx` has a horizontal seam `ry` (rect above `ry` AND rect below `ry` both touch `vx`)
 * - AND |ly - ry| < 6.5% of innerH (so left & right horizontal gaps line up instead of staggering!).
 * Symmetrically across horizontal dividers `hy` for aligned vertical seams.
 * T-junctions (where a seam ends cleanly against an uncut photo) produce 0 crosshairs!
 */
export function measureSeamAlignment(solved) {
  const { innerW, innerH, border, gap, rects } = solved;
  if (rects.length < 4) return { alignedCrosshairs: 0, minOffsetRatio: 1 };

  const touchTol = Math.max(3.5, gap * 0.35);
  const alignTolH = Math.max(10, innerH * 0.065);
  const alignTolW = Math.max(10, innerW * 0.065);
  const outerPad = gap + 4;

  const vDividers = [];
  for (const r of rects) {
    const xLine = r.x + r.w + gap / 2;
    if (xLine <= border + outerPad || xLine >= border + innerW - outerPad) continue;
    if (!vDividers.some((vx) => Math.abs(vx - xLine) < touchTol)) {
      vDividers.push(xLine);
    }
  }

  const hDividers = [];
  for (const r of rects) {
    const yLine = r.y + r.h + gap / 2;
    if (yLine <= border + outerPad || yLine >= border + innerH - outerPad) continue;
    if (!hDividers.some((hy) => Math.abs(hy - yLine) < touchTol)) {
      hDividers.push(yLine);
    }
  }

  let crosshairs = 0;
  let minOffsetRatio = 1;

  // Check horizontal seams meeting across each vertical divider vx
  for (const vx of vDividers) {
    const leftTouching = rects.filter((r) => Math.abs(r.x + r.w + gap / 2 - vx) <= touchTol);
    const rightTouching = rects.filter((r) => Math.abs(r.x - gap / 2 - vx) <= touchTol);

    // Internal horizontal seams strictly BETWEEN two rects touching the same side of vx
    const extractInternalYs = (list) => {
      const ys = [];
      for (const top of list) {
        const seamY = top.y + top.h + gap / 2;
        if (seamY >= border + innerH - outerPad) continue;
        const hasBelow = list.some((bot) => Math.abs(bot.y - gap / 2 - seamY) <= touchTol);
        if (hasBelow) ys.push(seamY);
      }
      return ys;
    };

    const leftYs = extractInternalYs(leftTouching);
    const rightYs = extractInternalYs(rightTouching);

    for (const ly of leftYs) {
      for (const ry of rightYs) {
        const diff = Math.abs(ly - ry);
        const rel = diff / innerH;
        if (rel < minOffsetRatio) minOffsetRatio = rel;
        if (diff < alignTolH) crosshairs++;
      }
    }
  }

  // Check vertical seams meeting across each horizontal divider hy
  for (const hy of hDividers) {
    const topTouching = rects.filter((r) => Math.abs(r.y + r.h + gap / 2 - hy) <= touchTol);
    const botTouching = rects.filter((r) => Math.abs(r.y - gap / 2 - hy) <= touchTol);

    const extractInternalXs = (list) => {
      const xs = [];
      for (const left of list) {
        const seamX = left.x + left.w + gap / 2;
        if (seamX >= border + innerW - outerPad) continue;
        const hasRight = list.some((right) => Math.abs(right.x - gap / 2 - seamX) <= touchTol);
        if (hasRight) xs.push(seamX);
      }
      return xs;
    };

    const topXs = extractInternalXs(topTouching);
    const botXs = extractInternalXs(botTouching);

    for (const tx of topXs) {
      for (const bx of botXs) {
        const diff = Math.abs(tx - bx);
        const rel = diff / innerW;
        if (rel < minOffsetRatio) minOffsetRatio = rel;
        if (diff < alignTolW) crosshairs++;
      }
    }
  }

  return { alignedCrosshairs: crosshairs, minOffsetRatio };
}

/**
 * Aesthetic quality score (lower is better), tuned strictly to target aspect direction
 * (landscape / 1:1 / portrait) and staggered seam aesthetics.
 */
function scoreSolvedLayout(
  solved,
  { preferRatio = 1.52, aspectWeight = 9.0, heroAllowed = false, rewardStagger = false } = {}
) {
  const { innerAspectRatio, rects } = solved;

  const arDiff = Math.abs(Math.log(innerAspectRatio / preferRatio));
  let arPenalty = arDiff * arDiff * aspectWeight;

  // Strong directional guardrails so each orientation mode delivers its promise!
  if (preferRatio >= 1.35) {
    // Landscape mode: strongly penalize anything square/vertical (< 1.25) or overly panoramic (> 2.15)
    if (innerAspectRatio < 1.26) {
      arPenalty += Math.pow(1.26 - innerAspectRatio, 1.35) * 18.0;
    } else if (innerAspectRatio > 2.05) {
      arPenalty += (innerAspectRatio - 2.05) * 5.0;
    }
  } else if (preferRatio <= 0.85) {
    // Portrait mode: strongly penalize anything square/wide (> 0.94)
    if (innerAspectRatio > 0.94) {
      arPenalty += Math.pow(innerAspectRatio - 0.94, 1.3) * 16.0;
    } else if (innerAspectRatio < 0.5) {
      arPenalty += (0.5 - innerAspectRatio) * 8.0;
    }
  } else {
    // 1:1 Square mode: strongly keep within ~[0.84, 1.18]
    const distSq = Math.abs(innerAspectRatio - 1.0);
    if (distSq > 0.16) {
      arPenalty += (distSq - 0.16) * 14.0;
    }
  }

  // Area balance across photos
  const areas = rects.map((r) => r.w * r.h);
  const meanArea = areas.reduce((s, a) => s + a, 0) / areas.length;
  const minArea = Math.min(...areas);
  const maxArea = Math.max(...areas);
  const ratioSpread = maxArea / Math.max(minArea, 1);

  let areaPenalty = 0;
  for (const a of areas) {
    const rel = Math.log(a / meanArea);
    areaPenalty += rel * rel;
  }
  areaPenalty = (areaPenalty / areas.length) * (heroAllowed ? 1.1 : 1.9);

  let tinyPenalty = 0;
  const maxSpread = heroAllowed ? 5.5 : 4.2;
  if (ratioSpread > maxSpread) {
    tinyPenalty = (ratioSpread - maxSpread) * 1.25;
  }

  // True grid crosshair penalty for staggered mode
  let staggerPenalty = 0;
  if (rewardStagger && rects.length >= 4) {
    const { alignedCrosshairs, minOffsetRatio } = measureSeamAlignment(solved);
    staggerPenalty += alignedCrosshairs * 3.8;
    if (alignedCrosshairs === 0 && minOffsetRatio >= 0.08) {
      staggerPenalty -= 0.7;
    }
  }

  return arPenalty + areaPenalty + tinyPenalty + staggerPenalty;
}

// ============================================================================
// Staggered Work Mode (错落排版 -> 3 Distinct Staggered Ways)
// ============================================================================

function buildStaggeredColumnVariants(slice) {
  const k = slice.length;
  if (k === 1) return [slice[0]];
  if (k === 2) {
    return [
      { type: 'V', children: slice },
      { type: 'H', children: slice },
    ];
  }
  if (k === 3) {
    const [a, b, c] = slice;
    return [
      { type: 'V', children: [a, b, c] },
      { type: 'V', children: [{ type: 'H', children: [a, b] }, c] },
      { type: 'V', children: [a, { type: 'H', children: [b, c] }] },
    ];
  }
  if (k === 4) {
    const [a, b, c, d] = slice;
    return [
      { type: 'V', children: [{ type: 'H', children: [a, b] }, { type: 'H', children: [c, d] }] },
      { type: 'V', children: [a, { type: 'H', children: [b, c] }, d] },
      { type: 'V', children: [{ type: 'H', children: [a, b, c] }, d] },
      { type: 'V', children: [a, { type: 'H', children: [b, c, d] }] },
      buildRowsTree(slice, 2),
      buildRowsTree(slice, 3),
    ];
  }
  const numRows = Math.max(2, Math.round(Math.sqrt(k)));
  return [
    buildRowsTree(slice, numRows),
    buildRowsTree(slice, Math.max(2, numRows - 1)),
    buildRowsTree(slice, Math.min(k, numRows + 1)),
    { type: 'V', children: [slice[0], buildRowsTree(slice.slice(1), Math.max(1, numRows - 1))] },
    { type: 'V', children: [buildRowsTree(slice.slice(0, -1), Math.max(1, numRows - 1)), slice[k - 1]] },
  ];
}

/**
 * Staggered Sub-Mode 1: 错缝两列 (Staggered 2-Column)
 * Two columns whose middle horizontal seams do NOT align, naturally adapting to
 * landscape (~1.52:1), 1:1 square (~1.00:1), or portrait (~0.72:1).
 */
function generateStaggeredTwoColumnCandidates(leaves, options, preferRatio) {
  const n = leaves.length;
  if (n < 3) return [];
  const candidates = [];
  const seen = new Set();

  for (let split = 1; split <= n - 1; split++) {
    const leftVariants = buildStaggeredColumnVariants(leaves.slice(0, split));
    const rightVariants = buildStaggeredColumnVariants(leaves.slice(split));

    for (const lv of leftVariants) {
      for (const rv of rightVariants) {
        const tree = normalizeTree({ type: 'H', children: [lv, rv] });
        if (tree.type !== 'H' || tree.children.length !== 2) continue;

        const sig = canonicalSignature(tree);
        if (seen.has(sig)) continue;
        seen.add(sig);

        const solved = solveLayoutTree(tree, options);
        if (!solved) continue;

        const score = scoreSolvedLayout(solved, {
          preferRatio,
          aspectWeight: 10.0,
          heroAllowed: true,
          rewardStagger: true,
        });
        candidates.push({
          id: 'staggered-2col',
          label: '错缝两列',
          shortLabel: '两列错缝',
          description: '双列横向内缝错位排布',
          score,
          solved,
        });
      }
    }
  }

  candidates.sort((a, b) => a.score - b.score);
  return candidates;
}

/**
 * Staggered Sub-Mode 2: 错缝多列 / 交错画廊 (Staggered Multi-Column or Nested Staggered)
 * Intentionally avoids plain uniform 2-row shelves ("上下两排") — prefers 3+ staggered columns
 * (like the user's reference photo wall!) and multi-level nested staggered galleries.
 */
function generateStaggeredMultiColumnCandidates(leaves, options, preferRatio) {
  const n = leaves.length;
  if (n < 3) return [];
  const candidates = [];
  const seen = new Set();

  const addTree = (rawTree, label, desc, bonus = 0) => {
    const tree = normalizeTree(rawTree);
    const sig = canonicalSignature(tree);
    if (seen.has(sig)) return;
    seen.add(sig);
    const solved = solveLayoutTree(tree, options);
    if (!solved) return;
    const score =
      scoreSolvedLayout(solved, {
        preferRatio,
        aspectWeight: 10.0,
        heroAllowed: true,
        rewardStagger: true,
      }) + bonus;
    candidates.push({
      id: 'staggered-multi',
      label,
      shortLabel: '错落画廊',
      description: desc,
      score,
      solved,
    });
  };

  // Multi-column staggered partitions (3..maxCols) — iconic gallery wall look!
  const maxCols = Math.min(n, Math.max(3, Math.ceil(Math.sqrt(n)) + 2));
  for (let c = 3; c <= maxCols; c++) {
    addTree(buildColumnsTree(leaves, c), '错缝多列', `${c} 列高低错落画廊`, -0.5);
  }

  // Varied 3-column splits for n in 4..8 (e.g. [2,2,2], [1,2,3], [2,1,3], [3,2,1])
  if (n >= 4 && n <= 8) {
    for (let i = 1; i <= n - 2; i++) {
      for (let j = i + 1; j <= n - 1; j++) {
        const s1 = leaves.slice(0, i);
        const s2 = leaves.slice(i, j);
        const s3 = leaves.slice(j);
        const c1 = s1.length === 1 ? s1[0] : { type: 'V', children: s1 };
        const c2 = s2.length === 1 ? s2[0] : { type: 'V', children: s2 };
        const c3 = s3.length === 1 ? s3[0] : { type: 'V', children: s3 };
        addTree({ type: 'H', children: [c1, c2, c3] }, '错缝三列', '三列高低错落画廊', -0.4);
      }
    }
  }

  // Nested asymmetric staggered blocks (great for 1:1 square & portrait without uniform rows!)
  if (n >= 4 && n <= 9) {
    for (let split = 1; split <= n - 1; split++) {
      const topSlice = leaves.slice(0, split);
      const botSlice = leaves.slice(split);
      if (topSlice.length >= 2 && botSlice.length >= 2) {
        addTree(
          { type: 'V', children: [buildColumnsTree(topSlice, 2), { type: 'H', children: botSlice }] },
          '交错画廊',
          '上下嵌套错缝排布'
        );
        addTree(
          { type: 'V', children: [{ type: 'H', children: topSlice }, buildColumnsTree(botSlice, 2)] },
          '交错画廊',
          '上下嵌套错缝排布'
        );
      }
      // Skip plain flat 2-row V(H, H) — require at least one nested vertical sub-stack!
      const topVars = buildStaggeredColumnVariants(topSlice);
      const botVars = buildStaggeredColumnVariants(botSlice);
      for (const tv of topVars) {
        for (const bv of botVars) {
          const isPlainTwoRows =
            (tv.type === 'H' || tv.type === 'leaf') && (bv.type === 'H' || bv.type === 'leaf');
          if (isPlainTwoRows) continue;
          addTree({ type: 'V', children: [tv, bv] }, '交错画廊', '上下嵌套错缝排布');
        }
      }
    }
  }

  // Multi-row staggered (3+ rows) as fallback for portrait / tall sets
  if (n >= 5) {
    const maxRows = Math.min(n - 1, Math.max(3, Math.ceil(Math.sqrt(n)) + 1));
    for (let r = 3; r <= maxRows; r++) {
      addTree(buildRowsTree(leaves, r), '错缝多行', `${r} 行竖缝错位排布`, 0.4);
    }
  }

  candidates.sort((a, b) => a.score - b.score);
  return candidates;
}

/**
 * Helper: collect valid standalone 5-block Pinwheel ASTs for a slice of >= 5 leaves.
 */
function buildPinwheelNodesForSlice(slice) {
  const m = slice.length;
  if (m < 5) return [];

  const groupPartitionList = [];
  if (m === 5) {
    groupPartitionList.push([
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 5],
    ]);
  } else if (m === 6) {
    for (let d = 0; d < 5; d++) {
      const ranges = [];
      let c = 0;
      for (let s = 0; s < 5; s++) {
        const len = s === d ? 2 : 1;
        ranges.push([c, c + len]);
        c += len;
      }
      groupPartitionList.push(ranges);
    }
  } else {
    const base = Math.floor(m / 5);
    const rem = m % 5;
    for (let shift = 0; shift < 5; shift++) {
      const ranges = [];
      let c = 0;
      for (let s = 0; s < 5; s++) {
        const extra = (s + shift) % 5 < rem ? 1 : 0;
        const len = base + extra;
        ranges.push([c, c + len]);
        c += len;
      }
      groupPartitionList.push(ranges);
    }
  }

  const slotOrders = [
    [0, 1, 4, 3, 2],
    [0, 1, 2, 3, 4],
    [0, 2, 4, 1, 3],
    [1, 0, 3, 4, 2],
  ];

  const nodes = [];
  const seen = new Set();

  for (const ranges of groupPartitionList) {
    const subSlices = ranges.map(([s, e]) => slice.slice(s, e));
    const variantsPerSlice = subSlices.map((sl) => {
      if (sl.length === 1) return [sl[0]];
      if (sl.length === 2) return [{ type: 'H', children: sl }, { type: 'V', children: sl }];
      const k = Math.max(2, Math.round(Math.sqrt(sl.length)));
      return [buildRowsTree(sl, k), buildColumnsTree(sl, k)];
    });

    const combos = [];
    const dfs = (idx, acc) => {
      if (combos.length >= 12) return;
      if (idx === 5) {
        combos.push([...acc]);
        return;
      }
      for (const v of variantsPerSlice[idx]) {
        acc.push(v);
        dfs(idx + 1, acc);
        acc.pop();
      }
    };
    dfs(0, []);

    for (const combo of combos) {
      for (const order of slotOrders) {
        const blocks = [
          combo[order[0]],
          combo[order[1]],
          combo[order[2]],
          combo[order[3]],
          combo[order[4]],
        ];
        for (const mirror of [false, true]) {
          const pinNode = { type: 'pinwheel', mirror, blocks };
          const sig = canonicalSignature(pinNode);
          if (seen.has(sig)) continue;
          seen.add(sig);
          nodes.push(pinNode);
        }
      }
    }
  }

  return nodes;
}

/**
 * Staggered Sub-Mode 3: 自由错落 / 风车交错 (Pinwheel & Multi-Level Staggered Staircase)
 * Evaluates BOTH true Non-Guillotine Pinwheels (preferred whenever balanced and matching the
 * active orientation direction!) AND multi-level asymmetric staggered staircase trees
 * (zero aligned crosshairs, balanced photo areas, strict adherence to landscape / 1:1 / portrait!).
 */
function generatePinwheelCandidates(leaves, options, preferRatio) {
  const n = leaves.length;
  if (n < 3) return [];
  const candidates = [];
  const seen = new Set();

  const tryAddCandidate = (rawTree, label, shortLabel, desc, bonus = 0) => {
    const tree = normalizeTree(rawTree);
    const sig = canonicalSignature(tree);
    if (seen.has(sig)) return;
    seen.add(sig);

    const solved = solveLayoutTree(tree, options);
    if (!solved) return;
    const score =
      scoreSolvedLayout(solved, {
        preferRatio,
        aspectWeight: 11.0,
        heroAllowed: true,
        rewardStagger: true,
      }) + bonus;
    candidates.push({
      id: 'staggered-pinwheel',
      label,
      shortLabel,
      description: desc,
      score,
      solved,
    });
  };

  if (n >= 5) {
    // 1. Standalone full-wall non-guillotine Pinwheel (stars in 1:1 mode or wide photo sets!)
    const fullPins = buildPinwheelNodesForSlice(leaves);
    for (const pin of fullPins) {
      // Strong bonus when pinwheel matches the target aspect ratio (especially 1:1 square!)
      const pinBonus = preferRatio > 0.88 && preferRatio < 1.15 ? -2.4 : -1.0;
      tryAddCandidate(pin, '风车交错', '风车', '无贯通内缝 · 四向环绕错落', pinBonus);
    }

    // 2. Composed Horizontal / Vertical Pinwheel (for N >= 6)
    if (n >= 6) {
      const sideSizes = n === 6 ? [1] : [1, 2, Math.min(3, n - 5)];
      for (const sideCount of sideSizes) {
        if (n - sideCount < 5) continue;

        const leftPins = buildPinwheelNodesForSlice(leaves.slice(0, n - sideCount)).slice(0, 28);
        const rightSlice = leaves.slice(n - sideCount);
        const rightCol = rightSlice.length === 1 ? rightSlice[0] : { type: 'V', children: rightSlice };
        const rightRow = rightSlice.length === 1 ? rightSlice[0] : { type: 'H', children: rightSlice };

        for (const pin of leftPins) {
          tryAddCandidate({ type: 'H', children: [pin, rightCol] }, '风车交错', '风车', '横向风车交错拼版', -0.5);
          tryAddCandidate({ type: 'V', children: [pin, rightRow] }, '风车交错', '风车', '纵向风车交错拼版', -0.5);
        }

        const rightPins = buildPinwheelNodesForSlice(leaves.slice(sideCount)).slice(0, 28);
        const leftSlice = leaves.slice(0, sideCount);
        const leftCol = leftSlice.length === 1 ? leftSlice[0] : { type: 'V', children: leftSlice };
        const leftRow = leftSlice.length === 1 ? leftSlice[0] : { type: 'H', children: leftSlice };

        for (const pin of rightPins) {
          tryAddCandidate({ type: 'H', children: [leftCol, pin] }, '风车交错', '风车', '横向风车交错拼版', -0.5);
          tryAddCandidate({ type: 'V', children: [leftRow, pin] }, '风车交错', '风车', '纵向风车交错拼版', -0.5);
        }
      }
    }
  }

  // 3. Multi-level Asymmetric Staircase & Opposite-Staggered Trees (zero aligned crosshairs!)
  if (n === 3) {
    const [a, b, c] = leaves;
    tryAddCandidate({ type: 'H', children: [a, { type: 'V', children: [b, c] }] }, '阶梯错落', '阶梯', '非对称 L 型错落');
    tryAddCandidate({ type: 'H', children: [{ type: 'V', children: [a, b] }, c] }, '阶梯错落', '阶梯', '非对称 L 型错落');
    tryAddCandidate({ type: 'V', children: [a, { type: 'H', children: [b, c] }] }, '阶梯错落', '阶梯', '上下错缝非对称');
    tryAddCandidate({ type: 'V', children: [{ type: 'H', children: [a, b] }, c] }, '阶梯错落', '阶梯', '上下错缝非对称');
  } else if (n === 4) {
    const [a, b, c, d] = leaves;
    tryAddCandidate({ type: 'H', children: [a, { type: 'V', children: [b, { type: 'H', children: [c, d] }] }] }, '阶梯错落', '阶梯', '嵌套阶梯错落');
    tryAddCandidate({ type: 'H', children: [{ type: 'V', children: [{ type: 'H', children: [a, b] }, c] }, d] }, '阶梯错落', '阶梯', '嵌套阶梯错落');
    tryAddCandidate({ type: 'V', children: [{ type: 'H', children: [a, { type: 'V', children: [b, c] }] }, d] }, '阶梯错落', '阶梯', '阶梯错缝排布');
    tryAddCandidate({ type: 'V', children: [a, { type: 'H', children: [{ type: 'V', children: [b, c] }, d] }] }, '阶梯错落', '阶梯', '阶梯错缝排布');
  } else if (n >= 5) {
    // Rich nested L-wrap, opposite-staggered 2-zone, and 3-zone staircases
    for (let split = 1; split <= n - 1; split++) {
      const a = leaves.slice(0, split);
      const b = leaves.slice(split);

      // Opposite-staggered 2-column nested blocks (hits ~1.48-1.56 landscape cleanly!)
      if (a.length >= 2 && b.length >= 2) {
        const aVars = buildStaggeredColumnVariants(a);
        const bVars = buildStaggeredColumnVariants(b);
        for (const av of aVars) {
          for (const bv of bVars) {
            if (av.type === 'H' || bv.type === 'H') continue;
            tryAddCandidate(
              { type: 'H', children: [av, bv] },
              '阶梯错落',
              '阶梯',
              '多级嵌套错缝画册'
            );
          }
        }
      }

      // Horizontal staircase: Left hero/column + Right nested staggered block
      if (a.length <= 2 && b.length >= 3) {
        const leftBlock = a.length === 1 ? a[0] : { type: 'V', children: a };
        for (let k = 1; k <= b.length - 1; k++) {
          const bt = b.slice(0, k);
          const bb = b.slice(k);
          const btNode = bt.length === 1 ? bt[0] : { type: 'H', children: bt };
          const bbNode = bb.length === 1 ? bb[0] : { type: 'H', children: bb };
          tryAddCandidate(
            { type: 'H', children: [leftBlock, { type: 'V', children: [btNode, bbNode] }] },
            '阶梯错落',
            '阶梯',
            '多级嵌套错缝画册'
          );
        }
      }

      // Mirror staircase: Left nested staggered block + Right hero/column
      if (b.length <= 2 && a.length >= 3) {
        const rightBlock = b.length === 1 ? b[0] : { type: 'V', children: b };
        for (let k = 1; k <= a.length - 1; k++) {
          const at = a.slice(0, k);
          const ab = a.slice(k);
          const atNode = at.length === 1 ? at[0] : { type: 'H', children: at };
          const abNode = ab.length === 1 ? ab[0] : { type: 'H', children: ab };
          tryAddCandidate(
            { type: 'H', children: [{ type: 'V', children: [atNode, abNode] }, rightBlock] },
            '阶梯错落',
            '阶梯',
            '多级嵌套错缝画册'
          );
        }
      }

      // Vertical staircase: Top nested block + Bottom row (great for 1:1 & portrait!)
      if (a.length >= 2 && b.length >= 2) {
        const aCols = buildColumnsTree(a, Math.min(a.length, 2));
        const bRow = b.length === 1 ? b[0] : { type: 'H', children: b };
        tryAddCandidate(
          { type: 'V', children: [aCols, bRow] },
          '阶梯错落',
          '阶梯',
          '上下交错阶梯拼版'
        );
        const aRow = a.length === 1 ? a[0] : { type: 'H', children: a };
        const bCols = buildColumnsTree(b, Math.min(b.length, 2));
        tryAddCandidate(
          { type: 'V', children: [aRow, bCols] },
          '阶梯错落',
          '阶梯',
          '上下交错阶梯拼版'
        );
      }
    }
  }

  candidates.sort((a, b) => a.score - b.score);
  return candidates;
}

// ============================================================================
// Classic Work Mode Candidate Generators
// ============================================================================

function generateColumnCandidates(leaves, options, preferRatio) {
  const n = leaves.length;
  if (n < 2) return [];
  const candidates = [];
  const maxCols = Math.min(n, Math.max(3, Math.ceil(Math.sqrt(n)) + 2));

  for (let c = 2; c <= maxCols; c++) {
    const tree = buildColumnsTree(leaves, c);
    const solved = solveLayoutTree(tree, options);
    if (!solved) continue;
    const score = scoreSolvedLayout(solved, {
      preferRatio,
      aspectWeight: 8.5,
      heroAllowed: false,
    });
    candidates.push({
      id: 'columns',
      label: '等高分列',
      shortLabel: '分列',
      description: `${c} 列等高无缝拼接`,
      score,
      solved,
    });
  }

  candidates.sort((a, b) => a.score - b.score);
  return candidates;
}

function generateRowCandidates(leaves, options, preferRatio) {
  const n = leaves.length;
  if (n < 2) return [];
  const candidates = [];
  const maxRows = Math.min(n, Math.max(3, Math.ceil(Math.sqrt(n)) + 2));

  for (let r = 2; r <= maxRows; r++) {
    const tree = buildRowsTree(leaves, r);
    const solved = solveLayoutTree(tree, options);
    if (!solved) continue;
    const score = scoreSolvedLayout(solved, {
      preferRatio,
      aspectWeight: 8.5,
      heroAllowed: false,
    });
    candidates.push({
      id: 'rows',
      label: '等宽分行',
      shortLabel: '分行',
      description: `${r} 行等宽精准对齐`,
      score,
      solved,
    });
  }

  candidates.sort((a, b) => a.score - b.score);
  return candidates;
}

function generateEditorialCandidates(leaves, options, preferRatio) {
  const n = leaves.length;
  if (n < 3) return [];
  const trees = [];

  if (n === 3) {
    const [a, b, c] = leaves;
    trees.push(
      { tree: { type: 'H', children: [a, { type: 'V', children: [b, c] }] }, desc: '左主图 + 右双图堆叠' },
      { tree: { type: 'H', children: [{ type: 'V', children: [a, b] }, c] }, desc: '左双图堆叠 + 右主图' },
      { tree: { type: 'V', children: [a, { type: 'H', children: [b, c] }] }, desc: '上主图 + 下双图并排' },
      { tree: { type: 'V', children: [{ type: 'H', children: [a, b] }, c] }, desc: '上双图并排 + 下主图' },
      { tree: { type: 'H', children: [a, b, c] }, desc: '三联横幅画廊' },
      { tree: { type: 'V', children: [a, b, c] }, desc: '三联竖幅画廊' }
    );
  } else {
    const restRight = leaves.slice(1);
    const subRowsR = Math.max(1, Math.min(restRight.length, Math.round(Math.sqrt(restRight.length))));
    const subColsR = Math.max(1, Math.min(restRight.length, Math.round(Math.sqrt(restRight.length))));
    trees.push({
      tree: { type: 'H', children: [leaves[0], buildRowsTree(restRight, subRowsR)] },
      desc: '左主图焦点 + 右侧网格',
    });
    if (restRight.length >= 2) {
      trees.push({
        tree: { type: 'H', children: [leaves[0], buildColumnsTree(restRight, subColsR)] },
        desc: '左主图焦点 + 右侧分列',
      });
    }

    const restLeft = leaves.slice(0, n - 1);
    const subRowsL = Math.max(1, Math.min(restLeft.length, Math.round(Math.sqrt(restLeft.length))));
    trees.push({
      tree: { type: 'H', children: [buildRowsTree(restLeft, subRowsL), leaves[n - 1]] },
      desc: '左侧网格 + 右主图焦点',
    });

    trees.push({
      tree: {
        type: 'V',
        children: [
          leaves[0],
          buildColumnsTree(restRight, Math.min(restRight.length, Math.max(2, Math.ceil(restRight.length / 2)))),
        ],
      },
      desc: '顶部主视觉 + 底部展墙',
    });

    for (let split = 1; split <= n - 2; split++) {
      if (split > 4 && n - split > 4 && Math.abs(split - n / 2) > 2) continue;
      const left = leaves.slice(0, split);
      const right = leaves.slice(split);

      const leftRows = Math.max(1, Math.min(left.length, Math.round(Math.sqrt(left.length))));
      const rightCols = Math.max(1, Math.min(right.length, Math.round(Math.sqrt(right.length))));
      const leftCols = Math.max(1, Math.min(left.length, Math.round(Math.sqrt(left.length))));
      const rightRows = Math.max(1, Math.min(right.length, Math.round(Math.sqrt(right.length))));

      if (left.length >= 2 && right.length >= 2) {
        trees.push({
          tree: { type: 'H', children: [buildRowsTree(left, leftRows), buildColumnsTree(right, rightCols)] },
          desc: '非对称双区画册拼版',
        });
        trees.push({
          tree: { type: 'V', children: [buildColumnsTree(left, leftCols), buildRowsTree(right, rightRows)] },
          desc: '上下交错画册拼版',
        });
      }
    }
  }

  const seen = new Set();
  const candidates = [];
  for (const item of trees) {
    const norm = normalizeTree(item.tree);
    const sig = canonicalSignature(norm);
    if (seen.has(sig)) continue;
    seen.add(sig);

    const solved = solveLayoutTree(norm, options);
    if (!solved) continue;
    const score = scoreSolvedLayout(solved, {
      preferRatio,
      aspectWeight: 8.5,
      heroAllowed: true,
    });
    candidates.push({
      id: 'editorial',
      label: '主次画册',
      shortLabel: '画册',
      description: item.desc,
      score,
      solved,
    });
  }

  candidates.sort((a, b) => a.score - b.score);
  return candidates;
}

// ============================================================================
// Main Layout Generator
// ============================================================================

export function generateLayouts(photos, options = {}) {
  const {
    gapPercent = 1.8,
    borderPercent = 12,
    workMode = 'staggered',
    aspectMode = 'landscape',
  } = options;

  const solveOpts = { gapPercent, borderPercent };
  const preferRatio = ASPECT_TARGETS[aspectMode] ?? ASPECT_TARGETS.landscape;
  const count = photos.length;

  if (count === 0) {
    return {
      workMode,
      aspectMode,
      layouts: [],
      hasError: true,
      errorCode: 'NO_PHOTOS',
      errorMessage: '尚未导入照片，请至少导入 3 张照片以生成 3 种不同的排列方式。',
    };
  }

  const leaves = photos.map((p, i) => makeLeaf(p, i));

  if (count === 1) {
    const solved = solveLayoutTree(leaves[0], solveOpts);
    return {
      workMode,
      aspectMode,
      layouts: solved
        ? [
            {
              slot: 0,
              id: 'single',
              label: '单图展示',
              shortLabel: '单图',
              description: '仅 1 张照片',
              solved,
            },
          ]
        : [],
      hasError: true,
      errorCode: 'INSUFFICIENT_LAYOUTS',
      errorMessage:
        '当前仅有 1 张照片，只能生成 1 种排列方式，无法凑齐 3 种不同排列。请至少导入 3 张照片。',
    };
  }

  if (count === 2) {
    const horiz = solveLayoutTree({ type: 'H', children: leaves }, solveOpts);
    const vert = solveLayoutTree({ type: 'V', children: leaves }, solveOpts);
    const layouts = [];
    if (horiz) {
      layouts.push({
        slot: 0,
        id: 'columns',
        label: '左右并排',
        shortLabel: '并排',
        description: '2 张照片水平等高排列',
        solved: horiz,
      });
    }
    if (vert) {
      layouts.push({
        slot: 1,
        id: 'rows',
        label: '上下堆叠',
        shortLabel: '堆叠',
        description: '2 张照片垂直等宽排列',
        solved: vert,
      });
    }
    return {
      workMode,
      aspectMode,
      layouts,
      hasError: true,
      errorCode: 'INSUFFICIENT_LAYOUTS',
      errorMessage:
        '当前仅有 2 张照片，在保持原图比例不裁切的前提下最多只能生成 2 种不同排列方式（左右并排、上下堆叠），无法凑齐 3 种排列方案。请再添加至少 1 张照片。',
    };
  }

  const chosen = [];
  const usedSignatures = new Set();

  const pickBestUnused = (list, slotIndex, overrideLabel = null) => {
    for (const c of list) {
      if (!usedSignatures.has(c.solved.signature)) {
        usedSignatures.add(c.solved.signature);
        chosen.push({
          slot: slotIndex,
          id: c.id,
          label: overrideLabel || c.label,
          shortLabel: c.shortLabel,
          description: c.description,
          solved: c.solved,
        });
        return true;
      }
    }
    return false;
  };

  if (workMode === 'staggered') {
    const twoColCands = generateStaggeredTwoColumnCandidates(leaves, solveOpts, preferRatio);
    const multiColCands = generateStaggeredMultiColumnCandidates(leaves, solveOpts, preferRatio);
    const pinwheelCands = generatePinwheelCandidates(leaves, solveOpts, preferRatio);

    const got0 = pickBestUnused(twoColCands, 0, '错缝两列');
    const got1 = pickBestUnused(multiColCands, 1);
    const got2 = pickBestUnused(pinwheelCands, 2);

    const pool = [...twoColCands, ...multiColCands, ...pinwheelCands].sort(
      (a, b) => a.score - b.score
    );
    if (!got0) pickBestUnused(pool, 0, '错落方案 1');
    if (!got1) pickBestUnused(pool, 1, '错落方案 2');
    if (!got2) pickBestUnused(pool, 2, '错落方案 3');
  } else {
    const colCands = generateColumnCandidates(leaves, solveOpts, preferRatio);
    const rowCands = generateRowCandidates(leaves, solveOpts, preferRatio);
    const edCands = generateEditorialCandidates(leaves, solveOpts, preferRatio);

    const got0 = pickBestUnused(colCands, 0, '等高分列');
    const got1 = pickBestUnused(rowCands, 1, '等宽分行');
    const got2 = pickBestUnused(edCands, 2, '主次画册');

    const pool = [...colCands, ...rowCands, ...edCands].sort((a, b) => a.score - b.score);
    if (!got0) pickBestUnused(pool, 0, '分列方案');
    if (!got1) pickBestUnused(pool, 1, '分行方案');
    if (!got2) pickBestUnused(pool, 2, '画册方案');
  }

  chosen.sort((a, b) => a.slot - b.slot);

  if (chosen.length < 3) {
    return {
      workMode,
      aspectMode,
      layouts: chosen,
      hasError: true,
      errorCode: 'INSUFFICIENT_LAYOUTS',
      errorMessage: `当前照片组合在「${
        workMode === 'staggered' ? '错落排版' : '规整排版'
      }」模式下仅能生成 ${chosen.length} 种不重复的有效排列方式，无法凑齐 3 种不同排列方案。请尝试增减照片或切换模式。`,
    };
  }

  return {
    workMode,
    aspectMode,
    layouts: chosen,
    hasError: false,
    errorCode: null,
    errorMessage: null,
  };
}

export const generateThreeLayouts = generateLayouts;

/**
 * Compute exact output pixel dimensions for a target megapixel budget,
 * strictly enforcing <= 100,000,000 pixels (1亿像素).
 */
export function computeExportDimensions(solved, targetMP) {
  if (!solved) {
    return { width: 0, height: 0, totalPixels: 0, megapixels: 0 };
  }
  const clampedMP = Math.max(MIN_MEGAPIXELS, Math.min(MAX_MEGAPIXELS, targetMP));
  const targetPixels = Math.min(MAX_TOTAL_PIXELS, Math.round(clampedMP * 1_000_000));
  const ratio = solved.totalW / solved.totalH;

  let width = Math.max(1, Math.round(Math.sqrt(targetPixels * ratio)));
  let height = Math.max(1, Math.round(width / ratio));

  while (width * height > MAX_TOTAL_PIXELS) {
    if (width >= height) {
      width -= 1;
    } else {
      height -= 1;
    }
  }

  const totalPixels = width * height;
  return {
    width,
    height,
    totalPixels,
    megapixels: totalPixels / 1_000_000,
  };
}

/**
 * Estimate native (1:1 unscaled) composite megapixels based on original photo pixel sizes.
 */
export function estimateNativeMegapixels(solved, photos) {
  if (!solved || !photos.length) return 0;
  const scales = solved.rects
    .map((r) => {
      const p = photos[r.index];
      if (!p || !r.w) return 0;
      return p.width / r.w;
    })
    .filter((s) => s > 0)
    .sort((a, b) => a - b);

  if (!scales.length) return 0;
  const idx = Math.min(scales.length - 1, Math.floor(scales.length * 0.75));
  const scale = scales[idx];
  const natW = solved.totalW * scale;
  const natH = solved.totalH * scale;
  return (natW * natH) / 1_000_000;
}

/**
 * Parse manual resolution text input like "45mp", "24MP", "100", "1亿", "8000x5333".
 */
export function parseResolutionInput(rawText) {
  const text = String(rawText || '').trim();
  if (!text) {
    return { valid: false, error: '请输入目标分辨率，例如 45mp、24mp 或 100mp' };
  }

  const yiMatch = text.match(/^(\d+(?:\.\d+)?)\s*亿(?:像素)?$/i);
  if (yiMatch) {
    const val = parseFloat(yiMatch[1]) * 100;
    return finalizeParsedMP(val);
  }

  const wanMatch = text.match(/^(\d+(?:\.\d+)?)\s*万(?:像素)?$/i);
  if (wanMatch) {
    const val = parseFloat(wanMatch[1]) / 100;
    return finalizeParsedMP(val);
  }

  const dimMatch = text.match(/^(\d+)\s*[xX×*]\s*(\d+)(?:\s*px)?$/);
  if (dimMatch) {
    const w = parseInt(dimMatch[1], 10);
    const h = parseInt(dimMatch[2], 10);
    if (w < 100 || h < 100) {
      return { valid: false, error: '分辨率过小，请输入不低于 0.5 MP 的值' };
    }
    return finalizeParsedMP((w * h) / 1_000_000);
  }

  const mpMatch = text.match(/^(\d+(?:\.\d+)?)\s*(?:mp|m|兆像素)?$/i);
  if (mpMatch) {
    const val = parseFloat(mpMatch[1]);
    return finalizeParsedMP(val);
  }

  return {
    valid: false,
    error: '格式无法识别，请输入如 45mp、24mp、100mp 或 6000x4000',
  };
}

function finalizeParsedMP(val) {
  if (!Number.isFinite(val) || val <= 0) {
    return { valid: false, error: '请输入大于 0 的有效分辨率数值' };
  }
  if (val > MAX_MEGAPIXELS) {
    return {
      valid: true,
      mp: MAX_MEGAPIXELS,
      clamped: 'max',
      notice: `最大支持 1 亿像素 (${MAX_MEGAPIXELS} MP)，已自动缩限至 ${MAX_MEGAPIXELS} MP`,
    };
  }
  if (val < MIN_MEGAPIXELS) {
    return {
      valid: true,
      mp: MIN_MEGAPIXELS,
      clamped: 'min',
      notice: `最小支持 ${MIN_MEGAPIXELS} MP，已自动调整至 ${MIN_MEGAPIXELS} MP`,
    };
  }
  return {
    valid: true,
    mp: Math.round(val * 100) / 100,
    clamped: null,
    notice: null,
  };
}
