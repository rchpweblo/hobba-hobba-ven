'use strict';

// Bizarre Bazaar fork: play a soundboard sound in your call. The others get
// the sound's name and file and play it themselves, each at their own level
// (src/bazaarSoundboard.js, public/js/modules/app-bazaar-sound-levels.js).
//
// Haven pages that do this say so ('bazaar-soundboard-hello'). The Android
// app has its own voice client, and a page loaded before this release can't
// either, so when anyone in the call hasn't said so the player is told to mix
// the sound into their microphone the old way (mix: true) and nobody is sent
// it: everyone hears it, once, without their own levels.

const { resolveSound, createPlayLimiter } = require('../bazaarSoundboard');

const allowPlay = createPlayLimiter();

module.exports = function register(socket, ctx) {
  const { db, io, state } = ctx;
  const { voiceUsers } = state;

  socket.on('bazaar-soundboard-hello', () => { socket.bazaarSoundboard = true; });

  // Someone else in the call whose Haven can't play sounds by name.
  const someoneCannot = (room) => {
    for (const member of room.values()) {
      if (member.id === socket.user.id) continue;
      const s = member.socketId && io.sockets.sockets.get(member.socketId);
      if (s && !s.bazaarSoundboard) return true;
    }
    return false;
  };

  socket.on('bazaar-soundboard-play', (data, cb) => {
    const done = typeof cb === 'function' ? cb : () => {};
    const user = socket.user;
    if (!user || !data || typeof data !== 'object') return done({ error: 'bad request' });
    const code = typeof data.code === 'string' ? data.code.trim() : '';
    if (!/^[a-f0-9]{8}$/i.test(code)) return done({ error: 'bad request' });
    const room = voiceUsers.get(code);
    if (!room || !room.has(user.id)) return done({ error: 'not in call' });
    try {
      const ch = db.prepare('SELECT soundboard_enabled FROM channels WHERE code = ?').get(code);
      if (ch && ch.soundboard_enabled === 0) return done({ error: 'soundboard off' });
      const sound = resolveSound(db, data.name);
      if (!sound) return done({ error: 'no such sound' });
      if (!allowPlay(user.id)) return done({ error: 'too fast' });
      if (someoneCannot(room)) return done({ ok: true, name: sound.name, url: sound.url, mix: true });
      // People the player has deafened hear nothing from them (bazaarDeafen.js).
      const deafened = [...room.values()].filter((m) => m.socketId && socket.bazaarDeafened?.has(m.id)).map((m) => m.socketId);
      socket.to(`voice:${code}`).except(deafened).emit('bazaar-soundboard-play', { code, userId: user.id, name: sound.name, url: sound.url });
      done({ ok: true, name: sound.name, url: sound.url });
    } catch (err) {
      console.error('[soundboard] could not play a sound:', err.message);
      done({ error: 'failed' });
    }
  });
};
