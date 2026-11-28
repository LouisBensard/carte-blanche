// App shell: loads data, renders the home screen, runs rounds and the atlas.

import { MapView } from './map.js';
import { CONTINENTS, SECTIONS, VIEWS, buildChallenges, flagEmoji, streetForContinent } from './challenges.js';
import { boxView, countryAt, distanceToRingsKm, haversineKm } from './geo.js';
import { burst, countUp, floatPoints, playIntro } from './effects.js';
import { playCorrect, playWrong, unlockAudio } from './sound.js';
import { MAPILLARY_TOKEN } from './config.js';
import { fetchPhoto, photoPageUrl } from './street.js';
import {
  AREA_NEAR_KM,
  ROUND_SIZE,
  ROUND_SIZES,
  advanceDelay,
  answerCurrent,
  createRng,
  createRound,
  currentItem,
  isFinished,
  pickItems,
  replaceCurrentItem,
  scoreArea,
  scoreCountryGuess,
  scoreStreet,
  shuffle,
  summarize,
} from './game.js';
import {
  applyAnswer,
  applyRoundResult,
  bestScore,
  isLearned,
  learnedCount,
  levelOf,
  loadProgress,
  percentLearned,
  saveProgress,
} from './progress.js';

const DATA_FILES = {
  world: 'data/world.json',
  us: 'data/us-states.json',
  fr: 'data/fr-departements.json',
  themes: 'data/themes.json',
};
/** The street-photo bank is big, so it loads after the home screen, and only with a Mapillary token. */
const STREET_BANK = 'data/street-photos.json';

const KICKERS = {
  country: 'Find the country',
  capital: 'Which country is this capital in?',
  flag: 'Whose flag is this?',
  us: 'Find the state',
  fr: 'Trouvez le département',
  food: 'Which country is this dish from?',
  tech: 'Which country did it start in?',
  music: 'Which country was this sound born in?',
  sports: 'Which country invented it?',
  landmarks: 'Which country is it in?',
  history: 'Which country did it happen in?',
  street: 'Where was this photo taken?',
};

/** Street rounds: how many places to try before giving up when none has a photo nearby. */
const STREET_MAX_SWAPS = 6;

/** Where a world game starts: Europe and Africa facing you. */
const WORLD_START = { lon: 12, lat: 24, zoom: 1 };

const $ = (sel) => document.querySelector(sel);
const storage = window.localStorage;
const rng = createRng(Math.floor(Math.random() * 2 ** 32));

const state = {
  data: null,
  challenges: [],
  progress: loadProgress(storage),
  game: null,
};

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

function persist() {
  if (!saveProgress(storage, state.progress)) showToast('Progress could not be saved in this browser.');
}

function tintFor(mapKey, feature) {
  if (mapKey === 'world') return feature.group;
  return mapKey;
}

function mapData(key) {
  return state.data[key];
}

/** Regional maps sit on top of the world, drawn as muted context. */
function baseFor(mapKey) {
  return mapKey === 'world' ? null : mapData('world');
}

// ---------------------------------------------------------------------------
// Home

let homeMap = null;
const openSections = new Set();
/** Continent picked for street photos (a group id), or null for the whole world. */
let streetGroup = null;

function renderHome() {
  const world = mapData('world');
  const quizIds = world.features.filter((f) => f.quiz).map((f) => f.id);
  const learned = learnedCount(state.progress, 'country', quizIds);
  $('#world-percent').textContent = `${percentLearned(state.progress, 'country', quizIds)}%`;
  $('#world-count').textContent = `${learned} of ${quizIds.length} countries coloured in`;

  if (!homeMap) {
    homeMap = new MapView($('#home-map'), { interactive: false, spin: true });
    homeMap.setMap(world);
    homeMap.setView({ lon: WORLD_START.lon, lat: 18, zoom: 1 });
  }
  for (const f of world.features) {
    homeMap.setTint(f.id, f.group);
    homeMap.setState(f.id, f.quiz && isLearned(state.progress, 'country', f.id) ? 'learned' : '');
  }

  // Sections start closed. One the player opens stays open until the page reloads.
  const container = $('#sections');
  container.replaceChildren(
    ...SECTIONS.map((section) => {
      const cards = state.challenges.filter((c) => c.section === section.id);
      if (cards.length === 0) return null; // e.g. street photos without a Mapillary token
      const details = el(
        'details',
        { class: 'section', open: openSections.has(section.id) },
        el(
          'summary',
          { class: 'section-head' },
          el('h2', {}, section.title),
          el('p', {}, section.subtitle),
          el('span', { class: 'section-chevron', 'aria-hidden': 'true' }, '›'),
        ),
        el('div', { class: 'cards' }, ...cards.map(renderCard)),
      );
      details.addEventListener('toggle', () => {
        if (details.open) openSections.add(section.id);
        else openSections.delete(section.id);
      });
      return details;
    }),
  );
}

