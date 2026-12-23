'use strict';

// Bizarre Bazaar fork: "Strong (AI)" noise reduction (DeepFilterNet3) next to
// Light (RNNoise). Light covers the mic until Strong is loaded and warmed up,
// one node is made per AudioContext and rewired, and Light takes over when
// Strong can't run (public/js/voice.js, public/js/bazaar-strong-noise.js).
// Also: AI suppression has to come back after a dropped connection.
//
//   node --test test/bazaarStrongNoise.test.js

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const zlib = require('node:zlib');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

function fakeNode(name) {
  const targets = new Set();
  return {
    name, targets,
    connect(target) { targets.add(target); return target; },
    disconnect(target) {
      if (!target) return targets.clear();
      if (!targets.delete(target)) throw new Error(`${name} is not connected to ${target.name}`);
    },
  };
}

function setup({ mode = 'gate', engine, browserNoise = true } = {}) {
  const store = new Map([['haven_noise_mode', mode]]);
  const made = [];
  const strongEngine = engine === undefined ? {
    WARM_UP_MS: 0,
    createNode: async (ctx, opts) => { const node = fakeNode(`strong${made.length + 1}`); made.push({ ctx, node, opts }); return node; },
  } : engine;
  const context = vm.createContext({
    module: { exports: {} },
    window: { BazaarStrongNoise: strongEngine },
    navigator: { userAgent: '', platform: '', maxTouchPoints: 0, mediaDevices: {} },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    document: { getElementById: () => null, querySelectorAll: () => [] },
    console: { log() {}, warn() {}, error() {} },
    AudioWorkletNode: class { constructor() { Object.assign(this, fakeNode('rnnoise')); this.port = { postMessage() {} }; } },
    setTimeout, clearTimeout, setInterval, clearInterval, Date,
  });
  vm.runInContext(`${read('public/js/voice.js')}\nmodule.exports = VoiceManager;`, context, { filename: 'voice.js' });
  const voice = Object.create(context.module.exports.prototype);
  const chain = () => {
    const source = fakeNode('source');
    const gain = Object.assign(fakeNode('gain'), { gain: { value: 1, setTargetAtTime() {} } });
    source.connect(gain);
    voice._rnnoiseSource = source;
    voice._noiseGateGain = gain;
    return { source, gain };
  };
  const mic = (on) => ({ getAudioTracks: () => [{ getSettings: () => ({ deviceId: 'default', noiseSuppression: on }) }] });
  Object.assign(voice, {
    noiseMode: mode, noiseSensitivity: 10, inVoice: true,
    audioCtx: { currentTime: 0, sampleRate: 48000 },
    rawStream: mic(browserNoise),
    _rnnoiseNode: null, _rnnoiseWasmBytes: new ArrayBuffer(4096),
    _strongNoise: null, _strongNoiseLink: null, _strongNoiseRun: 0, _strongNoiseFailed: false,
  });
  const reopened = [];
  voice.switchInputDevice = async (id, remember, exact) => {
    const c = voice._micConstraints(id, exact);
    reopened.push(JSON.parse(JSON.stringify(c)));
    voice.rawStream = mic(c.noiseSuppression.exact);
    return true;
  };
  // What the mic really goes through on its way out.
  const route = ({ source, gain }) => {
    const through = [...source.targets].filter((n) => n !== gain && n.targets.has(gain)).map((n) => n.name);
    if (source.targets.has(gain)) through.push('nothing');
    return through.join('+');
  };
  return { voice, store, made, chain, route, reopened };
}

test('Light covers the mic until Strong is ready, then only Strong is in the way', async () => {
  let ready;
  const strong = fakeNode('strong');
  const { voice, store, chain, route } = setup({ engine: { WARM_UP_MS: 0, createNode: () => new Promise((r) => { ready = () => r(strong); }) } });
  const c = chain();
  voice.setNoiseMode('strong');
  assert.equal(store.get('haven_noise_mode'), 'strong');
  await settle();
  assert.equal(route(c), 'rnnoise', 'still loading');
  ready();
  await settle(); await new Promise((r) => setTimeout(r, 5));
  assert.equal(route(c), 'strong');
  assert.equal(voice._rnnoiseNode, null);
});

test('one node per call: mode changes and a mic switch reuse it, and every mode leaves the mic connected once', async () => {
  const { voice, made, chain, route } = setup();
  let c = chain();
  const expected = { off: 'nothing', gate: 'nothing', suppress: 'rnnoise', strong: 'strong1' };
  for (const mode of ['strong', 'off', 'strong', 'suppress', 'strong', 'gate', 'strong']) {
    voice.setNoiseMode(mode);
    await settle(); await new Promise((r) => setTimeout(r, 5));
    assert.equal(route(c), expected[mode], mode);
  }
  // switchInputDevice rebuilds the chain like this
  voice._disableStrongNoise();
  voice._disableRNNoise();
  c = chain();
  voice._applyNoiseMode();
  await settle();
  assert.equal(route(c), 'strong1');
  assert.equal(made.length, 1);

  // quick changes while it loads end on the last one
  const s = setup();
  const c2 = s.chain();
  for (const mode of ['strong', 'gate', 'strong', 'off']) s.voice.setNoiseMode(mode);
  await settle(); await new Promise((r) => setTimeout(r, 5));
  assert.equal(s.route(c2), 'nothing');
});

