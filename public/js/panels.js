"use strict";

/* The header and the side panel: what they show and what their controls do. */

const all = (selector) => [...document.querySelectorAll(selector)];
const setPressed = (selector, test) => all(selector).forEach((el) => el.setAttribute("aria-pressed", Boolean(test(el))));

/* ---------- messages ---------- */

let toastTimer = 0, announceTimer = 0;

function toast(message) {
  byId("toast").textContent = message;
  byId("toast").classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => byId("toast").classList.remove("visible"), 3800);
}

/* For screen readers only. Emptied first, so that a repeated message is read. */
function announce(message) {
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => {
    byId("live-region").textContent = "";
    setTimeout(() => { byId("live-region").textContent = message; }, 40);
  }, 250);
}

/* Small question with a text field. Resolves to null when cancelled. */
function askForText(title, value) {
  return new Promise((resolve) => {
    const dialog = byId("prompt-dialog"), input = byId("prompt-input");
    byId("prompt-title").textContent = title;
    input.value = value;
    dialog.returnValue = "cancel";
    dialog.onclose = () => resolve(dialog.returnValue === "ok" ? input.value.trim().slice(0, 30) || null : null);
    dialog.showModal();
    input.select();
  });
}

/* ---------- settings shared by several shapes ---------- */

function settingValues(field) {
  const scene = currentScene();
  const values = targetShapes().map((shape) => scene.effects[shape.id]).filter(Boolean).map((effect) => effect[field]);
  return { values, same: values.every((v) => v === values[0]), min: Math.min(...values), max: Math.max(...values) };
}

/* "30 to 100" when the shapes differ, "80" when they agree. */
function describeRange({ min, max }, scale = 1, digits = 0) {
  const from = roundTo(min * scale, digits), to = roundTo(max * scale, digits);
  return from === to ? t("range.single", { value: to }) : t("range.several", { from, to });
}

function markTuned() {
  if (app.selection.size) targetShapes().forEach((shape) => { currentScene().effects[shape.id].custom = true; });
}

/* Runs a change on the effects of the scene, with history, saving and display. */
function changeEffects(change, historyKey) {
  snapshot(historyKey);
  change(currentScene(), targetShapes());
  markTuned();
  markChanged();
  refreshUi();
}

const setEffectFields = (fields, historyKey) => changeEffects((scene, shapes) => {
  shapes.forEach((shape) => Object.assign(scene.effects[shape.id], fields));
}, historyKey);

/* ---------- display ---------- */

function refreshUi() {
  const ready = Boolean(app.project && app.photo);
  byId("welcome").hidden = ready;
  byId("hint").hidden = byId("zoom").hidden = !ready;
  byId("preview-modes").hidden = !ready || app.step !== 3;
  all("aside section").forEach((section) => { section.hidden = Number(section.dataset.panel) !== app.step; });
  all("#steps button").forEach((button) => {
    if (Number(button.dataset.step) === app.step) button.setAttribute("aria-current", "step");
    else button.removeAttribute("aria-current");
  });
  byId("undo").disabled = !undoStack.length;
  byId("redo").disabled = !redoStack.length;
  byId("save-status").textContent = saveStatus ? t(`save.${saveStatus}`) : "";
  byId("project-name").placeholder = t("project.untitled");
  byId("use-whole-photo").disabled = byId("to-shapes").disabled = !ready;
  all("#corner-buttons button").forEach((button) => { button.disabled = !ready; });
  if (document.activeElement !== byId("project-name")) byId("project-name").value = app.project?.name || "";
  if (!ready) return;

  byId("to-shapes").textContent = t(app.project.shapes.length ? "photo.seeShapes" : "photo.convert");
  byId("hint").textContent = t(app.step === 2 ? `hint.tool.${app.tool}` : isCalibrating() ? "hint.calibration" : `hint.step${app.step}`);
  stage.setAttribute("aria-label", app.step === 2 || app.step === 3
    ? t("stage.shapes", { count: app.project.shapes.length }) : t(`stage.step${app.step}`));
  refreshZoomLabel();
  refreshShapesPanel();
  refreshShapeLists();
  refreshSceneButtons();
  refreshAnimationPanel();
  refreshProjectionPanel();
}

