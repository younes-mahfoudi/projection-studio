"use strict";

/* Start-up and main loop. Loaded last. */

const MIN_FRAME_TIME = 11; // the page and the projector window both call tick()
let errorReported = false;

function tick() {
  const now = performance.now();
  if (now - playback.lastTick < MIN_FRAME_TIME) return;
  const seconds = Math.min(0.1, (now - playback.lastTick) / 1000);
  playback.lastTick = now;
  if (projector.view?.closed) { forgetProjector(); refreshUi(); }
  if (app.project && app.photo) {
    const projecting = app.step === 4 || Boolean(projector.view);
    if (app.project.scenes.length) advancePlayback(seconds);
    if (app.step >= 3 || projecting) drawLight();
    if (projecting) renderOutput();
    if (app.step === 3 && !projector.solo) updateThumbnails(now);
  }
  if (!projector.solo) drawStage();
}

/* One faulty frame must not stop the show. */
function safeTick() {
  try {
    tick();
  } catch (error) {
    if (!errorReported) console.error(error);
    errorReported = true;
  }
}

function pageLoop() {
  safeTick();
  requestAnimationFrame(pageLoop);
}

async function reopenLastProject() {
  try {
    database = await openDatabase();
    const id = readStorage(LAST_PROJECT_KEY), project = id && await inStore("readonly", (store) => store.get(id));
    if (project && !app.project) await openProject(project);
  } catch (error) {
    console.warn("Local storage is not available", error);
  }
}

function start() {
  setLocale(detectLocale());
  bindPanels();
  bindStage();
  bindStorage();
  translateDocument();
  new ResizeObserver(resizeStage).observe(byId("workspace"));
  resizeStage();
  refreshUi();
  requestAnimationFrame(pageLoop);
  if (!output.gl) toast(t("error.webgl"));
  addEventListener("beforeunload", () => { if (projector.view && !projector.view.closed) projector.view.close(); });
  return reopenLastProject();
}

const started = start();
