"use strict";

/* The open project, its history, and what is computed from its shapes. */

const PROJECT_VERSION = 3;
const PROJECT_FORMAT = "projection-studio";
const SURFACE_SIZE = 1400;   // longest side of the straightened surface
const PHOTO_MAX_SIZE = 2400;
const HISTORY_LIMIT = 60;

const app = {
  project: null,
  photo: null,       // canvas: the picture as imported
  surface: null,     // canvas: the picture once straightened
  analysis: null,    // cache used by the conversion and the wand
  step: 1,           // 1 photo, 2 shapes, 3 animation, 4 projection
  tool: "select",
  selection: new Set(),
  hovered: null,
  previewMode: "photo",
  view: { scale: 1, x: 0, y: 0, fit: 1 },
};

const currentScene = () => app.project.scenes[app.project.sceneIndex];
const currentPlace = () => app.project.places[app.project.placeIndex];
const selectedShapes = () => app.project.shapes.filter((shape) => app.selection.has(shape.id));
const targetShapes = () => (app.selection.size ? selectedShapes() : app.project.shapes);
const getAnalysis = () => app.analysis || (app.analysis = prepareImage(app.surface));

function createProject() {
  return {
    id: uid(), version: PROJECT_VERSION, name: "", photo: null, corners: null, lastCorners: null,
    surface: { width: 1000, height: 1000 },
    shapes: [],
    removed: [],        // shapes deleted by hand, not to be found again
    untracked: false,   // true when we cannot tell which shapes were edited (old files)
    scenes: [], sceneIndex: 0, center: [500, 500], media: [], places: [], placeIndex: 0,
    settings: { brightness: 1, inset: 1, autoplay: false, sceneDuration: 30, colors: 6, minSize: 30, shadows: 50, split: 0 },
  };
}

const zeroOffsets = (grid) => Array.from({ length: grid * grid }, () => [0, 0]);

/* A place stores one calibration. Corners are fractions of the projector image. */
function createPlace(name = "") {
  const { width, height } = app.project.surface;
  const h = 0.72, w = Math.min(0.9, ((h * width) / height) * (9 / 16));
  return {
    name, grid: 2, offsets: zeroOffsets(2),
    corners: [[0.5 - w / 2, 0.5 - h / 2], [0.5 + w / 2, 0.5 - h / 2], [0.5 + w / 2, 0.5 + h / 2], [0.5 - w / 2, 0.5 + h / 2]],
  };
}

function createScene(ambience) {
  const used = new Set(app.project.scenes.map((scene) => scene.number));
  let number = app.project.scenes.length + 1;
  while (used.has(number)) number++;
  return { id: uid(), name: "", number, ambience, palette: "photo", effects: {} };
}

/* Default names are translated on screen; only names typed by the user are stored. */
const projectName = (project) => project.name || t("project.untitled");
const sceneName = (scene) => scene.name || t("scene.default", { number: scene.number });
const placeName = (place) => place.name || t("place.default");

/* ---------- history ---------- */

const HISTORY_FIELDS = ["corners", "removed", "untracked", "shapes", "scenes", "sceneIndex", "center", "places", "placeIndex"];
const undoStack = [], redoStack = [];
let lastSnapshot = { key: "", time: 0 };

const serializeState = () => JSON.stringify(Object.fromEntries(HISTORY_FIELDS.map((field) => [field, app.project[field]])));

/* Call before a change. Close changes with the same key make a single step. */
function snapshot(key = "") {
  const now = Date.now();
  if (key && key === lastSnapshot.key && now - lastSnapshot.time < 900) { lastSnapshot.time = now; return; }
  lastSnapshot = { key, time: now };
  undoStack.push(serializeState());
  if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
  redoStack.length = 0;
}

function restoreFrom(from, to) {
  finishCornerMove();
  if (!from.length) return;
  to.push(serializeState());
  const corners = JSON.stringify(app.project.corners);
  Object.assign(app.project, JSON.parse(from.pop()));
  if (JSON.stringify(app.project.corners) !== corners) { straightenPhoto(true); fitView(); }
  byId("reconvert").hidden = true;
  announce(t(from === undoStack ? "history.undone" : "history.redone"));
  lastSnapshot.key = "";
  app.selection = new Set([...app.selection].filter((id) => app.project.shapes.some((shape) => shape.id === id)));
  output.meshDirty = true;
  markChanged();
  refreshUi();
}

const undo = () => restoreFrom(undoStack, redoStack);
const redo = () => restoreFrom(redoStack, undoStack);