function refreshZoomLabel() {
  byId("zoom").textContent = t("unit.percent", { value: Math.round((app.view.scale / (app.view.fit || 1)) * 100) });
}

let announcedSelection = 0;

function refreshShapesPanel() {
  const { settings, shapes } = app.project, count = app.selection.size;
  const label = count ? t("selection.count", { count }) : t("selection.none");
  byId("shape-count").textContent = t("shapes.found", { count: shapes.length });
  for (const name of ["colors", "minSize", "shadows", "split"]) {
    byId(name).value = settings[name];
    byId(`${name}-value`).textContent = name === "shadows" ? t("unit.percent", { value: settings[name] }) : settings[name];
  }
  byId("wand-tolerance-value").textContent = byId("wand-tolerance").value;
  byId("wand-options").hidden = app.tool !== "wand";
  setPressed("#tools button", (button) => button.dataset.tool === app.tool);
  byId("selection-title").textContent = label;
  byId("merge").disabled = count < 2;
  byId("delete").disabled = byId("same-color").disabled = !count;
  if (count !== announcedSelection) announce(label);
  announcedSelection = count;
}

function refreshSceneButtons() {
  const { scenes, sceneIndex } = app.project;
  all(".scenes").forEach((container) => {
    if (container.children.length !== scenes.length) {
      container.replaceChildren(...scenes.map((_, index) => {
        const button = document.createElement("button");
        button.append(document.createElement("span"), document.createElement("small"));
        button.onclick = () => selectScene(index);
        return button;
      }));
    }
    scenes.forEach((scene, index) => {
      const button = container.children[index], ambience = ambienceOf(scene);
      button.children[0].textContent = sceneName(scene);
      button.children[1].textContent = ambience ? t(`ambience.${ambience}`) : "";
      button.setAttribute("aria-pressed", index === (playback.nextScene ?? sceneIndex));
    });
  });
  byId("scene-delete").disabled = scenes.length < 2;
}

function selectScene(index) {
  if (index !== app.project.sceneIndex) {
    if (app.step === 4) playback.nextScene = index; // fades on the projector
    else { app.project.sceneIndex = index; playback.time = 2; markChanged(); }
  }
  refreshUi();
}

/* Replaces the options only when they change, so that an open list stays open. */
function fillSelect(select, options, value) {
  const signature = JSON.stringify(options);
  if (select.dataset.signature !== signature) {
    select.replaceChildren(...options.map(([key, label]) => new Option(label, key)));
    if (options[0]?.[0] === "") select.options[0].hidden = true;
    select.dataset.signature = signature;
  }
  select.value = value;
}

