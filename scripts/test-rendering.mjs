import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { LAND_ALTITUDE, LAND_RESOLUTION, buildSurface, collectPolygonParts, countryPicker, pickGlobe, tuneDepth } from '../static/js/globe-mesh.js';
import { mountField } from '../static/js/field.js';
import { mountGallery } from '../static/js/gallery.js';
import { mountHoverPreview } from '../static/js/hover-preview.js';
import { COUNTRY_DETAIL_ZOOM, DETAIL_SIZE, zoomPercent, microstateFootprints, projectFootprint, canAssist, nearestFootprint, detailSize, detailTransform } from '../static/js/microstates.js';

// Exercise the exact tessellator shipped to browsers, without requiring a
// WebGL driver. These symbols are version-pinned to globe.gl 2.46.2; a vendor
// upgrade must revalidate both the batching adapter and triangle clearance.
const vendor = readFileSync(new URL('../static/vendor/globe.gl.min.js', import.meta.url), 'utf8');
assert.ok(vendor.includes('return f3});'), 'update the test adapter for the new globe.gl version');
globalThis.window = globalThis;
globalThis.self = globalThis;
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};
const module = { exports: {} };
vm.runInThisContext('(function(module,exports){' + vendor.replace(
  'return f3});',
  'return {PolygonGeometry:Ly,OutlineGeometry:d_,Mesh:zi,LineSegments:ps,MeshBasicMaterial:Ni,LineBasicMaterial:ns,PerspectiveCamera:vo,getCoords:UY,toGeoCoords:BY};});',
) + '})')(module, module.exports);
const three = module.exports;
const { features } = JSON.parse(readFileSync(new URL('../static/data/countries-50m.geojson', import.meta.url)));
const parts = [];
let longestEdge = 0;
for (const feature of features) {
  const polygons = feature.geometry.type === 'Polygon'
    ? [feature.geometry.coordinates] : feature.geometry.coordinates;
  for (const coordinates of polygons) {
    const cap = new three.Mesh(new three.PolygonGeometry(
      coordinates, 0, 100, false, true, false, LAND_RESOLUTION,
    ), [new three.MeshBasicMaterial()]);
    const line = new three.LineSegments(new three.OutlineGeometry(
      { type: 'Polygon', coordinates }, 100, LAND_RESOLUTION,
    ), new three.LineBasicMaterial());
    const node = { __globeObjType: 'polygon', __data: { data: feature }, children: [cap, line] };
    parts.push({ feature, cap, line, node });
    const { array } = cap.geometry.attributes.position;
    const index = cap.geometry.index.array;
    for (let i = 0; i < index.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const a = index[i + k] * 3, b = index[i + (k + 1) % 3] * 3;
        longestEdge = Math.max(longestEdge, Math.hypot(
          array[a] - array[b], array[a + 1] - array[b + 1], array[a + 2] - array[b + 2],
        ));
      }
    }
  }
}
// For any convex combination of three radius-R vertices, squared radius is
// at least R² - (max edge length)²/3. This bounds every triangle, not just
// the vertices, so land cannot intersect the ocean from any camera angle.
const clearance = Math.sqrt(100 ** 2 - longestEdge ** 2 / 3) * (1 + LAND_ALTITUDE);
assert.ok(clearance > 100, 'cap triangles must stay entirely above the ocean');
const collected = await collectPolygonParts({
  scene: () => ({ traverse: fn => parts.forEach(p => fn(p.node)) }),
}, features);
assert.equal(collected.length, parts.length);
const style = { land: '#d8d4cb', landHover: '#8d867a', border: '#ffffff', borderHover: '#6c665c' };
const surface = buildSurface(collected, style, null);
assert.equal(surface.objects.length, 2);
const cap = surface.objects[0].geometry;
const before = cap.attributes.position.array.slice();
const originalColors = cap.attributes.color.array.slice();
// All unselected land, including tiny sovereign states, uses the exact same
// fill. The previous screen-space overlay had its own, darker color.
const landColor = Array.from(originalColors.slice(0, 3));
for (let i = 0; i < originalColors.length; i += 3) {
  assert.ok(originalColors[i] === landColor[0] &&
    originalColors[i + 1] === landColor[1] &&
    originalColors[i + 2] === landColor[2], 'all country fills must match');
}
surface.highlight(features[0]);
assert.notDeepEqual(cap.attributes.color.array, originalColors);
assert.deepEqual(cap.attributes.position.array, before);
surface.highlight(null);
assert.deepEqual(cap.attributes.color.array, originalColors);
console.log(`Globe: ${parts.length} polygon parts → two batches; minimum radius ≥ ${clearance.toFixed(4)} (ocean 100).`);

