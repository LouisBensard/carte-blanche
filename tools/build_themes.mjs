// Build data/themes-more.json: extra items for the Curiosités games, from Wikidata (CC0).
// data/themes.json holds the hand-written items; this adds well-known ones until each game has
// about ten times as many.
//
//   node --experimental-detect-module tools/build_themes.mjs
//
// "Well known" = has a Wikipedia article in many languages. Answers from Wikidata are cached in
// data-src/wikidata-cache.json (git-ignored); delete it to fetch fresh data.

import fs from 'node:fs';

import { countryAt, haversineKm } from '../js/geo.js';

const ROOT = new URL('..', import.meta.url);
const CACHE_FILE = new URL('data-src/wikidata-cache.json', ROOT);
const read = (path) => JSON.parse(fs.readFileSync(new URL(path, ROOT)));
const HEADERS = { 'User-Agent': 'geography-game-data-builder/1.0' };

const world = read('data/world.json').features;
const countryName = new Map(world.map((f) => [f.id, f.name]));
/** Wikidata's ISO codes that differ from Natural Earth's ids. */
const ISO_ALIASES = { SSD: 'SDS', PSE: 'PSX', XKX: 'KOS', ESH: 'SAH' };

const cache = fs.existsSync(CACHE_FILE) ? JSON.parse(fs.readFileSync(CACHE_FILE)) : { queries: {}, entities: {} };
const saveCache = () => fs.writeFileSync(CACHE_FILE, JSON.stringify(cache));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchWithRetry(url, options, label) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { ...options, signal: AbortSignal.timeout(90000) }).catch((err) => ({ ok: false, status: err.name }));
    if (res.ok) return res;
    if (attempt === 5) throw new Error(`${label} failed: ${res.status}`);
    await sleep(attempt * 5000);
  }
}

/** Ids of items matching a SPARQL pattern with at least minLinks Wikipedia articles. */
async function queryIds(pattern, minLinks) {
  const sparql = `SELECT DISTINCT ?i WHERE { hint:Query hint:optimizer "None". ${pattern} ?i wikibase:sitelinks ?s. FILTER(?s >= ${minLinks}) }`;
  if (!cache.queries[sparql]) {
    const res = await fetchWithRetry(
      'https://query.wikidata.org/sparql',
      { method: 'POST', headers: { ...HEADERS, Accept: 'text/csv', 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ query: sparql }) },
      'SPARQL query',
    );
    cache.queries[sparql] = (await res.text()).trim().split(/\r?\n/).slice(1).map((uri) => uri.split('/').pop());
    saveCache();
    await sleep(1000);
  }
  return cache.queries[sparql];
}

/** The properties the builder reads: origin, country, places, coordinates, dates, ISO code, demonym. */
const PROPS = ['P495', 'P17', 'P740', 'P159', 'P276', 'P131', 'P625', 'P585', 'P580', 'P571', 'P298', 'P1549'];

/** Load entities into the cache, 50 at a time, keeping only what the builder reads. */
async function loadEntities(ids) {
  const missing = [...new Set(ids)].filter((id) => !cache.entities[id]);
  for (let i = 0; i < missing.length; i += 50) {
    const batch = missing.slice(i, i + 50);
    const params = new URLSearchParams({ action: 'wbgetentities', ids: batch.join('|'), props: 'labels|descriptions|claims|sitelinks', languages: 'en', format: 'json' });
    const res = await fetchWithRetry(`https://www.wikidata.org/w/api.php?${params}`, { headers: HEADERS }, 'Entity batch');
    const { entities } = await res.json();
    for (const id of batch) {
      const e = entities?.[id] ?? {};
      const claims = {};
      for (const p of PROPS) {
        // Preferred values win over normal ones; deprecated ones are dropped.
        const all = (e.claims?.[p] ?? []).filter((c) => c.rank !== 'deprecated' && c.mainsnak.datavalue);
        const preferred = all.filter((c) => c.rank === 'preferred');
        const values = (preferred.length ? preferred : all).map((c) => c.mainsnak.datavalue.value);
        if (values.length) claims[p] = values;
      }
      cache.entities[id] = {
        name: e.labels?.en?.value ?? null,
        about: e.descriptions?.en?.value ?? null,
        links: Object.keys(e.sitelinks ?? {}).filter((s) => s.endsWith('wiki') && s !== 'commonswiki').length,
        claims,
      };
    }
    if (i % 1000 === 0) saveCache();
  }
  saveCache();
}