/* ---------- photo ---------- */

function setPhotoCanvas(bitmap) {
  app.photo = createCanvas(bitmap.width, bitmap.height);
  app.photo.getContext("2d").drawImage(bitmap, 0, 0);
}

async function loadPhoto(file) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    toast(t("error.photo"));
    return;
  }
  const k = Math.min(1, PHOTO_MAX_SIZE / Math.max(bitmap.width, bitmap.height));
  const canvas = createCanvas(Math.round(bitmap.width * k), Math.round(bitmap.height * k));
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  if (app.project?.photo) await saveNow();
  const project = createProject();
  project.name = (file.name || "").replace(/\.[^.]+$/, "").slice(0, 40);
  project.photo = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  const mx = canvas.width * 0.12, my = canvas.height * 0.12;
  project.corners = [[mx, my], [canvas.width - mx, my], [canvas.width - mx, canvas.height - my], [mx, canvas.height - my]];
  app.project = project;
  app.photo = canvas;
  startSession();
  straightenPhoto(true);
  project.places = [createPlace()];
  setStep(1);
  markChanged();
}

/* Forgets what belonged to the previous project. */
function startSession() {
  undoStack.length = redoStack.length = 0;
  app.selection.clear();
  app.hovered = null;
  app.analysis = null;
  output.meshDirty = true;
  mediaElements.forEach((el) => { el.pause?.(); URL.revokeObjectURL(el.src); });
  mediaElements.clear();
  app.project.media.forEach((media) => openMedia(media).catch(console.warn));
  Object.assign(playback, { time: 4, fade: 0, nextScene: null });
  stageState.draft = null;
}

/* Straightens the chosen area. Existing shapes follow, except when `keepShapes`. */
function straightenPhoto(keepShapes) {
  const project = app.project, quad = project.corners;
  const length = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const w = (length(quad[0], quad[1]) + length(quad[3], quad[2])) / 2, h = (length(quad[0], quad[3]) + length(quad[1], quad[2])) / 2;
  const k = SURFACE_SIZE / Math.max(w, h);
  const width = Math.max(60, Math.round(w * k)), height = Math.max(60, Math.round(h * k));
  if (!keepShapes && project.lastCorners) {
    const toPhoto = homography(rectCorners(project.surface.width, project.surface.height), project.lastCorners);
    const toSurface = homography(quad, rectCorners(width, height));
    const move = (p) => toSurface(...toPhoto(...p)).map((v) => roundTo(v, 1));
    [...project.shapes, ...project.removed].forEach((shape) => {
      shape.rings = shape.rings.map((ring) => ring.map(move));
      forgetGeometry(shape);
    });
    project.center = move(project.center);
  } else if (!project.shapes.length) {
    project.center = [width / 2, height / 2];
  }
  project.surface = { width, height };
  project.lastCorners = quad.map((p) => p.slice());

  /* Bilinear resampling. */
  const source = app.photo.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, app.photo.width, app.photo.height);
  const src = source.data, sw = source.width, sh = source.height;
  const m = homography(rectCorners(width, height), quad).matrix;
  app.surface = createCanvas(width, height);
  const ctx = app.surface.getContext("2d"), image = ctx.createImageData(width, height), out = image.data;
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const z = m[6] * x + m[7] * y + 1;
      const u = clamp((m[0] * x + m[1] * y + m[2]) / z, 0, sw - 1.001), v = clamp((m[3] * x + m[4] * y + m[5]) / z, 0, sh - 1.001);
      const a = u | 0, b = v | 0, fx = u - a, fy = v - b, top = (b * sw + a) * 4, bottom = top + sw * 4;
      for (let c = 0; c < 3; c++) {
        out[i + c] = (src[top + c] * (1 - fx) + src[top + 4 + c] * fx) * (1 - fy) + (src[bottom + c] * (1 - fx) + src[bottom + 4 + c] * fx) * fy;
      }
      out[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  resizeLightCanvas(width, height);
  app.analysis = null;
}

/* ---------- geometry of a shape, computed once ---------- */

const geometryCache = new WeakMap();
const forgetGeometry = (shape) => geometryCache.delete(shape);

