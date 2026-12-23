'use strict';

// Bizarre Bazaar fork: slow reads run in a thread of their own.
//
// SQLite answers on the thread that asks. A message search over a million
// messages takes one to two seconds (has:image, mentions:me), and for that
// long nobody's messages, calls or clicks went through. Here a second thread
// with its own read-only connection does those reads while Haven goes on.
//
// Only for reads that change nothing and carry no secrets into logs. With a
// database this cannot open a second time (in memory, PostgreSQL), or when the
// thread fails, the read runs where it used to, on the main thread.

const path = require('node:path');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

if (!isMainThread && workerData && workerData.bazaarReadThread) serve(workerData.file);

function serve(file) {
  const Database = require('better-sqlite3');
  const { registerMentionFunction } = require('./bazaarUnreadMarks');
  const db = new Database(file, { readonly: true, fileMustExist: true });
  // A small cache: SQLite's heap limit (src/db/sqlite.js) counts for the whole
  // program, this connection included.
  db.pragma('busy_timeout = 5000');
  db.pragma('cache_size = -4000');
  db.pragma('mmap_size = 33554432');
  db.pragma('temp_store = MEMORY');
  registerMentionFunction(db);
  parentPort.on('message', ({ id, reads }) => {
    try {
      parentPort.postMessage({ id, rows: reads.map(([sql, params]) => db.prepare(sql).all(...params)) });
    } catch (err) {
      parentPort.postMessage({ id, error: err.message, code: err.code || '' });
    }
  });
}

/** The reads of one database: `all([[sql, params], ...])` gives their rows. */
function createReadThread(db, { log = console.warn } = {}) {
  const usable = db.kind === 'sqlite' && db.name && !db.memory;
  let worker = null, busy = null, seq = 0, failures = 0;
  const waiting = [];

  const here = (reads) => reads.map(([sql, params]) => db.prepare(sql).all(...params));
  const settleHere = (job) => { try { job.resolve(here(job.reads)); } catch (err) { job.reject(err); } };

  // The thread is gone: what it was doing is read here instead. After three
  // failures in a row it is not started again.
  function gone(which, err) {
    if (which !== worker) return;
    worker = null;
    failures++;
    log('[read-thread] stopped, reading on the main thread instead:', err && err.message);
    const job = busy;
    busy = null;
    if (job) settleHere(job);
    next();
  }

  function start() {
    const w = new Worker(__filename, { workerData: { bazaarReadThread: true, file: path.resolve(db.name) } });
    w.unref(); // never keeps Haven from stopping
    w.on('message', (m) => {
      if (!busy || m.id !== busy.id) return;
      const job = busy;
      busy = null;
      failures = 0;
      if (m.error) job.reject(Object.assign(new Error(m.error), { code: m.code }));
      else job.resolve(m.rows);
      next();
    });
    w.on('error', (err) => gone(w, err));
    w.on('exit', (code) => gone(w, new Error(`exit code ${code}`)));
    return w;
  }

  function next() {
    while (!busy && waiting.length) {
      const job = waiting.shift();
      if (failures >= 3) { settleHere(job); continue; }
      try {
        worker ||= start();
        busy = job;
        worker.postMessage({ id: job.id, reads: job.reads });
      } catch (err) {
        busy = null;
        failures++;
        log('[read-thread] could not start:', err.message);
        settleHere(job);
      }
    }
  }

  return {
    /**
     * Runs the reads one after another and resolves with their rows. `key`:
     * a newer request with the same key replaces one still waiting its turn,
     * which then resolves with null (someone typing a longer search).
     */
    all(reads, { key = null } = {}) {
      if (!usable) return new Promise((resolve, reject) => settleHere({ reads, resolve, reject }));
      return new Promise((resolve, reject) => {
        if (key !== null) {
          const i = waiting.findIndex(j => j.key === key);
          if (i >= 0) waiting.splice(i, 1)[0].resolve(null);
        }
        waiting.push({ id: ++seq, key, reads, resolve, reject });
        next();
      });
    },
    get threadId() { return worker ? worker.threadId : null; },
    /** Ends the thread; the next read starts a new one. */
    async stop() {
      const w = worker;
      worker = null;
      if (w) await w.terminate();
      if (busy) { const job = busy; busy = null; job.resolve(null); }
    },
  };
}

// One thread for each open database, started by its first read.
const threads = new WeakMap();
function readThread(db) {
  let t = threads.get(db);
  if (!t) threads.set(db, t = createReadThread(db));
  return t;
}

module.exports = { createReadThread, readThread };
