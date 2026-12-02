// Sign in / register dialog (username + password only).
import { html, onAction } from '../utils/dom.js';
import { openModal, toast } from './ui.js';
import { signIn, signUp, validateSignup, usernameAvailable } from '../services/auth.js';
import { isOnlineConfigured } from '../config.js';

export function openAuthModal(tab = 'login') {
  if (!isOnlineConfigured()) {
    toast('Online Arena is not configured yet. Personal Mode works fully offline.', { icon: 'ℹ️' });
    return null;
  }
  const m = openModal(html`<div></div>`);
  const box = m.el;
  const render = (t) => {
    box.querySelector('.auth-body')?.remove();
    const body = document.createElement('div');
    body.className = 'auth-body';
    body.innerHTML = html`
      <h2 class="grad-text">${t === 'login' ? 'Welcome back' : 'Join the Arena'}</h2>
      <div class="tabs">
        <button class="tab ${t === 'login' ? 'active' : ''}" data-action="tab" data-t="login">Sign in</button>
        <button class="tab ${t === 'register' ? 'active' : ''}" data-action="tab" data-t="register">Create account</button>
      </div>
      <form novalidate autocomplete="on">
        <div class="field"><label for="a-user">Username</label><input class="input" id="a-user" name="username" maxlength="20" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="letters, digits, _"><div class="err" data-err="username"></div></div>
        ${t === 'register' ? html`<div class="field"><label for="a-disp">Display name (optional)</label><input class="input" id="a-disp" name="display" maxlength="30" autocomplete="nickname"></div>` : ''}
        <div class="field"><label for="a-pass">Password</label><input class="input" id="a-pass" name="password" type="password" autocomplete="${t === 'login' ? 'current-password' : 'new-password'}">
          ${t === 'register' ? html`<div class="muted" style="font-size:.75rem">8+ characters with a letter and a digit. There is no password recovery, so remember it!</div>` : ''}</div>
        <div class="err" data-err="form" style="margin-bottom:8px"></div>
        <button class="btn btn-primary" style="width:100%" type="submit">${t === 'login' ? 'Sign in' : 'Create account & play'}</button>
      </form>
      <p class="center muted" style="font-size:.8rem;margin-top:12px">No email needed. Personal Mode works without any account.</p>`.s;
    box.appendChild(body);
    const form = body.querySelector('form');
    const err = (k, msg) => { const e = body.querySelector(`[data-err="${k}"]`); if (e) e.textContent = msg || ''; };
    onAction(body, { tab: (el) => render(el.dataset.t) });
    const u = form.elements.username;
    if (t === 'register') u.addEventListener('blur', async () => {
      err('username', '');
      if (u.value && !(await usernameAvailable(u.value))) err('username', 'Username is invalid or already taken.');
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err('form', '');
      const f = Object.fromEntries(new FormData(form));
      const btn = form.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        if (t === 'login') { await signIn(f.username, f.password); toast('Signed in. Welcome back!', { type: 'ok', icon: '🎉' }); }
        else {
          const bad = validateSignup({ password: f.password, username: f.username, displayName: f.display });
          if (bad) throw new Error(bad);
          await signUp({ password: f.password, username: f.username, displayName: f.display });
          toast('Account created. Welcome to the Arena!', { type: 'ok', icon: '🎉' });
        }
        m.close();
      } catch (ex) { err('form', ex.message); btn.disabled = false; }
    });
  };
  render(tab);
  return m;
}
