'use strict';

/**
 * Voice Kick works from outside the call (release 84). The button did nothing
 * unless the moderator had joined the same call.
 *
 *   node --test test/bazaarVoiceKick.integration.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness, wait } = require('./socketServerHarness');

const h = createHarness(3431, 'bazaar-voice-kick');

test.before(() => h.start());
test.after(() => h.stop());

test('a moderator who is not in the call can kick from it, others cannot', async () => {
  const admin = await h.register('admin');
  const bob = await h.register('bob');
  const cid = await h.register('cid');
  const A = await h.connect(admin.token);
  const B = await h.connect(bob.token);
  const C = await h.connect(cid.token);

  const created = h.next(A, 'channels-list', (chs) => Array.isArray(chs) && chs.some((c) => c.name === 'ops'));
  A.emit('create-channel', { name: 'ops' });
  const { code } = (await created).find((c) => c.name === 'ops');
  for (const S of [B, C]) S.emit('join-channel', { code });
  await wait(300);

  const roster = async (S) => {
    const got = h.next(S, 'voice-users-update', (d) => d && d.channelCode === code);
    S.emit('request-voice-users', { code });
    return (await got).users.map((u) => u.id);
  };
  const joinCall = async (S) => {
    const inVoice = h.next(S, 'voice-existing-users', (d) => d && d.channelCode === code);
    S.emit('voice-join', { code });
    assert.ok(await inVoice, 'joined the call');
  };
  const kick = async (S, userId) => {
    const answer = h.next(S, 'error-msg', () => true);
    S.emit('voice-kick', { code, userId });
    return answer;
  };

  // Alone in the call: the kick empties it.
  await joinCall(B);
  const kicked = h.next(B, 'voice-kicked', (d) => d && d.channelCode === code);
  assert.match(await kick(A, bob.id), /^Kicked/);
  assert.equal((await kicked).kickedBy, 'admin', 'bob is told who did it');
  assert.deepEqual(await roster(A), []);

  // With someone else in the call, who stays.
  await joinCall(B);
  await joinCall(C);
  const left = h.next(C, 'voice-user-left', (d) => d && d.user.id === bob.id);
  assert.match(await kick(A, bob.id), /^Kicked/);
  assert.ok(await left, 'the others hear that bob left');
  assert.deepEqual(await roster(A), [cid.id]);

  // A member without the permission is told so, and nobody leaves.
  assert.match(await kick(B, cid.id), /permission/);
  assert.deepEqual(await roster(A), [cid.id]);

  // Someone outside the channel can't reach its call.
  const dee = await h.register('dee');
  const D = await h.connect(dee.token);
  await wait(200);
  D.emit('leave-channel', { code });
  await wait(200);
  assert.match(await kick(D, cid.id), /one of your channels|permission/);
  assert.deepEqual(await roster(A), [cid.id]);

  // Someone who has already left.
  assert.match(await kick(A, bob.id), /not in voice/);
});
