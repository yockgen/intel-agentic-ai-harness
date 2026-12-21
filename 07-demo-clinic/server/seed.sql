-- Copyright (C) 2026 Intel Corporation
-- SPDX-License-Identifier: MIT

-- Fictional clinic reference data. Safe to re-run: every INSERT is guarded.

INSERT INTO staff (username, password, role, display_name)
SELECT v.username, v.password, v.role, v.display_name FROM (
    SELECT 'doctor' AS username, 'doctor' AS password, 'doctor' AS role, 'Dr. Chen' AS display_name UNION ALL
    SELECT 'nurse', 'nurse', 'nurse', 'Nurse Lee'
) v
WHERE NOT EXISTS (SELECT 1 FROM staff s WHERE s.username = v.username);

INSERT INTO medications (id, name, strength, form, default_dose, default_frequency, default_duration)
SELECT v.id, v.name, v.strength, v.form, v.dose, v.frequency, v.duration FROM (
    SELECT 'M-01' AS id, 'Amlodipine' AS name, '5 mg' AS strength, 'tablet' AS form, '5 mg' AS dose, 'once daily' AS frequency, '90 days' AS duration UNION ALL
    SELECT 'M-02', 'Metformin', '500 mg', 'tablet', '500 mg', 'twice daily', '90 days' UNION ALL
    SELECT 'M-03', 'Salbutamol inhaler', '100 mcg', 'inhaler', '2 puffs', 'as needed', '30 days' UNION ALL
    SELECT 'M-04', 'Nitrofurantoin', '100 mg', 'capsule', '100 mg', 'twice daily', '5 days' UNION ALL
    SELECT 'M-05', 'Loratadine', '10 mg', 'tablet', '10 mg', 'once daily', '14 days' UNION ALL
    SELECT 'M-06', 'Omeprazole', '20 mg', 'capsule', '20 mg', 'once daily', '30 days' UNION ALL
    SELECT 'M-07', 'Paracetamol', '500 mg', 'tablet', '500 mg', 'up to four times daily', '7 days' UNION ALL
    SELECT 'M-08', 'Amoxicillin', '500 mg', 'capsule', '500 mg', 'three times daily', '7 days' UNION ALL
    SELECT 'M-09', 'Atorvastatin', '20 mg', 'tablet', '20 mg', 'once nightly', '90 days' UNION ALL
    SELECT 'M-10', 'Lisinopril', '10 mg', 'tablet', '10 mg', 'once daily', '90 days' UNION ALL
    SELECT 'M-11', 'Ibuprofen', '400 mg', 'tablet', '400 mg', 'three times daily', '5 days' UNION ALL
    SELECT 'M-12', 'Cetirizine', '10 mg', 'tablet', '10 mg', 'once nightly', '14 days'
) v
WHERE NOT EXISTS (SELECT 1 FROM medications m WHERE m.id = v.id);

INSERT INTO patients (id, name, date_of_birth, sex, phone, allergies)
SELECT v.id, v.name, v.dob, v.sex, v.phone, v.allergies FROM (
    SELECT '780412075030' AS id, 'Mei Lin' AS name, '1978-04-12' AS dob, 'Female' AS sex, '555-0141' AS phone, 'Penicillin' AS allergies UNION ALL
    SELECT '901103075031', 'James Okonkwo', '1990-11-03', 'Male', '555-0142', 'None' UNION ALL
    SELECT '850621075042', 'Sofia Rossi', '1985-06-21', 'Female', '555-0143', 'Sulfa drugs' UNION ALL
    SELECT '620130075013', 'Hiroshi Tanaka', '1962-01-30', 'Male', '555-0144', 'None' UNION ALL
    SELECT '010914075024', 'Aisha Khan', '2001-09-14', 'Female', '555-0145', 'None' UNION ALL
    SELECT '721208075015', 'Luis Garcia', '1972-12-08', 'Male', '555-0146', 'Aspirin' UNION ALL
    SELECT '550302075036', 'Nora Berg', '1955-03-02', 'Female', '555-0147', 'None' UNION ALL
    SELECT '880719075017', 'Ethan Brooks', '1988-07-19', 'Male', '555-0148', 'None'
) v
WHERE NOT EXISTS (SELECT 1 FROM patients p WHERE p.id = v.id);

