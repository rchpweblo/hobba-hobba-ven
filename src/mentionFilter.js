'use strict';

// The mentions:me search filter, behind the @ button in the account bar.
// It matches messages that @mention the searcher by login name or reply to
// one of their messages, and leaves out their own messages. Login names are
// only letters, digits and _, so a GLOB on the lowercased text with character
// classes on both sides matches @bob but not @bobby, and not x@bob.com.
// The caller still limits results to channels the searcher can open.
//
// Bizarre Bazaar fork: `extraNames` (lowercased: everyone, here, your roles,
// from src/bazaarUnreadMarks.js extraMentionNames, which also registers the
// bazaar_mentions_any SQL function that tests them all in one pass) ping
// you as well.
function mentionsMeCondition(userId, loginName, extraNames = []) {
  const name = String(loginName || '').toLowerCase();
  if (!Number.isInteger(userId) || userId <= 0 || !/^[a-z0-9_]+$/.test(name)) return null;
  const extra = (Array.isArray(extraNames) ? extraNames : []).filter(n => typeof n === 'string' && n.trim()).map(n => n.toLowerCase());
  const globs = "(' ' || lower(content) || ' ') GLOB ?" + (extra.length ? ' OR bazaar_mentions_any(content, ?)' : '');
  // Bizarre Bazaar fork: written as two id lists so SQLite can use the
  // partial indexes from src/bazaarMentionIndexes.js (messages holding an @,
  // and messages by author) instead of reading every message. On 1.08M
  // messages that took the @ list from ~6 s to ~0.6 s. Same matches as before.
  return {
    sql: `(COALESCE(m.user_id, 0) != ? AND (
      m.id IN (SELECT id FROM messages WHERE instr(content, '@') > 0 AND (${globs}))
      OR m.reply_to IN (SELECT id FROM messages WHERE user_id = ?)
    ))`,
    params: [userId, `*[^a-z0-9_@]@${name}[^a-z0-9_]*`, ...(extra.length ? [extra.join('\n')] : []), userId],
  };
}

function unreadMentionsQuery(userId, loginName, cap = 99) {
  const name = String(loginName || '').toLowerCase();
  if (!Number.isInteger(userId) || userId <= 0 || !/^[a-z0-9_]+$/.test(name)) return null;
  const word = new RegExp(`(^|[^a-z0-9_@])@${name}([^a-z0-9_]|$)`);
  const toMe = 'EXISTS (SELECT 1 FROM messages p WHERE p.id = m.reply_to AND p.user_id = ?)';
  return {
    sql: `SELECT m.id, m.content, ${toMe} AS to_me FROM (SELECT id, content, reply_to FROM messages WHERE channel_id = ? AND id > ? AND (user_id IS NULL OR user_id != ?) AND thread_id IS NULL AND COALESCE(type, 'user') != 'notice' ORDER BY id DESC LIMIT 1000) m WHERE lower(m.content) LIKE ? OR ${toMe}`,
    params: (channelId, afterId) => [userId, channelId, afterId, userId, `%@${name}%`, userId],
    pick: rows => rows.filter(r => r.to_me || word.test(String(r.content || '').toLowerCase())).map(r => Number(r.id)).sort((a, b) => a - b).slice(-cap),
  };
}
module.exports = { mentionsMeCondition, unreadMentionsQuery };
