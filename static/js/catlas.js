import { el, getJSON, siteURL } from './util.js';
import { buildCountryIndex } from './countries.js';
import { mountSearch } from './search.js';
import { mountGallery } from './gallery.js';
import { createGlobe, fillCaption, mountArticleAtlas } from './globe.js';
import { mountField } from './field.js';

/* One entry point for every page: it mounts the parts that are present. */
async function boot() {
  let data = { countries: [] };
  try {
    data = await getJSON('static/data/countries.json');
  } catch (error) {
    console.warn('[catlas] country index unavailable', error);
  }

  const countries = Array.isArray(data.countries) ? data.countries : [];
  const index = buildCountryIndex(countries);

  mountSearch(document.querySelector('.lp-nav-container'), countries);

  /* leafpress keeps the theme switch inside the wordmark group. Move it to the
     end of the nav so it sits beside search on every page, not only when the
     small-screen menu happens to be open. */
  const navActions = document.querySelector('.lp-nav-actions');
  const navContainer = document.querySelector('.lp-nav-container');
  if (navActions && navContainer) navContainer.append(navActions);

  const globe = document.querySelector('[data-globe="home"]');
  if (globe) {
    const caption = document.querySelector('[data-globe-caption]');
    createGlobe(globe, {
      countries: index,
      pointOfView: { lat: 24, lng: 10, altitude: 1.72 },
      onHover({ feature, country }) {
        fillCaption(caption, feature, country);
      },
      onSelect(country) {
        window.location.assign(siteURL(country.url));
      },
    }).catch((error) => console.warn('[catlas] globe unavailable', error));
  }

  const field = document.querySelector('[data-field]');
  if (field) mountField(field);

  const rail = document.querySelector('[data-gallery]');
  if (rail) {
    const country =
      countries.find((entry) => entry.slug === rail.dataset.country) || null;

    mountGallery(rail, country ? country.images : [], {
      label: country ? `Images of ${country.name}` : 'Country images',
    });

    const flag = document.querySelector('[data-flag]');
    if (flag && country && country.flag) {
      flag.append(
        el('img', {
          src: siteURL(country.flag),
          alt: '',
          loading: 'lazy',
          decoding: 'async',
        }),
      );
    }

    mountArticleAtlas(country, index).catch((error) =>
      console.warn('[catlas] atlas unavailable', error),
    );
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
