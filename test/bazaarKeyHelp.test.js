'use strict';

/**
 * A key backup still locked with an old password (after a password reset):
 * encrypted DMs say so, and the old password or a new key gets out of it.
 * Runs Haven's own key code (e2e.js) against a stand-in for the server.
 *
 *   node --test test/bazaarKeyHelp.test.js
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const quiet = { log() {}, warn() {}, error() {} };

const NOW = 'new password';

function makeWorld() {
  const store = () => { const d = new Map(); return { getItem: (k) => d.get(k) ?? null, setItem: (k, v) => d.set(k, String(v)), removeItem: (k) => d.delete(k) }; };
  const context = vm.createContext({
    module: { exports: {} }, console: quiet, crypto: globalThis.crypto, TextEncoder, TextDecoder, btoa, atob, setTimeout, clearTimeout,
    localStorage: store(), sessionStorage: store(), document: { getElementById: () => null, hidden: false, addEventListener() {} },
    t: (k) => k, checks: 0,
    fetch: async (url, o) => { context.checks++; assert.equal(url, '/api/auth/verify-password'); const valid = JSON.parse(o.body).password === NOW; return { status: valid ? 200 : 401, json: async () => ({ valid }) }; },
  });
  context.window = context;
  vm.runInContext(`${read('public/js/e2e.js')}\n;globalThis.HavenE2E = HavenE2E;`, context);
  vm.runInContext(read('public/js/bazaar-old-keys.js'), context);
  // The device's own key store, in memory.
  const E = context.HavenE2E.prototype;
  E._openDB = async function () { this._db ||= {}; };
  E._loadLocal = async function () { return context.localKey || null; };
  E._saveLocal = async (pair) => { context.localKey = pair; };
  E._clearLocal = async () => { context.localKey = null; };
  E._bzHeld = async (change) => { context.held = change(context.held || []); return context.held; };
  E._canAttemptGenerate = async () => true;
  E._markGenerateAttempt = async () => {};
  E.initSigning = async () => true;
  const load = (file) => { context.module = { exports: {} }; vm.runInContext(read(`public/js/modules/${file}`).replace(/^export default/m, 'module.exports ='), context); return context.module.exports; };
  return { context, HavenE2E: context.HavenE2E, methods: { ...load('app-platform.js'), ...load('app-bazaar-key-help.js') } };
}

/** The server side of one account: its backup and public key, and its partner's key. */
function makeSocket(account, partnerJwk) {
  const s = new EventEmitter();
  const send = s.emit.bind(s);
  s.sent = [];
  s.off = s.removeListener.bind(s);
  s.emit = (ev, data) => {
    s.sent.push([ev, data]);
    const back = (name, d) => setImmediate(() => send(name, d));
    if (ev === 'get-encrypted-key') back('encrypted-key-result', { ...account, state: account.encryptedKey ? 'present' : 'empty' });
    if (ev === 'store-encrypted-key') { account.encryptedKey = data.encryptedKey; account.salt = data.salt; back('encrypted-key-stored'); }
    if (ev === 'bz-replace-key') {
      const present = account.publicKey ? `${account.publicKey.x}.${account.publicKey.y}` : null;
      if (data.expected !== undefined && data.expected !== present) return back('bz-key-replaced', { ok: false, reason: 'changed', rid: data.rid });
      (account.old ||= []).unshift({ fp: present, publicKey: account.publicKey, encryptedKey: account.encryptedKey, salt: account.salt, sealed: null });
      Object.assign(account, { publicKey: data.jwk, encryptedKey: data.encryptedKey, salt: data.salt });
      back('bz-key-replaced', { ok: true, rid: data.rid });
    }
    if (ev === 'bz-old-keys') back('bz-old-keys-result', { ok: true, userId: data.userId, rid: data.rid, keys: data.userId === 4 ? (account.old || []).map((k) => ({ ...k })) : [] });
    if (ev === 'bz-seal-old-key') { account.old.find((k) => k.fp === data.fp).sealed = data.sealed; back('bz-old-key-sealed', { ok: true, rid: data.rid }); }
    if (ev === 'publish-public-key') {
      const same = !account.publicKey || account.publicKey.x === data.jwk.x;
      if (!same && !data.force) return back('public-key-conflict', {});
      account.publicKey = data.jwk;
      back('public-key-published');
    }
    if (ev === 'get-public-key') back('public-key-result', { userId: data.userId, jwk: partnerJwk });
  };
  return s;
}

