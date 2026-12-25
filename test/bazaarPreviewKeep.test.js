'use strict';

// Bizarre Bazaar fork: blank previews and stand-ins are not kept for days
// (src/bazaarPreviewKeep.js, src/routes/link-preview.js).
//
//   node --test test/bazaarPreviewKeep.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bz-keep-'));
process.env.HAVEN_DATA_DIR = DIR;
process.env.ALLOW_PRIVATE_PREVIEWS = 'true';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'preview-keep-test-secret-0123456789';

const { worthKeeping, cacheHeader } = require('../src/bazaarPreviewKeep');

test('a blank or a stand-in for a site with its own handler is not worth keeping', () => {
  const blank = { title: null, description: null, image: null, siteName: 'a.test', url: 'https://a.test/' };
  assert.equal(worthKeeping('https://a.test/', blank), false);
  assert.equal(cacheHeader('https://a.test/', blank), 'private, max-age=120');
  assert.equal(worthKeeping('https://a.test/', { ...blank, title: 'A' }), true);
  assert.equal(cacheHeader('https://a.test/', { ...blank, title: 'A' }), 'private, max-age=86400');
  for (const url of ['https://klipy.com/gifs/cat', 'https://x.com/a/status/12', 'https://bsky.app/profile/a/post/b']) {
    assert.equal(worthKeeping(url, { title: 'Just a moment...' }), false, url);
    assert.equal(worthKeeping(url, { title: 'Real', kind: 'gif' }), true, url);
  }
  assert.equal(worthKeeping('https://x.com/about', { title: 'About X' }), true, 'not a post');
});

test('the route asks a blank page again after two minutes, and keeps a real one', async (t) => {
  const stub = (file, exports) => { const id = require.resolve(file); require.cache[id] = { id, filename: id, loaded: true, exports }; };
  stub('../src/auth', { verifyToken: () => ({ id: 1 }) });
  stub('../src/automod', { previewAllowed: () => true });
  const hits = {};
  const site = http.createServer((req, res) => {
    hits[req.url] = (hits[req.url] || 0) + 1;
    res.setHeader('Content-Type', req.url === '/file' ? 'application/pdf' : 'text/html');
    res.end(req.url === '/real' ? '<title>Real page</title>' : '<p>nothing here</p>');
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const real = Date.now;
  t.after(() => { Date.now = real; site.close(); fs.rmSync(DIR, { recursive: true, force: true }); });
  // The route's clean-up timers must not keep this test running.
  const every = global.setInterval;
  global.setInterval = (...a) => every(...a).unref();
  t.after(() => { global.setInterval = every; });
  let handler;
  require('../src/routes/link-preview')({ app: { set: () => {}, use: () => {}, post: () => {}, get: (p, ...f) => { if (p === '/api/link-preview') handler = f.at(-1); } } });
  const ask = async (p) => {
    const out = { headers: {} };
    const res = {
      statusCode: 200,
      status(c) { this.statusCode = c; return this; },
      set(k, v) { out.headers[k] = v; return this; },
      json(b) { out.status = this.statusCode; out.body = b; return this; },
    };
    const url = `http://127.0.0.1:${site.address().port}${p}`;
    await handler({ headers: { authorization: 'Bearer x' }, query: { url, shared: '1' }, ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' } }, res);
    return out;
  };
  for (const p of ['/blank', '/file', '/real']) {
    const first = await ask(p);
    assert.equal(first.status, 200, p);
    assert.equal(first.headers['Cache-Control'], p === '/real' ? 'private, max-age=86400' : 'private, max-age=120', p);
    const again = await ask(p);
    assert.equal(again.headers['Cache-Control'], first.headers['Cache-Control'], `${p} from memory`);
    assert.equal(hits[p], 1, `${p} comes from memory`);
  }
  Date.now = () => real() + 3 * 60 * 1000;
  for (const p of ['/blank', '/file', '/real']) await ask(p);
  assert.deepEqual(hits, { '/blank': 2, '/file': 2, '/real': 1 });
  Date.now = () => real() + 60 * 60 * 1000;
  assert.equal((await ask('/real')).body.title, 'Real page');
  assert.equal(hits['/real'], 1, 'a real preview comes from disk after the memory copy is gone');
});
