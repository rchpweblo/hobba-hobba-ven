// Bizarre Bazaar fork: Discord imports wait in a folder of their own.
//
// An import is parsed or fetched first and written to Haven when the admin
// confirms the preview; in between it is a file on disk. Those files used to
// go to the system's temp folder, which every program shares. Finding the
// abandoned ones meant listing that whole folder every 15 minutes with the
// server standing still, and 600,000 files another program had left there
// froze Haven for most of a second each time.
//
// In here there is nothing but imports, and the sweep does not block.

const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./paths');

const IMPORT_TMP_DIR = path.join(DATA_DIR, 'import-tmp');
const KEEP_MS = 60 * 60 * 1000;
const SWEEP_EVERY_MS = 15 * 60 * 1000;

// These files hold whole message histories: for Haven's own account only.
fs.mkdirSync(IMPORT_TMP_DIR, { recursive: true, mode: 0o700 });

const importFile = (importId) => path.join(IMPORT_TMP_DIR, `haven-import-${importId}.json`);

/** Deletes import files nobody has touched for an hour. */
async function sweepImports(now = Date.now()) {
  let names;
  try {
    names = await fs.promises.readdir(IMPORT_TMP_DIR);
  } catch { return; /* folder unreadable; leftover import files are only disk clutter */ }
  for (const name of names) {
    const file = path.join(IMPORT_TMP_DIR, name);
    try {
      if ((await fs.promises.stat(file)).mtimeMs < now - KEEP_MS) await fs.promises.unlink(file);
    } catch { /* in use or already removed; the next sweep retries */ }
  }
}

/** Sweeps now, for leftovers of an earlier run, and then every 15 minutes. */
function startImportSweep() {
  sweepImports();
  setInterval(() => sweepImports(), SWEEP_EVERY_MS).unref();
}

module.exports = { IMPORT_TMP_DIR, importFile, sweepImports, startImportSweep };
