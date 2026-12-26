// ═══════════════════════════════════════════════════════════
// Bizarre Bazaar fork: link embeds that match Discord's.
//
// - A quote tweet's card shows the quoted post inside it: who wrote it, its
//   text, and its video or pictures (src/bazaarTweetQuote.js sends it as
//   data.quote). Before, the quoted post was missing, and with it the video
//   that was usually the point.
// - A GIF site's page link (Tenor, GIPHY, KLIPY) shows as the GIF itself,
//   the way a GIF posted as a plain .gif link already does, instead of a
//   title card with a video player that had to be pressed to move. The GIF
//   goes through the media proxy like every other picture. When the message
//   is nothing but that link, the link itself is hidden and the GIF is the
//   whole message, as on Discord.
// - The picture menu (right-click on a picture) has Copy Link: the link as
//   it was posted, not the media proxy's address. For a GIF drawn from a
//   page link it is that page link.
// - A Discord file link to a file Discord has deleted gets a small "no
//   longer on Discord" note, and a picture that can no longer show becomes
//   its link with that note instead of a broken picture. The server knows
//   which files are gone (src/bazaarDiscordLinks.js); the message itself is
//   not changed.
//
// Hooked from public/js/modules/app-link-previews.js.
// ═══════════════════════════════════════════════════════════

const CSS = `
.lp-quote { margin-top: 0.5rem; padding: 0.5rem 0.65rem; border: 1px solid var(--border-light); border-radius: 8px; background: color-mix(in srgb, var(--bg-tertiary, #000) 35%, transparent); }
.lp-quote-head { display: flex; align-items: center; gap: 0.4rem; color: inherit; text-decoration: none; min-width: 0; }
.lp-quote-head:hover .lp-author-name { text-decoration: underline; }
.lp-quote-head .lp-avatar { width: 1.25rem; height: 1.25rem; }
.lp-quote-text { margin-top: 0.3rem; font-size: 0.85rem; white-space: pre-wrap; overflow-wrap: anywhere; }
.lp-quote .lp-video, .lp-quote .lp-image { display: block; max-width: 100%; max-height: 320px; margin-top: 0.4rem; border-radius: 6px; }
.lp-quote .link-preview-gallery { margin-top: 0.4rem; }
.link-preview--gif { margin-top: 0.25rem; }
.link-preview--gif .chat-image { display: block; }
.bz-embed-only-link { display: none; }
.bz-gone-note { margin-left: 0.35rem; font-size: 0.75rem; font-style: italic; color: var(--text-muted, #949ba4); white-space: nowrap; }
.bz-gone-file { display: inline-block; padding: 0.2rem 0.45rem; border: 1px dashed var(--border-light, #555); border-radius: 6px; }
`;

// A link to a file uploaded to Discord.
const DISCORD_FILE = /^https:\/\/(?:cdn\.discordapp\.com|media\.discordapp\.net)\/attachments\//i;
const GONE_ASK_MAX = 100;
const GONE_RECHECK_MS = 10 * 60 * 1000;   // a file seen alive is asked about again after this
const goneKey = (url) => { try { return new URL(url).pathname; } catch { return String(url); } };

// Links to a single GIF's page on a GIF site.
const GIF_PAGE = /^https?:\/\/(?:www\.)?(?:tenor\.com\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?view\/|giphy\.com\/gifs\/|klipy\.com\/gifs\/)/i;