const entity = (id) => cache.entities[id] ?? { name: null, about: null, links: 0, claims: {} };
const refs = (e, prop) => [...new Set((e.claims[prop] ?? []).map((v) => v.id).filter(Boolean))];
const coords = (e) => {
  const c = e.claims.P625?.[0];
  return c ? [c.longitude, c.latitude] : null;
};

const isOneOf = (types, via = 'wdt:P31') => `VALUES ?t { ${types.map((t) => `wd:${t}`).join(' ')} } ?i ${via} ?t.`;
const HAS_ORIGIN = '?i wdt:P495 ?c.';

/**
 * Where an item is from:
 * - 'origin': its country of origin (P495). Only a country is known, so the game shows no pin.
 * - 'founded': where a company or club started (P740), else its headquarters (P159).
 * - 'site': its own coordinates, else those of its location (P276).
 */
const FOOD = ['Q746549', 'Q2095', 'Q182940', 'Q10943', 'Q7802', 'Q41415', 'Q178', 'Q131419', 'Q9266', 'Q178359', 'Q13276', 'Q477248', 'Q185217', 'Q134768', 'Q178780', 'Q40050', 'Q56139', 'Q154', 'Q282', 'Q192874', 'Q181055', 'Q28803', 'Q44541', 'Q13270', 'Q12503', 'Q1778821', 'Q15140125', 'Q9053464', 'Q2920963', 'Q6460735', 'Q1364556', 'Q13360264', 'Q749316', 'Q11004', 'Q1499269', 'Q20134', 'Q189004', 'Q3314483', 'Q127933', 'Q80973', 'Q81799'];

const THEMES = {
  food: { target: 380, sources: [[`${isOneOf(FOOD, '(wdt:P31|wdt:P279)')} ${HAS_ORIGIN}`, 12, 'origin']] },
  music: {
    target: 310,
    sources: [
      [`${isOneOf(['Q188451', 'Q1298934', 'Q107356781'])} ${HAS_ORIGIN}`, 12, 'origin'],
      [`${isOneOf(['Q34379', 'Q110295396', 'Q1798603', 'Q180744', 'Q173453', 'Q1254773', 'Q11405', 'Q185041', 'Q1751626'], '(wdt:P31|wdt:P279)')} ${HAS_ORIGIN}`, 12, 'origin'],
      [`${isOneOf(['Q215380', 'Q5741069', 'Q56816954'])} ?i wdt:P740 ?f.`, 60, 'founded'],
    ],
  },
  sports: {
    target: 250,
    sources: [
      [`${isOneOf(['Q31629', 'Q11417', 'Q131436', 'Q142714', 'Q1509934', 'Q877517'], '(wdt:P31|wdt:P279)')} ${HAS_ORIGIN}`, 10, 'origin'],
      [isOneOf(['Q476028']), 60, 'founded'],
      [isOneOf(['Q13393265', 'Q4498974', 'Q13027888']), 40, 'founded'],
    ],
  },
  tech: {
    target: 420,
    sources: [
      [isOneOf(['Q18388277', 'Q1058914', 'Q210167', 'Q786820', 'Q936518', 'Q1137109', 'Q2401749', 'Q19967801', 'Q1631111', 'Q3477363']), 25, 'founded'],
      [`?i wdt:P740 ?f. ${isOneOf(['Q4830453', 'Q891723', 'Q6881511', 'Q783794'])}`, 35, 'founded'],
    ],
  },
  landmarks: {
    target: 340,
    sources: [
      ['?i wdt:P1435 wd:Q9259.', 40, 'site'],
      [isOneOf(['Q570116', 'Q4989906', 'Q12280', 'Q11303', 'Q34038', 'Q12518', 'Q483110', 'Q33506', 'Q32815', 'Q16560', 'Q23413']), 60, 'site'],
    ],
  },
  history: {
    target: 400,
    sources: [
      [isOneOf(['Q178561', 'Q188055', 'Q131569', 'Q625298', 'Q10931', 'Q3882219', 'Q7944', 'Q744913', 'Q168983', 'Q45382', 'Q2223653', 'Q93288', 'Q7692360', 'Q209715', 'Q1464916', 'Q49773', 'Q273120', 'Q175331', 'Q7590']), 18, 'site'],
    ],
  },
};

