// Copyright (C) 2026 Intel Corporation
// SPDX-License-Identifier: MIT

// SQLite layer for the clinic demo. Opened by both the web server and the MCP
// server against the same file, so the chatbot reads the charts the screens write.

const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

const DB_PATH = process.env.SQLITE_DB || path.join(__dirname, 'data', 'clinic.db');
const DOCTOR_NAME = 'Dr. Chen';
const SEXES = ['Female', 'Male', 'Other'];

let db;

function open() {
  if (db) return db;
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  init();
  return db;
}

function init() {
  db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  const cols = db.prepare('PRAGMA table_info(prescriptions)').all().map((col) => col.name);
  if (!cols.includes('dispense_status')) {
    db.exec("ALTER TABLE prescriptions ADD COLUMN dispense_status TEXT NOT NULL DEFAULT 'prepared'");
  }
  if (!cols.includes('prepared_at')) {
    db.exec('ALTER TABLE prescriptions ADD COLUMN prepared_at TEXT');
  }
  db.exec(fs.readFileSync(path.join(__dirname, 'seed.sql'), 'utf8'));
}

const PLACE_CODE = '07';

function normalizeId(id) {
  return String(id || '').replace(/[-\s]/g, '');
}

function parseDob(dob) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return null;
  const [year, month, day] = dob.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return null;
  return dob;
}

// Malaysian IC: YYMMDD + place code + 3-digit serial + gender digit (odd male, even otherwise).
function allocatePatientId(database, dob, sex) {
  const yymmdd = dob.slice(2, 4) + dob.slice(5, 7) + dob.slice(8, 10);
  const gender = sex === 'Male' ? '1' : '0';
  const stem = yymmdd + PLACE_CODE;
  const taken = new Set(
    database.prepare('SELECT id FROM patients WHERE id LIKE ?').all(`${stem}%`).map((row) => row.id)
  );
  for (let seq = 0; seq < 1000; seq++) {
    const id = `${stem}${String(seq).padStart(3, '0')}${gender}`;
    if (!taken.has(id)) return id;
  }
  throw new Error('No free Malaysian ID for that date of birth');
}

function nowLocal() {
  return open().prepare("SELECT datetime('now','localtime') AS t").get().t;
}

function listMedications() {
  return open().prepare(`
    SELECT id, name, strength, form, default_dose, default_frequency, default_duration
    FROM medications ORDER BY name`).all();
}

function searchMedications({ query } = {}) {
  const q = String(query || '').trim();
  if (!q) return listMedications();
  const like = `%${q}%`;
  return open().prepare(`
    SELECT id, name, strength, form, default_dose, default_frequency, default_duration
    FROM medications
    WHERE name LIKE ? OR strength LIKE ? OR form LIKE ?
    ORDER BY name`).all(like, like, like);
}

function getPatient(id) {
  const pid = normalizeId(id);
  if (!pid) return null;
  return open().prepare(`
    SELECT id, name, date_of_birth, sex, phone, allergies, created_at
    FROM patients WHERE id = ?`).get(pid) || null;
}

function getPatientChart(id) {
  const patient = getPatient(id);
  if (!patient) return null;
  const database = open();
  const visits = database.prepare(`
    SELECT id, visit_number, visit_date, chief_complaint, diagnosis,
           doctor_remark, doctor_name, source
    FROM visits WHERE patient_id = ?
    ORDER BY visit_date DESC, rowid DESC`).all(patient.id);
  const lines = database.prepare(`
    SELECT visit_id, medication_name, dose, frequency, duration, instructions
    FROM prescriptions WHERE patient_id = ? ORDER BY rowid`).all(patient.id);
  const byVisit = new Map();
  for (const line of lines) {
    if (!byVisit.has(line.visit_id)) byVisit.set(line.visit_id, []);
    byVisit.get(line.visit_id).push({
      medication_name: line.medication_name,
      dose: line.dose,
      frequency: line.frequency,
      duration: line.duration,
      instructions: line.instructions,
    });
  }
  return {
    ...patient,
    visits: visits.map((visit) => ({
      visit_number: visit.visit_number,
      visit_date: visit.visit_date,
      chief_complaint: visit.chief_complaint,
      diagnosis: visit.diagnosis,
      doctor_remark: visit.doctor_remark,
      doctor_name: visit.doctor_name,
      source: visit.source,
      prescriptions: byVisit.get(visit.id) || [],
    })),
  };
}

function searchPatients(prefix) {
  const q = normalizeId(prefix);
  if (!/^\d{1,12}$/.test(q)) return [];
  return open().prepare(`
    SELECT id, name, date_of_birth, sex
    FROM patients WHERE id LIKE ? ORDER BY id LIMIT 8`).all(`${q}%`);
}

