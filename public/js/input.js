"use strict";

/* Mouse, touch and keyboard on the work area. */

const CLICK_DISTANCE = 6;
const isNear = (a, b, pixels) => screenDistance(a, b) < pixels;

/* ---------- pointer ---------- */

function onPointerDown(event) {
  if (!app.project || !app.photo) return;
  stage.focus({ preventScroll: true });
  stage.setPointerCapture(event.pointerId);
  const point = toView(event.offsetX, event.offsetY);
  if (event.button === 1 || event.button === 2 || stageState.spaceDown) {
    stageState.drag = { type: "pan", x: event.offsetX, y: event.offsetY, viewX: app.view.x, viewY: app.view.y };
    return;
  }
  stageState.drag = [startPhotoDrag, startShapesDrag, startAnimationDrag, startProjectionDrag][app.step - 1](point, event);
}

const startBoxSelection = (point, event) => ({ type: "box", from: point, to: point, add: event.shiftKey || event.ctrlKey });

function startPhotoDrag(point) {
  const distances = app.project.corners.map((corner) => screenDistance(corner, point)), closest = Math.min(...distances);
  return closest < 40 ? { type: "corner", index: distances.indexOf(closest), saved: false } : null;
}

function startShapesDrag(point, event) {
  const { tool } = app;
  if (tool === "wand") { pickWithWand(point); return null; }
  if (tool === "cut") { stageState.draft = [point]; return { type: "cut" }; }
  if (tool === "draw") {
    if (stageState.draft?.length > 2 && isNear(point, stageState.draft[0], 12)) { finishDrawing(); return null; }
    stageState.draft = [...(stageState.draft || []), point];
    return { type: "draw" };
  }
  if (tool === "points" && app.selection.size === 1) {
    const shape = selectedShapes()[0];
    stageState.vertex = nearestVertex(shape, point);
    if (stageState.vertex) { snapshot(); return { type: "vertex", shape }; }
    if (nearestEdge(shape, point)) return null; // probably a double click to add a point
  }
  return startBoxSelection(point, event);
}

function startAnimationDrag(point, event) {
  if (!isNear(point, app.project.center, 18)) return startBoxSelection(point, event);
  snapshot();
  return { type: "center" };
}

function startProjectionDrag(point) {
  if (!playback.calibrating) return null;
  const { width, height } = output.canvas, { scale } = app.view;
  const handle = nearestHandle([point[0] / width, point[1] / height], width * scale, height * scale, 32);
  if (handle === null) return null;
  playback.handle = handle;
  return { type: "handle" };
}

function onPointerMove(event) {
  if (!app.project || !app.photo) return;
  const point = stageState.pointer = toView(event.offsetX, event.offsetY), { drag } = stageState;
  if (drag) { DRAG_MOVES[drag.type](point, drag, event); return; }
  const picking = app.step === 3 || (app.step === 2 && ["select", "points"].includes(app.tool));
  app.hovered = picking ? shapeAt(point) : null;
  stage.style.cursor = app.step === 2 && !picking ? "crosshair" : app.hovered ? "pointer" : "default";
}

function extendDraft(point) {
  if (!isNear(point, stageState.draft.at(-1), 5)) stageState.draft.push(point);
}

const DRAG_MOVES = {
  pan(_, drag, event) {
    app.view.x = drag.viewX + event.offsetX - drag.x;
    app.view.y = drag.viewY + event.offsetY - drag.y;
  },
  corner(point, drag) {
    if (!drag.saved) { snapshot(); drag.saved = true; }
    moveCorner(drag.index, point);
  },
  handle(point) { moveHandle(playback.handle, [point[0] / output.canvas.width, point[1] / output.canvas.height]); },
  center([x, y]) { app.project.center = [clamp(x, 0, app.project.surface.width), clamp(y, 0, app.project.surface.height)]; },
  cut: extendDraft,
  draw: extendDraft,
  vertex(point, { shape }) {
    const [ring, index] = stageState.vertex;
    shape.rings[ring][index] = point.map((v) => roundTo(v, 1));
    shape.edited = true;
    forgetGeometry(shape);
  },
  box(point, drag) { drag.to = point; },
};