function renderCard(challenge) {
  const ids = challenge.items.map((i) => i.id);
  const pct = percentLearned(state.progress, challenge.ns, ids);
  const best = bestScore(state.progress, challenge.id, 'quick');
  return el(
    'button',
    { class: 'card', type: 'button', onclick: () => openModeSheet(challenge) },
    el('span', { class: 'card-icon', 'aria-hidden': 'true' }, challenge.icon),
    el('span', { class: 'card-title' }, challenge.title),
    el('span', { class: 'card-blurb' }, challenge.blurb),
    challenge.quickOnly
      ? el('span', { class: 'card-meta' }, el('span', {}, best !== null ? `Best ${best}` : 'New'))
      : el(
          'span',
          { class: 'card-meta' },
          el('span', { class: 'meter', style: `--pct:${pct}%`, role: 'img', 'aria-label': `${pct}% learned` }),
          el('span', {}, `${pct}%`),
          best !== null ? el('span', { class: 'card-best' }, `Best ${best}`) : null,
        ),
  );
}

function openModeSheet(challenge) {
  const sheet = $('#mode-sheet');
  const ids = challenge.items.map((i) => i.id);
  $('#mode-title').textContent = challenge.title;
  $('#mode-blurb').textContent = challenge.blurb;
  $('#mode-learned').textContent = `${learnedCount(state.progress, challenge.ns, ids)} of ${ids.length} learned`;
  $('#mode-learned').hidden = Boolean(challenge.quickOnly);
  $('#mode-all').hidden = Boolean(challenge.quickOnly);
  const quick = $('#mode-quick');
  const all = $('#mode-all');
  quick.textContent = `Quick round · ${Math.min(ROUND_SIZE, ids.length)}`;
  all.textContent = `Whole map · ${ids.length}`;
  // Street photos: pick the whole world or one continent. The pick stays until the page reloads.
  const filter = $('#mode-filter');
  filter.hidden = challenge.kind !== 'street';
  if (challenge.kind === 'street') {
    const choices = [{ group: null, title: 'Whole world' }, ...CONTINENTS];
    filter.replaceChildren(
      ...choices.map(({ group, title }) => {
        const count = group ? challenge.items.filter((i) => i.group === group).length : challenge.items.length;
        return el(
          'button',
          {
            type: 'button',
            class: 'chip',
            'aria-pressed': String(streetGroup === group),
            onclick: () => {
              streetGroup = group;
              openModeSheet(challenge);
            },
          },
          `${title} · ${count.toLocaleString()}`,
        );
      }),
    );
  }
  // Street photos come in runs of 10, 30 or 50; each length keeps its own best score.
  const isStreet = challenge.kind === 'street';
  const runs = { quick: quick, quick30: $('#mode-30'), quick50: $('#mode-50') };
  for (const [mode, button] of Object.entries(runs)) {
    if (mode !== 'quick') button.hidden = !isStreet;
    if (isStreet) button.textContent = `${ROUND_SIZES[mode]} photos`;
    button.onclick = () => {
      sheet.close();
      startGame(isStreet && streetGroup ? streetForContinent(challenge, streetGroup) : challenge, mode);
    };
  }
  all.onclick = () => {
    sheet.close();
    startGame(challenge, 'all');
  };
  if (!sheet.open) sheet.showModal();
}

// ---------------------------------------------------------------------------
// Game

let gameMap = null;

function ensureGameMap() {
  if (!gameMap) {
    gameMap = new MapView($('#game-map'), { onTap: (hit) => onMapTap(hit) });
    window.addEventListener('resize', updateMapInsets);
  }
  updateMapInsets();
  return gameMap;
}

