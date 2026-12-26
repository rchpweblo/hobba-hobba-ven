'use strict';

// Bizarre Bazaar fork: Game Servers (src/bazaarGameServers.js): the Minecraft
// status ping against a fake server, reading what a proxy says, the address
// and post links, who sees what, and when clients are told to look again.
//
//   node --test test/bazaarGameServers.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

process.env.HAVEN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'haven-gs-'));
process.env.JWT_SECRET = process.env.JWT_SECRET || 'j'.repeat(64);
const { initDatabase } = require('../src/database');
const gs = require('../src/bazaarGameServers');
const { _mc: mc, _steam: steam } = gs;
const dgram = require('node:dgram');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

// A Minecraft server that answers the status request with `reply` (an object,
// or a function of the handshake), in `chunks` pieces.
function fakeServer({ reply, chunks = 1, silent = false } = {}) {
  const seen = [];
  const server = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on('error', () => {});
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      // handshake packet, then the empty status request (1 byte length + 1 byte id)
      const len = mc.readVarInt(buf, 0);
      if (!len || buf.length < len.next + len.value + 2) return;
      let off = mc.readVarInt(buf, len.next).next;               // packet id 0
      const proto = mc.readVarInt(buf, off); off = proto.next;
      const hl = mc.readVarInt(buf, off); off = hl.next;
      const host = buf.subarray(off, off + hl.value).toString(); off += hl.value;
      const port = buf.readUInt16BE(off); off += 2;
      const next = mc.readVarInt(buf, off).value;
      seen.push({ protocol: proto.value, host, port, next, request: [...buf.subarray(len.next + len.value)] });
      buf = Buffer.alloc(0);
      if (silent) return;
      const json = Buffer.from(JSON.stringify(typeof reply === 'function' ? reply(host) : reply));
      const body = Buffer.concat([mc.varInt(0), mc.varInt(json.length), json]);
      const pkt = Buffer.concat([mc.varInt(body.length), body]);
      const size = Math.ceil(pkt.length / chunks);
      for (let i = 0; i < chunks; i++) setTimeout(() => sock.write(pkt.subarray(i * size, (i + 1) * size)), i * 15);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, seen })));
}

const deps = (over = {}) => ({
  resolveSrv: async () => { throw new Error('no SRV'); },
  lookupAll: async () => ['127.0.0.1'],
  ownAddresses: () => new Set(['127.0.0.1']),
  ownPublicIp: async () => '203.0.113.9',
  connect: (o) => net.connect(o),
  timeoutMs: 1500,
  ...over,
});

const GFC = {
  version: { name: 'Velocity 1.7.2-26.3', protocol: 758 },
  players: { max: 20, online: 1, sample: [{ name: 'John_Wheatfield', id: '0' }] },
  description: { text: '', extra: [{ text: '§6Gregga' }, { text: 'FirmaCraft', bold: true }, { text: '\n§7second line' }] },
};

test('the Minecraft wire format: numbers, the handshake, addresses and chat text', () => {
  for (const n of [0, 1, 127, 128, 300, 25565, 2097151, 2 ** 31 - 1]) assert.equal(mc.readVarInt(mc.varInt(n), 0).value, n);
  assert.equal(mc.readVarInt(Buffer.from([0x80]), 0), null, 'not all here yet');
  const hs = mc.mcHandshake('mc.greg.internetbeers.com', 7700);
  const len = mc.readVarInt(hs, 0);
  assert.deepEqual([...hs.subarray(len.next + len.value)], [1, 0], 'then an empty status request');

  assert.deepEqual(mc.mcParseAddress('mc.greg.internetbeers.com'), { host: 'mc.greg.internetbeers.com', port: null });
  assert.deepEqual(mc.mcParseAddress(' MC.Example.com:25566 '), { host: 'mc.example.com', port: 25566 });
  assert.deepEqual(mc.mcParseAddress('minecraft://192.168.1.60:7700/'), { host: '192.168.1.60', port: 7700 });
  assert.deepEqual(mc.mcParseAddress('[::1]:25565'), { host: '::1', port: 25565 });
  for (const bad of ['', 'http://x.com/path', 'a b', 'host:0', 'host:70000', 'a..b', '.x']) assert.equal(mc.mcParseAddress(bad), null, bad);

  assert.equal(mc.mcPlain('plain'), 'plain');
  assert.equal(mc.mcPlain(GFC.description), '§6GreggaFirmaCraft\n§7second line');
  assert.equal(mc.mcPlain([{ text: 'a' }, 'b', { translate: 'c' }]), 'abc');
});