INSERT INTO visits (visit_number, patient_id, chief_complaint, diagnosis, doctor_remark, doctor_name, source, visit_date, created_at)
SELECT v.num, v.patient_id, v.complaint, v.diagnosis, v.remark, 'Dr. Chen', 'seed',
       datetime('now','localtime', v.offset), datetime('now','localtime', v.offset)
FROM (
    SELECT 'V-1001-1' AS num, '780412075030' AS patient_id, '-70 days' AS offset,
           'Follow-up for high blood pressure' AS complaint, 'Essential hypertension' AS diagnosis,
           'Blood pressure 148/92. Started amlodipine and lisinopril, plus atorvastatin. Penicillin allergy noted. Advised home readings.' AS remark UNION ALL
    SELECT 'V-1001-2', '780412075030', '-20 days',
           'Blood pressure review', 'Essential hypertension',
           'Home readings mostly under 135/85. Continue amlodipine, lisinopril, and atorvastatin.' UNION ALL
    SELECT 'V-1002-1', '901103075031', '-12 days',
           'Wheeze after climbing stairs', 'Asthma flare',
           'Chest clear between episodes. Reliever inhaler, loratadine for the allergic trigger, paracetamol for the ache.' UNION ALL
    SELECT 'V-1002-2', '901103075031', '-2 days',
           'Asthma review', 'Asthma, improved',
           'Fewer episodes. Keep the inhaler for exercise, loratadine in the morning, and a short paracetamol course.' UNION ALL
    SELECT 'V-1003-1', '850621075042', '-8 days',
           'Burning on urination for two days', 'Urinary tract infection',
           'No fever. Sulfa allergy noted, so nitrofurantoin was chosen. Paracetamol for pain. Omeprazole while on the antibiotic.' UNION ALL
    SELECT 'V-1004-1', '620130075013', '-45 days',
           'Diabetes review', 'Type 2 diabetes mellitus',
           'Discussed meals. Started metformin, lisinopril, and atorvastatin. Asked for a fasting glucose log.' UNION ALL
    SELECT 'V-1004-2', '620130075013', '-10 days',
           'Glucose log review', 'Type 2 diabetes mellitus',
           'Fasting values around 7 mmol/L. Continue metformin, lisinopril, and atorvastatin.' UNION ALL
    SELECT 'V-1005-1', '010914075024', '-5 days',
           'Sneezing and itchy eyes', 'Allergic rhinitis',
           'Seasonal symptoms. No wheeze. Loratadine in the morning, cetirizine at night if still itchy, paracetamol for the sinus ache.' UNION ALL
    SELECT 'V-1006-1', '721208075015', '-30 days',
           'Heartburn after late meals', 'Gastroesophageal reflux',
           'Aspirin allergy is on file, so no ibuprofen. Omeprazole, paracetamol for the burn, and atorvastatin.' UNION ALL
    SELECT 'V-1006-2', '721208075015', '-3 days',
           'Heartburn still present', 'Gastroesophageal reflux',
           'Avoid food within three hours of bed. Continue omeprazole, paracetamol, and atorvastatin. Still no aspirin or ibuprofen.' UNION ALL
    SELECT 'V-1007-1', '550302075036', '-15 days',
           'Knee pain on stairs', 'Osteoarthritis of the knee',
           'No swelling. Paracetamol for the knee, not ibuprofen. Also continued amlodipine, lisinopril, and atorvastatin.' UNION ALL
    SELECT 'V-1008-1', '880719075017', '-25 days',
           'Productive cough for four days', 'Acute bronchitis',
           'No penicillin allergy. Finish the amoxicillin. Salbutamol if wheezy, paracetamol for fever, loratadine for the runny nose.'
) v
WHERE NOT EXISTS (SELECT 1 FROM visits x WHERE x.visit_number = v.num);