const DM = { code: 'dm000001', is_dm: 1, dm_target: { id: 1, username: 'wheat' } };

function makeApp(world, socket) {
  return Object.assign(Object.create(null), world.methods, {
    user: { id: 4 }, socket, channels: [DM, { code: 'general1', is_dm: 0 }], currentChannel: DM.code,
    _dmPublicKeys: {}, _e2eNoKey: new Set(), _e2eKeyNotices: new Map(), _plainDmOk: new Set([DM.code]), _dmGateAsking: new Map(),
    toasts: [], helps: 0, _showToast(m) { this.toasts.push(m); }, _fmtDateTime: () => 'now', _appendE2ENotice() {},
    _bzShowKeyHelp() { this.helps++; this._bzKeyHelpOffered = true; }, _showE2EPasswordModal() { this.prompted = true; },
    _pushServersToDesktopHistory() {}, _renderServerBar() {},
  });
}

/** A friend whose password was reset: the backup is under the old one. */
async function lockedOut({ savedKey = 'new password' } = {}) {
  const world = makeWorld();
  const { HavenE2E, context } = world;
  const wheat = new HavenE2E();
  wheat._keyPair = await wheat._generate();
  wheat._publicKeyJwk = await context.crypto.subtle.exportKey('jwk', wheat._keyPair.publicKey);
  wheat._ready = true;
  const account = {};
  const first = new HavenE2E();
  assert.equal(await first.init(makeSocket(account, null), await HavenE2E.deriveWrappingKey('old password')), true);
  account.publicKey = first.publicKeyJwk;
  const message = await wheat.encrypt('okay but I gotta bake pie', 4, first.publicKeyJwk);
  context.localKey = null;
  const socket = makeSocket(account, wheat.publicKeyJwk);
  const app = makeApp(world, socket);
  if (savedKey) context.localStorage.setItem('haven_sync_key', await HavenE2E.deriveWrappingKey(savedKey));
  return { world, account, app, socket, message, wheat, first: first._keyPair };
}

test('a locked DM says so instead of showing raw data, and help is offered once', async () => {
  const { app, message } = await lockedOut();
  await app._initE2E();
  assert.equal(app._bzKeyStranded, true);
  assert.equal(app.helps, 0, 'nothing unreadable seen yet');
  const page = [{ content: message, replyContext: { content: message } }, { content: 'hello' }];
  await app._decryptMessages(page);
  assert.match(page[0].content, /Encrypted message/);
  assert.match(page[0].replyContext.content, /Encrypted message/);
  assert.equal(page[1].content, 'hello');
  assert.equal(app.helps, 1);
  await app._decryptMessages([{ content: message }]);
  assert.equal(app.helps, 1);
  const early = [{ content: message }];
  await app._decryptMessages(early, 'not yet listed');
  assert.match(early[0].content, /Encrypted message/);
  const elsewhere = [{ content: message }];
  await app._decryptMessages(elsewhere, 'general1');
  assert.equal(elsewhere[0].content, message);
});

test('the same when the messages came in before the key was looked at', async () => {
  const { app, message } = await lockedOut();
  await app._decryptMessages([{ content: message }]);
  assert.equal(app.helps, 0);
  await app._initE2E();
  assert.equal(app.helps, 1);
});

test('signing in with the new password makes a new key by itself, and keeps the old one', async () => {
  const { app, world, account, message } = await lockedOut({ savedKey: null });
  const before = account.encryptedKey;
  world.context.sessionStorage.setItem('haven_e2e_wrap', await world.HavenE2E.deriveWrappingKey('new password'));
  await app._initE2E();
  assert.equal(app.e2e.ready, true);
  assert.equal(app.helps, 0);
  assert.equal(account.old.length, 1);
  assert.equal(account.old[0].encryptedKey, before);
  assert.ok(app.toasts.some((m) => /new encryption key/.test(m)));
  await app._fetchDMPartnerKey(DM);
  await app.e2e.bzLoadOld(1);
  const page = [{ content: message }];
  await app._decryptMessages(page);
  assert.match(page[0].content, /Read older messages/);
});

