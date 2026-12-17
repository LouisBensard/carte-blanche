// Street photos saved on the device, so "Où suis-je ?" works without a connection.
// They live in their own cache (Cache Storage), which app updates leave alone (see sw.js).

import { fetchPhoto } from './street.js';

export const PHOTO_CACHE = 'carte-blanche-photos';
/** Photos saved per press of the button: about 18 MB. */
export const SAVE_BATCH = 200;
const PARALLEL = 6;
const KEY_PREFIX = 'offline-photo/';

const keyFor = (id) => `${KEY_PREFIX}${id}`;

/** Ids of the photos saved on this device. */
export async function savedPhotoIds(store = caches) {
  const cache = await store.open(PHOTO_CACHE);
  return new Set((await cache.keys()).map((req) => req.url.split(KEY_PREFIX).pop()));
}

/** A saved photo as { id, url, creator }, or null. Its url is a blob: link; revoke it after use. */
export async function loadSavedPhoto(id, store = caches) {
  const res = await (await store.open(PHOTO_CACHE)).match(keyFor(id));
  if (!res) return null;
  const creator = decodeURIComponent(res.headers.get('X-Creator') ?? '') || null;
  return { id, url: URL.createObjectURL(await res.blob()), creator };
}

/** Download one photo to the device. Returns false when the photo is gone or the download fails. */
export async function savePhoto(id, { token, fetchFn = fetch, store = caches }) {
  try {
    const photo = await fetchPhoto(id, { token, fetchFn });
    if (!photo) return false;
    const image = await fetchFn(photo.url);
    if (!image.ok) return false;
    // The photographer's name travels with the photo, for the credit line.
    const headers = { 'Content-Type': image.headers.get('Content-Type') ?? 'image/jpeg', 'X-Creator': encodeURIComponent(photo.creator ?? '') };
    await (await store.open(PHOTO_CACHE)).put(keyFor(id), new Response(await image.blob(), { headers }));
    return true;
  } catch {
    return false; // offline, or no space left
  }
}

/** Download several photos, a few at a time. onSaved(id) runs after each one. Returns how many were saved. */
export async function savePhotos(ids, options, onSaved) {
  const queue = [...ids];
  let saved = 0;
  const worker = async () => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      if (!(await savePhoto(id, options))) continue;
      saved++;
      onSaved(id);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return saved;
}
