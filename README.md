# Catlas

An interactive digital atlas of the world: a grayscale globe you can turn, one
country at a time, and a pixel-art cat living in a meadow at the bottom of the
page.

The site is generated with [leafpress](https://leafpress.in) from the markdown in
`countries/`, published to GitHub Pages by `.github/workflows/deploy.yml`, and
has no backend.

## What is here

```
index.md                     home page: the globe and the meadow
countries/_index.md          the list of entries
countries/<Country>/<slug>.md  one skeleton entry per sovereign state (197)
leafpress.json               site config: fonts, chrome, output, base URL
style.css                    the design system (tokens, chrome, layouts)
static/js/catlas.js          entry point; mounts whatever the page needs
static/js/globe.js           the globe, and the article page's dock + overlay
static/js/search.js          country search, mounted into the top bar
static/js/gallery.js         the fanned 4:3 gallery
static/js/field.js           the pixel meadow, the cat, and its behaviour
static/js/countries.js       country lookup shared by the three above
static/js/sovereign.js       the 197 sovereign states, by Natural Earth name
static/js/util.js            small helpers (paths, DOM, prefers-reduced-motion)
static/data/*.geojson        Natural Earth country boundaries (50m, includes microstates)
static/data/countries.json   generated search index (do not edit by hand)
static/vendor/globe.gl.min.js  the globe renderer (unpkg, v2.46.2)
static/images/<slug>/        eight 4:3 images per country
static/flags/<code>.svg      one flag per country
scripts/build-content-index.mjs  content check + index generation
scripts/generate-country-stubs.mjs  creates missing entries from norway.md
scripts/add-country-assets.mjs   adds flags and the eight placeholder images
```

## Working on it locally

Install the generator once:

```sh
curl -fsSL https://leafpress.in/install.sh | sh
```

Then, in this folder:

```sh
node scripts/build-content-index.mjs   # writes static/data/countries.json
node scripts/test-rendering.mjs        # geometry, country picking, mascot behavior
node scripts/test-assets.mjs           # release asset versioning
leafpress serve                        # http://localhost:3000
```

`leafpress build` writes the site to `_site/`, which is not committed.

The content check prints every unfinished item, so a skeleton entry is expected
to report its word counts. Add `--strict` to make it fail the command instead.

## Filling in a country

Every sovereign state already has an entry: `scripts/generate-country-stubs.mjs`
copied `countries/Norway/norway.md` into `countries/<Country>/`, kept its
template and instructions, and left the facts and sections blank. Each entry is
in the search field and on the globe as soon as it is in
`static/data/countries.json`, so nothing else needs wiring.

To add a country that is missing, or to restore a deleted skeleton:

```sh
node scripts/generate-country-stubs.mjs   # keeps articles that already exist
node scripts/add-country-assets.mjs       # flag + eight placeholder images
node scripts/build-content-index.mjs
```

Then, in the entry:

1. Fill the frontmatter: `title`, `slug`, `country`, `native`, `code`,
   `aliases` (English and native alternatives for the search field), `flag`,
   and the eight `images` filenames.
2. Replace the eight placeholders in `static/images/<slug>/` with 4:3 images,
   and the flag in `static/flags/<code>.svg` if needed.
3. Keep `data-country="<slug>"` on the rail div, and keep the module tag at the
   end of the file — that is what builds the gallery, the flag, and the compact
   globe on a country page.
4. Write the three sections and run the content check.

The article heading reads `# English / Native`, for example `# Norway / Norge`.
The page title, the entries list, the search field and the globe keep the
English name. When the native name is spelled the same as the English one, it
appears once, not twice.

The content standard the check enforces:

| Part | Requirement |
| --- | --- |
| Images | exactly 8 |
| Facts | People, Capital, Currency, Languages, Location |
| Geography, Landscape & Weather | 200–400 words |
| History & Culture | 400–500 words |
| Daily Life, Food & Lifestyle | 400–500 words |
| Total | 1,000–1,400 words |

Country pages live at `countries/<Country>/<slug>/`, two levels under the site
root, which is why their asset and script paths start with `../../../`.

## How the parts fit together

- **One cartographic component.** `static/js/globe.js` builds the homepage
  globe, the compact globe docked on an article page, and the full-screen
  navigation overlay from the same polygons and the same palette. Countries are
  matched to entries on every Natural Earth name, then on the ISO code, so
  Norway (whose ISO code is `-99` in Natural Earth) still resolves.
- **Static surface, cheap interaction.** `static/js/globe-mesh.js` batches the
  triangulated country fills and outlines into two indexed meshes. The
  fixed-altitude caps clear the ocean even between vertices, and highlighting
  changes vertex colors, not geometry. Geographic hit testing replaces mesh
  raycasts, and the renderer rests when the view is idle or hidden.
- **Every country, and only countries.** The 50m file carries 242 features: 197
  sovereign states and 45 dependent or disputed territories. All of them are
  drawn as land; `static/js/sovereign.js` decides which ones can carry a
  close-up selection margin. Below 500% zoom, outlines retain their geographic
  scale. At 500% zoom, every visible small sovereign state gets a minimum
  eight-pixel footprint in the same map colors, using its real outline;
  geographic geometry takes over once naturally larger. The matching hit
  margin uses nearest-centre selection for neighbors.
- **Zoom is geometric in altitude.** OrbitControls dolly scales the camera
  distance, which near the surface turns one wheel notch into a jump from 130 km
  to nothing; `zoomSpeed()` recomputes the control's speed from the altitude we
  are at, so a notch is the same proportional step everywhere and the whole
  range (a whole planet, or ~130 km up) takes about 25 of them.
- **Markdown content.** Entries are markdown with a small HTML shell for the
  media rail; the three written sections are plain markdown, separated by
  horizontal rules. Frontmatter never reaches the page, so
  `scripts/build-content-index.mjs` copies what the client needs into
  `static/data/countries.json`.
- **Light and dark.** The nav carries Catlas' own Auto / Light / Dark switch
  (`static/js/theme.js`), placed beside search so it survives every width.
  Leafpress' switch is replaced because it folds the dark state back into Auto
  whenever the desktop is already dark, leaving Dark unreachable. The CSS
  palette, globe and meadow all read the same `data-theme` attribute and
  repaint in place when it changes.
- **No build-time templating.** Everything above leafpress is CSS and ES
  modules, so the site stays a folder of static files.

## Deployment

`.github/workflows/deploy.yml` builds the index, builds the site with leafpress,
and deploys `_site/` to GitHub Pages on every push to `main`. Before upload,
`scripts/version-assets.mjs` rewrites stylesheet and module URLs using a
shared content hash, so a new page cannot load a stale release's map code.

Once, in the repository's **Settings → Pages**, set the source to **GitHub
Actions**. If the repository is renamed, or the site moves to a custom domain,
update `site.baseURL` in `leafpress.json` — the stylesheet and every generated
link are written with that path. The asset paths inside the JavaScript modules
are derived from `import.meta.url`, so they follow the site wherever it lives.

## Assets and credits

- [globe.gl](https://github.com/vasturiano/globe.gl) by Vasco Asturiano, MIT.
- Country boundaries: [Natural Earth](https://www.naturalearthdata.com) 50m
  admin-0 countries, public domain. Every sovereign state is present; the
  smallest are reached by zooming in, with a close-up selection margin.
- Flags: [Flagcdn](https://flagcdn.com), based on the vector files on Wikimedia
  Commons; downscaled per-country copies live in `static/flags/`.
- JetBrains Mono is self-hosted by leafpress under the SIL Open Font License.
- The meadow, the cat, and the bed are drawn pixel by pixel in
  `static/js/field.js`. The numbered images in `static/images/` are placeholders
  until the written entries land.

## The cat

The cat sleeps for 10–20 minutes at a time, wakes for a minute or two, sits,
blinks, walks to another spot, and walks back to bed. That schedule is kept in
`localStorage` (`catlas.cat.v1`) with a five-second heartbeat, so a reload or a
walk to another entry continues the same nap; it only starts a new one when the
tab has been gone for 90 seconds or more. Clicking a sleeping cat wakes it and
gives it a short spell up before it goes back to sleep.
