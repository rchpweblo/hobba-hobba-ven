'use strict';

// Bizarre Bazaar fork: soundboard sounds are played on each listener's own
// Haven, at their own level, with a Mute all switch (src/bazaarSoundboard.js,
// src/socketHandlers/bazaarSoundboard.js, app-bazaar-sound-levels.js).
//
//   node --test test/bazaarSoundboard.test.js

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs');
const { cleanSoundLevels, cleanSoundMutedUsers, createPlayLimiter, resolveSound } = require('../src/bazaarSoundboard');
const { createHarness, wait } = require('./socketServerHarness');

const ROOT = path.join(__dirname, '..');

test('levels: only whole percents below 100 for sensible names are kept', () => {
  assert.equal(cleanSoundLevels('{"Boom":40,"Full":100,"Half":33.5,"Neg":-1,"Text":"20","":10,"Zero":0}'), '{"Boom":40,"Zero":0}');
  assert.equal(cleanSoundLevels('[1,2]'), null);
  assert.equal(cleanSoundLevels('not json'), null);
  const many = Object.fromEntries(Array.from({ length: 600 }, (_, i) => [`s${i}`, 10]));
  assert.equal(Object.keys(JSON.parse(cleanSoundLevels(JSON.stringify(many)))).length, 500);
});

test('muted-sound people: whole positive ids, once each, never yourself', () => {
  assert.equal(cleanSoundMutedUsers('[3,"4",3,-1,2.5,7,"x"]', 7), '[3,4]');
  assert.equal(cleanSoundMutedUsers('{"a":1}', 7), null);
  assert.equal(cleanSoundMutedUsers('nope', 7), null);
});

test('the play limit allows a burst, then waits for the window', () => {
  let now = 0;
  const allow = createPlayLimiter({ burst: 3, windowMs: 1000, now: () => now });
  assert.deepEqual([allow(1), allow(1), allow(1), allow(1)], [true, true, true, false]);
  assert.equal(allow(2), true, 'each person has their own limit');
  now = 1001;
  assert.equal(allow(1), true);
});

test('a sound name resolves only to a known, switched-on sound', () => {
  const db = { prepare: (sql) => ({ get: (name) => {
    if (sql.includes('disabled_builtin_sounds')) return name === 'AOL - Message' ? { 1: 1 } : undefined;
    return name === 'Boom' ? { filename: 'boom-1.mp3' } : undefined;
  } }) };
  assert.deepEqual(resolveSound(db, 'AOL - Door Open'), { name: 'AOL - Door Open', url: '/sounds/aol_door_open.mp3' });
  assert.equal(resolveSound(db, 'AOL - Message'), null, 'a built-in an admin turned off');
  assert.deepEqual(resolveSound(db, 'Boom'), { name: 'Boom', url: '/uploads/boom-1.mp3' });
  assert.equal(resolveSound(db, 'https://elsewhere.example/x.mp3'), null);
  assert.equal(resolveSound(db, { name: 'Boom' }), null);
});

// ── The server ─────────────────────────────────────────────
const h = createHarness(3687, 'bazaar-soundboard');