function registerPatient(body = {}) {
  const name = String(body.name || '').trim();
  const dob = parseDob(String(body.date_of_birth || '').trim());
  const sex = String(body.sex || '').trim();
  const phone = String(body.phone || '').trim();
  const allergies = String(body.allergies || '').trim() || 'None';
  if (!name) throw new Error('name is required');
  if (name.length > 120) throw new Error('name is too long');
  if (!dob) throw new Error('date_of_birth must be YYYY-MM-DD');
  if (!SEXES.includes(sex)) throw new Error('sex must be Female, Male, or Other');
  if (phone.length > 40) throw new Error('phone is too long');
  if (allergies.length > 200) throw new Error('allergies text is too long');

  const database = open();
  const insert = database.prepare(`
    INSERT INTO patients (id, name, date_of_birth, sex, phone, allergies)
    VALUES (?, ?, ?, ?, ?, ?)`);
  const id = database.transaction(() => {
    const patientId = allocatePatientId(database, dob, sex);
    insert.run(patientId, name, dob, sex, phone, allergies);
    return patientId;
  })();
  return getPatient(id);
}

function listWaiting() {
  return open().prepare(`
    SELECT w.patient_id, p.name AS patient_name, w.reason, w.status,
           w.arrived_at, w.called_at, w.done_at
    FROM waiting_list w
    JOIN patients p ON p.id = w.patient_id
    WHERE w.status != 'done' OR date(w.arrived_at) = date('now','localtime')
    ORDER BY CASE w.status WHEN 'waiting' THEN 0 WHEN 'in_room' THEN 1 ELSE 2 END,
             w.arrived_at`).all();
}

function waitingCount() {
  return open().prepare(
    "SELECT COUNT(*) AS n FROM waiting_list WHERE status IN ('waiting', 'in_room')"
  ).get().n;
}

function addWaiting({ patient_id, reason } = {}) {
  const pid = normalizeId(patient_id);
  const why = String(reason || '').trim();
  if (!why) throw new Error('reason is required');
  if (why.length > 300) throw new Error('reason is too long');
  const database = open();
  const patient = database.prepare('SELECT id FROM patients WHERE id = ?').get(pid);
  if (!patient) throw new Error('Unknown patient ID. Register the patient first.');
  const openRow = database.prepare(
    "SELECT id FROM waiting_list WHERE patient_id = ? AND status != 'done'"
  ).get(pid);
  if (openRow) throw new Error('This patient is already on the waiting list.');
  const arrived = nowLocal();
  database.prepare(`
    INSERT INTO waiting_list (patient_id, reason, status, arrived_at)
    VALUES (?, ?, 'waiting', ?)`).run(pid, why, arrived);
  return listWaiting().find((row) => row.patient_id === pid && row.status === 'waiting');
}

function setWaitingStatus(patientId, status) {
  const pid = normalizeId(patientId);
  const next = String(status || '').trim();
  const database = open();
  const row = database.prepare(`
    SELECT id, status FROM waiting_list
    WHERE patient_id = ? AND status != 'done'`).get(pid);
  if (!row) throw new Error('No open waiting-list row for that patient ID.');
  const allowed = { waiting: ['in_room', 'done'], in_room: ['done'] };
  if (!allowed[row.status] || !allowed[row.status].includes(next)) {
    throw new Error(`Cannot change status from ${row.status} to ${next}`);
  }
  const stamp = nowLocal();
  if (next === 'in_room') {
    database.prepare(
      "UPDATE waiting_list SET status = 'in_room', called_at = ? WHERE id = ?"
    ).run(stamp, row.id);
  } else {
    database.prepare(
      "UPDATE waiting_list SET status = 'done', done_at = ? WHERE id = ?"
    ).run(stamp, row.id);
  }
  return listWaiting().find((item) => item.patient_id === pid) || { patient_id: pid, status: next };
}