test('reading a status: the proxy says whether the server is up', () => {
  const on = mc.mcInterpret({ ...GFC, proxyBackend: { server: 'gfc', online: true, version: '1.18.2', protocol: 758 } });
  assert.equal(on.online, true);
  assert.equal(on.name, 'GreggaFirmaCraft', 'first line, colours gone');
  assert.deepEqual(on.players, { online: 1, max: 20 });
  assert.deepEqual(on.sample, ['John_Wheatfield']);
  assert.equal(on.version, '1.18.2', "the server's own version, not the proxy's");
  assert.equal(on.backendId, 'gfc');

  const down = mc.mcInterpret({ ...GFC, proxyBackend: { server: 'gfc', online: false, reason: 'unreachable' } });
  assert.deepEqual(down, { online: false, reason: 'unreachable', backendId: 'gfc' }, 'players are the proxy\'s then, not shown');
  assert.equal(mc.mcInterpret({ ...GFC, proxyBackend: { server: null, online: false, reason: 'no-route' } }).reason, 'no-route');

  // An older proxy without proxyBackend: its fallback text means down.
  const old = mc.mcInterpret({ ...GFC, description: `§cOops. ${mc.MC_DOWN_TEXT}, try later` });
  assert.equal(old.online, false);
  const plain = mc.mcInterpret(GFC);
  assert.equal(plain.online, true);
  assert.equal(plain.version, null, "a proxy's version is not the server's");
  assert.equal(mc.mcInterpret({ ...GFC, version: { name: 'Paper 1.20.4' } }).version, 'Paper 1.20.4');

  const icon = 'data:image/png;base64,AAAA';
  assert.equal(mc.mcInterpret({ ...GFC, favicon: icon }).favicon, icon);
  assert.equal(mc.mcInterpret({ ...GFC, favicon: 'javascript:alert(1)' }).favicon, null);
  assert.equal(mc.mcInterpret({ description: '', players: {} }).name, null);
});

test('pinging: the typed name goes in the handshake, our own address is reached over loopback', async () => {
  const fake = await fakeServer({ reply: (host) => ({ ...GFC, description: host }), chunks: 3 });
  try {
    // SRV record, pointing at our own public address.
    const d = deps({
      resolveSrv: async (name) => (name === '_minecraft._tcp.mc.greg.internetbeers.com'
        ? [{ name: 'mc.greg.internetbeers.com.', port: fake.port, priority: 0, weight: 5 }] : []),
      lookupAll: async () => ['203.0.113.9'],
    });
    const t = await mc.mcTarget({ host: 'mc.greg.internetbeers.com', port: null }, d);
    assert.deepEqual(t, { connectHost: '127.0.0.1', port: fake.port, handshakeHost: 'mc.greg.internetbeers.com', handshakePort: fake.port });
    const s = await mc.mcProbe({ host: 'mc.greg.internetbeers.com', port: null }, d);
    assert.equal(s.online, true);
    assert.equal(s.name, 'mc.greg.internetbeers.com', 'the proxy saw the typed name');
    assert.equal(fake.seen[0].protocol, 758);
    assert.equal(fake.seen[0].next, 1, 'status, not login');
    assert.deepEqual(fake.seen[0].request, [1, 0]);

    // Someone else's server is connected to as it is.
    const away = await mc.mcTarget({ host: 'play.example.org', port: null }, deps({ lookupAll: async () => ['198.51.100.7'] }));
    assert.deepEqual(away, { connectHost: '198.51.100.7', port: 25565, handshakeHost: 'play.example.org', handshakePort: 25565 });
  } finally { fake.server.close(); }
});