test('the old password opens the key, old messages read again, and the new password opens it from then on', async () => {
  const { app, world, account, socket, message } = await lockedOut();
  await app._initE2E();
  await app._decryptMessages([{ content: message }]);
  const locked = account.encryptedKey;
  assert.equal(await app._bzOpenBackup('guess', 'old password'), 'wrong-now');
  assert.equal(account.encryptedKey, locked);
  assert.ok(!app.e2e?.ready);
  assert.equal(await app._bzOpenBackup(NOW, 'not it'), 'bad-password');
  assert.equal(account.encryptedKey, locked);
  assert.equal(await app._bzOpenBackup(NOW, 'old password'), 'ok');
  assert.equal(world.context.checks, 2, 'the server is asked once per password');
  assert.equal(app.e2e.ready, true);
  assert.equal(app._bzKeyStranded, false);
  assert.equal(app._plainDmOk.size, 0, 'sending unencrypted is no longer agreed to');
  assert.ok(socket.sent.some(([ev, d]) => ev === 'get-messages' && d.code === DM.code));
  const page = [{ content: message }];
  await app._decryptMessages(page);
  assert.equal(page[0].content, 'okay but I gotta bake pie');
  world.context.localKey = null;
  const next = new world.HavenE2E();
  assert.equal(await next.init(socket, await world.HavenE2E.deriveWrappingKey('new password')), true);
  assert.equal(next.publicKeyJwk.x, account.publicKey.x);
});

test('a new key works at once, both ways, without a reload', async () => {
  const { app, account, message, wheat } = await lockedOut();
  await app._initE2E();
  await app._decryptMessages([{ content: message }]);
  const old = account.publicKey.x;
  await app._performE2EKeyReset();
  assert.equal(app.e2e.ready, true);
  assert.notEqual(account.publicKey.x, old);
  const gate = await app._dmSendGate(DM.code);
  assert.equal(gate.partner.publicKeyJwk.x, wheat.publicKeyJwk.x);
  const mine = await app.e2e.encrypt('true!', 1, wheat.publicKeyJwk);
  assert.equal(await wheat.decrypt(mine, 4, account.publicKey), 'true!');
  const page = [{ content: await wheat.encrypt('pie', 4, account.publicKey) }, { content: message }];
  await app._decryptMessages(page);
  assert.equal(page[0].content, 'pie');
  assert.match(page[1].content, /Read older messages/);
});

test('a device that only lost its copy of the key gets it back by itself', async () => {
  const { app, message } = await lockedOut({ savedKey: 'old password' });
  await app._decryptMessages([{ content: message }]);
  await app._initE2E();
  assert.equal(app.e2e.ready, true);
  assert.equal(app.helps, 0);
  const page = [{ content: message }];
  await app._decryptMessages(page);
  assert.equal(page[0].content, 'okay but I gotta bake pie');
});

test('Unlock and Recover lead to the help instead of a dead end', async () => {
  const { app } = await lockedOut();
  await app._initE2E();
  app._requireE2E(() => {});
  assert.equal(app.helps, 1);
  assert.equal(app.prompted, undefined);
  await app._recoverE2EFromBackup();
  assert.equal(app.helps, 2);
});

test('someone with a passphrase of their own is not asked for an old password', async () => {
  const { app, message } = await lockedOut();
  app.user.e2ePassphrase = true;
  await app._initE2E();
  await app._decryptMessages([{ content: message }]);
  assert.equal(app.helps, 0);
  app._requireE2E(() => {});
  assert.equal(app.prompted, true);
});

test('without a saved password key the ordinary prompt stays in charge', async () => {
  const { app } = await lockedOut({ savedKey: null });
  await app._initE2E();
  assert.equal(app._bzKeyStranded, false);
  app._requireE2E(() => {});
  assert.equal(app.prompted, true);
});

test('an outdated key saved on the device never locks the backup', async () => {
  // Opened with the old password: locked with today's from then on, not with the saved one.
  const a = await lockedOut({ savedKey: 'password in between' });
  await a.app._initE2E();
  assert.equal(await a.app._bzOpenBackup(NOW, 'old password'), 'ok');
  const today = await a.world.HavenE2E.deriveWrappingKey(NOW);
  assert.equal(a.world.context.localStorage.getItem('haven_sync_key'), today);
  a.world.context.localKey = null;
  assert.equal(await new a.world.HavenE2E().init(a.socket, today), true);
  // The backup was fine all along and only the saved key is outdated: nothing is uploaded.
  const b = await lockedOut({ savedKey: 'password in between' });
  await b.app._initE2E();
  await b.app._bzOpenBackup(NOW, 'old password');
  b.world.context.localKey = null;
  b.world.context.localStorage.setItem('haven_sync_key', await b.world.HavenE2E.deriveWrappingKey('password in between'));
  const again = makeApp(b.world, b.socket);
  await again._initE2E();
  assert.equal(again._bzKeyStranded, true);
  const good = b.account.encryptedKey;
  assert.equal(await again._bzOpenBackup(NOW, ''), 'ok');
  assert.equal(b.account.encryptedKey, good);
});