INSERT INTO prescriptions (visit_id, patient_id, medication_id, medication_name, dose, frequency, duration, instructions, created_at)
SELECT vis.id, v.patient_id, v.medication_id, v.medication_name, v.dose, v.frequency, v.duration, v.instructions, vis.created_at
FROM (
    SELECT 'V-1001-1' AS visit_number, '780412075030' AS patient_id, 'M-01' AS medication_id, 'Amlodipine' AS medication_name,
           '5 mg' AS dose, 'once daily' AS frequency, '90 days' AS duration, 'Take in the morning.' AS instructions UNION ALL
    SELECT 'V-1001-1', '780412075030', 'M-10', 'Lisinopril', '10 mg', 'once daily', '90 days', 'Take in the morning. Skip if dizzy.' UNION ALL
    SELECT 'V-1001-1', '780412075030', 'M-09', 'Atorvastatin', '20 mg', 'once nightly', '90 days', 'Take at night.' UNION ALL
    SELECT 'V-1001-2', '780412075030', 'M-01', 'Amlodipine', '5 mg', 'once daily', '90 days', 'Continue the morning dose.' UNION ALL
    SELECT 'V-1001-2', '780412075030', 'M-10', 'Lisinopril', '10 mg', 'once daily', '90 days', 'Continue in the morning.' UNION ALL
    SELECT 'V-1001-2', '780412075030', 'M-09', 'Atorvastatin', '20 mg', 'once nightly', '90 days', 'Continue at night.' UNION ALL
    SELECT 'V-1002-1', '901103075031', 'M-03', 'Salbutamol inhaler', '2 puffs', 'as needed', '30 days', 'Use before exercise and if wheezy.' UNION ALL
    SELECT 'V-1002-1', '901103075031', 'M-05', 'Loratadine', '10 mg', 'once daily', '14 days', 'Take in the morning for the allergic trigger.' UNION ALL
    SELECT 'V-1002-1', '901103075031', 'M-07', 'Paracetamol', '500 mg', 'up to four times daily', '5 days', 'For chest ache. Do not exceed 4 g a day.' UNION ALL
    SELECT 'V-1002-2', '901103075031', 'M-03', 'Salbutamol inhaler', '2 puffs', 'as needed', '30 days', 'Keep using before exercise.' UNION ALL
    SELECT 'V-1002-2', '901103075031', 'M-05', 'Loratadine', '10 mg', 'once daily', '14 days', 'Continue in the morning.' UNION ALL
    SELECT 'V-1002-2', '901103075031', 'M-07', 'Paracetamol', '500 mg', 'up to four times daily', '3 days', 'Only if the ache remains.' UNION ALL
    SELECT 'V-1003-1', '850621075042', 'M-04', 'Nitrofurantoin', '100 mg', 'twice daily', '5 days', 'Finish the course. Take with food. Sulfa allergy on file.' UNION ALL
    SELECT 'V-1003-1', '850621075042', 'M-07', 'Paracetamol', '500 mg', 'up to four times daily', '3 days', 'For burning discomfort.' UNION ALL
    SELECT 'V-1003-1', '850621075042', 'M-06', 'Omeprazole', '20 mg', 'once daily', '5 days', 'Take before breakfast while on the antibiotic.' UNION ALL
    SELECT 'V-1004-1', '620130075013', 'M-02', 'Metformin', '500 mg', 'twice daily', '90 days', 'Take with meals.' UNION ALL
    SELECT 'V-1004-1', '620130075013', 'M-10', 'Lisinopril', '10 mg', 'once daily', '90 days', 'Take in the morning.' UNION ALL
    SELECT 'V-1004-1', '620130075013', 'M-09', 'Atorvastatin', '20 mg', 'once nightly', '90 days', 'Take at night.' UNION ALL
    SELECT 'V-1004-2', '620130075013', 'M-02', 'Metformin', '500 mg', 'twice daily', '90 days', 'Continue with meals.' UNION ALL
    SELECT 'V-1004-2', '620130075013', 'M-10', 'Lisinopril', '10 mg', 'once daily', '90 days', 'Continue in the morning.' UNION ALL
    SELECT 'V-1004-2', '620130075013', 'M-09', 'Atorvastatin', '20 mg', 'once nightly', '90 days', 'Continue at night.' UNION ALL
    SELECT 'V-1005-1', '010914075024', 'M-05', 'Loratadine', '10 mg', 'once daily', '14 days', 'Take in the morning.' UNION ALL
    SELECT 'V-1005-1', '010914075024', 'M-12', 'Cetirizine', '10 mg', 'once nightly', '14 days', 'At night only if the morning tablet is not enough.' UNION ALL
    SELECT 'V-1005-1', '010914075024', 'M-07', 'Paracetamol', '500 mg', 'up to four times daily', '5 days', 'For sinus ache.' UNION ALL
    SELECT 'V-1006-1', '721208075015', 'M-06', 'Omeprazole', '20 mg', 'once daily', '30 days', 'Take before breakfast. Aspirin allergy on file.' UNION ALL
    SELECT 'V-1006-1', '721208075015', 'M-07', 'Paracetamol', '500 mg', 'up to four times daily', '7 days', 'For the burn. Do not use aspirin or ibuprofen.' UNION ALL
    SELECT 'V-1006-1', '721208075015', 'M-09', 'Atorvastatin', '20 mg', 'once nightly', '90 days', 'Take at night.' UNION ALL
    SELECT 'V-1006-2', '721208075015', 'M-06', 'Omeprazole', '20 mg', 'once daily', '30 days', 'Continue before breakfast.' UNION ALL
    SELECT 'V-1006-2', '721208075015', 'M-07', 'Paracetamol', '500 mg', 'up to four times daily', '5 days', 'Still no aspirin or ibuprofen.' UNION ALL
    SELECT 'V-1006-2', '721208075015', 'M-09', 'Atorvastatin', '20 mg', 'once nightly', '90 days', 'Continue at night.' UNION ALL
    SELECT 'V-1007-1', '550302075036', 'M-07', 'Paracetamol', '500 mg', 'up to four times daily', '7 days', 'For the knee. Do not use ibuprofen.' UNION ALL
    SELECT 'V-1007-1', '550302075036', 'M-01', 'Amlodipine', '5 mg', 'once daily', '90 days', 'Continue in the morning.' UNION ALL
    SELECT 'V-1007-1', '550302075036', 'M-10', 'Lisinopril', '10 mg', 'once daily', '90 days', 'Continue in the morning.' UNION ALL
    SELECT 'V-1007-1', '550302075036', 'M-09', 'Atorvastatin', '20 mg', 'once nightly', '90 days', 'Continue at night.' UNION ALL
    SELECT 'V-1008-1', '880719075017', 'M-08', 'Amoxicillin', '500 mg', 'three times daily', '7 days', 'Finish all the capsules. No penicillin allergy.' UNION ALL
    SELECT 'V-1008-1', '880719075017', 'M-03', 'Salbutamol inhaler', '2 puffs', 'as needed', '14 days', 'If the cough is wheezy.' UNION ALL
    SELECT 'V-1008-1', '880719075017', 'M-07', 'Paracetamol', '500 mg', 'up to four times daily', '5 days', 'For fever.' UNION ALL
    SELECT 'V-1008-1', '880719075017', 'M-05', 'Loratadine', '10 mg', 'once daily', '7 days', 'For the runny nose.'
) v
JOIN visits vis ON vis.visit_number = v.visit_number
WHERE NOT EXISTS (
    SELECT 1 FROM prescriptions p WHERE p.visit_id = vis.id AND p.medication_id = v.medication_id
);

