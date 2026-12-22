"use strict";

/*
 * Turns a picture into shapes, without any library:
 * colours are smoothed and grouped, connected areas are found, merged and
 * cleaned, then the border of each area becomes a polygon.
 */

const WORK_SIZE = 1000;   // longest side of the picture used for the analysis
const MAX_SHAPES = 400;

const SRGB_TO_LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

/* RGBA bytes to CIE Lab, where distances match what the eye sees. */
function toLab(data) {
  const count = data.length / 4, out = new Float32Array(count * 3);
  const f = (v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  for (let i = 0; i < count; i++) {
    const r = SRGB_TO_LINEAR[data[i * 4]], g = SRGB_TO_LINEAR[data[i * 4 + 1]], b = SRGB_TO_LINEAR[data[i * 4 + 2]];
    const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
    const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
    out[i * 3] = 116 * y - 16;
    out[i * 3 + 1] = 500 * (x - y);
    out[i * 3 + 2] = 200 * (y - z);
  }
  return out;
}

/* Smoothing that keeps the edges sharp. */
function bilateralFilter(src, w, h) {
  const out = new Float32Array(src.length);
  const kernel = [[0, -2], [-1, -1], [0, -1], [1, -1], [-2, 0], [-1, 0], [1, 0], [2, 0], [-1, 1], [0, 1], [1, 1], [0, 2]];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3, L = src[i], A = src[i + 1], B = src[i + 2];
      let total = 1, l = L, a = A, b = B;
      for (const [dx, dy] of kernel) {
        const X = x + dx, Y = y + dy;
        if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
        const j = (Y * w + X) * 3, dl = src[j] - L, da = src[j + 1] - A, db = src[j + 2] - B;
        const d = (dl * dl + da * da + db * db) / 50, weight = 1 / (1 + d * d);
        total += weight;
        l += src[j] * weight;
        a += src[j + 1] * weight;
        b += src[j + 2] * weight;
      }
      out[i] = l / total;
      out[i + 1] = a / total;
      out[i + 2] = b / total;
    }
  }
  return out;
}

/* Reduced and smoothed copy of the picture, reused by every conversion. */
function prepareImage(canvas) {
  const k = Math.min(1, WORK_SIZE / Math.max(canvas.width, canvas.height));
  const width = Math.round(canvas.width * k), height = Math.round(canvas.height * k);
  const ctx = createCanvas(width, height).getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(canvas, 0, 0, width, height);
  const rgb = ctx.getImageData(0, 0, width, height).data;
  const lab = bilateralFilter(bilateralFilter(toLab(rgb), width, height), width, height);
  return { width, height, lab, rgb };
}

/* Connected areas (4 neighbours) that share a label. */
function findComponents(labels, keep, w, h) {
  const n = w * h, ids = new Int32Array(n), stack = new Int32Array(n), area = [0];
  let count = 0;
  for (let start = 0; start < n; start++) {
    if (!keep[start] || ids[start]) continue;
    const label = labels[start];
    let top = 0, size = 0;
    count++;
    stack[top++] = start;
    ids[start] = count;
    const visit = (j) => {
      if (!ids[j] && keep[j] && labels[j] === label) { ids[j] = count; stack[top++] = j; }
    };
    while (top) {
      const i = stack[--top], x = i % w;
      size++;
      if (x > 0) visit(i - 1);
      if (x < w - 1) visit(i + 1);
      if (i >= w) visit(i - w);
      if (i < n - w) visit(i + w);
    }
    area.push(size);
  }
  return { ids, count, area };
}