test('a sound played in a call reaches the others, by name, with refusals', { timeout: 60000 }, async (t) => {
  await h.start();
  t.after(() => h.stop());
  const admin = await h.register('admin');
  const bob = await h.register('bob');
  const carol = await h.register('carol');
  const A = await h.connect(admin.token);
  const created = h.next(A, 'channels-list', (chs) => Array.isArray(chs) && chs.some((c) => c.name === 'hangout'));
  A.emit('create-channel', { name: 'hangout' });
  const room = (await created).find((c) => c.name === 'hangout');

  const B = await h.connect(bob.token);
  const C = await h.connect(carol.token);
  for (const s of [A, B, C]) s.emit('join-channel', { code: room.code });
  await wait(300);
  // Both are this version of Haven, which says so.
  A.emit('bazaar-soundboard-hello');
  B.emit('bazaar-soundboard-hello');
  for (const s of [A, B]) {
    const joined = h.next(s, 'voice-existing-users', (d) => d && d.channelCode === room.code);
    s.emit('voice-join', { code: room.code });
    assert.ok(await joined);
  }

  const heardByB = h.next(B, 'bazaar-soundboard-play');
  const heardByA = h.next(A, 'bazaar-soundboard-play', () => true, 800);
  const reply = await h.ask(A, 'bazaar-soundboard-play', { code: room.code, name: 'AOL - Door Open' });
  assert.deepEqual(reply, { ok: true, name: 'AOL - Door Open', url: '/sounds/aol_door_open.mp3' });
  assert.deepEqual(await heardByB, { code: room.code, userId: admin.id, name: 'AOL - Door Open', url: '/sounds/aol_door_open.mp3' });
  assert.equal(await heardByA, null, 'the player plays it themselves and is not sent it back');

  assert.deepEqual(await h.ask(A, 'bazaar-soundboard-play', { code: room.code, name: 'nope' }), { error: 'no such sound' });
  assert.deepEqual(await h.ask(A, 'bazaar-soundboard-play', { code: room.code, url: 'https://elsewhere.example/x.mp3' }), { error: 'no such sound' });
  assert.deepEqual(await h.ask(C, 'bazaar-soundboard-play', { code: room.code, name: 'AOL - Door Open' }), { error: 'not in call' });

  // 8 in 10 seconds, for each person.
  for (let i = 0; i < 8; i++) assert.equal((await h.ask(B, 'bazaar-soundboard-play', { code: room.code, name: 'AOL - Message' })).ok, true);
  assert.deepEqual(await h.ask(B, 'bazaar-soundboard-play', { code: room.code, name: 'AOL - Message' }), { error: 'too fast' });

  // Carol's Haven never said it plays sounds by name (the Android app, an
  // old page): A mixes the sound into the microphone and nobody is sent it.
  const carolIn = h.next(C, 'voice-existing-users', (d) => d && d.channelCode === room.code);
  C.emit('voice-join', { code: room.code });
  assert.ok(await carolIn);
  const notSent = h.next(B, 'bazaar-soundboard-play', () => true, 800);
  assert.deepEqual(await h.ask(A, 'bazaar-soundboard-play', { code: room.code, name: 'AOL - Door Open' }),
    { ok: true, name: 'AOL - Door Open', url: '/sounds/aol_door_open.mp3', mix: true });
  assert.equal(await notSent, null);

  const off = h.next(A, 'channel-permission-updated', (d) => d && d.permission === 'soundboard');
  A.emit('toggle-channel-permission', { code: room.code, permission: 'soundboard' });
  assert.equal((await off).enabled, false);
  assert.deepEqual(await h.ask(A, 'bazaar-soundboard-play', { code: room.code, name: 'AOL - Door Open' }), { error: 'soundboard off' });

  // Your own levels and Mute all are saved to your account, cleaned.
  const saved = h.next(B, 'preference-saved', (d) => d && d.key === 'soundboard_levels');
  B.emit('set-preference', { key: 'soundboard_levels', value: '{"AOL - Message":25,"Bad":250}' });
  assert.equal((await saved).value, '{"AOL - Message":25}');
  const refused = h.next(B, 'preference-saved', (d) => d && d.key === 'soundboard_mute_all', 600);
  B.emit('set-preference', { key: 'soundboard_mute_all', value: 'yes' });
  assert.equal(await refused, null);
  const muted = h.next(B, 'preference-saved', (d) => d && d.key === 'soundboard_mute_all');
  B.emit('set-preference', { key: 'soundboard_mute_all', value: '1' });
  assert.equal((await muted).value, '1');
  const people = h.next(B, 'preference-saved', (d) => d && d.key === 'soundboard_muted_users');
  B.emit('set-preference', { key: 'soundboard_muted_users', value: JSON.stringify([admin.id, bob.id, admin.id, 'x']) });
  assert.equal((await people).value, JSON.stringify([admin.id]), 'yourself and repeats are dropped');
  const prefs = h.next(B, 'preferences');
  B.emit('get-preferences');
  const got = await prefs;
  assert.equal(got.soundboard_levels, '{"AOL - Message":25}');
  assert.equal(got.soundboard_mute_all, '1');
  assert.equal(got.soundboard_muted_users, JSON.stringify([admin.id]));
});

// ── The client ─────────────────────────────────────────────
async function client({ prefs = {}, inVoice = true, deafened = false, savedVolume = 1 } = {}) {
  const Levels = (await import(pathToFileURL(path.join(ROOT, 'public/js/modules/app-bazaar-sound-levels.js')).href)).default;
  const Sounds = (await import(pathToFileURL(path.join(ROOT, 'public/js/modules/app-sounds.js')).href)).default;
  global.t = (k) => k;
  global.document = { getElementById: () => null, querySelector: () => null };
  global.localStorage = { getItem: (k) => (k === 'haven_soundboard_volume' ? '50' : null), setItem() {} };
  const played = [];
  const emitted = [];
  const toasts = [];
  const app = Object.assign({}, Sounds, Levels, {
    _userPrefs: prefs,
    customSounds: [{ name: 'Boom', url: '/uploads/boom.mp3', volume: 80 }, { name: 'AOL - Message', url: '/sounds/aol_message.mp3', builtin: true }],
    channels: [{ code: 'abcd1234', soundboard_enabled: 1 }],
    voice: {
      inVoice, isDeafened: deafened, currentChannel: 'abcd1234',
      _getSavedVolume: () => savedVolume,
      playSoundboardClip: (url, gain) => { played.push([url, +gain.toFixed(4)]); return true; },
      mixSoundIntoCall: (url, gain) => { played.push(['mix', url, +gain.toFixed(4)]); return true; },
    },
    socket: { emit: (event, data, ack) => { emitted.push([event, data]); if (ack) ack(app._reply); }, on() {} },
    _reply: { ok: true, name: 'Boom', url: '/uploads/boom.mp3' },
    _showToast: (msg) => toasts.push(msg),
  });
  return { app, played, emitted, toasts };
}

