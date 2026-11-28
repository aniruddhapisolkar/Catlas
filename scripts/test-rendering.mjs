import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { LAND_ALTITUDE, LAND_RESOLUTION, buildSurface, collectPolygonParts, countryPicker, pickGlobe, tuneDepth } from '../static/js/globe-mesh.js';
import { mountField } from '../static/js/field.js';
import { microstateFootprints, projectFootprint, canAssist, nearestFootprint, detailSize, detailTransform } from '../static/js/microstates.js';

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
assert.ok(!findFootprint('Luxembourg').path, 'larger countries must never be exaggerated');
assert.ok(!findFootprint('Guam'), 'dependent territories must not get assisted targets');
assert.equal(pick(vatican.lat, vatican.lng), vatican.feature);
function screenProjection(lat, lng) {
  const v = camera.position.clone().copy(three.getCoords(lat, lng, LAND_ALTITUDE)).project(camera);
  return { x: (v.x + 1) * 300, y: (1 - v.y) * 300 };
}
let previousSize = 0;
let previousDisplayed = 0;
for (const altitude of [1.72, 0.4, 0.1, 0.02]) {
  camera.position.copy(three.getCoords(vatican.lat, vatican.lng, altitude));
  camera.lookAt(0, 0, 0);
  tuneDepth(camera, 100);
  camera.updateMatrixWorld();
  const point = projectFootprint(vatican, screenProjection);
  assert.ok(point.size > previousSize, 'the actual silhouette must grow as the camera zooms in');
  previousSize = point.size;
  assert.ok(Math.abs(point.x - 300) < 0.001 && Math.abs(point.y - 300) < 0.001);
  const displayed = detailSize(vatican, point.size, altitude);
  assert.ok(displayed >= previousDisplayed, 'displayed microstates must never shrink on zoom');
  previousDisplayed = displayed;
  if (altitude >= 0.4) assert.equal(displayed, point.size, 'no exaggeration at world or regional zoom');
  else {
    assert.ok(displayed >= point.size);
    assert.ok(displayed <= Math.max(8, point.size), 'detail must remain restrained');
    assert.match(detailTransform(vatican, point, displayed), /^matrix\(/);
  }
  const enabled = canAssist(displayed, altitude);
  if (altitude >= 0.4) assert.equal(enabled, false);
  if (altitude === 0.02) assert.equal(enabled, true);
  const target = { ...point, size: displayed, feature: vatican.feature, enabled };
  assert.equal(nearestFootprint([target], point.x + 4, point.y), enabled ? vatican.feature : null);
  assert.equal(nearestFootprint([target], point.x + 12, point.y), null);
  if (altitude === 0.02) {
    const mobile = detailSize(vatican, point.size / 2, altitude);
    assert.ok(mobile >= 5 && canAssist(mobile, altitude), 'Vatican should remain visible and reachable on a small screen');
  }
}
assert.equal(canAssist(8, 1.72), false, 'no artificial targets at world view');
assert.equal(canAssist(16, 0.02), false, 'readable polygons need no assistance');
const nearby = [
  { feature: vatican.feature, x: 300, y: 300, size: 4, enabled: true },
  { feature: sanMarino.feature, x: 305, y: 300, size: 4, enabled: true },
];
for (const point of nearby) {
  assert.equal(nearestFootprint(nearby, point.x, point.y), point.feature);
}
nearby[0].enabled = false;
assert.notEqual(nearestFootprint(nearby, nearby[0].x, nearby[0].y), vatican.feature);
console.log('Microstates: natural growth, zoom-gated hit assistance and close-neighbor selection passed.');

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
