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

export function featureCenter(feature, fallback = { lat: 20, lng: 0 }) {
  const geometry = feature && feature.geometry;
  if (!geometry || !geometry.coordinates) return fallback;

  let minLat = 90;
  let maxLat = -90;
  let minLng = 180;
  let maxLng = -180;

  const visit = (coordinates) => {
    if (typeof coordinates[0] === 'number') {
      const [lng, lat] = coordinates;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      return;
    }
    for (const child of coordinates) if (child) visit(child);
  };

  visit(geometry.coordinates);
  if (minLat > maxLat) return fallback;
  return { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 };
}

export { siteURL };