/** Keep the globe centred in the space below the prompt bar. */
function updateMapInsets() {
  if (!gameMap || $('#game').hidden) return;
  const top = $('.hud').getBoundingClientRect().bottom - $('#game').getBoundingClientRect().top;
  gameMap.setInsets({ top: Math.max(0, top + 8), bottom: 12 });
}

function showScreen(name) {
  if (name === 'home' && updateWaiting) {
    location.reload();
    return;
  }
  $('#home').hidden = name !== 'home';
  $('#game').hidden = name !== 'game';
  document.body.classList.toggle('in-game', name === 'game');
}

function baseState(game, id) {
  const { challenge } = game;
  if (challenge.focus && !challenge.focus.has(id)) return 'muted';
  if (game.found.has(id)) return 'found';
  if (challenge.kind === 'area' && game.poolIds.has(id) && isLearned(state.progress, challenge.ns, id)) return 'learned';
  return '';
}

function startGame(challenge, mode) {
  const items =
    mode === 'all'
      ? shuffle(challenge.items, rng)
      : pickItems(challenge.items, (id) => levelOf(state.progress, challenge.ns, id), ROUND_SIZES[mode], rng);
  const ids = challenge.items.map((i) => i.id);

  state.game = {
    challenge,
    mode,
    round: createRound(items),
    found: new Set(),
    poolIds: new Set(ids),
    learnedBefore: learnedCount(state.progress, challenge.ns, ids),
    promptAt: 0,
    awaiting: true,
    movedMap: false,
    timer: null,
    touched: [],
  };

  showScreen('game');
  $('#game').dataset.mode = 'play';
  $('#game').dataset.kind = challenge.kind;
  $('#prompt-kicker').textContent = KICKERS[challenge.ns] ?? 'Find';
  const map = ensureGameMap();
  const data = mapData(challenge.map);
  // Name the countries when the answer isn't a country name (street photos, capitals, origins).
  map.setMap(data, { base: baseFor(challenge.map), labels: challenge.kind !== 'area' });
  if (!challenge.view) map.setView(WORLD_START);
  for (const f of data.features) {
    map.setTint(f.id, tintFor(challenge.map, f));
    map.setState(f.id, baseState(state.game, f.id));
  }
  restoreView(false);

  $('#score').textContent = '0';
  showPrompt();
}

/** Back to the challenge's starting view (after the map flew to show an answer). */
function restoreView(animate = true) {
  const { challenge } = state.game;
  if (challenge.view) gameMap.fitView(boxView(challenge.view), { animate, padding: 0.02 });
  else gameMap.resetView({ animate });
  state.game.movedMap = false;
}

function showPrompt() {
  const game = state.game;
  if (game.movedMap) restoreView();
  const item = currentItem(game.round);
  const total = game.round.items.length;
  $('#counter').textContent = `${game.round.index + 1}/${total}`;
  $('#round-progress').style.setProperty('--pct', `${(100 * game.round.index) / total}%`);
  const prompt = $('#prompt');
  prompt.textContent = item.prompt;
  prompt.classList.toggle('is-flag', Boolean(item.promptIsFlag));
  prompt.setAttribute('aria-label', item.promptIsFlag ? 'Flag' : item.prompt);
  updateMapInsets();
  $('#feedback').hidden = true;
  gameMap.clearOverlay();
  for (const id of game.touched) gameMap.setState(id, baseState(game, id));
  game.touched = [];
  game.awaiting = false;
  $('#street-photo').classList.remove('is-large');
  if (game.challenge.kind === 'street') loadStreetPrompt(game);
  else startIntro(game, item);
}

// ---------------------------------------------------------------------------
// Street photos

