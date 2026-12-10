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
`;

// Links to a single GIF's page on a GIF site.
const GIF_PAGE = /^https?:\/\/(?:www\.)?(?:tenor\.com\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?view\/|giphy\.com\/gifs\/|klipy\.com\/gifs\/)/i;

export default {

_bazaarSetupLinkEmbeds() {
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
