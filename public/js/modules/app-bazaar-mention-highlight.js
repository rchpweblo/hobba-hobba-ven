// Bizarre Bazaar fork: a message that mentions you is lit up as a whole, in
// the theme's accent colour (a faint wash plus a bar down the left side), so
// it stands out at a glance like on Discord. Before this only the @name chip
// itself was coloured.
//
// "Mentions you" is the same as the @ list and the red number: @you, a role
// you hold (the renderer marks both .mention-self), @everyone / @here (only
// rendered as a mention when the sender may use them), or a reply to one of
// your messages (the reply line carries data-reply-user). Your own messages
// are never lit.
//
// All CSS, so chat, threads and forum posts are covered with no render hooks.
// The rules carry your account id, so they are rewritten when it changes.

const ROWS = ['.message', '.message-compact', '.thread-message'];

export function mentionHighlightCss(myId) {
  const id = Number(myId) > 0 ? Number(myId) : 0;
  const notMine = id ? `:not([data-user-id="${id}"])` : '';
  const marks = ['.mention-self', '.mention-everyone'];
  if (id) marks.push(`.reply-banner[data-reply-user="${id}"]`);
  const lit = ROWS.map(r => `${r}${notMine}:has(${marks.join(', ')})`).join(',\n');
  return `
${lit} {
  background: color-mix(in srgb, var(--accent) 10%, transparent);
  box-shadow: inset 3px 0 0 var(--accent);
}
${ROWS.map(r => `${r}${notMine}:has(${marks.join(', ')}):hover`).join(',\n')} {
  background: color-mix(in srgb, var(--accent) 15%, transparent);
}
.mention.mention-self {
  background: color-mix(in srgb, var(--accent) 30%, transparent);
}
`;
}

export default {

_bazaarSetupMentionHighlight() {
  this._bazaarMentionHighlightSync();
  // The account id can arrive or change after start (session-info, login).
  this.socket?.on?.('session-info', () => setTimeout(() => this._bazaarMentionHighlightSync(), 0));
},

_bazaarMentionHighlightSync() {
  const id = Number(this.user?.id) || 0;
  let style = document.getElementById('bz-mention-highlight-style');
  if (style && style.dataset.forUser === String(id)) return;
  if (!style) {
    style = document.createElement('style');
    style.id = 'bz-mention-highlight-style';
    document.head.appendChild(style);
  }
  style.dataset.forUser = String(id);
  style.textContent = mentionHighlightCss(id);
},

};
