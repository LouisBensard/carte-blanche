import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { bankItems, fetchPhoto, photoPageUrl } from '../js/street.js';

/** Stand-in for fetch: answers every call with the same status and body, and records the URLs asked for. */
function fakeFetch(status, body) {
  const urls = [];
  const fn = async (url) => {
    urls.push(url);
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
  return { fn, urls };
}

describe('bankItems', () => {
  const bank = { places: [['Lyon', 'FRA'], ['Nairobi', 'KEN']], photos: [['111', 4.8, 45.7, 0], [222, 36.8, -1.3, 1]] };

  it('joins each photo to its place', () => {
    assert.deepEqual(bankItems(bank)[0], { id: '111', place: 'Lyon', countryId: 'FRA', lon: 4.8, lat: 45.7 });
  });

  it('turns numeric ids into strings', () => {
    assert.equal(bankItems(bank)[1].id, '222');
  });
});

describe('fetchPhoto', () => {
  it('returns the image link and photographer', async () => {
    const { fn } = fakeFetch(200, { id: '111', thumb_1024_url: 'https://example.test/a.jpg', creator: { username: 'someone' } });
    assert.deepEqual(await fetchPhoto('111', { token: 'MLY|t', fetchFn: fn }), { id: '111', url: 'https://example.test/a.jpg', creator: 'someone' });
  });

  it('asks for that photo id with the token', async () => {
    const { fn, urls } = fakeFetch(200, { id: '111', thumb_1024_url: 'x' });
    await fetchPhoto('111', { token: 'MLY|t', fetchFn: fn });
    const url = new URL(urls[0]);
    assert.deepEqual([url.pathname, url.searchParams.get('access_token')], ['/111', 'MLY|t']);
  });

  it('returns null for a photo that has been removed', async () => {
    const { fn } = fakeFetch(400, { error: { code: 100, error_subcode: 33 } });
    assert.equal(await fetchPhoto('1', { token: 't', fetchFn: fn }), null);
  });

  it('returns null when there is no image link', async () => {
    const { fn } = fakeFetch(200, { id: '111' });
    assert.equal(await fetchPhoto('111', { token: 't', fetchFn: fn }), null);
  });

  it('throws on a bad token', async () => {
    const { fn } = fakeFetch(400, { error: { code: 190, type: 'OAuthException' } });
    await assert.rejects(fetchPhoto('111', { token: 'bad', fetchFn: fn }), /code 190/);
  });

  it('throws when the server fails', async () => {
    const { fn } = fakeFetch(500, null);
    await assert.rejects(fetchPhoto('111', { token: 't', fetchFn: fn }), /500/);
  });
});

describe('photoPageUrl', () => {
  it('links to the photo on Mapillary', () => {
    assert.equal(photoPageUrl('123'), 'https://www.mapillary.com/app/?pKey=123');
  });
});
