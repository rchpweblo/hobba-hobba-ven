'use strict';
/**
 * Bizarre Bazaar fork: Game Servers, a sidebar list of the game servers the
 * community runs, each with its name, whether it is up and how many are
 * playing; clicking one opens its forum post.
 *
 * The admin enters only the address people connect to and the link to the
 * forum post (right-click the post, Copy Link). Everything else is asked of
 * the server itself, every POLL_MS, by the harness for its game. Minecraft is
 * the first: the Server List Ping that the multiplayer screen uses. Steam is
 * the second: the A2S query that Steam's server browser uses, answered by
 * Source and GoldSrc games (Team Fortress 2 and its mods, Sven Co-op, Garry's
 * Mod...) and by many others on their query port (Project Zomboid, Don't
 * Starve Together, Abiotic Factor...).
 *
 * A game is { label, parseAddress(text) -> {host, port}|null, probe(address, deps) -> status }.
 * A status is { online: true|false, name, players: {online, max}, sample: [names],
 * version, favicon, reason, backendId }; anything unknown is null.
 *
 * Only the admin may add, change or remove servers: Haven connects to whatever
 * address is entered. A server shows to those who can open its post (the
 * post's channel's members, and the admin).
 */

const net = require('net');
const dgram = require('dgram');
const dns = require('dns');
const os = require('os');

const POLL_MS = 10000;   // Minecraft renews its own answer every 5 s
const TIMEOUT_MS = 5000;
const MAX_REPLY_BYTES = 2 * 1024 * 1024;   // a server icon can be tens of KB
const MAX_FAVICON = 64 * 1024;
const MAX_SAMPLE = 12;

