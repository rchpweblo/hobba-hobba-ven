// ═══════════════════════════════════════════════════════════
// Bizarre Bazaar fork: creating a channel from a popout.
//
// The sidebar had a whole "Create Channel" section under "Join a Channel",
// and the + beside the Channels heading (the Chrome Layout plugin's, or the
// one added here for the other layouts) only scrolled to it. Now the + opens
// the same form in a popout, and the sidebar section is gone.
//
// The form itself is Haven's own (#create-section-body in app.html), moved
// into the popout, so everything that fills it in or reads it (templates,
// the Temporary box, More options, the Create button) works as before.
// Whether someone may create channels is still shown by Haven on
// #admin-controls; the + follows it.
//
// Chrome Layout's own + menu (Join, Create, Temporary channel) still never
// showed on the user's screen after two fixes to the plugin: it is drawn
// inside the Channels heading, where the sidebar's panes clip or cover it.
// Its + now opens the same three choices in a menu drawn here, fixed on top
// of the page under the button, so nothing in the sidebar can hide it.
//
// The Voice Channels + on the right (app-bazaar-voice-channels.js) opens the
// popout as "Create Voice Channel": the Voice box is ticked and cannot be
// unticked, by hand or by a template, until it is opened the usual way again.
// ═══════════════════════════════════════════════════════════

const CSS = `
#admin-controls { display: none !important; }
#bz-create-channel-btn { display: none; font-size: 0.95rem; padding: 0 6px; opacity: 0.7; position: relative; z-index: 2; line-height: 1; }
#bz-create-channel-btn:hover { opacity: 1; color: var(--accent); }
body:has(#admin-controls[style*="block"]) #bz-create-channel-btn { display: inline-flex; align-items: center; }
html[data-chrome-layout="1"] #bz-create-channel-btn { display: none !important; }
#bz-create-channel-modal .modal { width: min(24rem, calc(100vw - 2rem)); max-height: calc(100vh - 4rem); overflow-y: auto; }
#bz-create-channel-modal .bz-cc-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 0.75rem; }
#bz-create-channel-modal .bz-cc-head h3 { margin: 0; }
#bz-create-channel-modal #create-section-body { display: block !important; max-height: none !important; overflow: visible !important; opacity: 1 !important; }
#bz-channel-actions { position: fixed; z-index: 10000; min-width: 11.5rem; padding: 0.25rem; background: var(--bg-card, var(--bg-secondary));
  border: 1px solid var(--border); border-radius: 0.5rem; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.3); }
#bz-channel-actions button { display: block; width: 100%; text-align: left; background: transparent; border: 0; border-radius: 0.375rem;
  color: var(--text-primary); cursor: pointer; font: inherit; font-size: 0.8125rem; padding: 0.4rem 0.55rem; }
#bz-channel-actions button:hover, #bz-channel-actions button:focus-visible { background: var(--bg-hover); outline: none; }
`;

