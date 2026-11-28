// Game rules: scoring, mastery levels, picking items, and the state of a round. No DOM.

export const LEVEL_MAX = 3;
/** An item counts as learned (its fog clears) from this mastery level. */
export const LEARNED_LEVEL = 2;
export const ROUND_SIZE = 10;
/** How long the answer stays on screen before the next place (ms). */
export const RIGHT_ADVANCE_MS = 950;
export const WRONG_ADVANCE_MS = 5000;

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
 * Tap-the-spot answers: points fall with distance.
 * rules.perfectKm: full distance points at or under this.
 * rules.okKm: counts as correct (and gets the speed bonus) at or under this.
 * rules.zeroKm: no distance points from this distance on.
 */
export function scorePoint(km, ms, rules) {
  const { perfectKm, okKm, zeroKm } = rules;
  let distancePoints;
  if (km <= perfectKm) distancePoints = BASE_POINTS;
  else if (km >= zeroKm) distancePoints = 0;
  else distancePoints = Math.round((BASE_POINTS * (zeroKm - km)) / (zeroKm - perfectKm));
  const correct = km <= okKm;
  return { correct, points: distancePoints + (correct ? speedBonus(ms) : 0) };
}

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
