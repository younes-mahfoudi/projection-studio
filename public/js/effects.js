"use strict";

/* What the light does: palettes, ambiences, and how each effect is painted. */

const PALETTES = {
  photo: null, // colours taken from the picture
  ember: ["#ff2a12", "#ff6a00", "#ffb000", "#ff3c5a"],
  pink: ["#ff1f6b", "#ff5fa8", "#ff2ad0", "#ff8a70"],
  gold: ["#ffb52e", "#ffd98a", "#ff8a1f", "#fff0d0"],
  ocean: ["#0077ff", "#00c8ff", "#00ffd0", "#5a5cff"],
  forest: ["#22d35a", "#a6ff3d", "#00b38a", "#ffe45c"],
  multi: ["#ff2a3c", "#ff9a00", "#3dd1ff", "#c23cff", "#4dff88", "#ff4fb0"],
  white: ["#ffffff", "#fff0dc"],
};
const SOFT_WHITE = ["#fff1de", "#cfeeff"];

const EFFECT_TYPES = [
  "steady", "breathe", "open", "pulse", "sweep", "waves", "outline", "blend",
  "rainbow", "liquid", "flame", "sparkle", "metal", "media", "off",
];
const EFFECTS_WITH_ORIGIN = new Set(["steady", "breathe", "open", "pulse", "waves", "rainbow"]);
const EFFECTS_WITHOUT_COLOR = new Set(["media", "off"]);

/* A projector adds light: dull colours are pushed so that they show. */
function vividColors(rgb) {
  const [h, s, l] = rgbToHsl(...rgb);
  if (s < 0.14 || (l > 0.72 && s < 0.35)) return ["#fff1de", "#ffe0b8"];
  return [hslToHex(h, 0.95, 0.55), hslToHex(h + 24, 0.95, 0.6)];
}

function colorsForShape(shape, index, palette) {
  const colors = PALETTES[palette];
  if (!colors) return vividColors(shape.rgb);
  return [colors[index % colors.length], colors[(index + 1) % colors.length]];
}

function createEffect(type, [colorA, colorB], overrides = {}) {
  return {
    type, colorA, colorB, speed: 1, intensity: 1, phase: 0,
    origin: "self",      // "self" or "center" (the shared centre)
    angle: 0,
    media: "", fit: "surface",
    order: "none", spread: 1,
    ambience: "", palette: "",
    custom: false,       // true when this shape was tuned on its own
    ...overrides,
  };
}

/*
 * An ambience picks an effect for each shape. Frames and pale areas get
 * something quieter so that they do not hide the subject.
 */
const AMBIENCES = {
  bloom: {
    order: "distance", spread: 0.25,
    build: ({ frame, pale }, colors) => (frame ? createEffect("metal", colors)
      : pale ? createEffect("breathe", colors, { intensity: 0.35, speed: 0.7 })
        : createEffect("open", colors, { origin: "center" })),
  },
  breathe: {
    order: "angle", spread: 1,
    build: ({ frame, pale }, colors) => (frame ? createEffect("metal", colors)
      : pale ? createEffect("breathe", colors, { intensity: 0.4 })
        : createEffect("breathe", colors, { origin: "center" })),
  },
  veins: {
    order: "none", spread: 0,
    build: ({ frame, pale }, colors) => (frame ? createEffect("metal", colors)
      : pale ? createEffect("waves", SOFT_WHITE, { origin: "center" })
        : createEffect("steady", colors, { intensity: 0.13 })),
  },
  turning: {
    order: "angle", spread: 1,
    build: ({ frame, pale }, colors) => (frame ? createEffect("metal", colors)
      : pale ? createEffect("steady", colors, { intensity: 0.12 })
        : createEffect("pulse", colors, { origin: "center" })),
  },
  glass: {
    order: "random", spread: 1,
    build: ({ pale }, colors) => (pale ? createEffect("steady", colors, { intensity: 0.2 }) : createEffect("blend", colors)),
  },
  neon: {
    order: "angle", spread: 1,
    build: ({ frame }, colors) => createEffect(frame ? "metal" : "outline", colors),
  },
  liquid: {
    order: "random", spread: 1,
    build: ({ pale }, colors) => (pale ? createEffect("steady", colors, { intensity: 0.15 }) : createEffect("liquid", colors)),
  },
  sparkles: {
    order: "random", spread: 1,
    build: (_, colors) => createEffect("sparkle", colors),
  },
};

/* ---------- order between shapes ---------- */

