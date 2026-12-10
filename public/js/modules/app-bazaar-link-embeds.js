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
//   goes through the media proxy like every other picture.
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
`;

// Links to a single GIF's page on a GIF site.
const GIF_PAGE = /^https?:\/\/(?:www\.)?(?:tenor\.com\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?view\/|giphy\.com\/gifs\/|klipy\.com\/gifs\/)/i;

export default {

_bazaarSetupLinkEmbeds() {
  if (document.getElementById('bz-link-embeds-style')) return;
  const s = document.createElement('style');
  s.id = 'bz-link-embeds-style';
  s.textContent = CSS;
  document.head.appendChild(s);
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
