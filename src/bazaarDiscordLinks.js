'use strict';

// Bizarre Bazaar fork: signing Discord file links again.
//
// Discord answers a link to one of its uploaded files (cdn.discordapp.com or
// media.discordapp.net /attachments/...) only while the link carries a fresh
// signature (?ex=...&is=...&hm=...), and a signature lasts about a day. A link
// someone pasted bare (a GIF saved in Discord, a link copied from elsewhere)
// never had one, and older relayed links have run out, so Haven showed a
// broken picture or a dead link: about 3,500 of them by 2026-12. Most of
// those turned out to be gone from Discord itself (pasted from other servers'
// channels, long since deleted); signing brings back only the files Discord
// still has, and a link found gone is remembered (markGone) so it is not
// signed and fetched again on every view. Given the database, it is also
// kept in bazaar_discord_gone, so Haven can write "no longer on Discord"
// next to the link (POST /api/bazaar-discord-gone, below).
//
// Discord's POST /attachments/refresh-urls signs up to 50 such links at a
// time for a bot. Ferry's bot token does it here, for:
// - Ferry's file copier (src/ferry.js bazaarCopyFiles), so a bare link in a
//   relayed message is copied into Haven like an attachment, and
// - the media proxy (src/routes/link-preview.js), so an old link still shows
//   when someone scrolls to it. The proxy keeps the file under the link as
//   written, so it is signed once and then served from the proxy's cache.
//
// Only Discord's own attachment links are ever sent to Discord, and nothing
// is signed without a bot token.

const HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net']);
const API = process.env.BAZAAR_DISCORD_API || 'https://discord.com/api/v10';
const BATCH = 50;
const WAIT_MS = 40;          // gather links asked for together into one call
const SKEW_S = 10 * 60;      // treat a signature as stale ten minutes early

function isAttachmentLink(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === 'https:' && HOSTS.has(u.hostname) && u.pathname.startsWith('/attachments/');
  } catch { return false; }
}

// Seconds since 1970 when a link's signature runs out (Discord writes it in
// hex as ex=), or 0 when it has none.
function expiresAt(url) {
  try {
    const u = new URL(String(url));
    if (!u.searchParams.get('hm')) return 0;
    return parseInt(u.searchParams.get('ex') || '0', 16) || 0;
  } catch { return 0; }
}

function needsSigning(url, nowS = Date.now() / 1000) {
  return isAttachmentLink(url) && expiresAt(url) - SKEW_S <= nowS;
}

// One link → its signed form, kept until shortly before it runs out.
const signedCache = new Map();
let queue = [];
let timer = null;
let blockedUntil = 0;

function tokenFrom(db) {
  try {
    const row = db.prepare("SELECT value FROM server_settings WHERE key = 'ferry_bot_token'").get();
    return row && typeof row.value === 'string' ? row.value.trim() : '';
  } catch { return ''; }
}

async function flush(db, fetchImpl) {
  timer = null;
  const jobs = queue;
  queue = [];
  const byLink = new Map();
  for (const job of jobs) {
    if (!byLink.has(job.url)) byLink.set(job.url, []);
    byLink.get(job.url).push(job);
  }
  const links = [...byLink.keys()];
  const answer = (url, signed) => { for (const job of byLink.get(url) || []) job.resolve(signed); };
  const token = tokenFrom(db);
  for (let i = 0; i < links.length; i += BATCH) {
    const part = links.slice(i, i + BATCH);
    const got = new Map();
    if (token && Date.now() >= blockedUntil) {
      try {
        const res = await fetchImpl(`${API}/attachments/refresh-urls`, {
          method: 'POST',
          headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'DiscordBot (https://github.com/ancsemi/Haven, 1.0) Ferry' },
          body: JSON.stringify({ attachment_urls: part }),
          signal: AbortSignal.timeout(10000),
        });
        if (res.status === 429) {
          const after = Number(res.headers.get('retry-after')) || 5;
          blockedUntil = Date.now() + Math.min(after, 300) * 1000;
        } else if (res.ok) {
          const body = await res.json();
          for (const r of (body && body.refreshed_urls) || []) {
            if (r && part.includes(r.original) && isAttachmentLink(r.refreshed) && expiresAt(r.refreshed)) got.set(r.original, r.refreshed);
          }
        } else {
          console.warn(`[discord-links] Discord would not sign ${part.length} link(s): HTTP ${res.status}`);
        }
      } catch (err) {
        console.warn('[discord-links] Could not sign Discord links:', err.message);
      }
    }
    for (const url of part) {
      const signed = got.get(url) || null;
      if (signed) {
        signedCache.set(url, signed);
        if (signedCache.size > 5000) signedCache.delete(signedCache.keys().next().value);
      }
      answer(url, signed);
    }
  }
}

