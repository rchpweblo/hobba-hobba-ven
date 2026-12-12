// Bizarre Bazaar fork: the sidebars' menus open on top of everything.
//
// - Some menus sat on a lower layer than a forum topic or thread open in the
//   side panel (z-index 99996-99999) and the message box (99995), so they
//   opened behind them: a voice user's menu (volume, mute, kick) at 10002 and
//   the channel list's + menu at 10000. They now sit just above those.
// - The status menu (Set status, the custom status box, activity sharing)
//   was built inside the user bar, so it was drawn in the left sidebar's own
//   layer, under the chat column, and typing in its box could slide the
//   whole sidebar sideways to bring the box into view. It is moved out to the
//   page the first time it opens; its own code finds it by id, so nothing
//   else changes.
// - The left sidebar's sections (Events, Game Servers, Join a Channel, the
//   channel list) had 12px above and below and 16px at the sides each, with a
//   gap under every heading even when folded, which stacked up to far more
//   space than the right sidebar's lists. They are tightened to match it.

const MENU_CSS = `
.voice-user-menu, .status-picker, #bz-channel-actions { z-index: 100005 !important; }
.sidebar .sidebar-section, #right-sidebar > .sidebar-section { padding: 0.4rem 0.75rem; }
.sidebar .sidebar-section > .section-label, #right-sidebar > .sidebar-section > .section-label { margin-bottom: 0.25rem; }
.sidebar .sidebar-section:has(> .collapsible-section-body.collapsed) > .section-label,
#right-sidebar > .sidebar-section:has(> .collapsible-section-body.collapsed) > .section-label { margin-bottom: 0; }
.sidebar .sidebar-split .channel-section, #right-sidebar > .sidebar-split .channel-section { padding: 0.4rem 0.5rem 0; }
`;

export default {

_bzSetupSidebarMenus() {
  if (this._bzSidebarMenusReady) return;
  this._bzSidebarMenusReady = true;
  if (!document.getElementById('bz-sidebar-menus-style')) {
    const style = document.createElement('style');
    style.id = 'bz-sidebar-menus-style';
    style.textContent = MENU_CSS;
    document.head.appendChild(style);
  }
  const toggle = this._toggleStatusPicker;
  if (typeof toggle === 'function') {
    this._toggleStatusPicker = function (...args) {
      this._bzLiftStatusPicker();
      return toggle.apply(this, args);
    };
  }
  this._bzLiftStatusPicker();
},

_bzLiftStatusPicker() {
  const picker = document.getElementById('status-picker');
  if (picker && picker.parentElement !== document.body) document.body.appendChild(picker);
},

};