function onPointerUp() {
  const { drag } = stageState;
  stageState.drag = null;
  if (!drag) return;
  if (drag.type === "corner" && drag.saved) {
    straightenPhoto();
    markChanged();
    refreshUi();
  } else if (drag.type === "center" || drag.type === "vertex") {
    markChanged();
    refreshUi();
  } else if (drag.type === "cut") {
    const line = stageState.draft;
    stageState.draft = null;
    cutShapes(line);
  } else if (drag.type === "box") {
    finishBoxSelection(drag);
  }
}

function finishBoxSelection({ from, to, add }) {
  if (!add) app.selection.clear();
  if (isNear(from, to, CLICK_DISTANCE)) {
    const shape = shapeAt(from);
    if (shape) toggleSelection(shape, add);
  } else {
    const [left, right] = [from[0], to[0]].sort((a, b) => a - b), [top, bottom] = [from[1], to[1]].sort((a, b) => a - b);
    app.project.shapes.forEach((shape) => {
      const [x0, y0, x1, y1] = geometryOf(shape).bounds;
      if (x0 >= left && x1 <= right && y0 >= top && y1 <= bottom) app.selection.add(shape.id);
    });
  }
  stageState.vertex = null;
  refreshUi();
}

function toggleSelection(shape, add) {
  if (!add) app.selection = new Set([shape.id]);
  else if (!app.selection.delete(shape.id)) app.selection.add(shape.id);
}

function nearestVertex(shape, point) {
  let best = null, min = 12;
  shape.rings.forEach((ring, r) => ring.forEach((p, i) => {
    const d = screenDistance(p, point);
    if (d < min) { min = d; best = [r, i]; }
  }));
  return best;
}

/* Where a new point would be inserted: [ring index, position]. */
function nearestEdge(shape, point) {
  let best = null, min = 14;
  shape.rings.forEach((ring, r) => ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length], dx = b[0] - a[0], dy = b[1] - a[1];
    const u = clamp(((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    const d = screenDistance([a[0] + dx * u, a[1] + dy * u], point);
    if (d < min) { min = d; best = [r, i + 1]; }
  }));
  return best;
}

function onDoubleClick(event) {
  if (app.step !== 2) return;
  const point = toView(event.offsetX, event.offsetY);
  if (app.tool === "draw") {
    stageState.draft?.pop();
    finishDrawing();
  } else if (app.tool === "points" && app.selection.size === 1) {
    const shape = selectedShapes()[0], edge = nearestEdge(shape, point);
    if (!edge) return;
    snapshot();
    shape.rings[edge[0]].splice(edge[1], 0, point.map((v) => roundTo(v, 1)));
    shape.edited = true;
    stageState.vertex = edge;
    forgetGeometry(shape);
    markChanged();
    refreshUi();
  }
}

function removeActiveVertex() {
  const shape = selectedShapes()[0], [r, i] = stageState.vertex, ring = shape.rings[r];
  if (!ring || ring.length <= 3) return;
  snapshot();
  ring.splice(i, 1);
  shape.edited = true;
  stageState.vertex = null;
  forgetGeometry(shape);
  markChanged();
  refreshUi();
}

/* ---------- photo corners ---------- */

let cornerTimer = 0;

/* Returns false when the move would fold the surface over itself. */
function moveCorner(index, [x, y]) {
  const corners = app.project.corners.map((p) => p.slice());
  corners[index] = [clamp(x, 0, app.photo.width), clamp(y, 0, app.photo.height)];
  if (!isConvex(corners)) return false;
  app.project.corners = corners;
  return true;
}