function migrateBazaarGameServers(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS bazaar_game_servers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      game TEXT NOT NULL,
      address TEXT NOT NULL,
      channel_id INTEGER REFERENCES channels(id) ON DELETE CASCADE,
      message_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
      last_name TEXT,
      sort INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at INTEGER NOT NULL
    );
  `);
}

// ── Minecraft: Server List Ping ─────────────────────────────────────────
// https://minecraft.wiki/w/Java_Edition_protocol/Server_List_Ping

const MC_PROTOCOL = 758; // 1.18.2; any modern number gets a status answer
// What the Velocity proxy shows for a server it cannot reach, when it does not
// say so itself (proxyBackend, from the proxy plugin Large Backend Packets 1.1.0).
const MC_DOWN_TEXT = 'If you see this, the server is down';
// A proxy reports its own version, not the server's.
const PROXY_VERSION_RE = /velocity|bungee|waterfall|travertine|flamecord/i;

function varInt(n) {
  const out = [];
  let v = n >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return Buffer.from(out);
}
// { value, next } or null when the bytes are not all here yet.
function readVarInt(buf, off) {
  let value = 0;
  for (let i = 0; i < 5; i++) {
    if (off + i >= buf.length) return null;
    const b = buf[off + i];
    value += (b & 0x7f) * 2 ** (7 * i);
    if (!(b & 0x80)) return { value, next: off + i + 1 };
  }
  throw new Error('bad reply');
}
const mcString = (s) => { const b = Buffer.from(s, 'utf8'); return Buffer.concat([varInt(b.length), b]); };
const mcPacket = (id, payload) => { const body = Buffer.concat([varInt(id), payload]); return Buffer.concat([varInt(body.length), body]); };

function mcHandshake(host, port) {
  const port16 = Buffer.alloc(2);
  port16.writeUInt16BE(port);
  return Buffer.concat([
    mcPacket(0, Buffer.concat([varInt(MC_PROTOCOL), mcString(host), port16, varInt(1)])),
    mcPacket(0, Buffer.alloc(0)),
  ]);
}

// The status JSON out of the bytes so far, or null if more are coming.
function mcReadStatus(buf) {
  const len = readVarInt(buf, 0);
  if (!len) return null;
  if (len.value > MAX_REPLY_BYTES) throw new Error('reply too big');
  if (buf.length < len.next + len.value) return null;
  const id = readVarInt(buf, len.next);
  if (!id || id.value !== 0) throw new Error('not a status reply');
  const strLen = readVarInt(buf, id.next);
  if (!strLen) throw new Error('bad reply');
  return JSON.parse(buf.subarray(strLen.next, strLen.next + strLen.value).toString('utf8'));
}

// "host", "host:port", "[v6]:port", with or without minecraft://.
function mcParseAddress(text) {
  const s = String(text || '').trim().replace(/^minecraft:\/\//i, '').replace(/\/+$/, '');
  const m = /^(?:\[([0-9a-f:.]+)\]|([A-Za-z0-9.-]+))(?::(\d{1,5}))?$/i.exec(s);
  if (!m) return null;
  const host = (m[1] || m[2]).toLowerCase();
  const port = m[3] ? Number(m[3]) : null;
  if (port !== null && (port < 1 || port > 65535)) return null;
  if (m[2] && (host.length > 253 || host.startsWith('.') || host.includes('..'))) return null;
  return { host, port };
}

// Chat text (a string, or { text, extra: [...] }) as plain text.
function mcPlain(desc, depth = 0) {
  if (depth > 20 || desc === null || desc === undefined) return '';
  if (typeof desc === 'string') return desc;
  if (Array.isArray(desc)) return desc.map((d) => mcPlain(d, depth + 1)).join('');
  if (typeof desc !== 'object') return String(desc);
  return (typeof desc.text === 'string' ? desc.text : (typeof desc.translate === 'string' ? desc.translate : ''))
    + (Array.isArray(desc.extra) ? desc.extra.map((d) => mcPlain(d, depth + 1)).join('') : '');
}
const mcStrip = (s) => String(s).replace(/§./gs, '');

function mcInterpret(json) {
  const motd = mcStrip(mcPlain(json && json.description)).trim();
  const name = motd.split('\n').map((l) => l.trim()).find(Boolean) || null;
  const pb = json && json.proxyBackend;
  const players = json && json.players && typeof json.players === 'object' ? json.players : {};
  const num = (n) => (Number.isFinite(Number(n)) && n !== null && n !== '' ? Number(n) : null);
  if (pb && typeof pb === 'object') {
    if (!pb.online) {
      return { online: false, reason: pb.reason ? String(pb.reason) : 'unreachable', backendId: pb.server ? String(pb.server) : null };
    }
  } else if (motd.includes(MC_DOWN_TEXT)) {
    return { online: false, reason: 'unreachable', backendId: null };
  }
  const vName = json && json.version && typeof json.version.name === 'string' ? mcStrip(json.version.name).trim() : null;
  const version = pb ? (pb.version ? String(pb.version) : null) : (vName && !PROXY_VERSION_RE.test(vName) ? vName : null);
  const favicon = typeof json.favicon === 'string' && json.favicon.startsWith('data:image/png;base64,') && json.favicon.length <= MAX_FAVICON
    ? json.favicon : null;
  return {
    online: true,
    name,
    players: { online: num(players.online), max: num(players.max) },
    sample: (Array.isArray(players.sample) ? players.sample : [])
      .map((p) => (p && typeof p.name === 'string' ? mcStrip(p.name).trim() : ''))
      .filter(Boolean).slice(0, MAX_SAMPLE),
    version,
    favicon,
    backendId: pb && pb.server ? String(pb.server) : null,
  };
}

// This machine's own addresses: a server here is reached over loopback,
// whatever the public address points at.
function ownAddresses() {
  const out = new Set(['127.0.0.1', '::1']);
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) out.add(a.address);
  return out;
}
let publicIpCache = { ip: null, at: 0 };
async function ownPublicIp() {
  if (Date.now() - publicIpCache.at < 3600000) return publicIpCache.ip;
  publicIpCache = { ip: publicIpCache.ip, at: Date.now() };
  try {
    const ip = await require('./voiceRelay/publicIp').detectPublicIp();
    if (ip) publicIpCache.ip = ip;
  } catch { /* unknown: connect as given */ }
  return publicIpCache.ip;
}

const realDeps = {
  resolveSrv: (name) => dns.promises.resolveSrv(name),
  lookupAll: (host) => dns.promises.lookup(host, { all: true }).then((r) => r.map((a) => a.address)),
  ownAddresses,
  ownPublicIp,
  connect: (opts) => net.connect(opts),
  udp: (type) => dgram.createSocket(type),
  timeoutMs: TIMEOUT_MS,
};

// Where to connect, and what to say in the handshake.
async function mcTarget(address, deps) {
  let { host, port } = address;
  if (port === null) {
    port = 25565;
    if (!net.isIP(host)) {
      try {
        const srv = (await deps.resolveSrv(`_minecraft._tcp.${host}`))
          .sort((a, b) => a.priority - b.priority || b.weight - a.weight)[0];
        if (srv && srv.name) { host = srv.name.replace(/\.$/, ''); port = srv.port; }
      } catch { /* no SRV record: the default port */ }
    }
  }
  let connectHost = host;
  try {
    const ips = net.isIP(host) ? [host] : await deps.lookupAll(host);
    const own = deps.ownAddresses();
    const pub = await deps.ownPublicIp();
    if (ips.some((ip) => own.has(ip) || (pub && ip === pub))) connectHost = '127.0.0.1';
    else if (ips.length) connectHost = ips[0];
  } catch { /* the connection reports it */ }
  // The proxy routes by the name people type, so that goes in the handshake.
  return { connectHost, port, handshakeHost: address.host, handshakePort: port };
}

function mcPing(target, deps) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    let settled = false;
    const sock = deps.connect({ host: target.connectHost, port: target.port });
    const finish = (err, json) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { sock.destroy(); } catch { /* already closed */ }
      if (err) reject(err); else resolve(json);
    };
    const timer = setTimeout(() => finish(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })), deps.timeoutMs);
    sock.on('connect', () => sock.write(mcHandshake(target.handshakeHost, target.handshakePort)));
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length > MAX_REPLY_BYTES + 16) return finish(new Error('reply too big'));
      let json;
      try { json = mcReadStatus(buf); } catch (err) { return finish(err); }
      if (json) finish(null, json);
    });
    sock.on('error', (err) => finish(err));
    sock.on('close', () => finish(new Error('closed early')));
  });
}

async function mcProbe(address, deps = realDeps) {
  const target = await mcTarget(address, deps);
  try {
    return mcInterpret(await mcPing(target, deps));
  } catch (err) {
    return { online: false, reason: err.code === 'ETIMEDOUT' ? 'timeout' : 'unreachable', backendId: null };
  }
}

// ── Steam: A2S_INFO and A2S_PLAYER over UDP ─────────────────────────────
// https://developer.valvesoftware.com/wiki/Server_queries

const STEAM_DEFAULT_PORT = 27015;
const A2S_INFO = Buffer.concat([Buffer.from([0xff, 0xff, 0xff, 0xff, 0x54]), Buffer.from('Source Engine Query\0', 'latin1')]);
const A2S_PLAYER = Buffer.from([0xff, 0xff, 0xff, 0xff, 0x55]);

// "host", "host:port"; the port is the server's query port (for Source and
// GoldSrc games, the port people connect to).
function steamParseAddress(text) {
  const s = String(text || '').trim().replace(/^steam:\/\/connect\//i, '').replace(/\/+$/, '');
  const m = /^(?:\[([0-9a-f:.]+)\]|([A-Za-z0-9.-]+))(?::(\d{1,5}))?$/i.exec(s);
  if (!m) return null;
  const host = (m[1] || m[2]).toLowerCase();
  const port = m[3] ? Number(m[3]) : STEAM_DEFAULT_PORT;
  if (port < 1 || port > 65535) return null;
  if (m[2] && (host.length > 253 || host.startsWith('.') || host.includes('..'))) return null;
  return { host, port };
}

// Reads null-ended strings and little-endian numbers out of a reply.
function reader(buf, off = 0) {
  return {
    get off() { return off; },
    byte() { if (off >= buf.length) throw new Error('short reply'); return buf[off++]; },
    short() { if (off + 2 > buf.length) throw new Error('short reply'); const v = buf.readInt16LE(off); off += 2; return v; },
    long() { if (off + 4 > buf.length) throw new Error('short reply'); const v = buf.readInt32LE(off); off += 4; return v; },
    float() { if (off + 4 > buf.length) throw new Error('short reply'); const v = buf.readFloatLE(off); off += 4; return v; },
    str() {
      const end = buf.indexOf(0, off);
      if (end < 0) throw new Error('short reply');
      const v = buf.subarray(off, end).toString('utf8');
      off = end + 1;
      return v;
    },
  };
}

// A2S_INFO's reply: the Source form ('I') or GoldSrc's older one ('m').
function steamReadInfo(buf) {
  if (buf.length < 5 || buf.readInt32LE(0) !== -1) throw new Error('not a reply');
  const r = reader(buf, 4);
  const kind = r.byte();
  if (kind === 0x49) {
    r.byte(); // protocol
    const name = r.str(), map = r.str(); r.str(); // folder
    const game = r.str();
    const appId = r.short() & 0xffff;
    const players = r.byte(), max = r.byte(), bots = r.byte();
    r.byte(); r.byte(); // server type, environment
    const visibility = r.byte(); r.byte(); // vac
    if (appId === 2400) { r.byte(); r.byte(); r.byte(); } // The Ship
    let version = null;
    try { version = r.str(); } catch { /* some servers stop early */ }
    return { name, map, game, appId, players, max, bots, password: !!visibility, version };
  }
  if (kind === 0x6d) {
    r.str(); // address
    const name = r.str(), map = r.str(); r.str(); // folder
    const game = r.str();
    const players = r.byte(), max = r.byte();
    r.byte(); r.byte(); r.byte(); // protocol, server type, environment
    const visibility = r.byte();
    let bots = 0;
    try {
      if (r.byte() === 1) { r.str(); r.str(); r.byte(); r.long(); r.long(); r.byte(); r.byte(); } // mod info
      r.byte(); // vac
      bots = r.byte();
    } catch { /* older servers stop early */ }
    return { name, map, game, appId: null, players, max, bots, password: !!visibility, version: null };
  }
  throw new Error('not an info reply');
}

function steamReadPlayers(buf) {
  if (buf.length < 6 || buf.readInt32LE(0) !== -1 || buf[4] !== 0x44) throw new Error('not a player reply');
  const r = reader(buf, 5);
  const count = r.byte();
  const out = [];
  for (let i = 0; i < count; i++) {
    try {
      r.byte(); const name = r.str(); r.long(); r.float();
      out.push(name);
    } catch { break; }
  }
  return out;
}

// One request, following a challenge if the server sends one (0x41: send
// again with the 4 bytes it gave). `withChallenge(c)` builds the retry.
function steamAsk(sock, target, first, withChallenge, deadline) {
  return new Promise((resolve, reject) => {
    let tries = 0;
    const timer = setTimeout(() => done(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })), Math.max(1, deadline - Date.now()));
    const onMsg = (msg) => {
      if (msg.length >= 9 && msg.readInt32LE(0) === -1 && msg[4] === 0x41) {
        if (++tries > 3) return done(new Error('challenge loop'));
        return sock.send(withChallenge(msg.subarray(5, 9)), target.port, target.connectHost);
      }
      if (msg.length >= 4 && msg.readInt32LE(0) === -2) return done(new Error('split reply'));
      done(null, msg);
    };
    const onErr = (err) => done(err);
    function done(err, msg) {
      clearTimeout(timer);
      sock.off('message', onMsg);
      sock.off('error', onErr);
      if (err) reject(err); else resolve(msg);
    }
    sock.on('message', onMsg);
    sock.on('error', onErr);
    sock.send(first, target.port, target.connectHost);
  });
}

async function steamProbe(address, deps = realDeps) {
  const connectHost = await localOrAsIs(address.host, deps);
  const target = { connectHost, port: address.port };
  const sock = deps.udp(net.isIPv6(connectHost) ? 'udp6' : 'udp4');
  sock.on('error', () => {});
  const deadline = Date.now() + deps.timeoutMs;
  try {
    const info = steamReadInfo(await steamAsk(sock, target, A2S_INFO, (c) => Buffer.concat([A2S_INFO, c]), deadline));
    let sample = [];
    try {
      const reply = await steamAsk(sock, target, Buffer.concat([A2S_PLAYER, Buffer.from([0xff, 0xff, 0xff, 0xff])]),
        (c) => Buffer.concat([A2S_PLAYER, c]), Math.min(deadline, Date.now() + 2000));
      sample = steamReadPlayers(reply).map((n) => n.trim()).filter(Boolean).slice(0, MAX_SAMPLE);
    } catch { /* names are a bonus; some servers keep them private */ }
    const humans = Math.max(0, info.players - (info.bots || 0));
    return {
      online: true,
      name: info.name.trim() || null,
      players: { online: humans, max: info.max },
      sample,
      version: info.version ? info.version.trim() : null,
      gameName: info.game ? info.game.trim() : null,
      map: info.map || null,
      favicon: null,
      backendId: null,
    };
  } catch (err) {
    return { online: false, reason: err.code === 'ETIMEDOUT' ? 'timeout' : 'unreachable', backendId: null };
  } finally {
    try { sock.close(); } catch { /* already closed */ }
  }
}

// An address that is this machine's own is reached over loopback.
async function localOrAsIs(host, deps) {
  try {
    const ips = net.isIP(host) ? [host] : await deps.lookupAll(host);
    const own = deps.ownAddresses();
    const pub = await deps.ownPublicIp();
    if (ips.some((ip) => own.has(ip) || (pub && ip === pub))) return '127.0.0.1';
    return ips[0] || host;
  } catch {
    return host;
  }
}

const games = {
  minecraft: { label: 'Minecraft', parseAddress: mcParseAddress, probe: mcProbe },
  steam: { label: 'Steam', parseAddress: steamParseAddress, probe: steamProbe },
};

// ── Forum post links ────────────────────────────────────────────────────
// Copy Link gives https://host/app.html?channel=CODE&message=ID.
function resolvePost(db, link) {
  const s = String(link || '').trim();
  let code = null, msgId = null;
  try {
    const u = new URL(s, 'http://x/');
    code = u.searchParams.get('channel');
    msgId = Number(u.searchParams.get('message'));
  } catch { /* not a link */ }
  if (!code || !Number.isInteger(msgId) || msgId <= 0) return { error: 'post_link_bad' };
  const ch = db.prepare('SELECT id, code, name, is_dm FROM channels WHERE code = ?').get(code);
  if (!ch || ch.is_dm) return { error: 'post_not_found' };
  const msg = db.prepare('SELECT id, channel_id, thread_id FROM messages WHERE id = ?').get(msgId);
  if (!msg || msg.channel_id !== ch.id) return { error: 'post_not_found' };
  // A reply's link leads to the post it is in.
  return { channelId: ch.id, messageId: msg.thread_id || msg.id };
}

// ── Polling ─────────────────────────────────────────────────────────────
let h = null;
let timer = null;
let busy = false;
const statuses = new Map(); // server id -> status (+ checkedAt)
let deps = realDeps;

// Minecraft gives the names in another order each time; that is no change.
const fingerprint = (s) => (s ? JSON.stringify([s.online, s.name, s.players && s.players.online, s.players && s.players.max, s.version, [...(s.sample || [])].sort(), s.map, s.gameName]) : '');

async function checkOne(db, row) {
  const game = games[row.game];
  const address = game && game.parseAddress(row.address);
  let status;
  try {
    status = address ? await game.probe(address, deps) : { online: false, reason: 'bad_address' };
  } catch {
    status = { online: false, reason: 'unreachable' };
  }
  status.checkedAt = Date.now();
  const before = fingerprint(statuses.get(row.id));
  statuses.set(row.id, status);
  if (status.online && status.name && status.name !== row.last_name) {
    db.prepare('UPDATE bazaar_game_servers SET last_name = ? WHERE id = ?').run(status.name, row.id);
  }
  return before !== fingerprint(status);
}

async function poll() {
  if (busy || !h) return;
  busy = true;
  try {
    const rows = h.db.prepare('SELECT * FROM bazaar_game_servers').all();
    for (const id of [...statuses.keys()]) if (!rows.some((r) => r.id === id)) statuses.delete(id);
    if (!rows.length) return;
    const changes = await Promise.all(rows.map((r) => checkOne(h.db, r)));
    if (changes.some(Boolean)) changed();
  } finally {
    busy = false;
  }
}

function changed() {
  if (h && h.io) h.io.emit('bazaar-game-servers-changed');
}

function attach(handles, opts = {}) {
  h = handles;
  if (opts.deps) deps = { ...realDeps, ...opts.deps };
  if (!timer) {
    const run = () => poll().catch((err) => console.warn('[game servers] check failed:', err.message));
    timer = setInterval(run, opts.pollMs || POLL_MS);
    timer.unref?.();
    setTimeout(run, opts.firstMs ?? 5000).unref?.();
  }
}
function detach() { if (timer) clearInterval(timer); timer = null; h = null; statuses.clear(); deps = realDeps; }

// ── Reading and changing ────────────────────────────────────────────────
function canSee(db, user, row) {
  if (!user || user.isGuest && !user.isAdmin) return false;
  if (user.isAdmin) return true;
  if (!row.message_id || !row.channel_id) return false;
  return !!db.prepare('SELECT 1 FROM channel_members WHERE channel_id = ? AND user_id = ?').get(row.channel_id, user.id);
}

// A forum post's title, or null (a chat message has none).
function postTitle(db, messageId) {
  const m = db.prepare('SELECT title FROM messages WHERE id = ?').get(messageId);
  return m && m.title ? String(m.title) : null;
}

function serialize(db, user, row) {
  const s = statuses.get(row.id) || null;
  const ch = row.channel_id ? db.prepare('SELECT code, name FROM channels WHERE id = ?').get(row.channel_id) : null;
  const out = {
    id: row.id,
    game: row.game,
    gameLabel: games[row.game] ? games[row.game].label : row.game,
    name: (s && s.online && s.name) || row.last_name || row.address,
    online: s ? !!s.online : null,
    players: s && s.online ? s.players : null,
    sample: s && s.online ? s.sample : [],
    version: s && s.online ? s.version : null,
    gameName: s && s.online ? s.gameName || null : null,  // the game a Steam server says it runs
    map: s && s.online ? s.map || null : null,
    favicon: s && s.online ? s.favicon : null,
    reason: s && !s.online ? s.reason : null,
    checkedAt: s ? s.checkedAt : null,
    post: ch && row.message_id ? { code: ch.code, channelName: ch.name, messageId: row.message_id, title: postTitle(db, row.message_id) } : null,
  };
  if (user.isAdmin) out.address = row.address;
  return out;
}

function listFor(db, user) {
  return db.prepare('SELECT * FROM bazaar_game_servers ORDER BY sort, id').all()
    .filter((r) => canSee(db, user, r))
    .map((r) => serialize(db, user, r));
}

function cleanInput(db, input) {
  const game = String((input && input.game) || 'minecraft');
  if (!games[game]) return { error: 'game_unknown' };
  const address = String((input && input.address) || '').trim();
  if (!games[game].parseAddress(address)) return { error: 'address_bad' };
  const post = resolvePost(db, input && input.post);
  if (post.error) return post;
  return { game, address, channelId: post.channelId, messageId: post.messageId };
}

async function save(db, user, input) {
  if (!user || !user.isAdmin) return { error: 'not_allowed' };
  const c = cleanInput(db, input);
  if (c.error) return c;
  let id = Number(input && input.id) || null;
  if (id) {
    const r = db.prepare('UPDATE bazaar_game_servers SET game = ?, address = ?, channel_id = ?, message_id = ? WHERE id = ?')
      .run(c.game, c.address, c.channelId, c.messageId, id);
    if (!r.changes) return { error: 'not_found' };
    statuses.delete(id);
    db.prepare('UPDATE bazaar_game_servers SET last_name = NULL WHERE id = ?').run(id);
  } else {
    const sort = db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM bazaar_game_servers').get().n;
    id = Number(db.prepare(`INSERT INTO bazaar_game_servers (game, address, channel_id, message_id, sort, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(c.game, c.address, c.channelId, c.messageId, sort, user.id, Date.now()).lastInsertRowid);
  }
  await checkOne(db, db.prepare('SELECT * FROM bazaar_game_servers WHERE id = ?').get(id));
  changed();
  return { server: serialize(db, user, db.prepare('SELECT * FROM bazaar_game_servers WHERE id = ?').get(id)) };
}

