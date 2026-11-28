import { largestPolygon } from './countries.js';
import { SOVEREIGN } from './sovereign.js';

export const MIN_SURFACE_SIZE = 16;
const MIN_CLUSTER_SIZE = 9;
const MIN_HIT_RADIUS = 11;
const MAX_EXTENT = 14;

/* Use the actual outline of the largest land component, not a generic dot.
   Normalize it in local geographic coordinates so it can be projected and
   enlarged around the nation's real position without changing the GeoJSON. */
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
    const path = box.rings.map(ring => ring.map(([x, y], i) =>
      `${i ? 'L' : 'M'}${((x - lng) * cosLat / extent).toFixed(4)},${((lat - y) / extent).toFixed(4)}`
    ).join('') + 'Z').join('');
    footprints.push({ feature, lat, lng, cosLat, extent, width, height, path });
  }
  return footprints;
}

/* Approximate the local projection as an affine transform. That keeps the
   silhouette aligned with the globe using only three projected points. */
export function projectFootprint(marker, project) {
  const { lat, lng, extent, cosLat, width, height } = marker;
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
  return { x: point.x, y: point.y, a, b, c, d, size, extent };
}

export function footprintTransform(point, diameter) {
  const scale = Math.max(1, diameter / point.size) * point.extent;
  const { a, b, c, d, x, y } = point;
  return `matrix(${a * scale} ${b * scale} ${c * scale} ${d * scale} ${x} ${y})`;
}

/* Nearby small states must remain individually reachable, even when their
   minimum-size footprints would overlap. Reduce visual size in clusters and
   partition the overlapping hit areas by distance to the real centre. */
export function clusterDiameter(point, others) {
  let separation = Infinity;
  for (const other of others) {
    if (other === point) continue;
    separation = Math.min(separation, Math.hypot(point.x - other.x, point.y - other.y));
  }
  return Math.max(MIN_CLUSTER_SIZE, Math.min(MIN_SURFACE_SIZE, separation * 0.85));
}

export function nearestFootprint(points, x, y) {
  let best = null;
  let distance = Infinity;
  for (const point of points) {
    if (!point.shown) continue;
    const d = Math.hypot(x - point.x, y - point.y);
    if (d <= MIN_HIT_RADIUS && d < distance) {
      best = point.feature;
      distance = d;
    }
  }
  return best;
}