/**
 * The link to fetch a Discord file by: the link itself while its signature
 * is good, a freshly signed one otherwise, or null when it is not a Discord
 * attachment link or cannot be signed.
 */
function signedLink(db, url, { fetchImpl = fetch } = {}) {
  if (!isAttachmentLink(url)) return Promise.resolve(null);
  if (!needsSigning(url)) return Promise.resolve(url);
  const known = signedCache.get(url);
  if (known && !needsSigning(known)) return Promise.resolve(known);
  return new Promise((resolve) => {
    queue.push({ url, resolve });
    if (queue.length >= BATCH) { clearTimeout(timer); flush(db, fetchImpl); }
    else if (!timer) timer = setTimeout(() => flush(db, fetchImpl), WAIT_MS);
  });
}

// Files Discord answered 404 for even when signed: deleted there. Kept by the
// link without its signature: in memory for six hours, and for good in the
// database when one is given.
const GONE_MS = 6 * 60 * 60 * 1000;
const gone = new Map();
// The path names the file on either host (/attachments/<channel>/<id>/<name>).
const bare = (url) => { try { return new URL(String(url)).pathname; } catch { return String(url); } };
const goneTables = new WeakSet();
function goneTable(db) {
  if (!db || goneTables.has(db)) return db;
  db.exec(`CREATE TABLE IF NOT EXISTS bazaar_discord_gone (
    path TEXT PRIMARY KEY, found_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  goneTables.add(db);
  return db;
}
function markGone(url, db = null) {
  gone.delete(bare(url));
  gone.set(bare(url), Date.now());
  if (gone.size > 20000) gone.delete(gone.keys().next().value);
  if (!db || !isAttachmentLink(url)) return;
  try {
    goneTable(db).prepare('INSERT OR IGNORE INTO bazaar_discord_gone (path) VALUES (?)').run(bare(url));
  } catch (err) {
    console.warn('[discord-links] Could not remember a deleted Discord file:', err.message);
  }
}
function isGone(url, db = null) {
  const at = gone.get(bare(url));
  if (at && Date.now() - at <= GONE_MS) return true;
  if (at) gone.delete(bare(url));
  return db ? goneAmong(db, [url]).length === 1 : false;
}

// Which of `urls` are Discord files known to be deleted.
function goneAmong(db, urls) {
  const links = [...new Set((Array.isArray(urls) ? urls : []).filter(u => typeof u === 'string' && isAttachmentLink(u)))];
  if (!links.length || !db) return [];
  let known;
  try {
    const ask = goneTable(db).prepare('SELECT 1 FROM bazaar_discord_gone WHERE path = ?');
    known = links.filter(u => ask.get(bare(u)));
  } catch (err) {
    console.warn('[discord-links] Could not look up deleted Discord files:', err.message);
    return [];
  }
  return known;
}

// POST /api/bazaar-discord-gone {links: [...]} -> {gone: [...]}: which of the
// Discord file links on screen are deleted there, for the note beside them
// (public/js/modules/app-bazaar-link-embeds.js). Signed in only; at most 100
// links a call.
const GONE_ASK_MAX = 100;
function registerGoneRoute(app, { verifyToken, getDb }) {
  app.post('/api/bazaar-discord-gone', (req, res) => {
    const token = req.headers.authorization?.split(' ')[1];
    const user = req.postgresUser || (token ? verifyToken(token) : null);
    if (!user) return res.status(401).json({ error: 'Unauthorized' });
    const links = req.body && Array.isArray(req.body.links) ? req.body.links : null;
    if (!links || links.length > GONE_ASK_MAX) return res.status(400).json({ error: `Send up to ${GONE_ASK_MAX} links` });
    res.json({ gone: goneAmong(getDb(), links) });
  });
}

/**
 * After a failed fetch of `url` (fetched by `signed`, what signedLink gave):
 * remembers the file as gone and says so when Discord answered 404 to a
 * signed link. A bare link 404s whether or not the file is there, and signing
 * fails for a while now and then (no token, a 429), so only a signed one counts.
 */
function noteFailure(url, signed, err, db = null) {
  if (!signed || !isAttachmentLink(url) || !err || err.message !== 'upstream 404') return false;
  markGone(url, db);
  return true;
}

// For tests.
function _reset() { signedCache.clear(); gone.clear(); queue = []; clearTimeout(timer); timer = null; blockedUntil = 0; }

module.exports = { signedLink, isAttachmentLink, needsSigning, expiresAt, markGone, isGone, goneAmong, noteFailure, registerGoneRoute, _reset };
