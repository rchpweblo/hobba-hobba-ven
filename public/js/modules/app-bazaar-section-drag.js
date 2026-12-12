// Bizarre Bazaar fork: rearrange the left sidebar's sections by dragging
// their names.
//
// Press on a section's name (Events, Game Servers, Join a Channel, Channels)
// and drag it up or down: an accent line shows the border it will land on,
// and letting go moves it there. A short press is still a click (folding the
// section as before); buttons in a heading (+, ⇅, 📋) are not handles.
//
// The order is kept where Haven's own layout mode keeps it (localStorage
// haven-layout, through public/js/modmode.js), so it comes back on every
// load and Haven's "reset layout" puts it back as it was.

const DRAG_CSS = `
#sidebar-mod-container > [data-mod-id] > .section-label,
#sidebar-mod-container > [data-mod-id] > .channel-section > .section-label { touch-action: pan-x; }
.bz-sec-dragging { opacity: 0.45; }
body.bz-sec-drag-on, body.bz-sec-drag-on * { cursor: grabbing !important; user-select: none !important; }
#bz-sec-drop-line { position: fixed; height: 3px; border-radius: 2px; background: var(--accent);
  box-shadow: 0 0 6px var(--accent); pointer-events: none; z-index: 100005; display: none; }
`;

const START_PX = 5;

export default {

_bzSetupSectionDrag() {
  const box = document.getElementById('sidebar-mod-container');
  if (!box || this._bzSectionDragReady) return;
  this._bzSectionDragReady = true;
  if (!document.getElementById('bz-section-drag-style')) {
    const style = document.createElement('style');
    style.id = 'bz-section-drag-style';
    style.textContent = DRAG_CSS;
    document.head.appendChild(style);
  }
  box.addEventListener('pointerdown', (e) => this._bzSectionPointerDown(e, box));
},

// The section a press on this element would drag, or null.
_bzSectionFor(target, box) {
  if (!target || !target.closest) return null;
  if (target.closest('button, input, select, textarea, a')) return null;
  const label = target.closest('.section-label');
  if (!label || !box.contains(label)) return null;
  const section = label.closest('[data-mod-id]');
  if (!section || section.parentElement !== box) return null;
  // Only the section's own heading: not a heading inside its list.
  const own = section.matches('.sidebar-section') ? section : section.querySelector(':scope > .channel-section');
  return own && label.parentElement === own ? section : null;
},

_bzSectionPointerDown(e, box) {
  if (e.button !== 0) return;
  const section = this._bzSectionFor(e.target, box);
  if (!section) return;
  const startY = e.clientY;
  let dragging = false;
  let drop = null;
  const line = this._bzSectionDropLine();
  const move = (ev) => {
    if (!dragging) {
      if (Math.abs(ev.clientY - startY) < START_PX) return;
      dragging = true;
      section.classList.add('bz-sec-dragging');
      document.body.classList.add('bz-sec-drag-on');
    }
    ev.preventDefault();
    drop = this._bzSectionDropAt(box, section, ev.clientY);
    if (!drop) { line.style.display = 'none'; return; }
    const r = box.getBoundingClientRect();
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
    if (ev.type === 'pointerup' && drop) this._bzSectionMove(box, section, drop.before);
  };
  document.addEventListener('pointermove', move, true);
  document.addEventListener('pointerup', stop, true);
  document.addEventListener('pointercancel', stop, true);
},

// Where a drop at this height goes: before which section (null: the end),
// and the y of the border it lands on. Null when it would not move.
_bzSectionDropAt(box, section, y) {
  const shown = [...box.children].filter(el => el.dataset && el.dataset.modId && el !== section && el.offsetParent !== null);
  if (!shown.length) return null;
  let before = null;
  for (const el of shown) {
    const r = el.getBoundingClientRect();
    if (y < r.top + r.height / 2) { before = el; break; }
  }
  // Dropping right where it already is changes nothing.
  const kids = [...box.children];
  const nextShown = kids.slice(kids.indexOf(section) + 1).find(el => shown.includes(el)) || null;
  if (before === nextShown) return null;
  const y0 = before ? before.getBoundingClientRect().top : shown[shown.length - 1].getBoundingClientRect().bottom;
  return { before, y: y0 };
},

_bzSectionMove(box, section, before) {
  if (before) box.insertBefore(section, before);
  else box.appendChild(section);
  const mm = this.modMode;
  if (mm && typeof mm._cacheSections === 'function' && typeof mm._saveLayout === 'function') {
    mm._cacheSections();
    mm._saveLayout();
  } else {
    try { localStorage.setItem('haven-layout', JSON.stringify([...box.querySelectorAll(':scope > [data-mod-id]')].map(s => s.dataset.modId))); } catch { /* not kept */ }
  }
  this._bazaarUpdateVoiceBubble?.();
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
