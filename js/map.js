// Interactive SVG globe: draws features, handles drag-to-spin, pinch and wheel zoom, reports taps.

import { createOrthographic, normalizeLon, viewRotation } from './projection.js';
import { centralAngle, featureBounds, graticuleLines, greatCircleVectors, labelBounds, linePath, midpoint, ringPath, ringVectors } from './geo.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const RAD = 180 / Math.PI;
const TAP_SLOP_PX = 8;
const TAP_MAX_MS = 600;
const MIN_ZOOM = 0.85;
const MAX_ZOOM = 160;
/** Share of the free area's shorter side that the globe fills at zoom 1. */
const GLOBE_FILL = 0.92;
const MAX_LAT = 85;
const DOT_RADIUS_PX = 6;
/** Features smaller than this (radians, about 1°) get a round tap target while they look tiny on screen. */
const SMALL_FEATURE_RADIUS = 0.018;
const DOT_MAX_SCREEN_PX = 9;
/** Spin speed of the home globe, degrees per second. */
const SPIN_DEG_PER_S = 5;
const INERTIA_DECAY_MS = 260;
const MAX_FLICK_PX_PER_MS = 1.8;
/** Country names: shown once the country is at least this many times the name's width on screen, never overlapping. */
const LABEL_FIT = 0.75;
const LABEL_HEIGHT_PX = 14;

let instances = 0;

