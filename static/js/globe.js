import { el, getJSON, siteURL } from './util.js';
import {
  featureBounds,
  featureCenter,
  findFeature,
  matchCountry,
  uniqueCountries,
} from './countries.js';
import { SOVEREIGN } from './sovereign.js';
import { mountSearch } from './search.js';
import {
  LAND_ALTITUDE, LAND_RESOLUTION, buildSurface, collectPolygonParts,
  countryPicker, pickGlobe, tuneDepth,
} from './globe-mesh.js';

/* One cartographic component for the homepage, the compact globe on an article
   page, and the navigation overlay: all three call createGlobe(). */

/* Altitude is measured in globe radii above the surface. 0.02 is ~130 km up:
   close enough to fill the box with a few small countries, while staying above
   the renderer's near plane (below ~0.015 the polygons disappear). 8 pulls
   far back for a whole-world view. */
const MIN_ALTITUDE = 0.02;
const MAX_ALTITUDE = 8;

/* One wheel notch changes the altitude by this ratio, whatever the altitude is.
   Dolly is geometric in camera *distance*, which near the surface turns a
   single notch into a jump from 130 km to zero — so the control's zoom speed is
   derived from the current altitude instead (see zoomSpeed). */
const ZOOM_STEP = 0.88;

const STYLE = {
  ocean: '#fbf9f4',
  land: '#d8d4cb',
  landHover: '#8d867a',
  border: '#ffffff',
  borderHover: '#6c665c',
};

/* A country narrower than this on screen is a few pixels of nothing, so it also
   gets a locator ring instead of relying on its outline. */
const MARK_SIZE = 9;
const MARK_RADIUS = 2.6;
const MARK_MAX_EXTENT = 14;
const SVG_NS = 'http://www.w3.org/2000/svg';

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

/* Zoom speed for the altitude we are at, so a notch is always the same
   proportional step: OrbitControls scales the camera distance by
   0.95^zoomSpeed per notch, and the distance that yields a ZOOM_STEP change in
   altitude shrinks as you approach the surface. */
function zoomSpeed(altitude) {
  const ratio = (1 + altitude * ZOOM_STEP) / (1 + altitude);
  return Math.min(2.4, Math.max(0.05, Math.log(ratio) / Math.log(0.95)));
}

/* Locator rings for countries that are too small to see: a hollow circle drawn
   in screen space, so it stays two pixels wide whether it marks Monaco from
   orbit or from 130 km up. Each one disappears once its country's real outline
   is big enough to read. */
