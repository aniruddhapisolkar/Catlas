import { largestPolygon } from './countries.js';
import { SOVEREIGN } from './sovereign.js';

const MIN_READABLE_SIZE = 2.5;
const MAX_ASSIST_SIZE = 16;
export const MAX_ASSIST_ALTITUDE = 0.4;
const MIN_HIT_RADIUS = 6;
const MAX_EXTENT = 14;
const DETAIL_ALTITUDE = 0.12;
const DETAIL_EXTENT = 0.12;
const DETAIL_SIZE = 8;

/* Measure the actual largest land component. Only the truly tiny states
   qualify for a close-up detail outline, made from their real geometry. */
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
    const path = extent <= DETAIL_EXTENT ? box.rings.map(ring =>
      ring.map(([x, y], i) =>
        `${i ? 'L' : 'M'}${((x - lng) * cosLat / extent).toFixed(6)},${((lat - y) / extent).toFixed(6)}`
      ).join('') + 'Z'
    ).join('') : null;
    footprints.push({ feature, lat, lng, cosLat, extent, width, height, path });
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
  return { x: point.x, y: point.y, size, a, b, c, d };
}

/* No enlargement at world zoom. At close zoom the smallest states can grow
   up to 3x, but never larger than an 8px detail outline. The displayed size
   is monotonic: it grows, plateaus briefly, then the real geometry takes over. */
export function detailSize(marker, size, altitude) {
  if (!marker.path || altitude > DETAIL_ALTITUDE || !(size > 0)) return size;
  return Math.max(size, Math.min(DETAIL_SIZE, size * 3));
}

export function detailTransform(marker, point, size) {
  const factor = marker.extent * size / point.size;
  const { a, b, c, d, x, y } = point;
  return `matrix(${a * factor} ${b * factor} ${c * factor} ${d * factor} ${x} ${y})`;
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