/** Rejected by hand after reading the list: wrong or disputed origin, not a fit for the game, or a duplicate. */
const REJECTED = {
  food: `Palm wine|Waffle|Pancake|Custard|Laksa|Simit|Tulumba|Feijoada|Khash|Deviled egg|Meat pie|Sugarcane juice|Egg tart|Chicken tikka
    |Boza|Fries|Stew|Wrap|Baked potato|Pasta salad|Noodle soup|Garlic bread|Tarhana|Joshpara|Macaroon|Baba ghanoush|Sofrito|Salsa (food)
    |Tomato sauce|Mirepoix|Ramen|Cracker|Papad|Meze|Butterbrot|Falooda|Sujuk|Pastırma|Fried rice|Chili|Rice noodle|Grass jelly|Ice cream cone|Rogan josh
    |Chicharrón|Coconut rice|Toast sandwich|Brown bread|Galette|Yassa (edziban)|Turtle soup|Cocktail sauce`,
  music: `Accordion|Rapping|Oud|Fandango|Hardcore|Europe|Cantopop|Gong|Burzum|Gwo ka|Maloya|Montea|Stotra|Daina|Western concert flute|Pungi
    |Traditional heavy metal|Hardbass|Beat music|Conga|Davul|Kaval|Villancico|Digital hardcore|Nightcore|Mayhem|Pussy Riot|Kalbelia
    |Rock Against Communism|Ghijak|Gender|Berlin School of electronic music`,
  sports: `Puerto Rico|Stone Age|Thurn and Taxis|Glima|Statues|Modern pentathlon|Boccia|Floorball|FK Sūduva|FK Kauno Žalgiris|FK Panevėžys
    |Real Madrid Baloncesto|Full contact karate|Real Aikido|Silat Melayu|Silat|Congkak|Tank biathlon|Parchís|Écarté|Kickboxing|Okey|Matkot
    |Power Snooker|Afrikan tähti|Peg solitaire|Bando|FK Banga Gargždai|FC Hegelmann|FC Džiugas|FA Šiauliai|DFK Dainava|FK Jonava|FK Nevėžis`,
  tech: `AFC Ajax|SK Slavia Prague|WWE|ETH Zurich|International Maritime Organization|NASCAR|AIESEC|Berkshire Hathaway|BlackRock|Mercedes-Benz Group
    |Volkswagen Group|Fiat S.p.A.|Daimler-Benz AG|Stellantis|Stellantis North America|Fiat Chrysler Automobiles|Hyundai Motor Group|Renault Korea Motors
    |Subaru Corporation|Audi Sport|BMW M|Accenture|Wolters Kluwer|GM Korea|Daimler Motors Corporation|Daimler Company|Sony Music|Sony Interactive Entertainment
    |Walt Disney Studios Motion Pictures|Rolls-Royce Limited|EA Vancouver|Airbus Defence and Space S.A.|Bandai Namco Entertainment|Euronext|Sberbank
    |Rosneft|Morgan Stanley|Bank of America|Deutsche Bank|Barclays|Allianz SE|News Corporation|Viacom|Verizon|Comcast|Yle|ELBO|Groupe PSA
    |Nintendo Entertainment Analysis & Development|Saab Automobile|Smart|Messerschmitt|Focke-Wulf|Heinkel|Junkers|NC|GSK|TIM Group|Pony Canyon|GMM Grammy
    |Fuji Television|JAC Group|FAW Group|Mercedes-AMG|Airbus Commercial Aircraft|Anthropic|The Trump Organization
    |Banca Monte dei Paschi di Siena|IG Farben|Narodowy Bank Polski|VTB Bank|Commerzbank AG|Wells Fargo|Citigroup|Banco Bilbao Vizcaya Argentaria
    |Standard Chartered|Deutsche Börse|LATAM Brasil|United Aircraft Corporation|Mil Moscow Helicopter Plant|Tokyo Electric Power Company Holdings
    |Raidió Teilifís Éireann|Middle East Airlines - Air Liban|Lehman Brothers|FN Herstal`,
  landmarks: `Auschwitz|Buchenwald concentration camp|Kyoto Prefecture|Henderson Island|Grand Canal|Western Ghats|Bernabéu|Way of Saint James|Yad Vashem|Beemster
    |Al-Aqsa Mosque|Dome of the Rock|Western Wall|Church of the Nativity`,
  history: `Arab Spring|Battle of France|Counter-Reformation|Neolithic revolution|Peace of Westph|Normandy landings|Siege of Sarajevo|Battle of the Ice
    |Battle of the Dnieper|Battle of Balaclava|Battle of Eylau|Battle of Maritsa|Strategic Arms Limitation Talks|Baltic Way|Euromaidan|Occupy Wall Street
    |Assassination of Archduke Franz Ferdinand|Siege of Jerusalem|Conquest of Jerusalem|Black January|228 Incident|January Events|Battle of Kiev
    |Abbasid Revolution|Schengen Agreement|Battle of Vukovar|Fourth Geneva Convention|Geneva Convention of 1864|Battle of Alma|Serbian Revolution|Baltic Entente
    |Iranian Embassy Siege|Triangle Shirtwaist Factory fire|African Charter on Human and Peoples' Rights|Treaty of Apamea|Bonn Convention
    |Biological Weapons Convention|Egyptian–Hittite peace treaty|Battle of Kasserine Passe|Treaty of Berlin of 1878|Charge of the Light Brigade`,
};
const rejected = Object.fromEntries(Object.entries(REJECTED).map(([theme, names]) => [theme, new Set(names.split('|').map((n) => n.trim()))]));