test('pinging: nobody listening, or no answer, is down', async () => {
  const closed = await new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  assert.deepEqual(await mc.mcProbe({ host: '127.0.0.1', port: closed }, deps()), { online: false, reason: 'unreachable', backendId: null });
  const silent = await fakeServer({ silent: true });
  try {
    const started = Date.now();
    const s = await mc.mcProbe({ host: '127.0.0.1', port: silent.port }, deps({ timeoutMs: 300 }));
    assert.equal(s.reason, 'timeout');
    assert.ok(Date.now() - started < 1500);
  } finally { silent.server.close(); }
});

test('the list: post links, who sees what, and telling clients only when something changed', async () => {
  const db = initDatabase();
  const mk = (name, admin = 0, guest = 0) => {
    const id = Number(db.prepare('INSERT INTO users (username, password_hash, is_admin, is_guest) VALUES (?, ?, ?, ?)').run(name, 'x', admin, guest).lastInsertRowid);
    return { id, username: name, isAdmin: !!admin, isGuest: !!guest };
  };
  const admin = mk('gs-admin', 1), member = mk('gs-member'), outsider = mk('gs-outsider'), guest = mk('gs-guest', 0, 1);
  const forum = Number(db.prepare("INSERT INTO channels (name, code, is_forum) VALUES ('servers', 'srvcode1', 1)").run().lastInsertRowid);
  const other = Number(db.prepare("INSERT INTO channels (name, code) VALUES ('general', 'gencode1')").run().lastInsertRowid);
  for (const u of [member, guest]) db.prepare('INSERT INTO channel_members (channel_id, user_id) VALUES (?, ?)').run(forum, u.id);
  const post = Number(db.prepare("INSERT INTO messages (channel_id, user_id, content, title) VALUES (?, ?, 'GregTech server', 'GreggaFirmaCraft 1.18.2')").run(forum, admin.id).lastInsertRowid);
  const reply = Number(db.prepare("INSERT INTO messages (channel_id, user_id, content, thread_id) VALUES (?, ?, 'reply', ?)").run(forum, admin.id, post).lastInsertRowid);
  const elsewhere = Number(db.prepare("INSERT INTO messages (channel_id, user_id, content) VALUES (?, ?, 'x')").run(other, admin.id).lastInsertRowid);
  const link = (code, id) => `https://chat.example.com/app.html?channel=${code}&message=${id}`;

  assert.deepEqual(gs.resolvePost(db, link('srvcode1', post)), { channelId: forum, messageId: post });
  assert.deepEqual(gs.resolvePost(db, link('srvcode1', reply)), { channelId: forum, messageId: post }, 'a reply leads to its post');
  assert.equal(gs.resolvePost(db, link('srvcode1', elsewhere)).error, 'post_not_found', 'the message must be in that channel');
  assert.equal(gs.resolvePost(db, 'not a link').error, 'post_link_bad');

  let players = 1, sample;
  const fake = await fakeServer({ reply: () => ({ ...GFC, players: { ...GFC.players, online: players, ...(sample ? { sample } : {}) }, proxyBackend: { server: 'gfc', online: true, version: '1.18.2' } }) });
  const emitted = [];
  gs.attach({ io: { emit: (ev) => emitted.push(ev) }, db }, { deps: deps(), pollMs: 3600000, firstMs: 3600000 });
  try {
    const input = { game: 'minecraft', address: `127.0.0.1:${fake.port}`, post: link('srvcode1', post) };
    assert.equal((await gs.save(db, member, input)).error, 'not_allowed', 'only the admin: Haven connects to whatever is entered');
    assert.equal((await gs.save(db, admin, { ...input, address: 'http://nope/x' })).error, 'address_bad');
    assert.equal((await gs.save(db, admin, { ...input, post: link('srvcode1', 999999) })).error, 'post_not_found');
    const saved = await gs.save(db, admin, input);
    assert.equal(saved.server.name, 'GreggaFirmaCraft');
    assert.deepEqual(saved.server.players, { online: 1, max: 20 });
    assert.deepEqual(saved.server.post, { code: 'srvcode1', channelName: 'servers', messageId: post, title: 'GreggaFirmaCraft 1.18.2' });
    assert.equal(saved.server.address, `127.0.0.1:${fake.port}`, 'the admin sees the address');
    assert.deepEqual(emitted, ['bazaar-game-servers-changed']);

    assert.equal(gs.listFor(db, member).length, 1);
    assert.equal(gs.listFor(db, member)[0].address, undefined, 'others do not');
    assert.equal(gs.listFor(db, outsider).length, 0, 'not in the post\'s channel');
    assert.equal(gs.listFor(db, guest).length, 0);

    emitted.length = 0;
    await gs.poll();
    assert.deepEqual(emitted, [], 'nothing changed, nobody told');
    players = 3;
    await gs.poll();
    assert.deepEqual(emitted, ['bazaar-game-servers-changed']);
    assert.equal(gs.listFor(db, member)[0].players.online, 3);

    // The game gives the names in another order each time.
    sample = [{ name: 'Ann' }, { name: 'Bo' }];
    await gs.poll();
    emitted.length = 0;
    sample = [{ name: 'Bo' }, { name: 'Ann' }];
    await gs.poll();
    assert.deepEqual(emitted, [], 'the same people in another order is no change');
    sample = [{ name: 'Bo' }, { name: 'Cy' }];
    await gs.poll();
    assert.deepEqual(emitted, ['bazaar-game-servers-changed'], 'someone else is');

    // Down: the last name it had stays.
    fake.server.close();
    await new Promise((r) => setTimeout(r, 50));
    await gs.poll();
    const down = gs.listFor(db, member)[0];
    assert.equal(down.online, false);
    assert.equal(down.name, 'GreggaFirmaCraft');
    assert.equal(down.players, null);

    const second = await gs.save(db, admin, { ...input, address: '127.0.0.1:1' });
    assert.deepEqual(gs.listFor(db, admin).map((s) => s.id), [saved.server.id, second.server.id]);
    assert.equal(gs.move(db, admin, second.server.id, -1).ok, true);
    assert.deepEqual(gs.listFor(db, admin).map((s) => s.id), [second.server.id, saved.server.id]);
    assert.equal(gs.remove(db, member, second.server.id).error, 'not_allowed');
    assert.equal(gs.remove(db, admin, second.server.id).ok, true);
    assert.equal(gs.listFor(db, admin).length, 1);

    const tried = await gs.test(db, admin, { game: 'minecraft', address: '127.0.0.1:1', post: link('srvcode1', post) });
    assert.equal(tried.status.online, false);
    assert.deepEqual(tried.post, { channelName: 'servers', title: 'GreggaFirmaCraft 1.18.2' });
    assert.equal((await gs.test(db, member, input)).error, 'not_allowed');
  } finally {
    gs.detach();
    try { fake.server.close(); } catch { /* already */ }
  }
});

