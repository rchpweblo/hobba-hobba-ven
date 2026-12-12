// Bizarre Bazaar fork: rearrange the sidebars' sections by dragging their
// names, within a sidebar or across to the other one.
//
// The left sidebar's sections (Events, Game Servers, Join a Channel,
// Channels) and the right sidebar's (Voice Channels, Members) are all
// movable. Press on a section's name and drag it: an accent line shows the
// border it will land on, in whichever sidebar the pointer is over, and
// letting go moves it there. A short press is still a click (folding the
// section as before); buttons in a heading (+, ⇅, 📋, mute, the fold tab)
// are not handles.
//
// On the right, sections go above Invite Users / voice controls / Settings,
// which stay pinned at the bottom.
//
// The arrangement is kept in this browser (haven_bz_sidebar_sections). On
// narrow screens (900px and under) the right sidebar is a slide-out drawer,
// so there every section shows on its own side, in the saved order, and
// dragging is off. Haven's "reset layout" puts everything back.
//
// The Braid Layout plugin shares the same arrangement. Braid hides the right
// sidebar until its People panel is opened, so sections moved to the left
// (Voice Channels, Members) stay in view there; with the panel open,
// sections can be dragged either way as usual. Voice Channels left on the
// right is brought over by itself while Braid is on: to the bottom of
// Braid's sidebar, by its voice controls. That is not saved: turning Braid
// off puts it back, and saving keeps its place on the right. Dragging it
// yourself makes its new place the saved one.
//
// Every section after the first draws a line on its top edge, over the one
// above's bottom line: Channels has none, so without it whatever sits under
// Channels (Members, with its fold tab hanging from that edge) had no line.

const KEY = 'haven_bz_sidebar_sections';
const NARROW = '(max-width: 900px)';
const START_PX = 5;

const DRAG_CSS = `
[data-bz-sec] > .section-label,
[data-bz-sec] > .channel-section > .section-label,
[data-bz-sec] > .panel > .voice-panel-header,
[data-bz-sec] > .panel > .panel-title { touch-action: pan-x; }
html:not([data-braid-layout="1"]) [data-bz-sec] ~ [data-bz-sec] { border-top: 1px solid var(--border); margin-top: -1px; }
.bz-sec-dragging { opacity: 0.45; }
body.bz-sec-drag-on, body.bz-sec-drag-on * { cursor: grabbing !important; user-select: none !important; }
#bz-sec-drop-line { position: fixed; height: 3px; border-radius: 2px; background: var(--accent);
  box-shadow: 0 0 6px var(--accent); pointer-events: none; z-index: 100005; display: none; }
`;

// A section's handle, by the class path from the section down to it.
const HANDLES = [
  ['section-label'],                    // Events, Game Servers, Join a Channel
  ['channel-section', 'section-label'], // Channels
  ['panel', 'voice-panel-header'],      // Voice Channels
  ['panel', 'panel-title'],             // Members
];

const kid = (el, cls) => (el ? [...el.children].find(c => c.classList && c.classList.contains(cls)) || null : null);
const shown = (el) => el.offsetParent !== null;

export default {

_bzSetupSectionDrag() {
  if (this._bzSectionDragReady) return;
  const left = this._bzDock('left');
  if (!left) return;
  this._bzSectionDragReady = true;
  if (!document.getElementById('bz-section-drag-style')) {
    const style = document.createElement('style');
    style.id = 'bz-section-drag-style';
    style.textContent = DRAG_CSS;
    document.head.appendChild(style);
  }
  [...left.children].forEach(el => { if (el.dataset && el.dataset.modId) el.dataset.bzSec = el.dataset.modId; });
  const voice = document.getElementById('right-sidebar-voice');
  const members = document.getElementById('right-sidebar-users');
  if (voice) voice.dataset.bzSec = 'voice';
  if (members) members.dataset.bzSec = 'members';

  for (const side of ['left', 'right']) {
    this._bzDock(side)?.addEventListener('pointerdown', (e) => this._bzSectionPointerDown(e));
  }
  this._bzWrapLayoutReset();
  this._bzApplySectionLayout();
  this._bzBraidVoice();
  try {
    const mq = window.matchMedia(NARROW);
    mq.addEventListener?.('change', () => { this._bzApplySectionLayout(); this._bzBraidVoice(); });
  } catch { /* no media queries: wide */ }
  // Braid Layout turning on or off.
  if (typeof MutationObserver === 'function') {
    new MutationObserver(() => this._bzBraidVoice())
      .observe(document.documentElement, { attributes: true, attributeFilter: ['data-braid-layout'] });
  }
},

_bzBraid() {
  return document.documentElement?.getAttribute?.('data-braid-layout') === '1';
},

// Braid on: Voice Channels out of the hidden right sidebar, to the bottom of
// Braid's. Braid off: back where it was on the right.
_bzBraidVoice() {
  const voice = document.getElementById('right-sidebar-voice');
  const left = this._bzDock('left');
  const right = this._bzDock('right');
  if (!voice || !left || !right) return;
  if (this._bzBraid()) {
    if (voice.parentElement !== right) return;
    this._bzAutoVoice = { index: this._bzSectionsIn(right).indexOf(voice) };
    this._bzSectionToEnd('left', voice);
    this._bzSectionsMoved();
  } else if (this._bzAutoVoice) {
    const { index } = this._bzAutoVoice;
    this._bzAutoVoice = null;
    if (voice.parentElement !== left) return;
    const before = this._bzSectionsIn(right)[index];
    if (before) right.insertBefore(voice, before);
    else this._bzSectionToEnd('right', voice);
    this._bzSectionsMoved();
  }
},

_bzDock(side) {
  return document.getElementById(side === 'left' ? 'sidebar-mod-container' : 'right-sidebar');
},

// Each section kept on its own side, and no dragging: narrow screens.
_bzNarrow() {
  try { return !!window.matchMedia(NARROW).matches; } catch { return false; }
},

// Where a section belongs when it is not moved: Haven's own sections on the
// left, Voice Channels and Members on the right.
_bzHomeSide(el) {
  return el.dataset.modId ? 'left' : 'right';
},

_bzSectionsIn(dock) {
  return dock ? [...dock.children].filter(el => el.dataset && el.dataset.bzSec) : [];
},

// Put a section at the end of a side: the bottom of the left list, or above
// the right sidebar's pinned Invite / voice controls / Settings.
_bzSectionToEnd(side, el) {
  const dock = this._bzDock(side);
  if (!dock) return;
  const anchor = side === 'right' ? document.getElementById('sidebar-invite-panel') : null;
  if (anchor && anchor.parentElement === dock) dock.insertBefore(el, anchor);
  else dock.appendChild(el);
},

_bzStoredSections() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && Array.isArray(raw.left) && Array.isArray(raw.right)) return raw;
  } catch { /* unreadable: none */ }
  return null;
},

