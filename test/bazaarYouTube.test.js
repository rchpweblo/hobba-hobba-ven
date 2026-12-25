'use strict';

/**
 * YouTube cards start their player on play, and put it away after a rest.
 *
 *   node --test test/bazaarYouTube.test.js
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const YT = 'https://www.youtube.com';

function load({ lite = false, volume = 100 } = {}) {
  const timers = new Map();
  let id = 0;
  const context = vm.createContext({
    module: { exports: {} }, console, URL, URLSearchParams, location: { origin: 'https://haven.test' },
    setTimeout: (fn, ms) => { timers.set(++id, { fn, ms }); return id; }, clearTimeout: (n) => timers.delete(n),
    document: {
      fullscreenElement: null,
      createElement: (tag) => { const el = { tagName: tag.toUpperCase(), dataset: {}, setAttribute() {}, focus() {}, on: {}, addEventListener(t, f) { this.on[t] = f; }, isConnected: false }; if (tag === 'div') Object.defineProperty(el, 'firstElementChild', { get: () => standIn(/data-start="(\d+)"/.exec(el.innerHTML)[1]) }); return el; },
    },
  });
  vm.runInContext(read('public/js/modules/app-bazaar-youtube.js').replace(/^export default/m, 'module.exports ='), context);
  const app = Object.assign({
    _escapeHtml: (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'),
    _imgSrcAttr: (u) => `src="${u}"`, _liteOn: () => lite, _keepPlaying: new Set(), _embedVolume: () => volume, told: [], _ytCommand(f, ...c) { this.told.push(c); }, listened: 0, _ytListen() { this.listened++; },
  }, context.module.exports);
  return { app, timers, document: context.document };
}

function standIn(start = 0) {
  return { dataset: { video: 'jNQXAC9IVRw', start: String(start) }, isConnected: true, closest: () => null, replaceWith(el) { this.isConnected = false; el.isConnected = true; this.became = el; } };
}

function playing(world, start) {
  const from = standIn(start);
  const iframe = world.app._bzYtPlay(from);
  iframe.contentWindow = {};
  iframe.closest = () => null;
  iframe.replaceWith = function (el) { this.isConnected = false; this.became = el; };
  const say = (msg, origin = YT) => world.app._bzYtReport({ origin, source: iframe.contentWindow, data: JSON.stringify(msg) });
  return { from, iframe, say };
}
const state = (n) => ({ event: 'onStateChange', info: n });

test('a card holds no player until it is played', () => {
  const links = read('public/js/modules/app-link-previews.js');
  assert.doesNotMatch(links, /<iframe[^>]*youtube/);
  assert.match(links, /_bzYtStandInHtml\(ytVideoId, ytStart, url\)/);
  const html = load().app._bzYtStandInHtml('jNQXAC9IVRw', 5, 'https://youtu.be/jNQXAC9IVRw?a="><script>');
  assert.match(html, /i\.ytimg\.com\/vi\/jNQXAC9IVRw\/hqdefault\.jpg/);
  assert.match(html, /<button type="button" class="bz-yt-play"[^>]*aria-label/);
  assert.match(html, /data-start="5"/);
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(load({ lite: true }).app._bzYtStandInHtml('x', 0, ''), /<img/);
});

test('play starts the player at the link\'s moment, with what was set on the card', () => {
  const world = load();
  const from = standIn(42);
  from.dataset.loop = '1';
  world.app._keepPlaying.add(from);
  const iframe = world.app._bzYtPlay(from);
  assert.equal(from.became, iframe);
  assert.match(iframe.src, /^https:\/\/www\.youtube\.com\/embed\/jNQXAC9IVRw\?.*autoplay=1.*enablejsapi=1.*origin=https%3A%2F%2Fhaven\.test&start=42$/);
  assert.equal(iframe.referrerPolicy, 'strict-origin-when-cross-origin');
  assert.match(iframe.allow, /autoplay/);
  assert.equal(iframe.dataset.loop, '1');
  assert.ok(world.app._keepPlaying.has(iframe) && !world.app._keepPlaying.has(from));
  iframe.on.load();
  for (const { fn } of world.timers.values()) fn();
  assert.ok(world.app.listened > 0, 'asked to report its state');
  assert.equal(world.app._bzYtPlay(from), null, 'a second click does nothing');
  assert.equal(world.app._bzYtPlay(undefined), null);
});

test('put away after a rest, and playing goes on where it was', () => {
  const world = load();
  const { iframe, say } = playing(world, 0);
  say(state(1));
  say({ event: 'infoDelivery', info: { currentTime: 83.7 } });
  assert.equal(world.timers.size, 0, 'nothing while it plays');
  say(state(2));
  say({ event: 'infoDelivery', info: { currentTime: 83.9, playerState: 2 } });
  assert.equal(world.timers.size, 1);
  say(state(1));
  assert.equal(world.timers.size, 0, 'playing again');
  say(state(2));
  const [{ fn, ms }] = world.timers.values();
  assert.equal(ms, 5 * 60 * 1000);
  world.app._keepPlaying.add(iframe);
  iframe.dataset.loop = '1';
  fn();
  assert.equal(iframe.became.dataset.start, '83');
  assert.equal(iframe.became.dataset.loop, '1');
  assert.ok(world.app._keepPlaying.has(iframe.became));
  assert.equal(world.app._bzYtPlayers.size, 0);
});

test('a player that never started is put away too', () => {
  for (const n of [-1, 5]) {
    const world = load();
    const { say } = playing(world, 0);
    say(state(n));
    assert.equal(world.timers.size, 1);
    say(state(3));
    assert.equal(world.timers.size, 0, 'loading is not resting');
  }
});

test('the saved volume is set at the first sign of the player', () => {
  const world = load({ volume: 40 });
  const { iframe, say } = playing(world, 0);
  assert.doesNotMatch(iframe.src, /mute/);
  say({ event: 'initialDelivery', info: {} });
  say(state(1));
  assert.equal(JSON.stringify(world.app.told), '[["setVolume",[40]]]');
  const silent = load({ volume: 0 });
  assert.match(playing(silent, 0).iframe.src, /&mute=1/, 'starts silent');
});

test('a folded card opens before it plays', () => {
  const { app } = load();
  const s = standIn();
  let opened = 0;
  s.closest = () => ({ classList: { contains: (c) => c === 'lp-collapsed' }, querySelector: () => ({ click() { opened++; } }) });
  app._bzYtPlay(s);
  assert.equal(opened, 1);
});

test('an ended or live video starts afresh, a fullscreen one stays', () => {
  for (const last of [[state(0)], [{ event: 'infoDelivery', info: { videoData: { isLive: true } } }, state(2)]]) {
    const world = load();
    const { iframe, say } = playing(world, 0);
    say({ event: 'infoDelivery', info: { currentTime: 50 } });
    last.forEach((m) => say(m));
    world.document.fullscreenElement = iframe;
    const [[id, { fn }]] = world.timers;
    world.timers.delete(id);
    fn();
    assert.equal(iframe.became, undefined);
    world.document.fullscreenElement = null;
    [...world.timers.values()][0].fn();
    assert.equal(iframe.became.dataset.start, '0');
  }
});

test('only the player itself is believed, and players that are gone are forgotten', () => {
  const world = load();
  const { iframe, say } = playing(world, 0);
  say(state(2), 'https://evil.test');
  world.app._bzYtReport({ origin: YT, source: {}, data: JSON.stringify(state(2)) });
  world.app._bzYtReport({ origin: YT, source: iframe.contentWindow, data: 'not json' });
  assert.equal(world.timers.size, 0);
  say(state(2));
  iframe.isConnected = false;
  say(state(2));
  assert.equal(world.timers.size, 0);
  assert.equal(world.app._bzYtPlayers.size, 0);
});

test('the card\'s buttons work on the picture as well as on the player', () => {
  const src = read('public/js/modules/app-media-playback.js');
  assert.equal(src.match(/\.link-preview-yt :is\(iframe, \.bz-yt\)/g).length, 2);
  assert.match(src, /_bzYtPlay\?\.\(/);
  assert.match(src, /card\.addEventListener\('load',[\s\S]*?\}, true\);/);
});