INSERT INTO waiting_list (patient_id, reason, status, arrived_at)
SELECT '780412075030', 'Blood pressure check', 'waiting', datetime('now','localtime','-50 minutes')
WHERE NOT EXISTS (SELECT 1 FROM waiting_list w WHERE w.patient_id = '780412075030' AND w.status != 'done');

INSERT INTO waiting_list (patient_id, reason, status, arrived_at)
SELECT '901103075031', 'Cough and wheeze', 'waiting', datetime('now','localtime','-20 minutes')
WHERE NOT EXISTS (SELECT 1 FROM waiting_list w WHERE w.patient_id = '901103075031' AND w.status != 'done');

INSERT INTO waiting_list (patient_id, reason, status, arrived_at, called_at)
SELECT '880719075017', 'Sore throat review', 'in_room',
       datetime('now','localtime','-25 minutes'), datetime('now','localtime','-5 minutes')
WHERE NOT EXISTS (SELECT 1 FROM waiting_list w WHERE w.patient_id = '880719075017' AND w.status != 'done');

-- Opening stock for the seeded formulary, recorded as an audit entry.
INSERT INTO inventory_tx (medication_id, medication_name, change, reason, note, actor_username, actor_name, created_at)
SELECT m.id, m.name, v.qty, 'opening', 'Opening balance', 'seed', 'Seed data',
       datetime('now','localtime','-60 days')
