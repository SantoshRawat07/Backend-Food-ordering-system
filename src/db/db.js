import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { MENU, TABLE_DEFS } from './data.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const FILE = process.env.DB_FILE || path.join(here, '..', '..', 'data', 'db.json');
export const UPLOAD_DIR = path.join(path.dirname(FILE), 'uploads');

/** Tiny JSON-file store. Swap for Postgres/Mongo in production — everything goes through `db`. */
export const db = { orders: {}, tableKeys: {}, outbox: [], gallery: [], menu: null, tables: null, users: null, settings: {} };

try {
  if (fs.existsSync(FILE)) {
    const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    for (const k of Object.keys(saved)) if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') db[k] = saved[k];
  }
} catch (err) {
  // Never overwrite a database we could not read: keep the broken file aside so nothing is lost, then start clean.
  const aside = `${FILE}.corrupt-${Date.now()}`;
  try { fs.renameSync(FILE, aside); } catch {}
  console.error(`Could not read the database (${err.message}). The file was kept as ${aside}; starting with an empty one.`);
}

db.gallery ||= [];
db.settings ||= {};
// the menu and the tables are editable data: seeded once from data.js, then owned by the database
db.menu ||= structuredClone(MENU);
db.tables ||= structuredClone(TABLE_DEFS);

// every table gets a secret key that is embedded in its QR code
for (const t of db.tables) {
  if (!db.tableKeys[t.id]) db.tableKeys[t.id] = crypto.randomBytes(6).toString('base64url');
}

let timer = null;
export function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      fs.writeFileSync(FILE + '.tmp', JSON.stringify(db));
      fs.renameSync(FILE + '.tmp', FILE);
    } catch (err) {
      console.error('Failed to persist db:', err.message);
    }
  }, 300);
}
save();

export function flushSync() {
  clearTimeout(timer);
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE + '.tmp', JSON.stringify(db)); // write-then-rename: a crash can never leave a half-written database
    fs.renameSync(FILE + '.tmp', FILE);
  } catch (err) {
    console.error('Failed to persist db:', err.message);
  }
}

// Rolling safety copies: one every hour, the last 24 are kept next to the database.
setInterval(() => {
  try {
    if (!fs.existsSync(FILE)) return;
    const slot = new Date().getHours();
    fs.copyFileSync(FILE, `${FILE}.bak-${String(slot).padStart(2, '0')}`);
  } catch {}
}, 60 * 60_000).unref();
