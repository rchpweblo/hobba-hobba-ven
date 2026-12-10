// ═══════════════════════════════════════════════════════════
// Bizarre Bazaar fork: fixes for the layout plugins (plugins/*.plugin.js),
// kept out of the plugin files themselves so upstream's updates to them merge
// cleanly.
//
// Chrome Layout's + menu (Join, Create, Temporary channel) never showed. The
// plugin puts it in the Channels heading with position:absolute and
// top:100%, but nothing positions that heading, so the menu was placed
// against the whole left sidebar instead: just below its bottom edge, where
// the sidebar's overflow:hidden cut it off. Clicking + seemed to do nothing.
// Positioning the heading puts the menu under the + where it belongs.
//
// The thread panel's header showed who started the thread in bold, with the
// thread's name (its first message) under it in plain text. The user asked
// for them the other way round: the name on top in bold, the starter under
// it in plain text. The header becomes a column so the two can swap places
// without moving the elements upstream's code fills in. The channel's Threads
// list gets the same: each row's thread name first in bold, then the starter
// (with the reply count and time) in plain text.
// ═══════════════════════════════════════════════════════════

const CSS = `
html[data-chrome-layout="1"] #channels-toggle { position: relative; }
#thread-panel .thread-panel-header { display: flex; flex-direction: column; }
#thread-panel .thread-panel-header > .thread-parent-preview {
  order: 1; margin-top: 0.5rem;
  font-weight: 600; color: var(--text-primary); font-size: 0.8125rem;
}
#thread-panel .thread-panel-header > .thread-parent-meta { order: 2; margin-top: 0.3rem; }
#thread-panel .thread-parent-name { font-weight: 400; color: var(--text-muted); }
.thread-list-row > .thread-list-preview { order: -1; font-weight: 600; color: var(--text-primary); }
.thread-list-row .thread-list-author { font-weight: 400; color: var(--text-muted); }
`;

export default {

_bazaarSetupLayoutFixes() {
  if (document.getElementById('bz-layout-fixes-style')) return;
  const s = document.createElement('style');
  s.id = 'bz-layout-fixes-style';
  s.textContent = CSS;
  document.head.appendChild(s);
},

};
