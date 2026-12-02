// Shared UI primitives: toasts, modals, avatar markup.
import { h, html, esc, raw } from '../utils/dom.js';
import { sound } from '../services/sound.js';

export function toast(message, { type = '', icon = '', ms = 3800, action = null } = {}) {
  const root = document.getElementById('toasts');
  const el = h('div', { class: `toast ${type}` }, icon ? h('span', { class: 't-ico' }, icon) : null, h('div', { class: 'grow' }, message));
  if (action) el.appendChild(h('button', { class: 'btn btn-sm btn-primary', onclick: () => { action.fn(); el.remove(); } }, action.label));
  root.appendChild(el);
  setTimeout(() => el.remove(), ms);
  while (root.children.length > 4) root.firstChild.remove();
  return el;
}

export function openModal(content, { wide = false, onClose = null, dismissible = true } = {}) {
  const root = document.getElementById('modal-root');
  const backdrop = h('div', { class: 'modal-backdrop', role: 'dialog', 'aria-modal': 'true' });
  const box = h('div', { class: 'modal' + (wide ? ' wide' : '') });
  const close = () => {
    backdrop.remove();
    if (!root.children.length) document.body.classList.remove('modal-open');
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const onKey = (e) => { if (e.key === 'Escape' && dismissible) close(); };
  if (dismissible) box.appendChild(h('button', { class: 'btn btn-icon btn-sm close', 'aria-label': 'Close', onclick: close }, '✕'));
  if (typeof content === 'string') box.appendChild(document.createTextNode(content));
  else if (content?.s !== undefined) box.insertAdjacentHTML('beforeend', content.s);
  else box.appendChild(content);
  backdrop.appendChild(box);
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop && dismissible) close(); });
  document.addEventListener('keydown', onKey);
  root.appendChild(backdrop);
  document.body.classList.add('modal-open');
  const focus = box.querySelector('input,button.btn-primary,button');
  focus?.focus();
  return { el: box, close };
}

export function confirmDialog(title, text, okLabel = 'Confirm', danger = false) {
  return new Promise((resolve) => {
    let done = false;
    const m = openModal(html`<h2>${title}</h2><p class="muted">${text}</p>
      <div class="row" style="justify-content:flex-end;margin-top:14px">
        <button class="btn" data-r="0">Cancel</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-r="1">${okLabel}</button></div>`,
    { onClose: () => { if (!done) resolve(false); } });
    m.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-r]');
      if (b) { done = true; resolve(b.dataset.r === '1'); m.close(); }
    });
  });
}

export const avatarHTML = (emoji, { size = '', status = null } = {}) =>
  html`<span class="avatar ${size}">${emoji || '🦊'}${status ? raw(`<i class="status ${esc(status)}"></i>`) : ''}</span>`;

export function unlockToast(a) {
  sound.achievement();
  toast(h('div', {}, h('b', {}, 'Achievement unlocked!'), h('br'), `${a.icon} ${a.name} (+${a.xp} XP)`), { type: 'ach', icon: '🏅', ms: 5000 });
}

export function btnBusy(btn, on) {
  btn.disabled = on;
  btn.dataset.label = btn.dataset.label || btn.textContent;
  btn.textContent = on ? '…' : btn.dataset.label;
}
