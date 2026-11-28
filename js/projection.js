// Orthographic globe projection. No DOM.
// Points live on the unit sphere as [x, y, z] vectors: x towards lon 0 / lat 0, y towards lon 90, z north.
// A view rotation turns them into screen space: x right, y up, z towards the viewer (z <= 0 is the far side).

const DEG = Math.PI / 180;

/** Wrap a longitude into [-180, 180). */
export function normalizeLon(lon) {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

/** Unit vector for a lon/lat in degrees. */
export function toVector(lon, lat) {
  const l = lon * DEG;
  const p = lat * DEG;
  const cosP = Math.cos(p);
  return [cosP * Math.cos(l), cosP * Math.sin(l), Math.sin(p)];
}

/** lon/lat in degrees for any non-zero vector. */
export function toLonLat([x, y, z]) {
  const len = Math.hypot(x, y, z);
  return [normalizeLon(Math.atan2(y, x) / DEG), Math.asin(Math.max(-1, Math.min(1, z / len))) / DEG];
}

/**
 * Rotation that brings [lon0, lat0] to the centre of the view, as a flat 3x3 row-major matrix.
 * Rows: screen x (east), screen y (north), screen z (towards the viewer).
 */
export function viewRotation(lon0, lat0) {
  const l = lon0 * DEG;
  const p = lat0 * DEG;
  const sinL = Math.sin(l);
  const cosL = Math.cos(l);
  const sinP = Math.sin(p);
  const cosP = Math.cos(p);
  return [-sinL, cosL, 0, -sinP * cosL, -sinP * sinL, cosP, cosP * cosL, cosP * sinL, sinP];
}

/** Orthographic projection centred on [lon0, lat0]. Screen coordinates are on the unit disk, y up. */
export function createOrthographic(lon0, lat0) {
  const m = viewRotation(lon0, lat0);
  return {
    matrix: m,
    /** [x, y, z]: z > 0 means the point faces the viewer. */
    project(lon, lat) {
      const [a, b, c] = toVector(lon, lat);
      return [m[0] * a + m[1] * b + m[2] * c, m[3] * a + m[4] * b + m[5] * c, m[6] * a + m[7] * b + m[8] * c];
    },
    /** lon/lat under a unit-disk point, or null when the point is off the globe. */
    invert(x, y) {
      const r2 = x * x + y * y;
      if (r2 > 1) return null;
      const z = Math.sqrt(1 - r2);
      // The matrix is orthonormal, so its transpose maps screen space back to the sphere.
      return toLonLat([m[0] * x + m[3] * y + m[6] * z, m[1] * x + m[4] * y + m[7] * z, m[2] * x + m[5] * y + m[8] * z]);
    },
  };
}