test('wiring: the table, the socket events, the sidebar section and its place', () => {
  assert.match(read('src/database.js'), /migrateBazaarGameServers\(db\);/);
  const idx = read('src/socketHandlers/index.js');
  assert.match(idx, /registerBazaarGameServers\(socket, ctx\);/);
  assert.match(idx, /require\('\.\.\/bazaarGameServers'\)\.attach\(\{ io, db \}\);/);
  const html = read('public/app.html');
  const events = html.indexOf('id="bazaar-events-section"');
  const servers = html.indexOf('id="bazaar-game-servers-section"');
  const join = html.indexOf('data-mod-id="join"');
  assert.ok(events > 0 && events < servers && servers < join, 'under Events, above Join a Channel');
  assert.match(html, /data-mod-id="game-servers"/);
  assert.match(html, /\/js\/modmode\.js\?v=[\d.]+-bazaar-\d+"/);
  const mod = read('public/js/modmode.js');
  assert.match(mod, /defaultOrder = \['events', 'game-servers', 'join', 'create', 'channels'\]/);
  assert.match(mod, /prev\.after\(el\)/, 'a section newer than a saved layout keeps its place');
  const js = read('public/js/app.js');
  assert.match(js, /import BazaarGameServerMethods from '\.\/modules\/app-bazaar-game-servers\.js\?v=bazaar-\d+';/);
  assert.match(js, /this\._bazaarSetupGameServers\(\);/);
  assert.match(js, /^  BazaarGameServerMethods,$/m);
  const client = read('public/js/modules/app-bazaar-game-servers.js');
  assert.match(client, /this\._bazaarOpenThreadLink\(s\.post\.code, s\.post\.messageId\)/, 'a click opens the post');
  assert.match(client, /this\.socket\.on\('bazaar-game-servers-changed', refresh\)/);
});

test('a saved sidebar layout puts a new section after the one it follows', () => {
  // modmode.js's applyLayout, run on a fake sidebar.
  const src = read('public/js/modmode.js');
  const body = src.slice(src.indexOf('  applyLayout() {'), src.indexOf('  applyPanelLayout() {'));
  const container = { kids: [], appendChild(el) { this.kids = this.kids.filter((k) => k !== el); this.kids.push(el); } };
  const sec = (id) => {
    const el = { dataset: { modId: id }, parentNode: container };
    el.after = (other) => { container.kids = container.kids.filter((k) => k !== other); container.kids.splice(container.kids.indexOf(el) + 1, 0, other); };
    return el;
  };
  container.kids = ['events', 'game-servers', 'join', 'create', 'channels'].map(sec);
  const self = { container, sections: [...container.kids], savedLayout: ['channels', 'events', 'join', 'create'], _cacheSections() {} };
  new Function(`return {${body}}`)().applyLayout.call(self);
  assert.deepEqual(container.kids.map((k) => k.dataset.modId), ['channels', 'events', 'game-servers', 'join', 'create']);
});


// ── Steam ───────────────────────────────────────────────────────────────

const cstr = (s) => Buffer.concat([Buffer.from(s, 'utf8'), Buffer.from([0])]);
const le16 = (n) => { const b = Buffer.alloc(2); b.writeInt16LE(n); return b; };
const le32 = (n) => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
const f32 = (n) => { const b = Buffer.alloc(4); b.writeFloatLE(n); return b; };
const HDR = Buffer.from([0xff, 0xff, 0xff, 0xff]);

function sourceInfo({ name = 'Bazaar TF2C', map = 'ctf_2fort', game = 'Team Fortress 2 Classic', players = 5, max = 24, bots = 2, version = '2.1.4' } = {}) {
  return Buffer.concat([HDR, Buffer.from([0x49, 17]), cstr(name), cstr(map), cstr('tf2classic'), cstr(game), le16(0),
    Buffer.from([players, max, bots, 0x64, 0x6c, 0, 1]), cstr(version), Buffer.from([0])]);
}
function goldSrcInfo() {
  return Buffer.concat([HDR, Buffer.from([0x6d]), cstr('127.0.0.1:27015'), cstr('Bizzare Bazzar Sven Coop Server'), cstr('svencoop1'),
    cstr('svencoop'), cstr('Sven Co-op'), Buffer.from([3, 12, 47, 0x64, 0x6c, 1, 0, 1, 1])]);
}
function playerReply(names) {
  return Buffer.concat([HDR, Buffer.from([0x44, names.length]),
    ...names.map((n, i) => Buffer.concat([Buffer.from([i]), cstr(n), le32(10), f32(60)]))]);
}

// A Steam game server; `challenge` makes it ask for the challenge first, as
// servers have since 2020.
function fakeSteam({ info = sourceInfo(), players = ['Scout', 'Medic', 'Engie'], challenge = true, silent = false, noPlayers = false } = {}) {
  const sock = dgram.createSocket('udp4');
  const asked = [];
  const CH = Buffer.from([1, 2, 3, 4]);
  sock.on('message', (msg, from) => {
    asked.push(msg);
    if (silent) return;
    const reply = (b) => sock.send(b, from.port, from.address);
    if (msg[4] === 0x54) {
      const hasCh = msg.length >= steam.A2S_INFO.length + 4 && msg.subarray(-4).equals(CH);
      return reply(challenge && !hasCh ? Buffer.concat([HDR, Buffer.from([0x41]), CH]) : info);
    }
    if (msg[4] === 0x55) {
      if (noPlayers) return;
      return reply(msg.subarray(5, 9).equals(CH) ? playerReply(players) : Buffer.concat([HDR, Buffer.from([0x41]), CH]));
    }
  });
  return new Promise((resolve) => sock.bind(0, '127.0.0.1', () => resolve({ sock, port: sock.address().port, asked })));
}
const steamDeps = (over = {}) => deps({ udp: (type) => dgram.createSocket(type), ...over });

test('Steam: addresses, and both forms of the info reply', () => {
  assert.deepEqual(steam.steamParseAddress('tf.example.com'), { host: 'tf.example.com', port: 27015 });
  assert.deepEqual(steam.steamParseAddress('steam://connect/75.80.136.47:27016'), { host: '75.80.136.47', port: 27016 });
  for (const bad of ['', 'a b', 'x:0', 'x:99999', 'http://x/y']) assert.equal(steam.steamParseAddress(bad), null, bad);

  const src = steam.steamReadInfo(sourceInfo());
  assert.equal(src.name, 'Bazaar TF2C');
  assert.equal(src.map, 'ctf_2fort');
  assert.equal(src.game, 'Team Fortress 2 Classic');
  assert.deepEqual([src.players, src.max, src.bots, src.version], [5, 24, 2, '2.1.4']);
  const gold = steam.steamReadInfo(goldSrcInfo());
  assert.equal(gold.name, 'Bizzare Bazzar Sven Coop Server');
  assert.equal(gold.game, 'Sven Co-op');
  assert.deepEqual([gold.players, gold.max, gold.password], [3, 12, true]);
  assert.deepEqual(steam.steamReadPlayers(playerReply(['a', 'b'])), ['a', 'b']);
  assert.throws(() => steam.steamReadInfo(Buffer.from([0xff, 0xff, 0xff, 0xff, 0x49, 17])), /short reply/);
});

test('Steam: asking a server, through its challenge, with player names', async () => {
  const srv = await fakeSteam();
  try {
    const s = await steam.steamProbe({ host: '127.0.0.1', port: srv.port }, steamDeps());
    assert.equal(s.online, true);
    assert.equal(s.name, 'Bazaar TF2C');
    assert.deepEqual(s.players, { online: 3, max: 24 }, 'bots are not players');
    assert.deepEqual(s.sample, ['Scout', 'Medic', 'Engie']);
    assert.equal(s.gameName, 'Team Fortress 2 Classic');
    assert.equal(s.map, 'ctf_2fort');
    assert.equal(s.version, '2.1.4');
    assert.equal(srv.asked.filter((m) => m[4] === 0x54).length, 2, 'asked again with the challenge');
  } finally { srv.sock.close(); }

  const old = await fakeSteam({ info: goldSrcInfo(), challenge: false, noPlayers: true });
  try {
    const s = await steam.steamProbe({ host: '127.0.0.1', port: old.port }, steamDeps({ timeoutMs: 2500 }));
    assert.equal(s.online, true, 'up even when names are not given');
    assert.equal(s.gameName, 'Sven Co-op');
    assert.deepEqual(s.sample, []);
  } finally { old.sock.close(); }
});

test('Steam: no answer is down', async () => {
  const quiet = await fakeSteam({ silent: true });
  try {
    const s = await steam.steamProbe({ host: '127.0.0.1', port: quiet.port }, steamDeps({ timeoutMs: 300 }));
    assert.deepEqual(s, { online: false, reason: 'timeout', backendId: null });
  } finally { quiet.sock.close(); }
  assert.ok(gs.games.steam && gs.games.steam.label === 'Steam');
});
