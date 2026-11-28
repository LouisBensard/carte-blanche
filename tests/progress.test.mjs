import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  STORAGE_KEY,
  applyAnswer,
  applyRoundResult,
  emptyProgress,
  isLearned,
  levelOf,
  loadProgress,
  percentLearned,
  saveProgress,
} from '../js/progress.js';

/** In-memory stand-in for localStorage. */
function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
  };
}

const throwingStorage = {
  getItem() {
    throw new Error('blocked');
  },
  setItem() {
    throw new Error('quota');
  },
};

describe('loadProgress', () => {
  it('starts empty when nothing is saved', () => {
    assert.deepEqual(loadProgress(memoryStorage()), emptyProgress());
  });

  it('falls back to empty on corrupt JSON', () => {
    assert.deepEqual(loadProgress(memoryStorage({ [STORAGE_KEY]: '{not json' })), emptyProgress());
  });

  it('falls back to empty when storage throws', () => {
    assert.deepEqual(loadProgress(throwingStorage), emptyProgress());
  });

  it('round-trips what saveProgress wrote', () => {
    const storage = memoryStorage();
    const progress = applyAnswer(emptyProgress(), 'country', 'FRA', true);
    saveProgress(storage, progress);
    assert.deepEqual(loadProgress(storage), progress);
  });
});

describe('saveProgress', () => {
  it('reports failure instead of throwing', () => {
    assert.equal(saveProgress(throwingStorage, emptyProgress()), false);
  });
});

describe('applyAnswer', () => {
  it('does not mutate the previous progress', () => {
    const before = emptyProgress();
    applyAnswer(before, 'country', 'FRA', true);
    assert.deepEqual(before, emptyProgress());
  });

  it('marks an item learned after two right answers', () => {
    let p = applyAnswer(emptyProgress(), 'country', 'FRA', true);
    assert.equal(isLearned(p, 'country', 'FRA'), false);
    p = applyAnswer(p, 'country', 'FRA', true);
    assert.equal(isLearned(p, 'country', 'FRA'), true);
  });

  it('keeps namespaces apart', () => {
    const p = applyAnswer(emptyProgress(), 'capital', 'FRA', true);
    assert.equal(levelOf(p, 'country', 'FRA'), null);
  });
});

describe('applyRoundResult', () => {
  it('records the first score as best', () => {
    const { isBest, progress } = applyRoundResult(emptyProgress(), 'europe', 'quick', 800);
    assert.deepEqual([isBest, progress.best['europe:quick']], [true, 800]);
  });

  it('keeps a higher previous best', () => {
    const first = applyRoundResult(emptyProgress(), 'europe', 'quick', 900).progress;
    const { isBest, previousBest, progress } = applyRoundResult(first, 'europe', 'quick', 500);
    assert.deepEqual([isBest, previousBest, progress.best['europe:quick']], [false, 900, 900]);
  });

  it('counts plays per challenge', () => {
    const once = applyRoundResult(emptyProgress(), 'flags', 'all', 10).progress;
    const twice = applyRoundResult(once, 'flags', 'quick', 10).progress;
    assert.equal(twice.plays.flags, 2);
  });
});

describe('percentLearned', () => {
  it('is 0 for an empty pool', () => {
    assert.equal(percentLearned(emptyProgress(), 'country', []), 0);
  });

  it('rounds learned items over the pool', () => {
    let p = emptyProgress();
    p = applyAnswer(applyAnswer(p, 'country', 'FRA', true), 'country', 'FRA', true);
    assert.equal(percentLearned(p, 'country', ['FRA', 'DEU', 'ITA']), 33);
  });
});
