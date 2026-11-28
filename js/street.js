// Street photos from Mapillary (CC BY-SA) for the "Où suis-je ?" game.
// The photo bank (data/street-photos.json, built by tools/build_street_photos.py) lists photo ids and
// where they were taken. Images are fetched live by id, which is fast (searching live is not).
// Network code takes its fetch function as an argument, so it can be tested without the API.

const GRAPH = 'https://graph.mapillary.com';
/** Mapillary's error code for an object that doesn't exist (any more). */
const MISSING_OBJECT = 100;

/**
 * Bank file to game items.
 * bank: { places: [[name, countryId], ...], photos: [[photoId, lon, lat, placeIndex], ...] }
 */
export function bankItems(bank) {
  return bank.photos.map(([id, lon, lat, placeIndex]) => {
    const [place, countryId] = bank.places[placeIndex];
    return { id: String(id), place, countryId, lon, lat };
  });
}

/**
 * Fresh image link and photographer for a photo id: { id, url, creator }.
 * Resolves null when the photo is gone (removed from Mapillary); throws on other failures.
 */
export async function fetchPhoto(id, { token, fetchFn = fetch }) {
  const url = `${GRAPH}/${encodeURIComponent(id)}?access_token=${encodeURIComponent(token)}&fields=id,thumb_1024_url,creator`;
  const res = await fetchFn(url);
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    // A removed photo comes back as 400 with error code 100 ("does not exist"); a bad token as code 190.
    if (json?.error?.code === MISSING_OBJECT) return null;
    throw new Error(`Mapillary answered ${res.status}${json?.error?.code ? ` (code ${json.error.code})` : ''}`);
  }
  if (!json?.thumb_1024_url) return null;
  return { id: String(json.id ?? id), url: json.thumb_1024_url, creator: json.creator?.username ?? null };
}

/** The photo's page on Mapillary, for attribution. */
export function photoPageUrl(id) {
  return `https://www.mapillary.com/app/?pKey=${encodeURIComponent(id)}`;
}
