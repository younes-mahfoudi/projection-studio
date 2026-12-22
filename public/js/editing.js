"use strict";

/* Changes to the shapes: conversion of the picture, then retouching by hand. */

/* ---------- conversion ---------- */

const isTuned = (shape) => app.project.scenes.some((scene) => scene.effects[shape.id]?.custom);
const shapesToKeep = () => app.project.shapes.filter((shape) => shape.edited || isTuned(shape));

/* 0 when two shapes have nothing in common, up to 1 for the same place and size. */
function similarity(a, b) {
  const p = geometryOf(a), q = geometryOf(b), [ax0, ay0, ax1, ay1] = p.bounds, [bx0, by0, bx1, by1] = q.bounds;
  const w = Math.min(ax1, bx1) - Math.max(ax0, bx0), h = Math.min(ay1, by1) - Math.max(ay0, by0);
  if (w <= 0 || h <= 0) return 0;
  const shared = w * h, total = (ax1 - ax0) * (ay1 - ay0) + (bx1 - bx0) * (by1 - by0) - shared, ratio = p.area / q.area;
  return ratio > 0.7 && ratio < 1.43 && shared / total > 0.7 ? shared / total : 0;
}

function addScenes(ambiences) {
  ambiences.forEach((ambience) => app.project.scenes.push(createScene(ambience)));
}

function copyEffects(from, to) {
  app.project.scenes.forEach((scene) => {
    const effect = scene.effects[from.id];
    if (effect) to.forEach((shape) => { scene.effects[shape.id] = structuredClone(effect); });
  });
}

function convertPhoto(keepEdits) {
  byId("reconvert").hidden = true;
  byId("hint").textContent = t("convert.working");
  /* Lets the browser show the message before the long computation. */
  setTimeout(() => {
    snapshot();
    const { project } = app, { settings } = project, image = getAnalysis();
    const previous = project.shapes, kept = keepEdits ? shapesToKeep() : [];
    const options = {
      colors: settings.colors, minShare: 3e-5 * 10 ** ((settings.minSize / 100) * 3),
      shadows: settings.shadows / 100, split: settings.split,
    };
    if (keepEdits) {
      const size = { width: image.width, height: image.height };
      options.keepMask = dilateMask(maskOfShapes(kept, size), image.width, image.height, 2);
      options.removedMask = maskOfShapes(project.removed, size);
    } else {
      project.removed = [];
    }
    const found = segmentImage(image, options, project.surface);
    project.shapes = [...found, ...kept];
    project.untracked = false;
    app.selection.clear();
    reuseEffects(previous.filter((shape) => !kept.includes(shape)), found);
    if (!project.scenes.length) addScenes(["bloom", "breathe", "neon"]);
    project.sceneIndex = clamp(project.sceneIndex, 0, project.scenes.length - 1);
    project.scenes.forEach(tidyScene);
    app.tool = "select";
    markChanged();
    refreshUi();
    if (!project.shapes.length) toast(t("convert.nothing"));
    else if (kept.length) {
      toast(t("convert.summary", { kept: t("convert.kept", { count: kept.length }), redone: t("convert.redone", { count: found.length }) }));
    } else announce(t("shapes.found", { count: project.shapes.length }));
  }, 30);
}

/* A shape found again at the same place gets its previous settings back. */
function reuseEffects(previous, found) {
  found.forEach((shape) => {
    let best = 0, source = null;
    previous.forEach((candidate) => {
      const score = similarity(shape, candidate);
      if (score > best) { best = score; source = candidate; }
    });
    if (!source) return;
    copyEffects(source, [shape]);
    app.project.scenes.forEach((scene) => { if (scene.effects[shape.id]) scene.effects[shape.id].custom = false; });
  });
}

function tidyScene(scene) {
  const { shapes } = app.project, ids = new Set(shapes.map((shape) => shape.id));
  Object.keys(scene.effects).forEach((id) => { if (!ids.has(id)) delete scene.effects[id]; });
  ensureEffects(scene);
  const effects = shapes.map((shape) => scene.effects[shape.id]), first = effects[0];
  if (first && effects.every((effect) => effect.order === first.order && effect.spread === first.spread)) {
    applyPhases(scene, shapes, first.order, first.spread);
  }
}

