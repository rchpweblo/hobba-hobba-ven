// Bizarre Bazaar fork: Discord-style unread marks in the channel sidebar.
//
// Upstream put a red count of every unread message on a channel, so a busy
// channel looked like it was full of pings. Now, on server channels (DMs keep
// their counts):
// - a red number first, only for what mentions you (see below);
// - an accent-coloured dot when anything is unread: the channel itself, a
//   thread you follow, or a forum post you follow (replies in other posts
//   show only in the forum's own list);
// - then 🧵 if a thread you follow has replies you have not seen,
// - then 💬 if a forum post you follow has replies you have not seen.
// The red number counts @you, a reply to you, @everyone / @here, and a role
// you hold, in the channel or its threads.
// A muted channel shows no dot or marks, but still the red number.
// Collapsed parents, categories and tag groups show the sum of what is
// folded inside them. The tab title shows the mention count, or a • when
// something is unread but nothing mentions you.
//
// Then, in orange, how many threads (🧵) or forum posts (💬) were started
// since you last opened the list of them: a forum's posts are the forum
// itself, a channel's threads are in its Threads list (the 🧵 button in the
// channel header, which shows the same orange number). Opening that list
// clears it (src/bazaarNewItems.js keeps when, for every device).
//
// "Follow" is Haven's rule: you started the thread, replied in it, or opened
// it. The server sends the mentions and thread news when you connect
// (bazaar-unread-marks, src/bazaarUnreadMarks.js); new messages are counted
// here as they arrive.

const MARK_CSS = `
.channel-item:not(.dm-item) > .channel-badge:not(.bz-mention-count),
.channel-item:not(.dm-item) > .channel-thread-dot,
.channel-item:not(.dm-item) > .channel-forum-dot,
.category-label > .channel-badge-bubble,
.sub-tag-label > .channel-badge-bubble { display: none !important; }
.bz-marks { display: inline-flex; align-items: center; gap: 0.25rem; margin-left: auto; flex-shrink: 0; }
.bz-marks + .bz-marks { margin-left: 0.25rem; }
.bz-mark-dot { width: 0.5rem; height: 0.5rem; border-radius: 50%; background: var(--accent); flex-shrink: 0; }
.bz-mark-emoji { font-size: 0.75rem; line-height: 1; }
.bz-marks .bz-mention-count { margin: 0; }
.bz-marks .bz-mention-count.bz-opens-thread { cursor: pointer; }
.bz-marks .channel-badge.bz-new-count { background: var(--bz-new-color, #f0883e); color: #fff; margin: 0; white-space: nowrap; }
.bz-new-count .bz-new-emoji { font-size: 0.625rem; margin-left: 0.125rem; }
#threads-toggle-btn { position: relative; }
#threads-toggle-btn .bz-threads-new-badge {
  position: absolute; bottom: -0.25rem; right: -0.25rem; min-width: 1rem; height: 1rem; padding: 0 0.25rem;
  border-radius: 999px; background: var(--bz-new-color, #f0883e); color: #fff;
  font-size: 0.625rem; font-weight: 700; line-height: 1rem; text-align: center; pointer-events: none;
}
`;

// Muted by you, or muted by default on this server (4.32's _mutedChannelList).
const mutedCodes = (app) => {
  if (app._mutedChannelList) return new Set(app._mutedChannelList());
  try { return new Set(JSON.parse(localStorage.getItem('haven_muted_channels') || '[]')); }
  catch { return new Set(); }
};

