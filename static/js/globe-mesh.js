/* The vendored globe.gl creates a mesh and a line object for every component
   of a MultiPolygon. Batch those already-triangulated surfaces once, retaining
   a vertex range per country for cheap, color-only highlighting. */
export const LAND_ALTITUDE = 0.004;
export const LAND_RESOLUTION = 2.5;
const BORDER_OFFSET = 0.0001;

// Keep the depth buffer concentrated on the visible sphere as the camera
// dollies. A fixed tiny near plane wastes precision at world-view distances.
export function tuneDepth(camera, radius) {
  const distance = camera.position.length();
  const surface = radius * (1 + LAND_ALTITUDE + BORDER_OFFSET);
  const near = Math.max(0.05, (distance - surface) * 0.5);
  const far = distance + surface + 5;
  if (Math.abs(camera.near - near) > 0.001 || Math.abs(camera.far - far) > 0.001) {
    camera.near = near;
    camera.far = far;
    camera.updateProjectionMatrix();
  }
}

function batch(parts, kind) {
  const source = parts[0][kind];
  const positionCount = parts.reduce((n, part) =>
    n + part[kind].geometry.attributes.position.count, 0);
  const positions = new Float32Array(positionCount * 3);
  const colors = new Float32Array(positions.length);
  const indices = [];
  const ranges = new Map();
  const scale = 1 + LAND_ALTITUDE + (kind === 'line' ? BORDER_OFFSET : 0);
  let start = 0;
  for (const part of parts) {
    const { geometry } = part[kind];
    const vertices = geometry.attributes.position;
    for (let i = 0; i < vertices.array.length; i++) {
      positions[start * 3 + i] = vertices.array[i] * scale;
    }
    const index = geometry.index;
    for (let i = 0; i < (index ? index.count : vertices.count); i++) {
      indices.push(start + (index ? index.array[i] : i));
    }
    if (!ranges.has(part.feature)) ranges.set(part.feature, []);
    const spans = ranges.get(part.feature);
    const last = spans[spans.length - 1];
    if (last && last[0] + last[1] === start) last[1] += vertices.count;
    else spans.push([start, vertices.count]);
    start += vertices.count;
  }

  // toNonIndexed returns a plain BufferGeometry rather than a subclass whose
  // constructor requires polygon coordinates. Reuse the bundled Three classes.
  const geometry = source.geometry.index
    ? source.geometry.toNonIndexed()
    : source.geometry.clone();
  geometry.clearGroups();
  for (const name of Object.keys(geometry.attributes)) geometry.deleteAttribute(name);
  const Attribute = source.geometry.attributes.position.constructor;
  geometry.setAttribute('position', new Attribute(positions, 3));
  geometry.setAttribute('color', new Attribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  const original = Array.isArray(source.material) ? source.material[0] : source.material;
  const material = original.clone();
  material.color.set('#ffffff');
  material.vertexColors = true;
  material.transparent = false;
  material.opacity = 1;
  material.depthWrite = true;
  const object = new source.constructor(geometry, material);
  object.name = 'Catlas ' + kind;

  function color(feature, value) {
    const tint = material.color.clone().set(value);
    const attribute = geometry.attributes.color;
    for (const [offset, count] of ranges.get(feature) || []) {
      for (let i = offset; i < offset + count; i++) {
        attribute.setXYZ(i, tint.r, tint.g, tint.b);
      }
      attribute.addUpdateRange(offset * 3, count * 3);
    }
    attribute.needsUpdate = true;
  }
  return { object, color, ranges };
}

export function buildSurface(parts, style, initial) {
  let colors = style;
  const caps = batch(parts, 'cap');
  const lines = batch(parts, 'line');
  lines.object.renderOrder = 1;
  for (const feature of caps.ranges.keys()) {
    caps.color(feature, feature === initial ? colors.landHover : colors.land);
    lines.color(feature, feature === initial ? colors.borderHover : colors.border);
  }
  // Initial upload is full; subsequent uploads contain only changed ranges.
  caps.object.geometry.attributes.color.clearUpdateRanges();
  lines.object.geometry.attributes.color.clearUpdateRanges();
  let selected = initial;
  return {
    objects: [caps.object, lines.object],
    highlight(feature) {
      if (feature === selected) return;
      if (selected) {
        caps.color(selected, colors.land);
        lines.color(selected, colors.border);
      }
      selected = feature;
      if (selected) {
        caps.color(selected, colors.landHover);
        lines.color(selected, colors.borderHover);
      }
    },
    /* Swap the palette without rebuilding the two batched meshes. */
    recolor(next) {
      colors = next;
      for (const feature of caps.ranges.keys()) {
        caps.color(feature, feature === selected ? colors.landHover : colors.land);
        lines.color(feature, feature === selected ? colors.borderHover : colors.border);
      }
    },
  };
}

/* globe.gl 2.46.2 binds the original feature to each polygon group. Keep this
   adapter isolated so the rest of Catlas never depends on renderer internals. */
export async function collectPolygonParts(world, features) {
  const count = features.reduce((n, f) =>
    n + (f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates.length : 1), 0);
  for (let attempt = 0; attempt < 60; attempt++) {
    const parts = [];
    world.scene().traverse((node) => {
      if (node.__globeObjType === 'polygon' && node.__data?.data &&
          node.children[0]?.geometry?.attributes.position &&
          node.children[1]?.geometry?.attributes.position) {
        parts.push({ node, feature: node.__data.data, cap: node.children[0], line: node.children[1] });
      }
    });
    if (parts.length === count && count) return parts;
    await new Promise(requestAnimationFrame);
  }
  return null;
}

/* Natural Earth's polygons are split at the antimeridian. Bounding boxes
   discard almost every component before the even-odd ring test runs. */
export function countryPicker(features) {
  const parts = [];
  for (const feature of features) {
    const polygons = feature.geometry.type === 'Polygon'
      ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    for (const rings of polygons) {
      let west = 180, east = -180, south = 90, north = -90;
      for (const [lng, lat] of rings[0]) {
        west = Math.min(west, lng); east = Math.max(east, lng);
        south = Math.min(south, lat); north = Math.max(north, lat);
      }
      parts.push({ feature, rings, west, east, south, north });
    }
  }
  function inside(ring, lng, lat) {
    let hit = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i], [bx, by] = ring[j];
      if ((ay > lat) !== (by > lat) && lng < (bx - ax) * (lat - ay) / (by - ay) + ax) {
        hit = !hit;
      }
    }
    return hit;
  }
  return (lat, lng) => {
    for (const p of parts) {
      if (lng < p.west || lng > p.east || lat < p.south || lat > p.north) continue;
      if (inside(p.rings[0], lng, lat) && !p.rings.slice(1).some(r => inside(r, lng, lat))) {
        return p.feature;
      }
    }
    return null;
  };
}

/* Ray/sphere intersection, not a raycast through 100k map triangles. */
export function pickGlobe(world, x, y, width, height) {
  const camera = world.camera();
  camera.updateMatrixWorld();
  const origin = camera.position;
  const dir = origin.clone().set(x / width * 2 - 1, 1 - y / height * 2, 0.5)
    .unproject(camera).sub(origin).normalize();
  const radius = world.getGlobeRadius() * (1 + LAND_ALTITUDE);
  const b = origin.dot(dir);
  const discriminant = b * b - origin.lengthSq() + radius * radius;
  if (discriminant < 0) return null;
  const distance = -b - Math.sqrt(discriminant);
  if (distance < 0) return null;
  return world.toGeoCoords(dir.multiplyScalar(distance).add(origin));
}