const pick = countryPicker(features);
for (const [lat, lng, expected] of [
  [59.91, 10.75, 'Norway'], [48.86, 2.35, 'France'], [51.5, -0.12, 'United Kingdom'],
  [-33.9, 151.2, 'Australia'], [-15.79, -47.88, 'Brazil'], [35.68, 139.69, 'Japan'],
  [0, -140, undefined],
]) {
  assert.equal(pick(lat, lng)?.properties.NAME, expected);
}
const camera = new three.PerspectiveCamera(50, 1, 0.1, 1100);
const world = { camera: () => camera, getGlobeRadius: () => 100, toGeoCoords: three.toGeoCoords };
for (const altitude of [0.02, 1.95, 8]) {
  const expected = { lat: 59.91, lng: 10.75 };
  camera.position.copy(three.getCoords(expected.lat, expected.lng, altitude));
  camera.lookAt(0, 0, 0);
  tuneDepth(camera, 100);
  assert.ok(camera.near < camera.position.length() - 100 * (1 + LAND_ALTITUDE));
  assert.ok(camera.far > camera.position.length() + 100 * (1 + LAND_ALTITUDE));
  const hit = pickGlobe(world, 300, 300, 600, 600);
  assert.ok(Math.abs(hit.lat - expected.lat) < 0.0001 && Math.abs(hit.lng - expected.lng) < 0.0001);
  assert.equal(pick(hit.lat, hit.lng)?.properties.NAME, 'Norway');
}
console.log('Country picking: land, ocean and all zoom extremes passed.');

