"use strict";

/*
 * Tests without any dependency. This page loads the real studio (its HTML,
 * style and scripts), runs the checks below and writes the results.
 * <html data-status> becomes "passed" or "failed" at the end.
 */

(async () => {
  const APP = "../public/";
  const results = [], problems = [];

  /* An open frame delays the "load" event, so that `chrome --dump-dom` waits for the results. */
  const pending = document.createElement("iframe");
  pending.hidden = true;
  document.documentElement.append(pending);
  pending.contentDocument.open();

  /* ---------- small test tools ---------- */

  const describe = (value) => (typeof value === "string" ? value : JSON.stringify(value));
  function ok(value, message) {
    if (!value) throw new Error(message);
  }
  function equal(actual, expected, message = "value") {
    ok(describe(actual) === describe(expected), `${message}: expected ${describe(expected)}, got ${describe(actual)}`);
  }
  function near(actual, expected, tolerance, message = "value") {
    ok(Math.abs(actual - expected) <= tolerance, `${message}: expected about ${expected}, got ${actual}`);
  }
  async function until(condition, message) {
    for (let i = 0; i < 400; i++) {
      if (condition()) return;
      await new Promise((resolve) => { setTimeout(resolve, 25); });
    }
    throw new Error(`Timed out: ${message}`);
  }
  async function test(name, run) {
    try {
      await run();
      results.push({ name });
    } catch (error) {
      results.push({ name, error: error.message });
      console.log(error.stack);
    }
  }

  /* ---------- the studio, kept away from the projects saved in this browser ---------- */

  const memory = new Map(), openDatabaseNamed = IDBFactory.prototype.open;
  Storage.prototype.getItem = (key) => memory.get(key) ?? null;
  Storage.prototype.setItem = (key, value) => { memory.set(key, String(value)); };
  indexedDB.deleteDatabase("test-projection-studio");
  IDBFactory.prototype.open = function open(name, version) { return openDatabaseNamed.call(this, `test-${name}`, version); };
  memory.set("projection-studio.locale", "en");
  addEventListener("error", (event) => problems.push(event.message));
  addEventListener("unhandledrejection", (event) => problems.push(String(event.reason)));
  for (const level of ["warn", "error"]) {
    const original = console[level];
    console[level] = (...args) => { problems.push(args.join(" ")); original.apply(console, args); };
  }

  const html = await (await fetch(`${APP}index.html`)).text();
  const page = new DOMParser().parseFromString(html, "text/html");
  const sources = [...page.querySelectorAll("script[src]")].map((script) => script.getAttribute("src"));
  const style = document.createElement("link");
  Object.assign(style, { rel: "stylesheet", href: `${APP}css/style.css` });
  document.head.append(style);
  await new Promise((resolve) => { style.onload = resolve; });
  document.body.replaceChildren(...page.body.children);
  for (const source of sources) {
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      Object.assign(script, { src: APP + source, onload: resolve, onerror: () => reject(new Error(`Cannot load ${source}`)) });
      document.head.append(script);
    });
  }
  await started;

  const placeholders = (message) => [...new Set((typeof message === "string" ? message : Object.values(message).join(" ")).match(/\{\w+\}/g) || [])].sort();
  const boundsOf = (shape) => geometryOf(shape).bounds.map(Math.round);
  const litPixels = () => {
    const ctx = createCanvas(64, 64).getContext("2d");
    ctx.drawImage(lightCanvas, 0, 0, 64, 64);
    return ctx.getImageData(0, 0, 64, 64).data.reduce((sum, v, i) => sum + (i % 4 < 3 && v > 12 ? 1 : 0), 0);
  };
  const slide = (id, value, commit = true) => {
    byId(id).value = value;
    byId(id).dispatchEvent(new Event("input"));
    if (commit) byId(id).dispatchEvent(new Event("change"));
  };

  /* A grey wall with 6 coloured squares of 200 px. */
  const squares = [[100, 100, "#c0392b"], [400, 100, "#2980b9"], [700, 100, "#27ae60"], [100, 450, "#f1c40f"], [400, 450, "#8e44ad"], [700, 450, "#111111"]];
  async function loadSquares() {
    const canvas = createCanvas(1000, 750), ctx = canvas.getContext("2d");
    ctx.fillStyle = "#cfcfcf";
    ctx.fillRect(0, 0, 1000, 750);
    squares.forEach(([x, y, color]) => { ctx.fillStyle = color; ctx.fillRect(x, y, 200, 200); });
    const blob = await new Promise((resolve) => { canvas.toBlob(resolve, "image/png"); });
    await loadPhoto(new File([blob], "squares.png", { type: "image/png" }));
    app.project.settings.colors = 8;
    byId("use-whole-photo").click();
    setStep(2);
    await until(() => app.project.shapes.length, "conversion");
  }

  /* ---------- translations ---------- */

  await test("every language has the same messages as English", () => {
    const reference = locales.en.messages;
    for (const [code, { messages }] of Object.entries(locales)) {
      equal(Object.keys(messages).sort(), Object.keys(reference).sort(), `keys of ${code}`);
      for (const [key, message] of Object.entries(messages)) {
        equal(placeholders(message), placeholders(reference[key]), `placeholders of ${code} ${key}`);
        equal(typeof message, typeof reference[key], `kind of ${code} ${key}`);
        if (typeof message === "object") ok(message.other, `${code} ${key} needs the form "other"`);
      }
    }
  });

  await test("every key used in the code exists", async () => {
    const used = [...html.matchAll(/data-i18n(?:-\w+)?="([^"]+)"/g)].map((match) => match[1]);
    for (const source of sources) {
      const code = await (await fetch(APP + source)).text();
      used.push(...[...code.matchAll(/\bt\("([^"]+)"/g)].map((match) => match[1]));
    }
    const missing = used.filter((key) => !(key in locales.en.messages));
    equal(missing, [], "missing keys");
  });

  await test("plurals and numbers follow the language", () => {
    setLocale("fr");
    equal(t("shapes.found", { count: 0 }), "0 forme trouvée");
    equal(t("shapes.found", { count: 2 }), "2 formes trouvées");
    equal(t("range.several", { from: 0.7, to: 1 }), "0,7 à 1");
    setLocale("en");
    equal(t("shapes.found", { count: 0 }), "0 shapes found");
    equal(t("shapes.found", { count: 1 }), "1 shape found");
    equal(formatList(["a", "b"]), "a and b");
  });

  await test("texts for touch screens replace an existing text", () => {
    const orphans = Object.keys(locales.en.messages).filter((key) => key.endsWith(".touch") && !(key.slice(0, -6) in locales.en.messages));
    equal(orphans, [], "keys without a general text");
  });

  await test("the welcome screen fits on small screens", async () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    for (const code of Object.keys(locales)) {
      for (const [width, height] of [[393, 650], [360, 560], [320, 500], [740, 330]]) {
        frame.style.cssText = `position:fixed;left:0;top:0;border:0;width:${width}px;height:${height}px`;
        frame.src = `${APP}index.html?lang=${code}&size=${width}`;
        await new Promise((resolve) => { frame.onload = resolve; });
        const doc = frame.contentDocument, welcome = doc.getElementById("welcome");
        await until(() => doc.querySelector("#welcome h1").textContent, "translation of the frame");
        welcome.hidden = false;
        doc.body.style.fontFamily = "Verdana, 'DejaVu Sans', sans-serif"; // wide letters, the worst case
        const place = `${code}, ${width} x ${height}`;
        ok(welcome.scrollHeight <= welcome.clientHeight + 1, `the welcome screen is cut: ${place}`);
        ok(doc.documentElement.scrollWidth <= width, `the page is too wide: ${place}`);
      }
    }
    frame.remove();
  });

  await test("the language of the browser is recognised", () => {
    equal(matchLocale([null, "fr-CA", "en"]), "fr");
    equal(matchLocale(["xx", "de-DE"]), "en");
  });

  /* ---------- geometry and conversion ---------- */

  await test("a homography sends each corner to its target", () => {
    const target = [[10, 20], [310, 5], [290, 240], [30, 260]], transform = homography(rectCorners(100, 50), target);
    rectCorners(100, 50).forEach((corner, i) => transform(...corner).forEach((v, axis) => near(v, target[i][axis], 1e-6)));
  });

  await test("a picture with 6 squares gives 6 squares and the background", async () => {
    await loadSquares();
    equal(app.project.shapes.length, 7, "shapes");
    const k = app.project.surface.width / 1000, found = app.project.shapes.map(boundsOf);
    squares.forEach(([x, y]) => {
      const expected = [x * k, y * k, (x + 200) * k, (y + 200) * k];
      ok(found.some((bounds) => bounds.every((v, i) => Math.abs(v - expected[i]) < 5)), `no shape at ${x}, ${y}`);
    });
    equal(app.project.scenes.map((scene) => scene.ambience), ["bloom", "breathe", "neon"], "scenes");
  });

  await test("converting again keeps the work done by hand", async () => {
    const { project } = app, small = project.shapes.filter((shape) => geometryOf(shape).area < 1e5);
    app.selection = new Set([small[0].id]);
    deleteSelection();
    app.selection = new Set([small[1].id]);
    setEffectFields({ intensity: 0.2 });
    byId("convert").click();
    ok(!byId("reconvert").hidden, "a question is asked");
    equal(project.shapes.length, 6, "shapes while the question is open");
    byId("reconvert-keep").click();
    await until(() => byId("toast").textContent.includes("kept"), "second conversion");
    equal(project.shapes.length, 6, "shapes: the deleted one does not come back");
    equal(currentScene().effects[small[1].id].intensity, 0.2, "settings of the tuned shape");
    undo();
    equal(app.project.shapes.length, 6, "shapes after undo");
  });

  /* ---------- editing ---------- */

  await test("merge, cut, delete and undo", async () => {
    await openExample();
    equal(app.project.shapes.length, 25, "shapes of the example");
    setStep(2);
    const petals = app.project.shapes.slice(3, 5);
    app.selection = new Set(petals.map((shape) => shape.id));
    mergeSelection();
    equal(app.project.shapes.length, 24, "shapes after merging");
    undo();
    equal(app.project.shapes.length, 25, "shapes after undoing the merge");

    const petal = app.project.shapes[3], [x0, y0, x1, y1] = geometryOf(petal).bounds, middle = (y0 + y1) / 2;
    app.selection = new Set([petal.id]);
    cutShapes([[x0 - 20, middle], [x1 + 20, middle]]);
    equal(app.project.shapes.length, 26, "shapes after cutting");
    ok(selectedShapes().every((shape) => shape.edited && currentScene().effects[shape.id]), "both parts keep their settings");
    deleteSelection();
    equal(app.project.shapes.length, 24, "shapes after deleting both parts");
    equal(app.project.removed.length, 2, "deleted shapes are remembered");
    undo();
    undo();
    equal(app.project.shapes.length, 25, "shapes after undoing everything");
  });

  await test("the wand and the drawing tool add a shape", () => {
    const count = app.project.shapes.length, [x, y] = geometryOf(app.project.shapes[3]).center;
    pickWithWand([x, y]);
    equal(app.project.shapes.length, count + 1, "shapes after the wand");
    stageState.draft = [[100, 100], [300, 100], [300, 300], [100, 300]];
    finishDrawing();
    equal(app.project.shapes.length, count + 2, "shapes after drawing");
    undo();
    undo();
  });

  await test("moving a photo corner moves the shapes, and can be undone", () => {
    setStep(1);
    const before = JSON.stringify([app.project.corners, app.project.shapes]);
    byId("corner-buttons").children[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true }));
    finishCornerMove();
    ok(JSON.stringify([app.project.corners, app.project.shapes]) !== before, "nothing moved");
    undo();
    equal(JSON.stringify([app.project.corners, app.project.shapes]), before, "state after undo");
  });

  /* ---------- animation ---------- */

  await test("every ambience and every effect lights something", () => {
    setStep(3);
    app.selection.clear();
    playback.black = false;
    for (const ambience of Object.keys(AMBIENCES)) {
      document.querySelector(`[data-ambience="${ambience}"]`).click();
      equal(ambienceOf(currentScene()), ambience, "ambience of the scene");
      Object.assign(playback, { time: 5, fade: 1 });
      drawLight();
      ok(litPixels() > 100, `${ambience} stays dark`);
    }
    for (const type of EFFECT_TYPES) {
      setEffectFields({ type });
      Object.assign(playback, { time: 5, fade: 1 });
      drawLight();
      equal(litPixels() > 100, type !== "off", `${type} is lit`);
    }
  });

  await test("one slider keeps the proportions between shapes", () => {
    document.querySelector('[data-ambience="bloom"]').click();
    const before = settingValues("intensity");
    ok(!before.same, "the ambience should mix several intensities");
    slide("intensity", 0.5, false);
    slide("intensity", 1);
    const after = settingValues("intensity");
    before.values.forEach((value, i) => near(after.values[i], value, 0.002, "intensity"));
    ok(byId("intensity-value").textContent.includes(" to "), "the panel shows a range");
  });

  await test("a picture plays in the shapes, an unreadable file is refused", async () => {
    const add = (file) => {
      const transfer = new DataTransfer();
      transfer.items.add(file);
      byId("media-input").files = transfer.files;
      byId("media-input").dispatchEvent(new Event("change"));
    };
    const effects = JSON.stringify(currentScene().effects);
    for (const type of ["video/mp4", "image/png"]) {
      byId("toast").textContent = "";
      add(new File(["not a picture"], "broken", { type }));
      await until(() => byId("toast").textContent === t("error.media"), `message for a broken ${type}`);
    }
    equal([app.project.media.length, mediaElements.size], [0, 0], "files kept");
    equal(JSON.stringify(currentScene().effects), effects, "effects");

    const canvas = createCanvas(40, 40), ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, 40, 40);
    add(new File([await new Promise((resolve) => { canvas.toBlob(resolve); })], "white.png", { type: "image/png" }));
    await until(() => app.project.media.length === 1, "picture added");
    equal(ambienceOf(currentScene()), "media", "ambience of the scene");
    drawLight();
    ok(litPixels() > 100, "the picture stays dark");
  });

  /* ---------- projection ---------- */

  await test("calibration points stay where they are put", () => {
    setStep(4);
    setCalibrationGrid(3);
    moveHandle(4, [0.55, 0.45]);
    moveHandle(0, [0.2, 0.1]);
    const handles = calibrationHandles();
    near(handles[0][0], 0.2, 1e-9);
    near(handles[0][1], 0.1, 1e-9);
    const centre = warpPoint(0.5, 0.5);
    near(centre[0], handles[4][0], 1e-9);
    near(centre[1], handles[4][1], 1e-9);
    moveHandle(0, [0.9, 0.9]);
    near(calibrationHandles()[0][0], 0.2, 1e-9, "a move that folds the image is refused");
  });

  if (output.gl) {
    await test("the projector image is black outside the surface", () => {
      setEffectFields({ type: "steady", intensity: 1, colorA: "#ffffff", colorB: "#ffffff" });
      Object.assign(playback, { fade: 1, calibrating: false });
      drawLight();
      renderOutput();
      const { width, height } = output.canvas, ctx = createCanvas(width, height).getContext("2d");
      ctx.drawImage(output.canvas, 0, 0);
      const light = ([x, y]) => ctx.getImageData(Math.round(x * width), Math.round(y * height), 1, 1).data[0];
      equal(light([0.02, 0.5]), 0, "outside");
      const [cx, cy] = geometryOf(app.project.shapes[3]).center, { surface } = app.project;
      ok(light(warpPoint(cx / surface.width, cy / surface.height)) > 150, "inside a shape");
    });
  }

  /* ---------- files ---------- */

  await test("an exported project comes back identical", async () => {
    const before = structuredClone({ ...app.project, photo: null }), text = await serializeProject(app.project);
    await openProject(parseProject(text));
    for (const field of ["name", "corners", "surface", "shapes", "scenes", "center", "places", "settings"]) {
      equal(app.project[field], before[field], field);
    }
    ok(app.project.id !== before.id, "the import must not overwrite the original");
  });

  await test("files of the first version can still be opened", async () => {
    const photo = JSON.parse(await serializeProject(app.project)).photo;
    const square = (id, x, rgb, extra) => ({ id, rings: [[[x, 100], [x + 200, 100], [x + 200, 300], [x, 300]]], rgb, ...extra });
    const effect = { t: "bloom", a: "#ff2a12", b: "#ff6a00", s: 1.5, i: 0.8, p: 0.25, o: "center", ang: 0, m: "", fit: "all", co: "dist", ca: 0.25 };
    const old = {
      format: "atelier-projection", v: 2, id: "old", name: "Ma fleur", photo,
      corners: [[0, 0], [1000, 0], [1000, 800], [0, 800]], art: { w: 1400, h: 1120 },
      shapes: [square("a1", 100, [160, 40, 40], { u: 1 }), square("b2", 500, [40, 60, 160])], gone: [square("c3", 900, [0, 0, 0])], unsure: 0,
      scenes: [
        { id: "s1", name: "Scène 1", amb: "Éclosion", pal: "braise", fx: { a1: { ...effect, am: "Éclosion", pl: "braise" }, b2: { ...effect, t: "neon", co: "rand", am: "", pl: "", cu: 1 } } },
        { id: "s2", name: "Final", amb: "Lumière tournante", pal: "image", fx: {} },
      ],
      cur: 0, center: [700, 560], media: [], place: 0,
      places: [{ name: "Chez moi", n: 2, c: [[0.2, 0.1], [0.8, 0.1], [0.8, 0.9], [0.2, 0.9]], off: [[0, 0], [0, 0], [0, 0], [0, 0]] }],
      set: { lum: 0.9, ins: 2, auto: true, dur: 45, k: 7, min: 40, sh: 60, sp: 3 },
    };
    await openProject(parseProject(JSON.stringify(old)));
    const { project } = app, [first, second] = project.scenes;
    equal(project.shapes.map((shape) => Boolean(shape.edited)), [true, false], "edited shapes");
    equal([sceneName(first), first.ambience, sceneName(second), second.ambience], ["Scene 1", "bloom", "Final", "turning"], "scenes");
    const { type, order, speed, phase, palette } = first.effects.a1;
    equal([type, order, speed, phase, palette], ["open", "distance", 1.5, 0.25, "ember"], "effect");
    equal([first.effects.b2.type, first.effects.b2.order, first.effects.b2.custom], ["outline", "random", true], "tuned effect");
    equal([placeName(project.places[0]), project.places[0].corners[0]], ["Home", [0.2, 0.1]], "place");
    equal(project.settings, { brightness: 0.9, inset: 2, autoplay: true, sceneDuration: 45, colors: 7, minSize: 40, shadows: 60, split: 3 }, "settings");
    equal(project.removed.length, 1, "deleted shapes");
    project.scenes.forEach((scene) => project.shapes.forEach((shape) => ok(scene.effects[shape.id], "each shape has an effect")));

    const { v, gone, unsure, ...veryOld } = old;
    ok(parseProject(JSON.stringify(veryOld)).untracked, "older files do not know which shapes were edited");
  });

  await test("another kind of file is refused", () => {
    let refused = false;
    try { parseProject('{"format":"something-else"}'); } catch { refused = true; }
    ok(refused, "the file was accepted");
  });

  /* ---------- interface ---------- */

  await test("switching the language translates every step", async () => {
    await openExample();
    const select = byId("language");
    for (const code of Object.keys(locales)) {
      select.value = code;
      select.dispatchEvent(new Event("change"));
      equal(document.documentElement.lang, code, "language of the page");
      for (const step of [1, 2, 3, 4]) {
        setStep(step);
        const empty = [...document.querySelectorAll("button, h1, h2, h3, option, summary, label")]
          .filter((el) => el.checkVisibility() && !el.textContent.trim());
        equal(empty.map((el) => el.id || el.outerHTML), [], `elements without text in ${code}, step ${step}`);
        ok(!/\b(steps|shapes|animation|ambience|effect|palette|projector|place|show|unit|range)\.\w+/.test(document.body.innerText), `a key is visible in ${code}, step ${step}`);
      }
      setStep(3);
      equal(document.querySelector('[data-ambience="neon"] span').textContent, locales[code].messages["ambience.neon"], "ambience");
    }
  });

  await test("nothing went wrong in the console", () => equal(problems, []));

  /* ---------- report ---------- */

  const failures = results.filter((result) => result.error).length, report = document.createElement("pre");
  report.id = "report";
  report.textContent = [
    ...results.map(({ name, error }) => (error ? `FAIL  ${name}\n      ${error}` : `ok    ${name}`)),
    "", `${results.length - failures} passed, ${failures} failed${output.gl ? "" : " (no WebGL: projector image not tested)"}`,
  ].join("\n");
  report.style.cssText = "position:fixed;inset:0;z-index:99;margin:0;padding:20px;overflow:auto;background:#111;color:#eee;font:14px/1.6 monospace";
  document.body.append(report);
  document.documentElement.dataset.status = failures ? "failed" : "passed";
  pending.remove();
})();
