"use strict";

/*
 * The built-in example: a framed flower, drawn here so that no picture has to
 * be shipped. Its "photo" shows the frame on a wall, seen slightly from the side.
 */

const EXAMPLE_SIZE = { width: 1000, height: 1540 };
const EXAMPLE_CENTER = [500, 590];
const EXAMPLE_PHOTO_CORNERS = [[372, 128], [1002, 166], [978, 1142], [398, 1112]];

/* A petal or a leaf: starts near `origin`, goes from `start` to `end`. */
function petalRing(origin, degrees, start, end, halfWidth) {
  const angle = (degrees / 360) * TAU, cos = Math.cos(angle), sin = Math.sin(angle), steps = 13, ring = [];
  const at = (u, side) => {
    const r = start + (end - start) * u, w = side * halfWidth * Math.sin(Math.PI * u ** 1.35) ** 0.8;
    return [origin[0] + cos * r - sin * w, origin[1] + sin * r + cos * w];
  };
  for (let i = 0; i <= steps; i++) ring.push(at(i / steps, 1));
  for (let i = steps - 1; i > 0; i--) ring.push(at(i / steps, -1));
  return ring;
}

const discRing = (x, y, r) => Array.from({ length: 14 }, (_, i) => [x + r * Math.cos((i / 14) * TAU), y + r * Math.sin((i / 14) * TAU)]);

/* Returns [rings, rgb] for each shape, from back to front. */
function exampleShapes() {
  const { width, height } = EXAMPLE_SIZE, [cx, cy] = EXAMPLE_CENTER, flower = [];
  const box = (x, y) => [[x, y], [width - x, y], [width - x, height - y], [x, height - y]];
  for (let i = 0; i < 10; i++) {
    const small = i % 2 === 1;
    flower.push([petalRing(EXAMPLE_CENTER, i * 36 - 90, 78, small ? 262 : 292, small ? 46 : 56), small ? [214, 150, 52] : [188, 74, 58]]);
  }
  flower.push([discRing(cx, cy, 25), [58, 104, 138]]);
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * TAU;
    flower.push([discRing(cx + 53 * Math.cos(angle), cy + 53 * Math.sin(angle), 13), [92, 146, 172]]);
  }
  flower.push([[[492, 900], [508, 900], [511, 1010], [516, 1120], [526, 1238], [506, 1238], [498, 1120], [494, 1010]], [74, 112, 78]]);
  flower.push([petalRing([524, 1100], -34, 8, 230, 44), [98, 140, 88]]);
  flower.push([petalRing([484, 1150], -146, 8, 230, 44), [98, 140, 88]]);
  const frame = box(0, 0), mat = box(38, 38), paper = box(178, 236);
  return [
    [[frame, mat], [176, 142, 92]],
    [[mat, paper], [38, 62, 82]],
    [[paper, ...flower.map(([ring]) => ring)], [232, 226, 212]],
    ...flower.map(([ring, rgb]) => [[ring], rgb]),
  ];
}

function paintExamplePhoto(shapes) {
  const canvas = createCanvas(1400, 1270), ctx = canvas.getContext("2d");
  const toPhoto = homography(rectCorners(EXAMPLE_SIZE.width, EXAMPLE_SIZE.height), EXAMPLE_PHOTO_CORNERS);
  const trace = (rings) => {
    ctx.beginPath();
    rings.forEach((ring) => {
      ring.forEach((p, i) => (i ? ctx.lineTo(...toPhoto(...p)) : ctx.moveTo(...toPhoto(...p))));
      ctx.closePath();
    });
  };
  const gradient = (from, to, stops) => {
    const result = ctx.createLinearGradient(...from, ...to);
    stops.forEach(([at, color]) => result.addColorStop(at, color));
    return result;
  };
  const outline = [shapes[0][0][0]];
  ctx.fillStyle = gradient([0, 0], [1400, 1270], [[0, "#d9d3c8"], [1, "#a89f92"]]);
  ctx.fillRect(0, 0, 1400, 1270);
  ctx.save();
  Object.assign(ctx, { shadowColor: "rgba(40,30,20,.5)", shadowBlur: 46, shadowOffsetX: 26, shadowOffsetY: 34, fillStyle: "#b08e5c" });
  trace(outline);
  ctx.fill();
  ctx.restore();
  shapes.forEach(([rings, rgb]) => {
    ctx.fillStyle = `rgb(${rgb.join()})`;
    trace(rings);
    ctx.fill("evenodd");
  });
  ctx.fillStyle = gradient([300, 100], [1050, 1150], [[0, "rgba(255,248,232,.16)"], [0.5, "rgba(255,248,232,0)"], [1, "rgba(20,12,8,.2)"]]);
  trace(outline);
  ctx.fill();
  return canvas;
}

async function openExample() {
  await saveNow();
  const shapes = exampleShapes(), canvas = paintExamplePhoto(shapes), project = createProject();
  project.name = t("example.name");
  project.photo = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  project.corners = EXAMPLE_PHOTO_CORNERS.map((p) => p.slice());
  app.project = project;
  app.photo = canvas;
  startSession();
  straightenPhoto(true);
  const kx = project.surface.width / EXAMPLE_SIZE.width, ky = project.surface.height / EXAMPLE_SIZE.height;
  const place = ([x, y]) => [roundTo(x * kx, 1), roundTo(y * ky, 1)];
  project.shapes = shapes.map(([rings, rgb]) => ({ id: uid(), rings: rings.map((ring) => ring.map(place)), rgb, edited: true }));
  project.center = place(EXAMPLE_CENTER);
  addScenes(["bloom", "breathe", "veins", "turning", "neon", "sparkles"]);
  project.scenes.forEach(ensureEffects);
  project.places = [createPlace()];
  setStep(3);
  markChanged();
}