const SORT_KEYS = {
  angle(shape) {
    const [x, y] = geometryOf(shape).center, [cx, cy] = app.project.center;
    return Math.atan2(x - cx, cy - y) + (x < cx ? TAU : 0);
  },
  distance(shape) {
    const [x, y] = geometryOf(shape).center, [cx, cy] = app.project.center;
    return Math.hypot(x - cx, y - cy);
  },
  horizontal: (shape) => geometryOf(shape).center[0],
  vertical: (shape) => geometryOf(shape).center[1],
  size: (shape) => -geometryOf(shape).area,
  random: (shape) => stableRandom(parseInt(shape.id, 36) % 9973, 3),
};

function sortShapes(shapes, order) {
  const key = SORT_KEYS[order];
  if (!key) return shapes;
  return shapes.map((shape) => [key(shape), shape]).sort((a, b) => a[0] - b[0]).map((entry) => entry[1]);
}

/* Shifts the animation from one shape to the next. */
function applyPhases(scene, shapes, order, spread) {
  sortShapes(shapes, order).forEach((shape, i) => {
    const effect = scene.effects[shape.id];
    if (effect) Object.assign(effect, { order, spread, phase: order === "none" ? 0 : (i / shapes.length) * spread });
  });
}

function applyAmbience(scene, shapes, ambience, palette) {
  const id = AMBIENCES[ambience] ? ambience : "breathe", preset = AMBIENCES[id];
  sortShapes(shapes, "angle").forEach((shape, i) => {
    const pale = isPale(shape);
    const colors = colorsForShape(shape, i, pale && palette !== "multi" ? "photo" : palette);
    const effect = preset.build({ pale, frame: isFrame(shape) }, colors);
    effect.ambience = id;
    effect.palette = palette;
    if (isBackdrop(shape) && effect.type !== "outline") effect.intensity = roundTo(effect.intensity * 0.3, 1) || 0.05;
    scene.effects[shape.id] = effect;
  });
  applyPhases(scene, shapes, preset.order, preset.spread);
}

/* Shapes that have no effect yet get the ambience of the scene. */
function ensureEffects(scene) {
  const missing = app.project.shapes.filter((shape) => !scene.effects[shape.id]);
  if (missing.length) applyAmbience(scene, missing, scene.ambience, scene.palette || "photo");
}

/* What a scene contains: an ambience id, "media", "custom", or "" when empty. */
function ambienceOf(scene, shapes = app.project.shapes) {
  const effects = shapes.map((shape) => scene.effects[shape.id]).filter(Boolean);
  if (!effects.length) return "";
  if (effects.every((effect) => effect.type === "media")) return "media";
  const { ambience } = effects[0];
  return ambience && effects.every((effect) => effect.ambience === ambience) ? ambience : "custom";
}

/* ---------- pictures and videos shown inside the shapes ---------- */

const mediaElements = new Map();

/* The promise is rejected when the browser cannot read the file. */
function openMedia(media) {
  const isVideo = media.kind === "video", element = isVideo ? document.createElement("video") : new Image();
  const ready = new Promise((resolve, reject) => {
    element.addEventListener(isVideo ? "loadeddata" : "load", resolve, { once: true });
    element.addEventListener("error", () => reject(new Error(`Cannot read ${media.name}`)), { once: true });
  });
  element.src = URL.createObjectURL(media.blob);
  if (isVideo) {
    element.loop = element.muted = element.playsInline = true;
    element.play().catch(() => {}); // "ready" reports the errors
  }
  mediaElements.set(media.id, element);
  return ready;
}

/* ---------- painting ---------- */

const glowCache = new Map();
function glowSprite(color) {
  let sprite = glowCache.get(color);
  if (sprite) return sprite;
  sprite = createCanvas(64, 64);
  const ctx = sprite.getContext("2d"), gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, "#fff");
  gradient.addColorStop(0.18, rgba(mixHex(color, "#ffffff", 0.5), 0.95));
  gradient.addColorStop(0.45, rgba(color, 0.4));
  gradient.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  if (glowCache.size > 60) glowCache.clear();
  glowCache.set(color, sprite);
  return sprite;
}

/*
 * One function per effect. Each receives a "brush": the shape, the clock and
 * a few shortcuts. a(x) and b(x) are the two colours at the opacity x.
 */
