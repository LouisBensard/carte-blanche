// One-off visual effects: answer bursts, floating points, the score count-up and the next-place intro.
// The DOM is only touched inside functions, so the geometry helpers can be tested in Node.

export const INTRO = { enterMs: 320, holdMs: 560, flyMs: 420 };
const SPARK_COLOURS = ['var(--good)', 'var(--target)', 'var(--t-europe)', 'var(--t-oceania)', 'var(--t-south-america)'];
const SPARKS = 12;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function reducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Add a short-lived element to the effects layer at (x, y) and remove it after lifeMs. */
function spawn(layer, className, [x, y], lifeMs, props = {}) {
  const node = document.createElement('div');
  node.className = className;
  node.style.left = `${x}px`;
  node.style.top = `${y}px`;
  for (const [k, v] of Object.entries(props)) node.style.setProperty(k, v);
  layer.append(node);
  setTimeout(() => node.remove(), lifeMs);
  return node;
}

/** Where each spark flies to, relative to the tap: evenly spread around a circle, alternating near and far. */
export function sparkOffsets(count = SPARKS, near = 34, far = 58) {
  return Array.from({ length: count }, (_, i) => {
    const angle = (i / count) * 2 * Math.PI - Math.PI / 2;
    const dist = i % 2 ? near : far;
    return [Math.round(Math.cos(angle) * dist), Math.round(Math.sin(angle) * dist)];
  });
}

/** Ripple from the tap; on a right answer, a ring of sparks too. */
export function burst(layer, point, good) {
  spawn(layer, `fx-ripple ${good ? 'good' : 'bad'}`, point, 700);
  if (!good) return;
  sparkOffsets().forEach(([dx, dy], i) => {
    spawn(layer, 'fx-spark', point, 800, { '--dx': `${dx}px`, '--dy': `${dy}px`, '--c': SPARK_COLOURS[i % SPARK_COLOURS.length] });
  });
}

/** "+150" (or "✗") floating up from the tap. */
export function floatPoints(layer, point, points, good) {
  const node = spawn(layer, `fx-points ${good ? 'good' : 'bad'}`, point, 1000);
  node.textContent = points > 0 ? `+${points}` : '✗';
}

/** Count a number up from `from` to `to`, with a little bump. */
export function countUp(node, from, to, ms = 450) {
  node.classList.remove('bump');
  void node.offsetWidth; // restart the bump animation
  node.classList.add('bump');
  if (reducedMotion() || from === to) {
    node.textContent = String(to);
    return;
  }
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / ms);
    node.textContent = String(Math.round(from + (to - from) * (1 - (1 - t) ** 3)));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/**
 * Translation (px) and scale that move a box so that the text inside it lands on a target,
 * at the target's size. The box scales about its own centre. Arguments are DOMRect-like.
 */
export function flightTransform(box, text, target) {
  const scale = target.height / text.height;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const ox = text.x + text.width / 2 - cx;
  const oy = text.y + text.height / 2 - cy;
  const px = target.x + target.width / 2;
  const py = target.y + target.height / 2;
  return { dx: px - cx - scale * ox, dy: py - cy - scale * oy, scale };
}

/**
 * Show the next prompt big in the middle of the screen, then fly it into the prompt bar.
 * Returns { done, skip, cancel }: `done` resolves true once it has landed, false if cancelled.
 * skip() cuts the pause short; cancel() hides it straight away.
 */
export function playIntro(box, textEl, targetEl) {
  let skip = () => {};
  const skipped = new Promise((resolve) => {
    skip = resolve;
  });
  let cancelled = false;
  let current = null;
  const base = 'translate(-50%, -50%)';

  const controls = {
    skip: () => skip(),
    cancel: () => {
      cancelled = true;
      current?.cancel();
      box.hidden = true;
      skip();
    },
  };

  controls.done = (async () => {
    if (reducedMotion()) return true;
    box.hidden = false;
    current = box.animate(
      [
        { opacity: 0, transform: `${base} scale(0.6)` },
        { opacity: 1, transform: `${base} scale(1.06)`, offset: 0.7 },
        { opacity: 1, transform: `${base} scale(1)` },
      ],
      { duration: INTRO.enterMs, easing: 'ease-out' },
    );
    await Promise.race([wait(INTRO.enterMs + INTRO.holdMs), skipped]);
    if (cancelled) return false;
    current.finish();

    const { dx, dy, scale } = flightTransform(box.getBoundingClientRect(), textEl.getBoundingClientRect(), targetEl.getBoundingClientRect());
    current = box.animate(
      [
        { opacity: 1, transform: `${base} scale(1)` },
        { opacity: 1, offset: 0.7 },
        { opacity: 0, transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(${scale})` },
      ],
      { duration: INTRO.flyMs, easing: 'cubic-bezier(0.55, 0, 0.25, 1)', fill: 'forwards' },
    );
    try {
      await current.finished;
    } catch {
      return false; // cancelled mid-flight
    }
    box.hidden = true;
    current.cancel(); // drop the held end state now that the box is hidden
    return !cancelled;
  })();

  return controls;
}
