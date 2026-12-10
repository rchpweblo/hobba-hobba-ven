'use strict';

// Bizarre Bazaar fork: KLIPY GIF links preview through KLIPY's API.
//
// Discord's GIF picker shares KLIPY page links (https://klipy.com/gifs/<slug>),
// and KLIPY puts its pages behind a Cloudflare robot check, so Haven's link
// preview got nothing and the link showed bare. KLIPY's Items API gives a GIF
// by its slug with the server's KLIPY key (the same key upstream's GIF picker
// uses: admin setting klipy_api_key, or KLIPY_API_KEY). This works without
// Discord, which the user means to retire.
//
// The answer is a GIF preview (kind 'gif'): the client shows the GIF itself
// through the media proxy (public/js/modules/app-bazaar-link-embeds.js).

const SLUG = /^https?:\/\/(?:www\.)?klipy\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?gifs\/([a-z0-9][a-z0-9-]{0,199})\/?(?:[?#].*)?$/i;
const API = process.env.BAZAAR_KLIPY_API || 'https://api.klipy.com/api/v1';

function slugOf(url) {
  const m = String(url || '').match(SLUG);
  return m ? m[1].toLowerCase() : null;
}

function keyFrom(db) {
  try {
    const row = db && db.prepare("SELECT value FROM server_settings WHERE key = 'klipy_api_key'").get();
    if (row && typeof row.value === 'string' && row.value.trim()) return row.value.trim();
  } catch { /* no settings table: the environment */ }
  return (process.env.KLIPY_API_KEY || '').trim();
}

const https = (v) => (typeof v === 'string' && /^https:\/\//i.test(v) ? v : null);

// The first of the named sizes that has the format, e.g. pick(file, 'gif', ['md', 'hd']).
function pick(file, format, sizes) {
  for (const size of sizes) {
    const u = https(file && file[size] && file[size][format] && file[size][format].url);
    if (u) return u;
  }
  return null;
}

/**
 * The preview for a KLIPY GIF page link, or null when it is not one, there
 * is no key, or KLIPY has no such GIF.
 */
async function preview(db, url, { fetchImpl = fetch } = {}) {
  const slug = slugOf(url);
  if (!slug) return null;
  const key = keyFrom(db);
  if (!key) return null;
  const res = await fetchImpl(`${API}/${encodeURIComponent(key)}/gifs/items?slugs=${encodeURIComponent(slug)}`, {
    redirect: 'manual',
    signal: AbortSignal.timeout(6000),
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) return null;
  const body = await res.json();
  const box = body && body.data;
  const list = Array.isArray(box) ? box : Array.isArray(box && box.data) ? box.data : [];
  const gif = list.find(g => g && String(g.slug || '').toLowerCase() === slug) || list[0];
  if (!gif || typeof gif !== 'object') return null;
  const file = gif.file || {};
  // md keeps the GIF well under the media proxy's 20 MB cap.
  const image = pick(file, 'gif', ['md', 'hd', 'sm']) || pick(file, 'webp', ['md', 'hd', 'sm']);
  if (!image) return null;
  const video = pick(file, 'mp4', ['hd', 'md']);
  return {
    kind: 'gif',
    title: typeof gif.title === 'string' && gif.title.trim() ? gif.title.trim().slice(0, 200) : 'GIF',
    description: null,
    image,
    video: video || undefined,
    videoType: video ? 'video/mp4' : undefined,
    siteName: 'KLIPY',
    url,
  };
}

module.exports = { preview, slugOf };
