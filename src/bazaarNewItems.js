'use strict';

// Bizarre Bazaar fork: the orange 🧵 / 💬 badge, for new threads and forum
// posts (public/js/modules/app-bazaar-unread-marks.js draws it).
//
// A channel counts the threads started in it, and a forum the posts made in
// it, since you last opened the list that shows them: a forum's post list is
// the forum itself, a channel's threads are in its Threads list (the 🧵 in
// the channel header). Not counted: your own, threads on your own message,
// and threads you already follow (those have the 🧵 mark of their own).
//
// "Last opened" is kept per person, channel and kind (bazaar_news_seen) as
// the newest message id at that moment: anything made later has a larger
// id. Before you first open a list, the id from when this was installed
// (server_settings bazaar_news_baseline) stands in, so the badge starts
// empty instead of counting the whole history.

const KINDS = ['thread', 'post'];
const CAP = 99;

function migrateBazaarNewItems(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS bazaar_news_seen (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      seen_id INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, channel_id, kind)
    );
  `);
  const top = db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM messages').get().m;
  db.prepare("INSERT OR IGNORE INTO server_settings (key, value) VALUES ('bazaar_news_baseline', ?)").run(String(top));
}

function baseline(db) {
  try {
    const row = db.prepare("SELECT value FROM server_settings WHERE key = 'bazaar_news_baseline'").get();
    return Number(row && row.value) || 0;
  } catch { return 0; }
}

// Map channel id -> { threads, posts }, for the channels that have any.
function newItemsByChannel(db, userId) {
  const out = new Map();
  if (!Number.isInteger(userId) || userId <= 0) return out;
  const params = { u: userId, base: baseline(db) };
  const add = (rows, field) => {
    for (const r of rows) {
      if (!r.n) continue;
      if (!out.has(r.ch)) out.set(r.ch, { threads: 0, posts: 0 });
      out.get(r.ch)[field] = Math.min(r.n, CAP);
    }
  };
  try {
    // Forum posts: the forum's top-level messages, read per forum from the
    // newest end of idx_messages_channel_top.
    add(db.prepare(`
      SELECT c.id AS ch, (
        SELECT COUNT(*) FROM (
          SELECT m.user_id FROM messages m
          WHERE m.channel_id = c.id AND m.thread_id IS NULL AND m.id > MAX(@base, COALESCE(s.seen_id, 0))
          LIMIT ${CAP * 4}
        ) x WHERE x.user_id IS NULL OR x.user_id != @u
      ) AS n
      FROM channels c
      LEFT JOIN bazaar_news_seen s ON s.user_id = @u AND s.channel_id = c.id AND s.kind = 'post'
      WHERE COALESCE(c.is_forum, 0) = 1 AND COALESCE(c.is_dm, 0) = 0
    `).all(params), 'posts');
    // Threads: a thread starts with its first reply.
    add(db.prepare(`
      WITH recent AS (
        -- Threads with a reply since the install: read by id from the newest
        -- end (+thread_id keeps SQLite off the whole thread index).
        SELECT DISTINCT thread_id AS pid FROM messages WHERE id > @base AND +thread_id IS NOT NULL
      ), started AS (
        SELECT pid, (SELECT MIN(r.id) FROM messages r WHERE r.thread_id = recent.pid) AS first FROM recent
      )
      SELECT p.channel_id AS ch, COUNT(*) AS n
      FROM started st
      JOIN messages p ON p.id = st.pid
      JOIN messages f ON f.id = st.first
      JOIN channels c ON c.id = p.channel_id AND COALESCE(c.is_forum, 0) = 0 AND COALESCE(c.is_dm, 0) = 0
      LEFT JOIN bazaar_news_seen s ON s.user_id = @u AND s.channel_id = p.channel_id AND s.kind = 'thread'
      WHERE st.first > @base AND st.first > COALESCE(s.seen_id, 0)
        AND (f.user_id IS NULL OR f.user_id != @u)
        AND (p.user_id IS NULL OR p.user_id != @u)
        AND NOT EXISTS (SELECT 1 FROM thread_reads tr WHERE tr.user_id = @u AND tr.thread_id = p.id)
      GROUP BY p.channel_id
    `).all(params), 'threads');
  } catch (err) {
    console.warn('[new items] count failed:', err.message);
  }
  return out;
}

// You opened the list: everything made so far counts as seen. `codes` are
// channel codes you are in (or any, for an admin); returns the ones done.
function markNewsSeen(db, userId, codes, kinds = KINDS, { isAdmin = false } = {}) {
  if (!Number.isInteger(userId) || userId <= 0 || !Array.isArray(codes)) return [];
  const wanted = kinds.filter(k => KINDS.includes(k));
  const valid = [...new Set(codes.filter(c => typeof c === 'string' && /^[a-f0-9]{8}$/i.test(c)))];
  if (!wanted.length || !valid.length) return [];
  const find = db.prepare(`
    SELECT c.id, c.code FROM channels c
    WHERE c.code = @code AND COALESCE(c.is_dm, 0) = 0
      AND (@admin = 1 OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = @u))
  `);
  const top = db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM messages').get().m;
  const put = db.prepare(`
    INSERT INTO bazaar_news_seen (user_id, channel_id, kind, seen_id) VALUES (@u, @ch, @kind, @top)
    ON CONFLICT(user_id, channel_id, kind) DO UPDATE SET seen_id = MAX(bazaar_news_seen.seen_id, excluded.seen_id)
  `);
  const done = [];
  db.transaction(() => {
    for (const code of valid) {
      const ch = find.get({ code, u: userId, admin: isAdmin ? 1 : 0 });
      if (!ch) continue;
      for (const kind of wanted) put.run({ u: userId, ch: ch.id, kind, top });
      done.push(ch.code);
    }
  })();
  return done;
}

// Every non-DM channel you are in, for "Mark everything as read".
function myChannelCodes(db, userId) {
  return db.prepare(`
    SELECT c.code FROM channels c JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = ?
    WHERE COALESCE(c.is_dm, 0) = 0
  `).all(userId).map(r => r.code);
}

module.exports = { migrateBazaarNewItems, newItemsByChannel, markNewsSeen, myChannelCodes, baseline };