/** Fetch the current photo (swapping in another if it has gone from Mapillary), then show it. */
async function loadStreetPrompt(game) {
  const card = $('.prompt-card');
  card.dataset.loading = 'true';
  $('#street-img').removeAttribute('src');
  $('#street-credit').replaceChildren();
  for (let attempt = 0; attempt < STREET_MAX_SWAPS; attempt++) {
    const item = currentItem(game.round);
    let photo;
    try {
      const pending = game.prefetch?.id === item.id ? game.prefetch.promise : undefined;
      game.prefetch = null;
      photo = await pending;
      if (photo === undefined) photo = await fetchPhoto(item.id, { token: MAPILLARY_TOKEN });
    } catch {
      if (state.game === game) showToast('Couldn’t load street photos from Mapillary.');
      return;
    }
    if (state.game !== game) return;
    if (photo) {
      // The photo can be a few km from the city, even over a border: score against where it was taken.
      const countryId = countryAt([item.lon, item.lat], mapData('world').features) ?? item.countryId;
      const answer = `Near ${item.place}, ${featureName('world', countryId)}`;
      game.round = replaceCurrentItem(game.round, { ...item, countryId, answer });
      await showStreetPhoto(photo);
      if (state.game !== game) return;
      delete card.dataset.loading;
      updateMapInsets();
      game.awaiting = true;
      game.promptAt = performance.now();
      prefetchNextPhoto(game);
      return;
    }
    game.round = replaceCurrentItem(game.round, randomUnusedPlace(game));
  }
  showToast('Couldn’t load street photos right now. Try again later.');
}

function showStreetPhoto(photo) {
  const img = $('#street-img');
  img.src = photo.url;
  const who = photo.creator ?? 'a Mapillary contributor';
  $('#street-credit').replaceChildren(
    el('a', { href: photoPageUrl(photo.id), target: '_blank', rel: 'noopener' }, `📷 ${who} · Mapillary`),
    ' · CC BY-SA',
  );
  // Wait until it can be drawn, so the timer and the globe's layout start with the photo in place.
  return img.decode().catch(() => {});
}

/** Look for the next place's photo while the player studies this one. */
function prefetchNextPhoto(game) {
  const next = game.round.items[game.round.index + 1];
  if (!next) return;
  const promise = fetchPhoto(next.id, { token: MAPILLARY_TOKEN }).catch(() => undefined);
  game.prefetch = { id: next.id, promise };
  promise.then((photo) => {
    if (photo) new Image().src = photo.url;
  });
}

function randomUnusedPlace(game) {
  const used = new Set(game.round.items.map((i) => i.id));
  const pool = game.challenge.items.filter((i) => !used.has(i.id));
  return pool[Math.floor(rng() * pool.length)];
}

// The next place shows big in the middle, then flies into the prompt bar. Taps wait until it lands.
let intro = null;

function startIntro(game, item) {
  intro?.cancel();
  const card = $('.prompt-card');
  card.dataset.intro = 'true';
  $('#intro-kicker').textContent = $('#prompt-kicker').textContent;
  const text = $('#intro-text');
  text.textContent = item.prompt;
  text.classList.toggle('is-flag', Boolean(item.promptIsFlag));
  const current = playIntro($('#prompt-intro'), text, $('#prompt'));
  intro = current;
  current.done.then((landed) => {
    if (intro === current) intro = null;
    if (!landed || state.game !== game) return;
    delete card.dataset.intro;
    game.awaiting = true;
    game.promptAt = performance.now();
  });
}

function stopIntro() {
  intro?.cancel();
  intro = null;
  delete $('.prompt-card').dataset.intro;
}

function featureName(mapKey, id) {
  return mapData(mapKey).features.find((f) => f.id === id)?.name ?? 'somewhere else';
}