/* Before starting over, asks what to do with the work done by hand. */
function askBeforeConverting() {
  const { project } = app;
  const edited = project.shapes.filter((shape) => shape.edited).length;
  const tuned = project.shapes.filter((shape) => !shape.edited && isTuned(shape)).length;
  const removed = project.removed.length;
  if (!project.untracked && !edited && !tuned && !removed) { convertPhoto(false); return; }
  const items = [
    edited && t("reconvert.edited", { count: edited }),
    tuned && t("reconvert.tuned", { count: tuned }),
    removed && t("reconvert.removed", { count: removed }),
  ].filter(Boolean);
  byId("reconvert-text").textContent = project.untracked ? t("reconvert.untracked") : t("reconvert.question", { items: formatList(items) });
  byId("reconvert-keep").hidden = project.untracked;
  byId("reconvert").hidden = false;
  byId(project.untracked ? "reconvert-cancel" : "reconvert-keep").focus();
  byId("reconvert").scrollIntoView({ block: "nearest" });
}

/* ---------- retouching ---------- */

function averageColor(shapes) {
  let total = 0;
  const sum = [0, 0, 0];
  shapes.forEach((shape) => {
    const { area } = geometryOf(shape);
    total += area;
    shape.rgb.forEach((v, i) => { sum[i] += v * area; });
  });
  return sum.map((v) => Math.round(v / total));
}

function mergeSelection() {
  const shapes = selectedShapes();
  if (shapes.length < 2) { toast(t("merge.needTwo")); return; }
  const { project } = app, { width, height } = project.surface;
  const mask = closeMask(maskOfShapes(shapes), width, height, 4);
  const rings = regionsToShapes(mask, width, height, project.surface, { minRing: 30, smoothing: 2, tolerance: 0.8 })
    .flatMap((shape) => shape.rings);
  if (!rings.length) return;
  snapshot();
  const merged = { id: uid(), rings, rgb: averageColor(shapes), edited: true };
  copyEffects(shapes[0], [merged]);
  project.shapes[project.shapes.indexOf(shapes[0])] = merged;
  project.shapes = project.shapes.filter((shape) => shape === merged || !app.selection.has(shape.id));
  app.selection = new Set([merged.id]);
  markChanged();
  refreshUi();
}

function deleteSelection() {
  if (!app.selection.size) return;
  snapshot();
  const { project } = app;
  const removed = selectedShapes().map(({ id, rings, rgb }) => ({ id, rings, rgb }));
  project.removed = [...project.removed, ...removed].slice(-MAX_SHAPES);
  project.shapes = project.shapes.filter((shape) => !app.selection.has(shape.id));
  app.selection.clear();
  markChanged();
  refreshUi();
}

function selectSameColor() {
  const colors = selectedShapes().map((shape) => labOfColor(shape.rgb));
  if (!colors.length) { toast(t("select.needOne")); return; }
  app.project.shapes.forEach((shape) => {
    const [l, a, b] = labOfColor(shape.rgb);
    if (colors.some((c) => Math.hypot((c[0] - l) * 0.6, c[1] - a, c[2] - b) < 11)) app.selection.add(shape.id);
  });
  refreshUi();
}

function selectAllShapes() {
  app.project.shapes.forEach((shape) => app.selection.add(shape.id));
  refreshUi();
}

