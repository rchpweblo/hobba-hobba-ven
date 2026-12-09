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

module.exports = { migrateBazaarMentionIndexes };
