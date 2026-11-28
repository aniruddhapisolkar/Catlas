import { el, getJSON, siteURL } from './util.js';
import {
  featureCenter,
  findFeature,
  matchCountry,
  uniqueCountries,
} from './countries.js';
import { mountSearch } from './search.js';

/* One cartographic component for the homepage, the compact globe on an article
   page, and the navigation overlay: all three call createGlobe(). */

/* Altitude is measured in globe radii above the surface. 0.02 is ~130 km up:
   close enough to fill the box with a few small countries, while staying above
   the renderer's near plane (below ~0.015 the polygons disappear). 8 pulls
   far back for a whole-world view. */
const MIN_ALTITUDE = 0.02;
const MAX_ALTITUDE = 8;
const STYLE = {
  ocean: '#f8f6f1',
  land: '#d8d4cb',
  landHover: '#8d867a',
  border: '#ffffff',
  borderHover: '#6c665c',
  side: 'rgba(0, 0, 0, 0)',
};

/* Countries below ~0.02% of the land area are invisible as polygons at world
   zoom (Monaco is 0.001%), so draw a small dot at their centre as well. */
const DOT_THRESHOLD = 0.0002;
const DOT_ALTITUDE = 0.012;

let libraryPromise = null;
let geographyPromise = null;

function loadLibrary() {
  if (typeof window.Globe === 'function') return Promise.resolve(window.Globe);
  if (!libraryPromise) {
    libraryPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = siteURL('static/vendor/globe.gl.min.js');
      script.async = true;
      script.onload = () => {
        if (typeof window.Globe === 'function') resolve(window.Globe);
        else reject(new Error('globe.gl did not register'));
      };
      script.onerror = () => reject(new Error('globe.gl failed to load'));
      document.head.append(script);
    });
  }
  return libraryPromise;
}

/* Rough spherical area of a GeoJSON feature as a fraction of Earth's surface. */
function featureArea(feature) {
  const geometry = feature && feature.geometry;
  if (!geometry || !geometry.coordinates) return 0;
  const polygons =
    geometry.type === 'Polygon'
      ? [geometry.coordinates]
      : geometry.type === 'MultiPolygon'
        ? geometry.coordinates
        : [];
  let total = 0;
  for (const polygon of polygons) {
    const ring = polygon[0] || [];
    let signed = 0;
    for (let i = 0; i < ring.length - 1; i += 1) {
      const [x1, y1] = ring[i];
      const [x2, y2] = ring[i + 1];
      signed += (x2 - x1) * (2 + Math.sin(y1) + Math.sin(y2));
    }
    total += Math.abs(signed / 2);
  }
  return total / (4 * Math.PI);
}

function loadGeography() {
  if (!geographyPromise) {
    geographyPromise = getJSON('static/data/countries-50m.geojson');
  }
  return geographyPromise;
}

/* Shared caption line under a globe: the country under the cursor, and a
   quiet note when Catlas has no entry for it yet. */
export function fillCaption(caption, feature, country) {
  if (!caption) return;
  const properties = (feature && feature.properties) || {};
  const name = properties.NAME || properties.ADMIN || '';
  caption.replaceChildren(name);
  if (name && !country) {
    caption.append(
      ' ',
      el('span', { class: 'ct-globe-caption-note', text: 'no entry yet' }),
    );
  }
  caption.classList.toggle('is-visible', Boolean(name));
}

