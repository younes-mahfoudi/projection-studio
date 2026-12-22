"use strict";

/* Small helpers: math, colours, perspective. No access to the page state. */

const TAU = Math.PI * 2;
const byId = (id) => document.getElementById(id);
const clamp = (x, min, max) => (x < min ? min : x > max ? max : x);
const fract = (x) => x - Math.floor(x);
const smoothstep = (x) => { const c = clamp(x, 0, 1); return c * c * (3 - 2 * c); };
const roundTo = (x, digits) => Math.round(x * 10 ** digits) / 10 ** digits;
const uid = () => Math.random().toString(36).slice(2, 9);
/* Always the same value for the same pair, so an animation never jumps. */
const stableRandom = (a, b) => fract(Math.sin(a * 127.1 + b * 311.7) * 43758.5453);

function createCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/* ---------- colours ---------- */

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

function rgba(hex, alpha) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${clamp(alpha, 0, 1).toFixed(3)})`;
}

const channelToHex = (value) => Math.round(value).toString(16).padStart(2, "0");

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToHex(h, s, l) {
  h = ((h % 360) + 360) % 360;
  const a = s * Math.min(l, 1 - l);
  const channel = (n) => {
    const k = (n + h / 30) % 12;
    return channelToHex(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

function mixHex(from, to, amount) {
  const a = hexToRgb(from), b = hexToRgb(to);
  return `#${a.map((v, i) => channelToHex(v + (b[i] - v) * amount)).join("")}`;
}

/* ---------- geometry ---------- */

const rectCorners = (w, h) => [[0, 0], [w, 0], [w, h], [0, h]];
const UNIT_SQUARE = rectCorners(1, 1);

/* Perspective transform that sends 4 points onto 4 others. */
function homography(from, to) {
  const rows = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i], [u, v] = to[i];
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let col = 0; col < 8; col++) {
    let pivot = col;
    for (let r = col; r < 8; r++) if (Math.abs(rows[r][col]) > Math.abs(rows[pivot][col])) pivot = r;
    [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
    for (let r = 0; r < 8; r++) {
      if (r === col) continue;
      const f = rows[r][col] / rows[col][col];
      for (let j = col; j < 9; j++) rows[r][j] -= f * rows[col][j];
    }
  }
  const h = rows.map((row, i) => row[8] / row[i]);
  const transform = (x, y) => {
    const w = h[6] * x + h[7] * y + 1;
    return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
  };
  transform.matrix = h;
  return transform;
}

function isConvex(quad) {
  for (let i = 0; i < 4; i++) {
    const a = quad[i], b = quad[(i + 1) % 4], c = quad[(i + 2) % 4];
    if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) <= 1e-5) return false;
  }
  return true;
}

function ringArea(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
}