/** History stops at 2000, without attacks and accidents: those are not quiz material. */
const HISTORY_MAX_YEAR = 2000;
const GRIM = /attack|shooting|bombing|massacre|murder|killing|hijack|flight \d|air disaster|collision|sarin|school siege|waco|nightclub|genocide|pogrom|holocaust/i;

/** Where an item is from: { country, place, lonLat }, or null when it is unknown or disputed. */
function locate(e, how) {
  if (how === 'origin') {
    const origins = refs(e, 'P495');
    if (origins.length !== 1) return null; // several countries claim it
    const iso = entity(origins[0]).claims.P298?.[0];
    const country = ISO_ALIASES[iso] ?? iso;
    return countryName.has(country) ? { country, origin: origins[0] } : null;
  }
  const prop = how === 'founded' ? ['P740', 'P159'].find((p) => refs(e, p).length === 1) : 'P276';
  const placeId = prop ? refs(e, prop)[0] : undefined;
  const spot = (how === 'site' && coords(e)) || (placeId && coords(entity(placeId)));
  if (!spot) return null;
  const country = countryAt(spot, world);
  if (!country) return null;
  // Places that cross a border (or whose data disagree) have no single right answer.
  if (how === 'site' && refs(e, 'P17').length > 1) return null;
  // Wikidata's own country must agree with the map (leaves out moved companies and disputed places).
  // Countries that no longer exist have no code and can't be compared.
  const stated = [...refs(e, 'P17'), ...refs(e, 'P495')].map((id) => entity(id).claims.P298?.[0]).filter(Boolean).map((iso) => ISO_ALIASES[iso] ?? iso);
  if (stated.some((c) => c !== country)) return null;
  if (how === 'founded' && stated.length === 0) return null;
  return { country, lonLat: spot, placeId, origin: refs(e, 'P17')[0] };
}

const simplify = (text) => text.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '');

/** Does the name give the country away ("Battle of France", "Korean barbecue")? */
function leaksCountry(name, country, originId) {
  const hints = [countryName.get(country), originId && entity(originId).name];
  for (const d of (originId && entity(originId).claims.P1549) ?? []) if (d.language === 'en') hints.push(d.text);
  return hints.filter((h) => h && h.length > 3).some((h) => simplify(name).includes(simplify(h)));
}

function yearOf(e) {
  const time = (e.claims.P585 ?? e.claims.P580)?.[0]?.time;
  if (!time) return null;
  const year = Number(time.match(/^([+-]\d+)-/)[1]);
  return year < 0 ? `${-year} BC` : String(year);
}

