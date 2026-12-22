# How the code is organised

Plain HTML, CSS and JavaScript: no framework, no dependency, no build step. What is in `public` is what gets served.

The scripts are classic scripts, not modules, because browsers refuse to load modules from a file opened with a double click. They share one global scope, so the order in `index.html` matters and a top-level name can only be declared once. Files only define things when they load; `main.js`, loaded last, starts everything.

## Files

| File | Role |
|---|---|
| `js/i18n.js`, `locales/*.js` | Translations. See [translating.md](translating.md) |
| `js/utils.js` | Colours, geometry, perspective (`homography`) |
| `js/segmentation.js` | Turns a picture into shapes, and pixel masks into polygons |
| `js/project.js` | The open project (`app`), undo history, straightening, geometry cache |
| `js/effects.js` | Palettes, ambiences, and one painter per light effect |
| `js/editing.js` | Conversion, merging, cutting, drawing, magic wand |
| `js/output.js` | Paints the light, bends it with WebGL, alignment points, scene changes |
| `js/thumbnails.js` | Animated previews of the ambiences |
| `js/projector.js` | Projector window and full screen |
| `js/stage.js` | What the main canvas shows |
| `js/input.js` | Mouse, touch and keyboard on the main canvas |
| `js/panels.js` | Header and side panel: `refreshUi()` shows the state, `bind…()` connects the controls |
| `js/migrate.js` | Reads files from the first version |
| `js/storage.js` | Saving (IndexedDB), project window, import and export |
| `js/example.js` | The built-in example, drawn by code |
| `js/main.js` | Start-up and main loop |

## From photo to projector

1. `loadPhoto()` keeps a copy of the picture, at most 2400 px wide or high.
2. `straightenPhoto()` flattens the area between the 4 corners into `app.surface`. All shapes use the coordinates of this flat surface.
3. `segmentImage()` works on a reduced, smoothed copy: colours are grouped (k-means in the Lab space), connected areas are found, then small or similar ones are merged. `traceRings()` follows the borders and `simplifyRing()` turns them into polygons.
4. On each frame, `drawLight()` paints every shape with its effect on `lightCanvas`.
5. `renderOutput()` sends that canvas to WebGL as a texture on a 48 × 48 mesh. `warpPoint()` says where each vertex lands: a perspective from the 4 corners, plus smooth offsets when 9 or 25 points are used.
6. `copyToProjector()` copies the result to the projector window.

## Changing something

A change to the project follows the same steps everywhere:

```js
snapshot();      // undo history; pass a key to group close changes
// ...change app.project...
markChanged();   // saves shortly after
refreshUi();     // updates the panel
```

Call `forgetGeometry(shape)` after changing the points of a shape, and set `output.meshDirty = true` after changing the alignment.

**A new effect** needs a painter in `PAINTERS`, its id in `EFFECT_TYPES`, and an `effect.<id>` message in each language. **A new ambience** needs an entry in `AMBIENCES` and an `ambience.<id>` message. The tests check that every one of them lights something.

## Project format

Projects are stored as they are in IndexedDB. An exported file is the same object in JSON, with `format: "projection-studio"` and the pictures as data URLs.

| Field | Content |
|---|---|
| `version` | Currently 3. Versions 1 and 2 are the French files read by `migrate.js` |
| `photo`, `corners` | The picture, and the 4 corners of the surface in its pixels |
| `surface` | Size of the straightened surface |
| `shapes` | `{ id, rings, rgb, edited }`. The first ring is not always the outer one: shapes are filled with the even-odd rule |
| `removed` | Shapes deleted by hand, so that a new conversion does not bring them back |
| `scenes` | `{ name, number, ambience, palette, effects }`, with one effect for each shape id |
| `center` | The shared centre used by some effects |
| `media` | Pictures and videos added by the user |
| `places` | One alignment per place: `{ name, grid, corners, offsets }`, as fractions of the projector image |
| `settings` | Brightness, gap between shapes, automatic scenes, conversion settings |

An empty `name` means the default name, which is translated on screen.

## Security policy

`index.html` sets a strict Content Security Policy. Scripts and styles only load from the site itself, inline code is refused, and `connect-src 'none'` blocks network requests from the code. Keep it that way: it is what backs the promise that pictures stay on the computer.
