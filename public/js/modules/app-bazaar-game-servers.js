// Bizarre Bazaar fork: Game Servers (src/bazaarGameServers.js). A sidebar
// section under Events listing the community's game servers: name, a dot for
// up or down, and how many are playing. Clicking one opens its forum post.
// The admin adds one with its address and the post's link; the rest is asked
// of the game server itself.

const say = (key, english, params) => {
  const v = typeof t === 'function' ? t(`bazaar_game_servers.${key}`, params) : null;
  if (v && v !== `bazaar_game_servers.${key}`) return v;
  return params ? english.replace(/\{(\w+)\}/g, (_, k) => (params[k] ?? '')) : english;
};

const ERRORS = {
  not_allowed: 'Only the admin can change game servers.',
  game_unknown: 'Pick a game.',
  address_bad: 'That address does not look right. Type it the way players do, like mc.example.com or mc.example.com:25565.',
  post_link_bad: 'Paste the link to a forum post: right-click the post and pick Copy Link.',
  post_not_found: 'That post could not be found.',
  not_found: 'That server is gone.',
  failed: 'Something went wrong.',
};
const REASONS = { unreachable: 'Not answering', timeout: 'Not answering', 'no-route': 'Not set up on the proxy', bad_address: 'Address not understood' };

const CSS = `
/* The same size as Events' + (halfway between the two sizes they had). */
#bazaar-game-servers-new { margin-left:auto; padding:3px 9px; line-height:18px; }
.bz-gs-empty { font-size:12px; color:var(--text-muted); padding:2px 8px 6px; }
.bz-gs-row { position:relative; display:flex; align-items:center; }
.bz-gs-item { display:flex; align-items:center; gap:8px; flex:1; min-width:0; text-align:left; background:none; border:0;
  border-radius:var(--radius-sm); padding:5px 8px; cursor:pointer; color:var(--text-primary); font:inherit; }
.bz-gs-item:hover { background:var(--bg-hover); }
.bz-gs-item.no-post { cursor:default; }
.bz-gs-icon { width:20px; height:20px; border-radius:4px; flex:none; image-rendering:pixelated; }
.bz-gs-dot { width:8px; height:8px; border-radius:50%; flex:none; background:var(--text-muted); }
.bz-gs-dot.up { background:var(--success); box-shadow:0 0 4px var(--success); }
.bz-gs-dot.down { background:var(--danger); }
.bz-gs-text { display:flex; flex-direction:column; min-width:0; flex:1; }
.bz-gs-name { font-size:13px; font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.bz-gs-meta { font-size:11px; color:var(--text-muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.bz-gs-count { font-size:12px; color:var(--text-secondary); flex:none; font-variant-numeric:tabular-nums; }
.bz-gs-edit { display:none; position:absolute; right:4px; top:50%; transform:translateY(-50%); }
.bz-gs-row:hover .bz-gs-edit { display:block; }
.bz-gs-row:hover .bz-gs-count { visibility:hidden; }
#bz-gs-form .modal { width:min(440px, 94vw); }
#bz-gs-form label { display:block; font-size:12px; color:var(--text-secondary); margin:10px 0 4px; }
#bz-gs-form input, #bz-gs-form select { width:100%; box-sizing:border-box; }
#bz-gs-form .bz-gs-hint { font-size:11px; color:var(--text-muted); margin-top:3px; }
#bz-gs-form .bz-gs-preview { margin-top:12px; font-size:12px; padding:8px; border-radius:var(--radius-sm); background:var(--bg-tertiary); display:none; }
#bz-gs-form .bz-gs-error { color:var(--danger); font-size:12px; margin-top:8px; min-height:1em; }
#bz-gs-form .bz-gs-buttons { display:flex; gap:8px; margin-top:14px; align-items:center; }
#bz-gs-form .bz-gs-buttons .spacer { flex:1; }
`;