function onMapTap(hit) {
  const game = state.game;
  if ($('#game').dataset.mode === 'atlas') return onAtlasTap(hit);
  if (!game || !game.awaiting) {
    intro?.skip(); // a tap during the intro hurries it along
    return;
  }
  const item = currentItem(game.round);
  const ms = performance.now() - game.promptAt;
  const { challenge } = game;

  let outcome;
  if (challenge.kind === 'area') {
    const exact = hit.featureId === item.featureId;
    // Close enough: a tap just over the right country's border, or in the sea beside a small island,
    // counts too (world map only).
    const target = challenge.map === 'world' && !exact ? mapData('world').features.find((f) => f.id === item.featureId) : null;
    const near = Boolean(target && hit.lonLat) && distanceToRingsKm(hit.lonLat, target.rings) <= AREA_NEAR_KM;
    if (!hit.featureId && !near) {
      showToast(challenge.map === 'world' ? 'That’s the sea. Tap a piece of land.' : 'Not on this map. Tap one of the outlined areas.');
      return;
    }
    const correct = exact || near;
    outcome = { correct, near, points: scoreArea(correct, ms), guessId: hit.featureId };
  } else {
    if (!hit.lonLat) {
      showToast('Tap a spot on the globe.');
      return;
    }
    const km = haversineKm(hit.lonLat, [item.lon, item.lat]);
    const sameCountry = Boolean(hit.featureId) && hit.featureId === item.countryId;
    const score = challenge.kind === 'street' ? scoreStreet(km, sameCountry) : scoreCountryGuess(sameCountry, km, ms, challenge.rules);
    outcome = { ...score, km, guess: hit.lonLat, guessId: hit.featureId };
  }

  game.awaiting = false;
  const scoreBefore = summarize(game.round).score;
  game.round = answerCurrent(game.round, outcome);
  state.progress = applyAnswer(state.progress, challenge.ns, item.id, outcome.correct);
  persist();

  if (outcome.correct) playCorrect();
  else playWrong();
  burst($('#fx'), hit.client, outcome.correct);
  floatPoints($('#fx'), hit.client, outcome.points, outcome.correct);
  countUp($('#score'), scoreBefore, summarize(game.round).score);
  $('#round-progress').style.setProperty('--pct', `${(100 * game.round.index) / game.round.items.length}%`);

  if (challenge.kind === 'area') showAreaFeedback(item, outcome);
  else showPointFeedback(item, outcome);
}

function showAreaFeedback(item, outcome) {
  const game = state.game;
  if (outcome.correct) {
    game.found.add(item.featureId);
    gameMap.setState(item.featureId, 'found');
    gameMap.animateFeature(item.featureId, 'pop');
    showFeedback({ good: true, title: item.answer, detail: outcome.near ? `Close enough · +${outcome.points}` : `+${outcome.points}` });
    return;
  }
  gameMap.setState(outcome.guessId, 'wrong');
  gameMap.animateFeature(outcome.guessId, 'shake');
  gameMap.setState(item.featureId, 'target');
  game.touched.push(outcome.guessId, item.featureId);
  if (!gameMap.isFeatureVisible(item.featureId)) {
    gameMap.fitFeature(item.featureId);
    game.movedMap = true;
  }
  showFeedback({
    good: false,
    title: `That’s ${featureName(game.challenge.map, outcome.guessId)}`,
    detail: `${item.answer} is the one flashing.`,
  });
}

function showPointFeedback(item, outcome) {
  const game = state.game;
  // Colour the right country, and the wrong one if a different country was tapped.
  if (item.countryId) {
    gameMap.setState(item.countryId, outcome.correct ? 'found' : 'target');
    if (outcome.correct) gameMap.animateFeature(item.countryId, 'pop');
    game.touched.push(item.countryId);
  }
  if (!outcome.correct && outcome.guessId && outcome.guessId !== item.countryId) {
    gameMap.setState(outcome.guessId, 'wrong');
    gameMap.animateFeature(outcome.guessId, 'shake');
    game.touched.push(outcome.guessId);
  }
  const target = gameMap.addPin([item.lon, item.lat], 'target');
  const guess = gameMap.addPin(outcome.guess, 'guess');
  gameMap.addLine(guess, target);
  gameMap.fitPoints([target, guess]);
  state.game.movedMap = true;
  const km = Math.round(outcome.km).toLocaleString();
  const byCountry = game.challenge.kind !== 'street' && outcome.correct;
  showFeedback({
    good: outcome.correct,
    title: item.answer,
    detail: byCountry ? `Right country · ${km} km from the spot · +${outcome.points}` : `${km} km away · +${outcome.points}`,
    fact: item.fact,
  });
}

function showFeedback({ good, title, detail, fact }) {
  const delay = advanceDelay(good, Boolean(fact));
  // Quick moves on a right answer hide Next; otherwise Next stays to skip the wait, with a countdown bar.
  const quick = good && delay !== null;
  const box = $('#feedback');
  box.dataset.tone = good ? 'good' : 'bad';
  $('#fb-mark').textContent = good ? '✓' : '✗';
  $('#fb-title').textContent = title;
  $('#fb-detail').textContent = detail;
  $('#fb-fact').textContent = fact ?? '';
  $('#fb-fact').hidden = !fact;
  const next = $('#next');
  next.hidden = quick;
  next.classList.toggle('is-counting', !good);
  next.style.setProperty('--countdown', `${delay ?? 0}ms`);
  box.hidden = false;
  clearTimeout(state.game.timer);
  if (delay !== null) state.game.timer = setTimeout(advance, delay);
  if (!quick) next.focus({ preventScroll: true });
}

