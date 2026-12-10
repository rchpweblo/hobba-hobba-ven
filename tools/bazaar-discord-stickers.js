#!/usr/bin/env node
'use strict';
// Bizarre Bazaar fork: Discord's own stickers (Wumpus and friends) as native
// Haven stickers. They are Lottie animations, which no Haven client draws, so
// they are drawn once here into animated WebPs that Haven takes in
// (src/bazaarStickers.js adoptLottie).
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');

const USAGE = `Usage:
  node tools/bazaar-discord-stickers.js draw   --data <dir>
  node tools/bazaar-discord-stickers.js relink --data <dir> [--dry-run]

draw    Downloads every Lottie sticker in Discord's sticker packs and draws it
        into <data>/bazaar-lottie-stickers/<id>.webp, with a manifest.json.
        One already drawn is skipped. Needs python3 with rlottie-python and
        Pillow (PYTHONPATH may point at a pip --target folder). Haven takes
        the drawings in the next time it starts.
relink  Gives messages that kept only a Lottie sticker's name
        ("*[sticker: Clumsy]*", relayed before the drawings existed) the
        drawing, once Haven has taken it in. A name only one Lottie sticker
        has is enough; otherwise the Ferry bot asks Discord which sticker
        the message had. A message neither settles is left as it is.
--data  Haven's data folder (the one holding haven.db).`;

const arg = (name) => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : undefined; };
const API = 'https://discord.com/api/v10';
const LOTTIE = 3;
const NAME_LINE = /^\*\[sticker: ([^\]\n]*)\]\*$/;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const validId = (id) => /^\d{1,25}$/.test(String(id || ''));

async function getJson(url, headers = {}) {
  for (let tries = 0; tries < 5; tries++) {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
    if (res.status === 429) { await sleep((Number(res.headers.get('retry-after')) || 2) * 1000); continue; }
    if (!res.ok) return null;
    return res.json();
  }
  return null;
}

async function lottieStickers() {
  const body = await getJson(`${API}/sticker-packs`);
  if (!body || !Array.isArray(body.sticker_packs)) throw new Error('Discord did not list its sticker packs');
  const out = [];
  for (const pack of body.sticker_packs) {
    for (const s of pack.stickers || []) {
      if (Number(s.format_type) === LOTTIE && validId(s.id)) out.push({ id: s.id, name: s.name, pack: pack.name });
    }
  }
  return out;
}

async function draw(dataDir) {
  const inbox = path.join(dataDir, 'bazaar-lottie-stickers');
  fs.mkdirSync(inbox, { recursive: true });
  const all = await lottieStickers();
  const render = path.join(__dirname, 'bazaar-lottie-render.py');
  let drawn = 0, failed = 0;
  for (const s of all) {
    const out = path.join(inbox, `${s.id}.webp`);
    if (fs.existsSync(out)) continue;
    const res = await fetch(`https://discord.com/stickers/${s.id}.json`, { signal: AbortSignal.timeout(30000) });
    const json = path.join(inbox, `${s.id}.json`);
    if (!res.ok) { failed++; console.warn(`  ${s.name} (${s.id}): HTTP ${res.status}`); continue; }
    fs.writeFileSync(json, Buffer.from(await res.arrayBuffer()));
    try {
      execFileSync('python3', [render, json, out], { stdio: ['ignore', 'ignore', 'pipe'], timeout: 5 * 60 * 1000 });
      drawn++;
      console.log(`  ${s.pack} / ${s.name}: ${Math.round(fs.statSync(out).size / 1024)} KB`);
    } catch (err) {
      failed++;
      fs.rmSync(out, { force: true });
      console.warn(`  ${s.name} (${s.id}) could not be drawn: ${String(err.stderr || err.message).trim().split('\n').pop()}`);
    } finally {
      fs.rmSync(json, { force: true });
    }
  }
  // Only the stickers that have a drawing are listed.
  const manifest = all.filter(s => fs.existsSync(path.join(inbox, `${s.id}.webp`)));
  fs.writeFileSync(path.join(inbox, 'manifest.json'), JSON.stringify(manifest, null, 1));
  console.log(`Drew ${drawn}, ${failed} failed; ${manifest.length} of ${all.length} Lottie stickers ready. Restart Haven to take them in.`);
}

async function relink(dataDir, dry) {
  process.env.HAVEN_DATA_DIR = dataDir;
  const Database = require('better-sqlite3');
  const db = new Database(path.join(dataDir, 'haven.db'), { fileMustExist: true });
  db.pragma('busy_timeout = 5000');
  const token = (db.prepare("SELECT value FROM server_settings WHERE key = 'ferry_bot_token'").get() || {}).value;
  const all = await lottieStickers();
  const byName = new Map();
  for (const s of all) byName.set(s.name, [...(byName.get(s.name) || []), s]);
  const takenIn = (id) => db.prepare('SELECT filename FROM bazaar_discord_stickers WHERE discord_id = ?').get(String(id));

  // The Discord channels a Haven message could be in: its thread's, then its channel's.
  const channelsOf = (m) => [
    m.thread_id && db.prepare('SELECT discord_thread_id d FROM bazaar_ferry_chat_threads WHERE root_message_id = ?').get(m.thread_id),
    m.thread_id && db.prepare('SELECT discord_thread_id d FROM ferry_forum_threads WHERE topic_message_id = ?').get(m.thread_id),
    db.prepare('SELECT discord_channel_id d FROM ferry_links WHERE channel_id = ?').get(m.channel_id),
    db.prepare('SELECT discord_channel_id d FROM channels WHERE id = ?').get(m.channel_id),
  ].map(r => r && r.d).filter(validId);
  async function askDiscord(m) {
    if (!token || !validId(m.discord_message_id)) return null;
    for (const ch of [...new Set(channelsOf(m).map(String))]) {
      const msg = await getJson(`${API}/channels/${ch}/messages/${m.discord_message_id}`, { Authorization: `Bot ${token}` });
      const item = msg && (msg.sticker_items || []).find(i => Number(i.format_type) === LOTTIE);
      if (item) return item.id;
      if (msg) return null;
    }
    return null;
  }

  const rows = db.prepare("SELECT id, channel_id, thread_id, discord_message_id, content FROM messages WHERE user_id IS NULL AND content LIKE '*[sticker: %'").all();
  const update = db.prepare('UPDATE messages SET content = ? WHERE id = ? AND content = ?');
  let done = 0, left = 0;
  for (const m of rows) {
    const hit = NAME_LINE.exec(m.content.trim());
    if (!hit) continue;
    const named = byName.get(hit[1]) || [];
    const id = named.length === 1 ? named[0].id : await askDiscord(m);
    const row = id && takenIn(id);
    if (!row) { left++; console.log(`  left: message ${m.id} "${hit[1]}" (${named.length} Lottie stickers by that name${id ? ', not taken in yet' : ''})`); continue; }
    if (!dry) update.run(`/uploads/stickers/${row.filename}`, m.id, m.content);
    done++;
  }
  console.log(`${dry ? 'Would give' : 'Gave'} ${done} message(s) their sticker; ${left} left as they are.`);
}

async function main() {
  const cmd = process.argv[2];
  const dataDir = arg('--data');
  if (!dataDir || !['draw', 'relink'].includes(cmd)) { console.error(USAGE); process.exit(2); }
  if (cmd === 'draw') await draw(path.resolve(dataDir));
  else await relink(path.resolve(dataDir), process.argv.includes('--dry-run'));
}

main().catch((err) => { console.error(err.message); process.exit(1); });
