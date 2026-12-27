// Copyright (C) 2026 Intel Corporation
// SPDX-License-Identifier: MIT

// Smoke test: seed, register, waiting list, visit save, MCP tools, health.

const { test, after } = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const TMP_DB = path.join(os.tmpdir(), `clinic-test-${process.pid}-${Date.now()}.db`);
process.env.SQLITE_DB = TMP_DB;

const db = require('../db');
const { TOOLS } = require('../mcp-server');

after(() => {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(TMP_DB + suffix); } catch { /* ignore */ }
  }
});

test('db seeds patients, scripted visits, and a waiting list', () => {
  db.open();
  assert.equal(db.listMedications().length, 12);
  const chart = db.getPatientChart('780412075030');
  assert.ok(chart, 'expected Mei Lin');
  assert.equal(chart.allergies, 'Penicillin');
  assert.equal(chart.date_of_birth, '1978-04-12');
  assert.equal(chart.id.slice(0, 6), '780412');
  assert.equal(Number(chart.id.slice(-1)) % 2, 0);
  assert.ok(chart.visits.length >= 2, 'expected a scripted history');
  assert.ok(chart.visits.every((visit) => visit.prescriptions.length >= 3), 'expected 3 or more medicines on a visit');
  const nora = db.getPatientChart('550302075036');
  assert.ok(nora.visits.some((visit) => visit.prescriptions.length >= 4));

  // Frequent-visitor patients have long histories for the chatbot to summarize.
  const arun = db.getPatientChart('580520070001');
  assert.ok(arun.visits.length >= 36, 'expected a long history');
  assert.ok(arun.visits.every((visit) => visit.prescriptions.length >= 3));
  const grace = db.getPatientChart('491108070000');
  assert.ok(grace.visits.length >= 32, 'expected a long history');
  const waiting = db.listWaiting().filter((row) => row.status !== 'done');
  assert.ok(waiting.length >= 3, 'expected seeded people still waiting');
  assert.equal(db.waitingCount(), waiting.length);
  assert.equal(db.pendingDispenseCount(), 0, 'seeded history is already prepared');
});

test('register assigns the next patient ID', () => {
  const patient = db.registerPatient({
    name: 'Test Walker',
    date_of_birth: '1999-01-02',
    sex: 'Other',
    phone: '555-0199',
    allergies: 'None',
  });
  assert.equal(patient.id, '990102070000');
  assert.equal(patient.id.slice(0, 6), '990102');
  assert.equal(db.getPatientChart('990102-07-0000').name, 'Test Walker');
  const wide = db.searchPatients('78');
  const narrow = db.searchPatients('78041207503');
  assert.ok(wide.some((row) => row.id === '780412075030'));
  assert.equal(narrow.length, 1);
  assert.equal(narrow[0].name, 'Mei Lin');
  assert.equal(db.searchPatients('780412075031').length, 0);

  // Searching by name returns matches (case-insensitive), with a 2-char minimum.
  const byName = db.searchPatients('mei');
  assert.ok(byName.some((row) => row.id === '780412075030' && row.name === 'Mei Lin'));
  assert.equal(db.searchPatients('M').length, 0, 'a single character is too short');
});

test('waiting list rejects an unknown ID and a duplicate, then advances status', () => {
  assert.throws(() => db.addWaiting({ patient_id: '000000000000', reason: 'Cough' }), /Register/);
  assert.throws(() => db.addWaiting({ patient_id: '780412075030', reason: 'Again' }), /already/);
  const row = db.addWaiting({ patient_id: '850621-07-5042', reason: 'Follow-up urine symptoms' });
  assert.equal(row.patient_id, '850621075042');
  assert.equal(row.status, 'waiting');
  // Calling a patient in takes them off the waiting list entirely.
  assert.equal(db.setWaitingStatus('850621075042', 'in_room').removed, true);
  assert.equal(db.listWaiting().some((item) => item.patient_id === '850621075042'), false);

  // After being called in, the same patient can be queued again (regression:
  // a lingering row used to raise a false "already on the waiting list" error).
  const requeued = db.addWaiting({ patient_id: '850621075042', reason: 'Back again' });
  assert.equal(requeued.status, 'waiting');
  assert.equal(db.setWaitingStatus('850621075042', 'in_room').removed, true);

  // A mistaken entry can be removed, which frees the patient to be re-added.
  const again = db.addWaiting({ patient_id: '850621075042', reason: 'Wrong entry' });
  assert.equal(again.status, 'waiting');
  assert.equal(db.removeWaiting('850621075042').removed, true);
  assert.equal(db.listWaiting().some((row) => row.patient_id === '850621075042'), false);
  assert.throws(() => db.removeWaiting('850621075042'), /No open waiting-list row/);
});