FROM (
    SELECT 'M-01' AS id, 120 AS qty UNION ALL
    SELECT 'M-02', 200 UNION ALL
    SELECT 'M-03', 40 UNION ALL
    SELECT 'M-04', 60 UNION ALL
    SELECT 'M-05', 150 UNION ALL
    SELECT 'M-06', 90 UNION ALL
    SELECT 'M-07', 300 UNION ALL
    SELECT 'M-08', 80 UNION ALL
    SELECT 'M-09', 110 UNION ALL
    SELECT 'M-10', 100 UNION ALL
    SELECT 'M-11', 70 UNION ALL
    SELECT 'M-12', 130
) v
JOIN medications m ON m.id = v.id
WHERE NOT EXISTS (SELECT 1 FROM inventory_tx t WHERE t.medication_id = v.id AND t.reason = 'opening');

-- Frequent-visitor patients with long histories, so the chatbot has plenty to
-- summarize. Two chronic patients with ~30+ monthly reviews each. No allergies.
INSERT INTO patients (id, name, date_of_birth, sex, phone, allergies)
SELECT v.id, v.name, v.dob, v.sex, v.phone, v.allergies FROM (
    SELECT '580520070001' AS id, 'Arun Pillai' AS name, '1958-05-20' AS dob, 'Male' AS sex, '555-0171' AS phone, 'None' AS allergies UNION ALL
    SELECT '491108070000', 'Grace Tan', '1949-11-08', 'Female', '555-0172', 'None'
) v
WHERE NOT EXISTS (SELECT 1 FROM patients p WHERE p.id = v.id);

-- Arun Pillai: 36 roughly monthly visits for diabetes, hypertension, and cholesterol.
INSERT INTO visits (visit_number, patient_id, chief_complaint, diagnosis, doctor_remark, doctor_name, source, visit_date, created_at)
WITH RECURSIVE seq(n) AS (
    SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 36
)
SELECT printf('V-FQA-%04d', n), '580520070001',
    CASE n % 4
        WHEN 0 THEN 'Routine diabetes and blood pressure review'
        WHEN 1 THEN 'Follow-up, feeling generally well'
        WHEN 2 THEN 'Mild morning giddiness'
        ELSE 'Chronic medication refill'
    END,
    CASE n % 3
        WHEN 0 THEN 'Type 2 diabetes mellitus; essential hypertension'
        WHEN 1 THEN 'Type 2 diabetes mellitus, stable'
        ELSE 'Essential hypertension, controlled'
    END,
    CASE n % 4
        WHEN 0 THEN 'HbA1c discussed. Continue metformin, lisinopril, and atorvastatin.'
        WHEN 1 THEN 'BP 132/84. Readings stable. Continue the current regimen.'
        WHEN 2 THEN 'Advised hydration and rising slowly. No red flags.'
        ELSE 'Refilled chronic medicines. Review in one month.'
    END,
    'Dr. Chen', 'seed',
    datetime('now','localtime', '-' || (n * 30) || ' days'),
    datetime('now','localtime', '-' || (n * 30) || ' days')
FROM seq
WHERE NOT EXISTS (SELECT 1 FROM visits x WHERE x.visit_number = printf('V-FQA-%04d', n));

