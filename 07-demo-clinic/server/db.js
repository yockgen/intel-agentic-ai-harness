// Copyright (C) 2026 Intel Corporation
// SPDX-License-Identifier: MIT

// SQLite layer for the clinic demo. Opened by both the web server and the MCP
// server against the same file, so the chatbot reads the charts the screens write.

const Database = require('better-sqlite3');
const crypto = require('crypto');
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
  upgradePlaintextPasswords(db);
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

// ---- Auth (demo-simple) ----------------------------------------------------
// Opaque session tokens live in memory, so a restart signs everyone out.
const sessions = new Map();

// ---- Password hashing (scrypt, Node built-in; no external dependency) ------
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32, saltlen: 16, maxmem: 64 * 1024 * 1024 };

// Store a self-describing string: scrypt$N$r$p$<saltB64>$<hashB64>.
function hashPassword(plain) {
  const salt = crypto.randomBytes(SCRYPT.saltlen);
  const hash = crypto.scryptSync(String(plain), salt, SCRYPT.keylen, {
    N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: SCRYPT.maxmem,
  });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function verifyPassword(plain, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = Buffer.from(parts[4], 'base64');
  const expected = Buffer.from(parts[5], 'base64');
  if (!N || !r || !p || !salt.length || !expected.length) return false;
  let actual;
  try {
    actual = crypto.scryptSync(String(plain), salt, expected.length, { N, r, p, maxmem: SCRYPT.maxmem });
  } catch {
    return false;
  }
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

// Seed logins are written in the clear for readability; hash any that are still
// plaintext the first time the DB is opened so nothing stays readable at rest.
function upgradePlaintextPasswords(database) {
  const rows = database.prepare('SELECT username, password FROM staff').all();
  const upd = database.prepare('UPDATE staff SET password = ? WHERE username = ?');
  const tx = database.transaction(() => {
    for (const row of rows) {
      if (!String(row.password || '').startsWith('scrypt$')) {
        upd.run(hashPassword(row.password), row.username);
      }
    }
  });
  tx();
}

function authenticate(username, password) {
  // Trim stray whitespace so an accidental trailing space does not reject a login.
  const row = open()
    .prepare('SELECT username, password, role, display_name FROM staff WHERE username = ?')
    .get(String(username || '').trim());
  if (!row || !verifyPassword(String(password || '').trim(), row.password)) return null;
  return { username: row.username, role: row.role, display_name: row.display_name };
}

function createSession(user) {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, { username: user.username, role: user.role, display_name: user.display_name });
  return token;
}

function getSession(token) {
  return sessions.get(String(token || '')) || null;
}

function destroySession(token) {
  sessions.delete(String(token || ''));
}

// ---- Staff accounts --------------------------------------------------------
const ROLES = ['doctor', 'nurse'];

function listStaff() {
  return open()
    .prepare('SELECT username, role, display_name FROM staff ORDER BY role, username')
    .all();
}

function validUsername(username) {
  return /^[A-Za-z0-9_-]{3,40}$/.test(username);
}

function addStaff(body = {}) {
  const username = String(body.username || '').trim();
  const password = String(body.password || '').trim();
  const role = String(body.role || '').trim();
  const displayName = String(body.display_name || '').trim();
  if (!validUsername(username)) {
    throw new Error('username must be 3-40 characters: letters, digits, dash, or underscore');
  }
  if (!password) throw new Error('password is required');
  if (password.length > 100) throw new Error('password is too long');
  if (!ROLES.includes(role)) throw new Error('role must be doctor or nurse');
  if (!displayName) throw new Error('display name is required');
  if (displayName.length > 80) throw new Error('display name is too long');

  const database = open();
  const dup = database.prepare('SELECT username FROM staff WHERE username = ?').get(username);
  if (dup) throw new Error('That username already exists');
  database
    .prepare('INSERT INTO staff (username, password, role, display_name) VALUES (?, ?, ?, ?)')
    .run(username, hashPassword(password), role, displayName);
  return { username, role, display_name: displayName };
}

function updateStaff(username, body = {}) {
  const user = String(username || '').trim();
  const database = open();
  const row = database.prepare('SELECT username FROM staff WHERE username = ?').get(user);
  if (!row) throw new Error('Staff account not found');

  const sets = [];
  const values = [];
  if (body.display_name != null) {
    const displayName = String(body.display_name).trim();
    if (!displayName) throw new Error('display name is required');
    if (displayName.length > 80) throw new Error('display name is too long');
    sets.push('display_name = ?');
    values.push(displayName);
  }
  if (body.role != null) {
    const role = String(body.role).trim();
    if (!ROLES.includes(role)) throw new Error('role must be doctor or nurse');
    sets.push('role = ?');
    values.push(role);
  }
  if (body.password != null && String(body.password).trim() !== '') {
    const password = String(body.password).trim();
    if (password.length > 100) throw new Error('password is too long');
    sets.push('password = ?');
    values.push(hashPassword(password));
  }
  if (!sets.length) throw new Error('nothing to update');
  values.push(user);
  database.prepare(`UPDATE staff SET ${sets.join(', ')} WHERE username = ?`).run(...values);
  return database.prepare('SELECT username, role, display_name FROM staff WHERE username = ?').get(user);
}

function changeOwnPassword(username, body = {}) {
  const user = String(username || '').trim();
  const current = String(body.current_password || '').trim();
  const next = String(body.new_password || '').trim();
  if (!next) throw new Error('new password is required');
  if (next.length > 100) throw new Error('new password is too long');

  const database = open();
  const row = database.prepare('SELECT password FROM staff WHERE username = ?').get(user);
  if (!row) throw new Error('Staff account not found');
  if (!verifyPassword(current, row.password)) throw new Error('Current password is wrong');
  database.prepare('UPDATE staff SET password = ? WHERE username = ?').run(hashPassword(next), user);
  return { username: user, ok: true };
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

// ---- Inventory -------------------------------------------------------------
// On-hand is the running sum of the ledger, so the audit trail is the source
// of truth. Every write records the signed-in actor.

function inventoryOnHand(database, medicationId) {
  return database
    .prepare('SELECT COALESCE(SUM(change), 0) AS n FROM inventory_tx WHERE medication_id = ?')
    .get(medicationId).n;
}

function nextMedicationId(database) {
  const rows = database.prepare("SELECT id FROM medications WHERE id LIKE 'M-%'").all();
  let max = 0;
  for (const row of rows) {
    const n = Number.parseInt(row.id.slice(2), 10);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return `M-${String(max + 1).padStart(2, '0')}`;
}

function insertInventoryTx(database, { medication_id, medication_name, change, reason, note, actor }) {
  database
    .prepare(`
      INSERT INTO inventory_tx
        (medication_id, medication_name, change, reason, note, actor_username, actor_name, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      medication_id, medication_name, change, reason, String(note || ''),
      String(actor && actor.username ? actor.username : 'unknown'),
      String(actor && actor.name ? actor.name : 'unknown'),
      nowLocal()
    );
}

function listInventory() {
  return open().prepare(`
    SELECT m.id, m.name, m.strength, m.form,
           COALESCE(SUM(t.change), 0) AS on_hand,
           MAX(t.created_at) AS last_tx
    FROM medications m
    LEFT JOIN inventory_tx t ON t.medication_id = m.id
    GROUP BY m.id, m.name, m.strength, m.form
    ORDER BY m.name`).all();
}

function listInventoryLedger(limit = 50) {
  const n = Math.min(Math.max(Number.parseInt(limit, 10) || 50, 1), 200);
  return open().prepare(`
    SELECT id, medication_id, medication_name, change, reason, note,
           actor_username, actor_name, created_at
    FROM inventory_tx
    ORDER BY created_at DESC, rowid DESC
    LIMIT ?`).all(n);
}

function addMedication(body = {}, actor = {}) {
  const name = String(body.name || '').trim();
  const strength = String(body.strength || '').trim();
  const form = String(body.form || '').trim();
  if (!name) throw new Error('medicine name is required');
  if (!strength) throw new Error('strength is required');
  if (!form) throw new Error('form is required');
  if (name.length > 80 || strength.length > 40 || form.length > 40) {
    throw new Error('text is too long');
  }
  const dose = String(body.default_dose || '').trim() || strength;
  const frequency = String(body.default_frequency || '').trim() || 'once daily';
  const duration = String(body.default_duration || '').trim() || '7 days';
  const qty = Number.parseInt(body.quantity, 10);
  const opening = Number.isFinite(qty) && qty > 0 ? qty : 0;

  const database = open();
  const dup = database
    .prepare('SELECT id FROM medications WHERE lower(name) = lower(?) AND lower(strength) = lower(?)')
    .get(name, strength);
  if (dup) throw new Error('That medicine and strength is already in the formulary');

  const id = nextMedicationId(database);
  const run = database.transaction(() => {
    database
      .prepare(`
        INSERT INTO medications
          (id, name, strength, form, default_dose, default_frequency, default_duration)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(id, name, strength, form, dose, frequency, duration);
    if (opening > 0) {
      insertInventoryTx(database, {
        medication_id: id, medication_name: name, change: opening,
        reason: 'new_medicine', note: 'Opening stock', actor,
      });
    }
  });
  run();
  return { id, name, strength, form, on_hand: opening };
}

function addInventory(body = {}, actor = {}) {
  const medId = String(body.medication_id || '').trim();
  const change = Number.parseInt(body.change, 10);
  const reason = String(body.reason || 'receive').trim();
  const note = String(body.note || '').trim();
  if (!['receive', 'adjust'].includes(reason)) throw new Error('reason must be receive or adjust');
  if (!Number.isFinite(change) || change === 0) {
    throw new Error('quantity change must be a nonzero whole number');
  }
  if (note.length > 200) throw new Error('note is too long');

  const database = open();
  const med = database.prepare('SELECT id, name FROM medications WHERE id = ?').get(medId);
  if (!med) throw new Error('Unknown medication');
  const current = inventoryOnHand(database, med.id);
  if (current + change < 0) throw new Error('That adjustment would take stock below zero');

  insertInventoryTx(database, {
    medication_id: med.id, medication_name: med.name, change, reason, note, actor,
  });
  return { medication_id: med.id, on_hand: current + change };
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
  const raw = String(prefix || '').trim();
  const digits = normalizeId(raw);
  if (/^\d{1,12}$/.test(digits)) {
    return open().prepare(`
      SELECT id, name, date_of_birth, sex
      FROM patients WHERE id LIKE ? ORDER BY id LIMIT 8`).all(`${digits}%`);
  }
  if (raw.length < 2) return [];
  return open().prepare(`
    SELECT id, name, date_of_birth, sex
    FROM patients WHERE name LIKE ? ORDER BY name LIMIT 8`).all(`%${raw}%`);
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
  // People still waiting to be seen. Calling a patient in takes them off the list.
  return open().prepare(`
    SELECT w.patient_id, p.name AS patient_name, w.reason, w.status,
           w.arrived_at, w.called_at, w.done_at
    FROM waiting_list w
    JOIN patients p ON p.id = w.patient_id
    WHERE w.status = 'waiting'
    ORDER BY w.arrived_at`).all();
}

function waitingCount() {
  return open().prepare(
    "SELECT COUNT(*) AS n FROM waiting_list WHERE status = 'waiting'"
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

// Delete the open queue row for a patient, for an entry keyed in by mistake.
function removeWaiting(patientId) {
  const pid = normalizeId(patientId);
  const database = open();
  const row = database.prepare(
    "SELECT id FROM waiting_list WHERE patient_id = ? AND status != 'done'"
  ).get(pid);
  if (!row) throw new Error('No open waiting-list row for that patient ID.');
  database.prepare('DELETE FROM waiting_list WHERE id = ?').run(row.id);
  return { removed: true, patient_id: pid };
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
  const doctorName = String(body.doctor_name || '').trim() || DOCTOR_NAME;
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
    const info = insertVisit.run(number, pid, complaint, diagnosis, remark, doctorName, stamp, stamp);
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
    SELECT pr.id, pr.visit_id, pr.patient_id, p.name AS patient_name, p.allergies,
           v.visit_number, v.visit_date, pr.medication_name, pr.dose,
           pr.frequency, pr.duration, pr.instructions, pr.dispense_status,
           pr.created_at, pr.prepared_at, pr.prepared_by_name
    FROM prescriptions pr
    JOIN patients p ON p.id = pr.patient_id
    JOIN visits v ON v.id = pr.visit_id
    WHERE pr.dispense_status = 'pending'
       OR (pr.dispense_status = 'prepared' AND date(pr.prepared_at) = date('now','localtime'))
    ORDER BY
      MAX(CASE pr.dispense_status WHEN 'pending' THEN 1 ELSE 0 END)
        OVER (PARTITION BY pr.visit_id) DESC,
      v.visit_date,
      pr.visit_id,
      pr.created_at`).all();
}

function pendingDispenseCount() {
  return open().prepare(
    "SELECT COUNT(*) AS n FROM prescriptions WHERE dispense_status = 'pending'"
  ).get().n;
}

// Mark one pending line prepared, stamping who prepared it and when.
function markPrepared(database, id, actor = {}) {
  const row = database.prepare('SELECT id, dispense_status FROM prescriptions WHERE id = ?').get(String(id || ''));
  if (!row) throw new Error('Prescription not found');
  if (row.dispense_status !== 'prepared') {
    database.prepare(
      `UPDATE prescriptions
         SET dispense_status = 'prepared', prepared_at = ?,
             prepared_by_username = ?, prepared_by_name = ?
       WHERE id = ?`
    ).run(nowLocal(), actor.username || null, actor.display_name || null, row.id);
  }
  return row.id;
}

function prepareDispense(id, actor = {}) {
  const database = open();
  const rxId = markPrepared(database, id, actor);
  return listDispense().find((line) => line.id === rxId);
}

// Prepare every still-pending line of one visit in a single click.
function prepareVisitDispense(visitId, actor = {}) {
  const database = open();
  const pending = database
    .prepare("SELECT id FROM prescriptions WHERE visit_id = ? AND dispense_status = 'pending'")
    .all(String(visitId || ''));
  if (!pending.length) throw new Error('Nothing pending for this visit');
  const run = database.transaction((rows) => {
    for (const r of rows) markPrepared(database, r.id, actor);
  });
  run(pending);
  return listDispense();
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
  authenticate,
  hashPassword,
  verifyPassword,
  createSession,
  getSession,
  destroySession,
  listStaff,
  addStaff,
  updateStaff,
  changeOwnPassword,
  listMedications,
  searchMedications,
  listInventory,
  listInventoryLedger,
  addMedication,
  addInventory,
  getPatient,
  getPatientChart,
  searchPatients,
  registerPatient,
  listWaiting,
  waitingCount,
  addWaiting,
  setWaitingStatus,
  removeWaiting,
  createVisit,
  listDispense,
  pendingDispenseCount,
  prepareDispense,
  prepareVisitDispense,
  listRecentVisits,
  getSchema,
  runSelect,
};
