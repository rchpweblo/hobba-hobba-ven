'use strict';

// Bizarre Bazaar fork: "Mark as Read" and "Mark everything as read" also
// read the threads and forum posts you follow (src/bazaarUnreadMarks.js
// markThreadsRead). Every device of yours is told, so the 🧵 / 💬 marks and
// thread mentions clear there too (public/js/modules/app-bazaar-unread-marks.js).

const { markThreadsRead } = require('../bazaarUnreadMarks');

module.exports = function register(socket, ctx) {
  const { db, io } = ctx;
  socket.on('bazaar-mark-threads-read', (data, cb) => {
    const done = typeof cb === 'function' ? cb : () => {};
    const user = socket.user;
    if (!user || !data || typeof data !== 'object') return done({ error: 'bad request' });
    const all = data.all === true;
    const code = all ? null : (typeof data.code === 'string' ? data.code.trim() : '');
    if (!all && !code) return done({ error: 'bad request' });
    try {
      const codes = markThreadsRead(db, user.id, { code, isAdmin: !!user.isAdmin });
      if (all || codes.length) {
        const note = { codes: all ? null : codes };
        for (const [, s] of io.sockets.sockets) {
          if (s.user && s.user.id === user.id) s.emit('bazaar-threads-read', note);
        }
      }
      done({ ok: true, codes });
    } catch (err) {
      console.error('[mark threads read]', err.message);
      done({ error: 'failed' });
    }
  });
};
