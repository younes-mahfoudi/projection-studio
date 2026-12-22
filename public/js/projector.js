"use strict";

/*
 * Where the result is shown: a separate window to drag onto the projector, or
 * full screen in this page. Both are used through the same small "view":
 * innerWidth, innerHeight, devicePixelRatio, closed, focus() and close().
 */

const projector = {
  view: null,
  canvas: null,
  note: null,      // help text shown for a few seconds
  solo: null,      // set when projecting inside this page
  wakeLock: null,
};

function keepScreenAwake(on) {
  if (!on) {
    projector.wakeLock?.release().catch(() => {});
    projector.wakeLock = null;
  } else if (navigator.wakeLock) {
    navigator.wakeLock.request("screen").then((lock) => { projector.wakeLock = lock; }).catch(() => {});
  }
}

function copyToProjector() {
  const { canvas, view } = projector, source = output.canvas;
  if (!canvas) return;
  if (canvas.width !== source.width || canvas.height !== source.height) {
    canvas.width = source.width;
    canvas.height = source.height;
  }
  const ctx = canvas.getContext("2d");
  ctx.drawImage(source, 0, 0);
  if (isCalibrating()) drawHandles(ctx, ([x, y]) => [x * source.width, y * source.height], view.devicePixelRatio || 1);
}

function forgetProjector() {
  projector.view = projector.canvas = projector.solo = projector.note = null;
  keepScreenAwake(false);
}

/* Adds the canvas and the help text, and lets the user drag the points there. */
function buildProjectorSurface(view, doc, host, text) {
  const canvas = doc.createElement("canvas");
  canvas.style.cssText = "position:fixed;inset:0;width:100%;height:100%;touch-action:none";
  const note = doc.createElement("div");
  note.textContent = text;
  note.style.cssText = "position:fixed;left:50%;bottom:6%;transform:translateX(-50%);max-width:92vw;padding:10px 18px;"
    + "border-radius:8px;font:18px 'Segoe UI',system-ui,sans-serif;color:#fff;background:#222;pointer-events:none";
  host.append(canvas, note);
  Object.assign(projector, { canvas, note });

  const toPoint = (event) => [event.clientX / view.innerWidth, event.clientY / view.innerHeight];
  let dragging = false;
  canvas.addEventListener("pointerdown", (event) => {
    if (!isCalibrating()) return;
    const handle = nearestHandle(toPoint(event), view.innerWidth, view.innerHeight, 60);
    if (handle === null) return;
    playback.handle = handle;
    dragging = true;
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", (event) => {
    canvas.style.cursor = isCalibrating() ? "crosshair" : "none";
    if (dragging) moveHandle(playback.handle, toPoint(event));
  });
  for (const type of ["pointerup", "pointercancel"]) canvas.addEventListener(type, () => { dragging = false; });
  output.meshDirty = true;
  keepScreenAwake(true);
  return note;
}

function handleProjectorKey(event, toggleFullscreen) {
  if (handleCalibrationKey(event)) return;
  const key = event.key.toLowerCase();
  if (key === "f") toggleFullscreen();
  else if (key === " ") { event.preventDefault(); goToNextScene(); }
  else if (key === "b" || key === "n") toggleBlack(); // "n" for "noir" in French
  else if (key === "c") { projector.note?.remove(); setCalibrating(!playback.calibrating); }
}

function toggleBlack() {
  playback.black = !playback.black;
  refreshUi();
}

/* ---------- separate window ---------- */

async function openProjectorWindow() {
  if (projector.view && !projector.view.closed) { projector.view.focus(); return; }
  const popup = window.open("about:blank", "projector", "popup,width=960,height=540");
  if (!popup) { toast(t("error.popup")); return; }
  attachProjectorWindow(popup);
  /* Chrome can place the window on the second screen when the user allows it. */
  try {
    if (!("getScreenDetails" in window)) return;
    const details = await window.getScreenDetails(), other = details.screens.find((screen) => screen !== details.currentScreen);
    if (!other) return;
    popup.moveTo(other.availLeft, other.availTop);
    popup.resizeTo(other.availWidth, other.availHeight);
  } catch { /* permission refused: the user drags the window */ }
}

function attachProjectorWindow(popup) {
  const doc = popup.document;
  projector.view = popup;
  doc.title = t("projector.windowTitle");
  doc.documentElement.lang = activeLocale;
  doc.documentElement.style.cssText = doc.body.style.cssText = "margin:0;height:100%;background:#000;overflow:hidden";
  doc.body.replaceChildren();
  const note = buildProjectorSurface(popup, doc, doc.body, t("projector.windowNote"));
  const toggleFullscreen = () => {
    if (doc.fullscreenElement) doc.exitFullscreen();
    else doc.documentElement.requestFullscreen().catch(() => {});
  };
  doc.addEventListener("dblclick", () => { if (!playback.calibrating || !doc.fullscreenElement) toggleFullscreen(); });
  doc.addEventListener("fullscreenchange", () => note.remove());
  doc.addEventListener("keydown", (event) => handleProjectorKey(event, toggleFullscreen));
  popup.setTimeout(() => note.remove(), 12000);
  popup.requestAnimationFrame(projectorLoop);
  refreshUi();
}

/* The projector window keeps its own rhythm: this page may be in the background. */
function projectorLoop() {
  const { view } = projector;
  if (!view || view.closed || projector.solo) return;
  safeTick();
  view.requestAnimationFrame(projectorLoop);
}

/* ---------- full screen in this page ---------- */

/* Without a keyboard, a tap on the screen shows this button for a moment. */
function addExitButton(host, view) {
  const button = document.createElement("button");
  let timer = 0;
  const show = () => {
    button.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => { button.hidden = true; }, 5000);
  };
  button.id = "solo-exit";
  button.textContent = t("projector.exit");
  button.onclick = () => view.close();
  host.append(button);
  host.addEventListener("pointerdown", show);
  show();
}

function projectHere() {
  if (projector.solo || !app.project) return;
  if (projector.view && !projector.view.closed) projector.view.close();
  const host = document.createElement("div");
  host.id = "solo";
  host.tabIndex = 0;
  document.body.append(host);

  const view = {
    closed: false,
    get innerWidth() { return window.innerWidth; },
    get innerHeight() { return window.innerHeight; },
    get devicePixelRatio() { return window.devicePixelRatio; },
    focus() { host.focus(); },
    close() {
      if (view.closed) return;
      view.closed = true;
      host.remove();
      forgetProjector();
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      resizeStage();
      refreshUi();
      stage.focus({ preventScroll: true });
    },
  };
  projector.view = projector.solo = view;
  const note = buildProjectorSurface(view, document, host, t("projector.soloNote"));
  setTimeout(() => note.remove(), 9000);

  if (usesTouch) addExitButton(host, view);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) view.close();
    else host.requestFullscreen?.().catch(() => { note.textContent = t("projector.fullscreenRefused"); });
  };
  host.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && projector.solo) view.close(); });
  host.addEventListener("dblclick", () => { if (!playback.calibrating) view.close(); });
  host.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Escape") view.close();
    else handleProjectorKey(event, toggleFullscreen);
  });
  host.focus();
  toggleFullscreen();
  refreshUi();
}
