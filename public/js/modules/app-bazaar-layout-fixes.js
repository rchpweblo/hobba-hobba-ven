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
// ═══════════════════════════════════════════════════════════

const CSS = `
html[data-chrome-layout="1"] #channels-toggle { position: relative; }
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
