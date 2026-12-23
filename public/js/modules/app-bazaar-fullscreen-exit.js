// ═══════════════════════════════════════════════════════════
// Bizarre Bazaar fork: a way out of fullscreen for embedded players.
//
// The Fullscreen button on a YouTube card fills the screen with the embedded
// player. The player isn't told, and for a Short it has no fullscreen button
// of its own, so nothing on screen led back out. While any embedded player
// (YouTube, Spotify, SoundCloud...) is fullscreen, whoever put it there, a
// button at the top does. It is a popover: only those are drawn over a
// fullscreen element. An uploaded video has its own controls, with an exit.
//
// The mouse can't be followed inside a player, so the button fades after a
// moment instead of when the mouse rests, and comes back when pointed at.
// ═══════════════════════════════════════════════════════════

const CSS = `
#bz-exit-fullscreen {
  position: fixed; inset: 12px auto auto 50%; transform: translateX(-50%); margin: 0;
  padding: 8px 16px; border: 1px solid rgba(255, 255, 255, 0.35); border-radius: 999px;
  background: rgba(0, 0, 0, 0.72); color: #fff; font-size: 14px; font-weight: 600; line-height: 1.2; cursor: pointer;
  animation: bz-exit-fullscreen-fade 0.6s 3s forwards;
}
#bz-exit-fullscreen:hover, #bz-exit-fullscreen:focus-visible { animation: none; opacity: 1; background: rgba(0, 0, 0, 0.9); }
@keyframes bz-exit-fullscreen-fade { to { opacity: 0.4; } }
`;

export default {

_bazaarSetupFullscreenExit() {
  if (document.getElementById('bz-exit-fullscreen')) return;
  const btn = document.createElement('button');
  btn.id = 'bz-exit-fullscreen';
  btn.type = 'button';
  btn.setAttribute('popover', 'manual');
  if (typeof btn.showPopover !== 'function') return; // too old a browser: Esc still leaves
  btn.textContent = `✕ ${t('media.exit_fullscreen')}`;
  btn.addEventListener('click', () => {
    Promise.resolve(document.exitFullscreen()).catch(err => console.warn('[media] could not leave fullscreen', err.name));
  });
  const s = document.createElement('style');
  s.textContent = CSS;
  document.head.appendChild(s);
  document.body.appendChild(btn);
  document.addEventListener('fullscreenchange', () => {
    const open = btn.matches(':popover-open');
    const player = document.fullscreenElement?.tagName === 'IFRAME';
    if (open) btn.hidePopover();
    if (player) btn.showPopover();
  });
},

};