function refreshAnimationPanel() {
  const { project } = app, scene = currentScene(), count = app.selection.size, targets = targetShapes();
  byId("target-title").textContent = count ? t("selection.count", { count }) : t("target.all");
  byId("target-help").textContent = t(count ? "target.selectionHelp" : "target.allHelp");
  byId("target-actions").hidden = !count;
  setPressed("#preview-modes button", (button) => button.dataset.preview === app.previewMode);
  const first = scene && targets.length ? scene.effects[targets[0].id] : null;
  if (!first) return;

  const type = settingValues("type"), oneType = type.same ? first.type : "";
  const palette = settingValues("palette"), origin = settingValues("origin"), order = settingValues("order");
  const media = settingValues("media"), fit = settingValues("fit"), speed = settingValues("speed"), intensity = settingValues("intensity");
  const ambience = ambienceOf(scene, targets), several = t("several.settings");
  const choices = (prefix, ids) => ids.map((id) => [id, t(`${prefix}.${id}`)]);

  setPressed("#ambiences button", (button) => button.dataset.ambience === ambience);
  fillSelect(byId("palette"), [["", t("palette.custom")], ...choices("palette", Object.keys(PALETTES))], palette.same ? first.palette : "");
  byId("speed").value = speed.max;
  byId("speed-value").textContent = t("unit.times", { value: describeRange(speed, 1, 2) });
  byId("intensity").value = intensity.max;
  byId("intensity-value").textContent = t("unit.percent", { value: describeRange(intensity, 100) });

  byId("media-options").hidden = oneType !== "media";
  fillSelect(byId("media-file"), [["", t("several.files")], ...project.media.map(({ id, name }) => [id, name])], media.same ? first.media : "");
  fillSelect(byId("media-fit"), [["", several], ...choices("fit", ["surface", "shape"])], fit.same ? first.fit : "");

  fillSelect(byId("effect-type"), [["", t("several.effects")], ...choices("effect", EFFECT_TYPES)], oneType);
  refreshColorInputs(first, EFFECTS_WITHOUT_COLOR.has(oneType));
  fillSelect(byId("origin"), [["", several], ...choices("origin", ["self", "center"])], origin.same ? first.origin : "");
  byId("origin").disabled = Boolean(oneType) && !EFFECTS_WITH_ORIGIN.has(oneType);
  byId("angle-option").hidden = oneType !== "sweep";
  byId("angle").value = first.angle;
  byId("angle-value").textContent = t("unit.degrees", { value: describeRange(settingValues("angle")) });
  fillSelect(byId("order"), [["", several], ...choices("order", ["none", ...Object.keys(SORT_KEYS)])], order.same ? first.order : "");
  const spread = settingValues("spread");
  byId("spread").value = spread.max;
  byId("spread").disabled = !order.same || first.order === "none";
  byId("spread-value").textContent = t("unit.percent", { value: describeRange(spread, 100) });
}

/* When the shapes have different colours, the swatch shows them as stripes. */
function refreshColorInputs(first, disabled) {
  let mixed = false;
  for (const field of ["colorA", "colorB"]) {
    const input = byId(field), colors = [...new Set(settingValues(field).values)].slice(0, 6), several = colors.length > 1;
    input.value = first[field];
    input.disabled = disabled;
    input.classList.toggle("mixed", several);
    if (!several) continue;
    mixed = true;
    const stripes = colors.map((color, i) => `${color} ${(i / colors.length) * 100}% ${((i + 1) / colors.length) * 100}%`);
    input.style.setProperty("--stripes", `linear-gradient(90deg, ${stripes.join()})`);
  }
  byId("mixed-colors-help").hidden = !mixed;
}

function refreshProjectionPanel() {
  const { settings, places, placeIndex } = app.project, open = Boolean(projector.view);
  byId("open-projector").textContent = t(open ? "projector.focus" : "projector.open");
  byId("projector-help").textContent = t(open ? "projector.openHelp" : "projector.closedHelp");
  byId("calibrate").textContent = t(playback.calibrating ? "calibration.hide" : "calibration.show");
  byId("calibrate").setAttribute("aria-pressed", playback.calibrating);
  byId("calibration-grid").value = currentPlace().grid;
  fillSelect(byId("place"), places.map((place, index) => [String(index), placeName(place)]), String(placeIndex));
  byId("place-delete").disabled = places.length < 2;
  byId("autoplay").checked = settings.autoplay;
  byId("sceneDuration").value = settings.sceneDuration;
  byId("sceneDuration-value").textContent = t("unit.seconds", { value: settings.sceneDuration });
  byId("brightness").value = settings.brightness;
  byId("brightness-value").textContent = t("unit.percent", { value: Math.round(settings.brightness * 100) });
  byId("inset").value = settings.inset;
  byId("inset-value").textContent = t("range.single", { value: settings.inset });
  byId("black").setAttribute("aria-pressed", playback.black);
}

/* ---------- steps ---------- */