function createVisit(body = {}) {
  const pid = normalizeId(body.patient_id);
  const complaint = String(body.chief_complaint || '').trim();
  const diagnosis = String(body.diagnosis || '').trim();
  const remark = String(body.doctor_remark || '').trim();
  if (!complaint) throw new Error('chief complaint is required');
  if (!diagnosis) throw new Error('diagnosis is required');
  if (complaint.length > 500 || diagnosis.length > 500 || remark.length > 2000) {
    throw new Error('text is too long');
  }
  const linesIn = Array.isArray(body.prescriptions) ? body.prescriptions : [];
  if (linesIn.length > 20) throw new Error('too many prescriptions');

  const database = open();
  const patient = database.prepare('SELECT id FROM patients WHERE id = ?').get(pid);
  if (!patient) throw new Error('Unknown patient ID. Register the patient first.');
  const medStmt = database.prepare('SELECT * FROM medications WHERE id = ?');
  const stamp = nowLocal();
  const number = `V-${stamp.slice(0, 10).replace(/-/g, '')}-${String(Date.now()).slice(-6)}`;

  const insertVisit = database.prepare(`
    INSERT INTO visits
      (visit_number, patient_id, chief_complaint, diagnosis, doctor_remark, doctor_name, source, visit_date, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'chart', ?, ?)`);
  const insertRx = database.prepare(`
    INSERT INTO prescriptions
      (visit_id, patient_id, medication_id, medication_name, dose, frequency, duration, instructions, dispense_status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`);
  const markDone = database.prepare(`
    UPDATE waiting_list SET status = 'done', done_at = ?
    WHERE patient_id = ? AND status != 'done'`);

  const run = database.transaction(() => {
    const info = insertVisit.run(number, pid, complaint, diagnosis, remark, DOCTOR_NAME, stamp, stamp);
    const visit = database.prepare('SELECT id FROM visits WHERE rowid = ?').get(info.lastInsertRowid);
    for (const line of linesIn) {
      const med = medStmt.get(String(line.medication_id || '').trim());
      if (!med) throw new Error('Unknown medication');
      const dose = String(line.dose || '').trim() || med.default_dose;
      const frequency = String(line.frequency || '').trim() || med.default_frequency;
      const duration = String(line.duration || '').trim() || med.default_duration;
      const instructions = String(line.instructions || '').trim();
      if (dose.length > 80 || frequency.length > 80 || duration.length > 80 || instructions.length > 300) {
        throw new Error('prescription text is too long');
      }
      insertRx.run(visit.id, pid, med.id, med.name, dose, frequency, duration, instructions, stamp);
    }
    markDone.run(stamp, pid);
    return number;
  });

  return { visit_number: run(), chart: getPatientChart(pid) };
}

function listDispense() {
  return open().prepare(`
    SELECT pr.id, pr.patient_id, p.name AS patient_name, p.allergies,
           v.visit_number, v.visit_date, pr.medication_name, pr.dose,
           pr.frequency, pr.duration, pr.instructions, pr.dispense_status,
           pr.created_at, pr.prepared_at
    FROM prescriptions pr
    JOIN patients p ON p.id = pr.patient_id
    JOIN visits v ON v.id = pr.visit_id
    WHERE pr.dispense_status = 'pending'
       OR (pr.dispense_status = 'prepared' AND date(pr.prepared_at) = date('now','localtime'))
    ORDER BY CASE pr.dispense_status WHEN 'pending' THEN 0 ELSE 1 END, pr.created_at`).all();
}

function pendingDispenseCount() {
  return open().prepare(
    "SELECT COUNT(*) AS n FROM prescriptions WHERE dispense_status = 'pending'"
  ).get().n;
}

function prepareDispense(id) {
  const database = open();
  const row = database.prepare('SELECT id, dispense_status FROM prescriptions WHERE id = ?').get(String(id || ''));
  if (!row) throw new Error('Prescription not found');
  if (row.dispense_status !== 'prepared') {
    database.prepare(
      "UPDATE prescriptions SET dispense_status = 'prepared', prepared_at = ? WHERE id = ?"
    ).run(nowLocal(), row.id);
  }
  return listDispense().find((line) => line.id === row.id);
}

function listRecentVisits(days = 0) {
  const d = Math.max(0, Math.floor(Number(days) || 0));
  const where = d === 0
    ? "date(v.visit_date) = date('now','localtime')"
    : `date(v.visit_date) >= date('now','localtime','-${d} days')`;
  return open().prepare(`
    SELECT v.visit_number, v.patient_id, p.name AS patient_name, v.visit_date,
           v.chief_complaint, v.diagnosis, v.doctor_remark, v.doctor_name, v.source
    FROM visits v
    JOIN patients p ON p.id = v.patient_id
    WHERE ${where}
    ORDER BY v.visit_date DESC
    LIMIT 50`).all();
}

function getSchema() {
  return open().prepare(`
    SELECT name, sql FROM sqlite_master
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
    ORDER BY name`).all();
}

function runSelect(sql) {
  const s = String(sql || '').trim();
  if (!/^SELECT\s/i.test(s)) return { error: 'Only SELECT queries are allowed' };
  if (/;\s*\S/.test(s.replace(/;\s*$/, ''))) return { error: 'Only a single SELECT statement is allowed' };
  if (/\b(DROP|DELETE|INSERT|UPDATE|ALTER|CREATE|TRUNCATE|ATTACH|PRAGMA)\b/i.test(s)) {
    return { error: 'Only read-only SELECT queries are allowed' };
  }
  const rows = open().prepare(s).all();
  return { rows: rows.slice(0, 100), row_count: rows.length };
}

module.exports = {
  DB_PATH,
  open,
  listMedications,
  searchMedications,
  getPatient,
  getPatientChart,
  searchPatients,
  registerPatient,
  listWaiting,
  waitingCount,
  addWaiting,
  setWaitingStatus,
  createVisit,
  listDispense,
  pendingDispenseCount,
  prepareDispense,
  listRecentVisits,
  getSchema,
  runSelect,
};
