'use strict';

// Bizarre Bazaar fork: Deafen for one person in a relayed call
// (src/socketHandlers/bazaarDeafen.js, src/voiceRelay/mediasoup.js), and in a
// direct one (public/js/voice.js).
//
//   node --test test/bazaarDeafen.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { MediasoupRelay } = require('../src/voiceRelay/mediasoup');
const { cleanIds } = require('../src/socketHandlers/bazaarDeafen');
const { createHarness, wait } = require('./socketServerHarness');

const CODE = 'abcd1234';

test('the list keeps whole positive ids, once each, never your own', () => {
  assert.deepEqual([...cleanIds([3, 3, '4', -1, 2.5, 7, null], 7)], [3]);
  assert.equal(cleanIds(Array.from({ length: 900 }, (_, i) => i + 10), 1).size, 500);
});

// A relayed call with the relay's own bookkeeping and stand-ins for the tracks.
function call(ids) {
  const relay = new MediasoupRelay({ settings: () => ({}) });
  const peers = new Map(ids.map((id) => [`u${id}`, {
    userId: id, transports: new Map(), producers: new Map(), consumers: new Map(),
    watching: new Set(), byProducer: new Map(), pending: new Set(), deafened: new Set(),
  }]));
  relay.rooms.set(CODE, { router: {}, peers });
  const receive = (listener, sharer, source = 'mic') => {
    const c = {
      id: `${listener}<${sharer}:${source}`, paused: true, closed: false, appData: { source, sharerId: sharer },
      async pause() { this.paused = true; }, async resume() { this.paused = false; },
    };
    peers.get(`u${listener}`).consumers.set(c.id, c);
    return c;
  };
  return { relay, peers, receive };
}

test('a deafened person is not sent your mic, and everyone else is', async () => {
  const { relay, receive } = call([1, 2, 3]);
  const [twoHearsOne, threeHearsOne, oneHearsTwo] = [receive(2, 1), receive(3, 1), receive(1, 2)];
  const stream = receive(2, 1, 'screen-audio');
  for (const [peer, c] of [['u2', twoHearsOne], ['u3', threeHearsOne], ['u1', oneHearsTwo], ['u2', stream]]) await relay.resumeConsumer(CODE, peer, c.id);
  await relay.applyDeafened(CODE, 'u1', new Set([2]));
  assert.equal(twoHearsOne.paused, true, 'they stop hearing you');
  assert.equal(threeHearsOne.paused, false, 'the others still do');
  assert.equal(oneHearsTwo.paused, false, 'and you still hear them');
  assert.equal(stream.paused, false, 'the sound of a screen share is not your mic');
  await relay.applyDeafened(CODE, 'u1', new Set()); // a set of its own, as after a reconnect
  assert.equal(twoHearsOne.paused, false, 'undeafened, they hear you again');
});

test('a new track to a deafened person stays silent until they are undeafened', async () => {
  const { relay, receive } = call([1, 2]);
  await relay.applyDeafened(CODE, 'u1', new Set([2]));
  const c = receive(2, 1);
  await relay.resumeConsumer(CODE, 'u2', c.id);
  assert.equal(c.paused, true, 'their browser asking for it changes nothing');
  await relay.applyDeafened(CODE, 'u1', new Set()); // a set of its own, as after a reconnect
  assert.equal(c.paused, false);

  const early = receive(2, 1);
  await relay.applyDeafened(CODE, 'u1', new Set());
  assert.equal(early.paused, true, 'a track their browser is not ready for is left alone');
});

// ── The server ─────────────────────────────────────────────
const h = createHarness(3688, 'bazaar-deafen');

test('a deafened person is not sent your soundboard sounds either', { timeout: 60000 }, async (t) => {
  await h.start();
  t.after(() => h.stop());
  const [admin, bob, carol] = [await h.register('admin'), await h.register('bob'), await h.register('carol')];
  const A = await h.connect(admin.token);
  const created = h.next(A, 'channels-list', (chs) => Array.isArray(chs) && chs.some((c) => c.name === 'hangout'));
  A.emit('create-channel', { name: 'hangout' });
  const { code } = (await created).find((c) => c.name === 'hangout');
  const [B, C] = [await h.connect(bob.token), await h.connect(carol.token)];
  for (const s of [B, C]) s.emit('join-channel', { code });
  await wait(300);
  for (const s of [A, B, C]) {
    s.emit('bazaar-soundboard-hello');
    const joined = h.next(s, 'voice-existing-users', (d) => d && d.channelCode === code);
    // The list comes with the join.
    s.emit('voice-join', { code, deafened: s === A ? [bob.id] : [] });
    assert.ok(await joined);
  }
  const play = async () => {
    const heard = [B, C].map((s) => h.next(s, 'bazaar-soundboard-play', () => true, 800).then(Boolean));
    assert.equal((await h.ask(A, 'bazaar-soundboard-play', { code, name: 'AOL - Door Open' })).ok, true);
    return Promise.all(heard);
  };
  assert.deepEqual(await play(), [false, true]);
  A.emit('bazaar-deafen', { deafened: [] });
  assert.deepEqual(await play(), [true, true]);
  A.emit('bazaar-deafen', { deafened: [carol.id] });
  assert.deepEqual(await play(), [true, false]);
});

// ── The page ───────────────────────────────────────────────
test('the page tells the server, and swaps the track of a direct connection', async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public/js/voice.js'), 'utf8');
  const context = vm.createContext({ console, window: {}, navigator: {}, document: { addEventListener() {} }, localStorage: { getItem: () => null, setItem() {} }, setTimeout, clearTimeout, setInterval, clearInterval });
  vm.runInContext(`${src}\nthis.VoiceManager = VoiceManager;`, context);
  const v = Object.create(context.VoiceManager.prototype);
  const sent = [];
  const mic = { kind: 'audio', id: 'mic' };
  const silent = { kind: 'audio', id: 'silent' };
  const sender = { track: mic, async replaceTrack(track) { this.track = track; } };
  Object.assign(v, {
    deafenedUsers: new Set(), peers: new Map([[5, { connection: { getSenders: () => [sender] } }]]),
    localStream: { getAudioTracks: () => [mic] }, socket: { emit: (ev, data) => sent.push([ev, data.deafened]) },
    _createSilentAudioTrack: () => silent,
  });
  v.deafenUser(9); // someone reached through the relay: no connection of our own
  assert.equal(v.isUserDeafened(9), true);
  v.deafenUser(5);
  assert.equal(sender.track.id, 'silent');
  v.undeafenUser(5);
  assert.equal(sender.track.id, 'mic');
  assert.equal(JSON.stringify(sent), JSON.stringify([['bazaar-deafen', [9]], ['bazaar-deafen', [9, 5]], ['bazaar-deafen', [9]]]));
  assert.equal(JSON.stringify(v.getRelayClientInfo().deafened), '[9]', 'a join or rejoin carries the list');
});
