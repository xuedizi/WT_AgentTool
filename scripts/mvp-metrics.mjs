import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { readMetrics } from '../server/metrics.js';

const path =
  process.argv[2] || process.env.KTV_DATABASE || resolve(import.meta.dirname, '../data/v2/rooms.sqlite');
const db = new DatabaseSync(path, { readOnly: true });
try {
  console.log(JSON.stringify(readMetrics(db), null, 2));
} finally {
  db.close();
}
