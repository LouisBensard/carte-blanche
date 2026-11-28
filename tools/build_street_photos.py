"""Build the street-photo bank (data/street-photos.json) for the "Où suis-je ?" game.

For each place in data/street-places.json, it looks for Mapillary photos at random spots around
the place and keeps up to PHOTOS_PER_PLACE of them. Only photo ids and locations are stored: the
game fetches each image live from Mapillary, so photos stay credited and up to date.

Live searching during play is too slow (Mapillary's box search takes seconds to time out in busy
cities), hence this bank. Needs the Mapillary token in js/config.js.

    python3 tools/build_street_photos.py

Progress is saved as it goes (data-src/street-photos.partial.jsonl), so it can be stopped and
re-run; finished places are skipped.
"""

from __future__ import annotations

import json
import logging
import math
import random
import re
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

logger = logging.getLogger(__name__)

ROOT = Path(__file__).resolve().parent.parent
PLACES = ROOT / "data" / "street-places.json"
OUT = ROOT / "data" / "street-photos.json"
PARTIAL = ROOT / "data-src" / "street-photos.partial.jsonl"
CONFIG = ROOT / "js" / "config.js"

PHOTOS_PER_PLACE = 6
# Search spots per place: distance from the centre (km). Close spots first, where coverage is likeliest.
SPOT_DISTANCES_KM = [0.5, 1, 1.5, 2, 3, 3, 4, 5, 6, 8, 10, 12, 15, 15]
RADIUS_M = 50  # Mapillary's maximum for a radius search
WORKERS = 6
RETRIES = 3
API = "https://graph.mapillary.com/images"
# macOS's own CA bundle: this Python install has none of its own.
TLS = ssl.create_default_context(cafile="/etc/ssl/cert.pem")
KM_PER_DEG = 111.32


def read_token() -> str:
    match = re.search(r"MAPILLARY_TOKEN = '([^']*)'", CONFIG.read_text())
    if not match or not match.group(1).startswith("MLY|"):
        raise SystemExit("No Mapillary token in js/config.js (it should start with MLY|)")
    return match.group(1)


def spot_near(lon: float, lat: float, km: float, rng: random.Random) -> tuple[float, float]:
    deg = km * math.sqrt(rng.random()) / KM_PER_DEG
    angle = rng.random() * 2 * math.pi
    return lon + deg * math.cos(angle) / max(math.cos(math.radians(lat)), 0.2), lat + deg * math.sin(angle)


def search(token: str, lon: float, lat: float) -> list[dict]:
    """Flat (not 360°) photos within RADIUS_M of a spot. Retries transient errors."""
    query = urllib.parse.urlencode({
        "access_token": token,
        "fields": "id,computed_geometry,geometry,is_pano",
        "lat": f"{lat:.6f}",
        "lng": f"{lon:.6f}",
        "radius": RADIUS_M,
        "limit": 20,
    })
    for attempt in range(RETRIES):
        try:
            with urllib.request.urlopen(f"{API}?{query}", context=TLS, timeout=30) as res:
                data = json.load(res).get("data", [])
            break
        except (urllib.error.URLError, TimeoutError) as err:
            if isinstance(err, urllib.error.HTTPError) and err.code in (400, 401, 403):
                raise SystemExit(f"Mapillary refused the request ({err.code}): check the token")
            if attempt == RETRIES - 1:
                logger.warning(f"Giving up on a search after {RETRIES} tries: {type(err).__name__} {getattr(err, 'code', '')}")
                return []
            time.sleep(2 * (attempt + 1))
    photos = []
    for item in data:
        geometry = item.get("computed_geometry") or item.get("geometry")
        if item.get("is_pano") or not geometry:
            continue
        photos.append({"id": str(item["id"]), "lon": geometry["coordinates"][0], "lat": geometry["coordinates"][1]})
    return photos


def photos_for(token: str, place: dict) -> list[dict]:
    rng = random.Random(place["id"])  # repeatable per place
    found: dict[str, dict] = {}
    for km in SPOT_DISTANCES_KM:
        if len(found) >= PHOTOS_PER_PLACE:
            break
        candidates = [p for p in search(token, *spot_near(place["lon"], place["lat"], km, rng)) if p["id"] not in found]
        if candidates:
            pick = rng.choice(candidates)  # one per spot, so a place's photos are spread out
            found[pick["id"]] = pick
    return list(found.values())


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    token = read_token()
    places = json.loads(PLACES.read_text())["places"]
    PARTIAL.parent.mkdir(exist_ok=True)
    done: dict[str, list[dict]] = {}
    if PARTIAL.exists():
        for line in PARTIAL.read_text().splitlines():
            row = json.loads(line)
            done[row["place"]] = row["photos"]
    todo = [p for p in places if p["id"] not in done]
    logger.info(f"Street photos: {len(places)} places, {len(done)} already done, {len(todo)} to search")

    lock = threading.Lock()
    started = time.time()

    def work(place: dict) -> None:
        photos = photos_for(token, place)
        with lock:
            done[place["id"]] = photos
            with PARTIAL.open("a") as f:
                f.write(json.dumps({"place": place["id"], "photos": photos}) + "\n")
            n = len(done)
            if n % 50 == 0:
                rate = (n - (len(places) - len(todo))) / max(time.time() - started, 1)
                logger.info(f"  {n}/{len(places)} places searched ({rate * 60:.0f}/min)")

    with ThreadPoolExecutor(WORKERS) as pool:
        list(pool.map(work, todo))

    # Final file: places (name, country) once, then photos pointing at them by index.
    by_id = {p["id"]: p for p in places}
    kept_places: list[dict] = []
    photos_out: list[list] = []
    empty = []
    for place_id in sorted(done):
        photos = done[place_id]
        if not photos:
            empty.append(by_id[place_id]["name"])
            continue
        index = len(kept_places)
        place = by_id[place_id]
        kept_places.append([place["name"], place["country"]])
        for photo in photos:
            photos_out.append([photo["id"], round(photo["lon"], 5), round(photo["lat"], 5), index])
    logger.info(f"Street photos: {len(photos_out)} photos around {len(kept_places)} places in {len({c for _, c in kept_places})} countries")
    logger.info(f"Street photos: {len(empty)} places had no photo nearby and are left out")
    OUT.write_text(json.dumps({"places": kept_places, "photos": photos_out}, ensure_ascii=False, separators=(",", ":")))
    logger.info(f"Wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