const footprints = microstateFootprints(features);
const findFootprint = name => footprints.find(p => p.feature.properties.NAME === name);
const vatican = findFootprint('Vatican');
const sanMarino = findFootprint('San Marino');
assert.ok(vatican.extent > 0);
assert.ok(vatican.path?.startsWith('M'), 'Vatican has a real detail silhouette');
assert.ok(findFootprint('Luxembourg').path, 'all small sovereign states have a detail outline if needed');
assert.ok(!findFootprint('Guam'), 'dependent territories must not get assisted targets');
assert.equal(pick(vatican.lat, vatican.lng), vatican.feature);
function screenProjection(lat, lng) {
  const v = camera.position.clone().copy(three.getCoords(lat, lng, LAND_ALTITUDE)).project(camera);
  return { x: (v.x + 1) * 300, y: (1 - v.y) * 300 };
}
let previousSize = 0;
let previousDisplayed = 0;
const baseAltitude = 1.72;
for (const zoomLevel of [100, 499, 500, 501, 1000, 8600]) {
  const altitude = baseAltitude / (zoomLevel / 100);
  const zoom = zoomPercent(baseAltitude, altitude);
  assert.equal(zoom, zoomLevel);
  camera.position.copy(three.getCoords(vatican.lat, vatican.lng, altitude));
  camera.lookAt(0, 0, 0);
  tuneDepth(camera, 100);
  camera.updateMatrixWorld();
  const point = projectFootprint(vatican, screenProjection);
  assert.ok(point.size > previousSize, 'the actual silhouette must grow as the camera zooms in');
  previousSize = point.size;
  assert.ok(Math.abs(point.x - 300) < 0.001 && Math.abs(point.y - 300) < 0.001);
  const displayed = detailSize(vatican, point.size, zoom);
  assert.ok(displayed >= previousDisplayed, 'displayed microstates must never shrink on zoom');
  previousDisplayed = displayed;
  if (zoom < COUNTRY_DETAIL_ZOOM) assert.equal(displayed, point.size, 'no exaggeration below 500%');
  else {
    assert.equal(displayed, Math.max(DETAIL_SIZE, point.size));
    assert.match(detailTransform(vatican, point, displayed), /^matrix\(/);
  }
  const enabled = canAssist(displayed, zoom);
  if (zoom < COUNTRY_DETAIL_ZOOM) assert.equal(enabled, false);
  if (zoom === COUNTRY_DETAIL_ZOOM) assert.equal(enabled, true);
  const target = { ...point, size: displayed, feature: vatican.feature, enabled };
  assert.equal(nearestFootprint([target], point.x + 4, point.y), enabled ? vatican.feature : null);
  assert.equal(nearestFootprint([target], point.x + 12, point.y), null);
  if (zoom === COUNTRY_DETAIL_ZOOM) {
    const mobile = detailSize(vatican, point.size / 2, zoom);
    assert.ok(mobile >= DETAIL_SIZE && canAssist(mobile, zoom), 'Vatican should be visible at 500% on a small screen');
  }
}
// Opening altitudes can differ between globe views. The printed percentage
// always determines when details appear, not an absolute camera distance.
for (const base of [1.3, 1.72, 1.95, 2.5]) {
  assert.equal(zoomPercent(base, base / 5), COUNTRY_DETAIL_ZOOM);
}
for (const marker of footprints) {
  camera.position.copy(three.getCoords(marker.lat, marker.lng, baseAltitude / 5));
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const projected = projectFootprint(marker, screenProjection);
  assert.ok(projected.size > 0, marker.feature.properties.NAME);
  for (const estimatedSize of [projected.size, projected.size / 2]) {
    const displayed = detailSize(marker, estimatedSize, COUNTRY_DETAIL_ZOOM);
    assert.ok(displayed >= DETAIL_SIZE, marker.feature.properties.NAME);
    if (estimatedSize >= DETAIL_SIZE) assert.equal(displayed, estimatedSize);
    else assert.ok(marker.path && canAssist(displayed, COUNTRY_DETAIL_ZOOM));
  }
}
assert.equal(canAssist(8, 499), false, 'no artificial targets below 500%');
assert.equal(canAssist(16, 500), false, 'readable polygons need no assistance');
const nearby = [
  { feature: vatican.feature, x: 300, y: 300, size: 4, enabled: true },
  { feature: sanMarino.feature, x: 305, y: 300, size: 4, enabled: true },
];
for (const point of nearby) {
  assert.equal(nearestFootprint(nearby, point.x, point.y), point.feature);
}
nearby[0].enabled = false;
assert.notEqual(nearestFootprint(nearby, nearby[0].x, nearby[0].y), vatican.feature);
console.log('Microstates: 500% visibility threshold, all small countries, natural growth and close-neighbor selection passed.');

// Run the mascot's actual state machine with a deterministic clock. A fake
// canvas is enough to exercise layout, drawing and pointer-independent state.
let clock = 0;
let id = 0;
const callbacks = new Map();
const storage = new Map();
globalThis.performance = { now: () => clock };
Date.now = () => 1_800_000_000_000 + clock;
Math.random = () => 0.5;
const ctx = { clearRect() {}, fillRect() {} };
const element = () => ({
  width: 300, height: 150, append() {}, setAttribute() {}, addEventListener() {},
  getContext: () => ctx, getBoundingClientRect: () => ({ width: 960, height: 168 }),
});
globalThis.document = { hidden: false, createElement: element, addEventListener() {} };
globalThis.window = {
  localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
  matchMedia: () => ({ matches: false }), addEventListener() {}, setInterval() {},
  setTimeout(fn, delay) { callbacks.set(++id, { fn, at: clock + delay }); return id; },
  clearTimeout(id) { callbacks.delete(id); },
};
function advance(ms) {
  const end = clock + ms;
  while (callbacks.size) {
    const [key, task] = [...callbacks].sort((a, b) => a[1].at - b[1].at)[0];
    if (task.at > end) break;
    clock = task.at;
    callbacks.delete(key);
    task.fn();
  }
  clock = end;
}
const cat = mountField(element());
assert.equal(cat.getState().state, 'sleep');
const bed = cat.getState().x;
cat.pet();
assert.equal(cat.getState().state, 'wake');
advance(1600);
assert.equal(cat.getState().state, 'walk');
assert.ok(cat.getState().x < bed);
advance(3500);
assert.equal(cat.getState().state, 'sit');
cat.pet();
assert.equal(cat.getState().state, 'pet');
advance(1600);
assert.equal(cat.getState().state, 'sit');
cat.schedule.until = Date.now();
advance(160);
const returning = cat.getState();
assert.equal(returning.state, 'walk');
assert.equal(returning.goal, 'settle');
advance(800);
assert.ok(cat.getState().x > returning.x && cat.getState().walkT > returning.walkT);
advance(5000);
assert.equal(cat.getState().state, 'sleep');
assert.equal(cat.getState().x, bed);
cat.stop();
assert.equal(callbacks.size, 0);
console.log('Cat: sleep → wake → walk → sit → pet → uninterrupted walk home → sleep passed.');

// Exercise the main-page hover preview state machine with deterministic timers,
// fake DOM nodes and controlled image loading.
function fakeClassList() {
  const set = new Set();
  return {
    add: (...names) => names.forEach(n => set.add(n)),
    remove: (...names) => names.forEach(n => set.delete(n)),
    toggle: (name, force) => {
      const on = force === undefined ? !set.has(name) : Boolean(force);
      if (on) set.add(name);
      else set.delete(name);
      return on;
    },
    contains: name => set.has(name),
  };
}
function fakeNode(tag = 'div') {
  const listeners = new Map();
  const node = {
    tagName: tag.toUpperCase(),
    className: '',
    textContent: '',
    style: {},
    dataset: {},
    offsetWidth: 200,
    offsetHeight: 150,
    children: [],
    classList: fakeClassList(),
    setAttribute(key, value) { node[key] = value; },
    removeAttribute(key) { delete node[key]; },
    getBoundingClientRect() { return { width: 320, height: 240 }; },
    append(...items) { node.children.push(...items); },
    replaceChildren(...items) { node.children = items; },
    remove() { node.removed = true; },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of [...(listeners.get(type) || [])]) {
        fn({ target: node, ...event });
      }
    },
  };
  return node;
}

