// Geometry helpers: distances, SVG paths and bounding boxes. No DOM.

const EARTH_RADIUS_KM = 6371;
const DEG = Math.PI / 180;

/** Great-circle distance in km between two [lon, lat] points. */
export function haversineKm([lon1, lat1], [lon2, lat2]) {
  const dLat = (lat2 - lat1) * DEG;
  const dLon = (lon2 - lon1) * DEG;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function emptyBBox() {
  return [Infinity, Infinity, -Infinity, -Infinity];
}

export function extendBBox(box, x, y) {
  if (x < box[0]) box[0] = x;
  if (y < box[1]) box[1] = y;
  if (x > box[2]) box[2] = x;
  if (y > box[3]) box[3] = y;
  return box;
}

export function unionBBox(a, b) {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

/** Mean longitude of a flat [lon, lat, lon, lat, ...] ring. */
export function ringMeanLon(flat) {
  let sum = 0;
  for (let i = 0; i < flat.length; i += 2) sum += flat[i];
  return sum / (flat.length / 2);
}

/**
 * Project a feature's rings into an SVG path string and its projected bbox.
 * Each ring is shifted as a whole (never split) when its mean longitude is west of projection.wrapFrom.
 */
export function projectFeature(rings, projection) {
  const box = emptyBBox();
  const parts = [];
  for (const flat of rings) {
    const offset = projection.wrapFrom !== null && ringMeanLon(flat) < projection.wrapFrom ? 360 : 0;
    let d = '';
    for (let i = 0; i < flat.length; i += 2) {
      const [x, y] = projection.projectRaw(flat[i] + offset, flat[i + 1]);
      extendBBox(box, x, y);
      d += `${i === 0 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)}`;
    }
    parts.push(`${d}Z`);
  }
  return { d: parts.join(''), bbox: box };
}

/** Project a lon/lat bounding box [west, south, east, north] by sampling its edges. */
export function projectBBox([west, south, east, north], projection) {
  const box = emptyBBox();
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const lon = west + ((east - west) * i) / steps;
    const lat = south + ((north - south) * i) / steps;
    for (const [px, py] of [
      [lon, south],
      [lon, north],
      [west, lat],
      [east, lat],
    ]) {
      const [x, y] = projection.projectRaw(px, py);
      extendBBox(box, x, y);
    }
  }
  return box;
}

/** Graticule lines (every `step` degrees) as one SVG path string. */
export function graticulePath(projection, step = 30) {
  let d = '';
  for (let lon = -180; lon <= 180; lon += step) {
    for (let lat = -80; lat <= 85; lat += 2.5) {
      const [x, y] = projection.projectRaw(lon, lat);
      d += `${lat === -80 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)}`;
    }
  }
  for (let lat = -60; lat <= 60; lat += step) {
    for (let lon = -180; lon <= 180; lon += 5) {
      const [x, y] = projection.projectRaw(lon, lat);
      d += `${lon === -180 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)}`;
    }
  }
  return d;
}
