import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { loadSavedPhoto, savePhoto, savePhotos, savedPhotoIds } from '../js/offline.js';

/** In-memory stand-in for Cache Storage. */
function memoryCaches() {
  const entries = new Map();
  const cache = {
    put: async (key, res) => entries.set(key, res),
    match: async (key) => entries.get(key)?.clone(),
    keys: async () => [...entries.keys()].map((key) => ({ url: `https://example.test/app/${key}` })),
  };
  return { open: async () => cache };
}

/** Answers the photo lookup with a link, and the link with image bytes. `gone` ids no longer exist. */
function fakeFetch(gone = []) {
  return async (url) => {
    if (url.endsWith('.jpg')) return new Response('image-bytes', { headers: { 'Content-Type': 'image/jpeg' } });
    const id = new URL(url).pathname.slice(1);
    if (gone.includes(id)) return new Response(JSON.stringify({ error: { code: 100 } }), { status: 400 });
    return new Response(JSON.stringify({ id, thumb_1024_url: `https://example.test/${id}.jpg`, creator: { username: 'Zoé' } }));
  };
}

describe('savePhoto', () => {
  it('saves the image with its photographer', async () => {
    const store = memoryCaches();
    await savePhoto('111', { token: 't', fetchFn: fakeFetch(), store });
    const photo = await loadSavedPhoto('111', store);
    assert.deepEqual([photo.id, photo.creator, photo.url.startsWith('blob:')], ['111', 'Zoé', true]);
  });

  it('reports a failure when there is no connection', async () => {
    const offline = async () => {
      throw new TypeError('Failed to fetch');
    };
    assert.equal(await savePhoto('111', { token: 't', fetchFn: offline, store: memoryCaches() }), false);
  });
});

describe('savePhotos', () => {
  it('skips photos that no longer exist and counts the rest', async () => {
    const store = memoryCaches();
    const saved = await savePhotos(['1', '2', '3'], { token: 't', fetchFn: fakeFetch(['2']), store }, () => {});
    assert.equal(saved, 2);
    assert.deepEqual([...(await savedPhotoIds(store))].sort(), ['1', '3']);
  });
});

describe('loadSavedPhoto', () => {
  it('is null for a photo that was never saved', async () => {
    assert.equal(await loadSavedPhoto('9', memoryCaches()), null);
  });
});