function setStep(step, moveFocus = false) {
  if (step > 1 && !app.photo) { toast(t("photo.needed")); return; }
  finishCornerMove();
  byId("reconvert").hidden = true;
  Object.assign(stageState, { draft: null, drag: null, vertex: null });
  app.hovered = null;
  if (step !== 4) playback.calibrating = false;
  const previous = app.step, empty = !app.project?.shapes.length;
  app.step = step;
  if (step === 2 && empty && previous !== 2) convertPhoto(false);
  if (step > 2 && empty) { toast(t("shapes.needed")); app.step = 2; }
  if (app.step === 3) playback.fade = 1;
  refreshUi();
  fitView(); // after the help text has changed
  refreshZoomLabel();
  if (!moveFocus) return;
  document.querySelector("aside").scrollTop = 0;
  document.querySelector("aside section:not([hidden]) h2").focus({ preventScroll: true });
}

/* ---------- list of shapes, the keyboard way to select them ---------- */

let listIndex = 0;

function colorName(rgb) {
  const [h, s, l] = rgbToHsl(...rgb);
  if (l < 0.1) return t("color.black");
  if (s < 0.12) return t(l > 0.85 ? "color.white" : l > 0.55 ? "color.lightGrey" : l > 0.28 ? "color.grey" : "color.darkGrey");
  const name = h < 15 || h >= 345 ? "red" : h < 40 ? (l < 0.4 ? "brown" : "orange") : h < 68 ? "yellow" : h < 165 ? "green"
    : h < 195 ? "turquoise" : h < 255 ? "blue" : h < 290 ? "purple" : "pink";
  const color = t(`color.${name}`);
  return l < 0.3 ? t("color.dark", { color }) : l > 0.72 ? t("color.light", { color }) : color;
}

function describeShape(shape, index) {
  const [x, y] = geometryOf(shape).center, { width, height } = app.project.surface;
  const third = (v) => clamp(Math.floor(v * 3), 0, 2);
  const position = `${["top", "middle", "bottom"][third(y / height)]}.${["left", "center", "right"][third(x / width)]}`;
  const color = colorName(shape.rgb), name = isFrame(shape) ? t("shape.frame", { color }) : color;
  return t("shape.listItem", { number: index + 1, name: capitalize(name), position: t(`position.${position}`) });
}

function refreshShapeLists() {
  const { shapes } = app.project;
  listIndex = clamp(listIndex, 0, Math.max(0, shapes.length - 1));
  all("section:not([hidden]) .shape-picker[open] .shape-list").forEach((list) => {
    const signature = [activeLocale, ...shapes.map((shape) => shape.id)].join();
    if (list.dataset.signature !== signature) {
      list.dataset.signature = signature;
      list.replaceChildren(...shapes.map((shape, index) => createListItem(list, shape, index)));
    }
    [...list.children].forEach((item, index) => {
      item.setAttribute("aria-selected", app.selection.has(shapes[index].id));
      item.classList.toggle("active", index === listIndex);
    });
    list.setAttribute("aria-activedescendant", list.children[listIndex]?.id || "");
  });
}

function createListItem(list, shape, index) {
  const item = document.createElement("div"), swatch = document.createElement("i");
  item.id = `shape-${app.step}-${shape.id}`;
  item.setAttribute("role", "option");
  swatch.style.background = `rgb(${shape.rgb.join()})`;
  item.append(swatch, describeShape(shape, index));
  item.onmousedown = (event) => {
    event.preventDefault();
    list.focus();
    pickInList(index, usesTouch || event.shiftKey || event.ctrlKey);
  };
  item.onmouseenter = () => { app.hovered = shape; };
  return item;
}

function pickInList(index, add) {
  const shape = app.project.shapes[index];
  if (!shape) return;
  listIndex = index;
  toggleSelection(shape, add);
  stageState.vertex = null;
  refreshUi();
}

function onListKey(event) {
  const list = event.currentTarget, last = app.project.shapes.length - 1;
  const target = {
    ArrowDown: listIndex + 1, ArrowUp: listIndex - 1, PageDown: listIndex + 8, PageUp: listIndex - 8, Home: 0, End: last,
  }[event.key];
  if (target !== undefined) {
    listIndex = clamp(target, 0, Math.max(0, last));
    app.hovered = app.project.shapes[listIndex];
    refreshShapeLists();
    list.children[listIndex]?.scrollIntoView({ block: "nearest" });
  } else if (event.key === " ") pickInList(listIndex, true);
  else if (event.key === "Enter") pickInList(listIndex, false);
  else return;
  event.preventDefault();
  event.stopPropagation();
}

