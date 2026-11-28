import { largestPolygon } from './countries.js';
import { SOVEREIGN } from './sovereign.js';

const MIN_READABLE_SIZE = 2.5;
const MAX_ASSIST_SIZE = 16;
export const COUNTRY_DETAIL_ZOOM = 500;
const MIN_HIT_RADIUS = 6;
const MAX_EXTENT = 14;
export const DETAIL_SIZE = 8;

// Keep the visibility threshold and the displayed zoom percentage in sync,
// regardless of the initial altitude used by a particular globe.
export function zoomPercent(baseAltitude, altitude) {
  return Math.round(baseAltitude / altitude * 100);
}

/* Measure the actual largest land component of small sovereign states.
   All eligible countries have a real-outline detail available if needed. */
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
    const path = box.rings.map(ring =>
      ring.map(([x, y], i) =>
        `${i ? 'L' : 'M'}${((x - lng) * cosLat / extent).toFixed(6)},${((lat - y) / extent).toFixed(6)}`
      ).join('') + 'Z'
    ).join('');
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

/* Below 500%, preserve the true outline. At 500%, guarantee a modest
   minimum footprint for any still-tiny country. It never shrinks on zoom:
   the detail holds at 8px until the geographic outline outgrows it. */
export function detailSize(marker, size, zoom) {
  if (!marker.path || zoom < COUNTRY_DETAIL_ZOOM || !(size > 0)) return size;
  return Math.max(size, DETAIL_SIZE);
}

export function detailTransform(marker, point, size) {
  const factor = marker.extent * size / point.size;
  const { a, b, c, d, x, y } = point;
  return `matrix(${a * factor} ${b * factor} ${c * factor} ${d * factor} ${x} ${y})`;
}

/* Enable the matching selection margin at the very same 500% threshold. */
export function canAssist(size, zoom) {
  return zoom >= COUNTRY_DETAIL_ZOOM &&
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
