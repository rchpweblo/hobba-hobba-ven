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
// - 🧵 / 💬: threads and forum posts you follow (started, replied in, or
//   opened, Haven's rule in src/threadNotify.js) with replies from others you
//   have not seen, sent per thread so reading one clears just that one.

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

// Every name after an @ that pings you, besides your login.
function extraMentionNames(db, userId) {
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
  const names = [name, ...extraMentionNames(db, userId)];
  const test = mentionTest(names);
  const toMe = 'EXISTS (SELECT 1 FROM messages p WHERE p.id = m.reply_to AND p.user_id = ?)';
  const likes = names.map(() => 'lower(m.content) LIKE ?').join(' OR ');
  return {
    sql: `SELECT m.id, m.content, ${toMe} AS to_me FROM (SELECT id, content, reply_to FROM messages WHERE channel_id = ? AND id > ? AND (user_id IS NULL OR user_id != ?) AND thread_id IS NULL AND COALESCE(type, 'user') != 'notice' ORDER BY id DESC LIMIT 1000) m WHERE ${likes} OR ${toMe}`,
    // LIKE's _ and % only widen the net; pick() makes the exact test.
    params: (channelId, afterId) => [userId, channelId, afterId, userId, ...names.map(n => `%@${n}%`), userId],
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
      WITH mine AS (
        SELECT tr.thread_id AS id, tr.last_read_reply_id AS seen FROM thread_reads tr WHERE tr.user_id = @u
        UNION ALL
        SELECT p.id, 0 FROM messages p
        WHERE p.user_id = @u AND p.thread_id IS NULL
          AND EXISTS (SELECT 1 FROM messages r WHERE r.thread_id = p.id)
          AND NOT EXISTS (SELECT 1 FROM thread_reads tr WHERE tr.user_id = @u AND tr.thread_id = p.id)
      )
      SELECT mine.id AS parentId, p.channel_id AS channelId,
        (SELECT COUNT(*) FROM (SELECT 1 FROM messages r WHERE r.thread_id = mine.id AND r.id > mine.seen
           AND (r.user_id IS NULL OR r.user_id != @u) LIMIT ${COUNT_CAP})) AS count
      FROM mine JOIN messages p ON p.id = mine.id
      WHERE NOT EXISTS (SELECT 1 FROM forum_topic_mutes f WHERE f.user_id = @u AND f.topic_id = mine.id)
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
  for (const ch of channels) {
    if (!ch || ch.is_dm || !ch.code) continue;
    out.channels[ch.code] = {
      mentions: Array.isArray(ch.unreadMentionIds) ? ch.unreadMentionIds : [],
      news: news.get(ch.id) || [],
      forum: !!ch.is_forum,
    };
  }
  return out;
}

module.exports = { mentionsQuery, extraMentionNames, newsByChannel, marksFor, myRoleNames };
