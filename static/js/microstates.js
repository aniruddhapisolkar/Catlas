import { largestPolygon } from './countries.js';
import { SOVEREIGN } from './sovereign.js';

const MIN_READABLE_SIZE = 2.5;
const MAX_ASSIST_SIZE = 16;
export const MAX_ASSIST_ALTITUDE = 0.4;
const MIN_HIT_RADIUS = 6;
const MAX_EXTENT = 14;

/* Measure the actual largest land component. Nothing in this module draws
   or rescales land: the measurements are only for close-up hit testing. */
export function microstateFootprints(features) {
  const footprints = [];
  for (const feature of features) {
    if (!SOVEREIGN.has(feature.properties.NAME)) continue;
    const box = largestPolygon(feature.geometry);
    if (!box) continue;
    const lat = (box.minLat + box.maxLat) / 2;
    const lng = (box.minLng + box.maxLng) / 2;
    const cosLat = Math.cos(lat * Math.PI / 180);
    const width = (box.maxLng - box.minLng) * cosLat;
    const height = box.maxLat - box.minLat;
    const extent = Math.max(width, height);
    if (!(extent > 0 && extent < MAX_EXTENT)) continue;
    footprints.push({ feature, lat, lng, cosLat, extent, width, height });
  }
  return footprints;
}

/* Approximate the true on-screen extent using three projected points. */
export function projectFootprint(marker, project) {
  const { lat, lng, cosLat, width, height } = marker;
  const point = project(lat, lng);
  const step = 0.04;
  const east = project(lat, lng + step / cosLat);
  const south = project(lat - step, lng);
  const a = (east.x - point.x) / step;
  const b = (east.y - point.y) / step;
  const c = (south.x - point.x) / step;
  const d = (south.y - point.y) / step;
  const size = Math.max(
    Math.abs(a) * width + Math.abs(c) * height,
    Math.abs(b) * width + Math.abs(d) * height,
  );
  return { x: point.x, y: point.y, size };
}

/* No artificial targets at world zoom or for subpixel countries. Once the
   real outline is readable, give it a small, invisible selection margin. */
export function canAssist(size, altitude) {
  return altitude <= MAX_ASSIST_ALTITUDE &&
    size >= MIN_READABLE_SIZE && size < MAX_ASSIST_SIZE;
}

export function nearestFootprint(points, x, y) {
  let best = null;
  let distance = Infinity;
  for (const point of points) {
    if (!point.enabled) continue;
    const d = Math.hypot(x - point.x, y - point.y);
    const radius = Math.max(MIN_HIT_RADIUS, point.size / 2 + 2);
    if (d <= radius && d < distance) {
      best = point.feature;
      distance = d;
    }
  }
  return best;
}
