'use strict';

// Bizarre Bazaar fork: what the channel sidebar needs for Discord-style marks
// (public/js/modules/app-bazaar-unread-marks.js).
//
// - A red number counts only what mentions you: @you, a reply to you,
//   @everyone / @here, and @Role for a role you hold. Sending the group
//   mentions needs mention_everyone; for anyone else the server breaks them
//   with a zero-width space (pingSafe in messages.js), so they never match.
//   The same rule drives the @ mentions list (mentionsMeCondition, through
//   extraMentionNames) and the client's live count.
// - 🧵: threads you started, replied in or opened (Haven's rule in
//   src/threadNotify.js); 💬: forum posts you follow, so started, replied in
//   or chosen with Follow (src/bazaarTopicFollows.js). With replies from
//   others you have not seen, sent per thread so reading one clears just
//   that one. Opening a forum post is not enough: signing up and Mark all
//   read leave a read position on every post there is.

const { UNFOLLOWED } = require('./bazaarTopicFollows');

const COUNT_CAP = 100;

const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Role names you can be pinged by: mentionable roles you hold, lowercased.
function myRoleNames(db, userId) {
  try {
    return [...new Set(db.prepare(`
      SELECT lower(r.name) AS name FROM user_roles ur JOIN roles r ON r.id = ur.role_id
      WHERE ur.user_id = ? AND COALESCE(r.mentionable, 1) = 1
    `).all(userId).map(r => r.name).filter(n => n && n.trim()))];
  } catch {
    return []; // no roles table in a bare test database
  }
}

// One SQL function tests a message for any of a list of @names with a single
// regex. Written as one GLOB per name, someone holding 36 roles made the @
// list read the 50k messages with an @ 39 times over (5 s); this is one pass.
// `names` is the lowercased names joined by newlines.
const matchers = new Map();
function namesMatcher(names) {
  let re = matchers.get(names);
  if (!re) {
    const list = names.split('\n').filter(Boolean).sort((a, b) => b.length - a.length).map(escRe);
    re = list.length ? new RegExp(`(?:^|[^a-z0-9_@])@(?:${list.join('|')})(?:[^a-z0-9_]|$)`) : /$^/;
    if (matchers.size > 500) matchers.clear();
    matchers.set(names, re);
  }
  return re;
}
const registered = new WeakSet();
function registerMentionFunction(db) {
  if (!db || registered.has(db)) return true;
  if (typeof db.function !== 'function') return false;
  db.function('bazaar_mentions_any', { deterministic: true },
    (content, names) => (content && names && namesMatcher(String(names)).test(String(content).toLowerCase()) ? 1 : 0));
  registered.add(db);
  return true;
}

// Every name after an @ that pings you, besides your login. Registers the
// SQL function mentionsMeCondition uses for them.
function extraMentionNames(db, userId) {
  registerMentionFunction(db);
  return ['everyone', 'here', ...myRoleNames(db, userId)];
}

// The test a message must pass, on its lowercased text.
function mentionTest(names) {
  const res = names.map(n => new RegExp(`(^|[^a-z0-9_@])@${escRe(n)}([^a-z0-9_]|$)`));
  return (text) => res.some(re => re.test(text));
}

/**
 * Same shape as src/mentionFilter.js unreadMentionsQuery ({ sql, params,
 * pick }), with @everyone, @here and your roles counted as well.
 */
function mentionsQuery(db, userId, loginName, cap = 99) {
  const name = String(loginName || '').toLowerCase();
  if (!Number.isInteger(userId) || userId <= 0 || !/^[a-z0-9_]+$/.test(name)) return null;
  const extra = extraMentionNames(db, userId);
  const names = [name, ...extra];
  const test = mentionTest(names);
  const toMe = 'EXISTS (SELECT 1 FROM messages p WHERE p.id = m.reply_to AND p.user_id = ?)';
  // With the SQL function, one pass per message; without it, a LIKE per name.
  const fn = registerMentionFunction(db);
  const where = fn ? 'instr(m.content, \'@\') > 0 AND bazaar_mentions_any(m.content, ?)' : names.map(() => 'lower(m.content) LIKE ?').join(' OR ');
  return {
    sql: `SELECT m.id, m.content, ${toMe} AS to_me FROM (SELECT id, content, reply_to FROM messages WHERE channel_id = ? AND id > ? AND (user_id IS NULL OR user_id != ?) AND thread_id IS NULL AND COALESCE(type, 'user') != 'notice' ORDER BY id DESC LIMIT 1000) m WHERE (${where}) OR ${toMe}`,
    // LIKE's _ and % only widen the net; pick() makes the exact test.
    params: (channelId, afterId) => [userId, channelId, afterId, userId, ...(fn ? [names.join('\n')] : names.map(n => `%@${n}%`)), userId],
    pick: rows => rows.filter(r => r.to_me || test(String(r.content || '').toLowerCase()))
      .map(r => Number(r.id)).sort((a, b) => a - b).slice(-cap),
  };
}