export default {

_bazaarSetupUnreadMarks() {
  if (this._bzMarksReady) return;
  this._bzMarksReady = true;
  if (!this._bzMentionIds) this._bzMentionIds = new Map(); // code -> Set of message ids
  if (!this._bzForumNews) this._bzForumNews = new Map(); // forum post id -> { code, count }
  if (!this._bzNewItems) this._bzNewItems = new Map(); // code -> { threads, posts } (the orange badge)
  this._bzFirstReply = new Map(); // parent id -> whether you follow it, from the reply before thread-updated
  if (!document.getElementById('bz-unread-marks-style')) {
    const style = document.createElement('style');
    style.id = 'bz-unread-marks-style';
    style.textContent = MARK_CSS;
    document.head.appendChild(style);
  }

  // Upstream's painters run first; the marks are drawn after them.
  const after = (name, fn) => {
    const orig = this[name];
    if (typeof orig !== 'function') return;
    this[name] = function (...args) {
      const out = orig.apply(this, args);
      try { fn.apply(this, args); } catch (err) { console.warn(`[Unread marks] after ${name}`, err); }
      return out;
    };
  };
  for (const name of ['_renderChannels', '_updateBadge', '_updateNestedIndicators', '_updateThreadDot', '_updateForumDot']) {
    after(name, () => this._bzQueuePaint());
  }
  after('_updateTabTitle', () => this._bzTabTitle());
  // Opening a channel reads it, and its mentions with it. A forum is its own
  // list of posts, so opening it sees the new ones.
  after('switchChannel', (code) => {
    if (!code) return;
    this._bzClearMentions(code);
    if (this._bzIsForum(code)) this._bzNewsSeen(code, 'post');
    this._bzPaintThreadsNew();
  });
  // The channel's Threads list.
  document.getElementById('threads-toggle-btn')?.addEventListener('click', () => {
    if (this.currentChannel) this._bzNewsSeen(this.currentChannel, 'thread');
  });

  const s = this.socket;
  if (!s) return;
  s.on('bazaar-unread-marks', (data) => this._bzTakeMarks(data));
  s.on('new-message', (data) => this._bzOnMessage(data));
  s.on('new-thread-message', (data) => this._bzOnThreadReply(data));
  s.on('thread-updated', (data) => this._bzOnThreadUpdated(data));
  s.on('bazaar-news-seen', (data) => data && this._bzNewsSeenHere(data.code, data.kind));
  // Read on another device or tab.
  s.on('channel-read', (data) => data && this._bzClearMentions(data.channelCode, data.messageId));
  s.on('thread-read', (data) => data && this._bzThreadRead(data.parentId));
  // Opened here.
  s.on('thread-messages', (data) => data && this._bzThreadRead(data.parentId));
  // Muted or unfollowed, here or on another device: no 💬 for it any more.
  const drop = (id) => { if (this._bzForumNews.delete(Number(id))) this._bzQueuePaint(); };
  s.on('topic-muted', (data) => { if (data && data.muted) drop(data.topicId); });
  s.on('bz-topic-followed', (data) => { if (data && !data.followed) drop(data.topicId); });
  // Marked read here or on another device (see _bzMarkThreadsRead).
  s.on('bazaar-threads-read', (data) => data && this._bzThreadsReadHere(Array.isArray(data.codes) ? data.codes : null));
  // "Mark read" on one row of the Threads list cleared upstream's chip but
  // left the 💬 and the thread's mentions on this device.
  const markOne = this._markThreadListRead;
  if (typeof markOne === 'function') {
    this._markThreadListRead = function (parentId) {
      const id = Number(parentId);
      const code = this._threadUnread?.get(id)?.code || this._bzForumNews.get(id)?.code || this.currentChannel;
      const out = markOne.call(this, parentId);
      try {
        this._bzThreadRead(id);
        if (code) this._clearThreadMentionsForParent?.(code, id);
      } catch (err) { console.warn('[Unread marks] thread list mark read', err); }
      return out;
    };
  }
  // The current channel's mentions are read once the page is looked at, and
  // a forum's new posts.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    const code = this.currentChannel;
    if (code && this._bzIsForum(code) && this._bzNewItems.get(code)?.posts) this._bzNewsSeen(code, 'post');
    this._bzQueuePaint();
  });
},

