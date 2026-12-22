"use strict";

/* The work area: what is drawn on the main canvas, zoom and position. */

const stage = byId("stage"), stageCtx = stage.getContext("2d");
const roomCanvas = createCanvas(16, 16), roomCtx = roomCanvas.getContext("2d");

const stageState = {
  width: 0, height: 0, ratio: 1,
  drag: null,        // current mouse action: { type, ... }
  draft: null,       // points of the line being cut or drawn
  vertex: null,      // [ring index, point index] with the "points" tool
  pointer: null,     // last position, in the units of the current view
  spaceDown: false,
  corner: -1,        // photo corner being moved with the keyboard
};

const STAGE_MARGIN = 36, HINT_HEIGHT = 30;
const STAGE_COLORS = {
  background: "#120d0f", veil: "#120d0faa", softVeil: "#120d0f55", border: "#4a363e",
  accent: "#8fc3d8", accentSoft: "#8fc3d855", selected: "#8fe4ff", selectedFill: "#8fc3d877",
  outline: "#ffd23d", active: "#3dff8b", cut: "#ff5a7a", room: "#34343c",
};

function viewSize() {
  if (app.step === 1) return [app.photo.width, app.photo.height];
  if (app.step === 4) return [output.canvas.width, output.canvas.height];
  return [app.project.surface.width, app.project.surface.height];
}

/* Space taken by the help text and the buttons at the bottom of small windows. */
const coveredHeight = () => 8 + Math.max(byId("hint").offsetHeight, byId("view-controls").offsetHeight);

function fitView() {
  if (!app.project || !app.photo) return;
  const [w, h] = viewSize(), small = stageState.width < 600 || stageState.height < 340;
  const margin = small ? 10 : STAGE_MARGIN, areaHeight = stageState.height - (small ? coveredHeight() : HINT_HEIGHT);
  const scale = Math.min((stageState.width - margin * 2) / w, (areaHeight - margin * 2) / h);
  app.view = { scale, fit: scale, x: (stageState.width - w * scale) / 2, y: (areaHeight - h * scale) / 2 };
}

function resizeStage() {
  const box = byId("workspace").getBoundingClientRect(), ratio = window.devicePixelRatio || 1;
  Object.assign(stageState, { width: box.width, height: box.height, ratio });
  stage.width = Math.round(box.width * ratio);
  stage.height = Math.round(box.height * ratio);
  fitView();
}

const toView = (x, y) => [(x - app.view.x) / app.view.scale, (y - app.view.y) / app.view.scale];
/* Distance on screen, in CSS pixels, between two points of the view. */
const screenDistance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) * app.view.scale;

function zoomAt(x, y, factor) {
  const { view } = app, scale = clamp(view.scale * factor, view.fit * 0.4, view.fit * 20), k = scale / view.scale;
  Object.assign(view, { scale, x: x - (x - view.x) * k, y: y - (y - view.y) * k });
}

/* ---------- drawing ---------- */

function drawStage() {
  const ctx = stageCtx, { view } = app, { ratio } = stageState;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = STAGE_COLORS.background;
  ctx.fillRect(0, 0, stage.width, stage.height);
  if (!app.project || !app.photo) return;
  const k = ratio * view.scale, px = 1 / view.scale;
  ctx.setTransform(k, 0, 0, k, view.x * ratio, view.y * ratio);
  ctx.imageSmoothingQuality = "high";
  [drawPhotoStep, drawShapesStep, drawAnimationStep, drawProjectionStep][app.step - 1](ctx, px);
  if (stageState.drag?.type === "box") drawSelectionBox(ctx, px, stageState.drag);
}

function drawPhotoStep(ctx, px) {
  const { photo } = app, { corners } = app.project, { drag } = stageState;
  const active = drag?.type === "corner" ? drag.index : stageState.corner;
  ctx.drawImage(photo, 0, 0);
  const outside = new Path2D(), border = new Path2D();
  outside.rect(0, 0, photo.width, photo.height);
  corners.forEach((p, i) => (i ? border.lineTo(...p) : border.moveTo(...p)));
  border.closePath();
  outside.addPath(border);
  ctx.fillStyle = STAGE_COLORS.veil;
  ctx.fill(outside, "evenodd");
  ctx.strokeStyle = STAGE_COLORS.accent;
  ctx.lineWidth = 2 * px;
  ctx.stroke(border);
  corners.forEach(([x, y], i) => {
    ctx.beginPath();
    ctx.arc(x, y, 10 * px, 0, TAU);
    ctx.fillStyle = active === i ? STAGE_COLORS.active : STAGE_COLORS.accentSoft;
    ctx.fill();
    ctx.stroke();
  });
  if (active >= 0) drawLoupe(ctx, px, corners[active]);
}

