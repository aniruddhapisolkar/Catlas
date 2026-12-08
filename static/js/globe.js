import { el, getJSON, siteURL } from './util.js';
import {
  featureCenter,
  findFeature,
  matchCountry,
  uniqueCountries,
} from './countries.js';
import { mountSearch } from './search.js';
import {
  COUNTRY_DETAIL_ZOOM, microstateFootprints, projectFootprint, canAssist, nearestFootprint,
  detailSize, detailTransform, zoomPercent,
} from './microstates.js';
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

/* Two palettes, chosen from the page theme. Land stays low-contrast in both;
   dark mode keeps the ocean at paper colour so the sphere still reads as a
   printed map rather than a glowing ball. */
const LIGHT = {
  ocean: '#fbf9f4',
  land: '#d8d4cb',
  landHover: '#8d867a',
  border: '#ffffff',
  borderHover: '#6c665c',
  emissive: '#ffffff',
  emissiveIntensity: 0.68,
  specular: '#ffffff',
  shininess: 2,
};

const DARK = {
  ocean: '#181716',
  land: '#4d473f',
  landHover: '#9c8f7d',
  border: '#121110',
  borderHover: '#d8cab4',
  emissive: '#000000',
  emissiveIntensity: 0,
  specular: '#3b3630',
  shininess: 6,
};

function palette() {
  const theme = typeof document !== 'undefined'
    ? document.documentElement?.dataset?.theme
    : null;
  return theme === 'dark' ? DARK : LIGHT;
}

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

/* Invisible close-up selection margins and a restrained detail outline for
   the few states too tiny to distinguish even at regional zoom. */
