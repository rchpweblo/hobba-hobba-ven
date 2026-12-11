'use strict';

// Bizarre Bazaar fork: Game Servers' socket side (see src/bazaarGameServers.js).

const gs = require('../bazaarGameServers');

module.exports = function register(socket, ctx) {
  const { db } = ctx;
  const me = () => socket.user;
  const reply = (cb, fn) => {
    if (typeof cb !== 'function') return;
    Promise.resolve().then(fn).then(cb, (err) => {
      console.warn('[game servers]', err.message);
      cb({ error: 'failed' });
    });
  };

  socket.on('bazaar-game-servers-list', (_data, cb) => reply(cb, () => ({
    servers: gs.listFor(db, me()),
    canManage: !!me().isAdmin,
    games: Object.entries(gs.games).map(([id, g]) => ({ id, label: g.label })),
  })));
  socket.on('bazaar-game-server-test', (data, cb) => reply(cb, () => gs.test(db, me(), data)));
  socket.on('bazaar-game-server-save', (data, cb) => reply(cb, () => gs.save(db, me(), data)));
  socket.on('bazaar-game-server-delete', (data, cb) => reply(cb, () => gs.remove(db, me(), data && data.id)));
  socket.on('bazaar-game-server-move', (data, cb) => reply(cb, () => gs.move(db, me(), data && data.id, Number(data && data.dir))));
};
