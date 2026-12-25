// ═══════════════════════════════════════════════════════════
// Bizarre Bazaar fork: Voice Channels on the right.
//
// The right sidebar's Voice section (who is in voice in the channel you are
// looking at) becomes a second channel list: every channel with voice on is
// listed there instead of in the channels list on the left, with who is in
// it under each one. Its + makes a channel with voice on; voice cannot be
// turned off in that form, since a channel without it belongs on the left.
// The section takes at most half the sidebar and scrolls inside.
//
// The channels are drawn by Haven's own _renderChannels, which draws the
// right list with the same code as the left (categories, sub-channels,
// unread counts, folding, the ... menu); app-channels.js asks
// _bzSplitVoiceChannels which channels go where. A channel goes by its own
// voice setting; its sub-channels follow it. Dragging works in both lists,
// for your own order (⇅) and for an admin's order for everyone; the orders
// are read from both lists together (_bzChannelLists).
//
// With "Hide Voice Panel" on (Settings › Sounds), the section is hidden and
// voice channels stay in the left list, as before. So they do on narrow
// screens (900px and less), where the right sidebar is a drawer that slides
// out: there the section is Haven's Voice section as it was.
//
// People in voice, in either list, show their profile picture beside their
// name, a little larger than before (_bzVoiceUserFaces). What the hidden
// roster showed for them comes along: the red LIVE badge (click to watch
// their screen), 📹 for a camera, and clicking a name opens their profile.
// The roster is still drawn (hidden), so stream news redraws these too.
// ═══════════════════════════════════════════════════════════

const say = (key, english) => {
  const v = typeof t === 'function' ? t(`bazaar_voice_channels.${key}`) : null;
  return v && v !== `bazaar_voice_channels.${key}` ? v : english;
};

const CSS = `
#right-sidebar-voice.bz-vc-on { display: flex; flex-direction: column; flex: 0 1 auto; max-height: 50%; min-height: 0; overflow: hidden; }
#right-sidebar-voice.bz-vc-on > .panel { display: flex; flex-direction: column; min-height: 0; flex: 0 1 auto; }
/* Member list folded (app-bazaar-members-fold.js), in the same sidebar: no half-height cap, the
   voice channels fill the sidebar down to the folded Members bar. */
body.bz-members-folded :has(> #right-sidebar-users) > #right-sidebar-voice.bz-vc-on { max-height: none; flex: 1 1 auto; }
body.bz-members-folded :has(> #right-sidebar-users) > #right-sidebar-voice.bz-vc-on > .panel { flex: 1 1 auto; }
#right-sidebar-voice.bz-vc-on #voice-users { display: none; }
#right-sidebar-voice.bz-vc-on .voice-header-actions { display: flex; align-items: center; gap: 4px; margin-left: auto; }
#right-sidebar-voice:not(.bz-vc-on) #bz-voice-channel-list, #right-sidebar-voice:not(.bz-vc-on) #bz-vc-empty { display: none !important; }
#bz-voice-channel-list { flex: 0 1 auto; min-height: 0; overflow-y: auto; margin: 4px -0.5rem 0; padding: 0 0 0.25rem; }
/* No room kept for fold arrows when nothing in this list folds: the names need it. */
#bz-voice-channel-list:not(:has(.channel-collapse-arrow)) .channel-tree-slot { display: none; }
/* Haven sizes sub-channel names in its own list only (style-presence-connections.css). */
#bz-voice-channel-list .sub-channel-item .channel-name { font-size: 0.8125rem !important; font-weight: 400 !important; opacity: 0.85; }
#bz-vc-empty { font-size: 12px; color: var(--text-muted); padding: 2px 8px 6px; }
/* The same size as the Events and Game Servers + buttons. */
#bz-vc-new { display: none; padding: 3px 9px; line-height: 18px; }
body.bz-can-create #right-sidebar-voice.bz-vc-on #bz-vc-new { display: inline-block; }
.channel-voice-user { font-size: 13.5px; gap: 6px; }
.channel-voice-user .bz-cvu-name { cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.channel-voice-user .bz-cvu-badge { font-size: 11px; flex-shrink: 0; }
.channel-voice-user .bz-cvu-badge.live { cursor: pointer; }
.channel-voice-user .bz-cvu-av { width: 20px; height: 20px; border-radius: 50%; flex-shrink: 0; object-fit: cover;
  display: inline-flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 600; color: #fff; }
`;

