'use strict';

// Bizarre Bazaar fork: quote tweets, GIF pages, and Discord file links signed
// again (src/bazaarTweetQuote.js, src/bazaarDiscordLinks.js,
// public/js/modules/app-bazaar-link-embeds.js).
//
//   node --test test/bazaarLinkEmbeds.test.js

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const { fromFx } = require('../src/bazaarTweetQuote');
const links = require('../src/bazaarDiscordLinks');

// ── Quote tweets ─────────────────────────────────────────────

test('a quoted post with a video keeps its author, text, video and still', () => {
  const q = fromFx({
    url: 'https://x.com/HQNewsNow/status/1',
    text: 'Mitch McConnell sounds completely incoherent',
    author: { name: 'HQ News', screen_name: 'HQNewsNow', avatar_url: 'https://pbs.twimg.com/a.jpg' },
    media: { videos: [{ url: 'https://video.twimg.com/v.mp4?tag=12', thumbnail_url: 'https://pbs.twimg.com/t.jpg', type: 'video' }], photos: [] },
  });
  assert.deepEqual(q, {
    author: 'HQ News', handle: '@HQNewsNow', avatar: 'https://pbs.twimg.com/a.jpg',
    text: 'Mitch McConnell sounds completely incoherent', url: 'https://x.com/HQNewsNow/status/1',
    video: 'https://video.twimg.com/v.mp4?tag=12', videoType: 'video/mp4',
    image: 'https://pbs.twimg.com/t.jpg', images: undefined,
  });
});

test('a quoted post with pictures: one is the image, two or more a gallery', () => {
  const one = fromFx({ text: 'x', author: { screen_name: 'a' }, media: { photos: [{ url: 'https://pbs.twimg.com/1.jpg' }] } });
  assert.equal(one.image, 'https://pbs.twimg.com/1.jpg');
  assert.equal(one.images, undefined);
  const many = fromFx({ text: 'x', author: { screen_name: 'a' }, media: { photos: [1, 2, 3, 4, 5].map(n => ({ url: `https://pbs.twimg.com/${n}.jpg` })) } });
  assert.equal(many.image, null);
  assert.equal(many.images.length, 4);
});

test('nothing quoted, or nothing worth showing, gives no quote; only https links are kept', () => {
  assert.equal(fromFx(undefined), null);
  assert.equal(fromFx({}), null);
  const q = fromFx({ text: 'hi', author: { avatar_url: 'javascript:alert(1)' }, url: 'http://x.com/a', media: { photos: [{ url: 'data:image/png;base64,AA' }] } });
  assert.equal(q.avatar, null);
  assert.equal(q.url, null);
  assert.equal(q.image, null);
});

test('the X preview sends the quote, and keeps its own picture rather than the page picture', () => {
  const src = read('src/routes/link-preview.js');
  assert.match(src, /quote: require\('\.\.\/bazaarTweetQuote'\)\.fromFx\(tw\.quote\) \|\| undefined,/);
  assert.match(src, /\} else if \(data\.kind !== 'gif' && !\(data\.kind === 'twitter' && \(data\.image \|\| data\.quote\)\)\) \{/);
});

// ── The client ───────────────────────────────────────────────

function client() {
  const added = [];
  const el = () => ({ dataset: {}, className: '', innerHTML: '', classList: { add() {} } });
  const document = {
    getElementById: (id) => added.find((s) => s.id === id) || null,
    createElement: () => el(),
    head: { appendChild: (s) => added.push(s) },
  };
  const context = vm.createContext({ module: { exports: {} }, document });
  vm.runInContext(read('public/js/modules/app-bazaar-link-embeds.js').replace(/^export default/m, 'module.exports ='), context);
  const app = Object.assign(Object.create(null), context.module.exports, {
    _escapeHtml: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    _proxyMediaUrl: (u) => `/api/media-proxy?url=${encodeURIComponent(u)}`,
    _imgSrcAttr(u) { return `src="${this._escapeHtml(this._proxyMediaUrl(u))}"`; },
  });
  return { app, added };
}