// Sent on connect, right after the channel list: every server channel's
// mentions and thread news, which replace what is held here.
_bzTakeMarks(data) {
  const all = data && data.channels;
  if (!all || typeof all !== 'object') return;
  if (!this._threadUnread) this._threadUnread = new Map();
  for (const [code, m] of Object.entries(all)) {
    if (!m) continue;
    const threads = Math.max(0, Number(m.newThreads) || 0);
    const posts = Math.max(0, Number(m.newPosts) || 0);
    if (threads || posts) this._bzNewItems.set(code, { threads, posts });
    else this._bzNewItems.delete(code);
    const ids = Array.isArray(m.mentions) ? m.mentions.map(Number).filter(Number.isInteger) : [];
    if (ids.length) this._bzMentionIds.set(code, new Set(ids));
    else this._bzMentionIds.delete(code);
    const store = m.forum ? this._bzForumNews : this._threadUnread;
    for (const [id, e] of store) if (e.code === code && (m.forum || e.followed)) store.delete(id);
    for (const n of (Array.isArray(m.news) ? m.news : [])) {
      const id = Number(n && n.parentId);
      if (!Number.isInteger(id) || !(n.count > 0)) continue;
      store.set(id, m.forum ? { code, count: n.count } : { code, count: n.count, followed: true });
    }
  }
  // The forum on screen is seen already: on a reload or reconnect these
  // counts come after switchChannel told the server so.
  const here = this.currentChannel;
  if (here && !document.hidden && this._bzIsForum(here) && this._bzNewItems.get(here)?.posts) this._bzNewsSeen(here, 'post');
  this._bzQueuePaint();
  this._bzPaintThreadsNew();
},

_bzServerChannel(code) {
  const ch = (this.channels || []).find(c => c.code === code);
  return ch && !ch.is_dm ? ch : null;
},

// A message you are not looking at that mentions you. Muted channels count
// too: upstream counts nothing there, so this is done here for every channel.
_bzOnMessage(data) {
  const msg = data && data.message;
  const code = data && data.channelCode;
  if (!msg || !code || !this.user || msg.user_id === this.user.id) return;
  if (!this._bzServerChannel(code)) return;
  // A new forum post: seen if you are looking at the forum.
  if (this._bzIsForum(code) && !msg.thread_id) {
    if (code === this.currentChannel && !document.hidden) this._bzNewsSeen(code, 'post');
    else this._bzAddNew(code, 'posts');
  }
  if (code === this.currentChannel && !document.hidden) return;
  if (!this._mentionsIsForMe?.(msg)) return;
  const id = Number(msg.id);
  if (!Number.isInteger(id)) return;
  if (!this._bzMentionIds.has(code)) this._bzMentionIds.set(code, new Set());
  this._bzMentionIds.get(code).add(id);
  this._bzQueuePaint();
},

_bzOnThreadReply(data) {
  const msg = data && data.message;
  // Who follows it, for the thread-updated that comes next (a new thread?).
  const pid = Number(data && data.parentId);
  if (msg && this.user && Number.isInteger(pid)) {
    this._bzFirstReply.set(pid, Array.isArray(data.followerIds) && data.followerIds.includes(this.user.id));
    if (this._bzFirstReply.size > 200) this._bzFirstReply.delete(this._bzFirstReply.keys().next().value);
  }
  if (!msg || !this.user || msg.user_id === this.user.id) return;
  const code = data.channelCode;
  const parentId = Number(data.parentId);
  if (!this._bzServerChannel(code) || !Number.isInteger(parentId)) return;
  if (this._threadIsOpen?.(parentId)) return;
  const followed = Array.isArray(data.followerIds) && data.followerIds.includes(this.user.id);
  // Upstream leaves forum replies out of its thread marks.
  if (followed && this._isForumCode?.(code)) {
    const e = this._bzForumNews.get(parentId) || { code, count: 0 };
    e.count += 1;
    this._bzForumNews.set(parentId, e);
  }
  // Upstream skips the thread bell in a muted channel; the red number still
  // counts it.
  if (mutedCodes(this).has(code) && (this._mentionsIsForMe?.(msg) || data.threadStartedFor === this.user.id)) {
    this._recordThreadMention?.(code, parentId, msg);
  }
  this._bzQueuePaint();
},

