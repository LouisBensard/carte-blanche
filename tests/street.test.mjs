import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { findPhoto, jitter, parseImages, photoPageUrl, searchBox } from '../js/street.js';
import { createRng } from '../js/game.js';
import { haversineKm } from '../js/geo.js';

const image = (id, extra = {}) => ({
  id,
  thumb_1024_url: `https://example.test/${id}.jpg`,
  computed_geometry: { type: 'Point', coordinates: [4.84, 45.76] },
  creator: { username: 'someone', id: '1' },
  is_pano: false,
  ...extra,
});

/** Stand-in for fetch: answers each call with the next canned body, and records the URLs asked for. */
function fakeFetch(bodies, status = 200) {
  const urls = [];
  const fn = async (url) => {
    urls.push(url);
    return { ok: status === 200, status, json: async () => bodies[Math.min(urls.length - 1, bodies.length - 1)] };
  };
  return { fn, urls };
}

describe('searchBox', () => {
  it('stays under Mapillary’s 0.01 square-degree limit', () => {
    const [w, s, e, n] = searchBox([4.84, 45.76]);
    assert.ok((e - w) * (n - s) < 0.01);
  });

  it('is centred on the point', () => {
    const [w, s, e, n] = searchBox([10, 20]);
    assert.deepEqual([(w + e) / 2, (s + n) / 2].map((v) => Math.round(v * 1e4) / 1e4), [10, 20]);
  });
});

describe('jitter', () => {
  it('stays within the given distance', () => {
    const rng = createRng(5);
    for (let i = 0; i < 200; i++) {
      const p = jitter([2.35, 48.86], 15, rng);
      assert.ok(haversineKm([2.35, 48.86], p) <= 15.2);
    }
  });
});

describe('parseImages', () => {
  it('keeps flat photos with a thumbnail and a location', () => {
    const photos = parseImages({ data: [image('a')] });
    assert.deepEqual(photos, [{ id: 'a', url: 'https://example.test/a.jpg', lonLat: [4.84, 45.76], creator: 'someone' }]);
  });

  it('drops 360° panoramas and photos without a thumbnail', () => {
    const photos = parseImages({ data: [image('pano', { is_pano: true }), image('nothumb', { thumb_1024_url: undefined })] });
    assert.deepEqual(photos, []);
  });

  it('falls back to the original location when there is no computed one', () => {
    const [photo] = parseImages({ data: [image('b', { computed_geometry: undefined, geometry: { coordinates: [1, 2] } })] });
    assert.deepEqual(photo.lonLat, [1, 2]);
  });

  it('copes with an empty or odd response', () => {
    assert.deepEqual([parseImages(null), parseImages({})], [[], []]);
  });
});

describe('findPhoto', () => {
  const place = { lon: 4.84, lat: 45.76 };

  it('returns a photo from the first search that has one', async () => {
    const { fn, urls } = fakeFetch([{ data: [] }, { data: [image('x')] }]);
    const photo = await findPhoto(place, { token: 'MLY|test', rng: createRng(1), fetchFn: fn });
    assert.deepEqual([photo.id, urls.length], ['x', 2]);
  });

  it('asks for a bounding box, the needed fields and the token', async () => {
    const { fn, urls } = fakeFetch([{ data: [image('x')] }]);
    await findPhoto(place, { token: 'MLY|test', rng: createRng(1), fetchFn: fn });
    const url = new URL(urls[0]);
    assert.equal(url.searchParams.get('access_token'), 'MLY|test');
    assert.equal(url.searchParams.get('bbox').split(',').length, 4);
    assert.ok(url.searchParams.get('fields').includes('thumb_1024_url'));
  });

  it('returns null after three empty searches', async () => {
    const { fn, urls } = fakeFetch([{ data: [] }]);
    assert.equal(await findPhoto(place, { token: 't', rng: createRng(1), fetchFn: fn }), null);
    assert.equal(urls.length, 3);
  });

  it('throws when the API refuses, e.g. a bad token', async () => {
    const { fn } = fakeFetch([{}], 401);
    await assert.rejects(findPhoto(place, { token: 'bad', rng: createRng(1), fetchFn: fn }));
  });
});

describe('photoPageUrl', () => {
  it('links to the photo on Mapillary', () => {
    assert.equal(photoPageUrl('123'), 'https://www.mapillary.com/app/?pKey=123');
  });
});