function remove(db, user, id) {
  if (!user || !user.isAdmin) return { error: 'not_allowed' };
  const r = db.prepare('DELETE FROM bazaar_game_servers WHERE id = ?').run(Number(id));
  statuses.delete(Number(id));
  if (r.changes) changed();
  return r.changes ? { ok: true } : { error: 'not_found' };
}

// Up or down by one place.
function move(db, user, id, dir) {
  if (!user || !user.isAdmin) return { error: 'not_allowed' };
  const rows = db.prepare('SELECT id FROM bazaar_game_servers ORDER BY sort, id').all();
  const i = rows.findIndex((r) => r.id === Number(id));
  const j = i + (dir < 0 ? -1 : 1);
  if (i < 0) return { error: 'not_found' };
  if (j < 0 || j >= rows.length) return { ok: true };
  [rows[i], rows[j]] = [rows[j], rows[i]];
  const set = db.prepare('UPDATE bazaar_game_servers SET sort = ? WHERE id = ?');
  db.transaction(() => rows.forEach((r, n) => set.run(n + 1, r.id)))();
  changed();
  return { ok: true };
}

// The form's Test button: what the server says, before saving.
async function test(db, user, input) {
  if (!user || !user.isAdmin) return { error: 'not_allowed' };
  const game = games[String((input && input.game) || 'minecraft')];
  if (!game) return { error: 'game_unknown' };
  const address = game.parseAddress(input && input.address);
  if (!address) return { error: 'address_bad' };
  const s = await game.probe(address, deps);
  const post = input && input.post ? resolvePost(db, input.post) : null;
  let postInfo = null;
  if (post && !post.error) postInfo = { channelName: db.prepare('SELECT name FROM channels WHERE id = ?').get(post.channelId).name, title: postTitle(db, post.messageId) };
  return { status: s, post: postInfo, postError: post && post.error ? post.error : null };
}

module.exports = {
  migrateBazaarGameServers, attach, detach, poll, listFor, save, remove, move, test, resolvePost, canSee, games,
  // for tests
  _mc: { varInt, readVarInt, mcHandshake, mcReadStatus, mcParseAddress, mcPlain, mcInterpret, mcTarget, mcProbe, MC_DOWN_TEXT },
  _steam: { steamParseAddress, steamReadInfo, steamReadPlayers, steamProbe, A2S_INFO, A2S_PLAYER },
};