/* ---------- controls ---------- */

function bindHeader() {
  all("#steps button").forEach((button) => { button.onclick = () => setStep(Number(button.dataset.step)); });
  byId("undo").onclick = undo;
  byId("redo").onclick = redo;
  byId("project-name").oninput = (event) => {
    if (!app.project) return;
    app.project.name = event.target.value.slice(0, 40);
    markChanged();
  };
  const language = byId("language");
  language.replaceChildren(...Object.entries(locales).map(([code, { name }]) => new Option(name, code)));
  language.value = activeLocale;
  language.onchange = () => {
    setLocale(language.value);
    writeStorage(LOCALE_STORAGE_KEY, language.value);
    translateDocument();
    refreshUi();
  };
}

function bindPhotoPanel() {
  const choosePhoto = () => byId("photo-input").click();
  byId("welcome-photo").onclick = choosePhoto;
  byId("choose-photo").onclick = choosePhoto;
  byId("welcome-example").onclick = openExample;
  byId("photo-input").onchange = (event) => {
    const [file] = event.target.files;
    event.target.value = "";
    if (file) loadPhoto(file);
  };
  all("#corner-buttons button").forEach((button) => {
    const index = Number(button.dataset.corner);
    button.onfocus = () => { stageState.corner = index; };
    button.onblur = () => { finishCornerMove(); stageState.corner = -1; };
    button.onclick = () => button.focus(); // Safari does not focus a clicked button
    button.onkeydown = (event) => onCornerKey(event, index);
  });
  byId("use-whole-photo").onclick = () => {
    finishCornerMove();
    snapshot();
    app.project.corners = rectCorners(app.photo.width, app.photo.height);
    straightenPhoto();
    markChanged();
    refreshUi();
  };
  byId("to-shapes").onclick = () => setStep(2, true);
}

function bindShapesPanel() {
  for (const name of ["colors", "minSize", "shadows", "split"]) {
    byId(name).oninput = (event) => { app.project.settings[name] = Number(event.target.value); refreshUi(); };
    byId(name).onchange = markChanged;
  }
  const convert = byId("convert");
  convert.onclick = askBeforeConverting;
  byId("reconvert-keep").onclick = () => { convert.focus(); convertPhoto(true); };
  byId("reconvert-replace").onclick = () => { convert.focus(); convertPhoto(false); };
  byId("reconvert-cancel").onclick = () => { byId("reconvert").hidden = true; convert.focus(); };
  all("#tools button").forEach((button) => {
    button.onclick = () => {
      app.tool = button.dataset.tool;
      stageState.draft = stageState.vertex = null;
      refreshUi();
    };
  });
  byId("wand-tolerance").oninput = refreshUi;
  byId("merge").onclick = mergeSelection;
  byId("delete").onclick = deleteSelection;
  byId("same-color").onclick = byId("target-same-color").onclick = selectSameColor;
  byId("select-all").onclick = selectAllShapes;
  byId("target-clear").onclick = () => { app.selection.clear(); refreshUi(); };
  byId("to-animation").onclick = () => setStep(3, true);
  all(".shape-picker").forEach((picker) => {
    const list = picker.querySelector(".shape-list");
    picker.ontoggle = () => {
      if (!app.project || !picker.open) return;
      refreshShapeLists();
      list.scrollIntoView({ block: "nearest" });
    };
    list.onkeydown = onListKey;
    list.onfocus = () => { app.hovered = app.project?.shapes[listIndex] || null; };
    list.onblur = list.onmouseleave = () => { app.hovered = null; };
  });
}