export async function createGlobe(host, options = {}) {
  const {
    countries = new Map(),
    pointOfView = { lat: 22, lng: 8, altitude: 1.3 },
    interactive = true,
    highlight = null,
    onHover = null,
    onSelect = null,
  } = options;

  if (!host) return null;

  const [Globe, geography] = await Promise.all([loadLibrary(), loadGeography()]);
  const features = Array.isArray(geography.features) ? geography.features : [];
  const dots = features
    .filter((feature) => featureArea(feature) < DOT_THRESHOLD)
    .map((feature) => ({ feature, center: featureCenter(feature) }))
    .filter((dot) => Number.isFinite(dot.center.lat));
  const world = Globe()(host);
  const base = highlight ? findFeature(highlight, features, countries) : null;
  let active = base;

  function paint() {
    world
      .polygonCapColor((feature) =>
        feature === active ? STYLE.landHover : STYLE.land,
      )
      .polygonStrokeColor((feature) =>
        feature === active ? STYLE.borderHover : STYLE.border,
      )
      .polygonAltitude((feature) => (feature === active ? 0.013 : 0.006))
      .pointsData(dots)
      .pointLat((dot) => dot.center.lat)
      .pointLng((dot) => dot.center.lng)
      .pointColor((dot) => (dot.feature === active ? STYLE.landHover : '#8d867a'))
      .pointAltitude(DOT_ALTITUDE)
      .pointRadius(0.42)
      .pointLabel((dot) => dot.feature.properties.NAME || dot.feature.properties.ADMIN || '');
  }

  /* Buttons use their own target so rapid presses still compound: the
     pointOfView getter reports the in-flight tween, not its destination. */
  let targetAltitude = Math.max(
    MIN_ALTITUDE,
    Math.min(MAX_ALTITUDE, pointOfView.altitude ?? 1.3),
  );
  let zoomReadout = null;
  let zoomIn = null;
  let zoomOut = null;

  function updateZoomUI(level) {
    if (!zoomReadout) return;
    zoomReadout.textContent = `${Math.round(level * 100)}%`;
    zoomIn.disabled = targetAltitude <= MIN_ALTITUDE + 0.0001;
    zoomOut.disabled = targetAltitude >= MAX_ALTITUDE - 0.0001;
  }

  function moveTo(altitude) {
    targetAltitude = Math.max(MIN_ALTITUDE, Math.min(MAX_ALTITUDE, altitude));
    world.pointOfView(
      { ...world.pointOfView(), altitude: targetAltitude },
      320,
    );
    updateZoomUI(targetAltitude);
  }

  world
    .backgroundColor('rgba(255, 255, 255, 0)')
    .showAtmosphere(false)
    .showGraticules(false)
    .polygonsData(features)
    .polygonCapCurvatureResolution(4)
    .polygonsTransitionDuration(260)
    .polygonSideColor(() => STYLE.side)
    .onPolygonHover((feature) => {
      if (!interactive) return;
      active = feature || base;
      paint();
      const country = feature ? matchCountry(feature, countries) : null;
      host.classList.toggle('is-country', Boolean(country));
      if (onHover) onHover({ feature: feature || null, country });
    })
    .onPolygonClick((feature) => {
      if (!interactive || !onSelect) return;
      const country = matchCountry(feature, countries);
      if (country) onSelect(country);
    })
    .onPointHover((dot) => {
      if (!interactive || !dot) return;
      active = dot.feature;
      paint();
      const country = matchCountry(dot.feature, countries);
      host.classList.toggle('is-country', Boolean(country));
      if (onHover) onHover({ feature: dot.feature, country });
    })
    .onPointClick((dot) => {
      if (!interactive || !onSelect || !dot) return;
      const country = matchCountry(dot.feature, countries);
      if (country) onSelect(country);
    })
    .onZoom(({ altitude }) => {
      updateZoomUI(altitude ?? targetAltitude);
      /* globe.gl retunes its controls on every change; keep our speed. */
      const c = world.controls();
      if (c) {
        c.rotateSpeed = 0.55 * (altitude ?? targetAltitude);
        c.zoomSpeed = 1.3;
      }
    });

  const initialAltitude = Math.max(
    MIN_ALTITUDE,
    Math.min(MAX_ALTITUDE, pointOfView.altitude ?? 1.3),
  );
  world.pointOfView({ ...pointOfView, altitude: initialAltitude }, 0);

  paint();

  const material = world.globeMaterial();
  if (material) {
    if (material.color) material.color.set(STYLE.ocean);
    if (material.emissive) material.emissive.set('#ffffff');
    if ('emissiveIntensity' in material) material.emissiveIntensity = 0.5;
    if (material.specular) material.specular.set('#ffffff');
    if ('shininess' in material) material.shininess = 2;
  }

  const controls = world.controls();
  if (controls) {
    controls.enableZoom = interactive;
    controls.enablePan = false;
    controls.autoRotate = false;
    controls.zoomSpeed = 1.3;
    controls.rotateSpeed = 0.55;
    if ('zoomToCursor' in controls) controls.zoomToCursor = true;
    if ('enableDamping' in controls) {
      controls.enableDamping = true;
      controls.dampingFactor = 0.11;
    }
    controls.minPolarAngle = 0.28;
    controls.maxPolarAngle = Math.PI - 0.28;
  }

  if (interactive) {
    const zoom = el('div', {
      class: 'ct-globe-zoom',
      role: 'group',
      'aria-label': 'Globe zoom',
    });
    zoomOut = el('button', {
      class: 'ct-globe-zoom-btn',
      type: 'button',
      text: '−',
      'aria-label': 'Zoom out',
      title: 'Zoom out',
    });
    zoomIn = el('button', {
      class: 'ct-globe-zoom-btn',
      type: 'button',
      text: '+',
      'aria-label': 'Zoom in',
      title: 'Zoom in',
    });
    zoomReadout = el('span', { class: 'ct-globe-zoom-level', 'aria-hidden': 'true' });

    zoomOut.addEventListener('click', () => moveTo(targetAltitude * 1.5));
    zoomIn.addEventListener('click', () => moveTo(targetAltitude / 1.5));
    zoom.append(zoomOut, zoomReadout, zoomIn);
    host.append(zoom);
    updateZoomUI(targetAltitude);
  }

  function resize() {
    const rect = host.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    world.width(Math.round(rect.width)).height(Math.round(rect.height));
  }

  resize();
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(resize).observe(host);
  } else {
    window.addEventListener('resize', resize);
  }

  host.addEventListener('pointerdown', () => host.classList.add('is-dragging'));
  window.addEventListener('pointerup', () =>
    host.classList.remove('is-dragging'),
  );

  return {
    world,
    resize,
    setPointOfView(next, duration = 700) {
      const altitude = Math.max(
        MIN_ALTITUDE,
        Math.min(MAX_ALTITUDE, next.altitude ?? 1.3),
      );
      world.pointOfView({ ...next, altitude }, duration);
    },
  };
}