function advance() {
  const game = state.game;
  if (!game || game.awaiting) return;
  clearTimeout(game.timer);
  if (isFinished(game.round)) finishGame();
  else showPrompt();
}

/** "Jazz: New Orleans, USA", "🇫🇷 France", or just the answer when it already names the prompt. */
function missLabel(item) {
  if (!item.prompt) return item.answer;
  if (item.promptIsFlag) return `${item.prompt} ${item.answer}`;
  if (item.answer.startsWith(item.prompt)) return item.answer;
  return `${item.prompt}: ${item.answer}`;
}

function finishGame() {
  const game = state.game;
  stopIntro();
  const summary = summarize(game.round);
  const { challenge, mode } = game;
  const result = applyRoundResult(state.progress, challenge.id, mode, summary.score);
  state.progress = result.progress;
  persist();
  const ids = challenge.items.map((i) => i.id);
  const newlyLearned = learnedCount(state.progress, challenge.ns, ids) - game.learnedBefore;

  $('#res-title').textContent = challenge.title;
  $('#res-score').textContent = String(summary.score);
  const newBest = result.isBest && summary.score > 0;
  $('#res-best').textContent = newBest ? 'New best score!' : result.previousBest !== null ? `Best: ${result.previousBest}` : '';
  $('#res-best').dataset.best = String(newBest);
  $('#res-accuracy').textContent = `${summary.correct}/${summary.total} right`;
  $('#res-learned').textContent = newlyLearned > 0 ? `+${newlyLearned} learned` : `${learnedCount(state.progress, challenge.ns, ids)}/${ids.length} learned`;
  $('#res-misses').replaceChildren(
    ...summary.misses.map((m) =>
      el('li', {}, el('strong', {}, missLabel(m.item)), m.km !== undefined ? el('span', {}, `${Math.round(m.km).toLocaleString()} km off`) : null),
    ),
  );
  $('#res-misses-wrap').hidden = summary.misses.length === 0;
  $('#res-again').onclick = () => {
    $('#results').close();
    startGame(challenge, mode);
  };
  $('#results').showModal();
}

function quitGame() {
  if (state.game) clearTimeout(state.game.timer);
  stopIntro();
  state.game = null;
  $('#results').close();
  showScreen('home');
  renderHome();
}

// ---------------------------------------------------------------------------
// Atlas

const ATLAS_MAPS = [
  { key: 'world', label: 'World' },
  { key: 'us', label: 'USA' },
  { key: 'fr', label: 'France' },
];

function openAtlas(mapKey = 'world') {
  state.game = null;
  showScreen('game');
  $('#game').dataset.mode = 'atlas';
  $('#feedback').hidden = true;
  const map = ensureGameMap();
  const data = mapData(mapKey);
  map.setMap(data, { base: baseFor(mapKey), labels: true });
  for (const f of data.features) map.setTint(f.id, tintFor(mapKey, f));
  resetAtlasView(mapKey);
  $('#atlas-tabs').replaceChildren(
    ...ATLAS_MAPS.map((m) =>
      el('button', { type: 'button', class: 'tab', 'aria-pressed': String(m.key === mapKey), onclick: () => openAtlas(m.key) }, m.label),
    ),
  );
  $('#atlas-tabs').dataset.map = mapKey;
  $('#atlas-card').hidden = true;
}

function resetAtlasView(mapKey = $('#atlas-tabs').dataset.map) {
  if (VIEWS[mapKey]) gameMap.fitView(boxView(VIEWS[mapKey]), { padding: 0.02 });
  else gameMap.resetView();
}

