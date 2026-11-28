// Sphere geometry: distances, bounds and SVG paths clipped at the globe's horizon. No DOM.

import { normalizeLon, toLonLat, toVector } from './projection.js';

const EARTH_RADIUS_KM = 6371;
const DEG = Math.PI / 180;
/** Angle (radians) between the points inserted when a shape runs along the horizon. */
const RIM_STEP = 0.08;

/** Angle in radians between two [lon, lat] points. */
export function centralAngle([lon1, lat1], [lon2, lat2]) {
  const dLat = (lat2 - lat1) * DEG;
  const dLon = (lon2 - lon1) * DEG;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Great-circle distance in km between two [lon, lat] points. */
export function haversineKm(a, b) {
  return EARTH_RADIUS_KM * centralAngle(a, b);
}

/** Flat [lon, lat, lon, lat, ...] ring to a flat [x, y, z, x, y, z, ...] array of unit vectors. */
export function ringVectors(flat) {
  const out = new Float64Array((flat.length / 2) * 3);
  for (let i = 0, j = 0; i < flat.length; i += 2, j += 3) {
    const [x, y, z] = toVector(flat[i], flat[i + 1]);
    out[j] = x;
    out[j + 1] = y;
    out[j + 2] = z;
  }
  return out;
}

/** Centre ([lon, lat] and unit vector) and angular radius (radians) of a set of flat lon/lat rings. */
export function featureBounds(rings) {
  let sx = 0;
  let sy = 0;
  let sz = 0;
  const vectors = rings.map(ringVectors);
  for (const v of vectors) {
    // A closed ring repeats its first point at the end; count it once.
    const closed = v.length >= 6 && v[0] === v.at(-3) && v[1] === v.at(-2) && v[2] === v.at(-1);
    const end = closed ? v.length - 3 : v.length;
    for (let i = 0; i < end; i += 3) {
      sx += v[i];
      sy += v[i + 1];
      sz += v[i + 2];
    }
  }
  const len = Math.hypot(sx, sy, sz) || 1;
  const c = [sx / len, sy / len, sz / len];
  let minDot = 1;
  for (const v of vectors) {
    for (let i = 0; i < v.length; i += 3) minDot = Math.min(minDot, c[0] * v[i] + c[1] * v[i + 1] + c[2] * v[i + 2]);
  }
  return { center: toLonLat(c), vector: c, radius: Math.acos(Math.max(-1, Math.min(1, minDot))) };
}

/** Centre and angular radius (radians) of a lon/lat box [west, south, east, north]; east may exceed 180. */
export function boxView([west, south, east, north]) {
  const lon = normalizeLon((west + east) / 2);
  const lat = (south + north) / 2;
  let radius = 0;
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const x = west + ((east - west) * i) / steps;
    const y = south + ((north - south) * i) / steps;
    for (const p of [[x, south], [x, north], [west, y], [east, y]]) radius = Math.max(radius, centralAngle([lon, lat], p));
  }
  return { lon, lat, radius };
}

/** Midpoint of the great circle between two [lon, lat] points. */
export function midpoint(a, b) {
  const va = toVector(...a);
  const vb = toVector(...b);
  const s = [va[0] + vb[0], va[1] + vb[1], va[2] + vb[2]];
  return Math.hypot(...s) < 1e-9 ? a : toLonLat(s);
}

/** Points along the great circle from a to b (lon/lat), as a flat vector array. */
export function greatCircleVectors(a, b, steps = 48) {
  const va = toVector(...a);
  const vb = toVector(...b);
  const dot = Math.max(-1, Math.min(1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]));
  const omega = Math.acos(dot);
  const out = new Float64Array((steps + 1) * 3);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    // Spherical interpolation; falls back to linear when the points (nearly) coincide.
    const [wa, wb] = omega < 1e-9 ? [1 - t, t] : [Math.sin((1 - t) * omega) / Math.sin(omega), Math.sin(t * omega) / Math.sin(omega)];
    for (let k = 0; k < 3; k++) out[i * 3 + k] = wa * va[k] + wb * vb[k];
  }
  return out;
}