function svgEl(name, attrs = {}) {
  const el = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

/** Shortest signed difference between two longitudes. */
function lonDelta(from, to) {
  return normalizeLon(to - from);
}

export class MapView {
  /**
   * @param {HTMLElement} host
   * @param {{ interactive?: boolean, spin?: boolean, onTap?: (hit: { featureId: string | null, lonLat: [number, number] | null, client: [number, number] }) => void }} options
   */
  constructor(host, options = {}) {
    this.host = host;
    this.onTap = options.onTap ?? null;
    const interactive = options.interactive ?? true;
    const id = `globe-${++instances}`;

    this.svg = svgEl('svg', { class: interactive ? 'map-svg' : 'map-svg is-static', role: 'img', 'aria-label': 'Globe' });
    const defs = svgEl('defs');
    const shade = svgEl('radialGradient', { id: `${id}-shade`, cx: '38%', cy: '32%', r: '75%' });
    shade.append(
      svgEl('stop', { offset: '0%', class: 'shade-light' }),
      svgEl('stop', { offset: '62%', class: 'shade-mid' }),
      svgEl('stop', { offset: '100%', class: 'shade-dark' }),
    );
    defs.append(shade);
    this.sphere = svgEl('circle', { class: 'sphere' });
    this.graticule = svgEl('path', { class: 'graticule' });
    this.baseLayer = svgEl('g', { class: 'base' });
    this.landLayer = svgEl('g', { class: 'land' });
    this.dotLayer = svgEl('g', { class: 'dots' });
    this.shade = svgEl('circle', { class: 'shade', fill: `url(#${id}-shade)` });
    this.labelLayer = svgEl('g', { class: 'labels', 'aria-hidden': 'true' });
    this.overlay = svgEl('g', { class: 'overlay' });
    this.rim = svgEl('circle', { class: 'rim' });
    this.svg.append(defs, this.sphere, this.graticule, this.baseLayer, this.landLayer, this.dotLayer, this.shade, this.labelLayer, this.overlay, this.rim);
    host.append(this.svg);

    this.gridLines = graticuleLines();
    this.features = [];
    this.baseFeatures = [];
    this.byId = new Map();
    this.pins = [];
    this.lines = [];
    this.labels = [];
    this.view = { lon: 10, lat: 25, zoom: 1 };
    this.insets = { top: 0, bottom: 0 };
    this.pointers = new Map();
    this.animation = 0;
    this.renderQueued = 0;

    if (interactive) this.bindEvents();
    if (options.spin && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) this.startSpin();
    this.resizeObserver = new ResizeObserver(() => this.render());
    this.resizeObserver.observe(host);
  }

  // -------------------------------------------------------------------------
  // Data

  /** Prepare a feature list for drawing: unit vectors per ring plus centre and radius for culling. */
  prepare(features, withIds) {
    return features.map((f) => {
      const path = svgEl('path', withIds ? { 'data-id': f.id, class: 'feature' } : { class: 'feature base' });
      const bounds = featureBounds(f.rings);
      const item = { id: f.id, rings: f.rings.map(ringVectors), bounds, path, dot: null };
      if (withIds && bounds.radius < SMALL_FEATURE_RADIUS) item.dot = svgEl('circle', { r: DOT_RADIUS_PX, 'data-id': f.id, class: 'feature dot' });
      return item;
    });
  }

  /**
   * Draw a set of features. mapData: { features: [{ id, rings }] }.
   * options.base: another feature set drawn underneath as muted, untappable context (e.g. the world around France).
   * options.labels: write each feature's name on it (for games where the name isn't the answer).
   */
  setMap(mapData, { base = null, labels = false } = {}) {
    this.baseFeatures = base ? this.prepare(base.features, false) : [];
    this.features = this.prepare(mapData.features, true);
    this.byId = new Map(this.features.map((f) => [f.id, f]));
    this.baseLayer.replaceChildren(...this.baseFeatures.map((f) => f.path));
    this.landLayer.replaceChildren(...this.features.map((f) => f.path));
    this.dotLayer.replaceChildren(...this.features.filter((f) => f.dot).map((f) => f.dot));
    // Biggest countries first, so they win when names would overlap.
    this.labels = labels
      ? mapData.features
          .filter((f) => f.name)
          .map((f) => ({ el: svgEl('text', { class: 'country-label' }), name: f.name, bounds: labelBounds(f.rings), width: 0 }))
          .sort((a, b) => b.bounds.radius - a.bounds.radius)
      : [];
    for (const label of this.labels) label.el.textContent = label.name;
    this.labelLayer.replaceChildren(...this.labels.map((l) => l.el));
    this.clearOverlay();
    this.requestRender();
  }

  /** Space (px) covered by UI at the top and bottom, so the globe centres in what's left. */
  setInsets(insets) {
    this.insets = { ...this.insets, ...insets };
    this.requestRender();
  }

  // -------------------------------------------------------------------------
  // Geometry

  geometry() {
    const rect = this.svg.getBoundingClientRect();
    const w = Math.max(rect.width, 1);
    const h = Math.max(rect.height, 1);
    const top = Math.min(this.insets.top, h * 0.4);
    const bottom = Math.min(this.insets.bottom, h * 0.3);
    const free = Math.max(Math.min(w, h - top - bottom), 40);
    const base = (free / 2) * GLOBE_FILL;
    return { rect, w, h, top, bottom, base, r: base * this.view.zoom, ox: w / 2, oy: top + (h - top - bottom) / 2 };
  }

  /** Screen position (px) of a lon/lat, or null when it is on the far side. */
  screenOf([lon, lat]) {
    const { r, ox, oy } = this.geometry();
    const [x, y, z] = createOrthographic(this.view.lon, this.view.lat).project(lon, lat);
    return z > 0 ? [ox + r * x, oy - r * y] : null;
  }

  /** lon/lat under a point given in px from the svg's top-left corner, or null off the globe. */
  lonLatAt(px, py) {
    const { r, ox, oy } = this.geometry();
    return createOrthographic(this.view.lon, this.view.lat).invert((px - ox) / r, -(py - oy) / r);
  }

  /**
   * Zoom for the "whole globe" view. On a tall phone screen the globe would only fill the width,
   * so it's enlarged to use more of the height (the sides run off screen a little).
   */
  homeZoom() {
    const { w, h, top, bottom } = this.geometry();
    const freeH = h - top - bottom;
    return w < freeH ? clamp((freeH / w) * 0.8, 1, 1.6) : 1;
  }

  /** Zoom at which an angular radius (radians) fills the free area, with some padding. */
  zoomForRadius(radius, padding = 0.15) {
    const s = Math.sin(Math.min(radius, Math.PI / 2));
    return clamp(1 / (GLOBE_FILL * Math.max(s, 1e-4) * (1 + padding)), 1, MAX_ZOOM);
  }

  // -------------------------------------------------------------------------
  // Drawing

  requestRender() {
    if (this.renderQueued) return;
    this.renderQueued = requestAnimationFrame(() => {
      this.renderQueued = 0;
      this.render();
    });
  }

  render() {
    const { w, h, r, ox, oy } = this.geometry();
    if (w < 10 || h < 10) return;
    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    for (const c of [this.sphere, this.shade, this.rim]) {
      c.setAttribute('cx', ox);
      c.setAttribute('cy', oy);
      c.setAttribute('r', r);
    }
    const m = viewRotation(this.view.lon, this.view.lat);
    this.graticule.setAttribute('d', this.gridLines.map((l) => linePath(l, m, r, ox, oy)).join(''));

    const draw = (f) => {
      const [a, b, c] = f.bounds.vector;
      const cx = m[0] * a + m[1] * b + m[2] * c;
      const cy = m[3] * a + m[4] * b + m[5] * c;
      const cz = m[6] * a + m[7] * b + m[8] * c;
      const radius = f.bounds.radius;
      // Skip shapes entirely behind the globe or entirely off screen (projection never stretches distances).
      const behind = Math.acos(clamp(cz, -1, 1)) - radius > Math.PI / 2;
      const sx = ox + r * cx;
      const sy = oy - r * cy;
      const sr = r * Math.min(radius, Math.PI) + 2;
      const offscreen = sx + sr < 0 || sx - sr > w || sy + sr < 0 || sy - sr > h;
      f.path.setAttribute('d', behind || offscreen ? '' : f.rings.map((v) => ringPath(v, m, r, ox, oy)).join(''));
      if (f.dot) {
        const show = cz > 0.05 && r * radius < DOT_MAX_SCREEN_PX && !offscreen;
        f.dot.setAttribute('visibility', show ? 'visible' : 'hidden');
        if (show) {
          f.dot.setAttribute('cx', sx.toFixed(1));
          f.dot.setAttribute('cy', sy.toFixed(1));
        }
      }
    };
    for (const f of this.baseFeatures) draw(f);
    for (const f of this.features) draw(f);

    this.placeLabels(m, r, ox, oy, w, h);

    const project = createOrthographic(this.view.lon, this.view.lat).project;
    for (const pin of this.pins) {
      const [x, y, z] = project(...pin.lonLat);
      for (const el of pin.els) {
        el.setAttribute('visibility', z > 0 ? 'visible' : 'hidden');
        el.setAttribute('cx', (ox + r * x).toFixed(1));
        el.setAttribute('cy', (oy - r * y).toFixed(1));
      }
    }
    for (const line of this.lines) line.el.setAttribute('d', linePath(line.vecs, m, r, ox, oy));
  }

  /** Show the names that fit their country and don't collide with a bigger country's name. */
  placeLabels(m, r, ox, oy, w, h) {
    const placed = [];
    for (const label of this.labels) {
      const [a, b, c] = label.bounds.vector;
      const z = m[6] * a + m[7] * b + m[8] * c;
      const x = ox + r * (m[0] * a + m[1] * b + m[2] * c);
      const y = oy - r * (m[3] * a + m[4] * b + m[5] * c);
      if (!label.width) label.width = label.el.getComputedTextLength() || label.name.length * 6.5;
      const size = 2 * r * Math.sin(Math.min(label.bounds.radius, Math.PI / 2)) * z;
      const box = [x - label.width / 2, y - LABEL_HEIGHT_PX / 2, x + label.width / 2, y + LABEL_HEIGHT_PX / 2];
      const show =
        z > 0.25 &&
        size >= label.width * LABEL_FIT &&
        box[0] > 0 && box[2] < w && box[1] > 0 && box[3] < h &&
        !placed.some((p) => box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1]);
      label.el.setAttribute('visibility', show ? 'visible' : 'hidden');
      if (!show) continue;
      placed.push(box);
      label.el.setAttribute('x', x.toFixed(1));
      label.el.setAttribute('y', y.toFixed(1));
    }
  }

  // -------------------------------------------------------------------------
  // View changes

  stopMotion() {
    cancelAnimationFrame(this.animation);
    this.animation = 0;
    this.inertia = null;
  }

  setView(view) {
    this.view = {
      lon: normalizeLon(view.lon ?? this.view.lon),
      lat: clamp(view.lat ?? this.view.lat, -MAX_LAT, MAX_LAT),
      zoom: clamp(view.zoom ?? this.view.zoom, MIN_ZOOM, MAX_ZOOM),
    };
    this.requestRender();
  }

  /** Fly to { lon, lat, zoom }. */
  flyTo(target, { animate = true, duration = 750 } = {}) {
    this.stopMotion();
    if (!animate) {
      this.setView(target);
      return;
    }
    const from = { ...this.view };
    const to = { lon: target.lon ?? from.lon, lat: target.lat ?? from.lat, zoom: clamp(target.zoom ?? from.zoom, MIN_ZOOM, MAX_ZOOM) };
    const dLon = lonDelta(from.lon, to.lon);
    // Pull back a little mid-flight on long trips, so it reads as travelling over the globe.
    const trip = centralAngle([from.lon, from.lat], [to.lon, to.lat]);
    const hop = Math.min(1, trip / 1.2) * 0.45;
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      const logZoom = Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * e;
      this.setView({
        lon: from.lon + dLon * e,
        lat: from.lat + (to.lat - from.lat) * e,
        zoom: Math.exp(logZoom) * (1 - hop * Math.sin(Math.PI * e)),
      });
      this.animation = t < 1 ? requestAnimationFrame(step) : 0;
    };
    this.animation = requestAnimationFrame(step);
  }

  /** Centre on a lon/lat with an angular radius (radians) in view. */
  fitView({ lon, lat, radius }, { animate = true, padding = 0.15 } = {}) {
    this.flyTo({ lon, lat, zoom: this.zoomForRadius(radius, padding) }, { animate });
  }

  fitFeature(id, options = {}) {
    const f = this.byId.get(id);
    if (!f) return;
    const [lon, lat] = f.bounds.center;
    this.fitView({ lon, lat, radius: Math.max(f.bounds.radius, 0.07) }, { padding: 0.9, ...options });
  }

  /** Is the whole feature on the visible side and inside the free area? */
  isFeatureVisible(id) {
    const f = this.byId.get(id);
    if (!f) return false;
    const { w, h, top, bottom, r } = this.geometry();
    const p = this.screenOf(f.bounds.center);
    if (!p) return false;
    const fromCentre = centralAngle([this.view.lon, this.view.lat], f.bounds.center);
    const sr = r * f.bounds.radius;
    return fromCentre + f.bounds.radius < 1.35 && p[0] - sr >= 0 && p[0] + sr <= w && p[1] - sr >= top && p[1] + sr <= h - bottom;
  }

  /** Back to the whole-globe zoom, keeping the current centre. */
  resetView({ animate = true } = {}) {
    this.flyTo({ zoom: this.homeZoom() }, { animate });
  }

  zoomBy(factor) {
    const { ox, oy } = this.geometry();
    this.stopMotion();
    this.zoomAt(ox, oy, factor);
  }

  /** Spin the globe as if the surface under the finger moved by (dx, dy) px. */
  rotateBy(dx, dy) {
    const { r } = this.geometry();
    // A degree of longitude gets narrower away from the equator; scale so the ground stays under the finger.
    const lonScale = Math.max(Math.cos(this.view.lat / RAD), 0.25);
    this.setView({ lon: this.view.lon - ((dx / r) * RAD) / lonScale, lat: this.view.lat + (dy / r) * RAD });
  }

  /** Zoom by a factor while keeping the place under (px, py) where it is. */
  zoomAt(px, py, factor) {
    const anchor = this.lonLatAt(px, py);
    this.setView({ zoom: this.view.zoom * factor });
    if (!anchor) return;
    for (let i = 0; i < 2; i++) {
      const p = this.screenOf(anchor);
      if (!p) break;
      this.rotateBy(px - p[0], py - p[1]);
    }
  }

  startSpin() {
    let last = performance.now();
    const step = (now) => {
      const dt = Math.min(now - last, 100);
      last = now;
      // Only redraw while the globe is on screen.
      if (this.svg.getClientRects().length) this.setView({ lon: this.view.lon + (SPIN_DEG_PER_S * dt) / 1000 });
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  startInertia(vx, vy) {
    let last = performance.now();
    this.inertia = { vx, vy };
    const step = (now) => {
      if (!this.inertia) return;
      const dt = Math.min(now - last, 50);
      last = now;
      const decay = Math.exp(-dt / INERTIA_DECAY_MS);
      this.inertia.vx *= decay;
      this.inertia.vy *= decay;
      this.rotateBy(this.inertia.vx * dt, this.inertia.vy * dt);
      if (Math.hypot(this.inertia.vx, this.inertia.vy) > 0.02) this.animation = requestAnimationFrame(step);
      else this.inertia = null;
    };
    this.animation = requestAnimationFrame(step);
  }

  // -------------------------------------------------------------------------
  // Input

  bindEvents() {
    const svg = this.svg;
    const local = (e) => {
      const { rect } = this.geometry();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top, t: performance.now() };
    };

    svg.addEventListener('pointerdown', (e) => {
      this.stopMotion();
      svg.setPointerCapture(e.pointerId);
      const p = local(e);
      this.pointers.set(e.pointerId, p);
      if (this.pointers.size === 1) {
        this.tap = { ...p, clientX: e.clientX, clientY: e.clientY, moved: false };
        this.velocity = { vx: 0, vy: 0 };
      } else if (this.pointers.size === 2) {
        this.tap = null;
        const [a, b] = [...this.pointers.values()];
        this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      }
    });

    svg.addEventListener('pointermove', (e) => {
      const prev = this.pointers.get(e.pointerId);
      if (!prev) return;
      const p = local(e);
      this.pointers.set(e.pointerId, p);
      if (this.pointers.size === 1) {
        if (this.tap && !this.tap.moved) {
          if (Math.hypot(p.x - this.tap.x, p.y - this.tap.y) <= TAP_SLOP_PX) return;
          this.tap.moved = true;
        }
        const dx = p.x - prev.x;
        const dy = p.y - prev.y;
        this.rotateBy(dx, dy);
        const dt = Math.max(p.t - prev.t, 8);
        // Smoothed release velocity (px/ms) for the inertia spin, capped so a flick can't fling the globe around.
        const cap = (v) => clamp(v, -MAX_FLICK_PX_PER_MS, MAX_FLICK_PX_PER_MS);
        this.velocity = { vx: cap(this.velocity.vx * 0.6 + (dx / dt) * 0.4), vy: cap(this.velocity.vy * 0.6 + (dy / dt) * 0.4) };
      } else if (this.pointers.size === 2 && this.pinch) {
        const [a, b] = [...this.pointers.values()];
        const dist = Math.max(Math.hypot(a.x - b.x, a.y - b.y), 1);
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        this.zoomAt(this.pinch.mid.x, this.pinch.mid.y, dist / this.pinch.dist);
        this.rotateBy(mid.x - this.pinch.mid.x, mid.y - this.pinch.mid.y);
        this.pinch = { dist, mid };
      }
    });

    const end = (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const wasSingle = this.pointers.size === 1;
      this.pointers.delete(e.pointerId);
      if (wasSingle && e.type === 'pointerup') {
        if (this.tap && !this.tap.moved && performance.now() - this.tap.t < TAP_MAX_MS) this.handleTap(this.tap);
        else if (this.tap?.moved && performance.now() - p.t < 80) this.startInertia(this.velocity.vx, this.velocity.vy);
      }
      if (this.pointers.size < 2) this.pinch = null;
      if (this.pointers.size === 1) {
        // Carry on spinning with the remaining finger after a pinch, without a jump.
        const [id, q] = [...this.pointers.entries()][0];
        this.pointers.set(id, { ...q, t: performance.now() });
        this.tap = { moved: true };
        this.velocity = { vx: 0, vy: 0 };
      } else if (this.pointers.size === 0) {
        this.tap = null;
      }
    };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', end);

    svg.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.stopMotion();
        const { rect } = this.geometry();
        const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
        this.zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-delta * 0.0018));
      },
      { passive: false },
    );
  }

  handleTap(tap) {
    if (!this.onTap) return;
    const hit = document.elementFromPoint(tap.clientX, tap.clientY)?.closest?.('[data-id]');
    const featureId = hit && this.svg.contains(hit) ? hit.getAttribute('data-id') : null;
    this.onTap({ featureId, lonLat: this.lonLatAt(tap.x, tap.y), client: [tap.clientX, tap.clientY] });
  }

  // -------------------------------------------------------------------------
  // Feature states and overlay

  /** Set a visual state on a feature: '', 'learned', 'found', 'wrong', 'target', 'muted', 'selected'. */
  setState(id, state) {
    const f = this.byId.get(id);
    for (const el of f ? [f.path, f.dot].filter(Boolean) : []) {
      if (state) el.dataset.state = state;
      else delete el.dataset.state;
    }
  }

  /** Play a one-off effect on a feature: 'pop' (right answer) or 'shake' (wrong one). */
  animateFeature(id, effect) {
    const f = this.byId.get(id);
    for (const el of f ? [f.path, f.dot].filter(Boolean) : []) {
      el.parentNode.append(el); // draw on top of its neighbours while it moves
      el.classList.remove('pop', 'shake');
      void el.getBoundingClientRect(); // restart the animation if it is already running
      el.classList.add(effect);
      // A timer rather than animationend: with reduced motion the animation never runs.
      setTimeout(() => el.classList.remove(effect), 700);
    }
  }

  setTint(id, tint) {
    const f = this.byId.get(id);
    for (const el of f ? [f.path, f.dot].filter(Boolean) : []) {
      if (tint) el.dataset.tint = tint;
      else delete el.dataset.tint;
    }
  }

  clearStates() {
    for (const f of this.features) for (const el of [f.path, f.dot].filter(Boolean)) delete el.dataset.state;
  }

  featureIds() {
    return this.features.map((f) => f.id);
  }

  clearOverlay() {
    this.overlay.replaceChildren();
    this.pins = [];
    this.lines = [];
  }

  /** Draw a pin at lon/lat. kind: 'target' | 'guess'. Returns the lon/lat. */
  addPin(lonLat, kind) {
    const halo = svgEl('circle', { r: 14, class: `pin-halo pin-${kind}` });
    const dot = svgEl('circle', { r: 6, class: `pin pin-${kind}` });
    this.overlay.append(halo, dot);
    this.pins.push({ lonLat, els: [halo, dot] });
    this.requestRender();
    return lonLat;
  }

  /** Great-circle line between two lon/lats. */
  addLine(a, b) {
    const el = svgEl('path', { class: 'guess-line' });
    this.overlay.prepend(el);
    this.lines.push({ el, vecs: greatCircleVectors(a, b) });
    this.requestRender();
  }

  /** Fly to show every lon/lat in the list. */
  fitPoints(points) {
    const [a, b = a] = points;
    const [lon, lat] = midpoint(a, b);
    this.fitView({ lon, lat, radius: Math.max(centralAngle(a, b) / 2, 0.05) }, { padding: 0.6 });
  }
}
