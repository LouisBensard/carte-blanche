import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createProjection, naturalEarthRaw, naturalEarthRawInverse, normalizeLon } from '../js/projection.js';
import { haversineKm, projectBBox, projectFeature, ringMeanLon } from '../js/geo.js';
import { buildChallenges, flagEmoji } from '../js/challenges.js';

const close = (a, b, tolerance) => Math.abs(a - b) <= tolerance;

describe('haversineKm', () => {
  it('is zero for the same point', () => {
    assert.equal(haversineKm([2.35, 48.86], [2.35, 48.86]), 0);
  });

  it('measures Paris to London at about 344 km', () => {
    const km = haversineKm([2.352, 48.857], [-0.128, 51.507]);
    assert.ok(close(km, 344, 3), `got ${km}`);
  });

  it('measures across the antimeridian the short way', () => {
    const km = haversineKm([179.5, 0], [-179.5, 0]);
    assert.ok(km < 120, `got ${km}`);
  });
});

describe('Natural Earth projection', () => {
  it('round-trips through its inverse', () => {
    for (const [lon, lat] of [[0, 0], [120, 45], [-75, -33], [170, 70]]) {
      const rad = Math.PI / 180;
      const [x, y] = naturalEarthRaw(lon * rad, lat * rad);
      const [lambda, phi] = naturalEarthRawInverse(x, y);
      assert.ok(close(lambda / rad, lon, 1e-6) && close(phi / rad, lat, 1e-6), `${lon},${lat}`);
    }
  });

  it('inverts screen coordinates back to lon/lat', () => {
    const p = createProjection({ type: 'naturalEarth' });
    const [lon, lat] = p.invert(...p.project(2.35, 48.86));
    assert.ok(close(lon, 2.35, 1e-6) && close(lat, 48.86, 1e-6));
  });

  it('puts north up (negative y) in SVG space', () => {
    const p = createProjection({ type: 'naturalEarth' });
    assert.ok(p.project(0, 60)[1] < p.project(0, -60)[1]);
  });

  it('shifts longitudes west of wrapFrom by 360 and inverts them back', () => {
    const p = createProjection({ type: 'naturalEarth', wrapFrom: -169 });
    const [x] = p.project(-172, -13.8);
    assert.ok(x > p.project(179, -13.8)[0]);
    assert.ok(close(p.invert(...p.project(-172, -13.8))[0], -172, 1e-6));
  });
});

describe('equirect projection', () => {
  it('round-trips through its inverse', () => {
    const p = createProjection({ type: 'equirect', center: [2.5, 46.5] });
    const [lon, lat] = p.invert(...p.project(5.37, 43.3));
    assert.ok(close(lon, 5.37, 1e-9) && close(lat, 43.3, 1e-9));
  });
});

describe('normalizeLon', () => {
  it('wraps into [-180, 180)', () => {
    assert.deepEqual([normalizeLon(190), normalizeLon(-190), normalizeLon(180)], [-170, 170, -180]);
  });
});

describe('projectFeature', () => {
  const square = [[0, 0, 10, 0, 10, 10, 0, 10, 0, 0]];
  const p = createProjection({ type: 'equirect', center: [0, 0] });

  it('builds a closed SVG path', () => {
    const { d } = projectFeature(square, p);
    assert.ok(d.startsWith('M') && d.endsWith('Z'));
  });

  it('returns the projected bounding box', () => {
    // `+ 0` turns -0 (from negating latitude 0) into 0 for the strict comparison.
    assert.deepEqual(projectFeature(square, p).bbox.map((v) => v + 0), [0, -10, 10, 0]);
  });

  it('shifts a whole ring when its mean longitude is west of wrapFrom', () => {
    const wrapped = createProjection({ type: 'equirect', center: [0, 0], wrapFrom: -169 });
    const ring = [[-175, 0, -171, 0, -171, 2, -175, 2, -175, 0]];
    assert.ok(ringMeanLon(ring[0]) < -169);
    assert.equal(projectFeature(ring, wrapped).bbox[0], 185);
  });
});

describe('projectBBox', () => {
  it('contains the projected corners', () => {
    const p = createProjection({ type: 'naturalEarth' });
    const box = projectBBox([-10, 35, 30, 60], p);
    const [x, y] = p.project(30, 60);
    assert.ok(x <= box[2] && y >= box[1]);
  });
});

describe('flagEmoji', () => {
  it('turns FR into the French flag', () => {
    assert.equal(flagEmoji('FR'), '🇫🇷');
  });

  it('returns empty for missing or invalid codes', () => {
    assert.deepEqual([flagEmoji(null), flagEmoji('-99'), flagEmoji('fra')], ['', '', '']);
  });
});

describe('buildChallenges', () => {
  const data = {
    world: {
      features: [
        { id: 'FRA', name: 'France', iso2: 'FR', group: 'europe', quiz: true, capital: { name: 'Paris', lat: 48.9, lon: 2.3 } },
        { id: 'BRA', name: 'Brazil', iso2: 'BR', group: 'south-america', quiz: true, capital: null },
        { id: 'GRL', name: 'Greenland', iso2: 'GL', group: 'north-america', quiz: false, capital: null },
      ],
    },
    us: { features: [{ id: 'US-CA', name: 'California', abbr: 'CA' }] },
    fr: { features: [{ id: 'FR-75', name: 'Paris', code: '75' }] },
    themes: { food: [{ id: 'paella', name: 'Paella', place: 'Valencia', lat: 39.47, lon: -0.38, fact: 'Rabbit.' }] },
  };
  const challenges = buildChallenges(data);
  const byId = Object.fromEntries(challenges.map((c) => [c.id, c]));

  it('leaves non-quiz features out of the country pool', () => {
    assert.deepEqual(byId['world-countries'].items.map((i) => i.id), ['FRA', 'BRA']);
  });

  it('only includes a continent’s own countries', () => {
    assert.deepEqual(byId.europe.items.map((i) => i.id), ['FRA']);
  });

  it('skips countries without a capital in the capitals game', () => {
    assert.deepEqual(byId.capitals.items.map((i) => i.id), ['FRA']);
  });

  it('builds theme items with coordinates and facts', () => {
    assert.deepEqual(byId.food.items[0], { id: 'paella', prompt: 'Paella', answer: 'Valencia', lat: 39.47, lon: -0.38, fact: 'Rabbit.' });
  });

  it('gives every challenge a unique id', () => {
    assert.equal(new Set(challenges.map((c) => c.id)).size, challenges.length);
  });
});
