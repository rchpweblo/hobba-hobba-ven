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
  // The device's own key store, in memory.
  const E = context.HavenE2E.prototype;
  E._openDB = async function () { this._db ||= {}; };
  E._loadLocal = async function () { return context.localKey || null; };
  E._saveLocal = async (pair) => { context.localKey = pair; };
  E._clearLocal = async () => { context.localKey = null; };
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
  return { world, account, app, socket, message, wheat };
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

test('signing in with the new password ends in the same place, and nothing is overwritten', async () => {
  const { app, world, account } = await lockedOut({ savedKey: null });
  const before = account.encryptedKey;
  world.context.sessionStorage.setItem('haven_e2e_wrap', await world.HavenE2E.deriveWrappingKey('new password'));
  await app._initE2E();
  assert.equal(app._bzKeyStranded, true);
  assert.equal(account.encryptedKey, before);
});

test('the old password opens the key, old messages read again, and the new password opens it from then on', async () => {
  const { app, world, account, socket, message } = await lockedOut();
  await app._initE2E();
  await app._decryptMessages([{ content: message }]);
  const locked = account.encryptedKey;
  assert.equal(await app._bzOpenBackup('guess', 'old password'), 'wrong-now');
  assert.equal(account.encryptedKey, locked);
  assert.ok(!app.e2e?.ready);
  assert.equal(await app._bzOpenBackup(NOW, ''), 'need-old');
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
  assert.equal(page[1].content, 'platform.e2e.unable_to_decrypt');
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