const PAINTERS = {
  steady({ fill, radial, a, b }) {
    fill(radial([[0, a(1)], [1, b(0.9)]]));
  },
  breathe({ time, phase, fill, radial, a, b }) {
    const v = 0.5 + 0.5 * Math.sin(TAU * (time * 0.15 - phase));
    fill(radial([[0, a(0.1 + 0.9 * v)], [0.6, b(0.08 + 0.85 * v)], [1, b(0.03 + 0.55 * v)]]));
  },
  pulse({ time, phase, effect, fill, radial, a, b }) {
    const q = fract(time * 0.14 - phase), v = q < 0.05 ? q / 0.05 : Math.exp(-(q - 0.05) * 4.5);
    fill(radial([[0, rgba(mixHex(effect.colorA, "#ffffff", 0.5), v * effect.intensity)], [0.4, a(v)], [1, b(v * 0.85)]]));
  },
  open({ time, phase, effect, reach, fill, radial, a, b }) {
    const q = fract(time * 0.07 - phase * 0.5 + 0.02);
    const opening = smoothstep(q / 0.42) * (1 - smoothstep((q - 0.78) / 0.2));
    if (opening <= 0.002) return;
    fill(radial([[0, b(1)], [0.7, a(0.95)], [0.91, rgba("#fff3e0", 0.9 * effect.intensity)], [1, a(0)]], reach * 1.14 * opening));
  },
  blend({ time, phase, effect, fill, radial }) {
    const color = mixHex(effect.colorA, effect.colorB, 0.5 - 0.5 * Math.cos(TAU * (time * 0.09 - phase)));
    fill(radial([[0, rgba(color, 0.65 * effect.intensity)], [0.5, rgba(color, effect.intensity)], [1, rgba(color, 0.6 * effect.intensity)]]));
  },
  rainbow({ time, phase, effect, fill, radial }) {
    const hue = rgbToHsl(...hexToRgb(effect.colorA))[0] + 360 * (time * 0.05 - phase);
    fill(radial([[0, rgba(hslToHex(hue, 0.95, 0.6), effect.intensity)], [1, rgba(hslToHex(hue + 50, 0.95, 0.55), effect.intensity)]]));
  },
  waves({ time, phase, effect, reach, fill, radial }) {
    const shared = effect.origin === "center", { width, height } = app.project.surface;
    const radius = shared ? Math.hypot(width, height) * 0.62 : reach, rings = shared ? 4 : 2.5, stops = [];
    for (let i = 0; i <= 30; i++) {
      const u = i / 30, v = Math.max(0, Math.cos(TAU * (u * rings - time * 0.25 + phase))) ** 1.6;
      const color = mixHex(effect.colorA, effect.colorB, 0.5 + 0.5 * Math.sin(u * rings * Math.PI));
      stops.push([u, rgba(color, (0.04 + 0.96 * v) * effect.intensity)]);
    }
    fill(radial(stops, radius));
  },
  sweep({ ctx, time, phase, effect, x, y, width, height, fill }) {
    const angle = (effect.angle / 360) * TAU, dx = Math.cos(angle), dy = Math.sin(angle);
    const half = (Math.abs(dx) * width + Math.abs(dy) * height) / 2, cx = x + width / 2, cy = y + height / 2;
    const gradient = ctx.createLinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half);
    const position = fract(time * 0.16 - phase) * 1.7 - 0.2;
    for (let i = 0; i <= 20; i++) {
      const u = i / 20, d = position - u, v = d < 0 ? Math.exp(-d * d * 120) : Math.exp(-d * 3.2);
      gradient.addColorStop(u, rgba(mixHex(effect.colorB, effect.colorA, clamp(v, 0, 1)), (0.05 + 0.95 * v) * effect.intensity));
    }
    fill(gradient);
  },
  liquid({ ctx, time, phase, x, y, width, height, clip, a, b }) {
    clip(() => {
      ctx.fillStyle = b(0.35);
      ctx.fillRect(x, y, width, height);
      ctx.globalCompositeOperation = "lighter";
      const radius = Math.max(width, height) * 0.55;
      for (let i = 0; i < 4; i++) {
        const shift = phase * 9 + i * 1.7;
        const cx = x + width * (0.5 + 0.45 * Math.sin(time * (0.35 + i * 0.09) + shift));
        const cy = y + height * (0.5 + 0.45 * Math.cos(time * (0.28 + i * 0.11) + shift * 1.3));
        const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
        gradient.addColorStop(0, i % 2 ? b(0.7) : a(0.8));
        gradient.addColorStop(1, i % 2 ? b(0) : a(0));
        ctx.fillStyle = gradient;
        ctx.fillRect(x, y, width, height);
      }
    });
  },
  flame({ ctx, time, phase, effect, y, height, fill, a, b }) {
    const v = 0.72 + 0.14 * Math.sin(time * 6 + phase * 40) + 0.1 * Math.sin(time * 10.7 + phase * 71) + 0.04 * Math.sin(time * 19 + phase * 13);
    const gradient = ctx.createLinearGradient(0, y + height, 0, y);
    gradient.addColorStop(0, rgba(mixHex(effect.colorB, "#ffffff", 0.45), effect.intensity));
    gradient.addColorStop(0.3 * v, b(1));
    gradient.addColorStop(0.65 * v, a(0.85));
    gradient.addColorStop(Math.min(1, v), a(0.06));
    fill(gradient);
  },
  sparkle({ ctx, time, phase, effect, geometry, x, y, width, height, fill, clip, a }) {
    fill(a(0.1));
    clip(() => {
      ctx.globalCompositeOperation = "lighter";
      const count = clamp(Math.round(geometry.area / 1500), 6, 120);
      const sprites = [glowSprite(effect.colorB), glowSprite(effect.colorA)];
      for (let i = 0; i < count; i++) {
        const v = Math.max(0, Math.sin(TAU * (time * (0.12 + 0.12 * stableRandom(i, 3)) + stableRandom(i, 4) + phase))) ** 3;
        if (v < 0.02) continue;
        const size = (20 + 38 * stableRandom(i, 5)) * (0.5 + 0.5 * v);
        ctx.globalAlpha = v * effect.intensity;
        ctx.drawImage(sprites[i % 2], x + width * stableRandom(i, 1) - size / 2, y + height * stableRandom(i, 2) - size / 2, size, size);
      }
    });
  },
  metal({ ctx, time, phase, effect, x, y, width, height, fill, a, b }) {
    const gradient = ctx.createConicGradient(time * 0.5 + phase * TAU, x + width / 2, y + height / 2);
    for (const start of [0, 0.5]) {
      gradient.addColorStop(start, b(0.08));
      gradient.addColorStop(start + 0.12, rgba("#fff6e4", effect.intensity));
      gradient.addColorStop(start + 0.17, a(0.5));
      gradient.addColorStop(start + 0.32, b(0.08));
    }
    gradient.addColorStop(1, b(0.08));
    fill(gradient);
  },
  media({ ctx, effect, x, y, width, height, fill, clip }) {
    const element = mediaElements.get(effect.media);
    const mediaWidth = element && (element.videoWidth || element.naturalWidth);
    const mediaHeight = element && (element.videoHeight || element.naturalHeight);
    if (!mediaWidth) { fill("rgba(143,195,216,.18)"); return; }
    const { surface } = app.project;
    const box = effect.fit === "shape" ? [x, y, width, height] : [0, 0, surface.width, surface.height];
    const k = Math.max(box[2] / mediaWidth, box[3] / mediaHeight);
    clip(() => {
      ctx.globalAlpha = effect.intensity;
      ctx.drawImage(element, box[0] + (box[2] - mediaWidth * k) / 2, box[1] + (box[3] - mediaHeight * k) / 2, mediaWidth * k, mediaHeight * k);
    });
  },
};