/* Rounds the corners slightly, more when the angle is wide. */
function addRingToPath(path, ring) {
  const n = ring.length;
  if (n < 3) return;
  for (let i = 0; i < n; i++) {
    const a = ring[(i + n - 1) % n], b = ring[i], c = ring[(i + 1) % n];
    const before = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1e-6, after = Math.hypot(c[0] - b[0], c[1] - b[1]) || 1e-6;
    const cos = ((b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])) / before / after;
    const radius = cos > 0.94 ? 16 : cos > 0.57 ? 7 : 1.2, d = Math.min(radius, before / 2), e = Math.min(radius, after / 2);
    const x = b[0] + ((a[0] - b[0]) / before) * d, y = b[1] + ((a[1] - b[1]) / before) * d;
    if (i) path.lineTo(x, y); else path.moveTo(x, y);
    path.quadraticCurveTo(b[0], b[1], b[0] + ((c[0] - b[0]) / after) * e, b[1] + ((c[1] - b[1]) / after) * e);
  }
  path.closePath();
}

function geometryOf(shape) {
  let geometry = geometryCache.get(shape);
  if (geometry) return geometry;
  const path = new Path2D();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, length = 0, area = 0, largest = shape.rings[0], largestArea = 0;
  for (const ring of shape.rings) {
    addRingToPath(path, ring);
    let perimeter = 0;
    ring.forEach((p, i) => {
      x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
      const next = ring[(i + 1) % ring.length];
      perimeter += Math.hypot(next[0] - p[0], next[1] - p[1]);
    });
    length = Math.max(length, perimeter);
    const signed = ringArea(ring);
    area += signed;
    if (Math.abs(signed) > largestArea) { largestArea = Math.abs(signed); largest = ring; }
  }
  let cx = 0, cy = 0, sum = 0;
  largest.forEach((p, i) => {
    const next = largest[(i + 1) % largest.length], z = p[0] * next[1] - next[0] * p[1];
    cx += (p[0] + next[0]) * z;
    cy += (p[1] + next[1]) * z;
    sum += z;
  });
  geometry = {
    path, length, bounds: [x0, y0, x1, y1], area: Math.abs(area) || 1,
    center: sum ? [cx / sum / 3, cy / sum / 3] : [(x0 + x1) / 2, (y0 + y1) / 2], reach: new Map(),
  };
  geometryCache.set(shape, geometry);
  return geometry;
}

/* Distance from a point to the farthest corner of the shape. */
function reachFrom(shape, origin) {
  const { reach } = geometryOf(shape), key = origin.join();
  let value = reach.get(key);
  if (value === undefined) {
    value = 1;
    for (const ring of shape.rings) for (const p of ring) value = Math.max(value, Math.hypot(p[0] - origin[0], p[1] - origin[1]));
    if (reach.size > 4) reach.clear();
    reach.set(key, value);
  }
  return value;
}

const labCache = new Map();
function labOfColor(rgb) {
  const key = rgb.join();
  let lab = labCache.get(key);
  if (!lab) {
    lab = [...toLab([...rgb, 255])];
    if (labCache.size > 2000) labCache.clear();
    labCache.set(key, lab);
  }
  return lab;
}

/* Almost white or light grey: these areas get softer light. */
function isPale(shape) {
  const [l, a, b] = labOfColor(shape.rgb);
  return l > 62 && Math.hypot(a, b) < 15;
}

/* A thin band around something, like a picture frame. */
function isFrame(shape) {
  const areas = shape.rings.map((ring) => Math.abs(ringArea(ring))).sort((a, b) => b - a);
  return areas.length > 1 && areas[1] > areas[0] * 0.75;
}

/* A large background that surrounds everything else. */
function isBackdrop(shape) {
  const [x0, y0, x1, y1] = geometryOf(shape).bounds, { width, height } = app.project.surface;
  return !isFrame(shape) && x1 - x0 > width * 0.85 && y1 - y0 > height * 0.85;
}

/* Pixels covered by some shapes. `after` can draw more on the same canvas. */
function maskOfShapes(shapes, { width = app.project.surface.width, height = app.project.surface.height, after } = {}) {
  const ctx = createCanvas(width, height).getContext("2d", { willReadFrequently: true });
  ctx.scale(width / app.project.surface.width, height / app.project.surface.height);
  ctx.fillStyle = "#fff";
  shapes.forEach((shape) => ctx.fill(geometryOf(shape).path, "evenodd"));
  after?.(ctx);
  const data = ctx.getImageData(0, 0, width, height).data, mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] > 127 ? 1 : 0;
  return mask;
}

const hitContext = createCanvas(1, 1).getContext("2d");
function shapeAt(point) {
  const { shapes } = app.project;
  for (let i = shapes.length - 1; i >= 0; i--) {
    if (hitContext.isPointInPath(geometryOf(shapes[i]).path, point[0], point[1], "evenodd")) return shapes[i];
  }
  return null;
}