function drawLoupe(ctx, px, [x, y]) {
  const { photo } = app, radius = 70 * px, zoom = 3, arm = 12 * px;
  const cx = x + (x > photo.width / 2 ? -1 : 1) * 110 * px, cy = y + (y > photo.height / 2 ? -1 : 1) * 110 * px;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, TAU);
  ctx.fillStyle = "#000";
  ctx.fill();
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.scale(zoom, zoom);
  ctx.translate(-x, -y);
  ctx.drawImage(photo, 0, 0);
  ctx.restore();
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 1.5 * px;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, TAU);
  ctx.moveTo(cx - arm, cy);
  ctx.lineTo(cx + arm, cy);
  ctx.moveTo(cx, cy - arm);
  ctx.lineTo(cx, cy + arm);
  ctx.stroke();
}

function drawShapesStep(ctx, px) {
  const { project } = app, { draft, vertex, pointer } = stageState;
  ctx.drawImage(app.surface, 0, 0);
  ctx.fillStyle = STAGE_COLORS.softVeil;
  ctx.fillRect(0, 0, project.surface.width, project.surface.height);
  for (const shape of project.shapes) {
    const { path } = geometryOf(shape), selected = app.selection.has(shape.id);
    if (selected || shape === app.hovered) {
      ctx.fillStyle = selected ? STAGE_COLORS.selectedFill : "#ffffff33";
      ctx.fill(path, "evenodd");
    }
    ctx.lineWidth = (selected ? 3 : 1.5) * px;
    ctx.strokeStyle = selected ? STAGE_COLORS.selected : STAGE_COLORS.outline;
    ctx.stroke(path);
  }
  if (app.tool === "points" && app.selection.size === 1) {
    selectedShapes()[0].rings.forEach((ring, r) => ring.forEach(([x, y], i) => {
      const active = vertex?.[0] === r && vertex[1] === i, half = (active ? 5.5 : 3.5) * px;
      ctx.fillStyle = active ? STAGE_COLORS.active : "#fff";
      ctx.fillRect(x - half, y - half, half * 2, half * 2);
    }));
  }
  if (!draft?.length) return;
  const drawing = app.tool === "draw";
  ctx.strokeStyle = drawing ? STAGE_COLORS.active : STAGE_COLORS.cut;
  ctx.lineWidth = 2.5 * px;
  ctx.beginPath();
  draft.forEach((p) => ctx.lineTo(...p));
  if (drawing && pointer) ctx.lineTo(...pointer);
  ctx.stroke();
  if (drawing) {
    ctx.beginPath();
    ctx.arc(...draft[0], 7 * px, 0, TAU);
    ctx.stroke();
  }
}

function drawAnimationStep(ctx, px) {
  const { hovered } = app, [cx, cy] = app.project.center;
  if (app.previewMode === "light") ctx.drawImage(lightCanvas, 0, 0);
  else drawLitPhoto(ctx);
  if (hovered && !app.selection.has(hovered.id)) {
    ctx.lineWidth = 1.5 * px;
    ctx.strokeStyle = "#ffffffaa";
    ctx.stroke(geometryOf(hovered).path);
  }
  ctx.lineWidth = 2 * px;
  ctx.strokeStyle = STAGE_COLORS.selected;
  selectedShapes().forEach((shape) => ctx.stroke(geometryOf(shape).path));
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 1.5 * px;
  ctx.beginPath();
  ctx.arc(cx, cy, 9 * px, 0, TAU);
  for (const [dx, dy] of Object.values(ARROWS)) {
    ctx.moveTo(cx + dx * 5 * px, cy + dy * 5 * px);
    ctx.lineTo(cx + dx * 15 * px, cy + dy * 15 * px);
  }
  ctx.stroke();
}

/* Simulates a dark room: the picture multiplied by the light it receives. */
function drawLitPhoto(ctx) {
  const { width, height } = lightCanvas;
  if (roomCanvas.width !== width || roomCanvas.height !== height) {
    roomCanvas.width = width;
    roomCanvas.height = height;
  }
  roomCtx.globalCompositeOperation = "source-over";
  roomCtx.fillStyle = STAGE_COLORS.room;
  roomCtx.fillRect(0, 0, width, height);
  roomCtx.globalCompositeOperation = "lighter";
  roomCtx.drawImage(lightCanvas, 0, 0);
  ctx.drawImage(app.surface, 0, 0);
  ctx.globalCompositeOperation = "multiply";
  ctx.drawImage(roomCanvas, 0, 0);
  ctx.globalCompositeOperation = "source-over";
}

function drawProjectionStep(ctx, px) {
  const { canvas } = output;
  ctx.drawImage(canvas, 0, 0);
  ctx.strokeStyle = STAGE_COLORS.border;
  ctx.lineWidth = px;
  ctx.strokeRect(0, 0, canvas.width, canvas.height);
  if (playback.calibrating) drawHandles(ctx, ([x, y]) => [x * canvas.width, y * canvas.height], px);
}

function drawSelectionBox(ctx, px, { from, to }) {
  ctx.strokeStyle = STAGE_COLORS.selected;
  ctx.lineWidth = px;
  ctx.setLineDash([5 * px, 4 * px]);
  ctx.strokeRect(Math.min(from[0], to[0]), Math.min(from[1], to[1]), Math.abs(from[0] - to[0]), Math.abs(from[1] - to[1]));
  ctx.setLineDash([]);
}
