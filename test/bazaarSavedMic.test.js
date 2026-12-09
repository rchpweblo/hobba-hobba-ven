'use strict';

// Bizarre Bazaar fork: the mic picked in Voice Settings stays picked. If it
// can't be opened when joining voice, the default mic stands in without
// erasing the choice, and the call switches back as soon as the system
// reports the saved mic again (public/js/voice.js _returnToSavedMic). Voice
// Settings shows an unplugged saved mic as "not connected"
// (public/js/modules/app-voice.js).
//
//   node --test test/bazaarSavedMic.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

function setup({ saved = 'usb-mic', current = 'default', present = [] } = {}) {
  const store = new Map(saved ? [['haven_input_device', saved]] : []);
  const listeners = [];
  const mediaDevices = {
    addEventListener: (type, fn) => listeners.push({ type, fn }),
    enumerateDevices: async () => present.map((deviceId) => ({ kind: 'audioinput', deviceId })),
  };
  const context = vm.createContext({
    module: { exports: {} },
    navigator: { userAgent: '', platform: '', maxTouchPoints: 0, mediaDevices },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    document: { getElementById: () => null },
    console: { log() {}, warn() {}, error() {} },
    setTimeout, clearTimeout, Date,
  });
  vm.runInContext(`${read('public/js/voice.js')}\nmodule.exports = VoiceManager;`, context, { filename: 'voice.js' });
  const voice = Object.create(context.module.exports.prototype);
  voice.inVoice = true;
  voice.rawStream = { getAudioTracks: () => [{ getSettings: () => ({ deviceId: current }) }] };
  const switched = [];
  voice.switchInputDevice = async (id, remember) => { switched.push({ id, remember }); return true; };
  return { voice, store, listeners, switched };
}

test('the saved mic comes back by itself, without touching the saved choice', async () => {
  const { voice, store, listeners, switched } = setup({ present: ['default', 'usb-mic'] });
  voice._watchSavedMic();
  voice._watchSavedMic();
  assert.equal(listeners.filter((l) => l.type === 'devicechange').length, 1, 'one watcher');
  assert.equal(await voice._returnToSavedMic(), true);
  assert.deepEqual(switched, [{ id: 'usb-mic', remember: false }]);
  assert.equal(store.get('haven_input_device'), 'usb-mic');
});

test('no saved mic, no watcher', () => {
  const { voice, listeners } = setup({ saved: '' });
  voice._watchSavedMic();
  assert.equal(listeners.length, 0);
});

test('nothing happens while the saved mic is still missing, or already in use', async () => {
  let s = setup({ present: ['default'] });
  assert.equal(await s.voice._returnToSavedMic(), false);
  assert.equal(s.switched.length, 0);
  assert.equal(s.store.get('haven_input_device'), 'usb-mic', 'still saved');

  s = setup({ current: 'usb-mic', present: ['default', 'usb-mic'] });
  assert.equal(await s.voice._returnToSavedMic(), false);
  assert.equal(s.switched.length, 0);

  s = setup({ saved: '', present: ['default', 'usb-mic'] });
  assert.equal(await s.voice._returnToSavedMic(), false, 'no saved mic: the default is the choice');

  s = setup({ present: ['default', 'usb-mic'] });
  s.voice.inVoice = false;
  assert.equal(await s.voice._returnToSavedMic(), false, 'not in a call');
});

test('joining with the saved mic unplugged keeps the choice; the picker shows it as not connected', () => {
  const voice = read('public/js/voice.js');
  const fallback = voice.slice(voice.indexOf("console.warn('Saved mic device failed"), voice.indexOf("console.warn('Saved mic device failed") + 400);
  assert.doesNotMatch(fallback, /removeItem\('haven_input_device'\)/, 'the saved mic is not erased');
  assert.match(voice, /_watchMic\(stream\) \{\s*this\._watchSavedMic\(\);/, 'every opened mic starts the watch');

  const picker = read('public/js/modules/app-voice.js');
  assert.match(picker, /if \(savedInput && !inputs\.some\(d => d\.deviceId === savedInput\)\)/);
  assert.match(picker, /bazaar_voice\.mic_not_connected/);
  assert.match(read('public/js/modules/app-voice-controls.js'), /haven_input_device_label/);
  const en = JSON.parse(read('public/locales/en.json'));
  assert.equal(en.bazaar_voice.mic_not_connected, '{{name}} (not connected)');
});