// Threads and forum posts you follow that have replies from others you have
// not seen: Map channel id -> [{ parentId, count }]. Counts stop at 100.
function newsByChannel(db, userId) {
  const out = new Map();
  if (!Number.isInteger(userId) || userId <= 0) return out;
  let rows = [];
  try {
    rows = db.prepare(`
      WITH every AS (
        SELECT tr.thread_id AS id, tr.last_read_reply_id AS seen FROM thread_reads tr WHERE tr.user_id = @u
        UNION ALL
        SELECT f.topic_id, f.since_id FROM bazaar_topic_follows f WHERE f.user_id = @u AND f.following = 1
        UNION ALL
        SELECT p.id, 0 FROM messages p
        WHERE p.user_id = @u AND p.thread_id IS NULL
          AND EXISTS (SELECT 1 FROM messages r WHERE r.thread_id = p.id)
          AND NOT EXISTS (SELECT 1 FROM thread_reads tr WHERE tr.user_id = @u AND tr.thread_id = p.id)
      ), mine AS (
        SELECT id, MAX(seen) AS seen FROM every GROUP BY id
      )
      SELECT mine.id AS parentId, p.channel_id AS channelId,
        (SELECT COUNT(*) FROM (SELECT 1 FROM messages r WHERE r.thread_id = mine.id AND r.id > mine.seen
           AND (r.user_id IS NULL OR r.user_id != @u) LIMIT ${COUNT_CAP})) AS count
      FROM mine JOIN messages p ON p.id = mine.id LEFT JOIN channels c ON c.id = p.channel_id
      WHERE NOT EXISTS (SELECT 1 FROM forum_topic_mutes f WHERE f.user_id = @u AND f.topic_id = mine.id)
        AND NOT EXISTS (SELECT 1 FROM bazaar_topic_follows f WHERE f.user_id = @u AND f.topic_id = mine.id AND ${UNFOLLOWED})
        AND (COALESCE(c.is_forum, 0) = 0 OR p.user_id = @u
          OR EXISTS (SELECT 1 FROM bazaar_topic_follows f WHERE f.user_id = @u AND f.topic_id = mine.id AND f.following = 1)
          OR EXISTS (SELECT 1 FROM messages r WHERE r.thread_id = mine.id AND r.user_id = @u))
    `).all({ u: userId });
  } catch (err) {
    console.warn('[unread-marks] thread news failed:', err.message);
    return out;
  }
  for (const r of rows) {
    if (!r.count) continue;
    if (!out.has(r.channelId)) out.set(r.channelId, []);
    out.get(r.channelId).push({ parentId: r.parentId, count: r.count });
  }
  return out;
}

// Sent as its own event right after the list made on connect (get-channels),
// so the list itself stays as upstream makes it. Every server channel is in
// it, so the client may replace what it holds: { channels: { code: {
// mentions: [ids], news: [{ parentId, count }], forum } } }.
function marksFor(db, userId, channels) {
  const out = { channels: {} };
  if (!Array.isArray(channels)) return out;
  const news = newsByChannel(db, userId);
  const fresh = require('./bazaarNewItems').newItemsByChannel(db, userId); // the orange badge
  for (const ch of channels) {
    if (!ch || ch.is_dm || !ch.code) continue;
    out.channels[ch.code] = {
      mentions: Array.isArray(ch.unreadMentionIds) ? ch.unreadMentionIds : [],
      news: news.get(ch.id) || [],
      forum: !!ch.is_forum,
      newThreads: fresh.get(ch.id)?.threads || 0,
      newPosts: fresh.get(ch.id)?.posts || 0,
    };
  }
  return out;
}

// "Mark as Read" on a channel and "Mark everything as read" only moved the
// channel's own read position, so 🧵 and 💬 came back on the next connect.
// This moves the threads too: every thread you follow (the same set
// newsByChannel counts) goes to its latest reply. Threads you do not follow
// get no row, since a row would make you follow them. `code` is one channel,
// or null for every channel you are in. Returns the codes it covered.
function markThreadsRead(db, userId, { code = null, isAdmin = false } = {}) {
  if (!Number.isInteger(userId) || userId <= 0) return [];
  if (code !== null && (typeof code !== 'string' || !/^[a-f0-9]{8}$/i.test(code))) return [];
  const scope = code === null
    ? 'EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = @u)'
    : 'c.code = @code AND (@admin = 1 OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = @u))';
  const params = { u: userId, ...(code === null ? {} : { code, admin: isAdmin ? 1 : 0 }) };
  const channels = db.prepare(`SELECT c.code FROM channels c WHERE COALESCE(c.is_dm, 0) = 0 AND ${scope}`)
    .all(params).map(r => r.code);
  if (!channels.length) return [];
  db.prepare(`
    WITH mine AS (
      SELECT tr.thread_id AS id FROM thread_reads tr WHERE tr.user_id = @u
      UNION
      SELECT f.topic_id FROM bazaar_topic_follows f WHERE f.user_id = @u AND f.following = 1
      UNION
      SELECT p.id FROM messages p
      WHERE p.user_id = @u AND p.thread_id IS NULL
        AND EXISTS (SELECT 1 FROM messages r WHERE r.thread_id = p.id)
    )
    INSERT INTO thread_reads (user_id, thread_id, last_read_reply_id)
    SELECT @u, p.id, COALESCE((SELECT MAX(r.id) FROM messages r WHERE r.thread_id = p.id), 0)
    FROM mine JOIN messages p ON p.id = mine.id JOIN channels c ON c.id = p.channel_id
    WHERE p.thread_id IS NULL AND COALESCE(c.is_dm, 0) = 0 AND ${scope}
    ON CONFLICT(user_id, thread_id) DO UPDATE SET
      last_read_reply_id = MAX(thread_reads.last_read_reply_id, excluded.last_read_reply_id)
  `).run(params);
  return channels;
}

module.exports = { mentionsQuery, extraMentionNames, newsByChannel, marksFor, markThreadsRead, myRoleNames, registerMentionFunction };
