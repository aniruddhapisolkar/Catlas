# Catlas

An interactive digital atlas of the world: a grayscale globe you can turn, one
country at a time, and a pixel-art cat living in a meadow at the bottom of the
page.

The site is generated with [leafpress](https://leafpress.in) from the markdown in
`countries/`, published to GitHub Pages by `.github/workflows/deploy.yml`, and
has no backend.

## Adding a country

1. Copy `countries/norway.md` to `countries/<slug>.md`.
2. Fill the frontmatter: `title`, `slug`, `country`, `native`, `code`,
   `aliases` (English and native alternatives for the search field), `flag`,
   and the eight `images` filenames.
3. Put the eight 4:3 images in `static/images/<slug>/` and the flag in
   `static/flags/<code>.svg`.
4. Set `data-country="<slug>"` on the rail div, and keep the module tag at the
   end of the file — that is what builds the gallery, the flag, and the compact
   globe on a country page.
5. Write the three sections and run the content check.

The content standard the check enforces:

| Part | Requirement |
| --- | --- |
| Images | exactly 8 |
| Facts | People, Capital, Currency, Languages, Location |
| Geography, Landscape & Weather | 200–400 words |
| History & Culture | 400–500 words |
| Daily Life, Food & Lifestyle | 400–500 words |
| Total | 1,000–1,400 words |

Country pages live at `countries/<slug>/`, one level under the site root, which
is why their asset and script paths start with `../../`.

## How the parts fit together

- **One cartographic component.** `static/js/globe.js` builds the homepage
  globe, the compact globe docked on an article page, and the full-screen
  navigation overlay from the same polygons and the same palette. Countries are
  matched to entries on every Natural Earth name, then on the ISO code, so
  Norway (whose ISO code is `-99` in Natural Earth) still resolves.
- **Markdown content.** Entries are markdown with a small HTML shell for the
  media rail; the three written sections are plain markdown, separated by
  horizontal rules. Frontmatter never reaches the page, so
  `scripts/build-content-index.mjs` copies what the client needs into
  `static/data/countries.json`.
- **No build-time templating.** Everything above leafpress is CSS and ES
  modules, so the site stays a folder of static files.

## Deployment

`.github/workflows/deploy.yml` builds the index, builds the site with leafpress,
and deploys `_site/` to GitHub Pages on every push to `main`.

Once, in the repository's **Settings → Pages**, set the source to **GitHub
Actions**. If the repository is renamed, or the site moves to a custom domain,
update `site.baseURL` in `leafpress.json` — the stylesheet and every generated
link are written with that path. The asset paths inside the JavaScript modules
are derived from `import.meta.url`, so they follow the site wherever it lives.

## Assets and credits

- [globe.gl](https://github.com/vasturiano/globe.gl) by Vasco Asturiano, MIT.
- Country boundaries: [Natural Earth](https://www.naturalearthdata.com) 110m
  admin-0 countries, public domain. The 50m set drops in without code changes if
  more detail is ever needed.
- JetBrains Mono is self-hosted by leafpress under the SIL Open Font License.
- The meadow, the cat, and the bed are drawn pixel by pixel in
  `static/js/field.js`. Images and flags in `static/` are placeholders until the
  written entries land.
