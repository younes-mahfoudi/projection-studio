"use strict";

/*
 * Reads files made by the first version of the studio, a single French page
 * whose files use the format "atelier-projection". Its effects had short
 * French or abbreviated names, translated here to the current ones.
 */

const LEGACY_FORMAT = "atelier-projection";
const LEGACY_AMBIENCES = {
  "Éclosion": "bloom", Respiration: "breathe", Nervures: "veins", "Lumière tournante": "turning",
  Vitrail: "glass", "Néon": "neon", Liquide: "liquid", "Étincelles": "sparkles",
};
const LEGACY_PALETTES = { image: "photo", braise: "ember", rose: "pink", or: "gold", ocean: "ocean", foret: "forest", multi: "multi", blanc: "white" };
const LEGACY_EFFECTS = { on: "steady", breath: "breathe", bloom: "open", neon: "outline", mix: "blend", conic: "metal" };
const LEGACY_ORDERS = { dist: "distance", lr: "horizontal", tb: "vertical", rand: "random" };

function migrateLegacyShape({ id, rings, rgb, u }) {
  return u ? { id, rings, rgb, edited: true } : { id, rings, rgb };
}

function migrateLegacyEffect(old, shape, scene) {
  const effect = createEffect(LEGACY_EFFECTS[old.t] || old.t, [old.a, old.b], {
    speed: old.s, intensity: old.i, phase: old.p, origin: old.o, angle: old.ang, media: old.m,
    fit: old.fit === "shape" ? "shape" : "surface",
    order: LEGACY_ORDERS[old.co] || old.co, spread: old.ca, custom: Boolean(old.cu),
  });
  if (old.am !== undefined) {
    effect.ambience = LEGACY_AMBIENCES[old.am] || "";
    effect.palette = LEGACY_PALETTES[old.pl] || "";
    return effect;
  }
  /* The very first files did not say which ambience and palette were used. */
  const preset = AMBIENCES[scene.ambience].build({ pale: isPale(shape), frame: isFrame(shape) }, ["#000000", "#000000"]);
  if (preset.type === effect.type) effect.ambience = scene.ambience;
  const colors = PALETTES[scene.palette] || [...vividColors(shape.rgb), ...SOFT_WHITE];
  if (colors.includes(effect.colorA) || (PALETTES[scene.palette] && isPale(shape))) effect.palette = scene.palette;
  return effect;
}

function migrateLegacyScene(old, index, shapes) {
  const scene = {
    id: old.id, name: "", number: index + 1, effects: {},
    ambience: LEGACY_AMBIENCES[old.amb] || "breathe", palette: LEGACY_PALETTES[old.pal] || "photo",
  };
  const numbered = /^Scène (\d+)$/.exec(old.name);
  if (numbered) scene.number = Number(numbered[1]);
  else if (!LEGACY_AMBIENCES[old.name]) scene.name = old.name;
  shapes.forEach((shape) => {
    if (old.fx[shape.id]) scene.effects[shape.id] = migrateLegacyEffect(old.fx[shape.id], shape, scene);
  });
  return scene;
}

function migrateLegacyProject(old) {
  const shapes = old.shapes.map(migrateLegacyShape), { set } = old;
  return {
    id: old.id, version: PROJECT_VERSION,
    name: old.name === "Sans titre" ? "" : old.name,
    photo: old.photo, corners: old.corners, lastCorners: null,
    surface: { width: old.art.w, height: old.art.h },
    shapes,
    removed: (old.gone || []).map(migrateLegacyShape),
    untracked: old.v >= 2 ? Boolean(old.unsure) : shapes.length > 0,
    scenes: old.scenes.map((scene, index) => migrateLegacyScene(scene, index, shapes)),
    sceneIndex: old.cur, center: old.center, media: old.media,
    places: old.places.map(({ name, n, c, off }) => ({ name: name === "Chez moi" ? "" : name, grid: n, corners: c, offsets: off })),
    placeIndex: old.place,
    settings: {
      brightness: set.lum, inset: set.ins, autoplay: set.auto, sceneDuration: set.dur,
      colors: set.k, minSize: set.min, shadows: set.sh, split: set.sp,
    },
  };
}
