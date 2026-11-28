// Answer sounds, made with the Web Audio API (no sound files).
// Browsers only allow audio after a user gesture, so unlockAudio() runs on the first taps.

/** A rising two-note chime with a little sparkle on top. Times in seconds, frequencies in Hz. */
export const CORRECT_NOTES = [
  { freq: 1046.5, at: 0, dur: 0.18, type: 'triangle', peak: 0.16 },
  { freq: 1568, at: 0.08, dur: 0.34, type: 'sine', peak: 0.16 },
  { freq: 2637, at: 0.08, dur: 0.2, type: 'sine', peak: 0.035 },
];

/** A soft, low "bwomp" that slides down. */
export const WRONG_NOTES = [
  { freq: 196, glideTo: 123, at: 0, dur: 0.3, type: 'triangle', peak: 0.24 },
  { freq: 98, glideTo: 82, at: 0, dur: 0.32, type: 'sine', peak: 0.16 },
];

let ctx = null;

/** Create or resume the audio context. Call from a tap or click handler. */
export function unlockAudio() {
  try {
    if (!ctx) {
      const AudioCtx = window.AudioContext ?? window.webkitAudioContext;
      if (!AudioCtx) return;
      ctx = new AudioCtx();
    }
    if (ctx.state === 'suspended') ctx.resume();
  } catch {
    ctx = null; // No audio in this browser: the game works silently.
  }
}

function play(notes) {
  if (!ctx || ctx.state !== 'running') return;
  const now = ctx.currentTime;
  for (const n of notes) {
    const t0 = now + n.at;
    const osc = ctx.createOscillator();
    osc.type = n.type;
    osc.frequency.setValueAtTime(n.freq, t0);
    if (n.glideTo) osc.frequency.exponentialRampToValueAtTime(n.glideTo, t0 + n.dur);
    const gain = ctx.createGain();
    // Quick attack, smooth exponential fade: no clicks at the start or end.
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(n.peak, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + n.dur + 0.02);
  }
}

export function playCorrect() {
  play(CORRECT_NOTES);
}

export function playWrong() {
  play(WRONG_NOTES);
}
