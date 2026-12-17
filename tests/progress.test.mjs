import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  STORAGE_KEY,
  addResult,
  applyAnswer,
  bestResult,
  emptyProgress,
  levelOf,
  loadProgress,
  resultsOf,
  saveProgress,
  withOption,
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

  it('drops the point scores of older versions but keeps known items', () => {
    const old = { items: { 'country:FRA': { level: 2, seen: 2, right: 2 } }, best: { 'europe:quick': 900 }, plays: { europe: 3 } };
    const loaded = loadProgress(memoryStorage({ [STORAGE_KEY]: JSON.stringify(old) }));
    assert.deepEqual(loaded, { items: old.items, results: {}, options: {} });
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

  it('raises the level on a right answer', () => {
    const p = applyAnswer(emptyProgress(), 'country', 'FRA', true);
    assert.equal(levelOf(p, 'country', 'FRA'), 1);
  });

  it('keeps namespaces apart', () => {
    const p = applyAnswer(emptyProgress(), 'capital', 'FRA', true);
    assert.equal(levelOf(p, 'country', 'FRA'), null);
  });
});

const game = (correct, ms, extra = {}) => ({ variant: null, mode: 'quick', correct, total: 10, ms, at: 0, ...extra });

describe('addResult', () => {
  it('keeps every finished game, oldest first', () => {
    const p = addResult(addResult(emptyProgress(), 'flags', game(4, 1000)), 'flags', game(7, 2000));
    assert.deepEqual(resultsOf(p, 'flags').map((r) => r.correct), [4, 7]);
  });

  it('keeps variants and round lengths apart', () => {
    let p = addResult(emptyProgress(), 'world-countries', game(4, 1000));
    p = addResult(p, 'world-countries', game(9, 1000, { variant: 'no-islands' }));
    p = addResult(p, 'world-countries', game(90, 1000, { mode: 'all' }));
    assert.deepEqual(resultsOf(p, 'world-countries', 'no-islands', 'quick').map((r) => r.correct), [9]);
  });
});

describe('bestResult', () => {
  it('prefers more right answers', () => {
    assert.equal(bestResult([game(7, 1000), game(9, 5000)]).correct, 9);
  });

  it('breaks a tie with the faster time', () => {
    assert.equal(bestResult([game(9, 5000), game(9, 3000)]).ms, 3000);
  });

  it('is null when nothing has been played', () => {
    assert.equal(bestResult([]), null);
  });
});

describe('withOption', () => {
  it('survives saving and loading', () => {
    const storage = memoryStorage();
    saveProgress(storage, withOption(emptyProgress(), 'noIslands', true));
    assert.equal(loadProgress(storage).options.noIslands, true);
  });
});
