"use strict";

/*
 * From shapes to projector: the light is painted flat on a canvas, then WebGL
 * bends that canvas so that it lands on the real surface.
 */

const MESH_CELLS = 48;
const MAX_OUTPUT = [3840, 2400];
const IDLE_OUTPUT = [1280, 720]; // preview size while no projector is open

const lightCanvas = createCanvas(16, 16), lightCtx = lightCanvas.getContext("2d");

const playback = {
  time: 4, lastTick: 0, sceneElapsed: 0,
  fade: 0,            // 0 to 1, used when the scene changes
  nextScene: null,    // index of the scene we are fading to
  black: false,
  calibrating: false,
  handle: 0,          // active calibration point
};

const output = { canvas: createCanvas(...IDLE_OUTPUT), gl: null, isWebgl2: false, ready: false, meshDirty: true, textureSize: "" };
{
  const options = { antialias: true, preserveDrawingBuffer: true, alpha: false };
  const webgl2 = output.canvas.getContext("webgl2", options);
  output.isWebgl2 = Boolean(webgl2);
  output.gl = webgl2 || output.canvas.getContext("webgl", options);
}

const isCalibrating = () => app.step === 4 && playback.calibrating;

function resizeLightCanvas(width, height) {
  lightCanvas.width = width;
  lightCanvas.height = height;
  output.textureSize = "";
}

/* ---------- flat light ---------- */

function drawLight() {
  const ctx = lightCtx, { project } = app, { width, height } = project.surface;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, width, height);
  if (isCalibrating()) { drawCalibrationPattern(ctx, width, height); return; }
  const scene = currentScene();
  if (!scene) return;

  for (const shape of project.shapes) {
    const effect = scene.effects[shape.id];
    if (!effect) continue;
    ctx.fillStyle = "#000";
    ctx.fill(geometryOf(shape).path, "evenodd");
    paintShape(ctx, shape, effect, playback.time);
  }
  if (project.settings.inset > 0) {
    ctx.lineWidth = project.settings.inset * 2;
    ctx.strokeStyle = "#000";
    ctx.lineJoin = "round";
    for (const shape of project.shapes) ctx.stroke(geometryOf(shape).path);
  }
  ctx.globalCompositeOperation = "lighter";
  for (const shape of project.shapes) {
    const effect = scene.effects[shape.id];
    if (effect?.type === "outline") paintOutline(ctx, shape, effect, playback.time);
  }
  ctx.globalCompositeOperation = "source-over";

  const level = playback.black && app.step === 4 ? 0 : playback.fade * project.settings.brightness;
  if (level < 1) {
    ctx.fillStyle = `rgba(0,0,0,${1 - level})`;
    ctx.fillRect(0, 0, width, height);
  }
}

