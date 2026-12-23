// Bizarre Bazaar fork: a Discord export uploaded to a running server waits in
// the data folder's import-tmp/, not in the system's temp folder, and is gone
// from there once the import is written.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { createHarness, wait } = require('./socketServerHarness');

const PORT = 3898;
const h = createHarness(PORT, 'import-temp');
test.before(() => h.start());
test.after(() => h.stop());

const EXPORT = {
  guild: { id: '100000000000000001', name: 'Made up' },
  channel: { id: '100000000000000002', name: 'old-times', type: 'GuildTextChat' },
  messages: [1, 2, 3].map(n => ({
    id: `10000000000000001${n}`, type: 'Default', timestamp: `2024-01-0${n}T10:00:00.000+00:00`,
    content: `old message ${n}`, author: { id: '100000000000000003', name: 'someone' }, attachments: [], reactions: [],
  })),
};

test('an uploaded export waits in import-tmp/ until it is written', async () => {
  const admin = await h.register('admin');
  const headers = { Authorization: `Bearer ${admin.token}` };
  const url = `http://localhost:${PORT}/api/import/discord`;
  const dir = path.join(h.dataDir, 'import-tmp');
  assert.deepEqual(fs.readdirSync(dir), []);

  const send = async (text) => {
    const form = new FormData();
    form.append('file', new Blob([text], { type: 'application/json' }), 'export.json');
    const res = await fetch(`${url}/upload`, { method: 'POST', body: form, headers });
    return { status: res.status, body: await res.json() };
  };
  assert.equal((await send('not json')).status, 400);
  assert.deepEqual(fs.readdirSync(dir), [], 'a rejected upload leaves nothing behind');

  const up = await send(JSON.stringify(EXPORT));
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.equal(up.body.totalMessages, 3);
  // Only the parsed import is left; the raw upload is already deleted.
  assert.deepEqual(fs.readdirSync(dir), [`haven-import-${up.body.importId}.json`]);

  const started = await fetch(`${url}/execute`, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ importId: up.body.importId, copyFiles: false, selectedChannels: up.body.channels.map(c => ({ discordId: c.discordId, name: c.name, originalName: c.name })) }),
  });
  assert.equal(started.status, 202);
  const { jobId } = await started.json();
  let done;
  for (let i = 0; i < 100; i++) {
    done = await (await fetch(`${url}/execute/${jobId}`, { headers })).json();
    if (done.state === 'done') break;
    await wait(50);
  }
  assert.equal(done.success, true, JSON.stringify(done));
  assert.equal(done.messagesImported, 3);
  assert.deepEqual(fs.readdirSync(dir), [], 'the import file goes once it is written');

  const db = new Database(path.join(h.dataDir, 'haven.db'), { readonly: true });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM messages WHERE imported_from = 'discord'").get().n, 3);
  db.close();
});