/* Gives each pixel the number of its colour group (k-means on a histogram). */
function groupColors(image, groups, shadows) {
  const { width: w, height: h, lab } = image, n = w * h;
  const lightWeight = Math.sqrt(1 - 0.88 * shadows), step = 3, range = 90;
  const keys = new Int32Array(n), bins = new Map();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x, l = lab[i * 3] * lightWeight, a = lab[i * 3 + 1], b = lab[i * 3 + 2];
      const key = (Math.round(l / step) * range + Math.round(a / step) + 45) * range + Math.round(b / step) + 45;
      keys[i] = key;
      let flat = 0;
      if (x > 1 && y > 1 && x < w - 2 && y < h - 2) {
        let gradient = 0;
        for (let c = 0; c < 3; c++) {
          gradient += Math.abs(lab[(i + 2) * 3 + c] - lab[(i - 2) * 3 + c])
            + Math.abs(lab[(i + 2 * w) * 3 + c] - lab[(i - 2 * w) * 3 + c]);
        }
        if (gradient < 12) flat = 1;
      }
      let bin = bins.get(key);
      if (!bin) bins.set(key, bin = { color: [0, 0, 0], count: 0, flat: 0, group: 0 });
      bin.color[0] += l;
      bin.color[1] += a;
      bin.color[2] += b;
      bin.count++;
      bin.flat += flat;
    }
  }

  const list = [...bins.values()];
  let flatTotal = 0;
  list.forEach((bin) => { bin.color = bin.color.map((v) => v / bin.count); flatTotal += bin.flat; });
  const useFlat = flatTotal > n * 0.15;
  list.forEach((bin) => { bin.weight = Math.pow(useFlat ? bin.flat : bin.count, 0.75); });

  const distance = (p, q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
  let centers = [list.reduce((best, bin) => (bin.weight > best.weight ? bin : best), list[0]).color.slice()];
  list.forEach((bin) => { bin.distance = distance(bin.color, centers[0]); });
  while (centers.length < groups) {
    let best = 0, next = null;
    for (const bin of list) {
      const score = bin.distance * Math.sqrt(bin.weight);
      if (score > best) { best = score; next = bin; }
    }
    if (!next || next.distance < 16) break;
    const center = next.color.slice();
    centers.push(center);
    list.forEach((bin) => { bin.distance = Math.min(bin.distance, distance(bin.color, center)); });
  }
  for (let round = 0; round < 25; round++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (const bin of list) {
      let best = Infinity;
      centers.forEach((center, g) => {
        const d = distance(bin.color, center);
        if (d < best) { best = d; bin.group = g; }
      });
      const sum = sums[bin.group];
      for (let c = 0; c < 3; c++) sum[c] += bin.color[c] * bin.weight;
      sum[3] += bin.weight;
    }
    centers = centers.map((center, g) => (sums[g][3] ? sums[g].slice(0, 3).map((v) => v / sums[g][3]) : center));
  }

  const labels = new Uint8Array(n);
  for (let i = 0; i < n; i++) labels[i] = bins.get(keys[i]).group;
  return labels;
}

/* Keeps only plain 3x3 blocks: the blurry fringe along the edges disappears. */
function findSolidPixels(labels, w, h) {
  const keep = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, label = labels[i];
      let solid = true;
      for (let dy = -w; solid && dy <= w; dy += w) {
        for (let dx = -1; dx <= 1; dx++) if (labels[i + dy + dx] !== label) { solid = false; break; }
      }
      if (!solid) continue;
      for (let dy = -w; dy <= w; dy += w) for (let dx = -1; dx <= 1; dx++) keep[i + dy + dx] = 1;
    }
  }
  return keep;
}

/* Separates areas joined by a passage narrower than `reach` pixels. */
function splitNarrowPassages(regions, reach, minArea, w, h) {
  const { ids } = regions, n = w * h, depth = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    if (!ids[i]) continue;
    let m = i % w > 0 ? (ids[i - 1] === ids[i] ? depth[i - 1] : 0) : 9999;
    if (i >= w) m = Math.min(m, ids[i - w] === ids[i] ? depth[i - w] : 0);
    depth[i] = Math.min(m + 1, 9999);
  }
  for (let i = n - 1; i >= 0; i--) {
    if (!ids[i]) continue;
    let m = i % w < w - 1 ? (ids[i + 1] === ids[i] ? depth[i + 1] : 0) : 9999;
    if (i < n - w) m = Math.min(m, ids[i + w] === ids[i] ? depth[i + w] : 0);
    depth[i] = Math.min(depth[i], m + 1);
  }

  const core = new Uint8Array(n);
  for (let i = 0; i < n; i++) core[i] = depth[i] > reach ? 1 : 0;
  const cores = findComponents(ids, core, w, h);
  const parent = new Int32Array(cores.count + 1), parts = new Map();
  for (let i = 0; i < n; i++) if (cores.ids[i]) parent[cores.ids[i]] = ids[i];
  const isLarge = (c) => cores.area[c] > minArea * 0.5;
  for (let c = 1; c <= cores.count; c++) if (isLarge(c)) parts.set(parent[c], (parts.get(parent[c]) || 0) + 1);

  const renamed = new Int32Array(cores.count + 1);
  let count = regions.count;
  for (let c = 1; c <= cores.count; c++) if (parts.get(parent[c]) > 1 && isLarge(c)) renamed[c] = ++count;
  const nextIds = new Int32Array(n), area = new Array(count + 1).fill(0);
  for (let i = 0; i < n; i++) {
    if (!ids[i]) continue;
    nextIds[i] = parts.get(ids[i]) > 1 ? renamed[cores.ids[i]] : ids[i];
    if (nextIds[i]) area[nextIds[i]]++;
  }
  return { ids: nextIds, count, area };
}