test('a Tenor, GIPHY or KLIPY page shows its GIF; other links do not', () => {
  const { app } = client();
  const data = { title: 'Bear', image: 'https://media1.tenor.com/m/W_ZP/bear.gif', video: 'https://media.tenor.com/x.mp4' };
  assert.equal(app._bzGifImage('https://tenor.com/view/animal-vs-human-animal-attack-bear-gif-14527012', data), data.image);
  assert.equal(app._bzGifImage('https://tenor.com/en-GB/view/bear-gif-1', data), data.image);
  assert.equal(app._bzGifImage('https://giphy.com/gifs/cat-abc123', data), data.image);
  assert.equal(app._bzGifImage('https://klipy.com/gifs/cat-farting', data), data.image);
  assert.equal(app._bzGifImage('https://tenor.com/search/bear', data), null);
  assert.equal(app._bzGifImage('https://example.com/view/x', data), null);
  assert.equal(app._bzGifImage('https://tenor.com/view/x', { image: 'http://insecure/x.gif' }), null);
  const box = app._bzGifEmbed('https://tenor.com/view/x', data.image);
  assert.equal(box.className, 'link-preview link-preview--gif');
  assert.equal(box.dataset.url, 'https://tenor.com/view/x');
  assert.match(box.innerHTML, /^<img src="\/api\/media-proxy\?url=https%3A%2F%2Fmedia1\.tenor\.com[^"]*" class="chat-image" alt="GIF" loading="lazy">$/);
});

test('the quote box: author, escaped text, and a video that waits for play', () => {
  const { app } = client();
  const html = app._bzQuoteHtml({
    author: 'A <b>', handle: '@a', avatar: 'https://pbs.twimg.com/a.jpg', text: 'hi <script>',
    url: 'https://x.com/a/status/1', video: 'https://video.twimg.com/v.mp4', videoType: 'video/mp4', image: 'https://pbs.twimg.com/t.jpg',
  });
  assert.match(html, /^<div class="lp-quote"><a class="lp-quote-head" href="https:\/\/x\.com\/a\/status\/1"/);
  assert.match(html, /<span class="lp-author-name">A &lt;b&gt;<\/span><span class="lp-handle">@a<\/span>/);
  assert.match(html, /<div class="lp-quote-text">hi &lt;script&gt;<\/div>/);
  assert.match(html, /<video class="lp-video" controls preload="none" playsinline poster="\/api\/media-proxy\?url=[^"]+"><source src="https:\/\/video\.twimg\.com\/v\.mp4" type="video\/mp4"><\/video><\/div>$/);
  const pics = app._bzQuoteHtml({ text: 't', images: ['https://p/1.jpg', 'https://p/2.jpg'] });
  assert.match(pics, /<div class="link-preview-gallery" data-count="2">/);
  assert.equal(app._bzQuoteHtml(null), '');
});