function bindAnimationPanel() {
  byId("scene-add").onclick = () => {
    snapshot();
    const { project } = app, source = currentScene(), copy = createScene(source.ambience);
    Object.assign(copy, { palette: source.palette, effects: structuredClone(source.effects) });
    project.scenes.splice(++project.sceneIndex, 0, copy);
    markChanged();
    refreshUi();
  };
  byId("scene-rename").onclick = async () => {
    const name = await askForText(t("scene.renameTitle"), sceneName(currentScene()));
    if (!name) return;
    snapshot();
    currentScene().name = name;
    markChanged();
    refreshUi();
  };
  byId("scene-delete").onclick = () => {
    snapshot();
    const { project } = app;
    project.scenes.splice(project.sceneIndex, 1);
    project.sceneIndex = Math.max(0, project.sceneIndex - 1);
    markChanged();
    refreshUi();
    toast(t("scene.deleted"));
  };

  byId("ambiences").prepend(...Object.keys(AMBIENCES).map(createAmbienceTile));
  byId("ambience-media").onclick = showMedia;
  byId("palette").onchange = (event) => changeEffects((scene, shapes) => {
    const palette = event.target.value;
    if (!app.selection.size) scene.palette = palette;
    sortShapes(shapes, "angle").forEach((shape, index) => {
      const [colorA, colorB] = colorsForShape(shape, index, palette);
      Object.assign(scene.effects[shape.id], { colorA, colorB, palette });
    });
  });
  bindProportionalSlider("speed", 0.05, 4);
  bindProportionalSlider("intensity", 0.01, 1);

  byId("effect-type").onchange = (event) => {
    const type = event.target.value;
    if (type === "media") { showMedia(); return; }
    playback.time = 2;
    setEffectFields({ type, ambience: "" });
  };
  for (const field of ["colorA", "colorB"]) byId(field).oninput = (event) => setEffectFields({ [field]: event.target.value, palette: "" }, field);
  byId("origin").onchange = (event) => setEffectFields({ origin: event.target.value });
  byId("angle").oninput = (event) => setEffectFields({ angle: Number(event.target.value) }, "angle");
  byId("order").onchange = (event) => changeEffects((scene, shapes) => applyPhases(scene, shapes, event.target.value, Number(byId("spread").value) || 1));
  byId("spread").oninput = (event) => changeEffects((scene, shapes) => applyPhases(scene, shapes, byId("order").value, Number(event.target.value)), "spread");

  byId("media-file").onchange = (event) => setEffectFields({ media: event.target.value });
  byId("media-fit").onchange = (event) => setEffectFields({ fit: event.target.value });
  byId("media-add").onclick = () => byId("media-input").click();
  byId("media-input").onchange = async (event) => {
    const [file] = event.target.files;
    event.target.value = "";
    if (!file) return;
    const media = { id: uid(), name: file.name.slice(0, 40), kind: file.type.startsWith("video") ? "video" : "image", blob: file };
    try {
      await openMedia(media);
    } catch (error) {
      mediaElements.delete(media.id);
      toast(t("error.media"));
      return;
    }
    if (!mediaElements.has(media.id)) return; // another project was opened meanwhile
    app.project.media.push(media);
    setEffectFields({ type: "media", media: media.id, ambience: "" });
  };
  all("#preview-modes button").forEach((button) => { button.onclick = () => { app.previewMode = button.dataset.preview; refreshUi(); }; });
  byId("to-projection").onclick = () => setStep(4, true);
}

function createAmbienceTile(ambience) {
  const button = document.createElement("button"), canvas = createCanvas(...THUMBNAIL_SIZE), label = document.createElement("span");
  button.className = "tile";
  button.dataset.ambience = ambience;
  label.dataset.i18n = `ambience.${ambience}`;
  button.append(canvas, label);
  addThumbnail(ambience, canvas);
  button.onclick = () => {
    playback.time = 2; // shows the beginning of the animation
    changeEffects((scene, shapes) => {
      applyAmbience(scene, shapes, ambience, byId("palette").value || scene.palette || "photo");
      if (!app.selection.size) scene.ambience = ambience;
    });
    announce(t(app.selection.size ? "ambience.appliedToSelection" : "ambience.appliedToAll", { name: t(`ambience.${ambience}`) }));
  };
  return button;
}