/* Remaining pixels join the neighbouring area with the closest colour. */
function growRegions(regions, lab, w, h) {
  const { ids, area, count } = regions, n = w * h, means = new Float64Array((count + 1) * 3);
  for (let i = 0; i < n; i++) if (ids[i]) for (let c = 0; c < 3; c++) means[ids[i] * 3 + c] += lab[i * 3 + c];
  for (let g = 1; g <= count; g++) if (area[g]) for (let c = 0; c < 3; c++) means[g * 3 + c] /= area[g];

  const neighbours = (i) => {
    const x = i % w, list = [];
    if (x > 0) list.push(i - 1);
    if (x < w - 1) list.push(i + 1);
    if (i >= w) list.push(i - w);
    if (i < n - w) list.push(i + w);
    return list;
  };
  const queued = new Uint8Array(n);
  let front = [];
  for (let i = 0; i < n; i++) if (!ids[i] && neighbours(i).some((j) => ids[j])) { front.push(i); queued[i] = 1; }
  while (front.length) {
    const chosen = new Int32Array(front.length);
    front.forEach((i, k) => {
      let best = Infinity;
      for (const j of neighbours(i)) {
        const g = ids[j];
        if (!g) continue;
        const d = (lab[i * 3] - means[g * 3]) ** 2 + (lab[i * 3 + 1] - means[g * 3 + 1]) ** 2 + (lab[i * 3 + 2] - means[g * 3 + 2]) ** 2;
        if (d < best) { best = d; chosen[k] = g; }
      }
    });
    front.forEach((i, k) => { ids[i] = chosen[k]; area[chosen[k]]++; });
    const next = [];
    for (const i of front) for (const j of neighbours(i)) if (!ids[j] && !queued[j]) { queued[j] = 1; next.push(j); }
    front = next;
  }
  return means;
}

/* Joins areas without a real edge between them (gradients), then crumbs and slivers. */
function mergeRegions(regions, means, image, minArea, shadows) {
  const { ids, area, count } = regions, { width: w, height: h, lab } = image, n = w * h;
  const lightWeight = Math.sqrt(1 - 0.88 * shadows);
  const root = Int32Array.from({ length: count + 1 }, (_, i) => i);
  const find = (a) => { while (root[a] !== a) { root[a] = root[root[a]]; a = root[a]; } return a; };
  const borders = Array.from({ length: count + 1 }, () => new Map()), edges = new Map();

  const link = (i, j, step, measurable) => {
    const a = ids[i], b = ids[j];
    if (a === b || !a || !b) return;
    borders[a].set(b, (borders[a].get(b) || 0) + 1);
    borders[b].set(a, (borders[b].get(a) || 0) + 1);
    if (!measurable) return;
    const origin = (i - 3 * step) * 3;
    let contrast = 0;
    for (let q = -2; q <= 4; q++) {
      const k = (i + q * step) * 3;
      contrast = Math.max(contrast, Math.hypot((lab[k] - lab[origin]) * lightWeight, lab[k + 1] - lab[origin + 1], lab[k + 2] - lab[origin + 2]));
    }
    const key = Math.min(a, b) * (count + 1) + Math.max(a, b);
    let edge = edges.get(key);
    if (!edge) edges.set(key, edge = { a, b, sum: 0, length: 0 });
    edge.sum += contrast;
    edge.length++;
  };
  for (let i = 0; i < n; i++) {
    const x = i % w, y = (i - x) / w;
    if (x < w - 1) link(i, i + 1, 1, x > 2 && x < w - 4);
    if (y < h - 1) link(i, i + w, w, y > 2 && y < h - 4);
  }

  const join = (from, to) => {
    const total = area[from] + area[to];
    for (let c = 0; c < 3; c++) means[to * 3 + c] = (means[to * 3 + c] * area[to] + means[from * 3 + c] * area[from]) / total;
    area[to] = total;
    root[from] = to;
    for (const [b, length] of borders[from]) borders[to].set(b, (borders[to].get(b) || 0) + length);
  };
  [...edges.values()]
    .map((edge) => ({ ...edge, contrast: edge.sum / edge.length }))
    .filter((edge) => edge.contrast < 8)
    .sort((p, q) => p.contrast - q.contrast)
    .forEach((edge) => {
      const a = find(edge.a), b = find(edge.b);
      if (a !== b) area[a] < area[b] ? join(a, b) : join(b, a);
    });

  const order = [];
  for (let g = 1; g <= count; g++) if (area[g] && find(g) === g) order.push(g);
  order.sort((a, b) => area[a] - area[b]);
  for (const start of order) {
    let g = find(start);
    for (let guard = 0; guard < 50; guard++) {
      const around = new Map();
      let perimeter = 0;
      for (const [b, length] of borders[g]) {
        const r = find(b);
        if (r !== g) { perimeter += length; around.set(r, (around.get(r) || 0) + length); }
      }
      const isSliver = (2 * area[g]) / (perimeter || 1) < 6;
      if (area[g] >= (isSliver ? minArea * 14 : minArea)) break;
      let best = 0, bestScore = -1;
      for (const [r, length] of around) {
        const d = Math.hypot(means[g * 3] - means[r * 3], means[g * 3 + 1] - means[r * 3 + 1], means[g * 3 + 2] - means[r * 3 + 2]);
        const score = length / (1 + d / 12);
        if (score > bestScore) { bestScore = score; best = r; }
      }
      if (!best) break;
      join(g, best);
      g = best;
    }
  }
  for (let i = 0; i < n; i++) ids[i] = find(ids[i]);
}