function paintShape(ctx, shape, effect, clock) {
  const painter = PAINTERS[effect.type];
  if (!painter) return;
  const geometry = geometryOf(shape), [x0, y0, x1, y1] = geometry.bounds;
  const origin = effect.origin === "center" ? app.project.center : geometry.center;
  const reach = reachFrom(shape, origin);
  painter({
    ctx, effect, geometry, reach, phase: effect.phase, time: clock * effect.speed,
    x: x0, y: y0, width: x1 - x0, height: y1 - y0,
    a: (alpha) => rgba(effect.colorA, alpha * effect.intensity),
    b: (alpha) => rgba(effect.colorB, alpha * effect.intensity),
    fill(style) { ctx.fillStyle = style; ctx.fill(geometry.path, "evenodd"); },
    radial(stops, radius = reach) {
      const gradient = ctx.createRadialGradient(...origin, 0, ...origin, Math.max(0.5, radius));
      stops.forEach(([at, color]) => gradient.addColorStop(clamp(at, 0, 1), color));
      return gradient;
    },
    clip(draw) { ctx.save(); ctx.clip(geometry.path, "evenodd"); draw(); ctx.restore(); },
  });
}

/* The outline is drawn after all the shapes, so that its glow can spill over. */
function paintOutline(ctx, shape, effect, clock, thickness = 1) {
  const { path, length } = geometryOf(shape);
  const q = fract(clock * effect.speed * 0.1 - effect.phase) * 2;
  const head = smoothstep(Math.min(q, 1) * 1.1), tail = smoothstep((q - 1) * 1.1);
  if (head - tail <= 0.001) return;
  ctx.lineJoin = "round";
  ctx.setLineDash([length * (head - tail), length * 3]);
  ctx.lineDashOffset = -length * tail;
  for (const [width, alpha] of [[15, 0.18], [8, 0.38], [3, 1]]) {
    ctx.lineWidth = width * thickness;
    ctx.strokeStyle = width < 5 ? rgba(mixHex(effect.colorA, "#ffffff", 0.75), effect.intensity) : rgba(effect.colorA, alpha * effect.intensity);
    ctx.stroke(path);
  }
  ctx.setLineDash([]);
}