// Lay the sections out as saved. Narrow screens keep each on its own side.
_bzApplySectionLayout() {
  const saved = this._bzStoredSections();
  if (!saved) return;
  const byId = new Map();
  for (const side of ['left', 'right']) this._bzSectionsIn(this._bzDock(side)).forEach(el => byId.set(el.dataset.bzSec, el));
  const plan = { left: saved.left, right: saved.right };
  if (this._bzNarrow()) {
    const all = [...saved.left, ...saved.right].filter(id => byId.has(id));
    plan.left = all.filter(id => this._bzHomeSide(byId.get(id)) === 'left');
    plan.right = all.filter(id => this._bzHomeSide(byId.get(id)) === 'right');
  }
  for (const side of ['left', 'right']) {
    plan[side].forEach(id => { const el = byId.get(id); if (el) this._bzSectionToEnd(side, el); });
  }
  this._bzSectionsMoved();
},

_bzSaveSectionLayout() {
  const layout = {
    left: this._bzSectionsIn(this._bzDock('left')).map(el => el.dataset.bzSec),
    right: this._bzSectionsIn(this._bzDock('right')).map(el => el.dataset.bzSec),
  };
  // Brought over for Braid, not moved: saved where it was on the right.
  if (this._bzAutoVoice && layout.left.includes('voice')) {
    layout.left = layout.left.filter(id => id !== 'voice');
    layout.right.splice(Math.min(Math.max(this._bzAutoVoice.index, 0), layout.right.length), 0, 'voice');
  }
  try { localStorage.setItem(KEY, JSON.stringify(layout)); } catch { /* not kept */ }
  // Haven's layout mode keeps the left order too.
  const mm = this.modMode;
  if (mm && typeof mm._cacheSections === 'function' && typeof mm._saveLayout === 'function') {
    mm._cacheSections();
    mm._saveLayout();
  }
},

_bzSectionsMoved() {
  this.modMode?._cacheSections?.();
  this._bazaarUpdateVoiceBubble?.();
},

// Haven's "reset layout": every section back on its own side first, so the
// reset (which only orders the left sidebar) finds them all.
_bzWrapLayoutReset() {
  const mm = this.modMode;
  if (!mm || typeof mm.resetLayout !== 'function' || mm._bzResetWrapped) return;
  const original = mm.resetLayout.bind(mm);
  mm.resetLayout = (...args) => {
    try { localStorage.removeItem(KEY); localStorage.removeItem(`${KEY}_braid`); /* release 60's, no longer used */ } catch { /* blocked */ }
    this._bzAutoVoice = null;
    for (const side of ['left', 'right']) {
      this._bzSectionsIn(this._bzDock(side)).forEach(el => {
        if (this._bzHomeSide(el) !== side) this._bzSectionToEnd(this._bzHomeSide(el), el);
      });
    }
    const voice = document.getElementById('right-sidebar-voice');
    const members = document.getElementById('right-sidebar-users');
    if (voice) this._bzSectionToEnd('right', voice);
    if (members) this._bzSectionToEnd('right', members);
    this._bzSectionsMoved();
    const result = original(...args);
    this._bzBraidVoice();
    return result;
  };
  mm._bzResetWrapped = true;
},