/* Leaves room for the shapes the user kept, and skips the ones they removed. */
function reserveUserShapes(regions, keepMask, removedMask, minArea) {
  const { ids, count } = regions;
  const total = new Uint32Array(count + 1), kept = new Uint32Array(count + 1), removed = new Uint32Array(count + 1);
  for (let i = 0; i < ids.length; i++) {
    total[ids[i]]++;
    if (keepMask[i]) kept[ids[i]]++;
    if (removedMask[i]) removed[ids[i]]++;
  }
  for (let i = 0; i < ids.length; i++) {
    const g = ids[i];
    if (g && (keepMask[i] || kept[g] > total[g] * 0.6 || removed[g] > total[g] * 0.6 || total[g] - kept[g] < minArea)) ids[i] = 0;
  }
}

/*
 * options: { colors, minShare, shadows, split, keepMask?, removedMask? }
 * surface: { width, height } of the coordinates used by the shapes
 */
function segmentImage(image, options, surface) {
  const { width: w, height: h, lab, rgb } = image;
  const labels = groupColors(image, options.colors, options.shadows);
  const minArea = Math.max(12, w * h * options.minShare);
  let regions = findComponents(labels, findSolidPixels(labels, w, h), w, h);
  if (options.split > 0) regions = splitNarrowPassages(regions, options.split, minArea, w, h);
  const means = growRegions(regions, lab, w, h);
  mergeRegions(regions, means, image, minArea, options.shadows);
  if (options.keepMask) reserveUserShapes(regions, options.keepMask, options.removedMask, minArea);
  return regionsToShapes(regions.ids, w, h, surface, { rgb, minRing: minArea * 0.3, smoothing: 3, tolerance: 0.9 });
}

/* Follows the border of each area: one ring outside, one per hole. */
function traceRings(ids, w, h) {
  const edges = new Map(), V = w + 1;
  const add = (g, vertex, direction) => {
    let map = edges.get(g);
    if (!map) edges.set(g, map = new Map());
    map.set(vertex, (map.get(vertex) || 0) | (1 << direction));
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x, g = ids[i];
      if (!g) continue;
      if (y === 0 || ids[i - w] !== g) add(g, y * V + x, 0);
      if (x === w - 1 || ids[i + 1] !== g) add(g, y * V + x + 1, 1);
      if (y === h - 1 || ids[i + w] !== g) add(g, (y + 1) * V + x + 1, 2);
      if (x === 0 || ids[i - 1] !== g) add(g, (y + 1) * V + x, 3);
    }
  }
  const step = [1, V, -1, -V], result = new Map();
  for (const [g, map] of edges) {
    const rings = [];
    for (const start of map.keys()) {
      while (map.get(start)) {
        const ring = [];
        let v = start, d = [0, 1, 2, 3].find((q) => (map.get(start) >> q) & 1);
        for (;;) {
          ring.push([v % V, Math.floor(v / V)]);
          map.set(v, map.get(v) & ~(1 << d));
          v += step[d];
          if (v === start) break;
          const open = map.get(v) || 0;
          const turn = [(d + 1) % 4, d, (d + 3) % 4].find((q) => (open >> q) & 1);
          if (turn === undefined) break;
          d = turn;
        }
        rings.push(ring);
      }
    }
    result.set(g, rings);
  }
  return result;
}

