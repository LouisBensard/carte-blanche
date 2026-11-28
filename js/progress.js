// Saved progress: mastery per item and best score per challenge. Storage is injected (localStorage in the app).

import { LEARNED_LEVEL, nextLevel } from './game.js';

export const STORAGE_KEY = 'carte-blanche:v1';

export function emptyProgress() {
  return { items: {}, best: {}, plays: {} };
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
      best: isPlainObject(parsed.best) ? parsed.best : {},
      plays: isPlainObject(parsed.plays) ? parsed.plays : {},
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

export function isLearned(progress, ns, id) {
  return (levelOf(progress, ns, id) ?? 0) >= LEARNED_LEVEL;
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

/** Store a finished round. `isBest` is true when the score beats the previous best. */
export function applyRoundResult(progress, challengeId, mode, score) {
  const key = `${challengeId}:${mode}`;
  const previousBest = progress.best[key] ?? null;
  const isBest = previousBest === null || score > previousBest;
  return {
    isBest,
    previousBest,
    progress: {
      ...progress,
      best: isBest ? { ...progress.best, [key]: score } : progress.best,
      plays: { ...progress.plays, [challengeId]: (progress.plays[challengeId] ?? 0) + 1 },
    },
  };
}

export function bestScore(progress, challengeId, mode) {
  return progress.best[`${challengeId}:${mode}`] ?? null;
}

export function learnedCount(progress, ns, ids) {
  return ids.filter((id) => isLearned(progress, ns, id)).length;
}

export function percentLearned(progress, ns, ids) {
  if (ids.length === 0) return 0;
  return Math.round((100 * learnedCount(progress, ns, ids)) / ids.length);
}