test('saving a visit stores the remark and closes the open queue row', () => {
  const med = db.listMedications().find((item) => item.name === 'Amlodipine');
  const result = db.createVisit({
    patient_id: '780412075030',
    chief_complaint: 'Blood pressure check',
    diagnosis: 'Essential hypertension',
    doctor_remark: 'Blood pressure 128/80 today.',
    prescriptions: [{ medication_id: med.id, dose: '5 mg', frequency: 'once daily', duration: '90 days' }],
  });
  assert.ok(result.visit_number);
  const chart = db.getPatientChart('780412075030');
  assert.equal(chart.visits[0].doctor_remark, 'Blood pressure 128/80 today.');
  assert.equal(chart.visits[0].prescriptions[0].medication_name, 'Amlodipine');
  const stillOpen = db.listWaiting().find((row) => row.patient_id === '780412075030' && row.status !== 'done');
  assert.equal(stillOpen, undefined);
  assert.ok(db.listRecentVisits(0).some((visit) => visit.patient_id === '780412075030'));
  assert.equal(db.pendingDispenseCount(), 1);
  const line = db.listDispense().find((row) => row.patient_id === '780412075030' && row.dispense_status === 'pending');
  assert.equal(line.medication_name, 'Amlodipine');
  assert.equal(line.allergies, 'Penicillin');
  const prepared = db.prepareDispense(line.id, { username: 'nurse', display_name: 'Nurse Lee' });
  assert.equal(prepared.dispense_status, 'prepared');
  assert.ok(prepared.prepared_at, 'prepared_at is stamped');
  assert.equal(prepared.prepared_by_name, 'Nurse Lee', 'records who prepared it');
  assert.equal(db.pendingDispenseCount(), 0);
});

test('preparing a whole visit clears every pending line at once', () => {
  const amlodipine = db.listMedications().find((item) => item.name === 'Amlodipine');
  const metformin = db.listMedications().find((item) => item.name === 'Metformin');
  const result = db.createVisit({
    patient_id: '880719075017',
    chief_complaint: 'Review',
    diagnosis: 'Type 2 diabetes mellitus',
    doctor_remark: 'Two medicines today.',
    prescriptions: [
      { medication_id: amlodipine.id, dose: '5 mg', frequency: 'once daily', duration: '30 days' },
      { medication_id: metformin.id, dose: '500 mg', frequency: 'twice daily', duration: '30 days' },
    ],
  });
  const line = db.listDispense().find((row) => row.patient_id === '880719075017' && row.dispense_status === 'pending');
  const before = db.pendingDispenseCount();
  assert.ok(before >= 2);
  const rows = db.prepareVisitDispense(line.visit_id, { username: 'doctor', display_name: 'Dr. Chen' });
  const stillPending = rows.filter((row) => row.visit_id === line.visit_id && row.dispense_status === 'pending');
  assert.equal(stillPending.length, 0, 'no pending lines remain for the visit');
  assert.equal(db.pendingDispenseCount(), before - 2);
  assert.throws(() => db.prepareVisitDispense(line.visit_id, {}), /Nothing pending/);
  assert.equal(result.visit_number ? true : false, true);
});

