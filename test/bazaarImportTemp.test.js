// Bizarre Bazaar fork: Discord imports wait in their own folder, and the sweep
// of abandoned ones never touches the system's shared temp folder.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'haven-importtemp-'));
process.env.HAVEN_DATA_DIR = DATA;
const { IMPORT_TMP_DIR, importFile, sweepImports } = require('../src/bazaarImportTemp');
test.after(() => fs.rmSync(DATA, { recursive: true, force: true }));

const HOUR = 60 * 60 * 1000;
const write = (file, ageMs) => {
  fs.writeFileSync(file, '{}');
  const t = new Date(Date.now() - ageMs);
  fs.utimesSync(file, t, t);
  return file;
};

test('imports wait inside the data folder, for Haven\'s account only', () => {
  assert.equal(IMPORT_TMP_DIR, path.join(DATA, 'import-tmp'));
  assert.equal(path.dirname(importFile('a'.repeat(32))), IMPORT_TMP_DIR);
  if (process.platform !== 'win32') assert.equal(fs.statSync(IMPORT_TMP_DIR).mode & 0o777, 0o700);
});

test('the sweep deletes imports and raw uploads older than an hour and keeps newer ones', async () => {
  const old = write(importFile('b'.repeat(32)), HOUR + 60000);
  const oldUpload = write(path.join(IMPORT_TMP_DIR, 'haven-import-1700000000000-ab.zip'), 5 * HOUR);
  const fresh = write(importFile('c'.repeat(32)), HOUR - 60000);
  await sweepImports();
  assert.deepEqual([old, oldUpload, fresh].map(f => fs.existsSync(f)), [false, false, true]);
});

test('the sweep reads only its own folder, without blocking, and survives it missing', async (t) => {
  const outside = write(path.join(os.tmpdir(), `haven-import-${process.pid}-other.json`), 5 * HOUR);
  t.after(() => fs.rmSync(outside, { force: true }));
  const read = [];
  t.mock.method(fs, 'readdirSync', (dir) => { throw new Error(`blocking read of ${dir}`); });
  const real = fs.promises.readdir;
  t.mock.method(fs.promises, 'readdir', (dir, ...a) => { read.push(dir); return real(dir, ...a); });
  await sweepImports();
  assert.deepEqual(read, [IMPORT_TMP_DIR]);
  assert.ok(fs.existsSync(outside));
  fs.rmSync(IMPORT_TMP_DIR, { recursive: true, force: true });
  await sweepImports();
  fs.mkdirSync(IMPORT_TMP_DIR);
});

test('imports never go through the system temp folder, and nothing in the server lists it', () => {
  const root = path.join(__dirname, '..');
  const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  assert.doesNotMatch(read('src/routes/import.js'), /tmpdir/);
  assert.match(read('server.js'), /destination: require\('\.\/src\/bazaarImportTemp'\)\.IMPORT_TMP_DIR/);
  // A new temp file somewhere is fine; listing the folder every program shares is not.
  const js = (dir) => fs.readdirSync(path.join(root, dir), { recursive: true }).filter(f => f.endsWith('.js')).map(f => path.join(dir, f));
  const listing = ['server.js', ...js('src'), ...js('plugins')].filter(f => {
    const src = read(f);
    const names = [...src.matchAll(/(\w+)\s*=\s*(?:os|require\('(?:node:)?os'\))\.tmpdir\(\)/g)].map(m => m[1]);
    return new RegExp(`(?:readdir|opendir)(?:Sync)?\\(\\s*(?:os\\.tmpdir\\(\\)${names.map(n => `|${n}\\b`).join('')})`).test(src);
  });
  assert.deepEqual(listing, []);
});
