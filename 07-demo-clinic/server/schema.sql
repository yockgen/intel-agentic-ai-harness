-- Copyright (C) 2026 Intel Corporation
-- SPDX-License-Identifier: MIT

-- Clinic demo schema (SQLite). Patient IDs are Malaysian IC numbers (12 digits).
-- The first 6 digits are the date of birth as YYMMDD.
-- Visit and queue row ids stay internal.

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- Login accounts. The password column holds a scrypt hash (scrypt$N$r$p$salt$hash);
-- the seed writes demo passwords in the clear and the app hashes them on first open.
CREATE TABLE IF NOT EXISTS staff (
    username     TEXT PRIMARY KEY,
    password     TEXT NOT NULL,
    role         TEXT NOT NULL CHECK (role IN ('doctor', 'nurse')),
    display_name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS patients (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    date_of_birth TEXT NOT NULL,
    sex           TEXT NOT NULL,
    phone         TEXT,
    allergies     TEXT NOT NULL DEFAULT 'None',
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS medications (
    id                TEXT PRIMARY KEY,
    name              TEXT NOT NULL,
    strength          TEXT NOT NULL,
    form              TEXT NOT NULL,
    default_dose      TEXT NOT NULL,
    default_frequency TEXT NOT NULL,
    default_duration  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS visits (
    id               TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
    visit_number     TEXT UNIQUE NOT NULL,
    patient_id       TEXT NOT NULL REFERENCES patients(id),
    chief_complaint  TEXT NOT NULL,
    diagnosis        TEXT NOT NULL,
    doctor_remark    TEXT NOT NULL DEFAULT '',
    doctor_name      TEXT NOT NULL DEFAULT 'Dr. Chen',
    source           TEXT NOT NULL DEFAULT 'chart',
    visit_date       TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    created_at       TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS prescriptions (
    id               TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
    visit_id         TEXT NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
    patient_id       TEXT NOT NULL REFERENCES patients(id),
    medication_id    TEXT REFERENCES medications(id),
    medication_name  TEXT NOT NULL,
    dose             TEXT NOT NULL,
    frequency        TEXT NOT NULL,
    duration         TEXT NOT NULL,
    instructions     TEXT NOT NULL DEFAULT '',
    dispense_status  TEXT NOT NULL DEFAULT 'prepared' CHECK (dispense_status IN ('pending', 'prepared')),
    prepared_at      TEXT,
    prepared_by_username TEXT,
    prepared_by_name     TEXT,
    created_at       TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Medicine inventory ledger. On-hand = SUM(change) per medication. Every row
-- records who made the change and when, so the stock history is auditable.
CREATE TABLE IF NOT EXISTS inventory_tx (
    id              TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
    medication_id   TEXT NOT NULL REFERENCES medications(id),
    medication_name TEXT NOT NULL,
    change          INTEGER NOT NULL,
    reason          TEXT NOT NULL CHECK (reason IN ('opening', 'receive', 'adjust', 'new_medicine')),
    note            TEXT NOT NULL DEFAULT '',
    actor_username  TEXT NOT NULL,
    actor_name      TEXT NOT NULL,
    created_at      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS waiting_list (
    id          TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
    patient_id  TEXT NOT NULL REFERENCES patients(id),
    reason      TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'in_room', 'done')),
    arrived_at  TEXT NOT NULL,
    called_at   TEXT,
    done_at     TEXT
);

-- One open queue row per patient. Done rows do not block a later arrival.
CREATE UNIQUE INDEX IF NOT EXISTS idx_waiting_open
    ON waiting_list(patient_id) WHERE status != 'done';

CREATE INDEX IF NOT EXISTS idx_inventory_med ON inventory_tx(medication_id, created_at);
CREATE INDEX IF NOT EXISTS idx_visits_patient ON visits(patient_id, visit_date);
CREATE INDEX IF NOT EXISTS idx_rx_visit ON prescriptions(visit_id);
CREATE INDEX IF NOT EXISTS idx_waiting_status ON waiting_list(status, arrived_at);