export default {

// Settings > GIF Search: the KLIPY key that klipy.com links need. The key box
// above it is GIPHY's, and there was nowhere to enter this one.
_bzSetupKlipyKey() {
  const input = document.getElementById('bz-klipy-key-input');
  const status = document.getElementById('bz-klipy-status');
  if (!input || !status || !this.socket) return;
  const show = () => { status.textContent = t(this.serverSettings?.klipy_api_key ? 'settings.admin.klipy_status_on' : 'settings.admin.klipy_status_off'); };
  // After Haven's own listener has stored the value.
  const later = () => setTimeout(show, 0);
  this.socket.on('server-settings', later);
  this.socket.on('server-setting-changed', (d) => { if (d?.key === 'klipy_api_key') later(); });
  show();
  const save = () => {
    const key = input.value.trim();
    if (!key) return;
    if (key.length < 10 || key.length > 100) { this._showToast(t('settings.admin.klipy_key_invalid'), 'error'); return; }
    this.socket.emit('update-server-setting', { key: 'klipy_api_key', value: key });
    input.value = '';
  };
  document.getElementById('bz-klipy-key-save')?.addEventListener('click', save);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
  document.getElementById('bz-klipy-key-remove')?.addEventListener('click', () => {
    this.socket.emit('update-server-setting', { key: 'klipy_api_key', value: '' });
    this._showToast(t('settings.admin.klipy_key_removed'), 'success');
  });
},

_bazaarSetupLinkEmbeds() {
  this._bzSetupKlipyKey();
  if (!this._bzImageMenuWrapped && typeof this._showImageContextMenu === 'function') {
    this._bzImageMenuWrapped = true;
    const show = this._showImageContextMenu;
    this._showImageContextMenu = function (e, src, opts = {}) {
      show.call(this, e, src, opts);
      this._bzAddCopyLink(src, opts.sourceImg || opts.viewImage || null);
    };
  }
  if (document.getElementById('bz-link-embeds-style')) return;
  const s = document.createElement('style');
  s.id = 'bz-link-embeds-style';
  s.textContent = CSS;
  document.head.appendChild(s);
},

// The link to copy for a picture: the page link a GIF was drawn from, else
// the picture's own address as posted (never the media proxy's, which holds
// the viewer's media token). null for a picture only this browser has (an
// encrypted DM's).
_bzImageLink(src, img) {
  const box = img && img.closest ? img.closest('.link-preview[data-url]') : null;
  if (box && /^https?:\/\//i.test(box.dataset.url || '')) return box.dataset.url;
  if (img && img.dataset && /^https?:\/\//i.test(img.dataset.mpOrigin || '')) return img.dataset.mpOrigin;
  let u;
  try { u = new URL(String(src || ''), location.href); } catch { return null; }
  if (u.origin === location.origin && u.pathname === '/api/media-proxy') {
    const posted = u.searchParams.get('url') || '';
    return /^https?:\/\//i.test(posted) ? posted : null;
  }
  return /^https?:$/.test(u.protocol) ? u.href : null;
},

_bzAddCopyLink(src, img) {
  const menu = document.getElementById('image-context-menu');
  const link = this._bzImageLink(src, img);
  if (!menu || !link) return;
  const btn = document.createElement('button');
  btn.dataset.bzAction = 'copy-link';
  btn.textContent = `🔗 ${t('msg_toolbar.copy_link_address')}`;
  btn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    this._hideImageContextMenu();
    const onCopied = () => this._showToast(t('toasts.link_address_copied'), 'success');
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(link).then(onCopied).catch(() => this._copyTextFallback(link, onCopied));
    } else {
      this._copyTextFallback(link, onCopied);
    }
  });
  menu.insertBefore(btn, menu.querySelector('[data-action="open"]') || null);
  const rect = menu.getBoundingClientRect();
  if (rect.bottom > window.innerHeight) menu.style.top = Math.max(8, window.innerHeight - rect.height - 8) + 'px';
},

// Notes the Discord file links in `containerEl` that point at files Discord
// has deleted. Asked of the server in one call for everything rendered at
// once; answers are kept for the session.
_bzNoteGoneLinks(containerEl) {
  if (!containerEl || typeof containerEl.querySelectorAll !== 'function') return;
  const found = [];
  containerEl.querySelectorAll('.message-content a[href], .thread-msg-content a[href]').forEach(a => {
    if (a.dataset.bzGoneChecked || a.closest('.link-preview') || !DISCORD_FILE.test(a.href)) return;
    found.push({ el: a, url: a.href });
  });
  containerEl.querySelectorAll('.message-content img.chat-image, .thread-msg-content img.chat-image').forEach(img => {
    if (img.dataset.bzGoneChecked || img.closest('.link-preview')) return;
    const url = this._bzImageLink(this._lazyRealSrc ? this._lazyRealSrc(img) : img.getAttribute('src'), img);
    if (url && DISCORD_FILE.test(url)) found.push({ el: img, url });
  });
  if (!found.length) return;
  const cache = this._bzGone || (this._bzGone = new Map());
  const ask = [];
  for (const f of found) {
    f.el.dataset.bzGoneChecked = '1';
    const known = cache.get(goneKey(f.url));
    if (known && known.gone) this._bzMarkGone(f.el, f.url);
    else if (!known || Date.now() - known.at > GONE_RECHECK_MS) ask.push(f);
  }
  if (!ask.length) return;
  (this._bzGoneWaiting || (this._bzGoneWaiting = [])).push(...ask);
  clearTimeout(this._bzGoneTimer);
  this._bzGoneTimer = setTimeout(() => this._bzAskGone(), 150);
},