function mountTargets(host, world, features, zoomBase, colors) {
  if (typeof world.getScreenCoords !== 'function') return null;

  const markers = microstateFootprints(features);
  if (!markers.length) return null;

  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'ct-globe-detail');
  svg.setAttribute('aria-hidden', 'true');
  host.append(svg);
  const nodes = markers.map(marker => {
    const path = marker.path ? document.createElementNS(ns, 'path') : null;
    if (path) {
      path.setAttribute('d', marker.path);
      path.setAttribute('fill-rule', 'evenodd');
      path.setAttribute('vector-effect', 'non-scaling-stroke');
      path.setAttribute('stroke-width', '0.75');
      path.setAttribute('fill', colors.land);
      path.setAttribute('stroke', colors.border);
      path.style.display = 'none';
      svg.append(path);
    }
    return { marker, feature: marker.feature, path, enabled: false, x: 0, y: 0 };
  });
  let frame = 0;
  const radius = world.getGlobeRadius() * (1 + LAND_ALTITUDE);
  const positions = new Map(nodes.map(node => [
    node, world.getCoords(node.marker.lat, node.marker.lng, LAND_ALTITUDE),
  ]));

  function update() {
    frame = 0;
    for (const node of nodes) {
      node.enabled = false;
      if (node.path) node.path.style.display = 'none';
    }
    const rect = host.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    svg.setAttribute('width', String(rect.width));
    svg.setAttribute('height', String(rect.height));

    const camera = world.camera();
    camera.updateMatrixWorld();
    const eye = camera.position;
    const horizon = radius * radius;
    const distance = eye.length();
    const altitude = distance / world.getGlobeRadius() - 1;
    const zoom = zoomPercent(zoomBase, altitude);
    if (zoom < COUNTRY_DETAIL_ZOOM) return;
    const facingThreshold = horizon + (distance * radius - horizon) * 0.04;
    const limb = rect.height / 2 * Math.tan(Math.asin(radius / distance)) /
      Math.tan(camera.fov * Math.PI / 360);
    const project = (lat, lng) => world.getScreenCoords(lat, lng, LAND_ALTITUDE);

    for (const node of nodes) {
      const position = positions.get(node);
      // A surface point is visible exactly when its normal faces the eye.
      // No per-marker raycasts, and no stale visibility during a drag.
      if (eye.dot(position) <= facingThreshold) continue;
      const point = projectFootprint(node.marker, project);
      if (point.x < 0 || point.x > rect.width || point.y < 0 || point.y > rect.height) continue;
      if (Math.hypot(point.x - rect.width / 2, point.y - rect.height / 2) >
          limb - 8) continue;
      const size = detailSize(node.marker, point.size, zoom);
      if (!canAssist(size, zoom)) continue;
      if (node.path && size > point.size) {
        node.path.setAttribute('transform', detailTransform(node.marker, point, size));
        node.path.style.display = '';
      }
      Object.assign(node, point, { size });
      node.enabled = true;
    }
  }

  function invalidate() {
    if (!frame) frame = window.requestAnimationFrame(update);
  }

  world.controls().addEventListener('change', invalidate);
  invalidate();

  let selected = null;

  function paintPaths() {
    for (const node of nodes) {
      if (!node.path) continue;
      const on = node.feature === selected;
      node.path.setAttribute('fill', on ? colors.landHover : colors.land);
      node.path.setAttribute('stroke', on ? colors.borderHover : colors.border);
    }
  }

  return {
    invalidate,
    pick(x, y) {
      return nearestFootprint(nodes, x, y);
    },
    highlight(feature) {
      selected = feature;
      paintPaths();
    },
    setStyle(next) {
      colors = next;
      paintPaths();
    },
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
  let colors = palette();

  let surface = null;
  let targets = null;
  let dragging = false;
  function paint() {
    if (surface) {
      surface.highlight(active);
      return;
    }
    world
      .polygonCapColor((feature) =>
        feature === active ? colors.landHover : colors.land,
      )
      .polygonStrokeColor((feature) =>
        feature === active ? colors.borderHover : colors.border,
      );
  }

  function hover(feature) {
    const next = feature || base;
    if (active === next) return false;
    active = next;
    paint();
    targets?.highlight(active);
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
    zoomReadout.textContent = `${zoomPercent(zoomBase, level)}%`;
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
  function paintMaterial() {
    if (!material) return;
    if (material.color) material.color.set(colors.ocean);
    if (material.emissive) material.emissive.set(colors.emissive);
    if ('emissiveIntensity' in material) {
      material.emissiveIntensity = colors.emissiveIntensity;
    }
    if (material.specular) material.specular.set(colors.specular);
    if ('shininess' in material) material.shininess = colors.shininess;
  }
  paintMaterial();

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
      surface = buildSurface(parts, colors, active);
    } catch (error) {
      console.warn('[catlas] globe batching unavailable', error);
    }
  }
  if (surface) {
    for (const part of parts) part.node.visible = false;
    world.scene().add(...surface.objects);
    world.polygonsData([]);
  }
  ready = true;
  wake();

  if (interactive) {
    const canvas = world.renderer().domElement;
    const pick = countryPicker(features);
    function featureAt(event) {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const assisted = targets?.pick(x, y);
      if (assisted) return assisted;
      const position = pickGlobe(world, x, y, rect.width, rect.height);
      return position ? pick(position.lat, position.lng) : null;
    }
    let down = null;
    let moved = false;
    let pending = null;
    let wheelPointer = null;
    let wheelUntil = 0;
    let hoverFrame = 0;
    function scheduleHover(event) {
      pending = event;
      if (!hoverFrame) hoverFrame = window.requestAnimationFrame(() => {
        hoverFrame = 0;
        if (!dragging && !down && pending) {
          if (hover(featureAt(pending))) wake();
        }
      });
    }
    canvas.addEventListener('pointerdown', event => {
      if (down) moved = true;
      else {
        down = { x: event.clientX, y: event.clientY };
        moved = false;
      }
      pending = null;
      wheelPointer = null;
      wheelUntil = 0;
      hover(null);
      wake();
    });
    canvas.addEventListener('pointermove', event => {
      if (down) {
        if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) moved = true;
        return;
      }
      if (event.pointerType === 'touch') return;
      if (wheelPointer) {
        wheelPointer = { clientX: event.clientX, clientY: event.clientY };
      }
      scheduleHover(event);
    });
    canvas.addEventListener('wheel', event => {
      if (down || dragging) return;
      wheelPointer = { clientX: event.clientX, clientY: event.clientY };
      wheelUntil = performance.now() + 500;
      scheduleHover(wheelPointer);
    }, { passive: true });
    controls?.addEventListener('change', () => {
      if (!down && !dragging && wheelPointer && performance.now() < wheelUntil) {
        scheduleHover(wheelPointer);
      }
    });
    canvas.addEventListener('pointerleave', () => {
      pending = null;
      wheelPointer = null;
      wheelUntil = 0;
      hover(null);
      wake();
    });
    window.addEventListener('pointerup', () => { down = null; });
    window.addEventListener('pointercancel', () => {
      down = null;
      moved = true;
      wheelPointer = null;
      wheelUntil = 0;
    });
    canvas.addEventListener('click', event => {
      if (moved) return;
      const feature = featureAt(event);
      const country = matchCountry(feature, countries);
      if (country && onSelect) onSelect(country);
      else if (hover(feature)) wake();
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

  targets = interactive
    ? mountTargets(host, world, features, zoomBase, colors)
    : null;

  function resize() {
    const rect = host.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    world.width(Math.round(rect.width)).height(Math.round(rect.height));
    wake();
    if (targets) targets.invalidate();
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

  /* leafpress emits this for the nav switch and for OS-level changes while
     the preference is "Auto". Repaint every layer, not just the polygons. */
  function applyTheme() {
    colors = palette();
    paint();
    surface?.recolor(colors);
    targets?.setStyle(colors);
    paintMaterial();
    wake();
  }
  document.addEventListener('lp:themechange', applyTheme);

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
