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
  formatTime,
  isFinished,
  itemWeight,
  nextLevel,
  pickItems,
  shuffle,
  summarize,
} from '../js/game.js';

const items = (n) => Array.from({ length: n }, (_, i) => ({ id: `item-${i}` }));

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
    const round = answerCurrent(createRound(items(3)), { correct: true, ms: 1000 });
    assert.equal(currentItem(round).id, 'item-1');
  });

  it('is finished once every item is answered', () => {
    let round = createRound(items(2));
    round = answerCurrent(round, { correct: true, ms: 1000 });
    round = answerCurrent(round, { correct: false, ms: 2000 });
    assert.equal(isFinished(round), true);
  });

  it('refuses answers after the end', () => {
    const round = answerCurrent(createRound(items(1)), { correct: true, ms: 1000 });
    assert.throws(() => answerCurrent(round, { correct: true, ms: 1000 }));
  });

  it('summarises right answers, total, answer time and misses', () => {
    let round = createRound(items(3));
    round = answerCurrent(round, { correct: true, ms: 1200 });
    round = answerCurrent(round, { correct: false, ms: 3000, km: 800 });
    round = answerCurrent(round, { correct: true, ms: 800 });
    const { correct, total, ms, misses } = summarize(round);
    assert.deepEqual({ correct, total, ms, missed: misses.map((m) => m.item.id) }, { correct: 2, total: 3, ms: 5000, missed: ['item-1'] });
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

describe('formatTime', () => {
  it('writes minutes and seconds', () => {
    assert.deepEqual([formatTime(0), formatTime(9400), formatTime(72000)], ['0:00', '0:09', '1:12']);
  });

  it('adds hours from one hour on', () => {
    assert.equal(formatTime(3723000), '1:02:03');
  });
});
