'use strict';

// Bizarre Bazaar fork: the mentions:<person> search filter. mentions:me stays
// as it is (src/mentionFilter.js).
//
// It finds messages that @mention someone, or reply to one of their messages,
// and leaves out their own. The person can be typed by Haven login, by display
// name or by the name Discord gave them, in quotes when it has a space:
// mentions:kardrin, mentions:"Mr. Wheat". Everyone who goes by that name
// counts, and a Discord account linked to a Haven one is the same person.
// @everyone, @here and roles don't count: they would drown the real ones.
//
// A Discord person without a Haven account is written <@id> in messages. The
// messages they wrote have no Haven author, but nearly all carry their Discord
// picture, whose address holds their id, so replies to them are found by that;
// the rest go by the name shown.
// The caller still limits results to channels the searcher can open.

const { IN_JSON, jsonList } = require('./bazaarSqlList');
const { registerMentionFunction } = require('./bazaarUnreadMarks');

const SNOWFLAKE = /^\d{15,25}$/;
const LOGIN = /^[a-z0-9_]+$/;
const MAX_DISCORD = 10; // people of one name; there is hardly ever a second

const plain = (s) => String(s || '').replace(/"/g, '').trim().toLowerCase();
const all = (db, sql, ...args) => { try { return db.prepare(sql).all(...args); } catch { return []; } }; // no such table in a bare test database

/** Takes mentions:<person> out of a search: { query, person } (null without one). */
function parse(query) {
  let person = null;
  const rest = String(query).replace(/\bmentions:"([^"]+)"|\bmentions:(\S+)/gi, (_, quoted, bare) => {
    person = String(quoted || bare).trim().replace(/^@(?=.)/, '').slice(0, 100) || null;
    return '';
  });
  return { query: rest, person };
}

/**
 * Who goes by this name: { users: [{ id, login }], discord: [ids], names }.
 * `names` are the lowercased names their Discord messages may show.
 */
function peopleNamed(db, typed) {
  const name = plain(typed);
  const users = new Map(), discord = new Set(), names = new Set([name]);
  if (!name) return { users: [], discord: [], names: [] };
  const addUser = (u) => { if (u) users.set(u.id, { id: u.id, login: String(u.username || '').toLowerCase() }); };
  for (const u of all(db, "SELECT id, username, display_name FROM users WHERE username = ? COLLATE NOCASE OR replace(display_name, '\"', '') = ? COLLATE NOCASE", name, name)) addUser(u);
  const known = all(db, "SELECT discord_id, name FROM bazaar_discord_names WHERE kind = 'user'");
  for (const r of known) if (plain(r.name) === name) discord.add(String(r.discord_id));
  // A name only seen on messages (an old nickname): the id is in the picture.
  if (!users.size && !discord.size) {
    const seen = all(db, `SELECT p.webhook_avatar AS a FROM messages m JOIN messages p ON p.id = m.reply_to
      WHERE m.reply_to IS NOT NULL AND p.user_id IS NULL AND p.webhook_username = ? COLLATE NOCASE
        AND instr(p.webhook_avatar, '/avatars/') > 0 LIMIT 1`, name)[0];
    const id = seen && /\/(?:users|avatars)\/(\d{15,25})\//.exec(seen.a);
    if (id) discord.add(id[1]);
  }
  // Linked accounts, both ways.
  const links = all(db, `SELECT l.discord_id, u.id, u.username FROM bazaar_discord_links l
    JOIN users u ON u.id = l.user_id WHERE l.source != 'none'`);
  for (const l of links) if (discord.has(String(l.discord_id))) addUser(l);
  for (const l of links) if (users.has(l.id)) discord.add(String(l.discord_id));
  const ids = [...discord].filter(id => SNOWFLAKE.test(id)).slice(0, MAX_DISCORD);
  for (const r of known) if (ids.includes(String(r.discord_id))) names.add(plain(r.name));
  return { users: [...users.values()], discord: ids, names: ids.length ? [...names] : [] };
}

/** The filter as { sql, params } on messages alias `m`, or null for nobody. */
function condition(db, typed) {
  const who = peopleNamed(db, typed);
  if (!who.users.length && !who.discord.length) return null;
  const logins = who.users.map(u => u.login).filter(l => LOGIN.test(l));
  const userIds = jsonList(who.users.map(u => u.id));
  const names = jsonList(who.names);

  const says = [], saysParams = [];
  if (logins.length && registerMentionFunction(db)) {
    says.push('bazaar_mentions_any(content, ?)');
    saysParams.push(logins.join('\n'));
  }
  for (const id of who.discord) {
    says.push('instr(content, ?) > 0', 'instr(content, ?) > 0');
    saysParams.push(`<@${id}>`, `<@!${id}>`);
  }

  // Written by them, on alias `a`.
  const wrote = (a) => {
    const parts = [`${a}.user_id ${IN_JSON}`], params = [userIds];
    if (who.discord.length) {
      parts.push(`(${a}.user_id IS NULL AND (lower(COALESCE(${a}.webhook_username, '')) ${IN_JSON}${
        who.discord.map(() => ` OR instr(${a}.webhook_avatar, ?) > 0`).join('')}))`);
      params.push(names, ...who.discord.map(id => `/${id}/`));
    }
    return { sql: `(${parts.join(' OR ')})`, params };
  };
  const mine = wrote('m'), parent = wrote('p');

  // Id lists, so SQLite reads the messages with an @ and the replies through
  // their own indexes and never the whole table (src/bazaarMentionIndexes.js).
  // Two lists, not one UNION: that one is merged in id order, off the table.
  return {
    sql: `((
      m.id IN (SELECT id FROM messages WHERE instr(content, '@') > 0 AND (${says.join(' OR ') || '0'}))
      OR m.id IN (SELECT r.id FROM messages r JOIN messages p ON p.id = r.reply_to WHERE r.reply_to IS NOT NULL AND ${parent.sql})
    ) AND COALESCE(${mine.sql}, 0) = 0)`,
    params: [...saysParams, ...parent.params, ...mine.params],
  };
}

module.exports = { parse, peopleNamed, condition };
