// Game rules: scoring, mastery levels, picking items, and the state of a round. No DOM.

export const LEVEL_MAX = 3;
/** An item counts as learned (its fog clears) from this mastery level. */
export const LEARNED_LEVEL = 2;
export const ROUND_SIZE = 10;
/** Questions per round for each quick mode. Street photos also offer 30- and 50-photo runs. */
export const ROUND_SIZES = { quick: ROUND_SIZE, quick30: 30, quick50: 50 };
/** How long the answer stays on screen before the next place (ms). */
export const RIGHT_ADVANCE_MS = 950;
export const WRONG_ADVANCE_MS = 3000;

/**
 * Delay before moving on after an answer, or null to wait for the player's Next.
 * Wrong answers always move on by themselves, after a pause to see where the right one was;
 * right answers with a fact to read wait for Next.
 */
export function advanceDelay(correct, hasFact) {
  if (!correct) return WRONG_ADVANCE_MS;
  return hasFact ? null : RIGHT_ADVANCE_MS;
}

const BASE_POINTS = 100;
const SPEED_BONUS_MAX = 50;
const SPEED_FULL_MS = 3000;
const SPEED_ZERO_MS = 10000;

/** Seeded pseudo-random generator (mulberry32). Returns floats in [0, 1). */
export function createRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bonus for answering fast: full under 3 s, falling to 0 at 10 s. */
export function speedBonus(ms) {
  if (ms <= SPEED_FULL_MS) return SPEED_BONUS_MAX;
  if (ms >= SPEED_ZERO_MS) return 0;
  return Math.round((SPEED_BONUS_MAX * (SPEED_ZERO_MS - ms)) / (SPEED_ZERO_MS - SPEED_FULL_MS));
}

/** Tap-the-shape answers: right or wrong. */
export function scoreArea(correct, ms) {
  return correct ? BASE_POINTS + speedBonus(ms) : 0;
}

/**
 * Points for being close, falling with distance.
 * rules.perfectKm: full points at or under this; rules.zeroKm: nothing from this distance on.
 */
export function distancePoints(km, { perfectKm, zeroKm }) {
  if (km <= perfectKm) return BASE_POINTS;
  if (km >= zeroKm) return 0;
  return Math.round((BASE_POINTS * (zeroKm - km)) / (zeroKm - perfectKm));
}

/**
 * Cities and origins: tap the right country. Also right when the tap is within rules.okKm of the
 * spot, so a tap just over a border or on a tiny island state still counts.
 * Right: base points plus speed bonus. Wrong: some points for being close.
 */
export function scoreCountryGuess(sameCountry, km, ms, rules) {
  const correct = sameCountry || km <= rules.okKm;
  return { correct, points: correct ? BASE_POINTS + speedBonus(ms) : Math.round(distancePoints(km, rules) / 2) };
}

/** Street photos: a win is the right country, or a tap within this distance of where the photo was taken. */
export const STREET_WIN_KM = 250;
const STREET_RULES = { perfectKm: 25, zeroKm: STREET_WIN_KM };
const STREET_NEAR_ZERO_KM = 2500;

/**
 * Street photo guesses. No speed bonus: looking at the photo is the game.
 * Win: 100, plus up to 50 for being close (full within 25 km). Miss: up to 50 for being close.
 */
export function scoreStreet(km, sameCountry) {
  const correct = sameCountry || km <= STREET_WIN_KM;
  if (correct) return { correct, points: BASE_POINTS + Math.round(distancePoints(km, STREET_RULES) / 2) };
  const near = km >= STREET_NEAR_ZERO_KM ? 0 : Math.round((50 * (STREET_NEAR_ZERO_KM - km)) / STREET_NEAR_ZERO_KM);
  return { correct, points: near };
}

/** Country games: a tap this close to the right country's border still counts (tiny countries are hard to hit). */
export const AREA_NEAR_KM = 30;

export function nextLevel(level, correct) {
  const current = level ?? 0;
  return correct ? Math.min(LEVEL_MAX, current + 1) : Math.max(0, current - 1);
}

/** Never seen weighs most, fully mastered weighs least. */
export function itemWeight(level) {
  if (level === null || level === undefined) return 8;
  return [6, 4, 2, 1][Math.min(level, LEVEL_MAX)];
}

/**
 * Pick `count` distinct items, weighted towards what the player hasn't learned yet.
 * levelOf(itemId) returns a level 0..3, or null if never seen.
 */
export function pickItems(items, levelOf, count, rng) {
  const pool = items.map((item) => ({ item, weight: itemWeight(levelOf(item.id)) }));
  const picked = [];
  const target = Math.min(count, pool.length);
  while (picked.length < target) {
    const total = pool.reduce((sum, p) => sum + p.weight, 0);
    let r = rng() * total;
    let index = pool.length - 1;
    for (let i = 0; i < pool.length; i++) {
      r -= pool[i].weight;
      if (r < 0) {
        index = i;
        break;
      }
    }
    picked.push(pool[index].item);
    pool.splice(index, 1);
  }
  return picked;
}

/** Fisher-Yates shuffle into a new array. */
export function shuffle(items, rng) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function createRound(items) {
  return { items, index: 0, answers: [] };
}

export function currentItem(round) {
  return round.items[round.index] ?? null;
}

export function isFinished(round) {
  return round.index >= round.items.length;
}

/** Record the answer to the current item and move on. Returns a new round. */
export function answerCurrent(round, answer) {
  const item = currentItem(round);
  if (!item) throw new Error('Round is already finished');
  return {
    ...round,
    index: round.index + 1,
    answers: [...round.answers, { ...answer, itemId: item.id }],
  };
}

/** Swap the current item for another (a street place with no photo nearby, or the photo's details). Returns a new round. */
export function replaceCurrentItem(round, item) {
  if (isFinished(round)) throw new Error('Round is already finished');
  const items = [...round.items];
  items[round.index] = item;
  return { ...round, items };
}

export function summarize(round) {
  const score = round.answers.reduce((sum, a) => sum + a.points, 0);
  const correct = round.answers.filter((a) => a.correct).length;
  const total = round.answers.length;
  const byId = new Map(round.items.map((item) => [item.id, item]));
  return {
    score,
    correct,
    total,
    accuracy: total === 0 ? 0 : correct / total,
    misses: round.answers.filter((a) => !a.correct).map((a) => ({ ...a, item: byId.get(a.itemId) })),
  };
}
