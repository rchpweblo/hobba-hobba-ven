'use strict';

// Bizarre Bazaar fork: the post a tweet quotes, for its link preview.
//
// A quote tweet's card showed only the outer post. Its video or pictures are
// often the whole point, and they belong to the quoted post, so Haven showed
// a line of text and at best a still picture where Discord shows the quoted
// post with its video. The fxtwitter API (already used for x.com links in
// src/routes/link-preview.js) sends the quoted post along as `tweet.quote`;
// this turns it into the small object the client draws inside the card
// (public/js/modules/app-bazaar-link-embeds.js).

const { absoluteHttpUrl } = require('./previewUrls');

const str = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const web = (v) => (typeof v === 'string' && /^https:\/\//i.test(v) ? absoluteHttpUrl(v, v) : null);

// One fxtwitter tweet object (tweet.quote) → the card's quote, or null.
function fromFx(q) {
  if (!q || typeof q !== 'object') return null;
  const a = q.author || {};
  const m = q.media || {};
  const photos = (Array.isArray(m.photos) ? m.photos : []).map(p => web(p && p.url)).filter(Boolean);
  const vid = (Array.isArray(m.videos) ? m.videos : []).find(v => v && web(v.url)) || null;
  const out = {
    author: str(a.name, 100),
    handle: str(a.screen_name, 40) ? `@${str(a.screen_name, 40)}` : null,
    avatar: web(a.avatar_url),
    text: str(q.text, 600),
    url: web(q.url),
    video: vid ? web(vid.url) : null,
    videoType: vid && web(vid.url) ? 'video/mp4' : undefined,
    // The video's still, or the one picture; two or more go in images.
    image: (vid && web(vid.thumbnail_url)) || (photos.length === 1 ? photos[0] : null),
    images: !vid && photos.length >= 2 ? photos.slice(0, 4) : undefined,
  };
  if (!out.author && !out.handle && !out.text && !out.image && !out.video) return null;
  return out;
}

module.exports = { fromFx };
