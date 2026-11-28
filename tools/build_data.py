"""Build the compact map files the app loads, from the raw sources in data-src/.

Usage:
    python3 tools/build_data.py

Reads data-src/*.geojson (see README for where each file comes from) and writes
data/world.json, data/us-states.json and data/fr-departements.json.

Coordinates stay in longitude/latitude (projection happens in the browser), are
simplified with Douglas-Peucker and rounded to 2 decimals (~1 km).
"""

from __future__ import annotations

import json
import logging
from pathlib import Path

logger = logging.getLogger(__name__)

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data-src"
OUT = ROOT / "data"

Ring = list[tuple[float, float]]

# Display names that read better than Natural Earth's ADMIN field.
NAME_OVERRIDES: dict[str, str] = {
    "USA": "United States",
    "MAC": "Macao",
    "HKG": "Hong Kong",
    "ALD": "Åland Islands",
    "BLM": "Saint-Barthélemy",
    "SWZ": "Eswatini",
    "CUW": "Curaçao",
    "PSX": "Palestine",
    "KOS": "Kosovo",
}

# Non-"Sovereign country" features that still count as countries in the quiz.
QUIZ_EXTRA = {"USA", "GBR", "NZL", "NLD", "FRA", "FIN", "DNK", "CHN", "AUS", "KOS", "ISR", "PSX"}
# Sovereign-typed features left out of the quiz (not widely recognised states).
QUIZ_EXCLUDE = {"CYN"}
# Features not drawn at all.
SKIP_FEATURES = {"ATA", "KAS"}

# Capital overrides where Natural Earth lists several or the seat of government differs.
CAPITAL_OVERRIDES: dict[str, str] = {
    "BOL": "Sucre",
    "ZAF": "Pretoria",
    "NLD": "Amsterdam",
    "MYS": "Kuala Lumpur",
    "CIV": "Yamoussoukro",
}


# Capitals missing from the populated-places source (South Sudan is coded SSD there; Nauru has no
# official capital, Yaren is the seat of government).
MANUAL_CAPITALS: dict[str, dict] = {
    "SDS": {"name": "Juba", "lat": 4.859, "lon": 31.571},
    "NRU": {"name": "Yaren", "lat": -0.547, "lon": 166.920},
}


def perpendicular_distance(p: tuple[float, float], a: tuple[float, float], b: tuple[float, float]) -> float:
    (x, y), (x1, y1), (x2, y2) = p, a, b
    dx, dy = x2 - x1, y2 - y1
    if dx == 0 and dy == 0:
        return ((x - x1) ** 2 + (y - y1) ** 2) ** 0.5
    t = max(0.0, min(1.0, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)))
    px, py = x1 + t * dx, y1 + t * dy
    return ((x - px) ** 2 + (y - py) ** 2) ** 0.5


def simplify(ring: Ring, tolerance: float) -> Ring:
    """Iterative Douglas-Peucker; keeps first and last point."""
    if len(ring) < 4:
        return ring
    keep = [False] * len(ring)
    keep[0] = keep[-1] = True
    stack = [(0, len(ring) - 1)]
    while stack:
        start, end = stack.pop()
        max_d, index = 0.0, start
        for i in range(start + 1, end):
            d = perpendicular_distance(ring[i], ring[start], ring[end])
            if d > max_d:
                max_d, index = d, i
        if max_d > tolerance:
            keep[index] = True
            stack.append((start, index))
            stack.append((index, end))
    return [pt for pt, k in zip(ring, keep) if k]


def bbox_area(ring: Ring) -> float:
    xs = [p[0] for p in ring]
    ys = [p[1] for p in ring]
    return (max(xs) - min(xs)) * (max(ys) - min(ys))


def outer_rings(geometry: dict) -> list[Ring]:
    """Outer rings only: holes are rare at this scale and dropping them keeps tapping simple."""
    if geometry["type"] == "Polygon":
        polys = [geometry["coordinates"]]
    elif geometry["type"] == "MultiPolygon":
        polys = geometry["coordinates"]
    else:
        raise ValueError(f"Unsupported geometry {geometry['type']}")
    return [[(float(x), float(y)) for x, y in poly[0]] for poly in polys]