test('inventory records stock changes with the actor and blocks going below zero', () => {
  const inv = db.listInventory();
  assert.equal(inv.length, 12, 'seeded formulary has 12 medicines');
  const amox = inv.find((row) => row.id === 'M-08');
  assert.equal(amox.on_hand, 80, 'opening balance from the seed');

  const actor = { username: 'nurse', name: 'Nurse Lee' };
  const received = db.addInventory({ medication_id: 'M-08', change: 50, reason: 'receive', note: 'delivery' }, actor);
  assert.equal(received.on_hand, 130);

  // A transaction cannot drive stock negative.
  assert.throws(() => db.addInventory({ medication_id: 'M-08', change: -1000, reason: 'adjust' }, actor), /below zero/);
  // Zero and non-numeric changes are rejected.
  assert.throws(() => db.addInventory({ medication_id: 'M-08', change: 0, reason: 'receive' }, actor), /nonzero/);

  // A new medicine with opening stock, allocated the next M-NN id.
  const created = db.addMedication({ name: 'Azithromycin', strength: '250 mg', form: 'tablet', quantity: 30 }, { username: 'doctor', name: 'Dr. Chen' });
  assert.equal(created.id, 'M-13');
  assert.equal(created.on_hand, 30);
  assert.throws(() => db.addMedication({ name: 'Azithromycin', strength: '250 mg', form: 'tablet' }, actor), /already in the formulary/);

  // The ledger is the audit trail: newest first, with who did it.
  const ledger = db.listInventoryLedger(5);
  assert.equal(ledger[0].medication_id, 'M-13');
  assert.equal(ledger[0].actor_name, 'Dr. Chen');
  const delivery = ledger.find((row) => row.note === 'delivery');
  assert.equal(delivery.actor_name, 'Nurse Lee');
  assert.equal(delivery.change, 50);
});

test('run_query rejects non-SELECT statements', () => {
  assert.ok(db.runSelect('DELETE FROM patients').error);
  assert.ok(Array.isArray(db.runSelect('SELECT COUNT(*) AS n FROM patients').rows));
});

test('mcp exposes the chart tools', () => {
  const names = TOOLS.map((tool) => tool.name).sort();
  assert.deepEqual(names, [
    'get_dispense_queue',
    'get_inventory',
    'get_inventory_ledger',
    'get_patient_chart',
    'get_schema',
    'get_waiting_list',
    'list_recent_visits',
    'run_query',
    'search_medications',
  ]);
  const chart = require('../mcp-server').handleTool('get_patient_chart', { patient_id: '901103075031' });
  assert.equal(chart.name, 'James Okonkwo');
  assert.ok(require('../mcp-server').handleTool('get_waiting_list', {}).rows.length > 0);
  assert.ok(Array.isArray(require('../mcp-server').handleTool('get_inventory_ledger', {}).rows));
});

test('GET /api/health returns 200', async () => {
  const app = require('../server');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.db, path.basename(TMP_DB));
  } finally {
    server.close();
  }
});

test('login gates writes by role', async () => {
  const app = require('../server');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = () => `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, cookie) =>
    fetch(`${base()}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify(body),
    });
  const sessionCookie = (res) => res.headers.get('set-cookie').split(';')[0];

  try {
    // Unauthenticated reads are refused.
    assert.equal((await fetch(`${base()}/api/patients?q=7804`)).status, 401);

    // Nurse signs in and can read, but cannot write a visit or chat.
    let res = await post('/api/login', { username: 'nurse', password: 'nurse' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).role, 'nurse');
    const nurse = sessionCookie(res);

    res = await fetch(`${base()}/api/patients?q=7804`, { headers: { Cookie: nurse } });
    assert.equal(res.status, 200);

    res = await post('/api/visits', { patient_id: '780412075030', chief_complaint: 'Cough', diagnosis: 'URTI' }, nurse);
    assert.equal(res.status, 403);

    res = await post('/api/chat', { message: 'hi' }, nurse);
    assert.equal(res.status, 403);

    // The inventory assistant is open to a nurse: the role gate lets it through
    // (it is not a 403; the downstream result depends on the Hermes gateway).
    res = await post('/api/chat', { message: 'hi', mode: 'inventory' }, nurse);
    assert.notEqual(res.status, 403);

    // Calling a patient in is a doctor action.
    assert.equal((await post('/api/waiting/901103075031/status', { status: 'in_room' }, nurse)).status, 403);

    // A nurse may manage inventory, and it is recorded under the nurse.
    res = await post('/api/inventory', { medication_id: 'M-01', change: 10, reason: 'receive' }, nurse);
    assert.equal(res.status, 201);

    // Wrong password is rejected.
    assert.equal((await post('/api/login', { username: 'doctor', password: 'nope' })).status, 401);

    // Stray whitespace around the credentials is trimmed, not rejected.
    assert.equal((await post('/api/login', { username: ' doctor ', password: 'doctor  ' })).status, 200);

    // Doctor signs in and the visit is stored under the doctor's name.
    res = await post('/api/login', { username: 'doctor', password: 'doctor' });
    assert.equal((await res.json()).display_name, 'Dr. Chen');
    const doctor = sessionCookie(res);

    res = await post('/api/visits', { patient_id: '780412075030', chief_complaint: 'Cough', diagnosis: 'URTI' }, doctor);
    assert.equal(res.status, 201);
    const visit = await res.json();
    assert.ok(visit.visit_number);
    assert.ok(visit.chart.visits.some((v) => v.doctor_name === 'Dr. Chen'));

    // A doctor can call a waiting patient in.
    assert.equal((await post('/api/waiting/901103075031/status', { status: 'in_room' }, doctor)).status, 200);
  } finally {
    server.close();
  }
});

