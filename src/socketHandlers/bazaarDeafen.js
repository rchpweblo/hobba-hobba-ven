'use strict';

// Bizarre Bazaar fork: Deafen for one person (right-click them in a call):
// they can't hear you. Haven only swapped a silent track into the direct
// connection to them, and in a call that goes through the voice relay there
// is no such connection, so it did nothing.
//
// Each socket keeps the ids of the people its user has deafened, in
// socket.bazaarDeafened. The page sends the whole list when it changes and
// with every voice-join and voice-rejoin, which come before relay:join, so a
// reconnect never lets a moment of audio through. The relay
// (src/voiceRelay/mediasoup.js) is handed that set, and the soundboard reads it
// (bazaarSoundboard.js).
//
// Registered after voice.js, so a voice-rejoin has already moved the call to
// this socket: the relay session outlives a dropped connection, and must get
// the new socket's set in place of the old one's.

const MAX_DEAFENED = 500;

// Whole positive ids, once each, never your own.
function cleanIds(list, selfId) {
  const ids = new Set();
  for (const id of list) {
    if (ids.size >= MAX_DEAFENED) break;
    if (Number.isInteger(id) && id > 0 && id !== selfId) ids.add(id);
  }
  return ids;
}

module.exports = function register(socket, ctx) {
  const { voiceUsers, voiceRelay } = ctx.state;
  const deafened = socket.bazaarDeafened = new Set();

  // A client without this (the Android app) sends no list: nothing changes.
  const take = (data) => {
    if (!socket.user || !Array.isArray(data?.deafened)) return false;
    const ids = cleanIds(data.deafened, socket.user.id);
    deafened.clear();
    for (const id of ids) deafened.add(id);
    return true;
  };

  const apply = () => {
    for (const [code, room] of voiceUsers) {
      if (room.get(socket.user.id)?.socketId !== socket.id || voiceRelay?.currentKind(code) !== 'relay') continue;
      voiceRelay.applyDeafened(code, `u${socket.user.id}`, deafened)
        .catch((err) => console.warn('[Relay] could not apply a deafen:', err.message));
    }
  };

  for (const event of ['bazaar-deafen', 'voice-join', 'voice-rejoin']) {
    socket.on(event, (data) => { if (take(data)) apply(); });
  }
};

module.exports.cleanIds = cleanIds;