export default {

_bzSetupVoiceChannels() {
  if (document.getElementById('bz-voice-channel-list')) return;
  const section = document.getElementById('right-sidebar-voice');
  const panel = section?.querySelector('.panel');
  if (!section || !panel) return;
  const style = document.createElement('style');
  style.id = 'bz-voice-channels-style';
  style.textContent = CSS;
  document.head.appendChild(style);
  section.classList.add('bz-vc');

  // The heading is set by _bzSplitVoiceChannels: "Voice Channels" while the
  // list is on, Haven's "Voice" otherwise.
  const title = section.querySelector('[data-i18n="right_sidebar.voice_title"]');
  if (title) {
    title.removeAttribute('data-i18n');   // so the page's translation pass leaves it alone
    this._bzVoiceTitle = { el: title, plain: title.textContent };
  }

  const actions = section.querySelector('.voice-header-actions');
  if (actions) {
    const plus = document.createElement('button');
    plus.type = 'button';
    plus.id = 'bz-vc-new';
    plus.className = 'btn-sm';
    plus.textContent = '+';
    plus.title = say('new_title', 'New voice channel');
    plus.setAttribute('aria-label', plus.title);
    plus.addEventListener('click', (e) => {
      e.stopPropagation();
      this._bzOpenCreateChannel?.({ voice: true });
    });
    actions.insertBefore(plus, actions.firstChild);
  }

  const list = document.createElement('div');
  list.id = 'bz-voice-channel-list';
  list.className = 'channel-list bz-voice-channel-list';
  const empty = document.createElement('div');
  empty.id = 'bz-vc-empty';
  empty.textContent = say('empty', 'No voice channels yet.');
  empty.style.display = 'none';
  const users = document.getElementById('voice-users');
  panel.insertBefore(list, users || null);
  panel.insertBefore(empty, users || null);
  // A channel's ... button: Haven listens for it on the left list only
  // (app-channel-context.js).
  list.addEventListener('click', (e) => {
    const btn = e.target.closest?.('.channel-more-btn');
    if (!btn) return;
    e.stopPropagation();
    const code = btn.closest('.channel-item')?.dataset.code;
    if (code) this._openChannelCtxMenu?.(code, btn);
  });

  // Stream and camera news redraws the (hidden) roster; the badges follow.
  const roster = this._renderVoiceUsers;
  if (typeof roster === 'function') {
    this._renderVoiceUsers = function (...args) {
      const out = roster.apply(this, args);
      this._bzVoiceUserFaces();
      return out;
    };
  }

  // Hiding the section, or the window getting narrow or wide, moves the
  // voice channels between the lists.
  const redraw = () => setTimeout(() => this._renderChannels?.(), 0);
  document.getElementById('hide-voice-panel')?.addEventListener('change', redraw);
  const narrow = this._bzNarrowQuery();
  if (narrow) {
    if (narrow.addEventListener) narrow.addEventListener('change', redraw);
    else narrow.addListener?.(redraw);
  }
},

_bzNarrowQuery() {
  if (this._bzNarrow === undefined) {
    this._bzNarrow = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 900px)') : null;
  }
  return this._bzNarrow;
},

// Called by _renderChannels with the top-level channels it is about to draw:
// [list, channels] pairs, one per list.
_bzSplitVoiceChannels(parents, list) {
  const right = document.getElementById('bz-voice-channel-list');
  const section = document.getElementById('right-sidebar-voice');
  const empty = document.getElementById('bz-vc-empty');
  const on = !!(right && section && section.style.display !== 'none' && !this._bzNarrowQuery()?.matches);
  if (section) section.classList.toggle('bz-vc-on', on);
  if (this._bzVoiceTitle) this._bzVoiceTitle.el.textContent = on ? say('title', 'Voice Channels') : this._bzVoiceTitle.plain;
  if (!on) {
    if (empty) empty.style.display = 'none';
    return [[list, parents]];
  }
  const hasVoice = (c) => c.voice_enabled !== 0 && c.voice_enabled !== false;
  const voice = parents.filter(hasVoice);
  if (empty) empty.style.display = voice.length ? 'none' : '';
  return [[list, parents.filter(c => !hasVoice(c))], [right, voice]];
},