// A thread's first reply starts it: a new thread in that channel, unless it
// is yours, on your message, or one you follow, or its Threads list is open.
_bzOnThreadUpdated(data) {
  const code = data && data.channelCode;
  const pid = Number(data && data.parentId);
  const th = data && data.thread;
  const followed = this._bzFirstReply.get(pid);
  this._bzFirstReply.delete(pid);
  if (!th || th.count !== 1 || !this.user || th.senderId === this.user.id) return;
  if (!this._bzServerChannel(code) || this._bzIsForum(code) || followed) return;
  const list = document.getElementById('threads-list-modal');
  if (code === this.currentChannel && list && list.style.display !== 'none' && !document.hidden) {
    this._bzNewsSeen(code, 'thread');
    return;
  }
  this._bzAddNew(code, 'threads');
},

_bzIsForum(code) {
  return !!this._bzServerChannel(code)?.is_forum;
},

_bzAddNew(code, field) {
  const e = this._bzNewItems.get(code) || { threads: 0, posts: 0 };
  e[field] = Math.min(99, e[field] + 1);
  this._bzNewItems.set(code, e);
  this._bzQueuePaint();
  if (field === 'threads' && code === this.currentChannel) this._bzPaintThreadsNew();
},

// The list was opened here: tell the server (and so every device).
_bzNewsSeen(code, kind) {
  if (!code) return;
  this.socket?.emit?.('bazaar-news-seen', { code, kind });
  this._bzNewsSeenHere(code, kind);
},

_bzNewsSeenHere(code, kind) {
  const e = this._bzNewItems.get(code);
  if (!e) return;
  e[kind === 'post' ? 'posts' : 'threads'] = 0;
  if (!e.threads && !e.posts) this._bzNewItems.delete(code);
  this._bzQueuePaint();
  this._bzPaintThreadsNew();
},

// The orange number on the channel header's Threads button.
_bzPaintThreadsNew() {
  const btn = document.getElementById('threads-toggle-btn');
  if (!btn) return;
  const code = this.currentChannel;
  const n = (code && !mutedCodes(this).has(code) && this._bzNewItems.get(code)?.threads) || 0;
  let badge = btn.querySelector('.bz-threads-new-badge');
  if (!n) { badge?.remove(); return; }
  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'bz-threads-new-badge';
    btn.appendChild(badge);
  }
  badge.textContent = n > 9 ? '9+' : String(n);
  badge.title = t(n === 1 ? 'bazaar_unread.new_threads_one' : 'bazaar_unread.new_threads_other', { count: n });
},

_bzThreadRead(parentId) {
  const id = Number(parentId);
  if (!Number.isInteger(id)) return;
  if (this._bzForumNews.delete(id)) this._bzQueuePaint();
},

// Up to and including `upToId`, or all of them.
_bzClearMentions(code, upToId) {
  const set = code && this._bzMentionIds.get(code);
  if (!set) return;
  const upTo = Number(upToId) || 0;
  for (const id of [...set]) if (!upTo || id <= upTo) set.delete(id);
  if (!set.size) this._bzMentionIds.delete(code);
  this._bzQueuePaint();
},

// "Mark as Read" (one channel) or "Mark everything as read" (code null):
// upstream moves the channel's read position; this reads its threads and
// forum posts as well, on the server and on every device.
_bzMarkThreadsRead(code = null) {
  this.socket?.emit?.('bazaar-mark-threads-read', code ? { code } : { all: true });
  this._bzThreadsReadHere(code ? [code] : null);
},

// Clears every mark of the given channels (null: all of them) on this device.
_bzThreadsReadHere(codes) {
  const want = codes ? new Set(codes) : null;
  const hit = (c) => !!c && (!want || want.has(c));
  for (const c of [...this._bzMentionIds.keys()]) if (hit(c)) this._bzMentionIds.delete(c);
  for (const c of [...this._bzNewItems.keys()]) if (hit(c)) this._bzNewItems.delete(c);
  this._bzPaintThreadsNew();
  for (const [id, e] of [...this._bzForumNews]) if (hit(e.code)) this._bzForumNews.delete(id);
  for (const [id, e] of [...(this._threadUnread || new Map())]) {
    if (!hit(e.code)) continue;
    if (typeof this._clearThreadUnread === 'function') this._clearThreadUnread(id);
    else this._threadUnread.delete(id);
  }
  if (!this._threadMentions) {
    try { this._threadMentions = JSON.parse(localStorage.getItem('haven_thread_mentions') || '{}'); }
    catch { this._threadMentions = {}; }
  }
  for (const c of Object.keys(this._threadMentions)) if (hit(c)) this._clearThreadMentionsForChannel?.(c);
  for (const c of Object.keys(this.forumUnread || {})) {
    if (!hit(c)) continue;
    this._forumMarkAllRead?.(c);
    if ((this.forumUnread[c] || 0) > 0) { this.forumUnread[c] = 0; this._updateForumDot?.(c); }
  }
  this._bzQueuePaint();
  this._updateTabTitle?.();
  this._updateDesktopBadge?.();
},