test('the mic is reopened for Strong without the browser noise suppression, keeping echo cancellation', async () => {
  const { voice, chain, reopened } = setup();
  chain();
  assert.deepEqual(JSON.parse(JSON.stringify(voice._micConstraints('usb'))),
    { echoCancellation: true, noiseSuppression: true, autoGainControl: true, deviceId: { exact: 'usb' } });
  voice.setNoiseMode('strong');
  await voice._micMatch;
  // Exact for both: with only noiseSuppression exact, Chromium turned echo
  // cancellation off (measured in Edge 159).
  assert.deepEqual(reopened, [{ echoCancellation: { exact: true }, noiseSuppression: { exact: false }, autoGainControl: true }]);
  voice.setNoiseMode('suppress');
  await voice._micMatch;
  assert.deepEqual(reopened[1].noiseSuppression, { exact: true });
  voice.setNoiseMode('gate');
  await voice._micMatch;
  assert.equal(reopened.length, 2, 'nothing to change between Light and the gate');
});

test('too slow: Light for good; could not start: Light for this call', async () => {
  let s = setup();
  let c = s.chain();
  const problems = [];
  s.voice.onStrongNoiseProblem = (kind) => problems.push(kind);
  s.voice.setNoiseMode('strong');
  await settle(); await new Promise((r) => setTimeout(r, 5));
  s.made[0].opts.onProblem('slow');
  await s.voice._micMatch;
  assert.equal(s.route(c), 'rnnoise');
  assert.equal(s.store.get('haven_noise_mode'), 'suppress');
  assert.equal(s.voice._micConstraints().noiseSuppression, true);

  s = setup({ engine: { WARM_UP_MS: 0, createNode: async () => { throw new Error('no network'); } } });
  c = s.chain();
  s.voice.onStrongNoiseProblem = (kind) => problems.push(kind);
  s.voice.setNoiseMode('strong');
  await settle();
  assert.equal(s.route(c), 'rnnoise');
  assert.equal(s.store.get('haven_noise_mode'), 'strong', 'the choice is kept');
  assert.equal(s.voice._activeNoiseMode(), 'suppress');
  s.voice._closeStrongNoise();
  assert.equal(s.voice._activeNoiseMode(), 'strong', 'the next call tries again');
  assert.deepEqual(problems, ['slow', 'failed']);

  s = setup({ engine: null });
  c = s.chain();
  s.voice.setNoiseMode('strong');
  await settle();
  assert.equal(s.route(c), 'rnnoise', 'script missing');
});

test('AI suppression comes back after a dropped connection', () => {
  const { voice, chain, route } = setup({ mode: 'suppress' });
  chain();
  voice._applyNoiseMode();
  assert.ok(voice._rnnoiseNode);
  Object.assign(voice, {
    analysers: new Map(), peers: new Map(), gainNodes: new Map(), screenSharers: new Set(), screenStreamIds: new Map(),
    webcamStreamIds: new Map(), _screenDelivered: new Set(), screenGainNodes: new Map(), webcamUsers: new Set(),
    stopBotAudio() {}, _stopLocalTalkDetection() {}, _closeRelay() {}, rawStream: null, localStream: null, audioCtx: { close: async () => {}, currentTime: 0 },
  });
  voice._softLeave();
  assert.equal(voice._rnnoiseNode, null);
  voice.audioCtx = { currentTime: 0, sampleRate: 48000 };
  const c = chain();
  voice._applyNoiseMode();
  assert.equal(route(c), 'rnnoise');
});

test('the files are the published ones, and the page offers them', () => {
  const dir = path.join(ROOT, 'public/js/vendor/dfn3');
  const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
  assert.equal(sha(zlib.gunzipSync(fs.readFileSync(path.join(dir, 'df_bg.wasm.gz')))), '8ebf2b217b80fc128505b993c8d7d7d892df5a845ab7a2516fed74b76e7fe708');
  assert.equal(sha(fs.readFileSync(path.join(dir, 'DeepFilterNet3_onnx.tar.gz'))), 'c94d91f70911001c946e0fabb4aa9adc37045f45a03b56008cb0c8244cb63616');
  assert.match(read('public/js/vendor/dfn3/deepfilternet-worklet-processor.js'), /"workadventure-deepfilternet"/);

  const html = read('public/app.html');
  const panel = read('public/js/modules/call-settings-panel.js');
  const select = panel.slice(panel.indexOf("id: 'voice-noise-mode'"), panel.indexOf("id: 'voice-ns-slider'"));
  assert.deepEqual([...select.matchAll(/value: '(\w+)'/g)].map((m) => m[1]), ['off', 'gate', 'suppress', 'strong']);
  assert.match(read('public/js/modules/call-settings.js'), /NOISE_MODES = \['off', 'gate', 'suppress', 'strong'\]/, 'and the saved choice is accepted');
  assert.ok(html.indexOf('/js/bazaar-strong-noise.js') < html.indexOf('/js/voice.js?'), 'loaded before voice.js');
  const en = JSON.parse(read('public/locales/en.json'));
  const keys = [...(html + read('public/js/modules/app-bazaar-noise-test.js')).matchAll(/bazaar_noise_test\.(\w+)/g)].map((m) => m[1]);
  assert.ok(keys.length > 5);
  for (const key of keys) assert.ok(en.bazaar_noise_test[key], key);
  assert.ok(en.voice_settings.suppression_light && en.voice_settings.suppression_strong);
});
