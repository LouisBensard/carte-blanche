// Map projections. Output units are roughly degrees, with y pointing down (SVG space).

const DEG = Math.PI / 180;
const SCALE = 180 / Math.PI;

/** Natural Earth I projection (Šavrič et al.), angles in radians. */
export function naturalEarthRaw(lambda, phi) {
  const phi2 = phi * phi;
  const phi4 = phi2 * phi2;
  return [
    lambda * (0.8707 - 0.131979 * phi2 + phi4 * (-0.013791 + phi4 * (0.003971 * phi2 - 0.001529 * phi4))),
    phi * (1.007226 + phi2 * (0.015085 + phi4 * (-0.044475 + 0.028874 * phi2 - 0.005916 * phi4))),
  ];
}

/** Inverse of naturalEarthRaw, solving for phi with Newton's method. */
export function naturalEarthRawInverse(x, y) {
  let phi = y;
  let delta;
  let i = 25;
  do {
    const phi2 = phi * phi;
    const phi4 = phi2 * phi2;
    delta =
      (phi * (1.007226 + phi2 * (0.015085 + phi4 * (-0.044475 + 0.028874 * phi2 - 0.005916 * phi4))) - y) /
      (1.007226 + phi2 * (0.015085 * 3 + phi4 * (-0.044475 * 7 + 0.028874 * 9 * phi2 - 0.005916 * 11 * phi4)));
    phi -= delta;
  } while (Math.abs(delta) > 1e-9 && --i > 0);
  const phi2 = phi * phi;
  const lambda = x / (0.8707 + phi2 * (-0.131979 + phi2 * (-0.013791 + phi2 * phi2 * phi2 * (0.003971 - 0.001529 * phi2))));
  return [lambda, phi];
}

/** Wrap a longitude into [-180, 180). */
export function normalizeLon(lon) {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

/**
 * Build a projection from a map spec.
 * spec.type: "naturalEarth" (world) or "equirect" (regional maps, scaled by cos of the centre latitude).
 * spec.wrapFrom: longitudes west of this are shifted +360 so Pacific islands sit next to their neighbours.
 */
export function createProjection(spec) {
  const wrapFrom = spec.wrapFrom ?? null;
  const shift = (lon) => (wrapFrom !== null && lon < wrapFrom ? lon + 360 : lon);

  if (spec.type === 'naturalEarth') {
    return {
      wrapFrom,
      shift,
      projectRaw(lon, lat) {
        const [x, y] = naturalEarthRaw(lon * DEG, lat * DEG);
        return [x * SCALE, -y * SCALE];
      },
      project(lon, lat) {
        return this.projectRaw(shift(lon), lat);
      },
      invert(x, y) {
        const [lambda, phi] = naturalEarthRawInverse(x / SCALE, -y / SCALE);
        return [normalizeLon(lambda / DEG), phi / DEG];
      },
    };
  }

  if (spec.type === 'equirect') {
    const [lon0, lat0] = spec.center ?? [0, 0];
    const k = Math.cos(lat0 * DEG);
    return {
      wrapFrom,
      shift,
      projectRaw(lon, lat) {
        return [(lon - lon0) * k, -(lat - lat0)];
      },
      project(lon, lat) {
        return this.projectRaw(shift(lon), lat);
      },
      invert(x, y) {
        return [normalizeLon(x / k + lon0), lat0 - y];
      },
    };
  }

  throw new Error(`Unknown projection type: ${spec.type}`);
}