def encode_rings(rings: list[Ring], tolerance: float, min_area: float, stats: dict[str, int]) -> list[list[float]]:
    """Simplify, drop specks (always keeping the largest ring), flatten to [lon, lat, lon, lat, ...]."""
    largest = max(rings, key=bbox_area)
    encoded: list[list[float]] = []
    for ring in rings:
        stats["rings_in"] += 1
        if ring is not largest and bbox_area(ring) < min_area:
            stats["rings_dropped_small"] += 1
            continue
        simple = simplify(ring, tolerance)
        if len(simple) < 4:
            simple = ring  # too few points left: keep the original shape
        flat: list[float] = []
        for x, y in simple:
            flat += [round(x, 2), round(y, 2)]
        encoded.append(flat)
    return encoded


def log_ring_stats(label: str, stats: dict[str, int]) -> None:
    kept = stats["rings_in"] - stats["rings_dropped_small"]
    logger.info(f"{label}: {stats['rings_in']} rings in, {kept} kept, {stats['rings_dropped_small']} dropped as smaller than the min area")


def continent_group(props: dict) -> str:
    region, sub = props["REGION_UN"], props["SUBREGION"]
    if region == "Americas":
        return "south-america" if sub == "South America" else "north-america"
    return region.lower()


def load_capitals(country_ids: set[str]) -> dict[str, dict]:
    places = json.loads((SRC / "ne_50m_populated_places_simple.geojson").read_text())["features"]
    logger.info(f"Populated places: {len(places)} in source")
    capitals: dict[str, dict] = {}
    for f in places:
        p = f["properties"]
        if p["featurecla"] not in ("Admin-0 capital", "Admin-0 capital alt"):
            continue
        cid = p["adm0_a3"]
        if cid not in country_ids:
            continue
        wanted = CAPITAL_OVERRIDES.get(cid)
        is_primary = p["featurecla"] == "Admin-0 capital"
        if wanted is not None and p["name"] != wanted:
            continue
        if cid in capitals and not is_primary and wanted is None:
            continue
        capitals[cid] = {"name": " ".join(p["name"].split()), "lat": round(p["latitude"], 3), "lon": round(p["longitude"], 3)}
    for cid, cap in MANUAL_CAPITALS.items():
        if cid in country_ids and cid not in capitals:
            capitals[cid] = cap
    logger.info(f"Capitals: matched {len(capitals)} of {len(country_ids)} quiz countries")
    missing = sorted(country_ids - capitals.keys())
    if missing:
        logger.warning(f"Countries with no capital in source (left out of the capitals game): {missing}")
    return capitals


def build_world() -> None:
    features = json.loads((SRC / "ne_50m_admin_0_countries.geojson").read_text())["features"]
    logger.info(f"World: {len(features)} features in source")
    skipped = [f["properties"]["ADM0_A3"] for f in features if f["properties"]["ADM0_A3"] in SKIP_FEATURES]
    features = [f for f in features if f["properties"]["ADM0_A3"] not in SKIP_FEATURES]
    logger.info(f"World: {len(features)} features after skipping {skipped} (not drawn)")

    def in_quiz(p: dict) -> bool:
        cid = p["ADM0_A3"]
        if cid in QUIZ_EXCLUDE:
            return False
        return p["TYPE"] in ("Sovereign country", "Sovereignty") or cid in QUIZ_EXTRA

    quiz_ids = {f["properties"]["ADM0_A3"] for f in features if in_quiz(f["properties"])}
    logger.info(f"World: {len(quiz_ids)} features in the quiz pool, {len(features) - len(quiz_ids)} drawn only")
    capitals = load_capitals(quiz_ids)

    stats = {"rings_in": 0, "rings_dropped_small": 0}
    out = []
    for f in features:
        p = f["properties"]
        cid = p["ADM0_A3"]
        iso2 = p["ISO_A2_EH"] if p["ISO_A2_EH"] != "-99" else None
        out.append({
            "id": cid,
            "name": NAME_OVERRIDES.get(cid, p["ADMIN"]),
            "iso2": iso2,
            "group": continent_group(p),
            "subregion": p["SUBREGION"],
            "pop": p["POP_EST"],
            "quiz": cid in quiz_ids,
            "capital": capitals.get(cid),
            "rings": encode_rings(outer_rings(f["geometry"]), tolerance=0.04, min_area=0.02, stats=stats),
        })
    log_ring_stats("World", stats)
    write_json("world.json", {"features": sorted(out, key=lambda x: x["name"])})