test('changing the password in Settings saves the new key, also while locked', () => {
  const src = read('public/js/modules/app-settings.js');
  const part = src.slice(src.indexOf("'/api/auth/change-password'"), src.indexOf("t('settings.password_section.changed')"));
  assert.match(part, /localStorage\.setItem\('haven_sync_key', newWrap\)/);
  assert.ok(part.indexOf("'haven_sync_key', newWrap") < part.indexOf('reWrapKey('));
  assert.match(part, /if \(this\.e2e\?\.ready\) await this\.e2e\.reWrapKey/);
});

test('without the old password the window makes a new key, and the old one can still be opened later', async () => {
  const { app, account, message } = await lockedOut();
  await app._initE2E();
  await app._decryptMessages([{ content: message }]);
  assert.equal(await app._bzOpenBackup(NOW, ''), 'ok');
  assert.equal(account.old.length, 1);
  assert.equal(await app.e2e.bzUnlockOld('not it'), 0);
  assert.equal(await app.e2e.bzUnlockOld('old password'), 1);
  const page = [{ content: message }];
  await app._decryptMessages(page);
  assert.equal(page[0].content, 'okay but I gotta bake pie');
});

test('older keys of a partner are believed at first, and later only those trusted here', async () => {
  const { app } = await lockedOut();
  const key = (n) => ({ x: `x${n}`, y: `y${n}` });
  const xs = (keys) => app._bzAcceptOld(9, keys).map((k) => k.x).join();
  app._e2ePinSet(9, key(2));
  assert.equal(xs([key(1)]), 'x1');
  assert.equal(xs([key(1), key(6)]), 'x1', 'slipped in later');
  assert.equal(xs([key(2), key(1)]), 'x2,x1', 'their key trusted until now');
  app._e2ePinSet(9, key(3));
  app._bzOldPinSave(9, { ...app._bzOldPins()[9], asked: true });
  assert.equal(xs([key(2), key(1), key(6)]), 'x2,x1', 'it stays good once the next one is trusted');
});

test('the window does not offer the old, final way out any more', () => {
  const src = read('public/js/modules/app-bazaar-key-help.js');
  assert.doesNotMatch(src, /for good|_showE2EResetConfirmation/);
  const en = JSON.parse(read('public/locales/en.json'));
  assert.doesNotMatch(en.modals.admin_reset_pw.dm_warning_body, /on file|permanently/);
});

/** Signs in with this password on a device that has `pair`, and reads the message. */
async function signIn({ world, account, wheat }, password, pair, message, { reuse = null } = {}) {
  const w = reuse || makeWorld();
  w.context.localKey = pair;
  w.context.sessionStorage.setItem('haven_e2e_wrap', await w.HavenE2E.deriveWrappingKey(password));
  const socket = makeSocket(account, wheat.publicKeyJwk);
  const app = makeApp(w, socket);
  await app._initE2E();
  await app._fetchDMPartnerKey(DM);
  await app.e2e.bzLoadOld(1);
  const page = [{ content: message }];
  await app._decryptMessages(page);
  await app.e2e._bzSealing;
  return { app, socket, world: w, read: page[0].content };
}
const PIE = 'okay but I gotta bake pie';

test('a device that still has the key only locks the backup again', async () => {
  const s = await lockedOut();
  const x = s.account.publicKey.x;
  const { read } = await signIn(s, NOW, s.first, s.message);
  assert.equal(read, PIE);
  assert.equal(s.account.publicKey.x, x);
  assert.equal(s.account.old, undefined);
  assert.equal((await signIn(s, NOW, null, s.message)).read, PIE, 'and the next device opens it');
});

test('a key of somebody else in the same browser goes nowhere, and does not keep the account locked', async () => {
  const s = await lockedOut();
  const other = await s.wheat._generate();
  const { app, read, socket } = await signIn(s, NOW, other, s.message);
  assert.equal(app.e2e.ready, true);
  assert.match(read, /Read older messages/);
  assert.equal(s.account.old.length, 1);
  assert.equal(s.account.old[0].sealed, null);
  assert.ok(!socket.sent.some(([ev]) => ev === 'bz-seal-old-key'));
  const theirs = await s.world.context.crypto.subtle.exportKey('jwk', other.publicKey);
  assert.notEqual(s.account.publicKey.x, theirs.x);
});