-- Grace Tan: 32 roughly five-weekly visits for hypertension, osteoarthritis, and cholesterol.
INSERT INTO visits (visit_number, patient_id, chief_complaint, diagnosis, doctor_remark, doctor_name, source, visit_date, created_at)
WITH RECURSIVE seq(n) AS (
    SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 32
)
SELECT printf('V-FQB-%04d', n), '491108070000',
    CASE n % 4
        WHEN 0 THEN 'Blood pressure and joint review'
        WHEN 1 THEN 'Knee ache after walking'
        WHEN 2 THEN 'Routine follow-up'
        ELSE 'Chronic medication refill'
    END,
    CASE n % 3
        WHEN 0 THEN 'Essential hypertension; osteoarthritis of the knee'
        WHEN 1 THEN 'Essential hypertension, controlled'
        ELSE 'Osteoarthritis of the knee, stable'
    END,
    CASE n % 4
        WHEN 0 THEN 'BP 138/82. Knees managed with paracetamol. Avoid ibuprofen.'
        WHEN 1 THEN 'Knee pain mild. Continue paracetamol as needed.'
        WHEN 2 THEN 'Stable. Continue amlodipine and atorvastatin.'
        ELSE 'Refilled chronic medicines. Review in five weeks.'
    END,
    'Dr. Chen', 'seed',
    datetime('now','localtime', '-' || (n * 35) || ' days'),
    datetime('now','localtime', '-' || (n * 35) || ' days')
FROM seq
WHERE NOT EXISTS (SELECT 1 FROM visits x WHERE x.visit_number = printf('V-FQB-%04d', n));

-- Core chronic medicines on every frequent-visitor visit (3 per visit).
INSERT INTO prescriptions (visit_id, patient_id, medication_id, medication_name, dose, frequency, duration, instructions, created_at)
SELECT vis.id, vis.patient_id, m.id, m.name, m.default_dose, m.default_frequency, m.default_duration, '', vis.created_at
FROM visits vis
CROSS JOIN (SELECT 'M-02' AS id UNION ALL SELECT 'M-10' UNION ALL SELECT 'M-09') picks
JOIN medications m ON m.id = picks.id
WHERE vis.visit_number LIKE 'V-FQA-%'
  AND NOT EXISTS (SELECT 1 FROM prescriptions p WHERE p.visit_id = vis.id AND p.medication_id = picks.id);

INSERT INTO prescriptions (visit_id, patient_id, medication_id, medication_name, dose, frequency, duration, instructions, created_at)
SELECT vis.id, vis.patient_id, m.id, m.name, m.default_dose, m.default_frequency, m.default_duration, '', vis.created_at
FROM visits vis
CROSS JOIN (SELECT 'M-01' AS id UNION ALL SELECT 'M-09' UNION ALL SELECT 'M-07') picks
JOIN medications m ON m.id = picks.id
WHERE vis.visit_number LIKE 'V-FQB-%'
  AND NOT EXISTS (SELECT 1 FROM prescriptions p WHERE p.visit_id = vis.id AND p.medication_id = picks.id);

-- A 4th medicine on every other visit, so histories mix 3 and 4 lines.
INSERT INTO prescriptions (visit_id, patient_id, medication_id, medication_name, dose, frequency, duration, instructions, created_at)
SELECT vis.id, vis.patient_id, m.id, m.name, m.default_dose, m.default_frequency, m.default_duration, '', vis.created_at
FROM visits vis
JOIN medications m ON m.id = CASE CAST(substr(vis.visit_number, 7) AS INTEGER) % 3
    WHEN 0 THEN 'M-07' WHEN 1 THEN 'M-06' ELSE 'M-05' END
WHERE vis.visit_number LIKE 'V-FQA-%'
  AND CAST(substr(vis.visit_number, 7) AS INTEGER) % 2 = 0
  AND NOT EXISTS (SELECT 1 FROM prescriptions p WHERE p.visit_id = vis.id AND p.medication_id = m.id);

INSERT INTO prescriptions (visit_id, patient_id, medication_id, medication_name, dose, frequency, duration, instructions, created_at)
SELECT vis.id, vis.patient_id, m.id, m.name, m.default_dose, m.default_frequency, m.default_duration, '', vis.created_at
FROM visits vis
JOIN medications m ON m.id = CASE CAST(substr(vis.visit_number, 7) AS INTEGER) % 3
    WHEN 0 THEN 'M-06' WHEN 1 THEN 'M-05' ELSE 'M-12' END
WHERE vis.visit_number LIKE 'V-FQB-%'
  AND CAST(substr(vis.visit_number, 7) AS INTEGER) % 2 = 0
  AND NOT EXISTS (SELECT 1 FROM prescriptions p WHERE p.visit_id = vis.id AND p.medication_id = m.id);