async _bzAskGone() {
  const waiting = this._bzGoneWaiting || [];
  this._bzGoneWaiting = [];
  const cache = this._bzGone || (this._bzGone = new Map());
  const links = [...new Set(waiting.map(f => f.url))];
  for (let i = 0; i < links.length; i += GONE_ASK_MAX) {
    const part = links.slice(i, i + GONE_ASK_MAX);
    try {
      const res = await fetch('/api/bazaar-discord-gone', {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ links: part }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      const gone = new Set((Array.isArray(body && body.gone) ? body.gone : []).map(goneKey));
      const at = Date.now();
      for (const u of part) cache.set(goneKey(u), { gone: gone.has(goneKey(u)), at });
    } catch (err) {
      // Asked again the next time these messages are drawn.
      console.warn('[discord-files] Could not ask which Discord files are deleted:', err.message);
      for (const f of waiting) if (part.includes(f.url)) delete f.el.dataset.bzGoneChecked;
    }
  }
  for (const f of waiting) {
    const known = cache.get(goneKey(f.url));
    if (known && known.gone) this._bzMarkGone(f.el, f.url);
  }
},

// The note after a link, or, for a picture, its link and the note in its place.
_bzMarkGone(el, url) {
  if (!el.isConnected || el.dataset.bzGone) return;
  el.dataset.bzGone = '1';
  const note = document.createElement('span');
  note.className = 'bz-gone-note';
  // An English stand-in while a cached locale file lacks the words.
  const say = (key, english) => { const v = t(key); return v && v !== key ? v : english; };
  note.textContent = say('bazaar_discord_refs.file_gone', 'no longer on Discord');
  note.title = say('bazaar_discord_refs.file_gone_title', 'Discord has deleted this file');
  if (el.tagName !== 'IMG') { el.after(note); return; }
  // The lazy loader skips a picture that is no longer waiting.
  if (el.dataset.lazy === 'pending') el.dataset.lazy = 'gone';
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer nofollow';
  let name = '';
  try { name = decodeURIComponent(new URL(url).pathname.split('/').pop() || ''); } catch { /* the link itself, below */ }
  a.textContent = name || url;
  const box = document.createElement('span');
  box.className = 'bz-gone-file';
  box.append(a, note);
  el.replaceWith(box);
},

// A message that is only `link` (and the GIF drawn from it): the link is
// hidden, so the GIF is the whole message. A spoilered link stays.
_bzHideLinkOnlyText(msgContent, link, gifEl) {
  if (!msgContent || !link || link.closest('.spoiler')) return;
  const rest = msgContent.cloneNode(true);
  rest.querySelectorAll('.link-preview, .edited-tag, br').forEach(n => n.remove());
  const linksLeft = rest.querySelectorAll('a[href]');
  if (linksLeft.length !== 1 || rest.querySelector('img, video, audio, iframe')) return;
  linksLeft[0].remove();
  if (rest.textContent.trim()) return;
  link.classList.add('bz-embed-only-link');
  // If the GIF cannot be shown after all, the link comes back.
  gifEl.querySelector('img')?.addEventListener('error', () => link.classList.remove('bz-embed-only-link'), { once: true });
},

// The GIF to show for a GIF site's page link, or null for any other link.
_bzGifImage(url, data) {
  if (!data || !GIF_PAGE.test(String(url || ''))) return null;
  const img = typeof data.image === 'string' ? data.image : '';
  return /^https:\/\//i.test(img) ? img : null;
},

// The element for a GIF page link: the GIF, sized and opened like a chat
// image, inside a .link-preview so the same link is never drawn twice.
_bzGifEmbed(url, gif) {
  const box = document.createElement('div');
  box.className = 'link-preview link-preview--gif';
  box.dataset.url = url;
  box.innerHTML = `<img ${this._imgSrcAttr(gif)} class="chat-image" alt="GIF" loading="lazy">`;
  return box;
},

// The quoted post, drawn inside an X card.
_bzQuoteHtml(q) {
  if (!q || typeof q !== 'object') return '';
  const esc = (v) => this._escapeHtml(String(v));
  const href = typeof q.url === 'string' && /^https:\/\//i.test(q.url) ? q.url : '';
  let head = '';
  if (q.avatar) head += `<img class="lp-avatar" ${this._imgSrcAttr(q.avatar)} alt="" loading="lazy">`;
  if (q.author) head += `<span class="lp-author-name">${esc(q.author)}</span>`;
  if (q.handle) head += `<span class="lp-handle">${esc(q.handle)}</span>`;
  let html = '<div class="lp-quote">';
  if (head) {
    html += href
      ? `<a class="lp-quote-head" href="${esc(href)}" target="_blank" rel="noopener noreferrer nofollow">${head}</a>`
      : `<div class="lp-quote-head">${head}</div>`;
  }
  if (q.text) html += `<div class="lp-quote-text">${esc(q.text)}</div>`;
  if (q.video) {
    // Like the card's own video: the poster comes through the proxy and
    // X is contacted only when someone presses play.
    const preload = (this._mediaProxyEnabled === false) ? 'metadata' : 'none';
    const poster = q.image ? ` poster="${esc(this._proxyMediaUrl(q.image) || '')}"` : '';
    html += `<video class="lp-video" controls preload="${preload}" playsinline${poster}><source src="${esc(q.video)}" type="${esc(q.videoType || 'video/mp4')}"></video>`;
  } else if (Array.isArray(q.images) && q.images.length >= 2) {
    const count = Math.min(q.images.length, 4);
    html += `<div class="link-preview-gallery" data-count="${count}">`
      + q.images.slice(0, 4).map(u => `<img class="link-preview-gallery-img" ${this._imgSrcAttr(u)} alt="" loading="lazy">`).join('')
      + '</div>';
  } else if (q.image) {
    const img = `<img class="lp-image" ${this._imgSrcAttr(q.image)} alt="" loading="lazy">`;
    html += href ? `<a class="lp-media" href="${esc(href)}" target="_blank" rel="noopener noreferrer nofollow">${img}</a>` : img;
  }
  return html + '</div>';
},

};
