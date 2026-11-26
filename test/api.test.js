// LabTrack API tests: real HTTP server, in-memory database, fake "today".
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';

let server, base, today = '2026-11-25';

before(async () => {
  server = createApp({ db: openDb(':memory:'), today: () => today });
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

const call = async (method, path, body) => {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, body: text && r.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
};

let esp32, servo;

test('add components', async () => {
  const a = await call('POST', '/api/components', { name: 'ESP32 DevKit', category: 'Boards', in_stock: 3, min_stock: 2, location: 'Cabinet A' });
  assert.equal(a.status, 201);
  esp32 = a.body.id;
  servo = (await call('POST', '/api/components', { name: 'SG90 Servo', category: 'Actuators', in_stock: 10 })).body.id;
  assert.equal((await call('POST', '/api/components', { name: 'ESP32 DevKit', category: 'Boards', in_stock: 1 })).status, 409);  // duplicate name
  assert.equal((await call('POST', '/api/components', { name: '', category: 'Boards', in_stock: 1 })).status, 400);
  assert.equal((await call('POST', '/api/components', { name: 'X', category: 'Boards', in_stock: -1 })).status, 400);
});

test('search and category filter', async () => {
  assert.deepEqual((await call('GET', '/api/components?search=esp')).body.map((c) => c.name), ['ESP32 DevKit']);
  assert.deepEqual((await call('GET', '/api/components?category=Actuators')).body.map((c) => c.name), ['SG90 Servo']);
  assert.equal((await call('GET', '/api/components')).body.length, 2);
});

test('issue reduces stock and sets a due date', async () => {
  const r = await call('POST', '/api/issues', { component_id: esp32, student_name: 'Ananya Rao', usn: '4vv22ec014', qty: 2, days: 7 });
  assert.equal(r.status, 201);
  assert.equal(r.body.usn, '4VV22EC014');      // stored in capitals
  assert.equal(r.body.due_on, '2026-12-02');  // 7 days after 2026-11-25 (crosses the month end)
  assert.equal(r.body.status, 'issued');
  const c = (await call('GET', '/api/components?search=ESP32')).body[0];
  assert.equal(c.in_stock, 1);
  assert.equal(c.issued_out, 2);
});

test('cannot issue more than in stock -> 409, nothing changes', async () => {
  const r = await call('POST', '/api/issues', { component_id: esp32, student_name: 'Rahul', usn: '4VV22EC051', qty: 5 });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /only 1/);
  assert.equal((await call('GET', '/api/components?search=ESP32')).body[0].in_stock, 1);
});

test('USN and input validation', async () => {
  const bad = ['12345', '4VV22EC01', 'VV22EC0014', ''];
  for (const usn of bad) {
    const r = await call('POST', '/api/issues', { component_id: servo, student_name: 'X', usn });
    assert.equal(r.status, 400, usn);
  }
  assert.equal((await call('POST', '/api/issues', { component_id: 999, student_name: 'X', usn: '4VV22EC001' })).status, 404);
  assert.equal((await call('POST', '/api/issues', { component_id: servo, student_name: 'X', usn: '4VV22EC001', qty: 0 })).status, 400);
});

test('low-stock report', async () => {
  const low = (await call('GET', '/api/reports/low-stock')).body;
  assert.deepEqual(low.map((c) => c.name), ['ESP32 DevKit']);   // 1 in stock, minimum 2
});

test('overdue appears after the due date passes', async () => {
  today = '2026-12-03';   // the ESP32s were due on 2026-12-02
  const overdue = (await call('GET', '/api/issues?status=overdue')).body;
  assert.equal(overdue.length, 1);
  assert.equal(overdue[0].student_name, 'Ananya Rao');
  assert.equal(overdue[0].component, 'ESP32 DevKit');
});

test('return adds stock back; returning twice -> 409', async () => {
  const id = (await call('GET', '/api/issues?status=open')).body[0].id;
  const r = await call('POST', `/api/issues/${id}/return`);
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'returned');
  assert.equal(r.body.returned_on, '2026-12-03');
  assert.equal((await call('GET', '/api/components?search=ESP32')).body[0].in_stock, 3);
  assert.equal((await call('POST', `/api/issues/${id}/return`)).status, 409);
  assert.equal((await call('GET', '/api/issues?status=open')).body.length, 0);
});

test('cannot delete a component a student still has', async () => {
  await call('POST', '/api/issues', { component_id: servo, student_name: 'Kiran', usn: '4VV22EC033', qty: 1 });
  assert.equal((await call('DELETE', `/api/components/${servo}`)).status, 409);
  const issue = (await call('GET', '/api/issues?status=open')).body[0];
  await call('POST', `/api/issues/${issue.id}/return`);
  // returned, but the lending history must be kept -> still refused, with a clear message
  const del = await call('DELETE', `/api/components/${servo}`);
  assert.equal(del.status, 409);
  assert.match(del.body.error, /history/);
  // a component that was never lent can be deleted
  const spare = (await call('POST', '/api/components', { name: 'Spare part', category: 'Misc', in_stock: 1 })).body.id;
  assert.equal((await call('DELETE', `/api/components/${spare}`)).status, 204);
});

test('update stock and location', async () => {
  const r = await call('PATCH', `/api/components/${esp32}`, { in_stock: 10, location: 'Cabinet B' });
  assert.equal(r.status, 200);
  assert.equal(r.body.in_stock, 10);
  assert.equal(r.body.location, 'Cabinet B');
  assert.equal((await call('PATCH', '/api/components/999', { in_stock: 1 })).status, 404);
});

test('CSV export escapes commas', async () => {
  await call('POST', '/api/components', { name: 'Resistor kit, 1/4 W', category: 'Passive', in_stock: 4 });
  const r = await call('GET', '/api/export/components.csv');
  assert.equal(r.status, 200);
  assert.match(r.body, /^id,name,category,in_stock,issued_out,min_stock,location/);
  assert.match(r.body, /"Resistor kit, 1\/4 W"/);
});

test('dashboard page is served', async () => {
  const r = await call('GET', '/');
  assert.equal(r.status, 200);
  assert.match(r.body, /LabTrack/);
});
