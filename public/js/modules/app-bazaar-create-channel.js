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
`;

export default {

_bazaarSetupCreateChannel() {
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
    if (!createBtn || e.target !== createBtn || !nameInput || !nameInput.value.trim()) return;
    setTimeout(() => { if (!nameInput.value.trim()) this._bzCloseCreateChannel(); }, 0);
  }, true);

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

// Opens the popout; `temporary` ticks the Temporary box.
_bzOpenCreateChannel({ temporary = false } = {}) {
  const overlay = document.getElementById('bz-create-channel-modal');
  if (!overlay) return false;
  const tmp = document.getElementById('new-channel-temporary');
  if (tmp && tmp.checked !== temporary) {
    tmp.checked = temporary;
    tmp.dispatchEvent(new Event('change'));
  }
  overlay.style.display = 'flex';
  setTimeout(() => document.getElementById('new-channel-name')?.focus(), 0);
  return true;
},

_bzCloseCreateChannel() {
  const overlay = document.getElementById('bz-create-channel-modal');
  if (overlay) overlay.style.display = 'none';
},

};
