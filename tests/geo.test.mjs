import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createOrthographic, normalizeLon, toLonLat, toVector, viewRotation } from '../js/projection.js';
import fs from 'node:fs';

import {
  boxView,
  centralAngle,
  countryAt,
  distanceToRingsKm,
  featureBounds,
  greatCircleVectors,
  haversineKm,
  labelBounds,
  linePath,
  midpoint,
  ringPath,
  ringVectors,
} from '../js/geo.js';
import { SMALL_ISLANDS, SECTIONS, buildChallenges, flagEmoji, hasIslandOption, streetForContinent, withoutSmallIslands } from '../js/challenges.js';

const close = (a, b, tolerance) => Math.abs(a - b) <= tolerance;
const DEG = Math.PI / 180;

/** [x, y] pairs from an SVG path made of M/L commands. */
function pathPoints(d) {
  return [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
}

/** Closed square ring of `size` degrees around lon/lat, as a flat lon/lat array. */
function square(lon, lat, size) {
  const h = size / 2;
  return [lon - h, lat - h, lon + h, lat - h, lon + h, lat + h, lon - h, lat + h, lon - h, lat - h];
}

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

describe('normalizeLon', () => {
  it('wraps into [-180, 180)', () => {
    assert.deepEqual([normalizeLon(190), normalizeLon(-190), normalizeLon(180)], [-170, 170, -180]);
  });
});

describe('toVector / toLonLat', () => {
  it('round-trips a lon/lat', () => {
    const [lon, lat] = toLonLat(toVector(-122.4, 37.8));
    assert.ok(close(lon, -122.4, 1e-9) && close(lat, 37.8, 1e-9));
  });

  it('gives unit vectors', () => {
    assert.ok(close(Math.hypot(...toVector(33, -71)), 1, 1e-12));
  });
});

describe('createOrthographic', () => {
  const globe = createOrthographic(2.35, 48.86);

  it('puts the centre point in the middle, facing the viewer', () => {
    const [x, y, z] = globe.project(2.35, 48.86);
    assert.ok(close(x, 0, 1e-12) && close(y, 0, 1e-12) && close(z, 1, 1e-12));
  });

  it('puts the antipode straight behind', () => {
    assert.ok(close(globe.project(-177.65, -48.86)[2], -1, 1e-9));
  });

  it('puts east on the right and north up', () => {
    const equator = createOrthographic(0, 0);
    assert.ok(close(equator.project(90, 0)[0], 1, 1e-12));
    assert.ok(close(equator.project(0, 90)[1], 1, 1e-12));
  });

  it('inverts a visible point back to its lon/lat', () => {
    const [x, y] = globe.project(13.4, 52.5);
    const [lon, lat] = globe.invert(x, y);
    assert.ok(close(lon, 13.4, 1e-9) && close(lat, 52.5, 1e-9));
  });

  it('returns null off the edge of the globe', () => {
    assert.equal(globe.invert(0.8, 0.8), null);
  });
});

describe('ringPath', () => {
  const m = viewRotation(0, 0);
  const r = 100;

  it('draws a ring that faces the viewer as a closed path', () => {
    const d = ringPath(ringVectors(square(0, 0, 10)), m, r, 0, 0);
    assert.ok(d.startsWith('M') && d.endsWith('Z'));
    assert.equal(pathPoints(d).length, 5);
  });

  it('skips a ring on the far side', () => {
    assert.equal(ringPath(ringVectors(square(180, 0, 10)), m, r, 0, 0), '');
  });

  it('keeps a half-hidden ring inside the disk and runs it along the rim', () => {
    const points = pathPoints(ringPath(ringVectors(square(90, 0, 40)), m, r, 0, 0));
    const dist = points.map(([x, y]) => Math.hypot(x, y));
    assert.ok(dist.every((v) => v <= r + 0.1), 'a point sits outside the globe');
    assert.ok(dist.filter((v) => close(v, r, 0.1)).length >= 3, 'expected points on the rim');
  });
});

describe('linePath', () => {
  it('stops a line at the rim when it goes behind the globe', () => {
    const line = greatCircleVectors([0, 0], [170, 0], 34);
    const points = pathPoints(linePath(line, viewRotation(0, 0), 100, 0, 0));
    const last = points.at(-1);
    assert.ok(close(Math.hypot(...last), 100, 0.1), `ended at ${last}`);
  });
});

describe('greatCircleVectors', () => {
  it('starts and ends at the given points on the unit sphere', () => {
    const v = greatCircleVectors([2.35, 48.86], [-74, 40.7], 10);
    const end = [v[30], v[31], v[32]];
    const [lon, lat] = toLonLat(end);
    assert.ok(close(lon, -74, 1e-9) && close(lat, 40.7, 1e-9));
    for (let i = 0; i < v.length; i += 3) assert.ok(close(Math.hypot(v[i], v[i + 1], v[i + 2]), 1, 1e-9));
  });
});

describe('midpoint', () => {
  it('is halfway along the great circle', () => {
    const a = [0, 0];
    const b = [90, 0];
    const mid = midpoint(a, b);
    assert.ok(close(centralAngle(a, mid), centralAngle(mid, b), 1e-9));
  });
});

describe('featureBounds', () => {
  it('finds the centre and radius of a small square', () => {
    const { center, radius } = featureBounds([square(10, 20, 2)]);
    assert.ok(close(center[0], 10, 0.05) && close(center[1], 20, 0.05), `centre ${center}`);
    assert.ok(close(radius / DEG, Math.SQRT2, 0.05), `radius ${radius / DEG}`);
  });
});

describe('distanceToRingsKm', () => {
  // A 2° square around 0,0: its edges are at ±1°.
  const box = [square(0, 0, 2)];

  it('measures to the nearest edge, not the nearest corner', () => {
    assert.ok(close(distanceToRingsKm([1.2, 0], box), 0.2 * 111.32, 0.5));
  });

  it('is zero on the outline', () => {
    assert.ok(distanceToRingsKm([1, 0.5], box) < 0.01);
  });
});

describe('labelBounds', () => {
  it('labels a country on its largest piece of land, not between its pieces', () => {
    const mainland = square(2, 46, 8);
    const farIsland = square(-53, 4, 2);
    const { center } = labelBounds([farIsland, mainland]);
    assert.ok(close(center[0], 2, 0.3) && close(center[1], 46, 0.3), `centre ${center}`);
  });
});

describe('boxView', () => {
  it('centres a box that runs past the antimeridian', () => {
    const view = boxView([170, -10, 190, 10]);
    assert.ok(close(Math.abs(view.lon), 180, 1e-9) && close(view.lat, 0, 1e-9));
  });

  it('measures the radius to the furthest corner', () => {
    assert.ok(close(boxView([-10, -10, 10, 10]).radius / DEG, 14.1, 0.2));
  });
});

describe('countryAt', () => {
  const world = JSON.parse(fs.readFileSync(new URL('../data/world.json', import.meta.url)));

  it('finds the country a city is in', () => {
    assert.equal(countryAt([14.27, 40.85], world.features), 'ITA'); // Naples
  });

  it('finds a coastal town that sits just offshore on the simplified outline', () => {
    assert.equal(countryAt([5.6, 43.17], world.features), 'FRA'); // La Ciotat
  });

  it('returns null in the middle of the ocean', () => {
    assert.equal(countryAt([-35, 30], world.features), null);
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
        { id: 'FRA', name: 'France', iso2: 'FR', group: 'europe', quiz: true, capital: { name: 'Paris', lat: 48.9, lon: 2.3 }, rings: [] },
        { id: 'BRA', name: 'Brazil', iso2: 'BR', group: 'south-america', quiz: true, capital: null, rings: [] },
        { id: 'GRL', name: 'Greenland', iso2: 'GL', group: 'north-america', quiz: false, capital: null, rings: [] },
        // A rough box around Spain, so the paella item below gets a country.
        { id: 'ESP', name: 'Spain', iso2: 'ES', group: 'europe', quiz: false, capital: null, rings: [square(-3.5, 40, 8)] },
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
    assert.deepEqual(byId.food.items[0], {
      id: 'paella',
      prompt: 'Paella',
      answer: 'Valencia',
      lat: 39.47,
      lon: -0.38,
      countryId: 'ESP',
      fact: 'Rabbit.',
    });
  });

  it('gives the regional challenges a starting view', () => {
    assert.ok(byId['us-states'].view && byId['fr-departements'].view);
  });

  it('gives capitals the country they are in', () => {
    assert.equal(byId.capitals.items[0].countryId, 'FRA');
  });

  it('leaves the street game out without its place bank', () => {
    assert.equal(byId.street, undefined);
  });

  it('builds the street game from its place bank', () => {
    const street = buildChallenges({ ...data, street: { places: [['Lyon', 'FRA']], photos: [['111', 4.84, 45.76, 0]] } });
    const item = street.find((c) => c.id === 'street').items[0];
    assert.deepEqual([item.answer, item.countryId], ['Near Lyon, France', 'FRA']);
  });

  it('puts street photos in their own section, right after Le Monde', () => {
    const street = buildChallenges({ ...data, street: { places: [['Lyon', 'FRA']], photos: [['111', 4.84, 45.76, 0]] } });
    assert.equal(street.find((c) => c.id === 'street').section, 'street');
    assert.deepEqual(SECTIONS.slice(0, 2).map((s) => s.id), ['world', 'street']);
  });

  it('adds the extra theme items after the hand-written ones', () => {
    const more = { food: [{ id: 'q1', name: 'Gazpacho', country: 'ESP', fact: 'Cold soup.' }] };
    const food = buildChallenges({ ...data, moreThemes: more }).find((c) => c.id === 'food');
    assert.deepEqual(food.items.map((i) => i.id), ['paella', 'q1']);
  });

  it('answers with the country when an item has no place', () => {
    const more = { food: [{ id: 'q1', name: 'Gazpacho', country: 'ESP', fact: 'Cold soup.' }] };
    const item = buildChallenges({ ...data, moreThemes: more }).find((c) => c.id === 'food').items[1];
    assert.deepEqual([item.answer, item.countryId, item.lat], ['Spain', 'ESP', undefined]);
  });

  describe('streetForContinent', () => {
    const bank = { places: [['Lyon', 'FRA'], ['Recife', 'BRA']], photos: [['111', 4.84, 45.76, 0], ['222', -34.9, -8.05, 1]] };
    const street = buildChallenges({ ...data, street: bank }).find((c) => c.id === 'street');

    it('keeps only that continent’s photos', () => {
      assert.deepEqual(streetForContinent(street, 'europe').items.map((i) => i.id), ['111']);
    });

    it('names its variant, so its results are kept apart', () => {
      assert.equal(streetForContinent(street, 'south-america').variant, 'south-america');
    });

    it('starts the globe on that continent', () => {
      assert.ok(streetForContinent(street, 'europe').view);
    });

    it('names the continent in the title', () => {
      assert.equal(streetForContinent(street, 'europe').title, 'Street photos · Europe');
    });
  });

  it('builds a History game from its theme list', () => {
    const history = buildChallenges({ ...data, themes: { history: [{ id: 'paris', name: 'Bastille (1789)', place: 'Paris', lat: 48.85, lon: 2.37, fact: '.' }] } });
    assert.equal(history.find((c) => c.id === 'history').items.length, 1);
  });

  it('gives every challenge a unique id', () => {
    assert.equal(new Set(challenges.map((c) => c.id)).size, challenges.length);
  });
});

describe('real data', () => {
  const read = (name) => JSON.parse(fs.readFileSync(new URL(`../data/${name}.json`, import.meta.url)));
  const data = { world: read('world'), us: read('us-states'), fr: read('fr-departements'), themes: read('themes'), moreThemes: read('themes-more') };
  const byId = Object.fromEntries(buildChallenges(data).map((c) => [c.id, c]));
  const themes = Object.keys(data.themes).map((id) => byId[id]);
  const countries = new Set(data.world.features.map((f) => f.id));

  it('has a country on the globe for every themed item', () => {
    const lost = themes.flatMap((t) => t.items.filter((i) => !countries.has(i.countryId)).map((i) => `${t.id}: ${i.prompt}`));
    assert.deepEqual(lost, []);
  });

  it('has no repeated names or ids within a themed game', () => {
    for (const t of themes) {
      assert.equal(new Set(t.items.map((i) => i.id)).size, t.items.length, t.id);
      assert.equal(new Set(t.items.map((i) => i.prompt.toLowerCase())).size, t.items.length, t.id);
    }
  });

  it('only lists small islands that are in the quiz', () => {
    const quiz = new Set(data.world.features.filter((f) => f.quiz).map((f) => f.id));
    assert.deepEqual([...SMALL_ISLANDS].filter((id) => !quiz.has(id)), []);
  });

  it('leaves small islands out of Every Country, and greys them on the globe', () => {
    const game = withoutSmallIslands(byId['world-countries']);
    assert.equal(game.items.length, byId['world-countries'].items.length - SMALL_ISLANDS.size);
    assert.equal(game.focus.has('TUV'), false);
  });

  it('offers the islands choice only where it leaves enough countries', () => {
    const offered = Object.values(byId).filter(hasIslandOption).map((c) => c.id);
    assert.deepEqual(offered.sort(), ['africa', 'asia', 'capitals', 'europe', 'flags', 'north-america', 'world-countries']);
  });
});