/* The compact globe docked in the corner of an article page, and the
   full-screen navigation overlay it opens. */
export async function mountArticleAtlas(country, countries) {
  const dock = el('button', {
    class: 'ct-dock',
    type: 'button',
    'aria-label': 'Open the atlas',
    'aria-haspopup': 'dialog',
  });
  const dockGlobe = el('div', {
    class: 'ct-dock-globe',
    'aria-hidden': 'true',
  });
  dock.append(dockGlobe);
  document.body.append(dock);

  let center = { lat: 22, lng: 8 };
  try {
    const geography = await loadGeography();
    const feature = findFeature(country, geography.features || [], countries);
    center = featureCenter(feature, center);
  } catch (error) {
    console.warn('[catlas] geography unavailable', error);
  }

  createGlobe(dockGlobe, {
    countries,
    interactive: false,
    highlight: country,
    pointOfView: { ...center, altitude: 1.42 },
  }).catch((error) => console.warn('[catlas] globe unavailable', error));

  /* A press that does not move opens the overlay; a drag rotates the globe. */
  let originX = 0;
  let originY = 0;
  let dragged = false;

  dock.addEventListener('pointerdown', (event) => {
    dragged = false;
    originX = event.clientX;
    originY = event.clientY;
  });

  dock.addEventListener('pointermove', (event) => {
    if (
      Math.abs(event.clientX - originX) > 6 ||
      Math.abs(event.clientY - originY) > 6
    ) {
      dragged = true;
    }
  });

  dock.addEventListener('click', () => {
    if (!dragged) open();
  });

  let overlay = null;
  let caption = null;
  let globeHost = null;
  let isOpen = false;
  let returnFocus = null;

  function build() {
    caption = el('p', { class: 'ct-overlay-caption' });
    globeHost = el('div', {
      class: 'ct-overlay-globe',
      role: 'group',
      'aria-label': 'Globe. Drag to rotate, scroll or pinch to zoom. Hover a country to read its name and click to open its entry.',
    });

    const searchHost = el('div', { class: 'ct-overlay-search' });
    const closeButton = el('button', {
      class: 'ct-overlay-close',
      type: 'button',
      text: 'esc',
    });
    closeButton.addEventListener('click', close);

    overlay = el(
      'div',
      {
        class: 'ct-overlay',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': 'Navigate the atlas',
        'data-open': 'false',
      },
      el(
        'div',
        { class: 'ct-overlay-inner' },
        el('div', { class: 'ct-overlay-head' }, searchHost, closeButton),
        globeHost,
        caption,
      ),
    );

    overlay.addEventListener('pointerdown', (event) => {
      if (event.target === overlay) close();
    });

    document.body.append(overlay);

    mountSearch(searchHost, uniqueCountries(countries), {
      placeholder: 'Search a country…',
      shortcut: false,
    });

    createGlobe(globeHost, {
      countries,
      pointOfView: { ...center, altitude: 1.28 },
      onHover({ feature, country: hovered }) {
        fillCaption(caption, feature, hovered);
      },
      onSelect(selected) {
        window.location.assign(siteURL(selected.url));
      },
    }).catch((error) => console.warn('[catlas] globe unavailable', error));
  }

  function open() {
    if (!overlay) build();
    returnFocus = document.activeElement;
    isOpen = true;
    overlay.dataset.open = 'true';
    document.body.style.overflow = 'hidden';
    const input = overlay.querySelector('.ct-search-input');
    if (input) window.setTimeout(() => input.focus(), 140);
  }

  function close() {
    if (!overlay || !isOpen) return;
    isOpen = false;
    overlay.dataset.open = 'false';
    document.body.style.overflow = '';
    caption.textContent = '';
    caption.classList.remove('is-visible');
    if (returnFocus && typeof returnFocus.focus === 'function') {
      returnFocus.focus();
    }
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen) {
      event.preventDefault();
      close();
    }
  });

  return { open, close, dock };
}