function drawCalibrationPattern(ctx, width, height) {
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#fff";
  ctx.strokeRect(2, 2, width - 4, height - 4);
  app.project.shapes.forEach((shape) => {
    ctx.strokeStyle = isPale(shape) ? "#ffffff" : "#ff5a7a";
    ctx.stroke(geometryOf(shape).path);
  });
  const { grid } = currentPlace();
  ctx.strokeStyle = "#ffb52e88";
  for (let i = 1; i < grid - 1; i++) {
    const x = (width * i) / (grid - 1), y = (height * i) / (grid - 1);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
}

/* ---------- where a point of the surface lands in the projector image ---------- */

const catmullRom = (a, b, c, d, x) => b + 0.5 * x * (c - a + x * (2 * a - 5 * b + 4 * c - d + x * (3 * (b - c) + d - a)));

/* Smooth interpolation of the small offsets stored on the calibration grid. */
function offsetAt(place, u, v, axis) {
  const { grid, offsets } = place;
  if (grid < 3) return 0;
  const at = (i, j) => offsets[clamp(j, 0, grid - 1) * grid + clamp(i, 0, grid - 1)][axis];
  const x = u * (grid - 1), y = v * (grid - 1), i = Math.min(grid - 2, Math.floor(x)), j = Math.min(grid - 2, Math.floor(y));
  const row = (r) => catmullRom(at(i - 1, r), at(i, r), at(i + 1, r), at(i + 2, r), x - i);
  return catmullRom(row(j - 1), row(j), row(j + 1), row(j + 2), y - j);
}

function warpPoint(u, v, transform = homography(UNIT_SQUARE, currentPlace().corners)) {
  const place = currentPlace(), [x, y] = transform(u, v);
  return [x + offsetAt(place, u, v, 0), y + offsetAt(place, u, v, 1)];
}

/* ---------- WebGL ---------- */

const VERTEX_SHADER = `
  attribute vec4 point;
  varying vec2 uv;
  void main() {
    uv = point.zw;
    gl_Position = vec4(point.x * 2. - 1., 1. - point.y * 2., 0., 1.);
  }`;
const FRAGMENT_SHADER = `
  precision mediump float;
  varying vec2 uv;
  uniform sampler2D light;
  void main() { gl_FragColor = vec4(texture2D(light, uv, -.6).rgb, 1.); }`;

function prepareWebgl() {
  const { gl } = output, program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX_SHADER], [gl.FRAGMENT_SHADER, FRAGMENT_SHADER]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.useProgram(program);

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  const location = gl.getAttribLocation(program, "point");
  gl.enableVertexAttribArray(location);
  gl.vertexAttribPointer(location, 4, gl.FLOAT, false, 0, 0);

  const indices = [], row = MESH_CELLS + 1;
  for (let j = 0; j < MESH_CELLS; j++) {
    for (let i = 0; i < MESH_CELLS; i++) {
      const a = j * row + i;
      indices.push(a, a + 1, a + row, a + 1, a + row + 1, a + row);
    }
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);

  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, output.isWebgl2 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  output.ready = true;
}

function updateMesh(gl) {
  const transform = homography(UNIT_SQUARE, currentPlace().corners);
  const vertices = new Float32Array((MESH_CELLS + 1) ** 2 * 4);
  let k = 0;
  for (let j = 0; j <= MESH_CELLS; j++) {
    for (let i = 0; i <= MESH_CELLS; i++) {
      const u = i / MESH_CELLS, v = j / MESH_CELLS, [x, y] = warpPoint(u, v, transform);
      vertices[k++] = x;
      vertices[k++] = y;
      vertices[k++] = u;
      vertices[k++] = v;
    }
  }
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW);
  output.meshDirty = false;
}

function renderOutput() {
  const { gl, canvas } = output, view = projector.view;
  if (!gl) return;
  if (!output.ready) prepareWebgl();
  let [width, height] = IDLE_OUTPUT;
  if (view) {
    const ratio = view.devicePixelRatio || 1;
    width = Math.min(MAX_OUTPUT[0], Math.round(view.innerWidth * ratio));
    height = Math.min(MAX_OUTPUT[1], Math.round(view.innerHeight * ratio));
  }
  if (width > 0 && height > 0 && (canvas.width !== width || canvas.height !== height)) {
    canvas.width = width;
    canvas.height = height;
    if (app.step === 4) fitView();
  }
  gl.viewport(0, 0, canvas.width, canvas.height);
  if (output.meshDirty) updateMesh(gl);

  const size = `${lightCanvas.width}x${lightCanvas.height}`;
  if (size !== output.textureSize) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, lightCanvas);
    output.textureSize = size;
  } else {
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGB, gl.UNSIGNED_BYTE, lightCanvas);
  }
  if (output.isWebgl2) gl.generateMipmap(gl.TEXTURE_2D);
  gl.clearColor(0, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawElements(gl.TRIANGLES, MESH_CELLS * MESH_CELLS * 6, gl.UNSIGNED_SHORT, 0);
  if (view) copyToProjector();
}

/* ---------- calibration points ---------- */

function calibrationHandles() {
  const { grid, corners } = currentPlace(), transform = homography(UNIT_SQUARE, corners), handles = [];
  for (let j = 0; j < grid; j++) for (let i = 0; i < grid; i++) handles.push(warpPoint(i / (grid - 1), j / (grid - 1), transform));
  return handles;
}

