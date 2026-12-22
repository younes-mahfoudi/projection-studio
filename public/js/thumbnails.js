"use strict";

/* Animated previews of the ambiences, drawn with the shapes of the project. */

const THUMBNAIL_SIZE = [182, 124];
const THUMBNAIL_MAX_SHAPES = 150;

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const thumbnails = { tiles: [], effects: {}, shapes: [], signature: "", index: 0, lastDraw: 0, skip: false, stillDrawn: false };

function addThumbnail(ambience, canvas) {
  thumbnails.tiles.push({ ambience, canvas, ctx: canvas.getContext("2d", { willReadFrequently: true }) });
}

function drawThumbnail({ ambience, canvas, ctx }, clock) {
  const { width, height } = canvas, { surface, center } = app.project, effects = thumbnails.effects[ambience];
  const k = Math.max(width / surface.width, height / surface.height);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, width, height);
  ctx.setTransform(
    k, 0, 0, k,
    clamp(width / 2 - center[0] * k, width - surface.width * k, 0),
    clamp(height / 2 - center[1] * k, height - surface.height * k, 0),
  );
  for (const shape of thumbnails.shapes) {
    ctx.fillStyle = "#000";
    ctx.fill(geometryOf(shape).path, "evenodd");
    paintShape(ctx, shape, effects[shape.id], clock);
  }
  ctx.globalCompositeOperation = "lighter";
  for (const shape of thumbnails.shapes) {
    if (effects[shape.id].type === "outline") paintOutline(ctx, shape, effects[shape.id], clock, 2.6);
  }
}

/* The settings are only computed again when something they depend on changes. */
function refreshThumbnailEffects() {
  const { project } = app, palette = currentScene().palette || "photo";
  const signature = [palette, project.center, project.surface.width, project.surface.height, project.shapes.map((shape) => shape.id)].join();
  if (signature === thumbnails.signature) return;
  const largest = new Set(project.shapes.slice().sort((a, b) => geometryOf(b).area - geometryOf(a).area).slice(0, THUMBNAIL_MAX_SHAPES));
  Object.assign(thumbnails, { signature, index: 0, stillDrawn: false, shapes: project.shapes.filter((shape) => largest.has(shape)) });
  thumbnails.tiles.forEach(({ ambience }) => {
    const scene = { effects: {} };
    applyAmbience(scene, thumbnails.shapes, ambience, palette);
    thumbnails.effects[ambience] = scene.effects;
  });
}

function updateThumbnails(now) {
  if (!app.project.shapes.length || !thumbnails.tiles.length) return;
  refreshThumbnailEffects();
  if (reducedMotion.matches) {
    if (!thumbnails.stillDrawn) thumbnails.tiles.forEach((tile) => drawThumbnail(tile, 5));
    thumbnails.stillDrawn = true;
    return;
  }
  /* One per frame, two on a fast computer: the preview and the projector come first. */
  const elapsed = now - thumbnails.lastDraw, projecting = Boolean(projector.view);
  thumbnails.lastDraw = now;
  if (projecting && (thumbnails.skip = !thumbnails.skip)) return;
  for (let i = elapsed < 20 && !projecting ? 2 : 1; i > 0; i--) {
    drawThumbnail(thumbnails.tiles[thumbnails.index], (now / 1000) * 1.4);
    thumbnails.index = (thumbnails.index + 1) % thumbnails.tiles.length;
  }
}
