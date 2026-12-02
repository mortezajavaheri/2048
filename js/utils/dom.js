// Tiny DOM helpers. All dynamic text is escaped by default.
class Safe {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"'`]/g, (c) => ESC[c]);
export const raw = (s) => new Safe(String(s));

function render(v) {
  if (v instanceof Safe) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  if (v === null || v === undefined || v === false) return '';
  return esc(v);
}

/** Tagged template: interpolated values are HTML-escaped unless they came from html`` / raw(). */
export function html(strings, ...vals) {
  let out = strings[0];
  vals.forEach((v, i) => { out += render(v) + strings[i + 1]; });
  return new Safe(out);
}

export function setHTML(el, safe) {
  el.innerHTML = safe instanceof Safe ? safe.s : esc(safe);
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Create an element. Children that are strings become text nodes (never HTML). */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = (c) => {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) c.forEach(add);
    else if (c instanceof Node) el.appendChild(c);
    else el.appendChild(document.createTextNode(String(c)));
  };
  kids.forEach(add);
  return el;
}

export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

/** Delegated click handling via data-action attributes. */
export function onAction(root, handlers) {
  const fn = (e) => {
    const t = e.target.closest('[data-action]');
    if (!t || !root.contains(t)) return;
    const name = t.dataset.action;
    if (handlers[name]) { e.preventDefault(); handlers[name](t, e); }
  };
  root.addEventListener('click', fn);
  return () => root.removeEventListener('click', fn);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function throttleTrailing(fn, ms) {
  let last = 0; let timer = null; let pending = null;
  const run = () => { last = Date.now(); timer = null; const a = pending; pending = null; fn(...a); };
  const t = (...a) => {
    pending = a;
    const wait = ms - (Date.now() - last);
    if (wait <= 0) { if (timer) clearTimeout(timer); run(); } else if (!timer) timer = setTimeout(run, wait);
  };
  t.flush = () => { if (timer) { clearTimeout(timer); run(); } };
  t.cancel = () => { if (timer) clearTimeout(timer); timer = null; pending = null; };
  return t;
}
