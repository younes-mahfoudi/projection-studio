# Projection Studio

Projection mapping in the browser. Take a photo of a picture frame, a piece of furniture or a wall, turn it into shapes, animate them with light, then align the result on the real object with a projector.

![The animation step, with the built-in example](docs/screenshot.png)

- **From photo to shapes.** The picture is straightened, then cut into areas of the same colour. Shapes can be merged, cut, drawn, or outlined with a magic wand.
- **Animation.** 8 ready-made ambiences and 14 light effects, adjustable for each shape. Pictures and videos can play inside the shapes.
- **Projection.** A separate window goes to the projector while the settings stay on your screen. Alignment uses 4, 9 or 25 points, and is saved for each place.
- **English and French.** [Other languages](docs/translating.md) can be added with one file.
- **Private.** There is no server and no account. Pictures never leave the computer: the page's security policy makes the browser block any upload.

## Try it

**[Open Projection Studio](https://younes-mahfoudi.github.io/projection-studio/)** in Chrome or Edge, then click **Open the example**. There is nothing to install.

To run your own copy, download the repository and open `public/index.html`. There is nothing to build.

The first language of the browser is used. Change it at the top right, or add `?lang=fr` to the address of the site.

## Use it with a projector

1. **Photo.** Stand straight in front of the object, avoid reflections, and drop the photo in the page. Place the 4 corners on the edges of the surface.
2. **Shapes.** Adjust the number of colours until the shapes look right, then fix the rest by hand.
3. **Animation.** Pick an ambience. Click a shape to adjust it on its own.
4. **Projection.** Connect the projector and extend the display (on Windows: `Windows` + `P`, then “Extend”). Open the projector window, drag it to the projector and double-click inside it. Press `C` and drag the points onto the corners of the real object.

Fix the projector firmly: the slightest movement shifts the whole image.

| Key, in the projector window | Action |
|---|---|
| `C` | Show or hide the alignment points |
| Arrows, `Shift` + arrows | Move the active point, slowly or quickly |
| `Tab` / `Enter` | Next point / finish the alignment |
| `Space` | Next scene |
| `B` or `N` | Black screen |
| `F` | Full screen |

Projects are saved in the browser. Use **Projects → Export this project** to keep a copy or move to another computer or address. Files exported by the first version, a single French page, can be imported too.

## Put it online

The site is the content of the `public` folder, as it is. Any static host works.

**GitHub Pages.** In the repository settings, open **Pages** and choose **GitHub Actions** as the source. Each push to `main` then runs the tests and publishes the site. See [the workflow](.github/workflows/site.yml).

**Netlify or Cloudflare Pages.** Drop the `public` folder in their dashboard, or connect the repository with no build command and `public` as the output folder.

## Tests

The tests run in the browser, on the real page, without any dependency:

```sh
tests/run.sh
```

The script needs Python 3 and Chrome. To see the results in a browser instead, serve the repository with any static server, for example `python3 -m http.server`, and open `/tests/`.

## Documentation

- [How the code is organised](docs/architecture.md)
- [Adding or changing a translation](docs/translating.md)

## Browser support

Developed and tested with Chrome on Windows. Edge uses the same engine. Firefox and Safari have not been tested.

On a phone, the studio is handy to take the photo and prepare a project. Project from a computer: the settings stay on its screen while the projector shows the result.