// The section a press on this element would drag, or null.
_bzSectionFor(target) {
  if (!target || !target.closest) return null;
  if (target.closest('button, input, select, textarea, a')) return null;
  const section = target.closest('[data-bz-sec]');
  if (!section) return null;
  const parent = section.parentElement;
  if (parent !== this._bzDock('left') && parent !== this._bzDock('right')) return null;
  for (const path of HANDLES) {
    let handle = section;
    for (const cls of path) handle = kid(handle, cls);
    if (handle) return handle.contains(target) ? section : null;
  }
  return null;
},

_bzSectionPointerDown(e) {
  if (e.button !== 0 || this._bzNarrow()) return;
  const section = this._bzSectionFor(e.target);
  if (!section) return;
  const startY = e.clientY;
  const startX = e.clientX;
  let dragging = false;
  let drop = null;
  const line = this._bzSectionDropLine();
  const move = (ev) => {
    const x = ev.clientX ?? startX;
    if (!dragging) {
      if (Math.abs(ev.clientY - startY) < START_PX && Math.abs(x - startX) < START_PX) return;
      dragging = true;
      section.classList.add('bz-sec-dragging');
      document.body.classList.add('bz-sec-drag-on');
    }
    ev.preventDefault();
    drop = this._bzSectionDropAt(section, x, ev.clientY);
    if (!drop) { line.style.display = 'none'; return; }
    const r = drop.dock.getBoundingClientRect();
    line.style.left = `${r.left + 6}px`;
    line.style.width = `${Math.max(0, r.width - 12)}px`;
    line.style.top = `${Math.round(drop.y - 1)}px`;
    line.style.display = 'block';
  };
  const stop = (ev) => {
    document.removeEventListener('pointermove', move, true);
    document.removeEventListener('pointerup', stop, true);
    document.removeEventListener('pointercancel', stop, true);
    line.style.display = 'none';
    if (!dragging) return;
    section.classList.remove('bz-sec-dragging');
    document.body.classList.remove('bz-sec-drag-on');
    // The click that ends a drag must not fold the section.
    const eat = (c) => { c.stopPropagation(); c.preventDefault(); };
    document.addEventListener('click', eat, { capture: true, once: true });
    setTimeout(() => document.removeEventListener('click', eat, true), 0);
    if (ev.type === 'pointerup' && drop) this._bzSectionMove(section, drop.side, drop.before);
  };
  document.addEventListener('pointermove', move, true);
  document.addEventListener('pointerup', stop, true);
  document.addEventListener('pointercancel', stop, true);
},

// The side the pointer is over (or nearest to).
_bzSideAt(x) {
  let best = null;
  for (const side of ['left', 'right']) {
    const dock = this._bzDock(side);
    if (!dock || !shown(dock)) continue;
    const r = dock.getBoundingClientRect();
    const dist = x < r.left ? r.left - x : x > r.left + r.width ? x - (r.left + r.width) : 0;
    if (!best || dist < best.dist) best = { side, dock, dist };
  }
  return best;
},

// Where a drop at this point goes: which side, before which section (null:
// the end of that side), and the y of the border it lands on. Null when it
// would not move.
_bzSectionDropAt(section, x, y) {
  const at = this._bzSideAt(x);
  if (!at) return null;
  const { side, dock } = at;
  const others = this._bzSectionsIn(dock).filter(el => el !== section && shown(el));
  let before = null;
  for (const el of others) {
    const r = el.getBoundingClientRect();
    if (y < r.top + r.height / 2) { before = el; break; }
  }
  if (section.parentElement === dock) {
    // Dropping right where it already is changes nothing.
    const kids = [...dock.children];
    const nextShown = kids.slice(kids.indexOf(section) + 1).find(el => others.includes(el)) || null;
    if (before === nextShown) return null;
  }
  let y0;
  if (before) y0 = before.getBoundingClientRect().top;
  else if (others.length) y0 = others[others.length - 1].getBoundingClientRect().bottom;
  else {
    // An empty side: above the right sidebar's pinned panels, or the top.
    const pinned = side === 'right' ? [...dock.children].find(el => el.id === 'sidebar-invite-panel'
      || el.id === 'voice-panel' || (el.classList && el.classList.contains('sidebar-settings-panel'))) : null;
    const firstShown = pinned ? [...dock.children].slice([...dock.children].indexOf(pinned)).find(shown) : null;
    y0 = firstShown ? firstShown.getBoundingClientRect().top : dock.getBoundingClientRect().top + 4;
  }
  return { side, dock, before, y: y0 };
},

_bzSectionMove(section, side, before) {
  // Dragged by hand: its new place is the real one.
  if (section.dataset.bzSec === 'voice') this._bzAutoVoice = null;
  if (before) before.parentElement.insertBefore(section, before);
  else this._bzSectionToEnd(side, section);
  this._bzSaveSectionLayout();
  this._bzSectionsMoved();
},

_bzSectionDropLine() {
  let line = document.getElementById('bz-sec-drop-line');
  if (!line) {
    line = document.createElement('div');
    line.id = 'bz-sec-drop-line';
    document.body.appendChild(line);
  }
  return line;
},

};