/* Cuts the selected shapes along a line, or the shape under the line. */
function cutShapes(line) {
  if (line.length < 2) return;
  const { project } = app, { width, height } = project.surface, minPart = 60;
  let targets = selectedShapes();
  if (!targets.length) targets = [shapeAt(line[line.length >> 1]) || shapeAt(line[0])].filter(Boolean);
  const eraseLine = (ctx) => {
    ctx.globalCompositeOperation = "destination-out";
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    line.forEach((p) => ctx.lineTo(...p));
    ctx.stroke();
  };
  const cuts = [];
  for (const shape of targets) {
    const whole = maskOfShapes([shape]), split = maskOfShapes([shape], { after: eraseLine });
    const partsBefore = findComponents(whole, whole, width, height).area.filter((area) => area > minPart).length;
    const regions = findComponents(split, split, width, height);
    const large = regions.area.map((area, i) => i > 0 && area > minPart);
    if (large.filter(Boolean).length <= partsBefore) continue;
    regions.ids.forEach((id, i) => { if (!large[id]) regions.ids[i] = 0; });
    const parts = regionsToShapes(regions.ids, width, height, project.surface, { minRing: 25, smoothing: 2, tolerance: 0.8 });
    parts.forEach((part) => { part.rgb = shape.rgb.slice(); part.edited = true; });
    cuts.push([shape, parts]);
  }
  if (!cuts.length) { toast(t("cut.mustCross")); return; }
  snapshot();
  app.selection.clear();
  for (const [shape, parts] of cuts) {
    copyEffects(shape, parts);
    project.shapes.splice(project.shapes.indexOf(shape), 1, ...parts);
    parts.forEach((part) => app.selection.add(part.id));
  }
  markChanged();
  refreshUi();
}

function addShape(shape) {
  shape.edited = true;
  snapshot();
  app.project.shapes.push(shape);
  app.project.scenes.forEach(ensureEffects);
  app.selection = new Set([shape.id]);
  markChanged();
  refreshUi();
}

function finishDrawing() {
  const points = stageState.draft;
  stageState.draft = null;
  if (!points || points.length < 3) return;
  let ring = points.map((p) => p.map((v) => roundTo(v, 1)));
  if (ring.length > 40) ring = simplifyRing(ring, 1, 1.2);
  if (Math.abs(ringArea(ring)) < 40) return;
  const shape = { id: uid(), rings: [ring], rgb: [128, 128, 128] };
  const { width, height } = app.project.surface, mask = maskOfShapes([shape]);
  const pixels = app.surface.getContext("2d").getImageData(0, 0, width, height).data, sum = [0, 0, 0];
  let count = 0;
  for (let i = 0; i < mask.length; i += 3) {
    if (!mask[i]) continue;
    count++;
    for (let c = 0; c < 3; c++) sum[c] += pixels[i * 4 + c];
  }
  if (count) shape.rgb = sum.map((v) => Math.round(v / count));
  addShape(shape);
}

/* Magic wand: outlines the area of similar colour around a point. */
function pickWithWand(point) {
  const image = getAnalysis(), { width: w, height: h, lab } = image, { surface } = app.project;
  const tolerance = Number(byId("wand-tolerance").value);
  const x = clamp(Math.floor((point[0] * w) / surface.width), 1, w - 2), y = clamp(Math.floor((point[1] * h) / surface.height), 1, h - 2);
  const color = [0, 0, 0];
  for (let dy = -1; dy < 2; dy++) for (let dx = -1; dx < 2; dx++) for (let c = 0; c < 3; c++) color[c] += lab[((y + dy) * w + x + dx) * 3 + c] / 9;
  const similar = new Uint8Array(w * h);
  for (let i = 0; i < similar.length; i++) {
    similar[i] = Math.hypot((lab[i * 3] - color[0]) * 0.7, lab[i * 3 + 1] - color[1], lab[i * 3 + 2] - color[2]) < tolerance ? 1 : 0;
  }
  const regions = findComponents(similar, similar, w, h), wanted = regions.ids[y * w + x];
  if (!wanted || regions.area[wanted] < 20) { toast(t("wand.nothing")); return; }
  const mask = closeMask(Uint8Array.from(regions.ids, (id) => (id === wanted ? 1 : 0)), w, h, 2);
  const parts = regionsToShapes(mask, w, h, surface, { rgb: image.rgb, minRing: 60, smoothing: 3, tolerance: 0.9 });
  if (parts.length) addShape({ ...parts[0], rings: parts.flatMap((part) => part.rings) });
}