test('staff admin is doctor-only; add, edit, and self password change', async () => {
  const app = require('../server');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = () => `http://127.0.0.1:${server.address().port}`;
  const send = (method, path, body, cookie) =>
    fetch(`${base()}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify(body),
    });
  const login = async (username, password) => {
    const res = await send('POST', '/api/login', { username, password });
    return { status: res.status, cookie: res.ok ? res.headers.get('set-cookie').split(';')[0] : null };
  };

  try {
    const nurse = (await login('nurse', 'nurse')).cookie;
    const doctor = (await login('doctor', 'doctor')).cookie;

    // A nurse cannot administer staff.
    assert.equal((await send('GET', '/api/staff', undefined, nurse)).status, 403);
    assert.equal((await send('POST', '/api/staff', { username: 'x', password: 'y', role: 'nurse', display_name: 'X' }, nurse)).status, 403);
    assert.equal((await send('PATCH', '/api/staff/nurse', { role: 'doctor' }, nurse)).status, 403);

    // A doctor creates a nurse account, and it can sign in.
    let res = await send('POST', '/api/staff', { username: 'nurse2', password: 'pw1', role: 'nurse', display_name: 'Nurse Two' }, doctor);
    assert.equal(res.status, 201);
    assert.equal((await login('nurse2', 'pw1')).status, 200);

    // Duplicate username is rejected.
    assert.equal((await send('POST', '/api/staff', { username: 'nurse2', password: 'pw1', role: 'nurse', display_name: 'Dup' }, doctor)).status, 400);

    // The doctor resets that user's password by hand; old fails, new works.
    res = await send('PATCH', '/api/staff/nurse2', { password: 'pw2' }, doctor);
    assert.equal(res.status, 200);
    assert.equal((await login('nurse2', 'pw1')).status, 401);
    const nurse2 = (await login('nurse2', 'pw2')).cookie;
    assert.ok(nurse2);

    // The user changes their own password: wrong current fails, right current works.
    assert.equal((await send('POST', '/api/me/password', { current_password: 'nope', new_password: 'pw3' }, nurse2)).status, 400);
    assert.equal((await send('POST', '/api/me/password', { current_password: 'pw2', new_password: 'pw3' }, nurse2)).status, 200);
    assert.equal((await login('nurse2', 'pw3')).status, 200);
  } finally {
    server.close();
  }
});

test('passwords are hashed with scrypt, never stored in clear', () => {
  // The helper round-trips and rejects a wrong password.
  const hashed = db.hashPassword('s3cret');
  assert.ok(hashed.startsWith('scrypt$'), 'hash is self-describing');
  assert.ok(db.verifyPassword('s3cret', hashed));
  assert.ok(!db.verifyPassword('wrong', hashed));
  assert.ok(!db.verifyPassword('s3cret', 'doctor'), 'a plaintext value never verifies');

  // Seeded accounts are stored hashed (not the readable seed value) yet still authenticate.
  const stored = db.runSelect("SELECT password FROM staff WHERE username = 'doctor'").rows[0].password;
  assert.ok(stored.startsWith('scrypt$'));
  assert.notEqual(stored, 'doctor');
  assert.ok(db.authenticate('doctor', 'doctor'));
  assert.equal(db.authenticate('doctor', 'wrong'), null);
});