test('the client is wired: setup, the GIF branch and the quote in the card', () => {
  const { app, added } = client();
  app._bazaarSetupLinkEmbeds();
  app._bazaarSetupLinkEmbeds();
  assert.equal(added.length, 1);
  assert.match(added[0].textContent, /\.lp-quote \{/);
  const js = read('public/js/app.js');
  assert.match(js, /import BazaarLinkEmbedMethods from '\.\/modules\/app-bazaar-link-embeds\.js\?v=bazaar-\d+';/);
  assert.match(js, /this\._bazaarSetupLinkEmbeds\(\);/);
  assert.match(js, /^  BazaarLinkEmbedMethods,$/m);
  assert.match(js, /app-link-previews\.js\?v=[\d.]+-bazaar-\d+'/);
  const lp = read('public/js/modules/app-link-previews.js');
  assert.match(lp, /const bzGif = this\._bzGifImage\?\.\(url, data\);/);
  assert.match(lp, /\(data\.quote && this\._bzQuoteHtml \? this\._bzQuoteHtml\(data\.quote\) : ''\) \+/);
});

test('Copy Link on a picture copies the link as posted, never the proxy address', () => {
  const ctx = vm.createContext({ module: { exports: {} }, location: { href: 'https://chat.example/app', origin: 'https://chat.example' }, URL });
  vm.runInContext(read('public/js/modules/app-bazaar-link-embeds.js').replace(/^export default/m, 'module.exports ='), ctx);
  const app = ctx.module.exports;
  const link = (src, img) => app._bzImageLink(src, img);
  const box = { dataset: { url: 'https://tenor.com/view/bear-gif-1' } };
  const inGif = { closest: (sel) => (sel === '.link-preview[data-url]' ? box : null), dataset: { mpOrigin: 'https://media1.tenor.com/bear.gif' } };
  assert.equal(link('/api/media-proxy?url=x&mt=secret', inGif), 'https://tenor.com/view/bear-gif-1', 'a GIF drawn from a page link: the page link');
  const posted = { closest: () => null, dataset: { mpOrigin: 'https://i.imgur.com/a.png' } };
  assert.equal(link('/api/media-proxy?url=https%3A%2F%2Fi.imgur.com%2Fa.png&mt=secret', posted), 'https://i.imgur.com/a.png');
  assert.equal(link('/api/media-proxy?url=https%3A%2F%2Fi.imgur.com%2Fb.png&mt=secret', null), 'https://i.imgur.com/b.png', 'from the proxy address, without the token');
  assert.equal(link('/uploads/123-abc.png', { closest: () => null, dataset: {} }), 'https://chat.example/uploads/123-abc.png', 'an upload: its full address');
  assert.equal(link('blob:https://chat.example/1234', null), null, 'an encrypted DM picture: nothing to copy');
  assert.equal(link('/api/media-proxy?url=javascript%3Aalert(1)&mt=x', null), null);
});

test('the picture menu gets Copy Link, and a message that is only a GIF link hides the link', () => {
  const src = read('public/js/modules/app-bazaar-link-embeds.js');
  assert.match(src, /this\._showImageContextMenu = function \(e, src, opts = \{\}\) \{\s*show\.call\(this, e, src, opts\);\s*this\._bzAddCopyLink\(src, opts\.sourceImg \|\| opts\.viewImage \|\| null\);/);
  assert.match(src, /menu\.insertBefore\(btn, menu\.querySelector\('\[data-action="open"\]'\) \|\| null\);/, 'above Open in New Tab');
  assert.match(src, /ev\.stopPropagation\(\);/, 'the menu\'s own handler does not see the click');
  assert.match(src, /\.bz-embed-only-link \{ display: none; \}/);
  assert.match(src, /if \(!msgContent \|\| !link \|\| link\.closest\('\.spoiler'\)\) return;/, 'a spoilered link stays');
  assert.match(src, /if \(linksLeft\.length !== 1 \|\| rest\.querySelector\('img, video, audio, iframe'\)\) return;/, 'only when the link is all there is');
  assert.match(src, /addEventListener\('error', \(\) => link\.classList\.remove\('bz-embed-only-link'\), \{ once: true \}\)/, 'the link comes back if the GIF fails');
  assert.match(read('public/js/modules/app-link-previews.js'), /msgContent\.appendChild\(gifEl\);\s*this\._bzHideLinkOnlyText\?\.\(msgContent, link, gifEl\);/);
  // Right-clicking that GIF opens the picture menu, like any chat picture.
  assert.match(src, /class="chat-image" alt="GIF"/);
  const media = read('public/js/modules/app-media.js');
  assert.match(media, /<button data-action="open">🔗 \$\{t\('media_runtime\.image\.open_new_tab'\)\}<\/button>/);
});

// ── Discord file links ───────────────────────────────────────

const BARE = 'https://cdn.discordapp.com/attachments/1/2/evil_singer.gif';
const hex = (s) => Math.floor(s).toString(16);
const signedFor = (u, inS) => `${u}?ex=${hex(Date.now() / 1000 + inS)}&is=0&hm=abc`;

function fakeDb(token = 'tok.en.here') {
  return { prepare: () => ({ get: () => (token ? { value: token } : undefined) }) };
}

test('which links need signing: bare or stale Discord attachment links only', () => {
  assert.equal(links.needsSigning(BARE), true);
  assert.equal(links.needsSigning(signedFor(BARE, -60)), true, 'run out');
  assert.equal(links.needsSigning(signedFor(BARE, 3600)), false, 'still good');
  assert.equal(links.needsSigning('https://cdn.discordapp.com/stickers/1.png'), false);
  assert.equal(links.needsSigning('https://evil.example/attachments/1/2/x.gif'), false);
  assert.equal(links.needsSigning('http://cdn.discordapp.com/attachments/1/2/x.gif'), false);
});

test('links asked for together are signed in one call, then remembered', async () => {
  links._reset();
  const calls = [];
  const fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push({ url, auth: opts.headers.Authorization, n: body.attachment_urls.length });
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ refreshed_urls: body.attachment_urls.map(u => ({ original: u, refreshed: signedFor(u, 86400) })) }) };
  };
  const db = fakeDb();
  const other = 'https://media.discordapp.net/attachments/1/3/b.png';
  const [a, b, a2] = await Promise.all([links.signedLink(db, BARE, { fetchImpl }), links.signedLink(db, other, { fetchImpl }), links.signedLink(db, BARE, { fetchImpl })]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].n, 2, 'each link once');
  assert.match(calls[0].url, /\/attachments\/refresh-urls$/);
  assert.equal(calls[0].auth, 'Bot tok.en.here');
  assert.ok(a.startsWith(BARE + '?ex=') && a === a2);
  assert.ok(b.startsWith(other + '?ex='));
  assert.equal(await links.signedLink(db, BARE, { fetchImpl }), a, 'remembered');
  assert.equal(calls.length, 1);
  const good = signedFor(BARE, 3600);
  assert.equal(await links.signedLink(db, good, { fetchImpl }), good, 'a good link is used as it is');
  assert.equal(await links.signedLink(db, 'https://example.com/x.gif', { fetchImpl }), null);
});

