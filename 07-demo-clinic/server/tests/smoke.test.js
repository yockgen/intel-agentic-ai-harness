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
});

test('waiting list rejects an unknown ID and a duplicate, then advances status', () => {
  assert.throws(() => db.addWaiting({ patient_id: '000000000000', reason: 'Cough' }), /Register/);
  assert.throws(() => db.addWaiting({ patient_id: '780412075030', reason: 'Again' }), /already/);
  const row = db.addWaiting({ patient_id: '850621-07-5042', reason: 'Follow-up urine symptoms' });
  assert.equal(row.patient_id, '850621075042');
  assert.equal(row.status, 'waiting');
  assert.equal(db.setWaitingStatus('850621075042', 'in_room').status, 'in_room');
  assert.equal(db.setWaitingStatus('850621075042', 'done').status, 'done');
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
  assert.equal(db.prepareDispense(line.id).dispense_status, 'prepared');
  assert.equal(db.pendingDispenseCount(), 0);
});

test('run_query rejects non-SELECT statements', () => {
  assert.ok(db.runSelect('DELETE FROM patients').error);
  assert.ok(Array.isArray(db.runSelect('SELECT COUNT(*) AS n FROM patients').rows));
});

test('mcp exposes the chart tools', () => {
  const names = TOOLS.map((tool) => tool.name).sort();
  assert.deepEqual(names, [
    'get_dispense_queue',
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
