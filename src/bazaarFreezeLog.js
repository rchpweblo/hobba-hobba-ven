'use strict';

// Bizarre Bazaar fork: says what held Haven up.
//
// Haven's lag monitor (server.js) looked every two seconds, so it missed
// shorter freezes, under-reported long ones and never knew the cause. Here
// every database call and every socket event is timed, and the slowest since
// the last look goes in the same line of the crash log. Only the name of the
// event and the text of the query are kept: never its values, a message or a
// person.

const { monitorEventLoopDelay } = require('node:perf_hooks');

const NOTE_MS = 100; // shorter work is not worth remembering
let slowest = { sql: null, event: null };

function note(kind, ms, what) {
  if (ms >= NOTE_MS && (!slowest[kind] || ms > slowest[kind].ms)) slowest[kind] = { ms, what };
}

function timed(kind, what, fn) {
  return function (...args) {
    const from = performance.now();
    try { return fn.apply(this, args); } finally { note(kind, performance.now() - from, typeof what === 'function' ? what(this) : what); }
  };
}

const patched = new WeakSet();
/** Times get, all and run of every statement of this database. */
function watchDatabase(db) {
  if (!db || db.kind !== 'sqlite') return false;
  const proto = Object.getPrototypeOf(db.prepare('SELECT 1'));
  if (patched.has(proto)) return true;
  for (const name of ['get', 'all', 'run']) proto[name] = timed('sql', stmt => stmt.source, proto[name]);
  patched.add(proto);
  return true;
}

/** Times what this socket's handlers do before they first wait for something. */
function watchSocket(socket) {
  const on = socket.on;
  socket.on = function (event, handler) {
    return on.call(this, event, typeof handler === 'function' ? timed('event', String(event).slice(0, 60), handler) : handler);
  };
}

const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 300);

/** What was slowest since the last call, as text ('' when nothing was). */
function takeCause() {
  const { event, sql } = slowest;
  slowest = { sql: null, event: null };
  return [
    event && `event ${event.what} took ${Math.round(event.ms)}ms`,
    sql && `a query took ${Math.round(sql.ms)}ms: ${oneLine(sql.what)}`,
  ].filter(Boolean).join('; ');
}

/** Calls report(ms, cause) after any pause longer than `over`. */
function watchLoop(report, { every = 2000, over = 500 } = {}) {
  const delay = monitorEventLoopDelay({ resolution: 50 });
  delay.enable();
  return setInterval(() => {
    const ms = Math.round(delay.max / 1e6);
    delay.reset();
    const cause = takeCause();
    if (ms > over) report(ms, cause);
  }, every).unref();
}

module.exports = { watchDatabase, watchSocket, watchLoop, takeCause };
