// The challenge catalogue, built from the loaded data files. No DOM.

import { countryAt } from './geo.js';
import { bankItems } from './street.js';

/** Turn an ISO 3166-1 alpha-2 code into its flag emoji. */
export function flagEmoji(iso2) {
  if (!iso2 || !/^[A-Z]{2}$/.test(iso2)) return '';
  return String.fromCodePoint(...[...iso2].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

export const SECTIONS = [
  { id: 'world', title: 'Le Monde', subtitle: 'Countries, capitals and flags' },
  { id: 'street', title: 'Où suis-je ?', subtitle: 'Guess the street photo' },
  { id: 'regions', title: 'Les Régions', subtitle: 'Zoom in on two countries' },
  { id: 'curiosities', title: 'Les Curiosités', subtitle: 'Where did it all begin?' },
];

/** Starting views as lon/lat boxes [west, south, east, north]; east may run past 180. */
export const VIEWS = {
  europe: [-25, 34, 45, 71],
  asia: [25, -11, 150, 55],
  africa: [-20, -36, 55, 38],
  'north-america': [-170, 5, -50, 75],
  'south-america': [-85, -56, -33, 13],
  oceania: [110, -48, 235, 10],
  us: [-125, 24, -66, 50],
  fr: [-5, 41.3, 9.6, 51.1],
};

export const CONTINENTS = [
  { group: 'europe', title: 'Europe', blurb: 'From Iceland to the Urals.' },
  { group: 'asia', title: 'Asia', blurb: 'The biggest continent, from Türkiye to Japan.' },
  { group: 'africa', title: 'Africa', blurb: '54 countries.' },
  { group: 'north-america', title: 'North & Central America', blurb: 'Including the Caribbean.' },
  { group: 'south-america', title: 'South America', blurb: 'From Colombia to Cape Horn.' },
  { group: 'oceania', title: 'Oceania', blurb: 'Australia and the Pacific islands.' },
];

/**
 * Cities, origins and street photos are answered by tapping the right country. A tap this close
 * to the spot also counts (just over a border, or a tiny island state).
 */
const CAPITAL_OK_KM = 300;
const THEME_OK_KM = 500;
const STREET_OK_KM = 250;

/** Island countries under 30,000 km²: hard to find and to tap, so some games can leave them out. */
export const SMALL_ISLANDS = new Set([
  'ATG', 'BHR', 'BHS', 'BRB', 'COM', 'CPV', 'CYP', 'DMA', 'FJI', 'FSM', 'GRD', 'JAM', 'KIR', 'KNA', 'LCA', 'MDV',
  'MHL', 'MLT', 'MUS', 'NRU', 'PLW', 'SGP', 'SLB', 'STP', 'SYC', 'TON', 'TTO', 'TUV', 'VCT', 'VUT', 'WSM',
]);

const THEMES = [
  { id: 'food', title: 'World Food', blurb: 'Tap the country each dish comes from.', icon: '🍝' },
  { id: 'tech', title: 'Tech & Brands', blurb: 'The country each company or invention started in.', icon: '💡' },
  { id: 'music', title: 'World Music', blurb: 'Styles, instruments and bands: which country are they from?', icon: '🎷' },
  { id: 'sports', title: 'World Sport', blurb: 'Sports, games and famous clubs: which country are they from?', icon: '🏅' },
  { id: 'landmarks', title: 'Wonders & Landmarks', blurb: 'Famous monuments and natural wonders: which country?', icon: '🏛️' },
  { id: 'history', title: 'History', blurb: 'Battles, treaties and turning points: where did they happen?', icon: '📜' },
];

function countryItem(feature) {
  return { id: feature.id, prompt: feature.name, answer: feature.name, featureId: feature.id };
}

/**
 * Build every challenge from the loaded data.
 * data: { world, us, fr, themes, moreThemes?, street? } as loaded from data/*.json.
 */
export function buildChallenges(data) {
  const quizCountries = data.world.features.filter((f) => f.quiz);
  const names = new Map(data.world.features.map((f) => [f.id, f.name]));
  const challenges = [];

  challenges.push({
    id: 'world-countries',
    section: 'world',
    title: 'Every Country',
    blurb: `All ${quizCountries.length} countries. The big one.`,
    icon: '🌍',
    kind: 'area',
    map: 'world',
    ns: 'country',
    items: quizCountries.map(countryItem),
  });

  for (const c of CONTINENTS) {
    const pool = quizCountries.filter((f) => f.group === c.group);
    challenges.push({
      id: c.group,
      section: 'world',
      title: c.title,
      blurb: c.blurb,
      icon: '🗺️',
      kind: 'area',
      map: 'world',
      view: VIEWS[c.group],
      focus: new Set(pool.map((f) => f.id)),
      ns: 'country',
      items: pool.map(countryItem),
    });
  }

  challenges.push({
    id: 'capitals',
    section: 'world',
    title: 'World Capitals',
    blurb: 'You get a capital city; tap the country it’s in.',
    icon: '🏙️',
    kind: 'point',
    map: 'world',
    ns: 'capital',
    okKm: CAPITAL_OK_KM,
    items: quizCountries
      .filter((f) => f.capital)
      .map((f) => ({
        id: f.id,
        prompt: f.capital.name,
        answer: `${f.capital.name}, ${f.name}`,
        lat: f.capital.lat,
        lon: f.capital.lon,
        countryId: f.id,
      })),
  });

  challenges.push({
    id: 'flags',
    section: 'world',
    title: 'Flags',
    blurb: 'You get a flag; tap its country.',
    icon: '🏳️',
    kind: 'area',
    map: 'world',
    ns: 'flag',
    items: quizCountries
      .filter((f) => flagEmoji(f.iso2))
      .map((f) => ({ id: f.id, prompt: flagEmoji(f.iso2), promptIsFlag: true, answer: f.name, featureId: f.id })),
  });

  challenges.push({
    id: 'us-states',
    section: 'regions',
    title: 'US States',
    blurb: '50 states plus D.C. Spin the globe to find Alaska and Hawaii.',
    icon: '🇺🇸',
    kind: 'area',
    map: 'us',
    view: VIEWS.us,
    ns: 'us',
    items: data.us.features.map((f) => ({ id: f.id, prompt: f.name, answer: `${f.name} (${f.abbr})`, featureId: f.id })),
  });

  challenges.push({
    id: 'fr-departements',
    section: 'regions',
    title: 'Départements français',
    blurb: 'All 96 départements of mainland France and Corsica.',
    icon: '🇫🇷',
    kind: 'area',
    map: 'fr',
    view: VIEWS.fr,
    ns: 'fr',
    items: data.fr.features.map((f) => ({ id: f.id, prompt: f.name, answer: `${f.name} (${f.code})`, featureId: f.id })),
  });

  for (const t of THEMES) {
    const entries = [...(data.themes[t.id] ?? []), ...(data.moreThemes?.[t.id] ?? [])];
    challenges.push({
      id: t.id,
      section: 'curiosities',
      title: t.title,
      blurb: t.blurb,
      icon: t.icon,
      kind: 'point',
      map: 'world',
      ns: t.id,
      okKm: THEME_OK_KM,
      longRuns: true,
      items: entries.map((e) => ({
        id: e.id,
        prompt: e.name,
        // Some items only have a country: no place to name, and no spot to pin.
        answer: e.place ?? names.get(e.country),
        lat: e.lat,
        lon: e.lon,
        countryId: e.country ?? countryAt([e.lon, e.lat], data.world.features),
        fact: e.fact,
      })),
    });
  }

  // Street photos: only once the photo bank has been loaded (it needs a Mapillary token).
  if (data.street) {
    const groups = new Map(data.world.features.map((f) => [f.id, f.group]));
    challenges.push({
      id: 'street',
      section: 'street',
      title: 'Street photos',
      blurb: 'A real street photo from somewhere on Earth. Tap its country, or within 250 km, to win.',
      icon: '📷',
      kind: 'street',
      map: 'world',
      ns: 'street',
      okKm: STREET_OK_KM,
      longRuns: true,
      items: bankItems(data.street).map((p) => ({
        ...p,
        prompt: '',
        answer: `Near ${p.place}, ${names.get(p.countryId) ?? p.countryId}`,
        group: groups.get(p.countryId) ?? null,
      })),
    });
  }

  return challenges;
}

/**
 * The street-photo challenge narrowed to one continent: only its photos, and a starting view on it.
 * Its results are kept apart by `variant`.
 */
export function streetForContinent(challenge, group) {
  const continent = CONTINENTS.find((c) => c.group === group);
  return {
    ...challenge,
    variant: group,
    title: `${challenge.title} · ${continent.title}`,
    view: VIEWS[group],
    items: challenge.items.filter((i) => i.group === group),
  };
}

/** The same challenge without the small island countries. Its results are kept apart by `variant`. */
export function withoutSmallIslands(challenge) {
  const items = challenge.items.filter((i) => !SMALL_ISLANDS.has(i.id));
  return { ...challenge, variant: 'no-islands', items, focus: new Set(items.map((i) => i.id)) };
}

/** Can this challenge leave out small islands? Only country games that have some, and enough other countries. */
export function hasIslandOption(challenge) {
  if (!['country', 'capital', 'flag'].includes(challenge.ns)) return false;
  const islands = challenge.items.filter((i) => SMALL_ISLANDS.has(i.id)).length;
  return islands > 0 && challenge.items.length - islands >= 10;
}
