/**
 * Bizarre Bazaar fork: Discord's files in older messages are copied into
 * Haven once (src/ferry.js bazaarBackfillDiscordFiles), and Discord's own
 * Lottie stickers, drawn ahead of time, become native Haven stickers
 * (src/bazaarStickers.js adoptLottie).
 *
 * Boots a Haven server on a scratch port and data dir, pointed at the
 * stand-in Discord in test/fakeDiscord.js, as test/bazaarFerrySync.test.js does:
 *   node --test test/bazaarDiscordBackfill.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { io } = require('socket.io-client');
const Database = require('better-sqlite3');
const { startFakeDiscord, GUILD_ID, TEXT_ID } = require('./fakeDiscord');

const PORT = 3664;
const DISCORD_PORT = 3665;
const BASE = `http://localhost:${PORT}`;
const DATA = path.join(os.tmpdir(), `haven-bazaar-discord-backfill-${Date.now()}`);
const FAKE_TOKEN = 'FAKE' + 'x'.repeat(66);
// A 1x1 WebP, standing in for a drawn sticker.
const TINY_WEBP = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64');
const DRAWN = '749054660769218631';

let server;
let discord;

const post = (p, body) => new Promise((res, rej) => {
  const d = JSON.stringify(body);
  const r = http.request({ host: 'localhost', port: PORT, path: p, method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(d) } },
    (x) => { let b = ''; x.on('data', (c) => (b += c)); x.on('end', () => { try { res(JSON.parse(b)); } catch { res({ raw: b }); } }); });
  r.on('error', rej); r.write(d); r.end();
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function connect(token) {
  const s = io(BASE, { auth: { token }, transports: ['websocket'], forceNew: true });
  return new Promise((res, rej) => { s.on('connect', () => res(s)); s.on('connect_error', rej); });
}
function next(sock, event, filter = () => true, ms = 4000) {
  return new Promise((res) => {
    const t = setTimeout(() => { sock.off(event, h); res(null); }, ms);
    const h = (data) => { if (!filter(data)) return; clearTimeout(t); sock.off(event, h); res(data); };
    sock.on(event, h);
  });
}
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await wait(100);
  }
  return null;
}

test.before(async () => {
  // A drawn sticker waiting, as tools/bazaar-discord-stickers.js leaves it.
  const inbox = path.join(DATA, 'bazaar-lottie-stickers');
  fs.mkdirSync(inbox, { recursive: true });
  fs.writeFileSync(path.join(inbox, `${DRAWN}.webp`), TINY_WEBP);
  fs.writeFileSync(path.join(inbox, '999.webp'), Buffer.from('not a webp at all'));
  fs.writeFileSync(path.join(inbox, 'manifest.json'), JSON.stringify([
    { id: DRAWN, name: 'Wave', pack: 'Wumpus Beyond' },
    { id: '999', name: 'Broken', pack: 'Test' },
    { id: '1000', name: 'Missing', pack: 'Test' },
  ]));
  discord = await startFakeDiscord(DISCORD_PORT);
  server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, PORT: String(PORT), HAVEN_DATA_DIR: DATA, ADMIN_USERNAME: 'admin', FORCE_HTTP: 'true',
      NODE_ENV: 'test',
      FERRY_TEST_DISCORD_API: `http://127.0.0.1:${DISCORD_PORT}`,
      FERRY_TEST_DISCORD_GATEWAY: `ws://127.0.0.1:${DISCORD_PORT}`,
      FERRY_TEST_DISCORD_CDN: `http://127.0.0.1:${DISCORD_PORT}`,
      BAZAAR_BACKFILL_DELAY_MS: '300',
    },
    stdio: 'ignore',
  });
  for (let i = 0; i < 60; i++) {
    try {
      await new Promise((res, rej) => http.get(`${BASE}/api/health`, (r) => (r.statusCode === 200 ? res() : rej())).on('error', rej));
      return;
    } catch { await wait(500); }
  }
  throw new Error('server did not start');
});

test.after(async () => {
  await new Promise((res) => {
    if (!server || server.exitCode !== null) return res();
    server.once('exit', () => res());
    server.kill();
  });
  await discord?.close();
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch {}
});

const ALICE = { id: '1300000000000000100', username: 'alice', global_name: 'Alice', avatar: null, discriminator: '0' };

test('older Discord videos are copied in once; drawn Lottie stickers become Haven stickers', async (t) => {
  const db = new Database(path.join(DATA, 'haven.db'));
  t.after(() => db.close());

  // Taken in at start: the good drawing only.
  const adopted = await until(() => db.prepare('SELECT filename FROM bazaar_discord_stickers WHERE discord_id = ?').get(DRAWN));
  assert.ok(adopted, 'the drawn sticker was taken in');
  assert.strictEqual(adopted.filename, `discord-${DRAWN}.webp`);
  assert.ok(fs.existsSync(path.join(DATA, 'uploads', 'stickers', adopted.filename)), 'stored with the stickers');
  assert.strictEqual(db.prepare("SELECT COUNT(*) n FROM bazaar_discord_stickers WHERE discord_id IN ('999', '1000')").get().n, 0, 'a file that is not a WebP, or is missing, is skipped');
  assert.strictEqual(db.prepare("SELECT COUNT(*) n FROM stickers WHERE filename = ?").get(adopted.filename).n, 0, 'not put in the picker');

  const admin = await post('/api/auth/register', { username: 'admin', password: 'backfill12345', eulaVersion: '2.0', ageVerified: true });
  assert.ok(admin.token, 'admin registered');
  const A = await connect(admin.token);
  t.after(() => A.disconnect());
  const list = next(A, 'channels-list', (chs) => Array.isArray(chs) && chs.some((c) => c.name === 'talk'));
  A.emit('create-channel', { name: 'talk' });
  const talk = (await list).find((c) => c.name === 'talk');
  const talkId = db.prepare('SELECT id FROM channels WHERE code = ?').get(talk.code).id;

  // History from before the copier signed links: no Haven author.
  const old = (discordId, content) => Number(db.prepare("INSERT INTO messages (channel_id, user_id, content, imported_from, discord_message_id, webhook_username) VALUES (?, NULL, ?, 'discord', ?, 'Alice')")
    .run(talkId, content, discordId).lastInsertRowid);
  const clip = old('2000000000000000001', 'old clip https://cdn.discordapp.com/attachments/5/6/clip.mp4');
  const gone = old('2000000000000000002', 'https://cdn.discordapp.com/attachments/5/7/gone.mp4');
  const pic = old('2000000000000000003', 'https://cdn.discordapp.com/attachments/5/8/pic.png');
  const both = old('2000000000000000004', 'https://cdn.discordapp.com/attachments/5/9/two.webm\nhttps://cdn.discordapp.com/attachments/5/10/also.png');

  // Ferry's first connect starts it.
  const tokenOk = next(A, 'ferry:token-ok');
  A.emit('ferry:set-token', { token: FAKE_TOKEN });
  assert.ok(await tokenOk, 'the fake Discord accepted the token');
  A.emit('ferry:set-option', { key: 'ferry_enabled', value: true });

  // The table is made when it first runs.
  const tried = await until(() => { try { return db.prepare("SELECT COUNT(*) n FROM bazaar_discord_backfill WHERE kind = 'videos'").get().n >= 3; } catch { return false; } }, 15000);
  assert.ok(tried, 'the video messages were tried');
  const content = (id) => db.prepare('SELECT content FROM messages WHERE id = ?').get(id).content;
  const lines = content(clip).split('\n');
  assert.strictEqual(lines[0], 'old clip', 'the words stay');
  assert.match(lines[1], /^\[file:clip\.mp4\]\(\/uploads\/\d+-[0-9a-f]{16}\.mp4\|[^)]+\)$/, 'the video is a Haven upload');
  assert.strictEqual(content(gone), 'https://cdn.discordapp.com/attachments/5/7/gone.mp4', 'one Discord deleted stays a link');
  assert.strictEqual(content(pic), 'https://cdn.discordapp.com/attachments/5/8/pic.png', 'pictures are left alone by default');
  const b = content(both).split('\n');
  assert.match(b[0], /^\[file:two\.webm\]\(\/uploads\//, 'a video next to a picture is copied');
  assert.strictEqual(b[1], 'https://cdn.discordapp.com/attachments/5/10/also.png', 'and the picture is not');
  const rows = db.prepare('SELECT message_id, copied FROM bazaar_discord_backfill ORDER BY message_id').all();
  assert.deepStrictEqual(rows.map(r => [r.message_id, r.copied]), [[clip, 1], [gone, 0], [both, 1]], 'each tried once, and remembered');
  // Signed, and still 404: remembered as deleted at Discord, for the note.
  assert.deepStrictEqual(db.prepare('SELECT path FROM bazaar_discord_gone').all().map(r => r.path), ['/attachments/5/7/gone.mp4']);
  const goneNow = await new Promise((resolve, reject) => {
    const payload = JSON.stringify({ links: ['https://cdn.discordapp.com/attachments/5/7/gone.mp4', 'https://cdn.discordapp.com/attachments/5/8/pic.png', 'https://example.com/attachments/5/7/gone.mp4'] });
    const r = http.request({ host: 'localhost', port: PORT, path: '/api/bazaar-discord-gone', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), Authorization: `Bearer ${admin.token}` } }, (res) => {
      let s = ''; res.on('data', (c) => { s += c; }); res.on('end', () => resolve({ status: res.statusCode, body: s }));
    });
    r.on('error', reject); r.end(payload);
  });
  assert.strictEqual(goneNow.status, 200);
  assert.deepStrictEqual(await post('/api/bazaar-discord-gone', { links: [] }), { error: 'Unauthorized' }, 'signed in only');
  assert.deepStrictEqual(JSON.parse(goneNow.body), { gone: ['https://cdn.discordapp.com/attachments/5/7/gone.mp4'] }, 'the server says which links are gone');
  assert.strictEqual(db.prepare('SELECT COUNT(*) n FROM bazaar_ferry_outbox').get().n, 0, 'nothing is sent to Discord');
  assert.strictEqual(db.prepare('SELECT edited_at FROM messages WHERE id = ?').get(clip).edited_at, null, 'not marked edited');

  // A relayed Lottie sticker: the drawing when there is one, else its name.
  const cfg = next(A, 'ferry:config', (c) => c.links.length === 1, 10000);
  await until(async () => {
    const p = next(A, 'ferry:config');
    A.emit('ferry:get-config');
    const c = await p;
    return c && c.state.connected && c.guilds.length ? c : null;
  }, 10000);
  A.emit('ferry:create-link', { channelCode: talk.code, guildId: GUILD_ID, discordChannelId: TEXT_ID, direction: 'both', outMode: 'all' });
  assert.ok(await cfg, 'paired');
  const MID = discord.newId();
  discord.dispatch('MESSAGE_CREATE', { id: MID, channel_id: TEXT_ID, guild_id: GUILD_ID, type: 0, content: '', author: ALICE, attachments: [], embeds: [], mentions: [],
    sticker_items: [{ id: DRAWN, name: 'Wave', format_type: 3 }] });
  const relayed = await until(() => db.prepare('SELECT content FROM messages WHERE discord_message_id = ?').get(MID), 10000);
  assert.strictEqual(relayed && relayed.content, `/uploads/stickers/discord-${DRAWN}.webp`, 'shown as the drawn sticker');
  const MID2 = discord.newId();
  discord.dispatch('MESSAGE_CREATE', { id: MID2, channel_id: TEXT_ID, guild_id: GUILD_ID, type: 0, content: '', author: ALICE, attachments: [], embeds: [], mentions: [],
    sticker_items: [{ id: '1000', name: 'Missing', format_type: 3 }] });
  const named = await until(() => db.prepare('SELECT content FROM messages WHERE discord_message_id = ?').get(MID2), 10000);
  assert.strictEqual(named && named.content, '*[sticker: Missing]*', 'one not drawn keeps its name');
});
