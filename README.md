# Carte Blanche

*Start with a blank map. Colour in the world.*

An open-source geography game for the browser, on desktop and phone. You get a place, you tap
where it is. Each place you answer right twice gets coloured in, so the blank map slowly fills up.

No build step, no dependencies: plain HTML, CSS and JavaScript modules, with an SVG map.

## What's in it

**Le Monde**
- Every country (198), or one continent at a time: Europe, Asia, Africa, North & Central America, South America, Oceania
- World capitals: tap where the city is; points go down the further away you tap
- Flags: you see a flag, you tap its country

**Les Régions**
- US states (50 + D.C., with Alaska and Hawaii in the boxes)
- Départements français (the 96 in mainland France and Corsica)

**Les Curiosités**: tap the place each one comes from
- World Food: where each dish comes from (pizza Margherita → Naples, Caesar salad → Tijuana…)
- World Tech: where each company or invention started (Apple → Los Altos garage, Linux → Helsinki…)
- Music Origins: where each music style was born (techno → Detroit, tango → Buenos Aires…)
- Birthplaces of Sport: where each sport was invented (basketball → Springfield, pétanque → La Ciotat…)
- Wonders & Landmarks: famous monuments and natural wonders

**Also**
- Quick rounds (10 places) favour what you haven't learned yet; **Whole map** goes through every item
- Score = accuracy + speed bonus; best score saved per challenge
- Mastery per place (0–3): a place counts as learned from level 2, and the home map shows every country you've learned
- Atlas: tap any country, state or département to see its name, capital, flag and population
- Pan, pinch and wheel zoom; tiny countries get a round tap target
- Light and dark themes; installable as an app; works offline once installed (on HTTPS)
- Progress is stored in the browser (`localStorage`); no account, no server

## Run it locally

The app loads its map files with `fetch`, so it needs to be served over HTTP: opening `index.html`
directly won't work.

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. To try it on your phone, use your computer's local IP on the same Wi-Fi.

## Deploy

Any static host works. On GitHub Pages: push the repo, then Settings → Pages → deploy from the `main` branch,
root folder. The offline service worker only turns on over HTTPS.

## Tests

The tests use Node's built-in runner (Node 20+), with no packages to install:

```bash
node --experimental-detect-module --test tests/
```

(On Node 22.7 and later the flag can be left out.) They cover scoring, mastery, picking items,
saved progress, projections and distances, and how the challenges are built.

## Rebuilding the map data

`data/*.json` is committed, so you only need this to change the maps. The raw sources go in `data-src/`
(git-ignored):

| File | Source | Licence |
| --- | --- | --- |
| `ne_50m_admin_0_countries.geojson` | [Natural Earth](https://github.com/nvkelso/natural-earth-vector/tree/master/geojson) | Public domain |
| `ne_110m_admin_1_states_provinces.geojson` | Natural Earth | Public domain |
| `ne_50m_populated_places_simple.geojson` | Natural Earth | Public domain |
| `departements-version-simplifiee.geojson` | [france-geojson](https://github.com/gregoiredavid/france-geojson) | Licence Ouverte / Etalab |

```bash
python3 tools/build_data.py   # simplifies the shapes and writes data/world.json, us-states.json, fr-departements.json
python3 tools/make_icons.py   # renders the PNG app icons (needs Pillow)
```

The build script logs how many features and rings it keeps or drops, and why.

## Adding a themed challenge

1. Add a list to `data/themes.json`: `{ "id", "name", "place", "lat", "lon", "fact" }` per item.
2. Add an entry to `THEMES` in `js/challenges.js` (title, blurb, icon) and a prompt line to `KICKERS` in `js/main.js`.

## Project layout

```
index.html            page shell
css/style.css         all styles (light + dark)
js/main.js            screens: home, game, results, atlas
js/map.js             SVG map: drawing, pan/zoom, tap detection
js/game.js            scoring, mastery, item picking, round state (no DOM)
js/progress.js        saved progress (no DOM)
js/challenges.js      challenge catalogue (no DOM)
js/geo.js             distances, paths, bounding boxes (no DOM)
js/projection.js      Natural Earth + equirectangular projections (no DOM)
data/                 compact map files and themed datasets
tools/                data build + icon scripts (Python)
tests/                unit tests (node:test)
sw.js                 offline cache
```

## Known limits

- Flags use emoji. Windows shows the two-letter code instead of a picture.
- Overseas départements and the smallest islands at this map scale aren't included.
- Palestine has no capital in the source data, so it's left out of the capitals game (the build log names it).
- Some origin stories (poutine, döner in bread, rock 'n' roll…) are disputed. The facts say "commonly credited" where that's the case.

## Credits

Inspired by the much-missed Geomaster Plus for iPhone. The design and code here are new.

Code: MIT licence (see `LICENSE`). Map data: Natural Earth (public domain) and france-geojson (Licence Ouverte / Etalab 2.0).
