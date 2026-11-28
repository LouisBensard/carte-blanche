// Street photos from Mapillary (CC BY-SA) for the "Où suis-je ?" game. Network code takes its
// fetch function and random source as arguments, so it can be tested without the API.

const API = 'https://graph.mapillary.com/images';
const FIELDS = 'id,thumb_1024_url,computed_geometry,geometry,creator,is_pano';
/** Half-size of the search box in degrees. Mapillary wants boxes under 0.01 square degrees (0.09² = 0.0081). */
const BOX_HALF_DEG = 0.045;
const KM_PER_DEG = 111.32;
const DEG = Math.PI / 180;

/** Search box [west, south, east, north] around a lon/lat. */
export function searchBox([lon, lat], half = BOX_HALF_DEG) {
  return [lon - half, lat - half, lon + half, lat + half].map((v) => Math.round(v * 1e5) / 1e5);
}

/** A point up to maxKm from [lon, lat] in a random direction, spread evenly over the disc. */
export function jitter([lon, lat], maxKm, rng) {
  const deg = (maxKm * Math.sqrt(rng())) / KM_PER_DEG;
  const angle = rng() * 2 * Math.PI;
  return [lon + (deg * Math.cos(angle)) / Math.max(Math.cos(lat * DEG), 0.2), lat + deg * Math.sin(angle)];
}

/** Usable photos from an API response: flat (not 360°) images with a thumbnail and a location. */
export function parseImages(json) {
  return (json?.data ?? [])
    .filter((i) => i.thumb_1024_url && !i.is_pano && (i.computed_geometry ?? i.geometry)?.coordinates)
    .map((i) => ({
      id: String(i.id),
      url: i.thumb_1024_url,
      lonLat: (i.computed_geometry ?? i.geometry).coordinates.slice(0, 2),
      creator: i.creator?.username ?? null,
    }));
}

/** The photo's page on Mapillary, for attribution. */
export function photoPageUrl(id) {
  return `https://www.mapillary.com/app/?pKey=${encodeURIComponent(id)}`;
}

/**
 * Find a photo near a place: first somewhere up to 15 km around it, then closer, then right at it.
 * Resolves to { id, url, lonLat, creator }, or null when there's no photo there.
 * Throws when the API itself fails (bad token, network down).
 */
export async function findPhoto(place, { token, rng, fetchFn = fetch }) {
  const centre = [place.lon, place.lat];
  for (const point of [jitter(centre, 15, rng), jitter(centre, 4, rng), centre]) {
    const [w, s, e, n] = searchBox(point);
    const url = `${API}?access_token=${encodeURIComponent(token)}&fields=${FIELDS}&bbox=${w},${s},${e},${n}&limit=40`;
    const res = await fetchFn(url);
    if (!res.ok) throw new Error(`Mapillary answered ${res.status}`);
    const photos = parseImages(await res.json());
    if (photos.length) return photos[Math.floor(rng() * photos.length)];
  }
  return null;
}
