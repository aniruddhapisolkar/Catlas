import { el, normalize, siteURL } from './util.js';

/* Country lookup shared by search, the globe, and the article pages. */

export function buildCountryIndex(countries) {
  const index = new Map();
  for (const country of countries || []) {
    const keys = new Set();
    for (const value of [
      country.name,
      country.native,
      country.title,
      country.code,
      ...(country.aliases || []),
    ]) {
      const key = normalize(value);
      if (key) keys.add(key);
    }
    country.keys = Array.from(keys);
    for (const key of keys) index.set(key, country);
  }
  return index;
}

export function uniqueCountries(index) {
  return Array.from(new Set(index.values()));
}

/* Natural Earth names differ from article titles in places ("United States of
   America"), so match on every name it carries, then fall back to the ISO
   code where Natural Earth has one. */
export function matchCountry(feature, index) {
  if (!feature || !index) return null;
  const properties = feature.properties || {};
  for (const value of [
    properties.ADMIN,
    properties.NAME,
    properties.NAME_LONG,
    properties.NAME_SORT,
    properties.NAME_CIAWF,
    properties.FORMAL_EN,
  ]) {
    const key = normalize(value);
    if (!key) continue;
    const hit = index.get(key);
    if (hit) return hit;
  }
  const iso2 = properties.ISO_A2;
  if (iso2 && iso2 !== '-99') return index.get(normalize(iso2)) || null;
  return null;
}

export function findFeature(country, features, index) {
  if (!country || !Array.isArray(features)) return null;
  for (const feature of features) {
    if (matchCountry(feature, index) === country) return feature;
  }
  return null;
}

/* The bounding box of a feature's largest polygon: big enough to place a label
   on the mainland instead of in the sea between two islands, and immune to the
   dateline (Kiribati's and Fiji's full boxes straddle 180° and centre on the
   Gulf of Guinea). */
export function largestPolygon(geometry) {
  if (!geometry || !geometry.coordinates) return null;
  const polygons =
    geometry.type === 'Polygon'
      ? [geometry.coordinates]
      : geometry.type === 'MultiPolygon'
        ? geometry.coordinates
        : [];

  let best = null;
  let bestArea = -1;
  for (const polygon of polygons) {
    const ring = polygon && polygon[0];
    if (!ring || ring.length < 3) continue;
    let minLat = 90;
    let maxLat = -90;
    let minLng = 180;
    let maxLng = -180;
    for (const point of ring) {
      const lng = point[0];
      const lat = point[1];
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
    }
    const area = (maxLat - minLat) * (maxLng - minLng);
    if (area > bestArea) {
      bestArea = area;
      best = { minLat, maxLat, minLng, maxLng, rings: polygon };
    }
  }
  return best;
}

/* Centre and rough width of a feature, in degrees of arc. `extent` is what the
   globe measures on screen to decide whether a country is still readable. */
export function featureBounds(feature, fallback = { lat: 20, lng: 0 }) {
  const bounds = largestPolygon(feature && feature.geometry);
  if (!bounds) return { lat: fallback.lat, lng: fallback.lng, extent: 0 };
  const lat = (bounds.minLat + bounds.maxLat) / 2;
  const lng = (bounds.minLng + bounds.maxLng) / 2;
  const width =
    (bounds.maxLng - bounds.minLng) * Math.cos((lat * Math.PI) / 180);
  const height = bounds.maxLat - bounds.minLat;
  return { lat, lng, extent: Math.max(width, height) };
}

export function featureCenter(feature, fallback = { lat: 20, lng: 0 }) {
  const bounds = featureBounds(feature, fallback);
  return { lat: bounds.lat, lng: bounds.lng };
}

export { siteURL };