function onAtlasTap(hit) {
  const mapKey = $('#atlas-tabs').dataset.map;
  const card = $('#atlas-card');
  for (const id of gameMap.featureIds()) gameMap.setState(id, '');
  if (!hit.featureId) {
    card.hidden = true;
    return;
  }
  const f = mapData(mapKey).features.find((x) => x.id === hit.featureId);
  gameMap.setState(f.id, 'selected');
  const rows = [];
  if (mapKey === 'world') {
    if (f.capital) rows.push(['Capital', f.capital.name]);
    rows.push(['Region', f.subregion]);
    if (f.pop) rows.push(['Population', Intl.NumberFormat('en', { notation: 'compact' }).format(f.pop)]);
    if (!f.quiz) rows.push(['Status', 'Territory (not in the quiz)']);
  } else if (mapKey === 'us') {
    rows.push(['Postal code', f.abbr]);
  } else {
    rows.push(['Numéro', f.code]);
  }
  $('#atlas-flag').textContent = mapKey === 'world' ? flagEmoji(f.iso2) : '';
  $('#atlas-name').textContent = f.name;
  $('#atlas-rows').replaceChildren(...rows.map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, v))));
  card.hidden = false;
}

// ---------------------------------------------------------------------------
// Shared UI

let toastTimer = null;
function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 2200);
}

function bindUi() {
  // Browsers only start audio from a user gesture; iOS wants it on touchend/click.
  for (const type of ['pointerdown', 'touchend', 'click']) document.addEventListener(type, unlockAudio, { capture: true, passive: true });
  $('#quit').addEventListener('click', quitGame);
  $('#next').addEventListener('click', advance);
  $('#zoom-in').addEventListener('click', () => gameMap?.zoomBy(1.6));
  $('#zoom-out').addEventListener('click', () => gameMap?.zoomBy(1 / 1.6));
  $('#zoom-reset').addEventListener('click', () => (state.game ? restoreView() : resetAtlasView()));
  $('#open-atlas').addEventListener('click', () => openAtlas('world'));
  $('#res-home').addEventListener('click', quitGame);
  // Tap the street photo to see it big; tap again to shrink it.
  $('#street-img').addEventListener('click', () => $('#street-photo').classList.toggle('is-large'));
  $('#mode-cancel').addEventListener('click', () => $('#mode-sheet').close());
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog && dialog.id !== 'results') dialog.close();
    });
  }
  $('#results').addEventListener('cancel', (e) => {
    e.preventDefault();
    quitGame();
  });
  document.addEventListener('keydown', (e) => {
    if ($('#game').hidden || document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') quitGame();
    if ((e.key === 'Enter' || e.key === ' ') && !$('#feedback').hidden && !$('#next').hidden) {
      e.preventDefault();
      advance();
    }
    if (e.key === '+' || e.key === '=') gameMap?.zoomBy(1.6);
    if (e.key === '-') gameMap?.zoomBy(1 / 1.6);
  });
}

async function loadData() {
  const entries = await Promise.all(
    Object.entries(DATA_FILES).map(async ([key, url]) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
      return [key, await res.json()];
    }),
  );
  return Object.fromEntries(entries);
}

async function init() {
  bindUi();
  try {
    state.data = await loadData();
  } catch (err) {
    $('#loading').textContent = `Couldn’t load the maps: ${err.message}. If you opened the file directly, serve the folder over HTTP (see README).`;
    return;
  }
  state.challenges = buildChallenges(state.data);
  $('#loading').hidden = true;
  showScreen('home');
  renderHome();
  loadStreetBank();

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    reloadOnUpdate();
    navigator.serviceWorker.register('sw.js').catch(() => {
      // Offline support is optional; the game works without it.
    });
  }
}

/** Load the street-photo bank in the background; its card appears once it's in. */
async function loadStreetBank() {
  if (!MAPILLARY_TOKEN) return;
  try {
    const res = await fetch(STREET_BANK);
    if (!res.ok) return;
    state.data.street = await res.json();
  } catch {
    return; // Offline or missing: the street game just stays hidden.
  }
  state.challenges = buildChallenges(state.data);
  if (!$('#home').hidden) renderHome();
}

// ---------------------------------------------------------------------------
// Updates

/** A new version took over while a round or the atlas was open: reload on the way back home. */
let updateWaiting = false;

/**
 * The offline cache answers first, so right after a deploy the page is the previous version
 * while the new one installs. When the new one takes over, reload to show it, but never in the
 * middle of a round.
 */
function reloadOnUpdate() {
  // With no controller this is the first install, and the page is already current.
  if (!navigator.serviceWorker.controller) return;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (updateWaiting) return;
    if ($('#game').hidden && !document.querySelector('dialog[open]')) location.reload();
    else updateWaiting = true;
  });
}

init();