function toItem(id, how, theme) {
  const e = entity(id);
  if (!e.name || !e.about || e.name.length > 48) return null;
  const where = locate(e, how);
  if (!where || leaksCountry(e.name, where.country, where.origin)) return null;
  // "Chianti DOCG" and "Prosecco DOC" carry a label that nobody says.
  // Capital first letter, except for names like "eBay".
  const first = /^[a-z][A-Z]/.test(e.name) ? e.name[0] : e.name[0].toUpperCase();
  let name = (first + e.name.slice(1)).replace(/ (PDO|DOCG|DOC|PAT|\(DO\))$/, '');
  if (rejected[theme].has(name)) return null;
  if (theme === 'history') {
    const year = yearOf(e);
    if (!year || Number.parseInt(year, 10) > HISTORY_MAX_YEAR || GRIM.test(`${name} ${e.about}`)) return null;
    if (!name.includes(year)) name = `${name} (${year})`;
  }
  const item = { id: id.toLowerCase(), name, country: where.country };
  const place = where.placeId && entity(where.placeId).name;
  if (place && place !== countryName.get(where.country)) item.place = `${place}, ${countryName.get(where.country)}`;
  if (where.lonLat) {
    item.lat = Math.round(where.lonLat[1] * 1000) / 1000;
    item.lon = Math.round(where.lonLat[0] * 1000) / 1000;
  }
  item.fact = `${e.about[0].toUpperCase()}${e.about.slice(1)}.`;
  return { item, links: e.links };
}

/** At most this share of a game's new items may come from one country, so it isn't all USA. */
const MAX_COUNTRY_SHARE = 0.18;

/** The same thing under another name: the same landmark, or an event of the same year in the same area. */
function isSameThing(theme, a, b) {
  if (a.lat === undefined || b.lat === undefined) return false;
  const km = haversineKm([a.lon, a.lat], [b.lon, b.lat]);
  if (theme === 'landmarks') return km < 0.7;
  const year = (name) => name.match(/\d+(?=( BC)?\)?$)/)?.[0];
  return theme === 'history' && km < 60 && year(a.name) === year(b.name);
}

async function buildTheme(theme, { target, sources }, curated) {
  const how = new Map();
  for (const [pattern, minLinks, kind] of sources) {
    const ids = await queryIds(pattern, minLinks);
    console.log(`${theme}: ${ids.length} ids with ${minLinks}+ articles (${kind})`);
    for (const id of ids) if (!how.has(id)) how.set(id, kind);
  }
  const ids = [...how.keys()];
  await loadEntities(ids);
  await loadEntities(ids.flatMap((id) => ['P495', 'P17', 'P740', 'P159', 'P276'].flatMap((p) => refs(entity(id), p))));

  const candidates = ids.map((id) => toItem(id, how.get(id), theme)).filter(Boolean);
  console.log(`${theme}: ${candidates.length} of ${ids.length} kept (the rest: no single country, no date, or the name gives it away)`);
  candidates.sort((a, b) => b.links - a.links);

  const seen = new Set(curated.map((c) => simplify(c.name.replace(/\(.*\)/, ''))));
  const perCountry = new Map();
  const wanted = target - curated.length;
  const out = [];
  for (const { item } of candidates) {
    if (out.length === wanted) break;
    const key = simplify(item.name.replace(/\(.*\)/, ''));
    const count = perCountry.get(item.country) ?? 0;
    if (seen.has(key) || count >= wanted * MAX_COUNTRY_SHARE) continue;
    if ([...curated, ...out].some((other) => isSameThing(theme, item, other))) continue;
    seen.add(key);
    perCountry.set(item.country, count + 1);
    out.push(item);
  }
  console.log(`${theme}: ${curated.length} hand-written + ${out.length} new = ${curated.length + out.length} (target ${target}), ${perCountry.size} countries`);
  return out;
}

const curated = read('data/themes.json');
const result = {};
for (const [theme, spec] of Object.entries(THEMES)) result[theme] = await buildTheme(theme, spec, curated[theme]);

const lines = Object.entries(result).map(([theme, items]) => `  ${JSON.stringify(theme)}: [\n${items.map((i) => `    ${JSON.stringify(i)}`).join(',\n')}\n  ]`);
fs.writeFileSync(new URL('data/themes-more.json', ROOT), `{\n${lines.join(',\n')}\n}\n`);
console.log('Wrote data/themes-more.json');
