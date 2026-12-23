'use strict';

// Bizarre Bazaar fork: indexes for the @ mentions list (mentions:me search,
// src/mentionFilter.js). Without them every search read all 1.08M messages
// twice (a count and a page), about 6 s with the whole server waiting.
// - idx_bazaar_messages_at: only messages holding an @ (about 5% of them), so
//   the @name match reads those alone.
// - idx_bazaar_messages_user: messages by author, for "replies to you".
// Building both on the live database takes about a second, once.
function migrateBazaarMentionIndexes(db) {
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_bazaar_messages_at ON messages(created_at) WHERE instr(content, '@') > 0;
    CREATE INDEX IF NOT EXISTS idx_bazaar_messages_user ON messages(user_id) WHERE user_id IS NOT NULL;
  `);
}

// Bizarre Bazaar fork: a thread's replies in order, for one page of them
// (get-thread-messages). A forum topic copied from Discord holds 48,000
// replies, and every page used to read and sort them all. Runs after the
// thread_id column is there. About a second on the live database, once.
function migrateBazaarThreadIndex(db) {
  db.exec('CREATE INDEX IF NOT EXISTS idx_bazaar_messages_thread_at ON messages(thread_id, created_at, id) WHERE thread_id IS NOT NULL');
}

module.exports = { migrateBazaarMentionIndexes, migrateBazaarThreadIndex };
