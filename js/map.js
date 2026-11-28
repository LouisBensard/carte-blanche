// Interactive SVG map: draws features, handles pan / pinch / wheel zoom, reports taps.

import { createProjection } from './projection.js';
import { emptyBBox, graticulePath, projectBBox, projectFeature, unionBBox } from './geo.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const TAP_SLOP_PX = 8;
const TAP_MAX_MS = 600;
const MAX_ZOOM = 60;
const DOT_RADIUS_PX = 5;
/** Features smaller than this share of the map width also get a round tap target. */
const SMALL_FEATURE_RATIO = 0.006;

function svgEl(name, attrs = {}) {
  const el = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

export class MapView {
  /**
   * @param {HTMLElement} host
   * @param {{ interactive?: boolean, onTap?: (hit: { featureId: string | null, lonLat: [number, number] }) => void }} options
   */
  constructor(host, options = {}) {
    this.host = host;
    this.onTap = options.onTap ?? null;
    const interactive = options.interactive ?? true;
    this.svg = svgEl('svg', { class: interactive ? 'map-svg' : 'map-svg is-static', role: 'img', 'aria-label': 'Map' });
    this.graticule = svgEl('path', { class: 'graticule' });
    this.insetLayer = svgEl('g', { class: 'insets' });
    this.landLayer = svgEl('g', { class: 'land' });
    this.dotLayer = svgEl('g', { class: 'dots' });
    this.overlay = svgEl('g', { class: 'overlay' });
    this.svg.append(this.graticule, this.insetLayer, this.landLayer, this.dotLayer, this.overlay);
    host.append(this.svg);

    this.elementsById = new Map();
    this.featureBBox = new Map();
    this.view = { cx: 0, cy: 0, k: 1 };
    this.mapBBox = [-1, -1, 1, 1];
    this.pointers = new Map();
    this.animation = null;
    this.pendingFit = null;
    this.lastWidth = 0;

    if (interactive) this.bindEvents();
    this.resizeObserver = new ResizeObserver(() => this.onResize());
    this.resizeObserver.observe(host);
  }

  /** Apply a fit that was waiting for a real size, otherwise keep the same horizontal extent visible. */
  onResize() {
    const { w, h } = this.size();
    if (w < 10 || h < 10) return;
    if (this.pendingFit) {
      const { bbox, options } = this.pendingFit;
      this.pendingFit = null;
      this.fitBounds(bbox, { ...options, animate: false });
      return;
    }
    if (this.lastWidth) this.view = this.clampView({ ...this.view, k: (this.view.k * this.lastWidth) / w });
    this.lastWidth = w;
    this.applyView();
  }

  /** Units per pixel that shows the whole map. */
  wholeMapK() {
    const { w, h } = this.size();
    const [x0, y0, x1, y1] = this.mapBBox;
    return Math.max((x1 - x0) / w, (y1 - y0) / h) * 1.08;
  }

  /** Draw a map. mapData: { projection, center?, insets?, features }. */
  setMap(mapData, { wrapFrom, graticule = false } = {}) {
    const spec = { type: mapData.projection, center: mapData.center, wrapFrom: wrapFrom ?? (mapData.projection === 'naturalEarth' ? -169 : null) };
    this.projection = createProjection(spec);
    this.landLayer.replaceChildren();
    this.dotLayer.replaceChildren();
    this.insetLayer.replaceChildren();
    this.overlay.replaceChildren();
    this.elementsById.clear();
    this.featureBBox.clear();

    let total = emptyBBox();
    const projected = mapData.features.map((f) => {
      const { d, bbox } = projectFeature(f.rings, this.projection);
      total = unionBBox(total, bbox);
      return { f, d, bbox };
    });
    this.mapBBox = total;
    const mapWidth = total[2] - total[0];

    for (const { f, d, bbox } of projected) {
      const path = svgEl('path', { d, 'data-id': f.id, class: 'feature' });
      this.landLayer.append(path);
      const els = [path];
      const size = Math.max(bbox[2] - bbox[0], bbox[3] - bbox[1]);
      if (size < mapWidth * SMALL_FEATURE_RATIO) {
        const dot = svgEl('circle', { cx: (bbox[0] + bbox[2]) / 2, cy: (bbox[1] + bbox[3]) / 2, r: 1, 'data-id': f.id, class: 'feature dot' });
        this.dotLayer.append(dot);
        els.push(dot);
      }
      this.elementsById.set(f.id, els);
      this.featureBBox.set(f.id, bbox);
    }

    for (const inset of mapData.insets ?? []) {
      const [x0, y0, x1, y1] = projectBBox(inset.box, this.projection);
      this.insetLayer.append(svgEl('rect', { x: x0, y: y0, width: x1 - x0, height: y1 - y0, rx: 0.6, class: 'inset-box' }));
    }

    this.graticule.setAttribute('d', graticule ? graticulePath(this.projection) : '');
    this.fitBounds(total, { padding: 0.04, animate: false });
  }

  /** Bounds of a lon/lat box in map units. */
  projectLonLatBox(box) {
    return projectBBox(box, { projectRaw: (lon, lat) => this.projection.project(lon, lat) });
  }

  size() {
    const rect = this.svg.getBoundingClientRect();
    return { w: Math.max(rect.width, 1), h: Math.max(rect.height, 1), rect };
  }

  /** Zoom so that bbox [x0, y0, x1, y1] (map units) fits. */
  fitBounds(bbox, options = {}) {
    const { padding = 0.08, animate = true, minSpan = 0 } = options;
    const { w, h } = this.size();
    if (w < 10 || h < 10) {
      // Not laid out yet (hidden or zero-size): fit once the resize observer sees a real size.
      this.pendingFit = { bbox, options };
      return;
    }
    this.pendingFit = null;
    this.lastWidth = w;
    const bw = Math.max(bbox[2] - bbox[0], minSpan);
    const bh = Math.max(bbox[3] - bbox[1], minSpan);
    const k = Math.max(bw / w, bh / h) * (1 + padding * 2);
    const target = { cx: (bbox[0] + bbox[2]) / 2, cy: (bbox[1] + bbox[3]) / 2, k };
    if (animate) this.animateTo(target);
    else this.setView(target);
  }

  fitFeature(id, options = {}) {
    const bbox = this.featureBBox.get(id);
    if (bbox) this.fitBounds(bbox, { padding: 0.6, minSpan: (this.mapBBox[2] - this.mapBBox[0]) * 0.08, ...options });
  }

  isFeatureVisible(id) {
    const b = this.featureBBox.get(id);
    if (!b) return false;
    const { w, h } = this.size();
    const { cx, cy, k } = this.view;
    const vx0 = cx - (w * k) / 2;
    const vy0 = cy - (h * k) / 2;
    const vx1 = cx + (w * k) / 2;
    const vy1 = cy + (h * k) / 2;
    return b[0] >= vx0 && b[2] <= vx1 && b[1] >= vy0 && b[3] <= vy1;
  }

  resetView({ animate = true } = {}) {
    this.fitBounds(this.mapBBox, { padding: 0.04, animate });
  }

  zoomBy(factor) {
    const { w, h } = this.size();
    this.zoomAt(w / 2, h / 2, factor);
  }

  clampView(view) {
    const whole = this.wholeMapK();
    const k = Math.min(Math.max(view.k, whole / MAX_ZOOM), whole * 1.6);
    const [x0, y0, x1, y1] = this.mapBBox;
    return { k, cx: Math.min(Math.max(view.cx, x0), x1), cy: Math.min(Math.max(view.cy, y0), y1) };
  }

  setView(view) {
    this.view = this.clampView(view);
    this.applyView();
  }

  applyView() {
    if (!this.projection) return;
    const { w, h } = this.size();
    const { cx, cy, k } = this.view;
    this.svg.setAttribute('viewBox', `${cx - (w * k) / 2} ${cy - (h * k) / 2} ${w * k} ${h * k}`);
    const r = DOT_RADIUS_PX * k;
    for (const dot of this.dotLayer.children) dot.setAttribute('r', r);
    for (const el of this.overlay.querySelectorAll('[data-px]')) el.setAttribute('r', Number(el.dataset.px) * k);
    this.svg.style.setProperty('--k', k);
  }

  animateTo(target, duration = 550) {
    cancelAnimationFrame(this.animation);
    const from = { ...this.view };
    const to = this.clampView(target);
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      this.view = {
        cx: from.cx + (to.cx - from.cx) * e,
        cy: from.cy + (to.cy - from.cy) * e,
        k: Math.exp(Math.log(from.k) + (Math.log(to.k) - Math.log(from.k)) * e),
      };
      this.applyView();
      if (t < 1) this.animation = requestAnimationFrame(step);
    };
    this.animation = requestAnimationFrame(step);
  }

  /** Map units under a point given in px relative to the svg's top-left corner. */
  toMap(px, py) {
    const { w, h } = this.size();
    const { cx, cy, k } = this.view;
    return [cx + (px - w / 2) * k, cy + (py - h / 2) * k];
  }

  zoomAt(px, py, factor) {
    cancelAnimationFrame(this.animation);
    const { w, h } = this.size();
    const [mx, my] = this.toMap(px, py);
    const k = this.clampView({ ...this.view, k: this.view.k / factor }).k;
    this.setView({ k, cx: mx - (px - w / 2) * k, cy: my - (py - h / 2) * k });
  }

  bindEvents() {
    const svg = this.svg;
    svg.addEventListener('pointerdown', (e) => {
      cancelAnimationFrame(this.animation);
      svg.setPointerCapture(e.pointerId);
      const { rect } = this.size();
      const p = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      this.pointers.set(e.pointerId, p);
      if (this.pointers.size === 1) {
        this.tap = { x: p.x, y: p.y, clientX: e.clientX, clientY: e.clientY, t: performance.now(), moved: false };
        this.drag = { ...p, view: { ...this.view } };
      } else if (this.pointers.size === 2) {
        this.tap = null;
        const [a, b] = [...this.pointers.values()];
        this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, view: { ...this.view } };
      }
    });

    svg.addEventListener('pointermove', (e) => {
      if (!this.pointers.has(e.pointerId)) return;
      const { rect, w, h } = this.size();
      const p = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      this.pointers.set(e.pointerId, p);
      if (this.pointers.size === 1 && this.drag) {
        const dx = p.x - this.drag.x;
        const dy = p.y - this.drag.y;
        if (this.tap && Math.hypot(dx, dy) > TAP_SLOP_PX) this.tap.moved = true;
        if (!this.tap || this.tap.moved) {
          const v = this.drag.view;
          this.setView({ k: v.k, cx: v.cx - dx * v.k, cy: v.cy - dy * v.k });
        }
      } else if (this.pointers.size === 2 && this.pinch) {
        const [a, b] = [...this.pointers.values()];
        const dist = Math.max(Math.hypot(a.x - b.x, a.y - b.y), 1);
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const s = this.pinch;
        const k = this.clampView({ ...s.view, k: (s.view.k * s.dist) / dist }).k;
        const mx = s.view.cx + (s.mid.x - w / 2) * s.view.k;
        const my = s.view.cy + (s.mid.y - h / 2) * s.view.k;
        this.setView({ k, cx: mx - (mid.x - w / 2) * k, cy: my - (mid.y - h / 2) * k });
      }
    });

    const end = (e) => {
      if (!this.pointers.has(e.pointerId)) return;
      const wasSingle = this.pointers.size === 1;
      this.pointers.delete(e.pointerId);
      if (e.type === 'pointerup' && wasSingle && this.tap && !this.tap.moved && performance.now() - this.tap.t < TAP_MAX_MS) {
        this.handleTap(this.tap);
      }
      if (this.pointers.size < 2) this.pinch = null;
      if (this.pointers.size === 1) {
        // Continue dragging with the remaining finger after a pinch.
        const [p] = [...this.pointers.values()];
        this.drag = { ...p, view: { ...this.view } };
        this.tap = null;
      } else if (this.pointers.size === 0) {
        this.drag = null;
        this.tap = null;
      }
    };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', end);

    svg.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const { rect } = this.size();
        const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
        this.zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-delta * 0.0018));
      },
      { passive: false },
    );
  }

  handleTap(tap) {
    if (!this.onTap || !this.projection) return;
    const hit = document.elementFromPoint(tap.clientX, tap.clientY)?.closest?.('[data-id]');
    const featureId = hit && this.svg.contains(hit) ? hit.getAttribute('data-id') : null;
    const [mx, my] = this.toMap(tap.x, tap.y);
    this.onTap({ featureId, lonLat: this.projection.invert(mx, my) });
  }

  /** Set a visual state on a feature: '', 'learned', 'found', 'wrong', 'target', 'muted', 'selected'. */
  setState(id, state) {
    for (const el of this.elementsById.get(id) ?? []) {
      if (state) el.dataset.state = state;
      else delete el.dataset.state;
    }
  }

  setTint(id, tint) {
    for (const el of this.elementsById.get(id) ?? []) {
      if (tint) el.dataset.tint = tint;
      else delete el.dataset.tint;
    }
  }

  clearStates() {
    for (const els of this.elementsById.values()) for (const el of els) delete el.dataset.state;
  }

  featureIds() {
    return [...this.elementsById.keys()];
  }

  clearOverlay() {
    this.overlay.replaceChildren();
  }

  /** Draw a pin at lon/lat. kind: 'target' | 'guess'. */
  addPin(lonLat, kind) {
    const [x, y] = this.projection.project(lonLat[0], lonLat[1]);
    const ring = svgEl('circle', { cx: x, cy: y, r: 1, 'data-px': 14, class: `pin-halo pin-${kind}` });
    const dot = svgEl('circle', { cx: x, cy: y, r: 1, 'data-px': 6, class: `pin pin-${kind}` });
    this.overlay.append(ring, dot);
    this.applyView();
    return [x, y];
  }

  addLine(a, b) {
    const line = svgEl('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: 'guess-line' });
    this.overlay.prepend(line);
  }

  /** Zoom out enough to show both points (map units). */
  fitPoints(points) {
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const span = (this.mapBBox[2] - this.mapBBox[0]) * 0.06;
    this.fitBounds([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], { padding: 0.25, minSpan: span });
  }
}
