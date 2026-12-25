'use strict';

// Bizarre Bazaar fork: which link previews are worth keeping.
//
// Upstream keeps the preview of a link posted in a channel for a week on disk
// and a day in the browser, and counts one as empty only when every field is
// blank. A page that answered without a title or text still gets its host name
// and address filled in, so such a blank card was kept as if it were a real
// one. The same goes for the plain page scrape of a site that has its own
// handler here (X, Bluesky, KLIPY): it only runs when that handler failed, or
// while KLIPY has no key yet. Neither is stored, and the browser asks again
// after two minutes, like the server's own memory of blanks.

const OWN_HANDLER = /^https?:\/\/(?:(?:www\.|mobile\.)?(?:twitter|x)\.com\/[^/]+\/status(?:es)?\/\d|bsky\.app\/profile\/[^/]+\/post\/|(?:www\.)?klipy\.com\/)/i;

function hasText(data) {
  return !!(data && (data.title || data.description || data.text));
}

function worthKeeping(url, data) {
  return hasText(data) && (!!data.kind || !OWN_HANDLER.test(String(url || '')));
}

function cacheHeader(url, data) {
  return `private, max-age=${worthKeeping(url, data) ? 86400 : 120}`;
}

module.exports = { hasText, worthKeeping, cacheHeader };