// Whether a channel shows any mark, for the menu's "Mark as Read".
_bzHasMarks(code) {
  if (!code || !this._bzMentionIds) return false;
  const st = this._bzState(code, new Set());
  return st.unread || st.mentions > 0 || st.newThreads > 0 || st.newPosts > 0;
},

// What one channel has: { mentions, unread, thread, forum, newThreads,
// newPosts } (muted: only mentions).
_bzState(code, muted) {
  if (code === this.currentChannel && !document.hidden) this._bzMentionIds.delete(code);
  const mentions = (this._bzMentionIds.get(code)?.size || 0) + (((this._threadMentions || {})[code]) || []).length;
  if (muted.has(code)) return { mentions, unread: false, thread: false, forum: false, newThreads: 0, newPosts: 0 };
  const fresh = this._bzNewItems.get(code) || { threads: 0, posts: 0 };
  let thread = false;
  for (const e of (this._threadUnread || new Map()).values()) if (e.code === code && e.followed && e.count > 0) { thread = true; break; }
  let forum = false;
  for (const e of this._bzForumNews.values()) if (e.code === code && e.count > 0) { forum = true; break; }
  // Not Haven's own forum count (forumUnread): that is every post you have not
  // caught up on, so a reply in one you do not follow lit the dot too.
  const main = (this.unreadCounts?.[code] || 0) > 0;
  return { mentions, unread: main || thread || forum, thread, forum, newThreads: fresh.threads, newPosts: fresh.posts };
},

_bzMerge(states) {
  return states.reduce((a, b) => ({
    mentions: a.mentions + b.mentions,
    unread: a.unread || b.unread,
    thread: a.thread || b.thread,
    forum: a.forum || b.forum,
    newThreads: a.newThreads + (b.newThreads || 0),
    newPosts: a.newPosts + (b.newPosts || 0),
  }), { mentions: 0, unread: false, thread: false, forum: false, newThreads: 0, newPosts: 0 });
},

_bzMarksHtml(st, opensThread) {
  // The red number first (the user's choice), then the orange new threads
  // and posts, then the dot, 🧵 and 💬.
  let html = '';
  if (st.mentions > 0) {
    const title = t(st.mentions === 1 ? 'bazaar_unread.mentions_one' : 'bazaar_unread.mentions_other', { count: st.mentions });
    html += `<span class="channel-badge bz-mention-count${opensThread ? ' bz-opens-thread' : ''}" title="${this._escapeHtml(title)}">${st.mentions > 99 ? '99+' : st.mentions}</span>`;
  }
  const fresh = (n, kind, emoji) => {
    if (!(n > 0)) return '';
    const title = t(`bazaar_unread.new_${kind}_${n === 1 ? 'one' : 'other'}`, { count: n });
    return `<span class="channel-badge bz-new-count bz-new-${kind}" title="${this._escapeHtml(title)}">${n > 99 ? '99+' : n}<span class="bz-new-emoji">${emoji}</span></span>`;
  };
  html += fresh(st.newThreads, 'threads', '🧵') + fresh(st.newPosts, 'posts', '💬');
  if (st.unread) html += `<span class="bz-mark-dot" title="${this._escapeHtml(t('bazaar_unread.unread'))}"></span>`;
  if (st.thread) html += `<span class="bz-mark-emoji bz-mark-thread" title="${this._escapeHtml(t('bazaar_unread.thread'))}">🧵</span>`;
  if (st.forum) html += `<span class="bz-mark-emoji bz-mark-forum" title="${this._escapeHtml(t('bazaar_unread.forum'))}">💬</span>`;
  return html;
},

