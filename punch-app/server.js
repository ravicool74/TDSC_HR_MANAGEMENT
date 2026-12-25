'use strict';

const path = require('node:path');
const { createApp } = require('./lib/app');
const { ensureAdmin } = require('./lib/auth');
const { openDatabase } = require('./lib/db');
const face = require('./lib/face');

async function main() {
  const db = openDatabase(path.join(process.env.DATA_DIR || path.join(__dirname, 'data'), 'punch.db'));
  await ensureAdmin(db, { mobile: process.env.ADMIN_MOBILE, pin: process.env.ADMIN_PIN });
  await face.load();
  const port = Number(process.env.PORT) || 8080;
  createApp({ db }).listen(port, () => console.log(`Punch app is running on port ${port}`));
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