// Every list of channels on the page, in page order.
_bzChannelLists() {
  return [document.getElementById('channel-list'), document.getElementById('bz-voice-channel-list')].filter(Boolean);
},

// A profile picture (or a coloured initial) by each name under a channel,
// and the badges the roster had.
_bzVoiceUserFaces() {
  const online = new Map((this._lastOnlineUsers || []).map(u => [u.id, u]));
  // The voice lists carry each picture too, for people in a channel you are
  // not viewing (the online list covers only the one you are in).
  const voiceFaces = new Map();
  for (const list of Object.values(this.voiceChannelUsers || {})) {
    for (const u of (Array.isArray(list) ? list : [])) if (u && u.avatar) voiceFaces.set(u.id, u.avatar);
  }
  const streams = this._streamInfo || [];
  const sharers = this.voice?.screenSharers;
  const cams = this.voice?.webcamUsers;
  document.querySelectorAll('.channel-voice-user').forEach(row => {
    const id = parseInt(row.dataset.userId, 10);
    this._bzVoiceUserBadges(row, id, {
      live: streams.some(s => s.sharerId === id) || !!(sharers && sharers.has(id)),
      cam: !!(cams && cams.has(id)),
    });
    if (row.querySelector('.bz-cvu-av')) return;
    this._bzVoiceUserName(row, id);
    const info = online.get(id) || (this.user && id === this.user.id ? this.user : {}) || {};
    const name = info.displayName || info.username || row.dataset.username || '?';
    const avatar = info.avatar || voiceFaces.get(id);
    let face;
    if (avatar) {
      face = document.createElement('img');
      face.src = avatar;
      face.alt = '';
      face.loading = 'lazy';
      face.addEventListener('error', () => face.replaceWith(this._bzInitialFace(name)), { once: true });
    } else {
      face = this._bzInitialFace(name);
    }
    face.classList.add('bz-cvu-av');
    row.insertBefore(face, row.firstChild);
  });
},

_bzVoiceUserBadges(row, id, { live, cam }) {
  row.querySelectorAll('.bz-cvu-badge').forEach(b => b.remove());
  if (cam) {
    const b = document.createElement('span');
    b.className = 'bz-cvu-badge cam';
    b.textContent = '📹';
    b.title = say('camera_on', 'Camera on');
    row.appendChild(b);
  }
  if (live) {
    const b = document.createElement('span');
    b.className = 'bz-cvu-badge live';
    b.textContent = '🔴';
    b.title = say('live_title', 'Sharing their screen. Click to watch.');
    b.addEventListener('click', (e) => { e.stopPropagation(); this._watchStream?.(id); });
    row.appendChild(b);
  }
},

// The name opens their profile, as in the roster. Haven writes the name as
// bare text in the row; it gets a span of its own here.
_bzVoiceUserName(row, id) {
  if (row.dataset.isBot === 'true' || isNaN(id)) return;
  const text = [...(row.childNodes || [])].find(n => n.nodeType === 3 && n.textContent.trim());
  if (!text) return;
  const span = document.createElement('span');
  span.className = 'bz-cvu-name';
  span.textContent = text.textContent;
  text.replaceWith(span);
  span.addEventListener('click', (e) => {
    e.stopPropagation();
    this._profilePopupAnchor = span;
    this.socket?.emit('get-user-profile', { userId: id });
  });
},

_bzInitialFace(name) {
  const el = document.createElement('span');
  el.className = 'bz-cvu-av';
  el.textContent = String(name).charAt(0).toUpperCase();
  el.style.backgroundColor = this._getUserColor ? this._getUserColor(name) : 'var(--accent)';
  return el;
},

};