_bzSetMarks(el, st, opensThread = null) {
  let box = el.querySelector(':scope > .bz-marks');
  const html = this._bzMarksHtml(st, !!opensThread);
  if (!html) { box?.remove(); return; }
  if (!box) {
    box = document.createElement('span');
    box.className = 'bz-marks';
    el.appendChild(box);
  }
  if (box.innerHTML !== html) box.innerHTML = html;
  box.onclick = opensThread
    ? (e) => { if (e.target.closest('.bz-mention-count')) { e.stopPropagation(); this._openThreadMentionFrom?.(opensThread); } }
    : null;
},

// Many updates arrive together (a channel list, a burst of messages); the
// sidebar is drawn once for them.
_bzQueuePaint() {
  if (this._bzPaintQueued) return;
  this._bzPaintQueued = true;
  setTimeout(() => { this._bzPaintQueued = false; this._bzPaintAll(); }, 0);
},

_bzPaintAll() {
  const channels = (this.channels || []).filter(c => !c.is_dm);
  const muted = mutedCodes(this);
  const own = new Map(channels.map(c => [c.code, this._bzState(c.code, muted)]));
  const subs = new Map();
  for (const c of channels) if (c.parent_channel_id) (subs.get(c.parent_channel_id) || subs.set(c.parent_channel_id, []).get(c.parent_channel_id)).push(c);
  // A row and, when its sub-channels are folded, everything under it.
  const rowState = (c) => {
    const kids = subs.get(c.id) || [];
    const folded = kids.length && localStorage.getItem(`haven_subs_collapsed_${c.code}`) !== 'false'; // folded until opened
    return folded ? this._bzMerge([own.get(c.code), ...kids.map(k => own.get(k.code))]) : own.get(c.code);
  };

  for (const c of channels) {
    const el = document.querySelector(`.channel-item[data-code="${c.code}"]:not(.dm-item)`);
    if (!el) continue;
    const thread = ((this._threadMentions || {})[c.code] || []).length ? c.code : null;
    this._bzSetMarks(el, rowState(c), thread);
  }

  document.querySelectorAll('.section-label.category-label[data-category]').forEach(catEl => {
    const cat = catEl.dataset.category;
    const folded = localStorage.getItem(`haven_cat_collapsed_${cat}`) === 'true';
    const inside = channels.filter(c => !c.parent_channel_id && (c.category || '') === cat)
      .flatMap(c => [c, ...(subs.get(c.id) || [])]);
    this._bzSetMarks(catEl, folded ? this._bzMerge(inside.map(c => own.get(c.code))) : this._bzMerge([]));
  });

  document.querySelectorAll('.sub-tag-label').forEach(tagEl => {
    const parent = channels.find(c => c.code === tagEl.dataset.parentCode);
    const tag = tagEl.dataset.tagName;
    const folded = parent && localStorage.getItem(`haven_subtag_collapsed_${parent.code}_${tag}`) === 'true';
    const inside = folded ? (subs.get(parent.id) || []).filter(s => (s.category || t('channels.untagged')) === tag) : [];
    this._bzSetMarks(tagEl, this._bzMerge(inside.map(c => own.get(c.code))));
  });

  this._bzTabTitle(own, muted);
},

// "(3) Haven" for three mentions (and unread DMs), "• Haven" when something
// is unread but nothing mentions you.
_bzTabTitle(own = null, muted = null) {
  muted = muted || mutedCodes(this);
  if (!own) own = new Map((this.channels || []).filter(c => !c.is_dm).map(c => [c.code, this._bzState(c.code, muted)]));
  let mentions = 0;
  let unread = false;
  for (const st of own.values()) { mentions += st.mentions; unread = unread || st.unread; }
  for (const c of (this.channels || [])) if (c.is_dm && !muted.has(c.code)) mentions += this.unreadCounts?.[c.code] || 0;
  const base = String(document.title || '').replace(/^(\(\d+\)|•)\s+/, '');
  document.title = mentions > 0 ? `(${mentions}) ${base}` : unread ? `• ${base}` : base;
},

};
