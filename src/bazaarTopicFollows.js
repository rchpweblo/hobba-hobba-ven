'use strict';

// Bizarre Bazaar fork: following and unfollowing forum posts.
//
// Haven has you follow a post once you started it or replied in it: you hear
// its replies and the forum gets a 💬 (src/threadNotify.js,
// src/bazaarUnreadMarks.js). A row here changes that for one person:
// - following 1: you follow it without having written in it;
// - following 0, unfollowed: you do not, until you reply in it again or
//   follow it.
// `since_id` is the newest reply at that moment. After unfollowing,
// only a later reply of yours counts as coming back. After following a post
// you did not follow, only later replies are news.
//
// Muting a post still wins over following it, and mentions and replies to you
// reach you either way.

function migrateBazaarTopicFollows(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS bazaar_topic_follows (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      topic_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      following INTEGER NOT NULL,
      since_id INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, topic_id)
    );
    CREATE INDEX IF NOT EXISTS idx_bazaar_topic_follows_topic ON bazaar_topic_follows(topic_id);
  `);
}

// For a row `f`: this person unfollowed the post and has not replied in it since.
const UNFOLLOWED = `(f.following = 0 AND NOT EXISTS (
  SELECT 1 FROM messages back WHERE back.thread_id = f.topic_id AND back.user_id = f.user_id AND back.id > f.since_id))`;

// Haven's followers of a thread, with the people who chose to and without the
// ones who unfollowed. Without the table (PostgreSQL, a bare test database) they
// stay as they are.
function adjustFollowers(db, topicId, ids) {
  let rows;
  try {
    rows = db.prepare(`
      SELECT f.user_id AS id, f.following, ${UNFOLLOWED} AS gone,
        EXISTS (SELECT 1 FROM forum_topic_mutes x WHERE x.user_id = f.user_id AND x.topic_id = f.topic_id) AS muted
      FROM bazaar_topic_follows f WHERE f.topic_id = ?
    `).all(topicId);
  } catch {
    return ids;
  }
  if (!rows.length) return ids;
  const out = new Set(ids);
  for (const r of rows) {
    if (r.gone) out.delete(r.id);
    else if (r.following && !r.muted) out.add(r.id);
  }
  return [...out].sort((a, b) => a - b);
}

// Which of these posts this person follows: by choice, or started or replied
// in and not unfollowed.
function followedIn(db, userId, topicIds) {
  if (!topicIds || !topicIds.length) return new Set();
  return new Set(db.prepare(`
    SELECT m.id FROM json_each(@ids) j
    JOIN messages m ON m.id = j.value
    LEFT JOIN bazaar_topic_follows f ON f.user_id = @u AND f.topic_id = m.id
    WHERE f.following = 1
      OR (m.user_id = @u AND f.following IS NULL)
      OR EXISTS (SELECT 1 FROM messages r WHERE r.thread_id = m.id AND r.user_id = @u AND r.id > COALESCE(f.since_id, 0))
  `).all({ u: userId, ids: JSON.stringify(topicIds) }).map(r => r.id));
}

function setFollow(db, userId, topicId, follow) {
  const top = db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM messages WHERE thread_id = ?').get(topicId).n;
  let since = top;
  if (follow) {
    // Followed already, and it has a read position (or it is yours): what you
    // have not read there stays new.
    const known = db.prepare(`
      SELECT 1 FROM messages m WHERE m.id = @t
        AND (m.user_id = @u OR EXISTS (SELECT 1 FROM thread_reads tr WHERE tr.user_id = @u AND tr.thread_id = m.id))
    `).get({ t: topicId, u: userId });
    if (known && followedIn(db, userId, [topicId]).size) since = 0;
  }
  // Following twice keeps the first moment.
  db.prepare(`
    INSERT INTO bazaar_topic_follows (user_id, topic_id, following, since_id) VALUES (@u, @t, @f, @s)
    ON CONFLICT(user_id, topic_id) DO UPDATE SET following = excluded.following, since_id = excluded.since_id
      WHERE bazaar_topic_follows.following != 1 OR excluded.following != 1
  `).run({ u: userId, t: topicId, f: follow ? 1 : 0, s: since });
}

// Messages moved into a post (src/moveToThread.js) are old news. Whoever chose
// to follow it and had nothing new there before the move has nothing new after.
function caughtUpFollowers(db, topicId) {
  return db.prepare(`
    SELECT f.user_id AS id FROM bazaar_topic_follows f
    LEFT JOIN thread_reads tr ON tr.user_id = f.user_id AND tr.thread_id = f.topic_id
    WHERE f.topic_id = ? AND f.following = 1
      AND NOT EXISTS (SELECT 1 FROM messages r WHERE r.thread_id = f.topic_id
        AND r.id > MAX(f.since_id, COALESCE(tr.last_read_reply_id, 0)) AND (r.user_id IS NULL OR r.user_id != f.user_id))
  `).all(topicId).map(r => r.id);
}

function keepCaughtUp(db, topicId, userIds) {
  const set = db.prepare(`UPDATE bazaar_topic_follows SET since_id = COALESCE((SELECT MAX(id) FROM messages WHERE thread_id = @t), 0)
    WHERE topic_id = @t AND user_id = @u AND following = 1`);
  for (const u of userIds) set.run({ t: topicId, u });
}

module.exports = { caughtUpFollowers, keepCaughtUp, migrateBazaarTopicFollows, adjustFollowers, followedIn, setFollow, UNFOLLOWED };