function mountMarks(host, world, features, countries, handlers) {
  if (typeof world.getScreenCoords !== 'function') return null;

  const markers = features
    .filter((feature) => SOVEREIGN.has(feature.properties.NAME))
    .map((feature) => ({ feature, ...featureBounds(feature) }))
    .filter(
      (marker) =>
        Number.isFinite(marker.lat) &&
        marker.extent > 0 &&
        marker.extent < MARK_MAX_EXTENT,
    );
  if (!markers.length) return null;

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'ct-globe-marks');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  host.append(svg);

  const nodes = markers.map((marker) => {
    const country = matchCountry(marker.feature, countries);
    const circle = document.createElementNS(SVG_NS, 'circle');
    circle.setAttribute('class', 'ct-globe-mark');
    circle.setAttribute('r', String(MARK_RADIUS));
    circle.style.display = 'none';
    svg.append(circle);

    const node = { marker, country, circle, hit: null, shown: false };

    /* Only a country with an entry takes the pointer: a decorative ring must
       not become a dead patch that stops a drag from turning the globe. */
    if (country && handlers.onSelect) {
      const hit = document.createElementNS(SVG_NS, 'circle');
      hit.setAttribute('class', 'ct-globe-mark-hit');
      hit.setAttribute('r', '8');
      hit.style.display = 'none';
      hit.addEventListener('pointerenter', () => {
        circle.classList.add('is-active');
        if (handlers.onHover) {
          handlers.onHover({ feature: marker.feature, country });
        }
      });
      hit.addEventListener('pointerleave', () => {
        circle.classList.remove('is-active');
        if (handlers.onHover) handlers.onHover({ feature: null, country: null });
      });
      hit.addEventListener('click', () => handlers.onSelect(country));
      svg.append(hit);
      node.hit = hit;
    }

    return node;
  });

  let frame = 0;
  const radius = world.getGlobeRadius() * (1 + LAND_ALTITUDE);
  const positions = new Map(nodes.map(node => [
    node, world.getCoords(node.marker.lat, node.marker.lng, LAND_ALTITUDE),
  ]));

  function place(node, point) {
    node.circle.setAttribute('cx', point.x.toFixed(1));
    node.circle.setAttribute('cy', point.y.toFixed(1));
    if (node.hit) {
      node.hit.setAttribute('cx', point.x.toFixed(1));
      node.hit.setAttribute('cy', point.y.toFixed(1));
    }
  }

  function update() {
    frame = 0;
    const rect = host.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    svg.setAttribute('width', String(Math.round(rect.width)));
    svg.setAttribute('height', String(Math.round(rect.height)));

    const camera = world.camera();
    camera.updateMatrixWorld();
    const eye = camera.position;
    const horizon = radius * radius;
    const facingThreshold = horizon + (eye.length() * radius - horizon) * 0.04;

    for (const node of nodes) {
      const { lat, lng, extent } = node.marker;
      const position = positions.get(node);
      // A surface point is visible exactly when its normal faces the eye.
      // No per-marker raycasts, and no stale visibility during a drag.
      let show = eye.dot(position) > facingThreshold;
      let point;
      if (show) {
        point = world.getScreenCoords(lat, lng, LAND_ALTITUDE);
        show = point.x > -8 && point.x < rect.width + 8 &&
          point.y > -8 && point.y < rect.height + 8;
      }

      if (show) {
        const reference = world.getScreenCoords(lat + 1, lng, LAND_ALTITUDE);
        const perDegree = Math.hypot(
          reference.x - point.x,
          reference.y - point.y,
        );
        show = extent * perDegree < MARK_SIZE;
      }

      if (show) place(node, point);
      if (show === node.shown) continue;
      node.shown = show;
      node.circle.style.display = show ? '' : 'none';
      if (node.hit) node.hit.style.display = show ? '' : 'none';
    }
  }

  function invalidate() {
    if (!frame) frame = window.requestAnimationFrame(update);
  }

  world.controls().addEventListener('change', invalidate);
  invalidate();

  return {
    invalidate,
    stop() {
      world.controls().removeEventListener('change', invalidate);
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
    },
  };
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
  const world = Globe({ rendererConfig: { antialias: true, alpha: true } })(host);
  world.renderer().setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  const initialRect = host.getBoundingClientRect();
  if (initialRect.width && initialRect.height) {
    world.width(Math.round(initialRect.width)).height(Math.round(initialRect.height));
  }
  const base = highlight ? findFeature(highlight, features, countries) : null;
  let active = base;

  let surface = null;
  let dragging = false;
  function paint() {
    if (surface) {
      surface.highlight(active);
      return;
    }
    world
      .polygonCapColor((feature) =>
        feature === active ? STYLE.landHover : STYLE.land,
      )
      .polygonStrokeColor((feature) =>
        feature === active ? STYLE.borderHover : STYLE.border,
      );
  }

  function hover(feature) {
    const next = feature || base;
    if (active === next) return false;
    active = next;
    paint();
    const country = feature ? matchCountry(feature, countries) : null;
    host.classList.toggle('is-country', Boolean(country));
    if (onHover) onHover({ feature: feature || null, country });
    return true;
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
  /* Zoom is shown as a multiple of the view the page opens at, so the number
     grows as you go in instead of counting the altitude down. */
  let zoomBase = Math.max(MIN_ALTITUDE, pointOfView.altitude ?? 1.3);
  let buttonTweenUntil = 0;

  function updateZoomUI(level) {
    if (!zoomReadout) return;
    zoomReadout.textContent = `${Math.round((zoomBase / level) * 100)}%`;
    zoomIn.disabled = targetAltitude <= MIN_ALTITUDE + 0.0001;
    zoomOut.disabled = targetAltitude >= MAX_ALTITUDE - 0.0001;
  }

  function moveTo(altitude) {
    targetAltitude = Math.max(MIN_ALTITUDE, Math.min(MAX_ALTITUDE, altitude));
    /* Hold the latitude and longitude still while the altitude changes: the
       pointOfView getter reports an in-flight tween, so reading it back would
       let the globe drift a little further with every press. */
    const { lat, lng } = world.pointOfView();
    buttonTweenUntil = performance.now() + 550;
    wake();
    world.pointOfView(
      { lat, lng, altitude: targetAltitude },
      420,
    );
    updateZoomUI(targetAltitude);
  }

  world
    .backgroundColor('rgba(255, 255, 255, 0)')
    .showAtmosphere(false)
    .showGraticules(false)
    .polygonsData(features)
    // A cap at 0.001 intersected the ocean between vertices. Fixed clearance
    // and finer tessellation keep every triangle above the sphere.
    .polygonCapCurvatureResolution(LAND_RESOLUTION)
    .polygonAltitude(LAND_ALTITUDE)
    .polygonsTransitionDuration(0)
    .polygonSideColor(null)
    .onPolygonHover((feature) => {
      if (interactive && !dragging && !surface) hover(feature);
    })
    .onPolygonClick((feature) => {
      if (!interactive || !onSelect || surface) return;
      const country = matchCountry(feature, countries);
      if (country) onSelect(country);
    })
    .onZoom(({ altitude }) => {
      if (performance.now() >= buttonTweenUntil && Number.isFinite(altitude)) {
        targetAltitude = altitude;
      }
      updateZoomUI(altitude ?? targetAltitude);
      tuneDepth(world.camera(), world.getGlobeRadius());
      /* globe.gl retunes its controls on every change; keep our speed. */
      const c = world.controls();
      if (c) {
        const level = Math.max(MIN_ALTITUDE, altitude ?? targetAltitude);
        c.zoomSpeed = zoomSpeed(level);
        c.rotateSpeed = 0.55 * Math.max(0.02, level);
      }
    });

  const initialAltitude = Math.max(
    MIN_ALTITUDE,
    Math.min(MAX_ALTITUDE, pointOfView.altitude ?? 1.3),
  );
  zoomBase = initialAltitude;
  world.pointOfView({ ...pointOfView, altitude: initialAltitude }, 0);

  paint();

  const material = world.globeMaterial();
  if (material) {
    if (material.color) material.color.set(STYLE.ocean);
    if (material.emissive) material.emissive.set('#ffffff');
    if ('emissiveIntensity' in material) material.emissiveIntensity = 0.68;
    if (material.specular) material.specular.set('#ffffff');
    if ('shininess' in material) material.shininess = 2;
  }

  /* OrbitControls reads distance, the globe speaks altitude: derive the radius
     once so the camera limits and the readout agree. */
  const camera = world.camera();
  const radius = world.getGlobeRadius();

  const controls = world.controls();
  if (controls) {
    controls.enableZoom = interactive;
    controls.enablePan = false;
    controls.autoRotate = false;
    controls.zoomSpeed = zoomSpeed(initialAltitude);
    controls.rotateSpeed = 0.55 * initialAltitude;
    /* Zoom stays centred: with zoom-to-cursor the globe drifts off the middle
       of its frame every time a button pushes the camera. */
    if ('zoomToCursor' in controls) controls.zoomToCursor = false;
    if ('enableDamping' in controls) {
      controls.enableDamping = true;
      controls.dampingFactor = 0.12;
    }
    controls.minDistance = radius * (1 + MIN_ALTITUDE);
    controls.maxDistance = radius * (1 + MAX_ALTITUDE);
    controls.minPolarAngle = 0.28;
    controls.maxPolarAngle = Math.PI - 0.28;
  }

  // Use a tight depth range for the actual globe, rather than a distant sky
  // sphere. This also increases depth-buffer precision at extreme zoom.
  tuneDepth(camera, radius);

  let visible = true;
  let ready = false;
  let paused = false;
  let idleTimer = 0;
  function pause() {
    window.clearTimeout(idleTimer);
    if (!paused) {
      world.pauseAnimation();
      paused = true;
    }
  }
  function wake() {
    if (!visible || document.hidden) return;
    if (paused) {
      paused = false;
      world.resumeAnimation();
    }
    window.clearTimeout(idleTimer);
    if (ready) idleTimer = window.setTimeout(pause, 900);
  }
  function setVisible(value) {
    visible = value;
    if (value) wake();
    else pause();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
    else wake();
  });
  controls?.addEventListener('change', wake);
  controls?.addEventListener('start', () => {
    buttonTweenUntil = 0;
    targetAltitude = world.pointOfView().altitude;
    wake();
  });

  // Capture the tessellated caps once, then replace thousands of separate
  // render objects with two indexed meshes. Keep the library's static
  // polygons as a fallback if its internal geometry layout ever changes.
  world.enablePointerInteraction(false);
  const parts = await collectPolygonParts(world, features);
  if (parts) {
    try {
      surface = buildSurface(parts, STYLE, active);
    } catch (error) {
      console.warn('[catlas] globe batching unavailable', error);
    }
  }
  if (surface) {
    for (const part of parts) part.node.visible = false;
    world.scene().add(...surface.objects);
    world.polygonsData([]);
  } else {
    world.enablePointerInteraction(interactive);
    if (interactive) host.addEventListener('pointermove', wake);
  }
  ready = true;
  wake();

  if (surface && interactive) {
    const canvas = world.renderer().domElement;
    const pick = countryPicker(features);
    function featureAt(event) {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const position = pickGlobe(world, event.clientX - rect.left,
        event.clientY - rect.top, rect.width, rect.height);
      return position ? pick(position.lat, position.lng) : null;
    }
    let down = null;
    let moved = false;
    let pending = null;
    let hoverFrame = 0;
    canvas.addEventListener('pointerdown', event => {
      if (down) moved = true;
      else {
        down = { x: event.clientX, y: event.clientY };
        moved = false;
      }
      hover(null);
      wake();
    });
    canvas.addEventListener('pointermove', event => {
      if (down) {
        if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) moved = true;
        return;
      }
      if (event.pointerType === 'touch') return;
      pending = event;
      if (!hoverFrame) hoverFrame = window.requestAnimationFrame(() => {
        hoverFrame = 0;
        if (!dragging && pending) {
          if (hover(featureAt(pending))) wake();
        }
      });
    });
    canvas.addEventListener('pointerleave', () => {
      pending = null;
      hover(null);
      wake();
    });
    window.addEventListener('pointerup', () => { down = null; });
    window.addEventListener('pointercancel', () => { down = null; moved = true; });
    canvas.addEventListener('click', event => {
      if (moved || !onSelect) return;
      const country = matchCountry(featureAt(event), countries);
      if (country) onSelect(country);
    });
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
    zoomReadout = el('span', {
      class: 'ct-globe-zoom-level',
      'aria-hidden': 'true',
    });

    zoomOut.addEventListener('click', () => moveTo(targetAltitude * 1.2));
    zoomIn.addEventListener('click', () => moveTo(targetAltitude / 1.2));
    zoom.append(zoomOut, zoomReadout, zoomIn);
    host.append(zoom);
    updateZoomUI(targetAltitude);
  }

  const marks = interactive
    ? mountMarks(host, world, features, countries, {
        onHover: (payload) => {
          hover(payload.feature);
          wake();
        },
        onSelect,
      })
    : null;

  function resize() {
    const rect = host.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    world.width(Math.round(rect.width)).height(Math.round(rect.height));
    wake();
    if (marks) marks.invalidate();
  }

  resize();
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(resize).observe(host);
  } else {
    window.addEventListener('resize', resize);
  }

  host.addEventListener('pointerdown', () => {
    dragging = true;
    host.classList.add('is-dragging');
    wake();
  });
  const release = () => {
    dragging = false;
    host.classList.remove('is-dragging');
  };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
  host.addEventListener('wheel', wake, { passive: true });

  return {
    world,
    resize,
    setVisible,
    setPointOfView(next, duration = 700) {
      const altitude = Math.max(
        MIN_ALTITUDE,
        Math.min(MAX_ALTITUDE, next.altitude ?? 1.3),
      );
      wake();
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

  let dockAtlas = null;
  createGlobe(dockGlobe, {
    countries,
    interactive: false,
    highlight: country,
    pointOfView: { ...center, altitude: 1.42 },
  }).then(atlas => {
    dockAtlas = atlas;
    dockAtlas?.setVisible(!isOpen);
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
  let overlayAtlas = null;
  let isOpen = false;
  let returnFocus = null;

  function build() {
    caption = el('p', { class: 'ct-overlay-caption' });
    globeHost = el('div', {
      class: 'ct-overlay-globe',
      role: 'group',
      'aria-label':
        'Globe. Drag to rotate, scroll or pinch to zoom. Hover a country to read its name and click to open its entry.',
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
      pointOfView: { ...center, altitude: 1.72 },
      onHover({ feature, country: hovered }) {
        fillCaption(caption, feature, hovered);
      },
      onSelect(selected) {
        window.location.assign(siteURL(selected.url));
      },
    }).then(atlas => {
      overlayAtlas = atlas;
      overlayAtlas?.setVisible(isOpen);
    }).catch((error) => console.warn('[catlas] globe unavailable', error));
  }

  function open() {
    if (!overlay) build();
    returnFocus = document.activeElement;
    isOpen = true;
    overlay.dataset.open = 'true';
    dockAtlas?.setVisible(false);
    overlayAtlas?.setVisible(true);
    document.body.style.overflow = 'hidden';
    const input = overlay.querySelector('.ct-search-input');
    if (input) window.setTimeout(() => input.focus(), 140);
  }

  function close() {
    if (!overlay || !isOpen) return;
    isOpen = false;
    overlay.dataset.open = 'false';
    overlayAtlas?.setVisible(false);
    dockAtlas?.setVisible(true);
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