function drawHandles(ctx, toCanvas, scale) {
  calibrationHandles().forEach((handle, i) => {
    const [x, y] = toCanvas(handle), active = i === playback.handle, arm = 5 * scale;
    ctx.lineWidth = (active ? 2.5 : 1.5) * scale;
    ctx.strokeStyle = active ? "#3dff8b" : "#fff";
    ctx.beginPath();
    ctx.arc(x, y, (active ? 14 : 8) * scale, 0, TAU);
    ctx.moveTo(x - arm, y);
    ctx.lineTo(x + arm, y);
    ctx.moveTo(x, y - arm);
    ctx.lineTo(x, y + arm);
    ctx.stroke();
  });
}

function nearestHandle(point, width, height, maxDistance) {
  let best = null, min = maxDistance;
  calibrationHandles().forEach(([x, y], i) => {
    const d = Math.hypot((x - point[0]) * width, (y - point[1]) * height);
    if (d < min) { min = d; best = i; }
  });
  return best;
}

/* The 4 corners set the perspective. The other points only store an offset. */
function moveHandle(index, point) {
  const place = currentPlace(), { grid } = place, last = grid - 1;
  const corner = [0, last, grid * grid - 1, grid * last].indexOf(index);
  snapshot(`handle-${index}`);
  if (corner >= 0) {
    const corners = place.corners.map((c, i) => (i === corner ? point : c.slice()));
    if (isConvex(corners)) place.corners = corners;
  } else {
    const [x, y] = homography(UNIT_SQUARE, place.corners)((index % grid) / last, Math.floor(index / grid) / last);
    place.offsets[index] = [point[0] - x, point[1] - y];
  }
  output.meshDirty = true;
  markChanged();
}

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/* Returns true when the key was used by the calibration. */
function handleCalibrationKey(event) {
  if (!isCalibrating()) return false;
  const arrow = ARROWS[event.key], count = currentPlace().grid ** 2;
  if (arrow) {
    const step = event.shiftKey ? 10 : 0.5, [x, y] = calibrationHandles()[playback.handle];
    moveHandle(playback.handle, [x + (arrow[0] * step) / output.canvas.width, y + (arrow[1] * step) / output.canvas.height]);
  } else if (event.key === "Tab") {
    playback.handle = (playback.handle + (event.shiftKey ? count - 1 : 1)) % count;
    announce(t("calibration.point", { number: playback.handle + 1, total: count }));
  } else if (event.key === "Enter") {
    setCalibrating(false);
  } else {
    return false;
  }
  event.preventDefault();
  return true;
}

function setCalibrating(on) {
  playback.calibrating = on;
  playback.handle = 0;
  refreshUi();
}

/* Changes the number of points while keeping the current deformation. */
function setCalibrationGrid(grid) {
  const place = currentPlace(), offsets = [];
  for (let j = 0; j < grid; j++) {
    for (let i = 0; i < grid; i++) {
      const u = i / (grid - 1), v = j / (grid - 1);
      offsets.push([offsetAt(place, u, v, 0), offsetAt(place, u, v, 1)]);
    }
  }
  Object.assign(place, { grid, offsets });
  output.meshDirty = true;
}

/* ---------- scenes in time ---------- */

function goToNextScene() {
  const { scenes, sceneIndex } = app.project;
  if (scenes.length > 1) playback.nextScene = (sceneIndex + 1) % scenes.length;
}

function advancePlayback(seconds) {
  const { project } = app;
  playback.time += seconds;
  playback.sceneElapsed += seconds;
  if (playback.nextScene === null) {
    playback.fade = Math.min(1, playback.fade + seconds * 1.4);
  } else {
    playback.fade -= seconds * 2;
    if (playback.fade <= 0) {
      project.sceneIndex = playback.nextScene;
      Object.assign(playback, { fade: 0, nextScene: null, sceneElapsed: 0 });
      markChanged();
      refreshUi();
    }
  }
  const { autoplay, sceneDuration } = project.settings;
  if (autoplay && app.step === 4 && !playback.calibrating && playback.nextScene === null && playback.sceneElapsed > sceneDuration) goToNextScene();
}