const rafQueue = new Map();
let rafId = 0;
function flushRaf() {
  const entries = [...rafQueue.entries()];
  rafQueue.clear();
  for (const [, fn] of entries) fn(clock);
}
async function flushMicrotasks() {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

const previewBody = fakeNode('body');
const previewHost = fakeNode('div');
const previewDoc = {
  hidden: false,
  body: previewBody,
  createElement: tag => fakeNode(tag),
  addEventListener: previewBody.addEventListener,
  removeEventListener: previewBody.removeEventListener,
};
const previewWin = {
  innerWidth: 1280,
  innerHeight: 800,
  addEventListener: fakeNode('win').addEventListener,
  removeEventListener: fakeNode('win').removeEventListener,
  setTimeout: globalThis.window.setTimeout,
  clearTimeout: globalThis.window.clearTimeout,
  requestAnimationFrame(fn) { rafQueue.set(++rafId, fn); return rafId; },
  cancelAnimationFrame(id) { rafQueue.delete(id); },
};
globalThis.document = previewDoc;

const loads = [];
const pendingLoads = [];
const mockLoadImage = src => new Promise((resolve, reject) => {
  loads.push(src);
  pendingLoads.push({ src, resolve, reject });
});
async function resolveLatestLoad() {
  const job = pendingLoads.pop();
  assert.ok(job, 'expected pending image load');
  const img = fakeNode('img');
  img.src = job.src;
  if (/\/0[1-8]\.svg$/.test(job.src)) img.classList.add('is-placeholder');
  job.resolve(img);
  await flushMicrotasks();
  return img;
}

const makeCountry = (slug, ext = 'webp') => ({
  slug,
  name: slug,
  images: Array.from({ length: 8 }, (_, i) => ({
    src: `static/images/${slug}/0${i + 1}.${ext}`,
    alt: `${slug} ${i + 1}`,
  })),
});
const countriesList = ['france', 'germany', 'switzerland', 'italy', 'austria', 'czechia']
  .map(slug => makeCountry(slug, slug === 'germany' ? 'svg' : 'webp'));
const [france, germany, switzerland, italy, austria, czechia] = countriesList;
const featuresMap = new Map(countriesList.map(c => [c.slug, { properties: { NAME: c.name } }]));
let randomSeq = 0;
const preview = mountHoverPreview(previewHost, {
  document: previewDoc,
  window: previewWin,
  container: previewBody,
  now: () => clock,
  random: () => { randomSeq = (randomSeq + 0.37) % 1; return randomSeq; },
  prefersReducedMotion: () => false,
  requestAnimationFrame: previewWin.requestAnimationFrame,
  cancelAnimationFrame: previewWin.cancelAnimationFrame,
  loadImage: mockLoadImage,
});

// 1. Settle on France -> loads one random image and fades in next to cursor.
previewHost.dispatch('pointermove', { clientX: 400, clientY: 300, pointerType: 'mouse' });
preview.setTarget({ feature: featuresMap.get('france'), country: france });
advance(25);
assert.equal(loads.length, 0, 'must wait for dwell before loading');
advance(25);
assert.equal(loads.length, 1);
assert.match(loads[0], /^static\/images\/france\/0[1-8]\.webp$/);
assert.equal(preview.getState().state, 'hidden', 'must wait for image load/decode before fading in');
await resolveLatestLoad();
flushRaf();
assert.equal(preview.getState().state, 'visible');
assert.equal(preview.getState().shownCountry, france);
assert.ok(preview.getState().card.classList.contains('is-visible'));
assert.equal(preview.getState().card.style.transform, 'translate3d(420.0px, 318.0px, 0)');
const firstFranceSrc = loads[0];

// 2. Move to Germany -> France blurs out on leaving layer while Germany blooms in fast on top.
const franceCard = preview.getState().card;
previewHost.dispatch('pointermove', { clientX: 430, clientY: 310, pointerType: 'mouse' });
preview.setTarget({ feature: featuresMap.get('germany'), country: germany });
assert.equal(preview.getState().state, 'fading-out');
assert.equal(preview.getState().leavingCount, 1);
assert.equal(franceCard.classList.contains('is-visible'), false);
assert.ok(franceCard.classList.contains('is-leaving'));
advance(50);
assert.equal(loads.length, 2);
assert.match(loads[1], /^static\/images\/germany\/0[1-8]\.svg$/);
const germanyImg = await resolveLatestLoad();
assert.ok(germanyImg.classList.contains('is-placeholder'));
flushRaf();
assert.equal(preview.getState().state, 'visible');
assert.equal(preview.getState().shownCountry, germany);
assert.equal(preview.getState().leavingCount, 1, 'outgoing card continues gentle blur-out in parallel');
assert.ok(preview.getState().card.classList.contains('is-visible'));
franceCard.dispatch('transitionend', { propertyName: 'opacity' });
assert.equal(preview.getState().leavingCount, 0);
assert.equal(franceCard.removed, true);

// 3. Re-hover France after ocean exit -> avoids repeating the exact previous France image.
preview.setTarget({ feature: null, country: null });
advance(40);
assert.equal(preview.getState().state, 'fading-out');
advance(370);
assert.equal(preview.getState().state, 'hidden');
previewHost.dispatch('pointermove', { clientX: 410, clientY: 305, pointerType: 'mouse' });
preview.setTarget({ feature: featuresMap.get('france'), country: france });
advance(50);
assert.equal(loads.length, 3);
assert.notEqual(loads[2], firstFranceSrc, 're-hovering a country should pick a different image');
await resolveLatestLoad();
flushRaf();
assert.equal(preview.getState().state, 'visible');

// 4. Rapidly sweep/jump across many countries -> fades out active card, skips intermediates, shows final only.
const loadsBeforeSweep = loads.length;
const sweep = [
  [germany, 520, 310],
  [switzerland, 610, 320],
  [italy, 700, 330],
  [austria, 790, 340],
  [czechia, 860, 345],
];
for (const [country, x, y] of sweep) {
  advance(35);
  previewHost.dispatch('pointermove', { clientX: x, clientY: y, pointerType: 'mouse' });
  preview.setTarget({ feature: featuresMap.get(country.slug), country });
}
assert.equal(preview.getState().state, 'fading-out');
assert.equal(loads.length, loadsBeforeSweep, 'rapid jumps must not load intermediate countries');
advance(125);
assert.equal(loads.length, loadsBeforeSweep, 'must still wait for calm settle after rapid hops');
advance(25);
assert.equal(loads.length, loadsBeforeSweep + 1, 'only the settled destination country loads');
assert.match(loads[loads.length - 1], /^static\/images\/czechia\/0[1-8]\.webp$/);
await resolveLatestLoad();
flushRaf();
assert.equal(preview.getState().state, 'visible');
assert.equal(preview.getState().shownCountry, czechia);

// 5. Rapid wheel scrolling suppresses preview until scrolling settles on final country.
previewHost.dispatch('pointermove', { clientX: 500, clientY: 250, pointerType: 'mouse' });
preview.setTarget({ feature: featuresMap.get('france'), country: france });
advance(20);
const loadsBeforeWheel = loads.length;
for (const country of [germany, switzerland, italy]) {
  previewHost.dispatch('wheel', { clientX: 500, clientY: 250 });
  preview.setTarget({ feature: featuresMap.get(country.slug), country });
  advance(50);
}
assert.equal(loads.length, loadsBeforeWheel, 'must not load while rapidly wheeling');
advance(145);
assert.equal(loads.length, loadsBeforeWheel + 1);
assert.match(loads[loads.length - 1], /^static\/images\/italy\/0[1-8]\.webp$/);
await resolveLatestLoad();
flushRaf();
assert.equal(preview.getState().state, 'visible');
assert.equal(preview.getState().shownCountry, italy);

// 6. Brief ocean gap keeps current country steady; real ocean exit or drag hides; stale loads ignored.
preview.setTarget({ feature: null, country: null });
advance(25);
preview.setTarget({ feature: featuresMap.get('italy'), country: italy });
advance(60);
assert.equal(preview.getState().state, 'visible', 'brief water gap must not flicker');

previewHost.dispatch('pointerdown');
assert.equal(preview.getState().state, 'fading-out');
advance(370);
assert.equal(preview.getState().state, 'hidden');

// Stale load after leaving country must not reveal.
previewHost.dispatch('pointermove', { clientX: 1230, clientY: 770, pointerType: 'mouse' });
preview.setTarget({ feature: featuresMap.get('austria'), country: austria });
advance(300);
assert.equal(loads.length, loadsBeforeWheel + 2);
preview.setTarget({ feature: null, country: null });
await resolveLatestLoad();
flushRaf();
assert.equal(preview.getState().state, 'hidden');

// Edge flipping near bottom-right corner keeps preview inside viewport bounds.
previewHost.dispatch('pointermove', { clientX: 1230, clientY: 770, pointerType: 'mouse' });
preview.setTarget({ feature: featuresMap.get('austria'), country: austria });
advance(300);
await resolveLatestLoad();
flushRaf();
assert.equal(preview.getState().state, 'visible');
assert.equal(preview.getState().card.style.transform, 'translate3d(1010.0px, 602.0px, 0)');

// Touch input clears preview.
const lastCard = preview.getState().card;
previewHost.dispatch('pointermove', { clientX: 200, clientY: 200, pointerType: 'touch' });
assert.equal(preview.getState().state, 'fading-out');
advance(370);
assert.equal(lastCard.removed, true);

preview.stop();
assert.equal(callbacks.size, 0);
assert.equal(preview.getState().state, 'hidden');
console.log('Hover preview: random image, cross-dissolve handoff, rapid sweep/wheel suppression, edge clamp and teardown passed.');

// Exercise the article CoverFlow gallery spring, 3D geometry and drag velocity.
previewWin.matchMedia = () => ({ matches: false });
globalThis.window = previewWin;
globalThis.requestAnimationFrame = previewWin.requestAnimationFrame;
globalThis.cancelAnimationFrame = previewWin.cancelAnimationFrame;

const galleryHost = fakeNode('div');
const gallery = mountGallery(galleryHost, france.images);
const initial = gallery.getState();
assert.equal(initial.index, 0);
assert.equal(initial.cards.length, 8);
assert.match(initial.cards[0].style.transform, /rotateY\(0\.00deg\) scale\(1\.000\)/);
assert.equal(initial.cards[0].style.opacity, '1.000');
assert.equal(initial.cards[0].style.filter, undefined);
assert.match(initial.cards[1].style.transform, /rotateY\(-[0-9.]+deg\) scale\(0\.880\)/);
assert.equal(initial.cards[1].style.opacity, '0.750');
assert.equal(initial.cards[2].style.opacity, '0.500');
assert.equal(initial.cards[4].style.opacity, '0.000');
assert.equal(initial.cards[4].disabled, true);

gallery.next();
let maxPos = 0;
for (let step = 0; step < 60; step += 1) {
  clock += 16;
  flushRaf();
  maxPos = Math.max(maxPos, gallery.getState().position);
}
assert.ok(maxPos <= 1.001, 'critically damped CoverFlow spring must not overshoot');
assert.equal(gallery.getState().animating, false, 'spring should settle promptly');
assert.equal(gallery.getState().position, 1);
assert.equal(gallery.getState().shownIndex, 1);
assert.match(gallery.getState().cards[0].style.transform, /rotateY\([0-9.]+deg\)/);

// Clicking a visible flanking card glides to it; drag velocity carries forward cleanly.
gallery.getState().cards[3].dispatch('click', { stopPropagation() {} });
for (let step = 0; step < 65; step += 1) {
  clock += 16;
  flushRaf();
}
assert.equal(gallery.getState().position, 3);
assert.equal(gallery.getState().shownIndex, 3);

const stage = galleryHost.children[0];
stage.dispatch('pointerdown', { button: 0, clientX: 200 });
clock += 16;
stage.dispatch('pointermove', { clientX: 140 });
clock += 16;
stage.dispatch('pointermove', { clientX: 80 });
stage.dispatch('pointerup', {});
for (let step = 0; step < 65; step += 1) {
  clock += 16;
  flushRaf();
}
assert.ok(gallery.getState().index >= 4, 'swipe velocity should advance cleanly');
assert.equal(gallery.getState().animating, false);
gallery.stop();
assert.equal(rafQueue.size, 0);
console.log('Gallery: 3D CoverFlow perspective, critically damped spring, click & swipe passed.');
