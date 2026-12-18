'use strict';

// Bizarre Bazaar fork: soundboard sounds play on each listener's own Haven,
// at that listener's own volume (socketHandlers/bazaarSoundboard.js,
// public/js/modules/app-bazaar-sound-levels.js). The person playing a sound
// sends only its name; every client in the call plays the file itself.

// Bundled with Haven, always offered unless an admin turned one off.
const BUILTIN_SOUNDS = [
  { name: 'AOL - Door Open',       url: '/sounds/aol_door_open.mp3',   builtin: true },
  { name: 'AOL - Door Close',      url: '/sounds/aol_door_close.mp3',  builtin: true },
  { name: "AOL - You've Got Mail", url: '/sounds/aol_got_mail.mp3',    builtin: true },
  { name: 'AOL - Message',         url: '/sounds/aol_message.mp3',     builtin: true },
  { name: 'AOL - Files Done',      url: '/sounds/aol_filesdone.mp3',   builtin: true },
];

// The file a soundboard sound plays, or null when there is no such sound
// (or it is a built-in an admin turned off). Only these URLs are ever sent,
// so nobody can make other people's clients fetch an address of their own.
function resolveSound(db, name) {
  if (typeof name !== 'string' || !name || name.length > 60) return null;
  const builtin = BUILTIN_SOUNDS.find(s => s.name === name);
  if (builtin) {
    const off = db.prepare('SELECT 1 FROM disabled_builtin_sounds WHERE name = ?').get(name);
    return off ? null : { name, url: builtin.url };
  }
  const row = db.prepare('SELECT filename FROM custom_sounds WHERE name = ?').get(name);
  return row ? { name, url: `/uploads/${row.filename}` } : null;
}

// Each person's own level for each sound (preference soundboard_levels): a
// JSON object of sound name -> whole percent 0 to 100. Full volume is not
// stored, so the list holds only sounds someone turned down. null = refused.
const MAX_LEVELS = 500;
function cleanSoundLevels(value) {
  let parsed;
  try { parsed = JSON.parse(value); } catch { return null; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const out = {};
  let count = 0;
  for (const [name, level] of Object.entries(parsed)) {
    if (count >= MAX_LEVELS) break;
    if (!name || name.length > 60 || /[\u0000-\u001f\u007f]/.test(name)) continue;
    if (!Number.isInteger(level) || level < 0 || level >= 100) continue;
    out[name] = level;
    count++;
  }
  return JSON.stringify(out);
}

// People whose soundboard sounds you don't hear (preference
// soundboard_muted_users): a JSON list of user ids, never your own.
function cleanSoundMutedUsers(value, selfId) {
  let ids;
  try { ids = JSON.parse(value); } catch { return null; }
  if (!Array.isArray(ids)) return null;
  return JSON.stringify([...new Set(ids.map(Number).filter(n => Number.isInteger(n) && n > 0 && n !== selfId))].slice(0, 500));
}

// How many sounds one person may start: every play starts audio on every
// client in the call, so a held hotkey or a script can't flood it.
const PLAY_BURST = 8;
const PLAY_WINDOW_MS = 10000;
function createPlayLimiter({ burst = PLAY_BURST, windowMs = PLAY_WINDOW_MS, now = Date.now } = {}) {
  const recent = new Map(); // userId -> start times inside the window
  return function allow(userId) {
    const t = now();
    const kept = (recent.get(userId) || []).filter(at => t - at < windowMs);
    if (kept.length >= burst) { recent.set(userId, kept); return false; }
    kept.push(t);
    recent.set(userId, kept);
    if (recent.size > 5000) { for (const [id, times] of recent) if (!times.some(at => t - at < windowMs)) recent.delete(id); }
    return true;
  };
}

module.exports = { BUILTIN_SOUNDS, resolveSound, cleanSoundLevels, cleanSoundMutedUsers, createPlayLimiter, MAX_LEVELS };
