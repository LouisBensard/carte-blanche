// Saved progress: finished games, how well each item is known, and options. Storage is injected (localStorage in the app).

import { nextLevel } from './game.js';

export const STORAGE_KEY = 'carte-blanche:v1';

/**
 * items: { "ns:id": { level, seen, right } }
 * results: { gameId: [{ variant, mode, correct, total, ms, at }] }, oldest first
 * options: { noIslands }
 */
export function emptyProgress() {
  return { items: {}, results: {}, options: {} };
}

export function itemKey(ns, id) {
  return `${ns}:${id}`;
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Load progress; any missing or corrupt data falls back to an empty record. */
export function loadProgress(storage) {
  let raw = null;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return emptyProgress();
  }
  if (!raw) return emptyProgress();
  try {
    const parsed = JSON.parse(raw);
    if (!isPlainObject(parsed)) return emptyProgress();
    return {
      items: isPlainObject(parsed.items) ? parsed.items : {},
      // Older versions also saved `best` (point scores) and `plays`; points no longer exist, so they are dropped.
      results: isPlainObject(parsed.results) ? parsed.results : {},
      options: isPlainObject(parsed.options) ? parsed.options : {},
    };
  } catch {
    return emptyProgress();
  }
}

/** Save progress. Returns false if storage refused it (private mode, quota). */
export function saveProgress(storage, progress) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(progress));
    return true;
  } catch {
    return false;
  }
}

export function levelOf(progress, ns, id) {
  return progress.items[itemKey(ns, id)]?.level ?? null;
}

export function applyAnswer(progress, ns, id, correct) {
  const key = itemKey(ns, id);
  const previous = progress.items[key] ?? { level: null, seen: 0, right: 0 };
  return {
    ...progress,
    items: {
      ...progress.items,
      [key]: {
        level: nextLevel(previous.level, correct),
        seen: previous.seen + 1,
        right: previous.right + (correct ? 1 : 0),
      },
    },
  };
}

/** Store a finished game. result: { variant, mode, correct, total, ms, at }. */
export function addResult(progress, gameId, result) {
  return { ...progress, results: { ...progress.results, [gameId]: [...resultsOf(progress, gameId), result] } };
}

/** Finished games, oldest first. Pass variant and mode to keep only one kind of round. */
export function resultsOf(progress, gameId, variant, mode) {
  const all = progress.results[gameId] ?? [];
  return all.filter((r) => (variant === undefined || r.variant === variant) && (mode === undefined || r.mode === mode));
}

/** The best game: most right answers, then the fastest. Null when there are none. */
export function bestResult(results) {
  const better = (a, b) => a.correct > b.correct || (a.correct === b.correct && a.ms < b.ms);
  return results.reduce((best, r) => (best === null || better(r, best) ? r : best), null);
}

export function withOption(progress, name, value) {
  return { ...progress, options: { ...progress.options, [name]: value } };
}