test('a sound you hear plays at admin level x your level x your Soundboard volume', async () => {
  const { app, played } = await client({ prefs: { soundboard_levels: '{"Boom":50}' } });
  app._bazaarHearSound({ code: 'abcd1234', userId: 7, name: 'Boom', url: '/uploads/boom.mp3' });
  assert.deepEqual(played, [['/uploads/boom.mp3', +(0.7 * 0.8 * 0.5 * 0.5).toFixed(4)]]);
});

test('Mute all, deafen, another call, or a person turned to 0 stay silent', async () => {
  const sound = { code: 'abcd1234', userId: 7, name: 'Boom', url: '/uploads/boom.mp3' };
  for (const opts of [{ prefs: { soundboard_mute_all: '1' } }, { deafened: true }, { inVoice: false }, { savedVolume: 0 }]) {
    const { app, played } = await client(opts);
    app._bazaarHearSound(sound);
    assert.deepEqual(played, [], JSON.stringify(opts));
  }
  const { app, played } = await client();
  app._bazaarHearSound({ ...sound, code: 'ffff0000' });
  assert.deepEqual(played, [], 'a different call');
});

test('Mute sounds on one person silences only their sounds, whatever your levels', async () => {
  const { app, played } = await client({ prefs: { soundboard_muted_users: '[7]', soundboard_levels: '{}' } });
  app._bazaarHearSound({ code: 'abcd1234', userId: 7, name: 'Boom', url: '/uploads/boom.mp3' });
  assert.deepEqual(played, []);
  app._bazaarHearSound({ code: 'abcd1234', userId: 8, name: 'Boom', url: '/uploads/boom.mp3' });
  assert.equal(played.length, 1, 'someone else still is heard');
  assert.equal(app._bazaarToggleSoundMutedUser(7), false);
  assert.equal(app._bazaarToggleSoundMutedUser(9), true);
  assert.equal(app._userPrefs.soundboard_muted_users, '[9]');
});

test('the right-click voice menu offers Mute sounds next to Mute and Deafen', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/js/modules/app-users.js'), 'utf8');
  assert.match(src, /data-action="deafen-user">[^\n]*\n\s*<button class="voice-user-menu-action \$\{soundsMuted \? 'active' : ''\}" data-action="mute-sounds">/);
  assert.match(src, /btn\.dataset\.action === 'mute-sounds'\) \{[\s\S]{0,120}this\._bazaarToggleSoundMutedUser\(userId\)/);
  const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/locales/en.json'), 'utf8')).bazaar_sound_levels;
  assert.equal(en.mute_sounds, 'Mute sounds');
  assert.match(fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8'), /app-users\.js\?v=4\.27\.52-bazaar-\d+'/);
});

test('in a call, playing sends the name; the ▶ preview stays local', async () => {
  const { app, played, emitted } = await client();
  app._playSoundFile('/uploads/boom.mp3');
  assert.deepEqual(emitted, [['bazaar-soundboard-play', { code: 'abcd1234', name: 'Boom' }]]);
  assert.equal(played.length, 1, 'the player hears it once the server agrees');

  const second = await client();
  second.app._playSoundFile('/uploads/boom.mp3', { local: true });
  assert.deepEqual(second.emitted, []);
  assert.equal(second.played.length, 1);

  const muted = await client({ prefs: { soundboard_mute_all: '1' } });
  muted.app._playSoundFile('/uploads/boom.mp3');
  assert.equal(muted.emitted.length, 1, 'the others still hear it');
  assert.deepEqual(muted.played, [], 'but you do not');

  const mixed = await client({ prefs: { soundboard_levels: '{"Boom":50}' } });
  mixed.app._reply = { ok: true, name: 'Boom', url: '/uploads/boom.mp3', mix: true };
  mixed.app._playSoundFile('/uploads/boom.mp3');
  assert.deepEqual(mixed.played, [['mix', '/uploads/boom.mp3', +(0.7 * 0.8).toFixed(4)], ['/uploads/boom.mp3', +(0.7 * 0.8 * 0.5 * 0.5).toFixed(4)]],
    'a call with an Android or old Haven: into the mic at the sound\'s own level, and for you at yours');

  const refused = await client();
  refused.app._reply = { error: 'too fast' };
  refused.app._playSoundFile('/uploads/boom.mp3');
  assert.deepEqual(refused.played, []);
  assert.deepEqual(refused.toasts, ['bazaar_sound_levels.too_fast']);
});

test('saving your level keeps only sounds below 100', async () => {
  const { app, emitted } = await client({ prefs: { soundboard_levels: '{"Boom":50}' } });
  app._bazaarSaveMySoundLevel('AOL - Message', 30);
  app._bazaarSaveMySoundLevel('Boom', 100);
  assert.deepEqual(emitted.at(-1), ['set-preference', { key: 'soundboard_levels', value: '{"AOL - Message":30}' }]);
  app._bazaarSetSoundsMuted(true);
  assert.deepEqual(emitted.at(-1), ['set-preference', { key: 'soundboard_mute_all', value: '1' }]);
  assert.equal(app._bazaarSoundsMuted(), true);
});