test('an old device that signs in hands its key over, and older messages open everywhere', async () => {
  const s = await lockedOut();
  assert.match((await signIn(s, NOW, null, s.message)).read, /Read older messages/);
  assert.equal((await signIn(s, NOW, s.first, s.message)).read, PIE);
  assert.ok(s.account.old[0].sealed);
  assert.equal((await signIn(s, NOW, null, s.message)).read, PIE);
});

test('two resets in a row: the password in between opens the newer key, and with it the older one', async () => {
  const s = await lockedOut();
  const one = await signIn(s, NOW, null, s.message);
  assert.equal(await one.app.e2e.bzUnlockOld('old password'), 1);
  await one.app.e2e._bzSealing;
  const between = await s.wheat.encrypt('in between', 4, s.account.publicKey);
  const two = await signIn(s, 'third password', null, s.message);
  assert.match(two.read, /Read older messages/);
  assert.equal(s.account.old.length, 2);
  assert.equal(await two.app.e2e.bzUnlockOld(NOW), 2);
  await two.app.e2e._bzSealing;
  const page = [{ content: s.message }, { content: between }];
  await two.app._decryptMessages(page);
  assert.deepEqual(page.map((m) => m.content), [PIE, 'in between']);
  const three = await signIn(s, 'third password', null, s.message);
  assert.equal(three.read, PIE, 'both are sealed to the present key by now');
});

test('two devices that sign in at the same time end up with one new key', async () => {
  const s = await lockedOut();
  const both = await Promise.all([signIn(s, NOW, null, s.message), signIn(s, NOW, null, s.message)]);
  assert.equal(s.account.old.length, 1);
  for (const { app } of both) {
    assert.equal(app.e2e.ready, true);
    assert.equal(app.e2e.publicKeyJwk.x, s.account.publicKey.x);
  }
});

test('a password saved on the device is never reason enough for a new key', async () => {
  const s = await lockedOut();
  const before = s.account.encryptedKey;
  await s.app._initE2E();
  assert.equal(s.account.encryptedKey, before);
  assert.equal(s.account.old, undefined);
});

test('an encryption passphrase of one\'s own is left alone when signing in', async () => {
  const s = await lockedOut();
  const before = s.account.encryptedKey;
  s.app.user.e2ePassphrase = true;
  s.world.context.sessionStorage.setItem('haven_e2e_wrap', await s.world.HavenE2E.deriveWrappingKey(NOW));
  await s.app._initE2E();
  assert.equal(s.account.encryptedKey, before);
  assert.equal(s.account.old, undefined);
});

test('the partner goes on reading, and only with an older key that they trust', async () => {
  const s = await lockedOut();
  const old = s.account.publicKey;
  await signIn(s, NOW, null, s.message);
  const { HavenE2E } = s.world;
  HavenE2E.bzUserId = 1;
  s.wheat._bzSocket = s.socket;
  HavenE2E.bzAcceptOld = () => [];
  s.wheat.clearSharedKey(4);
  await s.wheat.bzLoadOld(4);
  assert.equal(await s.wheat.decrypt(s.message, 4, s.account.publicKey), null);
  HavenE2E.bzAcceptOld = (_id, keys) => keys.filter((k) => k.x === old.x);
  s.wheat.clearSharedKey(4);
  await s.wheat.bzLoadOld(4);
  assert.equal(await s.wheat.decrypt(s.message, 4, s.account.publicKey), PIE);
  const fresh = await s.wheat.encrypt('new', 4, s.account.publicKey);
  assert.equal(await s.wheat.decrypt(fresh, 4, old), null, 'new messages are never locked with the old key');
});

test('without an answer from the server nothing changes on the device', async () => {
  const s = await lockedOut();
  const emit = s.socket.emit;
  s.socket.emit = (ev, d) => { if (ev === 'bz-replace-key') return setImmediate(() => s.socket.listeners('bz-key-replaced').forEach((f) => f({ ok: false, reason: 'error', rid: d.rid }))); return emit(ev, d); };
  s.world.context.localKey = s.wheat._keyPair;
  const e2e = new s.world.HavenE2E();
  e2e._keyPair = s.wheat._keyPair;
  assert.equal(await e2e.resetKeys(s.socket, 'x'), false);
  assert.equal(e2e._keyPair, s.wheat._keyPair);
  assert.equal(s.world.context.localKey, s.wheat._keyPair);
  assert.equal(s.account.old, undefined);
});