function onCornerKey(event, index) {
  const arrow = ARROWS[event.key];
  if (!arrow || !app.photo) return;
  event.preventDefault();
  const step = (app.photo.width / 1000) * (event.shiftKey ? 12 : 1), [x, y] = app.project.corners[index];
  const before = app.project.corners;
  if (!moveCorner(index, [x + arrow[0] * step, y + arrow[1] * step])) { announce(t("corner.blocked")); return; }
  const after = app.project.corners;
  app.project.corners = before;
  snapshot(`corner-${index}`);
  app.project.corners = after;
  clearTimeout(cornerTimer);
  cornerTimer = setTimeout(finishCornerMove, 350);
  announce(t("corner.position", {
    corner: t(`corner.${index}`),
    x: Math.round((after[index][0] / app.photo.width) * 100),
    y: Math.round((after[index][1] / app.photo.height) * 100),
  }));
}

/* Straightening takes a moment, so it waits for the end of a series of keys. */
function finishCornerMove() {
  if (!cornerTimer) return;
  clearTimeout(cornerTimer);
  cornerTimer = 0;
  straightenPhoto();
  markChanged();
  refreshUi();
}

/* ---------- keyboard ---------- */

function onKeyDown(event) {
  const { target } = event;
  const typing = (target.tagName === "INPUT" && target.type === "text") || target.closest?.("dialog");
  if (typing || !app.project) return;
  const free = target === stage || target === document.body || target.tagName === "H2";
  if (free && handleCalibrationKey(event)) return;
  const key = event.key.toLowerCase(), command = event.ctrlKey || event.metaKey;

  if (command && key === "z") { event.preventDefault(); if (event.shiftKey) redo(); else undo(); }
  else if (command && key === "y") { event.preventDefault(); redo(); }
  else if (command && key === "a" && (app.step === 2 || app.step === 3)) { event.preventDefault(); selectAllShapes(); }
  else if (key === "escape") cancelCurrentAction();
  else if (app.step === 3 && target === stage && ARROWS[event.key]) { event.preventDefault(); nudgeCenter(ARROWS[event.key], event.shiftKey ? 40 : 8); }
  else if (app.step === 2 && key === "enter" && app.tool === "draw" && stageState.draft) finishDrawing();
  else if (app.step === 2 && (key === "delete" || key === "backspace")) {
    event.preventDefault();
    if (app.tool === "points" && stageState.vertex && app.selection.size === 1) removeActiveVertex();
    else deleteSelection();
  } else if (key === " " && (target === stage || (free && app.step === 4))) {
    event.preventDefault();
    if (app.step === 4) goToNextScene(); else stageState.spaceDown = true;
  }
}

function cancelCurrentAction() {
  if (!byId("reconvert").hidden) {
    byId("reconvert").hidden = true;
    byId("convert").focus();
    return;
  }
  stageState.draft = stageState.vertex = null;
  app.selection.clear();
  refreshUi();
}

function nudgeCenter([dx, dy], step) {
  const { center, surface } = app.project;
  snapshot("center");
  app.project.center = [clamp(center[0] + dx * step, 0, surface.width), clamp(center[1] + dy * step, 0, surface.height)];
  markChanged();
  announce(t("center.moved"));
}

function bindStage() {
  stage.addEventListener("pointerdown", onPointerDown);
  stage.addEventListener("pointermove", onPointerMove);
  stage.addEventListener("pointerup", onPointerUp);
  stage.addEventListener("pointercancel", () => { stageState.drag = null; });
  stage.addEventListener("pointerleave", () => { app.hovered = null; });
  stage.addEventListener("dblclick", onDoubleClick);
  stage.addEventListener("contextmenu", (event) => event.preventDefault());
  stage.addEventListener("wheel", (event) => {
    event.preventDefault();
    if (!app.project || !app.photo) return;
    zoomAt(event.offsetX, event.offsetY, Math.exp(-event.deltaY * 0.0015));
    refreshZoomLabel();
  }, { passive: false });
  addEventListener("keydown", onKeyDown);
  addEventListener("keyup", (event) => { if (event.key === " ") stageState.spaceDown = false; });
}
