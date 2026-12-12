// ═══════════════════════════════════════════════════════════
// Bizarre Bazaar fork: the right sidebar stays open, and the member list
// folds instead.
//
// Upstream's arrow at the right edge (#sidebar-toggle-btn) hid the whole
// right sidebar. It is gone: the sidebar is always open, and a browser that
// had it hidden gets it back. In its place a small tab hangs from the top
// border of the members section, at its right end. Clicking it folds the
// member list (online and offline) down into the "Online" bar, and the Voice section grows to fill the space;
// Invite Users and Settings stay where they are. Clicking it again unfolds the
// list. The choice is kept in this browser. Folded, the tab sticks up from
// the section's bottom border, under the heading. The heading reads
// "Members" rather than "Online", since it heads both lists.
//
// Anything that still presses the old arrow (it stays in the page, hidden),
// such as the Chrome Layout plugin's People button, folds the member list
// instead of hiding the sidebar.
//
// To keep the bar in reach, the list now scrolls under the bar instead of the
// bar scrolling away with it.
// ═══════════════════════════════════════════════════════════

const KEY = 'haven_bz_members_folded';
const CLS = 'bz-members-folded';
const OLD_KEY = 'haven-sidebar-collapsed'; // upstream's whole-sidebar collapse

function lsGet(key) {
  try { return localStorage.getItem(key); } catch { return null; } // storage blocked: read as unset
}
function lsSet(key, value) {
  try { localStorage.setItem(key, value); } catch { /* storage blocked: for this visit only */ }
}
function lsRemove(key) {
  try { localStorage.removeItem(key); } catch { /* storage blocked */ }
}

// The users section is a column: the bar on top, the list under it taking
// what is left and scrolling. Folded, the section gives up its share
// (flex-grow 1 -> 0) and shrinks to its floor, the bar's height (measured
// into --bz-members-bar), and the voice section takes the space (0 -> 1).
// flex-grow animates, so the bar slides down. The floor also keeps a long
// voice list from squeezing the bar away when unfolded. The tab belongs to
// the section itself (not the redrawn list or the title), so it can hang
// from the section's top border, or stick up from its bottom one when folded.
const CSS = `
#sidebar-toggle-btn { display: none !important; }
#right-sidebar-voice { transition: flex-grow 0.25s ease; }
#right-sidebar-users {
  display: flex; flex-direction: column; overflow: visible; position: relative;
  min-height: var(--bz-members-bar, 3rem);
  transition: flex-grow 0.25s ease;
}
#right-sidebar-users > .panel { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
#online-users { flex: 1 1 0; min-height: 0; overflow-y: auto; }
#online-users > * { flex-shrink: 0; }
#right-sidebar-users .panel-title { flex-shrink: 0; }
/* Upstream's sidebar arrow (.sidebar-collapse-btn, 1.25rem x 2.25rem on the
   right edge), turned on its side to hang from a border: same size, border,
   corners and arrow glyph. Shaded a step darker than the sidebar
   (--bg-tertiary) so it reads as a tab. */
.bz-members-tab {
  position: absolute; right: 1rem; top: 0; z-index: 2;
  width: 2.25rem; height: 1.25rem; padding: 0;
  display: flex; align-items: center; justify-content: center;
  font-size: 0.6875rem; line-height: 1; letter-spacing: 0; text-transform: none;
  color: var(--text-muted); background: var(--bg-tertiary);
  border: 1px solid var(--border); border-top: none; border-radius: 0 0 0.375rem 0.375rem;
  cursor: pointer; transition: color 0.15s;
}
.bz-members-tab:hover { color: var(--text-primary); }
.bz-members-tab .bz-members-arrow { display: inline-block; transform: rotate(90deg); }
body.${CLS} :has(> #right-sidebar-users) > #right-sidebar-voice { flex-grow: 1; }
body.${CLS} #right-sidebar-users { flex-grow: 0; }
body.${CLS} #user-search-wrap { display: none !important; }
body.${CLS} #right-sidebar-users .panel-title { margin-bottom: 0; }
body.${CLS} #online-users { visibility: hidden; }
body.${CLS} .bz-members-tab {
  top: auto; bottom: 1px;
  border-top: 1px solid var(--border); border-bottom: none; border-radius: 0.375rem 0.375rem 0 0;
}
`;