/** Meridians and parallels every `step` degrees, as flat vector arrays (one per line). */
export function graticuleLines(step = 30) {
  const lines = [];
  for (let lon = -180; lon < 180; lon += step) {
    const flat = [];
    for (let lat = -80; lat <= 80; lat += 2) flat.push(lon, lat);
    lines.push(ringVectors(flat));
  }
  for (let lat = -60; lat <= 60; lat += step) {
    const flat = [];
    for (let lon = -180; lon <= 180; lon += 3) flat.push(lon, lat);
    lines.push(ringVectors(flat));
  }
  return lines;
}

const fmt = (v) => (Math.round(v * 10) / 10).toString();

/**
 * SVG path for a closed ring on the globe.
 * m: view rotation (see viewRotation); r, ox, oy: globe radius and centre in px.
 * Parts on the far side are pushed onto the horizon, so a half-hidden shape is cut cleanly along the rim.
 * Returns '' when the whole ring is out of sight.
 */
export function ringPath(vecs, m, r, ox, oy) {
  const n = vecs.length / 3;
  if (n < 3) return '';
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const zs = new Float64Array(n);
  let visible = 0;
  for (let i = 0; i < n; i++) {
    const a = vecs[i * 3];
    const b = vecs[i * 3 + 1];
    const c = vecs[i * 3 + 2];
    xs[i] = m[0] * a + m[1] * b + m[2] * c;
    ys[i] = m[3] * a + m[4] * b + m[5] * c;
    zs[i] = m[6] * a + m[7] * b + m[8] * c;
    if (zs[i] > 0) visible++;
  }
  if (visible === 0) return '';

  const out = [];
  let lastRim = null;
  let firstRim = null;
  const pushPoint = (x, y) => {
    out.push(x, y);
    lastRim = null;
  };
  const pushRim = (angle) => {
    if (out.length === 0) firstRim = angle;
    if (lastRim !== null) {
      // Follow the horizon from the previous rim point instead of cutting across the disk.
      let delta = angle - lastRim;
      if (delta > Math.PI) delta -= 2 * Math.PI;
      if (delta < -Math.PI) delta += 2 * Math.PI;
      const steps = Math.floor(Math.abs(delta) / RIM_STEP);
      for (let s = 1; s <= steps; s++) {
        const a = lastRim + (delta * s) / (steps + 1);
        out.push(Math.cos(a), Math.sin(a));
      }
    }
    out.push(Math.cos(angle), Math.sin(angle));
    lastRim = angle;
  };

  if (visible === n) {
    for (let i = 0; i < n; i++) pushPoint(xs[i], ys[i]);
  } else {
    let prev = n - 1;
    for (let i = 0; i < n; i++) {
      const zp = zs[prev];
      const zc = zs[i];
      if (zp > 0 !== zc > 0) {
        const t = zp / (zp - zc);
        pushRim(Math.atan2(ys[prev] + (ys[i] - ys[prev]) * t, xs[prev] + (xs[i] - xs[prev]) * t));
      }
      if (zc > 0) pushPoint(xs[i], ys[i]);
      else pushRim(Math.atan2(ys[i], xs[i]));
      prev = i;
    }
    if (lastRim !== null && firstRim !== null) pushRim(firstRim);
  }

  let d = '';
  for (let i = 0; i < out.length; i += 2) d += `${i === 0 ? 'M' : 'L'}${fmt(ox + r * out[i])} ${fmt(oy - r * out[i + 1])}`;
  return `${d}Z`;
}

