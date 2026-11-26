// Fills labtrack.db with a realistic ECE lab inventory and a few issues, for demos.
//   npm run seed
import { openDb } from '../src/db.js';

const DB_FILE = process.env.DB_FILE ?? 'labtrack.db';
const db = openDb(DB_FILE);
if (db.listComponents().length) {
  console.log(`Database already has data - delete ${DB_FILE} to re-seed.`);
  process.exit(0);
}

const parts = [
  ['Arduino Uno R3', 'Boards', 12, 5, 'Cabinet A, drawer 1'],
  ['ESP32 DevKit V1', 'Boards', 8, 4, 'Cabinet A, drawer 1'],
  ['Raspberry Pi 4 (4 GB)', 'Boards', 3, 2, 'Cabinet A, locked shelf'],
  ['DHT22 temperature sensor', 'Sensors', 10, 4, 'Cabinet B, box 3'],
  ['HC-SR04 ultrasonic sensor', 'Sensors', 15, 5, 'Cabinet B, box 1'],
  ['MPU6050 accelerometer', 'Sensors', 4, 4, 'Cabinet B, box 2'],
  ['MAX30102 pulse sensor', 'Sensors', 2, 3, 'Cabinet B, box 2'],
  ['16x2 LCD with I2C', 'Displays', 9, 3, 'Cabinet C'],
  ['SG90 servo motor', 'Actuators', 20, 6, 'Cabinet C'],
  ['5V relay module', 'Modules', 14, 5, 'Cabinet C'],
  ['Digital multimeter', 'Tools', 6, 2, 'Bench drawer'],
  ['Breadboard (830 points)', 'Tools', 25, 10, 'Shelf 2'],
];
const ids = {};
for (const [name, category, in_stock, min_stock, location] of parts) {
  ids[name] = db.addComponent({ name, category, in_stock, min_stock, location });
}

const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const loans = [
  ['ESP32 DevKit V1', 'Ananya Rao', '4VV22EC014', 2, -10, -3],   // overdue
  ['MPU6050 accelerometer', 'Rahul Patil', '4VV22EC051', 1, -2, 5],
  ['Arduino Uno R3', 'Sneha K', '4VV23EC102', 1, -1, 6],
  ['Digital multimeter', 'Kiran M', '4VV22EC033', 1, -9, -2],     // overdue
];
for (const [name, student_name, usn, qty, issuedOffset, dueOffset] of loans) {
  db.issue({ component_id: ids[name], student_name, usn, qty, issued_on: day(issuedOffset), due_on: day(dueOffset) });
}
console.log(`Seeded ${parts.length} components and ${loans.length} issues into ${DB_FILE}`);