export default {

_bazaarSetupGameServers() {
  this._bzGameServers = [];
  this._bzGameServersCanManage = false;
  this._bzGameList = [{ id: 'minecraft', label: 'Minecraft' }];
  const style = document.createElement('style');
  style.id = 'bz-gs-style';
  style.textContent = CSS;
  document.head.appendChild(style);

  const label = document.getElementById('bazaar-game-servers-label');
  if (label) label.textContent = say('section', 'Game Servers');
  const add = document.getElementById('bazaar-game-servers-new');
  if (add) add.title = say('add_title', 'Add a game server');

  const body = document.getElementById('bazaar-game-servers-body');
  const arrow = document.getElementById('bazaar-game-servers-arrow');
  let collapsed = false;
  try { collapsed = localStorage.getItem('haven_bazaar_game_servers_collapsed') === '1'; } catch { /* storage blocked */ }
  if (collapsed) { body?.classList.add('collapsed'); arrow?.classList.add('collapsed'); }
  document.getElementById('bazaar-game-servers-toggle')?.addEventListener('click', (e) => {
    if (e.target.closest('#bazaar-game-servers-new')) return;
    const now = body.classList.toggle('collapsed');
    arrow?.classList.toggle('collapsed', now);
    try { localStorage.setItem('haven_bazaar_game_servers_collapsed', now ? '1' : '0'); } catch { /* storage blocked */ }
  });
  add?.addEventListener('click', () => this._bzGameServerForm(null));

  let pending = null;
  const refresh = () => { clearTimeout(pending); pending = setTimeout(() => this._bzGameServersFetch(), 200); };
  this.socket.on('connect', refresh);
  this.socket.on('bazaar-game-servers-changed', refresh);
  this.socket.on('channels-list', refresh); // joining or leaving a channel changes what is visible
  if (this.socket.connected) refresh();
},

_bzGameServersFetch() {
  this.socket.emit('bazaar-game-servers-list', {}, (r) => {
    if (!r || r.error) return;
    this._bzGameServers = r.servers || [];
    this._bzGameServersCanManage = !!r.canManage;
    if (Array.isArray(r.games) && r.games.length) this._bzGameList = r.games;
    this._bzGameServersRender();
  });
},

_bzGameServersRender() {
  const section = document.getElementById('bazaar-game-servers-section');
  const list = document.getElementById('bazaar-game-servers-list');
  const count = document.getElementById('bazaar-game-servers-count');
  const add = document.getElementById('bazaar-game-servers-new');
  if (!section || !list) return;
  const servers = this._bzGameServers || [];
  const manage = this._bzGameServersCanManage;
  // Nobody needs an empty section, except the admin, to add the first one.
  section.style.display = servers.length || manage ? '' : 'none';
  if (add) add.style.display = manage ? '' : 'none';
  if (count) count.textContent = servers.length ? `(${servers.length})` : '';
  const esc = (s) => this._escapeHtml(String(s ?? ''));
  if (!servers.length) {
    list.innerHTML = `<div class="bz-gs-empty">${esc(say('none_yet', 'No game servers yet.'))}</div>`;
    return;
  }
  list.innerHTML = servers.map((s) => {
    const dot = s.online === true ? 'up' : s.online === false ? 'down' : '';
    const players = s.online && s.players && s.players.online !== null
      ? `${s.players.online}${s.players.max !== null ? `/${s.players.max}` : ''}` : '';
    const meta = s.online === true
      ? [s.gameName || s.gameLabel, s.version].filter(Boolean).join(' · ')
      : s.online === false ? say(`reason_${(s.reason || 'unreachable').replace(/-/g, '_')}`, REASONS[s.reason] || 'Offline')
        : say('checking', 'Checking…');
    const tip = [
      s.name,
      s.online === true && s.map ? say('map', 'Map: {map}', { map: s.map }) : '',
      s.online === true && s.sample && s.sample.length ? say('playing', 'Playing: {names}', { names: s.sample.join(', ') }) : '',
      manage && s.address ? s.address : '',
      s.post ? (s.post.title ? say('opens_titled', 'Opens "{title}" in #{channel}', { title: s.post.title, channel: s.post.channelName })
        : say('opens', 'Opens the post in #{channel}', { channel: s.post.channelName })) : '',
    ].filter(Boolean).join('\n');
    return `<div class="bz-gs-row" data-id="${s.id}">
      <button type="button" class="bz-gs-item${s.post ? '' : ' no-post'}" title="${esc(tip)}">
        ${s.favicon ? `<img class="bz-gs-icon" src="${esc(s.favicon)}" alt="">` : ''}
        <span class="bz-gs-dot ${dot}"></span>
        <span class="bz-gs-text"><span class="bz-gs-name">${esc(s.name)}</span><span class="bz-gs-meta">${esc(meta)}</span></span>
        <span class="bz-gs-count">${esc(players)}</span>
      </button>
      ${manage ? `<button type="button" class="btn-sm bz-gs-edit" title="${esc(say('edit_title', 'Change'))}">✎</button>` : ''}
    </div>`;
  }).join('');
  list.querySelectorAll('.bz-gs-row').forEach((row) => {
    const s = servers.find((x) => x.id === Number(row.dataset.id));
    row.querySelector('.bz-gs-item').addEventListener('click', () => {
      if (s && s.post) this._bazaarOpenThreadLink(s.post.code, s.post.messageId);
    });
    row.querySelector('.bz-gs-edit')?.addEventListener('click', (e) => { e.stopPropagation(); this._bzGameServerForm(s); });
  });
},

// The add / change form. `server` is null for a new one.
_bzGameServerForm(server) {
  let overlay = document.getElementById('bz-gs-form');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'bz-gs-form';
    overlay.innerHTML = '<div class="modal"></div>';
    let downOnBackdrop = false;
    overlay.addEventListener('mousedown', (e) => { downOnBackdrop = e.target === overlay; });
    overlay.addEventListener('click', (e) => { if (e.target === overlay && downOnBackdrop) overlay.style.display = 'none'; });
    document.body.appendChild(overlay);
  }
  const esc = (s) => this._escapeHtml(String(s ?? ''));
  const s = server || {};
  const postLink = s.post ? `${location.origin}/app.html?channel=${encodeURIComponent(s.post.code)}&message=${s.post.messageId}` : '';
  const modal = overlay.querySelector('.modal');
  modal.innerHTML = `
    <h3>${esc(server ? say('edit_heading', 'Change game server') : say('add_heading', 'Add a game server'))}</h3>
    <label for="bz-gs-game">${esc(say('game', 'Game'))}</label>
    <select id="bz-gs-game">${this._bzGameList.map((g) => `<option value="${esc(g.id)}"${g.id === (s.game || 'minecraft') ? ' selected' : ''}>${esc(g.label)}</option>`).join('')}</select>
    <label for="bz-gs-address">${esc(say('address', 'Address'))}</label>
    <input id="bz-gs-address" type="text" autocomplete="off" spellcheck="false" placeholder="play.example.com" value="${esc(s.address || '')}">
    <div class="bz-gs-hint">${esc(say('address_hint', 'What players type to connect (for Steam games, the query port if it differs; 27015 if none is given). The name and player count are read from the server.'))}</div>
    <label for="bz-gs-post">${esc(say('post', 'Forum post'))}</label>
    <input id="bz-gs-post" type="text" autocomplete="off" spellcheck="false" placeholder="https://…/app.html?channel=…&message=…" value="${esc(postLink)}">
    <div class="bz-gs-hint">${esc(say('post_hint', 'Right-click the server\'s post and pick Copy Link, then paste it here. Clicking the server opens this post.'))}</div>
    <div class="bz-gs-preview"></div>
    <div class="bz-gs-error"></div>
    <div class="bz-gs-buttons">
      ${server ? `<button type="button" class="btn-sm" data-act="up" title="${esc(say('move_up', 'Move up'))}">▲</button>
        <button type="button" class="btn-sm" data-act="down" title="${esc(say('move_down', 'Move down'))}">▼</button>
        <button type="button" class="btn-sm btn-danger" data-act="delete">${esc(say('delete', 'Remove'))}</button>` : ''}
      <span class="spacer"></span>
      <button type="button" class="btn-sm" data-act="test">${esc(say('test', 'Test'))}</button>
      <button type="button" class="btn-sm" data-act="cancel">${esc(say('cancel', 'Cancel'))}</button>
      <button type="button" class="btn-sm btn-primary" data-act="save">${esc(say('save', 'Save'))}</button>
    </div>`;
  const $ = (sel) => modal.querySelector(sel);
  const err = $('.bz-gs-error');
  const preview = $('.bz-gs-preview');
  const values = () => ({ id: server ? server.id : undefined, game: $('#bz-gs-game').value, address: $('#bz-gs-address').value.trim(), post: $('#bz-gs-post').value.trim() });
  const fail = (r) => { err.textContent = say(`error_${r && r.error}`, ERRORS[r && r.error] || ERRORS.failed); };
  const close = () => { overlay.style.display = 'none'; };
  const busy = (on) => modal.querySelectorAll('button').forEach((b) => { b.disabled = on; });

  modal.querySelector('[data-act="cancel"]').addEventListener('click', close);
  modal.querySelector('[data-act="test"]').addEventListener('click', () => {
    err.textContent = '';
    preview.style.display = 'block';
    preview.textContent = say('testing', 'Asking the server…');
    busy(true);
    this.socket.emit('bazaar-game-server-test', values(), (r) => {
      busy(false);
      if (!r || r.error) { preview.style.display = 'none'; return fail(r); }
      const st = r.status || {};
      const lines = st.online
        ? [`🟢 ${st.name || '?'}`,
          st.players && st.players.online !== null ? say('players_line', '{online} of {max} playing', { online: st.players.online, max: st.players.max ?? '?' }) : '',
          st.sample && st.sample.length ? st.sample.join(', ') : '',
          st.gameName ? st.gameName : '',
          st.map ? say('map', 'Map: {map}', { map: st.map }) : '',
          st.version ? say('version_line', 'Version {v}', { v: st.version }) : '']
        : [`🔴 ${say(`reason_${(st.reason || 'unreachable').replace(/-/g, '_')}`, REASONS[st.reason] || 'Offline')}`];
      if (r.post) lines.push(r.post.title ? say('post_line_titled', 'Post: "{title}" in #{channel}', { title: r.post.title, channel: r.post.channelName })
        : say('post_line', 'Post in #{channel}', { channel: r.post.channelName }));
      preview.textContent = lines.filter(Boolean).join('\n');
      preview.style.whiteSpace = 'pre-line';
      if (r.postError) fail({ error: r.postError });
    });
  });
  modal.querySelector('[data-act="save"]').addEventListener('click', () => {
    err.textContent = '';
    busy(true);
    this.socket.emit('bazaar-game-server-save', values(), (r) => {
      busy(false);
      if (!r || r.error) return fail(r);
      close();
      this._bzGameServersFetch();
    });
  });
  modal.querySelector('[data-act="delete"]')?.addEventListener('click', async () => {
    const ok = await this._showConfirmModal?.(say('delete_confirm', 'Remove {name} from Game Servers?', { name: server.name }), '', { danger: true, confirmLabel: say('delete', 'Remove') });
    if (!ok) return;
    this.socket.emit('bazaar-game-server-delete', { id: server.id }, (r) => {
      if (!r || r.error) return fail(r);
      close();
      this._bzGameServersFetch();
    });
  });
  modal.querySelectorAll('[data-act="up"], [data-act="down"]').forEach((b) => b.addEventListener('click', () => {
    this.socket.emit('bazaar-game-server-move', { id: server.id, dir: b.dataset.act === 'up' ? -1 : 1 }, (r) => {
      if (!r || r.error) return fail(r);
      this._bzGameServersFetch();
    });
  }));
  overlay.style.display = 'flex';
  setTimeout(() => $('#bz-gs-address')?.focus(), 30);
},

};
