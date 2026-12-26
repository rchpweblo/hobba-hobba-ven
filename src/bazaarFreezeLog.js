'use strict';

// Bizarre Bazaar fork: says what held Haven up.
//
// Haven's lag monitor (server.js) looked every two seconds, so it missed
// shorter freezes, under-reported long ones and never knew the cause. Here
// every database call and every socket event is timed, and the slowest since
// the last look goes in the same line of the crash log. So is file work that
// makes the whole server wait for the disk. Only the name of the event, the
// text of the query, and the kind of file work with its folder's name are
// kept: never values, a message, a file's name or a person.

const fs = require('node:fs');
const path = require('node:path');
const { monitorEventLoopDelay } = require('node:perf_hooks');

const NOTE_MS = 100; // shorter work is not worth remembering
let slowest = { sql: null, event: null, file: null };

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
// iterate() hands out one row at a time, so its work is done while the caller
// loops: timed from the first row to the end of the loop.
function timedIterate(iterate) {
  return function (...args) {
    const rows = iterate.apply(this, args);
    let from = null;
    const done = () => { if (from !== null) note('sql', performance.now() - from, this.source); from = null; };
    return {
      next: () => { from ??= performance.now(); const r = rows.next(); if (r.done) done(); return r; },
      return: (value) => { done(); return rows.return ? rows.return(value) : { done: true, value }; },
      [Symbol.iterator]() { return this; },
    };
  };
}

/** Times get, all, run and iterate of every statement of this database. */
function watchDatabase(db) {
  if (!db || db.kind !== 'sqlite') return false;
  const proto = Object.getPrototypeOf(db.prepare('SELECT 1'));
  if (patched.has(proto)) return true;
  for (const name of ['get', 'all', 'run']) proto[name] = timed('sql', stmt => stmt.source, proto[name]);
  proto.iterate = timedIterate(proto.iterate);
  patched.add(proto);
  return true;
}

// Calls that wait for the disk. Those given a file say which folder it is in.
const FILE_CALLS = ['openSync', 'readSync', 'writeSync', 'closeSync', 'fsyncSync', 'readFileSync', 'writeFileSync', 'appendFileSync',
  'renameSync', 'unlinkSync', 'mkdirSync', 'rmSync', 'rmdirSync', 'statSync', 'lstatSync', 'readdirSync', 'copyFileSync', 'utimesSync', 'existsSync', 'accessSync'];
const folderOf = (p) => (typeof p === 'string' ? ` in ${path.basename(path.dirname(p)) || path.sep}` : '');
/** Times the waiting file calls of this fs module. */
function watchFiles(on = fs) {
  if (patched.has(on)) return;
  patched.add(on);
  for (const name of FILE_CALLS) {
    const call = on[name];
    on[name] = function (...args) {
      const from = performance.now();
      try { return call.apply(this, args); } finally {
        const ms = performance.now() - from;
        if (ms >= NOTE_MS) note('file', ms, name + folderOf(args[0]));
      }
    };
  }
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
  const { event, sql, file } = slowest;
  slowest = { sql: null, event: null, file: null };
  return [
    event && `event ${event.what} took ${Math.round(event.ms)}ms`,
    file && `file work (${file.what}) took ${Math.round(file.ms)}ms`,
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

module.exports = { watchDatabase, watchFiles, watchSocket, watchLoop, takeCause };
