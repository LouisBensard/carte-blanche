// App shell: loads data, renders the home screen, runs rounds and the atlas.

import { MapView } from './map.js';
import { CONTINENTS, SECTIONS, VIEWS, buildChallenges, flagEmoji, hasIslandOption, streetForContinent, withoutSmallIslands } from './challenges.js';
import { boxView, countryAt, distanceToRingsKm, haversineKm } from './geo.js';
import { bump, burst, floatMark, playIntro } from './effects.js';
import { playCorrect, playWrong, unlockAudio } from './sound.js';
import { MAPILLARY_TOKEN } from './config.js';
import { fetchPhoto, photoPageUrl } from './street.js';
import { SAVE_BATCH, loadSavedPhoto, savePhotos, savedPhotoIds } from './offline.js';
import {
  AREA_NEAR_KM,
  ROUND_SIZE,
  ROUND_SIZES,
  advanceDelay,
  answerCurrent,
  createRng,
  createRound,
  currentItem,
  formatTime,
  isFinished,
  pickItems,
  replaceCurrentItem,
  shuffle,
  summarize,
} from './game.js';
import { addResult, applyAnswer, bestResult, levelOf, loadProgress, resultsOf, saveProgress, withOption } from './progress.js';

const DATA_FILES = {
  world: 'data/world.json',
  us: 'data/us-states.json',
  fr: 'data/fr-departements.json',
  themes: 'data/themes.json',
  moreThemes: 'data/themes-more.json',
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
  music: 'Which country is it from?',
  sports: 'Which country is it from?',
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
  /** Ids of street photos saved on this device. */
  savedPhotos: new Set(),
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
let savingPhotos = false;
const PAST_GAMES = 5;
/** Average size of one saved street photo. */
const PHOTO_MB = 0.09;

function renderHome() {
  if (!homeMap) {
    homeMap = new MapView($('#home-map'), { interactive: false, spin: true });
    homeMap.setMap(mapData('world'));
    homeMap.setView({ lon: WORLD_START.lon, lat: 18, zoom: 1 });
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

/** "8/10 in 1:12" */
function resultText(result) {
  return `${result.correct}/${result.total} in ${formatTime(result.ms)}`;
}

function renderCard(challenge) {
  const best = bestResult(resultsOf(state.progress, challenge.id));
  return el(
    'button',
    { class: 'card', type: 'button', onclick: () => openModeSheet(challenge) },
    el('span', { class: 'card-icon', 'aria-hidden': 'true' }, challenge.icon),
    el('span', { class: 'card-title' }, challenge.title),
    el('span', { class: 'card-blurb' }, challenge.blurb),
    el('span', { class: 'card-meta' }, best ? `Best: ${resultText(best)}` : 'Not played yet'),
  );
}

/** The challenge with the player's picks applied: one continent, or no small islands. */
function pickedVariant(challenge) {
  if (challenge.kind === 'street' && streetGroup) return streetForContinent(challenge, streetGroup);
  if (state.progress.options.noIslands && hasIslandOption(challenge)) return withoutSmallIslands(challenge);
  return challenge;
}

/** What can be played right now: without a connection, street photos are limited to the saved ones. */
function playable(challenge) {
  if (challenge.kind !== 'street' || navigator.onLine) return challenge;
  return { ...challenge, items: challenge.items.filter((i) => state.savedPhotos.has(i.id)) };
}

function chip(label, pressed, onclick) {
  return el('button', { type: 'button', class: 'chip', 'aria-pressed': String(pressed), onclick }, label);
}

/** The choices above the start buttons: where street photos come from, or with or without small islands. */
function filterChips(challenge) {
  if (challenge.kind === 'street') {
    return [{ group: null, title: 'Whole world' }, ...CONTINENTS].map(({ group, title }) => {
      const count = group ? challenge.items.filter((i) => i.group === group).length : challenge.items.length;
      return chip(`${title} · ${count.toLocaleString()}`, streetGroup === group, () => {
        streetGroup = group;
        openModeSheet(challenge);
      });
    });
  }
  if (hasIslandOption(challenge)) {
    const noIslands = Boolean(state.progress.options.noIslands);
    const pick = (value) => () => {
      state.progress = withOption(state.progress, 'noIslands', value);
      persist();
      openModeSheet(challenge);
    };
    return [
      chip(`All · ${challenge.items.length}`, !noIslands, pick(false)),
      chip(`No small islands · ${withoutSmallIslands(challenge).items.length}`, noIslands, pick(true)),
    ];
  }
  return [];
}

function openModeSheet(challenge) {
  const sheet = $('#mode-sheet');
  const picked = playable(pickedVariant(challenge));
  const variant = picked.variant ?? null;
  const count = picked.items.length;
  const noun = challenge.kind === 'street' ? 'photos' : 'questions';

  $('#mode-title').textContent = challenge.title;
  $('#mode-blurb').textContent = challenge.blurb;
  const chips = filterChips(challenge);
  $('#mode-filter').replaceChildren(...chips);
  $('#mode-filter').hidden = chips.length === 0;

  const modes = challenge.longRuns ? ['quick', 'quick30', 'quick50'] : ['quick'];
  if (challenge.kind !== 'street') modes.push('all');
  $('#mode-starts').replaceChildren(
    ...modes
      .filter((mode) => mode === 'quick' || mode === 'all' || count >= ROUND_SIZES[mode])
      .map((mode, i) => {
        const best = bestResult(resultsOf(state.progress, challenge.id, variant, mode));
        const size = mode === 'all' ? count : Math.min(ROUND_SIZES[mode], count);
        return el(
          'button',
          {
            type: 'button',
            class: i === 0 ? 'btn btn-primary' : 'btn btn-ghost',
            disabled: count === 0,
            onclick: () => {
              sheet.close();
              startGame(picked, mode);
            },
          },
          mode === 'all' ? `All ${size}` : `${size} ${noun}`,
          best ? el('span', { class: 'btn-note' }, `best ${resultText(best)}`) : null,
        );
      }),
  );

  const past = resultsOf(state.progress, challenge.id, variant).slice(-PAST_GAMES).reverse();
  $('#mode-past').hidden = past.length === 0;
  $('#mode-past-list').replaceChildren(
    ...past.map((r) => el('li', {}, el('strong', {}, resultText(r)), el('span', {}, new Date(r.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })))),
  );

  renderOfflineBox(challenge);
  if (!sheet.open) sheet.showModal();
}

/** Save street photos on the device, for playing without a connection. */
function renderOfflineBox(challenge) {
  const sheet = $('#mode-sheet');
  const box = $('#mode-offline');
  box.hidden = challenge.kind !== 'street';
  if (box.hidden || savingPhotos) return;
  const pool = pickedVariant(challenge).items;
  const unsaved = pool.filter((i) => !state.savedPhotos.has(i.id));
  const saved = pool.length - unsaved.length;
  const batch = Math.min(SAVE_BATCH, unsaved.length);
  $('#offline-text').textContent = navigator.onLine
    ? `${saved.toLocaleString()} saved to play offline.`
    : `You’re offline. ${saved > 0 ? `${saved.toLocaleString()} saved photos to play with.` : 'No photos saved here yet.'}`;
  const button = $('#offline-save');
  button.hidden = !navigator.onLine || batch === 0;
  button.textContent = `Save ${batch} more (about ${Math.max(1, Math.round(batch * PHOTO_MB))} MB)`;
  button.onclick = async () => {
    savingPhotos = true;
    button.hidden = true;
    // Ask the browser not to clear this site's data when space runs low.
    navigator.storage?.persist?.();
    let done = 0;
    const ids = shuffle(unsaved, rng).slice(0, batch).map((i) => i.id);
    const count = await savePhotos(ids, { token: MAPILLARY_TOKEN }, (id) => {
      state.savedPhotos.add(id);
      done++;
      $('#offline-text').textContent = `Saving ${done} of ${batch}…`;
    });
    savingPhotos = false;
    // Refresh the sheet, unless the player has closed it or opened another game's.
    if (sheet.open && !box.hidden) openModeSheet(challenge);
    if (count < batch) $('#offline-text').textContent += ` ${batch - count} could not be saved.`;
  };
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
  return '';
}

function startGame(challenge, mode) {
  const items =
    mode === 'all'
      ? shuffle(challenge.items, rng)
      : pickItems(challenge.items, (id) => levelOf(state.progress, challenge.ns, id), ROUND_SIZES[mode], rng);

  state.game = {
    challenge,
    mode,
    round: createRound(items),
    found: new Set(),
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

  $('#score').textContent = '✓ 0';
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

/** A photo saved on the device, else a fresh one from Mapillary. */
async function getPhoto(id) {
  return (state.savedPhotos.has(id) && (await loadSavedPhoto(id))) || fetchPhoto(id, { token: MAPILLARY_TOKEN });
}

/** Load the current photo (swapping in another if it has gone from Mapillary), then show it. */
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
      if (photo === undefined) photo = await getPhoto(item.id);
    } catch {
      if (state.game !== game) return;
      // No connection: carry on with a saved photo if there is one left.
      const saved = randomUnusedPlace(game, (i) => state.savedPhotos.has(i.id));
      if (!saved) {
        showToast('No connection, and no saved photos left to show.');
        return;
      }
      game.round = replaceCurrentItem(game.round, saved);
      continue;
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
    const other = randomUnusedPlace(game);
    if (!other) break;
    game.round = replaceCurrentItem(game.round, other);
  }
  showToast('Couldn’t load street photos right now. Try again later.');
}

let shownPhotoUrl = null;

function showStreetPhoto(photo) {
  const img = $('#street-img');
  if (shownPhotoUrl?.startsWith('blob:')) URL.revokeObjectURL(shownPhotoUrl);
  shownPhotoUrl = photo.url;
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
  const promise = getPhoto(next.id).catch(() => undefined);
  game.prefetch = { id: next.id, promise };
  promise.then((photo) => {
    if (photo && !photo.url.startsWith('blob:')) new Image().src = photo.url;
  });
}

function randomUnusedPlace(game, accept = () => true) {
  const used = new Set(game.round.items.map((i) => i.id));
  const pool = game.challenge.items.filter((i) => !used.has(i.id) && accept(i));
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
    outcome = { correct, near, ms, guessId: hit.featureId };
  } else {
    if (!hit.lonLat) {
      showToast('Tap a spot on the globe.');
      return;
    }
    // Right: the right country, a tap just over its border, or close to the spot (when the item has one).
    const hasSpot = item.lat !== undefined;
    const km = hasSpot ? haversineKm(hit.lonLat, [item.lon, item.lat]) : undefined;
    const country = mapData('world').features.find((f) => f.id === item.countryId);
    const correct =
      hit.featureId === item.countryId || (hasSpot && km <= challenge.okKm) || distanceToRingsKm(hit.lonLat, country.rings) <= AREA_NEAR_KM;
    outcome = { correct, ms, km, guess: hit.lonLat, guessId: hit.featureId };
  }

  game.awaiting = false;
  game.round = answerCurrent(game.round, outcome);
  state.progress = applyAnswer(state.progress, challenge.ns, item.id, outcome.correct);
  persist();

  if (outcome.correct) playCorrect();
  else playWrong();
  burst($('#fx'), hit.client, outcome.correct);
  floatMark($('#fx'), hit.client, outcome.correct);
  if (outcome.correct) bump($('#score'));
  $('#score').textContent = `✓ ${summarize(game.round).correct}`;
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
    showFeedback({ good: true, title: item.answer, detail: outcome.near ? 'Close enough' : 'Right' });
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
  if (outcome.km === undefined) {
    // Only the country is known: no spot to pin.
    if (!gameMap.isFeatureVisible(item.countryId)) {
      gameMap.fitFeature(item.countryId);
      game.movedMap = true;
    }
  } else {
    const target = gameMap.addPin([item.lon, item.lat], 'target');
    const guess = gameMap.addPin(outcome.guess, 'guess');
    gameMap.addLine(guess, target);
    gameMap.fitPoints([target, guess]);
    game.movedMap = true;
  }
  const tapped = outcome.guessId ? `You tapped ${featureName('world', outcome.guessId)}` : 'You tapped the sea';
  const away = outcome.km === undefined ? tapped : `${Math.round(outcome.km).toLocaleString()} km away`;
  showFeedback({ good: outcome.correct, title: item.answer, detail: outcome.correct ? 'Right' : away, fact: item.fact });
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
  const variant = challenge.variant ?? null;
  const previousBest = bestResult(resultsOf(state.progress, challenge.id, variant, mode));
  const result = { variant, mode, correct: summary.correct, total: summary.total, ms: Math.round(summary.ms), at: Date.now() };
  state.progress = addResult(state.progress, challenge.id, result);
  persist();
  const isBest = previousBest !== null && bestResult([previousBest, result]) === result;

  $('#res-title').textContent = challenge.title;
  $('#res-score').textContent = `${result.correct}/${result.total}`;
  $('#res-time').textContent = `in ${formatTime(result.ms)}`;
  $('#res-best').textContent = isBest ? 'New best!' : previousBest ? `Best: ${resultText(previousBest)}` : '';
  $('#res-best').dataset.best = String(isBest);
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
  if ('caches' in window) state.savedPhotos = await savedPhotoIds().catch(() => new Set());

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