test('no token, a refusal, or a rate limit leaves the link unsigned', async () => {
  links._reset();
  let calls = 0;
  const refuse = (status) => async () => { calls += 1; return { ok: false, status, headers: { get: () => '30' }, json: async () => ({}) }; };
  assert.equal(await links.signedLink(fakeDb(''), BARE, { fetchImpl: refuse(500) }), null);
  assert.equal(calls, 0, 'nothing sent without a token');
  const warn = console.warn; console.warn = () => {};
  try {
    assert.equal(await links.signedLink(fakeDb(), BARE, { fetchImpl: refuse(403) }), null);
    assert.equal(await links.signedLink(fakeDb(), BARE, { fetchImpl: refuse(429) }), null);
    const before = calls;
    assert.equal(await links.signedLink(fakeDb(), BARE, { fetchImpl: refuse(500) }), null);
    assert.equal(calls, before, 'waits out the rate limit');
  } finally { console.warn = warn; links._reset(); }
});

test('the media proxy and Ferry sign Discord links before fetching them', () => {
  const route = read('src/routes/link-preview.js');
  assert.match(route, /const bzLinks = require\('\.\.\/bazaarDiscordLinks'\);[\s\S]*?bzSigned = await bzLinks\.signedLink\(require\('\.\.\/database'\)\.getDb\(\), url\);/);
  assert.match(route, /mediaProxy\.fetchAndCache\(url, \{ allowPrivate: allowPrivatePreviews, fetchUrl: bzSigned && bzSigned !== url \? bzSigned : undefined \}\)/);
  assert.match(read('src/mediaProxy.js'), /const res = await safeGet\(options\.fetchUrl \|\| url, \{/);
  const ferry = read('src/ferry.js');
  assert.match(ferry, /await bazaarDiscordLinks\.signedLink\(deps\.db, link, \{ fetchImpl: bazaarFetchApi \}\)/);
  assert.match(ferry, /importFiles\.copyDiscordLinks\(row\.content, \{ capBytes, fetchImpl[,}]?/);
});

// ── KLIPY ────────────────────────────────────────────────────

const klipy = require('../src/bazaarKlipy');

function klipyDb(key) {
  return { prepare: () => ({ get: () => (key ? { value: key } : undefined) }) };
}

test('a KLIPY page link is looked up by its slug with the server key', async () => {
  assert.equal(klipy.slugOf('https://klipy.com/gifs/cat-farting'), 'cat-farting');
  assert.equal(klipy.slugOf('https://klipy.com/en-us/gifs/Plankton-Meme-2/?x=1'), 'plankton-meme-2');
  assert.equal(klipy.slugOf('https://klipy.com/stickers/cat'), null);
  assert.equal(klipy.slugOf('https://evil.example/gifs/cat'), null);
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(url);
    return { ok: true, json: async () => ({ result: true, data: { data: [{ slug: 'cat-farting', title: 'Cat Farting', file: {
      hd: { gif: { url: 'https://static.klipy.com/hd.gif' }, mp4: { url: 'https://static.klipy.com/hd.mp4' } },
      md: { gif: { url: 'https://static.klipy.com/md.gif' } },
    } }] } }) };
  };
  const data = await klipy.preview(klipyDb('k3y/x'), 'https://klipy.com/gifs/cat-farting', { fetchImpl });
  assert.match(asked[0], /\/api\/v1\/k3y%2Fx\/gifs\/items\?slugs=cat-farting$/);
  assert.deepEqual(data, { kind: 'gif', title: 'Cat Farting', description: null, image: 'https://static.klipy.com/md.gif',
    video: 'https://static.klipy.com/hd.mp4', videoType: 'video/mp4', siteName: 'KLIPY', url: 'https://klipy.com/gifs/cat-farting' });
});

test('no KLIPY key, no such GIF, or a refusal gives no preview', async () => {
  let calls = 0;
  const empty = async () => { calls += 1; return { ok: true, json: async () => ({ data: { data: [] } }) }; };
  const saved = process.env.KLIPY_API_KEY;
  delete process.env.KLIPY_API_KEY;
  try {
    assert.equal(await klipy.preview(klipyDb(''), 'https://klipy.com/gifs/cat', { fetchImpl: empty }), null);
    assert.equal(calls, 0, 'nothing sent without a key');
  } finally { if (saved !== undefined) process.env.KLIPY_API_KEY = saved; }
  assert.equal(await klipy.preview(klipyDb('k'), 'https://klipy.com/gifs/cat', { fetchImpl: empty }), null);
  assert.equal(await klipy.preview(klipyDb('k'), 'https://klipy.com/gifs/cat', { fetchImpl: async () => ({ ok: false }) }), null);
  const insecure = async () => ({ ok: true, json: async () => ({ data: [{ slug: 'cat', file: { md: { gif: { url: 'http://x/cat.gif' } } } }] }) });
  assert.equal(await klipy.preview(klipyDb('k'), 'https://klipy.com/gifs/cat', { fetchImpl: insecure }), null);
  assert.match(read('src/routes/link-preview.js'), /data = await require\('\.\.\/bazaarKlipy'\)\.preview\(require\('\.\.\/database'\)\.getDb\(\), url\);/);
});

// ── Previews that never showed ───────────────────────────────

test('a rate-limited preview is retried past the minute, and an empty one is kept only briefly', () => {
  const lp = read('public/js/modules/app-link-previews.js');
  assert.match(lp, /_runLinkPreviewTask\(task\) \{[\s\S]*?const MAX_ATTEMPTS = 25;/);
  const route = read('src/routes/link-preview.js');
  assert.match(route, /const bazaarEmptyStamp = \(\) => Date\.now\(\) - PREVIEW_CACHE_TTL \+ 2 \* 60 \* 1000;/);
  assert.match(route, /ts: hasText\(data\) \? Date\.now\(\) : bazaarEmptyStamp\(\)/);
  assert.doesNotMatch(route, /image: null, siteName: null \}, ts: Date\.now\(\) \}/, 'no empty preview is kept for the full 30 minutes');
});

// ── Discord files that are gone ──────────────────────────────

test('a deleted Discord file is kept in the database, and the route says which links are gone', () => {
  const Database = require('better-sqlite3');
  const db = new Database(':memory:');
  links._reset();
  assert.deepStrictEqual(links.goneAmong(db, ['https://cdn.discordapp.com/attachments/1/2/a.png']), [], 'nothing yet');
  links.markGone('https://media.discordapp.net/attachments/1/2/a.png?ex=1&is=1&hm=x', db);
  links.markGone('https://example.com/attachments/1/2/b.png', db);
  assert.deepStrictEqual(db.prepare('SELECT path FROM bazaar_discord_gone').all().map(r => r.path), ['/attachments/1/2/a.png'], 'only Discord files, by path');
  links._reset();
  assert.equal(links.isGone('https://cdn.discordapp.com/attachments/1/2/a.png'), false, 'memory alone forgets');
  assert.equal(links.isGone('https://cdn.discordapp.com/attachments/1/2/a.png', db), true, 'the database remembers');
  assert.deepStrictEqual(links.goneAmong(db, ['https://cdn.discordapp.com/attachments/1/2/a.png?ex=9', 'https://cdn.discordapp.com/attachments/1/3/c.png', 42, 'not a link']),
    ['https://cdn.discordapp.com/attachments/1/2/a.png?ex=9']);
  // The route.
  let handler = null;
  links.registerGoneRoute({ post: (p, h) => { assert.equal(p, '/api/bazaar-discord-gone'); handler = h; } },
    { verifyToken: (t) => (t === 'good' ? { id: 1 } : null), getDb: () => db });
  const call = (auth, body) => {
    const out = {};
    const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; out.status = out.status || 200; return res; } };
    handler({ headers: auth ? { authorization: `Bearer ${auth}` } : {}, body }, res);
    return out;
  };
  assert.equal(call(null, { links: [] }).status, 401);
  assert.equal(call('bad', { links: [] }).status, 401);
  assert.equal(call('good', { links: 'x' }).status, 400);
  assert.equal(call('good', { links: Array(101).fill('https://cdn.discordapp.com/attachments/1/2/a.png') }).status, 400, 'at most 100');
  assert.deepStrictEqual(call('good', { links: ['https://cdn.discordapp.com/attachments/1/2/a.png'] }), { status: 200, body: { gone: ['https://cdn.discordapp.com/attachments/1/2/a.png'] } });
  const fresh = new Database(':memory:');
  assert.deepStrictEqual(links.goneAmong(fresh, ['https://cdn.discordapp.com/attachments/1/2/a.png']), [], 'a database without the table yet');
  links._reset();
});

