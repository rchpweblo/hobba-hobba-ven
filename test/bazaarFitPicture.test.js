'use strict';

// Bizarre Bazaar fork: a still profile picture over the limit is made smaller
// instead of refused (app-bazaar-fit-picture.js), with a stand-in canvas whose
// files are one byte per pixel times a factor per type.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const MB = 1024 * 1024;
const source = fs.readFileSync(path.join(__dirname, '..', 'public/js/modules/app-bazaar-fit-picture.js'), 'utf8');

function setup({ width = 4000, height = 2000, perPixel = { 'image/png': 4, 'image/webp': 1, 'image/jpeg': 1 }, animated = false, readsBack = true } = {}) {
  const status = { textContent: '', style: {} };
  const drawn = [];
  const sandbox = {
    t: (k, v) => `${k}:${v?.max}`,
    File: class { constructor([blob], name, { type }) { Object.assign(this, { size: blob.size, name, type }); } },
    createImageBitmap: async () => ({ width, height, close() {} }),
    document: {
      getElementById: () => status,
      createElement: () => {
        const canvas = {
          getContext: () => ({ drawImage() { drawn.push([canvas.width, canvas.height, this.imageSmoothingQuality]); } }),
          toBlob: (done, type) => done({ type, size: canvas.width * canvas.height * perPixel[type] }),
        };
        return canvas;
      },
    },
  };
  vm.runInNewContext(source.replace('export default', 'globalThis.methods ='), sandbox);
  const toasts = [];
  const app = Object.assign({
    _avatarMaxMb: () => 4,
    _canvasReadsBack: () => readsBack,
    _isAnimatedImageBytes: () => animated,
    _showToast: (m) => toasts.push(m),
  }, sandbox.methods);
  return { app, status, toasts, drawn };
}
const pic = (mb, type = 'image/png') => ({ size: mb * MB, type, arrayBuffer: async () => new ArrayBuffer(8) });

test('a picture within the limit is kept as it is', async () => {
  const { app, drawn } = setup();
  const file = pic(4);
  assert.equal(await app._bazaarFitPicture(file, 4), file);
  assert.equal(drawn.length, 0);
});

test('a bigger one is scaled down smoothly, in proportion', async () => {
  const { app, drawn } = setup();
  const out = await app._bazaarFitPicture(pic(9), 4);
  assert.deepEqual(drawn, [[1024, 512, 'high']]);
  assert.equal(out.type, 'image/png');
  assert.equal(out.name, 'avatar.png');
});

test('it goes on to WebP and smaller sizes until it fits, and a JPEG stays a JPEG', async () => {
  const square = setup({ width: 3000, height: 3000 });
  assert.equal((await square.app._bazaarFitPicture(pic(9), 1)).type, 'image/webp');
  const heavy = setup({ width: 3000, height: 3000, perPixel: { 'image/jpeg': 3 } });
  const out = await heavy.app._bazaarFitPicture(pic(9, 'image/jpeg'), 1);
  assert.equal(out.type, 'image/jpeg');
  assert.ok(out.size <= MB);
  assert.deepEqual(heavy.drawn.map((d) => d[0]), [1024, 768, 512]);
});

test('an animated one is refused with a message that stays', async () => {
  const { app, toasts, status } = setup({ animated: true });
  let used = null;
  app._bazaarFitAvatarPick(pic(9, 'image/gif'), (f) => { used = f; });
  await app._bazaarFitting;
  assert.equal(used, null);
  assert.deepEqual(toasts, ['toasts.image_too_large:4']);
  assert.equal(status.textContent, 'toasts.image_too_large:4');
});

test('a browser that scrambles canvases refuses too', async () => {
  const { app } = setup({ readsBack: false });
  assert.equal(await app._bazaarFitPicture(pic(9), 4), null);
});

test('Save waits until the picture is in place, and only the last pick counts', async () => {
  const { app } = setup();
  const used = [];
  app._bazaarFitAvatarPick(pic(9), () => used.push('first'));
  app._bazaarFitAvatarPick(pic(9), () => used.push('second'));
  await app._bazaarFitting;
  assert.deepEqual(used, ['second']);
});
