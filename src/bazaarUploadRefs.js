'use strict';

// Bizarre Bazaar fork: which messages still show an uploaded file, without
// reading all of them.
//
// Before a replaced profile picture or a deleted message's file leaves
// uploads/, Haven looks for it in every message. With a million of them,
// most copied from Discord with an avatar link each, replacing a profile
// picture stopped the whole server for three seconds. These indexes hold only
// the messages that link an upload at all, about one in ten, so the same check
// takes about a tenth of a second. Building them on the live database takes
// about a second, once; they take 1.4 MB.

const LINKS_UPLOAD = "LIKE '%/uploads/%'";
const COLUMNS = ['content', 'persona_avatar', 'webhook_avatar'];

/** Runs after every column is there. */
function migrateBazaarUploadRefs(db) {
  for (const col of COLUMNS) {
    db.exec(`CREATE INDEX IF NOT EXISTS idx_bazaar_messages_file_${col} ON messages(id) WHERE ${col} ${LINKS_UPLOAD}`);
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_bazaar_messages_e2e_files ON messages(id) WHERE e2e_files IS NOT NULL');
}

/**
 * The texts of messages that may link one of these files, for
 * collectUploadRelPaths to read. A link holds the file's name as it is unless
 * it is percent-encoded, so those with a % all come along.
 */
function* uploadTexts(db, relPaths) {
  const names = JSON.stringify([...relPaths].map(p => p.split('/').pop()));
  for (const col of COLUMNS) {
    const rows = db.prepare(`SELECT ${col} AS text FROM messages WHERE ${col} ${LINKS_UPLOAD}
      AND (instr(${col}, '%') > 0 OR EXISTS (SELECT 1 FROM json_each(?) f WHERE instr(${col}, f.value) > 0))`).iterate(names);
    for (const row of rows) yield row.text;
  }
}

module.exports = { migrateBazaarUploadRefs, uploadTexts, LINKS_UPLOAD };