test('the copier counts a file as deleted only on a 404 to a signed link', () => {
  const ferry = read('src/ferry.js');
  assert.match(ferry, /if \(fresh\) signedOk\.add\(link\);/);
  assert.match(ferry, /if \(res && res\.status === 404 && signedOk\.has\(String\(url\)\)\) bazaarDiscordLinks\.markGone\(String\(url\), deps\.db\);/);
  assert.match(read('server.js'), /require\('\.\/src\/bazaarDiscordLinks'\)\.registerGoneRoute\(app, \{ verifyToken, getDb: /);
});

test('the client writes "no longer on Discord" beside deleted Discord files', async () => {
  // A small stand-in page: two links and two pictures in one message.
  const made = [];
  const node = (props) => Object.assign({
    dataset: {}, isConnected: true, closest: () => null,
    after(n) { this.next = n; }, replaceWith(n) { this.replacedBy = n; this.isConnected = false; },
  }, props);
  const goneLink = node({ tagName: 'A', href: 'https://cdn.discordapp.com/attachments/5/7/gone.mp4' });
  const liveLink = node({ tagName: 'A', href: 'https://cdn.discordapp.com/attachments/5/6/clip.mp4' });
  const otherLink = node({ tagName: 'A', href: 'https://example.com/attachments/1.mp4' });
  const gonePic = node({ tagName: 'IMG', dataset: { lazy: 'pending', mpOrigin: 'https://media.discordapp.net/attachments/5/8/old%20pic.png?ex=1' } });
  const container = { querySelectorAll: (sel) => (/ a\[href\]/.test(sel) ? [goneLink, liveLink, otherLink] : /img\.chat-image/.test(sel) ? [gonePic] : []) };
  const asked = [];
  const ctx = vm.createContext({
    module: { exports: {} }, URL, console, Date, JSON, Set, Map, Array,
    location: { href: 'https://chat.example/app', origin: 'https://chat.example' },
    setTimeout: (fn) => { fn(); return 0; }, clearTimeout: () => {},
    t: (k) => k,   // a cached locale file without the new words
    document: { createElement: (tag) => { const el = { tagName: tag.toUpperCase(), children: [], append(...c) { this.children.push(...c); } }; made.push(el); return el; } },
    fetch: async (url, opts) => {
      asked.push({ url, opts });
      const sent = JSON.parse(opts.body).links;
      return { ok: true, json: async () => ({ gone: sent.filter(l => /gone|old/.test(l)) }) };
    },
  });
  vm.runInContext(read('public/js/modules/app-bazaar-link-embeds.js').replace(/^export default/m, 'module.exports ='), ctx);
  const app = Object.assign(Object.create(null), ctx.module.exports, { token: 'tok', _lazyRealSrc: (img) => img.dataset.lazySrc || '' });
  app._bzNoteGoneLinks(container);
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  assert.equal(asked.length, 1, 'one call for the whole message');
  assert.equal(asked[0].url, '/api/bazaar-discord-gone');
  assert.equal(asked[0].opts.headers.Authorization, 'Bearer tok');
  assert.deepStrictEqual(JSON.parse(asked[0].opts.body).links.sort(), [goneLink.href, liveLink.href, gonePic.dataset.mpOrigin].sort(), 'only Discord files are asked about');
  assert.equal(goneLink.next.className, 'bz-gone-note');
  assert.equal(goneLink.next.textContent, 'no longer on Discord', 'English stands in for missing words');
  assert.equal(liveLink.next, undefined, 'a file Discord still has gets no note');
  assert.equal(otherLink.next, undefined);
  const box = gonePic.replacedBy;
  assert.equal(box.className, 'bz-gone-file', 'the broken picture becomes its link');
  assert.equal(box.children[0].href, gonePic.dataset.mpOrigin);
  assert.equal(box.children[0].textContent, 'old pic.png');
  assert.equal(box.children[1].className, 'bz-gone-note');
  assert.equal(gonePic.dataset.lazy, 'gone', 'the lazy loader skips it');
  // Drawn again (a channel switch): answered from memory, no new call.
  const again = node({ tagName: 'A', href: goneLink.href });
  app._bzNoteGoneLinks({ querySelectorAll: (sel) => (/ a\[href\]/.test(sel) ? [again] : []) });
  assert.equal(asked.length, 1);
  assert.equal(again.next.className, 'bz-gone-note');
  assert.match(read('public/js/modules/app-link-previews.js'), /try \{ this\._bzNoteGoneLinks\?\.\(containerEl\); \} catch/);
});

test('link text is hidden only for picture and GIF links, as on Discord', () => {
  const lp = read('public/js/modules/app-link-previews.js');
  // Only in the GIF branch: cards (X posts, articles, YouTube) keep their link.
  assert.equal(lp.split('_bzHideLinkOnlyText').length - 1, 1);
  const gifBranch = lp.slice(lp.indexOf('const bzGif = this._bzGifImage'), lp.indexOf('// Unified rich embed card'));
  assert.match(gifBranch, /this\._bzHideLinkOnlyText\?\.\(msgContent, link, gifEl\);/);
  // A message that is only a picture link is drawn as the picture alone.
  const mc = read('public/js/modules/app-message-content.js');
  assert.match(mc, /if \(this\._isImageUrl\(u\) && \/\^https\?:\\\/\\\/\/i\.test\(u\)\) \{[\s\S]{0,200}return `<img \$\{this\._lazySrcAttr\(this\._imgSrcAttr\(u\)\)\} class="chat-image" alt="image">`;/);
});

test('a Discord file found deleted is remembered by its link, signed or not', () => {
  links._reset();
  const signed = 'https://cdn.discordapp.com/attachments/1/2/clip.mp4?ex=6af0f4aa&is=1&hm=abc&';
  assert.equal(links.isGone(signed), false);
  links.markGone(signed);
  assert.equal(links.isGone('https://cdn.discordapp.com/attachments/1/2/clip.mp4'), true, 'the bare link too');
  assert.equal(links.isGone('https://media.discordapp.net/attachments/1/2/clip.mp4?ex=1'), true, 'and the media host');
  assert.equal(links.isGone('https://cdn.discordapp.com/attachments/1/3/clip.mp4'), false, 'another file is not');
  links._reset();
  assert.equal(links.isGone(signed), false);
});

test('the media proxy answers a gone Discord file at once, and remembers a 404', () => {
  const route = read('src/routes/link-preview.js');
  assert.match(route, /if \(bzLinks\.isGone\(url, require\('\.\.\/database'\)\.getDb\(\)\)\) return res\.status\(404\)/);
  assert.match(route, /let bzSigned = null;\s*try \{\s*bzSigned = await bzLinks\.signedLink\(/);
  assert.match(route, /if \(bzLinks\.noteFailure\(url, bzSigned, err, require\('\.\.\/database'\)\.getDb\(\)\)\) return res\.status\(404\)/);
  assert.match(read('src/mediaProxy.js'), /throw new Error\(`upstream \$\{res\.status\}`\)/, 'the proxy still reports the status that way');
});

test('a 404 counts as deleted only when the link was signed', () => {
  links._reset();
  const url = 'https://cdn.discordapp.com/attachments/1/2/evil_singer.gif';
  const e404 = new Error('upstream 404');
  // Signing failed (no token, Discord holding Haven back): the bare link 404s
  // even though the file is there.
  assert.equal(links.noteFailure(url, null, e404), false);
  assert.equal(links.isGone(url), false, 'a live file is not hidden');
  // Another failure, signed: not a deletion either.
  const signed = `${url}?ex=7fffffff&is=1&hm=abc`;
  assert.equal(links.noteFailure(url, signed, new Error('upstream 500')), false);
  assert.equal(links.noteFailure('https://example.com/a.gif', 'https://example.com/a.gif', e404), false, 'only Discord files');
  assert.equal(links.isGone(url), false);
  // Signed and still 404: deleted at Discord.
  assert.equal(links.noteFailure(url, signed, e404), true);
  assert.equal(links.isGone(url), true);
  links._reset();
});

test('a Lottie sticker relays as its drawing once there is one', () => {
  const stickers = require('../src/bazaarStickers');
  const Database = require('better-sqlite3');
  const db = new Database(':memory:');
  stickers.migrateBazaarStickers(db);
  assert.equal(stickers.lineFor(db, { id: '42', name: 'Clumsy', format_type: 3 }), '*[sticker: Clumsy]*');
  db.prepare("INSERT INTO bazaar_discord_stickers (discord_id, filename, name) VALUES ('42', 'discord-42.webp', 'Clumsy')").run();
  assert.equal(stickers.lineFor(db, { id: '42', name: 'Clumsy', format_type: 3 }), '/uploads/stickers/discord-42.webp');
  assert.equal(stickers.lineFor(db, { id: '43', name: 'Hi', format_type: 1 }), 'https://media.discordapp.net/stickers/43.png', 'other stickers as before');
  db.close();
});

test('Haven draws a .webp sticker line as a sticker', () => {
  assert.match(read('public/js/modules/app-message-content.js'), /\^\\\/uploads\\\/stickers\\\/\[\\w\\-\.\]\+\\\.\(jpg\|jpeg\|png\|gif\|webp\|svg\)\$/);
});

test('the KLIPY key box saves the KLIPY key, not GIPHY\'s, and says whether one is set', () => {
  const html = read('public/app.html');
  for (const id of ['bz-klipy-status', 'bz-klipy-key-input', 'bz-klipy-key-save', 'bz-klipy-key-remove']) assert.ok(html.includes(`id="${id}"`), id);
  const els = {}, heard = {}, sent = [], toasts = [];
  const el = (id) => (els[id] ||= { value: '', textContent: '', on: {}, addEventListener(ev, fn) { this.on[ev] = fn; } });
  const ctx = vm.createContext({ module: { exports: {} }, document: { getElementById: el }, t: (k) => k, setTimeout: (fn) => fn(), URL });
  vm.runInContext(read('public/js/modules/app-bazaar-link-embeds.js').replace(/^export default/m, 'module.exports ='), ctx);
  const app = { ...ctx.module.exports, serverSettings: {}, _showToast: (m) => toasts.push(m),
    socket: { on: (ev, fn) => { heard[ev] = fn; }, emit: (ev, d) => sent.push([ev, d.key, d.value]) } };
  app._bzSetupKlipyKey();
  assert.equal(els['bz-klipy-status'].textContent, 'settings.admin.klipy_status_off');
  els['bz-klipy-key-input'].value = 'short';
  els['bz-klipy-key-save'].on.click();
  assert.deepEqual([sent.length, toasts], [0, ['settings.admin.klipy_key_invalid']]);
  els['bz-klipy-key-input'].value = '  a-long-enough-key ';
  els['bz-klipy-key-save'].on.click();
  assert.deepEqual(sent, [['update-server-setting', 'klipy_api_key', 'a-long-enough-key']]);
  assert.equal(els['bz-klipy-key-input'].value, '');
  app.serverSettings.klipy_api_key = 'a-long-enough-key';
  heard['server-setting-changed']({ key: 'klipy_api_key' });
  assert.equal(els['bz-klipy-status'].textContent, 'settings.admin.klipy_status_on');
  els['bz-klipy-key-remove'].on.click();
  assert.deepEqual(sent[1], ['update-server-setting', 'klipy_api_key', '']);
});