/* Rolling average, then Douglas-Peucker. */
function simplifyRing(ring, smoothing, tolerance) {
  const n = ring.length;
  let points = ring;
  if (n >= 14) {
    points = ring.map((_, i) => {
      let x = 0, y = 0;
      for (let j = -smoothing; j <= smoothing; j++) {
        const p = ring[(i + j + n) % n];
        x += p[0];
        y += p[1];
      }
      return [x / (2 * smoothing + 1), y / (2 * smoothing + 1)];
    });
  }
  let far = 0, max = -1;
  points.forEach((p, i) => {
    const d = (p[0] - points[0][0]) ** 2 + (p[1] - points[0][1]) ** 2;
    if (d > max) { max = d; far = i; }
  });
  const keep = new Uint8Array(n), stack = [[0, far], [far, n]];
  keep[0] = keep[far] = 1;
  while (stack.length) {
    const [a, b] = stack.pop(), A = points[a], B = points[b % n];
    const dx = B[0] - A[0], dy = B[1] - A[1], length = Math.hypot(dx, dy);
    let worst = 0, index = -1;
    for (let i = a + 1; i < b; i++) {
      const px = points[i][0] - A[0], py = points[i][1] - A[1];
      const d = length < 1e-6 ? Math.hypot(px, py) : Math.abs(dy * px - dx * py) / length;
      if (d > worst) { worst = d; index = i; }
    }
    if (worst > tolerance) { keep[index] = 1; stack.push([a, index], [index, b]); }
  }
  return points.filter((_, i) => keep[i]);
}

function regionsToShapes(ids, w, h, surface, { rgb = null, minRing, smoothing, tolerance }) {
  const colors = new Map();
  for (let i = 0; i < w * h; i++) {
    const g = ids[i];
    if (!g) continue;
    let c = colors.get(g);
    if (!c) colors.set(g, c = [0, 0, 0, 0]);
    c[3]++;
    if (rgb) for (let k = 0; k < 3; k++) c[k] += rgb[i * 4 + k];
  }
  const kx = surface.width / w, ky = surface.height / h, found = [];
  for (const [g, traced] of traceRings(ids, w, h)) {
    const [r, gr, b, size] = colors.get(g);
    const rings = traced
      .filter((ring) => Math.abs(ringArea(ring)) >= minRing)
      .map((ring) => simplifyRing(ring, smoothing, tolerance))
      .filter((ring) => ring.length > 2)
      .map((ring) => ring.map((p) => [roundTo(p[0] * kx, 1), roundTo(p[1] * ky, 1)]));
    if (rings.length) found.push({ size, shape: { id: uid(), rings, rgb: [r, gr, b].map((v) => Math.round(v / size)) } });
  }
  return found.sort((a, b) => b.size - a.size).slice(0, MAX_SHAPES).map((entry) => entry.shape);
}

/* ---------- pixel masks ---------- */

function spreadMask(mask, w, h, radius, value) {
  const pass = new Uint8Array(mask.length).fill(1 - value), out = new Uint8Array(mask.length).fill(1 - value);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x] !== value) continue;
      for (let k = Math.max(0, x - radius); k <= Math.min(w - 1, x + radius); k++) pass[y * w + k] = value;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (pass[y * w + x] !== value) continue;
      for (let k = Math.max(0, y - radius); k <= Math.min(h - 1, y + radius); k++) out[k * w + x] = value;
    }
  }
  return out;
}

const dilateMask = (mask, w, h, radius) => spreadMask(mask, w, h, radius, 1);
const erodeMask = (mask, w, h, radius) => spreadMask(mask, w, h, radius, 0);
/* Fills the gaps narrower than twice the radius. */
const closeMask = (mask, w, h, radius) => erodeMask(dilateMask(mask, w, h, radius), w, h, radius);