export default {

_bazaarSetupMembersFold() {
  // The sidebar no longer hides. app-ui's toggle (and search, which re-opens
  // the sidebar it covers and restores the saved state on close) go through
  // this, so it only ever opens it.
  this._applySidebarCollapsed = () => {
    document.getElementById('right-sidebar')?.classList.remove('collapsed');
    window._updateSbToggleRight?.();
  };
  this._applySidebarCollapsed();
  lsRemove(OLD_KEY);

  if (!document.getElementById('bz-members-fold-style')) {
    const s = document.createElement('style');
    s.id = 'bz-members-fold-style';
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  const users = document.getElementById('right-sidebar-users');
  const title = users?.querySelector('.panel-title');
  if (!title || users.querySelector(':scope > .bz-members-tab')) return;
  const tab = document.createElement('button');
  tab.type = 'button';
  tab.className = 'bz-members-tab';
  tab.addEventListener('click', (e) => {
    e.stopPropagation();
    this._bazaarSetMembersFolded(!this._bazaarMembersFolded);
  });
  users.appendChild(tab);

  // Capture on the arrow itself runs before app-ui's own click listener, and
  // stopImmediatePropagation keeps that one (which hides the sidebar) from
  // running at all.
  document.getElementById('sidebar-toggle-btn')?.addEventListener('click', (e) => {
    e.stopImmediatePropagation();
    this._bazaarSetMembersFolded(!this._bazaarMembersFolded);
  }, true);
  // Chrome Layout marks its People button pressed while the sidebar shows,
  // which is now always; once it has set itself up, make it follow the list.
  document.addEventListener('haven:layout-owner-change', () => {
    setTimeout(() => this._bazaarSetMembersFolded(this._bazaarMembersFolded, { save: false }), 0);
  });
  // "Members", in place of upstream's "Online". Re-keyed, so a language
  // change re-applies the new name rather than the old one.
  const name = title.querySelector('[data-i18n="right_sidebar.online_title"]');
  if (name) {
    name.setAttribute('data-i18n', 'bazaar_members.title');
    name.textContent = t('bazaar_members.title');
  }
  this._bazaarSetMembersFolded(lsGet(KEY) === '1', { save: false });

  // The bar's height follows the interface zoom and font, so re-measure
  // whenever the title changes size.
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => this._bazaarMeasureMembersBar()).observe(title);
  }
},

// Panel padding + title + panel border: the users section's height when
// folded. Measured with the title's folded margin (none), since that is the
// state the floor is for.
_bazaarMeasureMembersBar() {
  const users = document.getElementById('right-sidebar-users');
  const panel = users?.querySelector('.panel');
  const title = panel?.querySelector('.panel-title');
  if (!title) return;
  const p = getComputedStyle(panel);
  const px = (v) => parseFloat(v) || 0;
  const bar = px(p.paddingTop) + px(p.paddingBottom) + px(p.borderTopWidth) + px(p.borderBottomWidth) + title.offsetHeight;
  if (bar > 0) users.style.setProperty('--bz-members-bar', `${Math.ceil(bar)}px`);
},

_bazaarSetMembersFolded(folded, { save = true } = {}) {
  this._bazaarMembersFolded = !!folded;
  document.getElementById('right-sidebar')?.classList.toggle(CLS, this._bazaarMembersFolded);
  // On the page too: the section can be dragged to the left sidebar
  // (app-bazaar-section-drag.js), and the fold goes with it.
  document.body?.classList.toggle(CLS, this._bazaarMembersFolded);
  const tab = document.querySelector('#right-sidebar-users > .bz-members-tab');
  if (tab) {
    // Upstream's ❯ / ❮, turned a quarter: down to fold, up to unfold.
    tab.innerHTML = `<span class="bz-members-arrow">${this._bazaarMembersFolded ? '\u276E' : '\u276F'}</span>`;
    const label = t(this._bazaarMembersFolded ? 'bazaar_members.show' : 'bazaar_members.hide');
    tab.title = label;
    tab.setAttribute('aria-label', label);
    tab.setAttribute('aria-expanded', String(!this._bazaarMembersFolded));
  }
  document.getElementById('people-dock-btn')?.setAttribute('aria-pressed', String(!this._bazaarMembersFolded));
  this._bazaarMeasureMembersBar();
  if (save) lsSet(KEY, this._bazaarMembersFolded ? '1' : '0');
},

};