export default {

_bazaarSetupCreateChannel() {
  this._bzWireChannelActions();
  if (document.getElementById('bz-create-channel-style')) return;
  const style = document.createElement('style');
  style.id = 'bz-create-channel-style';
  style.textContent = CSS;
  document.head.appendChild(style);

  const form = document.getElementById('create-section-body');
  if (!form) return;
  const say = (key, english) => { const v = t(key); return v && v !== key ? v : english; };
  const title = say('app.sidebar.create_channel', 'Create Channel');

  // The popout, holding Haven's form.
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'bz-create-channel-modal';
  overlay.style.display = 'none';
  overlay.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="bz-cc-title">
    <div class="bz-cc-head"><h3 id="bz-cc-title"></h3><button type="button" class="icon-btn small" id="bz-cc-close">&times;</button></div>
  </div>`;
  overlay.querySelector('#bz-cc-title').textContent = title;
  overlay.querySelector('#bz-cc-close').title = say('app.theme.close', 'Close');
  form.classList.remove('collapsed');
  form.style.display = '';
  overlay.querySelector('.modal').appendChild(form);
  document.body.appendChild(overlay);

  overlay.addEventListener('mousedown', (e) => { overlay._bzDownOnBack = e.target === overlay; });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay && overlay._bzDownOnBack) this._bzCloseCreateChannel();
  });
  overlay.querySelector('#bz-cc-close').addEventListener('click', () => this._bzCloseCreateChannel());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && overlay.style.display !== 'none') this._bzCloseCreateChannel();
  });
  // Haven's Create button clears the name once the channel is asked for;
  // that is when the popout closes. With no name it stays open. The name is
  // read on the way down (capture, on the popout), before Haven's handler.
  const nameInput = document.getElementById('new-channel-name');
  const createBtn = document.getElementById('create-channel-btn');
  overlay.querySelector('.modal').addEventListener('click', (e) => {
    if (createBtn && e.target === createBtn) this._bzHoldVoice();
    if (!createBtn || e.target !== createBtn || !nameInput || !nameInput.value.trim()) return;
    setTimeout(() => { if (!nameInput.value.trim()) this._bzCloseCreateChannel(); }, 0);
  }, true);

  // Enter in the name box presses Create; a template can untick Voice.
  nameInput?.addEventListener('keydown', (e) => { if (e.key === 'Enter') this._bzHoldVoice(); }, true);
  document.getElementById('new-channel-template')?.addEventListener('change', () => setTimeout(() => this._bzHoldVoice(), 0));

  // The + beside the Channels heading, for layouts without one of their own.
  const heading = document.getElementById('channels-toggle');
  if (heading && !document.getElementById('bz-create-channel-btn')) {
    const plus = document.createElement('button');
    plus.type = 'button';
    plus.id = 'bz-create-channel-btn';
    plus.className = 'icon-btn small';
    plus.textContent = '+';
    plus.title = title;
    plus.setAttribute('aria-label', title);
    plus.addEventListener('click', (e) => {
      e.stopPropagation();   // not a click on the heading, which folds the list
      this._bzOpenCreateChannel();
    });
    const before = document.getElementById('sub-channel-panel-btn');
    heading.insertBefore(plus, before || null);
  }
},

// Opens the popout; `temporary` ticks the Temporary box, `voice` makes it
// a voice channel's form.
_bzOpenCreateChannel({ temporary = false, voice = false } = {}) {
  const overlay = document.getElementById('bz-create-channel-modal');
  if (!overlay) return false;
  const tmp = document.getElementById('new-channel-temporary');
  if (tmp && tmp.checked !== temporary) {
    tmp.checked = temporary;
    tmp.dispatchEvent(new Event('change'));
  }
  const vbox = document.getElementById('new-channel-voice');
  if (vbox && this._bzCreatingVoice && !voice) { vbox.checked = false; vbox.disabled = false; }
  this._bzCreatingVoice = voice;
  this._bzHoldVoice();
  const head = overlay.querySelector('#bz-cc-title');
  if (head) {
    const say = (key, english) => { const v = t(key); return v && v !== key ? v : english; };
    head.textContent = voice ? say('bazaar_voice_channels.create_title', 'Create Voice Channel') : say('app.sidebar.create_channel', 'Create Channel');
  }
  overlay.style.display = 'flex';
  setTimeout(() => document.getElementById('new-channel-name')?.focus(), 0);
  return true;
},

// In a voice channel's form the Voice box stays ticked.
_bzHoldVoice() {
  const vbox = document.getElementById('new-channel-voice');
  if (!vbox || !this._bzCreatingVoice) return;
  vbox.checked = true;
  vbox.disabled = true;
},

_bzCloseCreateChannel() {
  const overlay = document.getElementById('bz-create-channel-modal');
  if (overlay) overlay.style.display = 'none';
},

// Chrome Layout's + (#channel-actions-btn): taken before the plugin's own
// handler sees the click, so its hidden menu is never asked for.
_bzWireChannelActions() {
  if (this._bzChannelActionsWired) return;
  this._bzChannelActionsWired = true;
  document.addEventListener('click', (e) => {
    const btn = e.target.closest?.('#channel-actions-btn');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();   // nor the heading, which folds the list
    if (document.getElementById('bz-channel-actions')) this._bzCloseChannelActions();
    else this._bzOpenChannelActions(btn);
  }, true);
  document.addEventListener('pointerdown', (e) => {
    const menu = document.getElementById('bz-channel-actions');
    if (menu && !menu.contains(e.target) && !e.target.closest?.('#channel-actions-btn')) this._bzCloseChannelActions();
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') this._bzCloseChannelActions(); });
  window.addEventListener('resize', () => this._bzCloseChannelActions());
},

_bzOpenChannelActions(btn) {
  const say = (key, english) => { const v = t(key); return v && v !== key ? v : english; };
  const ctl = document.getElementById('admin-controls');
  const canCreate = !!(this.user?.isAdmin || (ctl && ctl.style.display === 'block'));
  const canTemp = canCreate || !!this._hasPerm?.('create_temp_channel');
  const menu = document.createElement('div');
  menu.id = 'bz-channel-actions';
  menu.setAttribute('role', 'menu');
  const item = (label, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.textContent = label;
    b.addEventListener('click', () => { this._bzCloseChannelActions(); fn(); });
    menu.appendChild(b);
  };
  item(say('app.sidebar.join_channel', 'Join a Channel'), () => this._bzJoinChannelFocus());
  if (canCreate) item(say('app.sidebar.create_channel', 'Create Channel'), () => this._bzOpenCreateChannel());
  if (canTemp) {
    item(say('channels.create_temp_channel', 'Temporary Channel'), () => {
      if (canCreate) { this._bzOpenCreateChannel({ temporary: true }); return; }
      // Without create_channel the create form is not theirs: ask for a name.
      this._showPromptModal?.(say('channels.create_temp_channel_title', 'Temporary Channel'),
        say('channels.create_temp_channel_hint', 'Enter a name for the auto-expiring channel:'))
        .then((name) => { if (name?.trim()) this.socket.emit('create-temp-channel', { name: name.trim() }); });
    });
  }
  document.body.appendChild(menu);
  // Under the +, right edges lined up, kept on screen.
  const r = btn.getBoundingClientRect();
  const w = menu.offsetWidth || 184;
  menu.style.left = `${Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))}px`;
  menu.style.top = `${Math.round(r.bottom + 4)}px`;
  btn.setAttribute('aria-expanded', 'true');
  menu.querySelector('button')?.focus();
},

_bzCloseChannelActions() {
  document.getElementById('bz-channel-actions')?.remove();
  document.getElementById('channel-actions-btn')?.setAttribute('aria-expanded', 'false');
},

// Join a Channel stays in the sidebar: open it and put the cursor in it.
_bzJoinChannelFocus() {
  const body = document.getElementById('join-section-body');
  if (body?.classList.contains('collapsed')) document.getElementById('join-section-toggle')?.click();
  const input = document.getElementById('channel-code-input');
  input?.scrollIntoView?.({ block: 'nearest' });
  input?.focus();
},

};