/** SVG path for an open line on the globe; the hidden stretches are left out. */
export function linePath(vecs, m, r, ox, oy) {
  const n = vecs.length / 3;
  let d = '';
  let px = 0;
  let py = 0;
  let pz = -1;
  const pt = (cmd, x, y) => `${cmd}${fmt(ox + r * x)} ${fmt(oy - r * y)}`;
  for (let i = 0; i < n; i++) {
    const a = vecs[i * 3];
    const b = vecs[i * 3 + 1];
    const c = vecs[i * 3 + 2];
    const x = m[0] * a + m[1] * b + m[2] * c;
    const y = m[3] * a + m[4] * b + m[5] * c;
    const z = m[6] * a + m[7] * b + m[8] * c;
    if (i > 0 && pz > 0 !== z > 0) {
      const t = pz / (pz - z);
      const ex = px + (x - px) * t;
      const ey = py + (y - py) * t;
      const len = Math.hypot(ex, ey) || 1;
      d += pt(z > 0 ? 'M' : 'L', ex / len, ey / len);
    }
    // After a crossing the line already restarted on the rim, so only the very first point needs 'M'.
    if (z > 0) d += pt(i === 0 ? 'M' : 'L', x, y);
    px = x;
    py = y;
    pz = z;
  }
  return d;
}

/** Is [lon, lat] inside a flat lon/lat ring? (Ray casting; rings don't cross the antimeridian in our data.) */
export function pointInRing(lon, lat, flat) {
  let inside = false;
  for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) {
    const xi = flat[i];
    const yi = flat[i + 1];
    const xj = flat[j];
    const yj = flat[j + 1];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Id of the feature containing [lon, lat]. Coastal cities can fall just offshore on the simplified
 * outlines, so when nothing contains the point, the feature with the nearest outline point within
 * maxKm wins. Returns null when there is none.
 */
export function countryAt([lon, lat], features, maxKm = 40) {
  for (const f of features) {
    if (f.rings.some((ring) => pointInRing(lon, lat, ring))) return f.id;
  }
  let best = null;
  let bestKm = maxKm;
  const near = maxKm / 111 + 1; // degrees: skip outline points that can't be close enough
  for (const f of features) {
    for (const ring of f.rings) {
      for (let i = 0; i < ring.length; i += 2) {
        if (Math.abs(ring[i + 1] - lat) > near) continue;
        const km = haversineKm([lon, lat], [ring[i], ring[i + 1]]);
        if (km < bestKm) {
          bestKm = km;
          best = f.id;
        }
      }
    }
  }
  return best;
}

/**
 * Where to write a feature's name: the centre and radius of its largest ring, so a country with
 * far-off islands or territories (France and French Guiana) is labelled on its main land.
 */
export function labelBounds(rings) {
  const span = (flat) => {
    let minLon = Infinity;
    let maxLon = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (let i = 0; i < flat.length; i += 2) {
      minLon = Math.min(minLon, flat[i]);
      maxLon = Math.max(maxLon, flat[i]);
      minLat = Math.min(minLat, flat[i + 1]);
      maxLat = Math.max(maxLat, flat[i + 1]);
    }
    return (maxLon - minLon) * (maxLat - minLat);
  };
  const largest = rings.reduce((best, ring) => (span(ring) > span(best) ? ring : best), rings[0]);
  return featureBounds([largest]);
}

/**
 * Shortest distance in km from [lon, lat] to the outline of a set of flat lon/lat rings.
 * Uses a flat approximation around the point, which is close enough for the short distances it's for.
 */
export function distanceToRingsKm([lon, lat], rings) {
  const kx = 111.32 * Math.cos(lat * DEG);
  const ky = 110.57;
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 0; i + 3 < ring.length; i += 2) {
      // Segment ends in km, relative to the point.
      const ax = (ring[i] - lon) * kx;
      const ay = (ring[i + 1] - lat) * ky;
      const bx = (ring[i + 2] - lon) * kx;
      const by = (ring[i + 3] - lat) * ky;
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  }
  return best;
}
