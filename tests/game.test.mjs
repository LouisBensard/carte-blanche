import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  LEVEL_MAX,
  ROUND_SIZES,
  RIGHT_ADVANCE_MS,
  WRONG_ADVANCE_MS,
  advanceDelay,
  answerCurrent,
  createRng,
  createRound,
  currentItem,
  isFinished,
  itemWeight,
  nextLevel,
  pickItems,
  scoreArea,
  distancePoints,
  scoreCountryGuess,
  scoreStreet,
  shuffle,
  speedBonus,
  summarize,
} from '../js/game.js';

const items = (n) => Array.from({ length: n }, (_, i) => ({ id: `item-${i}` }));
const RULES = { perfectKm: 50, okKm: 200, zeroKm: 1050 };

describe('createRng', () => {
  it('returns the same sequence for the same seed', () => {
    const a = createRng(42);
    const b = createRng(42);
    assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
  });

  it('stays within [0, 1)', () => {
    const rng = createRng(7);
    for (let i = 0; i < 1000; i++) {
      const v = rng();
      assert.ok(v >= 0 && v < 1);
    }
  });
});

describe('speedBonus', () => {
  it('gives the full bonus under 3 seconds', () => {
    assert.equal(speedBonus(2500), 50);
  });

  it('gives nothing from 10 seconds on', () => {
    assert.equal(speedBonus(12000), 0);
  });

  it('falls linearly in between', () => {
    assert.equal(speedBonus(6500), 25);
  });
});

describe('scoreArea', () => {
  it('gives base points plus speed bonus when correct', () => {
    assert.equal(scoreArea(true, 1000), 150);
  });

  it('gives nothing when wrong, however fast', () => {
    assert.equal(scoreArea(false, 1000), 0);
  });
});

describe('distancePoints', () => {
  it('gives full points within the perfect radius', () => {
    assert.equal(distancePoints(30, RULES), 100);
  });

  it('scales between perfect and zero', () => {
    assert.equal(distancePoints(550, RULES), 50);
  });

  it('gives nothing beyond zeroKm', () => {
    assert.equal(distancePoints(5000, RULES), 0);
  });
});

describe('scoreCountryGuess', () => {
  it('is right in the right country, however far from the spot', () => {
    assert.deepEqual(scoreCountryGuess(true, 900, 1000, RULES), { correct: true, points: 150 });
  });

  it('is right just over a border, within okKm', () => {
    assert.equal(scoreCountryGuess(false, 150, 20000, RULES).correct, true);
  });

  it('gives half the distance points when wrong', () => {
    assert.deepEqual(scoreCountryGuess(false, 550, 1000, RULES), { correct: false, points: 25 });
  });
});

describe('scoreStreet', () => {
  it('wins in the right country, however far from the spot', () => {
    assert.equal(scoreStreet(900, true).correct, true);
  });

  it('wins within 250 km of the spot, even over a border', () => {
    assert.equal(scoreStreet(200, false).correct, true);
  });

  it('misses in another country beyond 250 km', () => {
    assert.equal(scoreStreet(300, false).correct, false);
  });

  it('gives 150 for a win within 25 km', () => {
    assert.equal(scoreStreet(10, true).points, 150);
  });

  it('gives 100 for a win far from the spot', () => {
    assert.equal(scoreStreet(900, true).points, 100);
  });

  it('gives a few points for a near miss and none far away', () => {
    assert.deepEqual([scoreStreet(1250, false).points, scoreStreet(4000, false).points], [25, 0]);
  });
});

describe('nextLevel', () => {
  it('starts unseen items at level 1 on a right answer', () => {
    assert.equal(nextLevel(null, true), 1);
  });

  it('never goes above the max level', () => {
    assert.equal(nextLevel(LEVEL_MAX, true), LEVEL_MAX);
  });

  it('drops a level on a wrong answer but not below zero', () => {
    assert.deepEqual([nextLevel(2, false), nextLevel(0, false)], [1, 0]);
  });
});

describe('itemWeight', () => {
  it('weighs unseen items above every seen level', () => {
    const unseen = itemWeight(null);
    for (let level = 0; level <= LEVEL_MAX; level++) assert.ok(unseen > itemWeight(level));
  });
});

describe('pickItems', () => {
  it('returns the requested number of distinct items', () => {
    const picked = pickItems(items(30), () => null, 10, createRng(1));
    assert.equal(new Set(picked.map((i) => i.id)).size, 10);
  });

  it('returns every item when asked for more than exist', () => {
    assert.equal(pickItems(items(4), () => null, 10, createRng(1)).length, 4);
  });

  it('favours items the player has not mastered', () => {
    const pool = items(20);
    const mastered = new Set(pool.slice(0, 10).map((i) => i.id));
    const rng = createRng(99);
    let unmasteredPicks = 0;
    for (let round = 0; round < 200; round++) {
      const picked = pickItems(pool, (id) => (mastered.has(id) ? LEVEL_MAX : null), 5, rng);
      unmasteredPicks += picked.filter((i) => !mastered.has(i.id)).length;
    }
    assert.ok(unmasteredPicks / 1000 > 0.75, `only ${unmasteredPicks / 10}% unmastered`);
  });
});

describe('shuffle', () => {
  it('keeps the same items without mutating the input', () => {
    const input = items(8);
    const copy = [...input];
    const out = shuffle(input, createRng(3));
    assert.deepEqual(input, copy);
    assert.deepEqual(out.map((i) => i.id).sort(), copy.map((i) => i.id).sort());
  });
});

describe('round', () => {
  it('moves to the next item after an answer', () => {
    const round = answerCurrent(createRound(items(3)), { correct: true, points: 100 });
    assert.equal(currentItem(round).id, 'item-1');
  });

  it('is finished once every item is answered', () => {
    let round = createRound(items(2));
    round = answerCurrent(round, { correct: true, points: 100 });
    round = answerCurrent(round, { correct: false, points: 0 });
    assert.equal(isFinished(round), true);
  });

  it('refuses answers after the end', () => {
    const round = answerCurrent(createRound(items(1)), { correct: true, points: 1 });
    assert.throws(() => answerCurrent(round, { correct: true, points: 1 }));
  });

  it('summarises score, accuracy and misses', () => {
    let round = createRound(items(3));
    round = answerCurrent(round, { correct: true, points: 120 });
    round = answerCurrent(round, { correct: false, points: 30, km: 800 });
    round = answerCurrent(round, { correct: true, points: 100 });
    const summary = summarize(round);
    assert.deepEqual(
      { score: summary.score, correct: summary.correct, total: summary.total, missed: summary.misses.map((m) => m.item.id) },
      { score: 250, correct: 2, total: 3, missed: ['item-1'] },
    );
  });
});

describe('advanceDelay', () => {
  it('moves on by itself 3 seconds after a wrong answer', () => {
    assert.equal(advanceDelay(false, false), 3000);
  });

  it('moves on by itself after a wrong answer even when there is a fact', () => {
    assert.equal(advanceDelay(false, true), WRONG_ADVANCE_MS);
  });

  it('moves on quickly after a right answer', () => {
    assert.equal(advanceDelay(true, false), RIGHT_ADVANCE_MS);
  });

  it('waits for Next after a right answer with a fact to read', () => {
    assert.equal(advanceDelay(true, true), null);
  });
});

describe('ROUND_SIZES', () => {
  it('offers 10-, 30- and 50-question runs', () => {
    assert.deepEqual([ROUND_SIZES.quick, ROUND_SIZES.quick30, ROUND_SIZES.quick50], [10, 30, 50]);
  });
});
