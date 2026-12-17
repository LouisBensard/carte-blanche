# Carte Blanche

*Start with a blank map. Colour in the world.*

An open-source geography game for the browser, on desktop and phone. You get a place, you spin the
globe and tap where it is. Each place you get right is coloured in, so the blank globe fills up
during the game.

**Play it:** https://louisbensard.com/carte-blanche/

<p align="center"><img src="docs/demo.gif" alt="Carte Blanche on a phone: the home globe, a Europe round with right and wrong answers, and a World Food guess" width="320"></p>

No build step, no dependencies: plain HTML, CSS and JavaScript modules, with an SVG globe.

## What's in it

**Le Monde**
- Every country (198), or one continent at a time: Europe, Asia, Africa, North & Central America, South America, Oceania.
  A tap within 30 km of the right country (just over a border, or in the sea beside a small island) counts.
- World capitals: tap the country the city is in
- Flags: you see a flag, you tap its country

**Où suis-je ?**
- Street photos: a real street photo from somewhere on Earth; tap where it was taken. You win
  if you tap the right country, or anywhere within 250 km of the spot (closer earns more points). Photos come from [Mapillary](https://www.mapillary.com)
  (CC BY-SA): a bank of 1,981 photos around 665 cities in 172 countries. Play the whole world or one
  continent, in runs of 10, 30 or 50 photos (each keeps its own best score). Needs a Mapillary token (see below).

**Les Régions**
- US states (50 + D.C.; Alaska and Hawaii are where they really are, so spin the globe to find them)
- Départements français (the 96 in mainland France and Corsica)

**Les Curiosités**: tap the country each one comes from (a tap within 500 km of the spot also counts)
- World Food (380): where each dish comes from (pizza Margherita → Naples, Caesar salad → Tijuana…)
- Tech & Brands (402): where each company or invention started (Apple → Los Altos garage, Linux → Helsinki…)
- World Music (310): styles, instruments and bands (techno → Detroit, tango → Buenos Aires…)
- World Sport (250): sports, games and famous clubs (basketball → Springfield, pétanque → La Ciotat…)
- Wonders & Landmarks (340): famous monuments and natural wonders
- History (400): where battles, treaties and turning points happened (Bastille, Waterloo, Adwa, Treaty of Waitangi…)

**Also**
- Sections fold open and shut; they all start closed
- Rounds of 10 (or 30 and 50 for street photos and the Curiosités) favour what you don't know yet; **All** goes through every item
- Country games can leave out 31 small island countries
- The score is the number of right answers and the time you took to answer: "8/10 in 1:12". Cards show your best game, and each game lists your past ones
- Sounds and animations for right and wrong answers; each new place is announced in the middle of the screen
- After a wrong answer the game shows the right one, then moves on by itself after 3 seconds (or tap Next)
- Street photos can be saved on the device (200 at a time, about 18 MB) to play without a connection
- Atlas: names on the globe; tap any country, state or département to see its capital, flag and population
- A 3D globe: drag to spin (with a flick), pinch or scroll to zoom; it flies to each answer
- Tiny countries get a round tap target until you zoom in
- Country names on the globe in games where the name isn't the answer (street photos, capitals, origins)
- Light and dark themes; installable as an app; works offline once installed (on HTTPS)
- Progress is stored in the browser (`localStorage`); no account, no server

## Run it locally

The app loads its map files with `fetch`, so it needs to be served over HTTP: opening `index.html`
directly won't work.

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. To try it on your phone, use your computer's local IP on the same Wi-Fi.

## Street photos (Mapillary token)

The street-photo game only appears once `js/config.js` has a Mapillary client token:

1. Sign in at https://www.mapillary.com/dashboard/developers and register an app to get a client token (`MLY|...`).
2. Put it in `js/config.js` as `MAPILLARY_TOKEN`.

The token sits in the public page, like any browser app's, so use one made just for this site.
Mapillary's terms ask apps to credit Mapillary visibly; each photo links to its page on Mapillary.

The photo bank (`data/street-photos.json`) holds photo ids and locations only; images are fetched
live by id. Searching Mapillary live is too slow for play (box searches in busy cities take seconds
or time out), so the bank is built ahead of time:

```bash
python3 tools/build_street_photos.py   # about 30 minutes; resumable; needs the token in js/config.js
```

It looks at random spots up to 15 km around each place in `data/street-places.json` and keeps up to
6 photos per place, skipping 360° panoramas.

## Deploy

Any static host works. On GitHub Pages: push the repo, then Settings → Pages → deploy from the `main` branch,
root folder. The offline service worker only turns on over HTTPS.

## Tests

The tests use Node's built-in runner (Node 20+), with no packages to install:

```bash
node --experimental-detect-module --test tests/
```

(On Node 22.7 and later the flag can be left out.) They cover scoring, mastery, picking items,
saved progress, the globe projection and horizon clipping, distances, and how the challenges are built.

## Recording the demo GIF

`docs/demo.gif` is recorded by playing the game in headless Chrome. It needs Google Chrome and Pillow:

```bash
python3 tools/record_demo.py
```

The run is repeatable: the random picks are seeded.

## Rebuilding the map data

`data/*.json` is committed, so you only need this to change the maps. The raw sources go in `data-src/`
(git-ignored):

| File | Source | Licence |
| --- | --- | --- |
| `ne_50m_admin_0_countries.geojson` | [Natural Earth](https://github.com/nvkelso/natural-earth-vector/tree/master/geojson) | Public domain |
| `ne_110m_admin_1_states_provinces.geojson` | Natural Earth | Public domain |
| `ne_50m_populated_places_simple.geojson` | Natural Earth (capitals, street-photo places) | Public domain |
| `departements-version-simplifiee.geojson` | [france-geojson](https://github.com/gregoiredavid/france-geojson) | Licence Ouverte / Etalab |

```bash
python3 tools/build_data.py   # writes data/world.json, us-states.json, fr-departements.json, street-places.json
python3 tools/make_icons.py   # renders the PNG app icons (needs Pillow)
```

The build script logs how many features and rings it keeps or drops, and why.

## The Curiosités item banks

`data/themes.json` is written by hand (210 items). `data/themes-more.json` adds about 1,870 from
[Wikidata](https://www.wikidata.org) (CC0): well-known items with one clear country, ranked by the number of
Wikipedia languages that cover them. To rebuild it:

```bash
node --experimental-detect-module tools/build_themes.mjs
```

The script drops disputed origins, names that give the country away, and a list of items rejected by hand
(`REJECTED`). Found a wrong one? Add its name there and run it again.

## Adding a themed challenge

1. Add a list to `data/themes.json`: `{ "id", "name", "place", "lat", "lon", "fact" }` per item.
2. Add an entry to `THEMES` in `js/challenges.js` (title, blurb, icon) and a prompt line to `KICKERS` in `js/main.js`.

## Project layout

```
index.html            page shell
css/style.css         all styles (light + dark)
js/main.js            screens: home, game, results, atlas
js/map.js             SVG globe: drawing, spin/zoom, tap detection
js/game.js            what counts as right, item picking, round state (no DOM)
js/progress.js        saved progress (no DOM)
js/challenges.js      challenge catalogue (no DOM)
js/geo.js             distances, horizon clipping, great circles, country lookup (no DOM)
js/street.js          Mapillary street photos by id (no DOM)
js/offline.js         street photos saved on the device
js/effects.js         answer effects and the next-place intro
js/sound.js           answer sounds (Web Audio)
js/config.js          deployment settings (Mapillary token)
js/projection.js      orthographic globe projection (no DOM)
data/                 compact map files and themed datasets
tools/                data build, street-photo bank, icon and demo-recording scripts (Python)
docs/demo.gif         the demo at the top of this README
tests/                unit tests (node:test)
sw.js                 offline cache
```

## Known limits

- Flags use emoji. Windows shows the two-letter code instead of a picture.
- Overseas départements and the smallest islands at this map scale aren't included.
- Palestine has no capital in the source data, so it's left out of the capitals game (the build log names it).
- Some origin stories (poutine, döner in bread, rock 'n' roll…) are disputed. The facts say "commonly credited" where that's the case.
  Columbus's first landfall is also debated; the History fact says so.

## Credits

Inspired by the much-missed Geomaster Plus for iPhone. The design and code here are new.

Code: MIT licence (see `LICENSE`). Map data: Natural Earth (public domain) and france-geojson (Licence Ouverte / Etalab 2.0).
Street photos: Mapillary contributors, CC BY-SA 4.0, credited on each photo.
