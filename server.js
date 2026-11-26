// Starts LabTrack:  npm start  ->  http://localhost:3001
import { openDb } from './src/db.js';
import { createApp } from './src/app.js';

const PORT = Number(process.env.PORT ?? 3001);
const DB_FILE = process.env.DB_FILE ?? 'labtrack.db';

createApp({ db: openDb(DB_FILE) }).listen(PORT, '127.0.0.1', () => {
  console.log(`LabTrack on http://localhost:${PORT}  (database: ${DB_FILE})`);
});