/* Nothing changes until a file has been chosen. */
function showMedia() {
  const latest = app.project.media.at(-1);
  if (!latest) { refreshUi(); byId("media-input").click(); return; }
  changeEffects((scene, shapes) => shapes.forEach((shape) => {
    const effect = scene.effects[shape.id];
    Object.assign(effect, { type: "media", ambience: "", media: effect.media || latest.id });
  }));
}

/* When the shapes differ, one slider changes them all and keeps the proportions. */
function bindProportionalSlider(field, min, max) {
  const slider = byId(field);
  let start = null;
  slider.oninput = () => {
    const scene = currentScene();
    start ||= { max: settingValues(field).max, values: new Map(targetShapes().map((shape) => [shape.id, scene.effects[shape.id][field]])) };
    const ratio = Number(slider.value) / start.max;
    changeEffects((_, shapes) => shapes.forEach((shape) => {
      scene.effects[shape.id][field] = clamp(roundTo((start.values.get(shape.id) ?? start.max) * ratio, 3), min, max);
    }), field);
  };
  slider.onchange = () => { start = null; };
}

function bindProjectionPanel() {
  /* Changes to the places all move the image. */
  const changePlace = (change) => {
    snapshot();
    change(app.project);
    output.meshDirty = true;
    markChanged();
    refreshUi();
  };
  byId("open-projector").onclick = openProjectorWindow;
  byId("project-here").onclick = projectHere;
  byId("calibrate").onclick = () => { setCalibrating(!playback.calibrating); stage.focus(); };
  byId("calibration-grid").onchange = (event) => {
    changePlace(() => setCalibrationGrid(Number(event.target.value)));
    setCalibrating(true);
  };
  byId("place").onchange = (event) => {
    app.project.placeIndex = Number(event.target.value);
    output.meshDirty = true;
    markChanged();
    refreshUi();
  };
  byId("place-add").onclick = async () => {
    const name = await askForText(t("place.addTitle"), t("place.numbered", { number: app.project.places.length + 1 }));
    if (name) changePlace((project) => { project.placeIndex = project.places.push(createPlace(name)) - 1; });
  };
  byId("place-rename").onclick = async () => {
    const name = await askForText(t("place.renameTitle"), placeName(currentPlace()));
    if (name) changePlace(() => { currentPlace().name = name; });
  };
  byId("place-delete").onclick = () => {
    changePlace((project) => { project.places.splice(project.placeIndex, 1); project.placeIndex = 0; });
    toast(t("place.deleted"));
  };
  byId("place-reset").onclick = () => changePlace((project) => { project.places[project.placeIndex] = createPlace(currentPlace().name); });
  byId("autoplay").onchange = (event) => {
    app.project.settings.autoplay = event.target.checked;
    playback.sceneElapsed = 0;
    markChanged();
  };
  for (const name of ["sceneDuration", "brightness", "inset"]) {
    byId(name).oninput = (event) => { app.project.settings[name] = Number(event.target.value); markChanged(); refreshUi(); };
  }
  byId("black").onclick = toggleBlack;
}

function bindFileDrop() {
  addEventListener("dragover", (event) => { event.preventDefault(); document.body.classList.add("dropping"); });
  addEventListener("dragleave", (event) => { if (!event.relatedTarget) document.body.classList.remove("dropping"); });
  addEventListener("drop", (event) => {
    event.preventDefault();
    document.body.classList.remove("dropping");
    const [file] = event.dataTransfer.files;
    if (!file) return;
    if (file.name.endsWith(".json")) importFile(file);
    else if (file.type.startsWith("image") || /\.hei[cf]$/i.test(file.name)) loadPhoto(file);
  });
  addEventListener("paste", (event) => {
    const image = [...event.clipboardData.files].find((file) => file.type.startsWith("image"));
    if (image) loadPhoto(image);
  });
}

function bindPanels() {
  bindHeader();
  bindPhotoPanel();
  bindShapesPanel();
  bindAnimationPanel();
  bindProjectionPanel();
  bindFileDrop();
  byId("zoom").onclick = () => { fitView(); refreshZoomLabel(); };
}