def build_us() -> None:
    features = json.loads((SRC / "ne_110m_admin_1_states_provinces.geojson").read_text())["features"]
    logger.info(f"US states: {len(features)} features in source")
    # Alaska and Hawaii stay where they are: the globe shows them in place, so no insets.
    stats = {"rings_in": 0, "rings_dropped_small": 0}
    out = []
    for f in features:
        p = f["properties"]
        out.append({
            "id": p["iso_3166_2"],
            "name": p["name"],
            "abbr": p["postal"],
            "quiz": True,
            "rings": encode_rings(outer_rings(f["geometry"]), tolerance=0.02, min_area=0.0, stats=stats),
        })
    log_ring_stats("US states", stats)
    write_json("us-states.json", {"features": sorted(out, key=lambda x: x["name"])})


def build_france() -> None:
    features = json.loads((SRC / "departements-version-simplifiee.geojson").read_text())["features"]
    logger.info(f"French départements: {len(features)} features in source (metropolitan France only)")
    stats = {"rings_in": 0, "rings_dropped_small": 0}
    out = []
    for f in features:
        p = f["properties"]
        out.append({
            "id": f"FR-{p['code']}",
            "name": p["nom"],
            "code": p["code"],
            "quiz": True,
            "rings": encode_rings(outer_rings(f["geometry"]), tolerance=0.01, min_area=0.0005, stats=stats),
        })
    log_ring_stats("French départements", stats)
    write_json("fr-departements.json", {"features": sorted(out, key=lambda x: x["code"])})


def build_street_places() -> None:
    """Places the street-photo game searches around. The app looks for a Mapillary photo near one at random."""
    world_ids = {f["properties"]["ADM0_A3"] for f in json.loads((SRC / "ne_50m_admin_0_countries.geojson").read_text())["features"]}
    world_ids -= SKIP_FEATURES
    places = json.loads((SRC / "ne_50m_populated_places_simple.geojson").read_text())["features"]
    logger.info(f"Street places: {len(places)} populated places in source")
    out = []
    dropped: list[str] = []
    # The two Natural Earth files code a few countries differently.
    aliases = {"SSD": "SDS"}
    for f in places:
        p = f["properties"]
        country = aliases.get(p["adm0_a3"], p["adm0_a3"])
        if country not in world_ids:
            dropped.append(f"{p['name']} ({p['adm0_a3']})")
            continue
        out.append({
            "id": f"p{p['ne_id']}",
            "name": " ".join(p["name"].split()),
            "country": country,
            "lat": round(p["latitude"], 4),
            "lon": round(p["longitude"], 4),
        })
    if dropped:
        logger.warning(f"Street places: dropped {len(dropped)} whose country isn't drawn on the globe: {dropped}")
    logger.info(f"Street places: kept {len(out)} in {len({o['country'] for o in out})} countries")
    write_json("street-places.json", {"places": sorted(out, key=lambda x: x["id"])})


def write_json(name: str, payload: dict) -> None:
    path = OUT / name
    path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")))
    logger.info(f"Wrote {path.relative_to(ROOT)} ({path.stat().st_size / 1024:.0f} KB)")


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    OUT.mkdir(exist_ok=True)
    build_world()
    build_us()
    build_france()
    build_street_places()


if __name__ == "__main__":
    main()
