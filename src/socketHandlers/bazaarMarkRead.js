'use strict';

// Bizarre Bazaar fork: "Mark as Read" and "Mark everything as read" also
// read the threads and forum posts you follow (src/bazaarUnreadMarks.js
// markThreadsRead). Every device of yours is told, so the 🧵 / 💬 marks and
// thread mentions clear there too (public/js/modules/app-bazaar-unread-marks.js),
// and so do the orange new thread / post badges (src/bazaarNewItems.js).

const { markThreadsRead } = require('../bazaarUnreadMarks');
const { markNewsSeen } = require('../bazaarNewItems');

// Every socket of this person.
function tellUser(io, userId, event, payload) {
  for (const [, s] of io.sockets.sockets) {
    if (s.user && s.user.id === userId) s.emit(event, payload);
  }
}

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
      // The orange new thread / post badges go too.
      markNewsSeen(db, user.id, all ? require('../bazaarNewItems').myChannelCodes(db, user.id) : [code], undefined, { isAdmin: !!user.isAdmin });
      if (all || codes.length) tellUser(io, user.id, 'bazaar-threads-read', { codes: all ? null : codes });
      done({ ok: true, codes });
    } catch (err) {
      console.error('[mark threads read]', err.message);
      done({ error: 'failed' });
    }
  });

  // The list of new things was opened: a forum (its posts) or a channel's
  // Threads list. Clears the orange badge here and on every device.
  socket.on('bazaar-news-seen', (data, cb) => {
    const done = typeof cb === 'function' ? cb : () => {};
    const user = socket.user;
    const code = data && typeof data.code === 'string' ? data.code.trim() : '';
    const kind = data && data.kind;
    if (!user || !code || (kind !== 'thread' && kind !== 'post')) return done({ error: 'bad request' });
    try {
      const codes = markNewsSeen(db, user.id, [code], [kind], { isAdmin: !!user.isAdmin });
      if (codes.length) tellUser(io, user.id, 'bazaar-news-seen', { code: codes[0], kind });
      done({ ok: true });
    } catch (err) {
      console.error('[news seen]', err.message);
      done({ error: 'failed' });
    }
  });
};
