'use strict';

/**
 * The voice relay's port is only open while there is a call (release 83). A
 * stray connection stayed open for good, because mediasoup before 3.40.0 never
 * closes a TCP connection that goes quiet.
 *
 *   node --test test/bazaarRelayPort.test.js
 *
 * The last test needs the real mediasoup (see voiceRelay.test.js), and is
 * skipped without it.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const path = require('node:path');

const addon = require('../src/voiceRelay/addon');
const RELAY = path.join(__dirname, '..', 'src', 'voiceRelay', 'mediasoup.js');

// The relay announces itself with an emoji, which Node's test runner chokes on.
console.log = () => {};

/** The relay class on top of `engine` in place of the installed mediasoup. */
function relayOn(engine, options) {
  const real = addon.loadMediasoup;
  if (engine) addon.loadMediasoup = () => engine;
  delete require.cache[RELAY];
  const { MediasoupRelay } = require(RELAY);
  addon.loadMediasoup = real;
  return new MediasoupRelay({ settings: () => ({ port: 40700, workers: 1, address: '127.0.0.1', ...options }) });
}

/** A mediasoup that only keeps track of which ports are open. */
function fakeEngine() {
  const state = { open: new Set(), opened: 0, taken: false, routerFails: false };
  const tick = () => new Promise((r) => setImmediate(r));
  let ids = 0;
  const transport = () => ({ id: `t${++ids}`, close() {}, async setMaxIncomingBitrate() {} });
  const engine = {
    async createWorker() {
      return {
        on() {}, close() { state.open.clear(); },
        async createWebRtcServer({ listenInfos }) {
          const { port } = listenInfos[0];
          await tick();
          if (state.taken || state.open.has(port)) throw new Error('bind: address in use');
          state.open.add(port);
          state.opened++;
          return { close: () => state.open.delete(port) };
        },
        async createRouter() {
          await tick();
          if (state.routerFails) throw new Error('no router');
          return {
            rtpCapabilities: {}, close() {},
            async createWebRtcTransport({ webRtcServer }) {
              assert.ok(webRtcServer && state.open.size, 'the port is open when someone connects');
              return transport();
            },
          };
        },
      };
    },
  };
  return { engine, state };
}

test('the port opens with the first call and shuts with the last', async () => {
  const { engine, state } = fakeEngine();
  const relay = relayOn(engine);
  assert.equal(await relay.start(), true);
  assert.equal(state.open.size, 0, 'nobody is in a call yet');

  await relay.join('a', 'u1', 1);
  await relay.join('a', 'u2', 2);
  await relay.join('b', 'u3', 3);
  assert.equal(state.open.size, 1);
  relay.leave('a', 'u1');
  relay.leave('a', 'u2');
  assert.equal(state.open.size, 1, 'the other call goes on');
  relay.leave('b', 'u3');
  assert.equal(state.open.size, 0);

  await relay.join('a', 'u1', 1);
  assert.equal(state.open.size, 1, 'and it opens again');
});

test('people joining at the same moment share one port', async () => {
  const { engine, state } = fakeEngine();
  const relay = relayOn(engine);
  await relay.start();
  state.opened = 0;
  await Promise.all([relay.join('a', 'u1', 1), relay.join('a', 'u2', 2), relay.join('b', 'u3', 3)]);
  assert.equal(state.opened, 1);
  // The last one out while the next call is being set up.
  relay.leave('a', 'u1');
  relay.leave('a', 'u2');
  const next = relay.join('c', 'u4', 4);
  relay.leave('b', 'u3');
  await next;
  assert.equal(state.open.size, 1);
  assert.equal(relay.inCall('c', 'u4'), true);
});

test('a call that cannot be set up leaves the port shut, and the next one works', async () => {
  const { engine, state } = fakeEngine();
  const relay = relayOn(engine);
  await relay.start();
  state.routerFails = true;
  await assert.rejects(relay.join('a', 'u1', 1), /no router/);
  assert.equal(state.open.size, 0);
  state.routerFails = false;
  state.taken = true;
  await assert.rejects(relay.join('a', 'u1', 1), /address in use/);
  state.taken = false;
  await relay.join('a', 'u1', 1);
  assert.equal(state.open.size, 1);
});

test('a taken port still shows up when the relay is turned on', async () => {
  const { engine, state } = fakeEngine();
  state.taken = true;
  const relay = relayOn(engine);
  assert.equal(await relay.start(), false);
  assert.match(relay.status().error, /already in use/);
});

test('the real relay drops a silent stranger with the call', { skip: !addon.loadMediasoup() && 'mediasoup not installed' }, async () => {
  const relay = relayOn(null, { port: 40710 });
  const knock = async () => {
    // The address the relay listens on, as people on this network get it.
    const { send } = await relay.join('probe', 'u0', 9);
    const { ip, address } = send.iceCandidates.find((c) => c.protocol === 'tcp' && (c.address || c.ip) !== '127.0.0.1') || send.iceCandidates[0];
    relay.leave('probe', 'u0');
    return address || ip;
  };
  const connect = (host) => new Promise((resolve) => {
    const socket = net.connect({ host, port: 40710 });
    socket.on('connect', () => resolve(socket));
    socket.on('error', () => resolve(null));
  });
  // The port belongs to another process, which shuts it a moment later.
  const refused = async (host) => {
    const deadline = Date.now() + 5000;
    for (;;) {
      const socket = await connect(host);
      if (!socket) return true;
      socket.destroy();
      if (Date.now() > deadline) return false;
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  try {
    assert.equal(await relay.start(), true, relay.status().error);
    const host = await knock();
    assert.ok(await refused(host), 'no call: the port is shut');

    await relay.join('a', 'u1', 1);
    const stranger = await connect(host);
    assert.ok(stranger, 'in a call it is open');
    stranger.write(Buffer.alloc(144, 1));
    const dropped = new Promise((r) => stranger.on('close', r));
    relay.leave('a', 'u1');
    await dropped;
    assert.ok(await refused(host), 'and shut after it');

    for (let i = 0; i < 20; i++) {
      await relay.join('a', 'u1', 1);
      relay.leave('a', 'u1');
    }
    await relay.join('a', 'u1', 1);
    const friend = await connect(host);
    assert.ok(friend, 'it opens again however often that happens');
    friend.destroy();
  } finally {
    await relay.stop();
  }
});