test('an old device that is cut off while handing its key over does it the next time', async () => {
  const s = await lockedOut();
  await signIn(s, NOW, null, s.message);
  const world = makeWorld();
  world.context.localKey = s.first;
  world.context.sessionStorage.setItem('haven_e2e_wrap', await world.HavenE2E.deriveWrappingKey(NOW));
  const socket = makeSocket(s.account, s.wheat.publicKeyJwk);
  const emit = socket.emit;
  // The seal never arrives, and the tab closes.
  socket.emit = (ev, d) => (ev === 'bz-seal-old-key' ? socket.sent.push([ev, d]) && setImmediate(() => socket.listeners('bz-old-key-sealed').forEach((f) => f({ ok: false, rid: d.rid }))) : emit(ev, d));
  const app = makeApp(world, socket);
  await app._initE2E();
  await app.e2e._bzSealing;
  assert.ok(socket.sent.some(([ev]) => ev === 'bz-seal-old-key'));
  assert.equal(s.account.old[0].sealed, null);
  assert.equal(world.context.held.length, 1);
  const again = await signIn(s, NOW, world.context.localKey, s.message, { reuse: world });
  assert.equal(again.read, PIE);
  assert.ok(s.account.old[0].sealed);
  assert.equal(world.context.held.length, 0, 'and forgets it once the server has it');
});

test('a key that no password can open is not offered', async () => {
  const s = await lockedOut();
  await signIn(s, NOW, null, s.message);
  Object.assign(s.account.old[0], { encryptedKey: null, salt: null });
  const { app, read } = await signIn(s, NOW, null, s.message);
  assert.equal(app.e2e.bzOldLocked, false);
  assert.equal(read, 'platform.e2e.unable_to_decrypt');
});

test('older messages open without waiting for the hand-over', async () => {
  const s = await lockedOut();
  await signIn(s, NOW, null, s.message);
  const world = makeWorld();
  world.context.localKey = s.first;
  world.context.sessionStorage.setItem('haven_e2e_wrap', await world.HavenE2E.deriveWrappingKey(NOW));
  const socket = makeSocket(s.account, s.wheat.publicKeyJwk);
  const emit = socket.emit;
  socket.emit = (ev, d) => (ev === 'bz-seal-old-key' ? socket.sent.push([ev, d]) : emit(ev, d));
  const app = makeApp(world, socket);
  await app._initE2E();
  await app._fetchDMPartnerKey(DM);
  await app.e2e.bzLoadOld(1);
  const page = [{ content: s.message }];
  const from = Date.now();
  await app._decryptMessages(page);
  assert.equal(page[0].content, PIE);
  assert.ok(Date.now() - from < 3000, 'an answer that never comes takes 5 seconds');
});

test('a key set aside while an earlier hand-over still runs is not thrown away', async () => {
  const s = await lockedOut();
  const { app, world } = await signIn(s, NOW, s.first, s.message);
  await app.e2e.bzOwnOld(true);
  await app.e2e._bzSealing;
  await app.e2e.bzHold(app.e2e._keyPair, s.wheat._keyPair);
  await app.e2e._bzSealOpen();
  assert.equal(world.context.held.length, 1);
});

test('reading never waits for the server; the DM is read anew once older keys are here', async () => {
  const s = await lockedOut();
  await signIn(s, NOW, null, s.message);
  const { app, socket } = await signIn(s, NOW, s.first, s.message);
  await app.e2e._bzSealing;
  // As after a plain load: nothing is known yet, and the answer takes its time.
  Object.assign(app.e2e, { _bzOwn: null, _bzPartners: null });
  const emit = socket.emit;
  const waiting = [];
  socket.emit = (ev, d) => (ev === 'bz-old-keys' ? waiting.push([ev, d]) : emit(ev, d));
  const page = [{ content: s.message }];
  await app._decryptMessages(page);
  assert.equal(page[0].content, 'platform.e2e.unable_to_decrypt', 'drawn at once');
  assert.equal(waiting.length, 2);
  const asked = () => socket.sent.filter(([ev]) => ev === 'get-messages').length;
  const before = asked();
  socket.emit = emit;
  for (const w of waiting) emit(...w);
  for (let i = 0; i < 100 && asked() === before; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(asked(), before + 1, 'once');
  const again = [{ content: s.message }];
  await app._decryptMessages(again);
  assert.equal(again[0].content, PIE);
  app._coupledToBottom = false;
  app._bzOldKeysArrived(1);
  assert.equal(asked(), before + 1, 'not while reading further up');
});
