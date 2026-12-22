// Copyright (C) 2026 Intel Corporation
// SPDX-License-Identifier: MIT

// Clinic demo web server: the chart UI, a small REST API over SQLite, and a
// streaming chat proxy to the Hermes agent gateway. One process, loopback-only.

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
require('dotenv').config({ path: path.join(__dirname, '.env') });

const express = require('express');
const db = require('./db');

const PORT = Number(process.env.PORT || 3002);
const HOST = process.env.HOST || '127.0.0.1';
const HERMES_GATEWAY_URL = (process.env.HERMES_GATEWAY_URL || 'http://127.0.0.1:3001').replace(/\/$/, '');
const HERMES_API_KEY = process.env.HERMES_API_KEY || '';

db.open();

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

function sendError(res, err) {
  const status = /not found/i.test(err.message) ? 404 : 400;
  res.status(status).json({ error: err.message });
}

function cleanPatientId(value) {
  const id = String(value || '').replace(/[-\s]/g, '');
  return /^\d{12}$/.test(id) ? id : '';
}

// ---- Auth (demo-simple) ----------------------------------------------------
const SESSION_COOKIE = 'clinic_session';
// Open to everyone. Everything else under /api needs a session.
const OPEN_PATHS = new Set(['/api/health', '/api/login', '/api/logout']);

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function currentUser(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  return token ? db.getSession(token) : null;
}

// Actions that only a doctor may perform.
function isDoctorOnly(req) {
  if (req.method === 'POST' && req.path === '/api/visits') return true;
  // The patient chatbot is doctor-only; the inventory assistant is open to nurses too.
  if (req.method === 'POST' && req.path === '/api/chat' && (req.body && req.body.mode) !== 'inventory') return true;
  // Calling a patient in (a waiting-list status change) is a doctor action.
  if (req.method === 'POST' && /^\/api\/waiting\/[^/]+\/status$/.test(req.path)) return true;
  // All staff administration is doctor-only. Self password change is not here.
  return req.path === '/api/staff' || req.path.startsWith('/api/staff/');
}

app.use((req, res, next) => {
  if (!req.path.startsWith('/api/') || OPEN_PATHS.has(req.path)) return next();
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: 'Sign in to continue' });
  req.user = user;
  if (user.role !== 'doctor' && isDoctorOnly(req)) {
    return res.status(403).json({ error: 'Only a doctor can do this. Sign in as a doctor.' });
  }
  next();
});

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const user = db.authenticate(username, password);
  if (!user) return res.status(401).json({ error: 'Wrong username or password' });
  const token = db.createSession(user);
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400`);
  res.json({ role: user.role, display_name: user.display_name });
});

app.post('/api/logout', (req, res) => {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (token) db.destroySession(token);
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
  res.json({ ok: true });
});

app.get('/api/me', (req, res) => {
  res.json({ username: req.user.username, role: req.user.role, display_name: req.user.display_name });
});

// Any signed-in user can change their own password.
app.post('/api/me/password', (req, res) => {
  try {
    res.json(db.changeOwnPassword(req.user.username, req.body || {}));
  } catch (err) {
    sendError(res, err);
  }
});

// Staff administration (doctor-only via the role gate above).
app.get('/api/staff', (req, res) => {
  res.json({ rows: db.listStaff() });
});

app.post('/api/staff', (req, res) => {
  try {
    res.status(201).json(db.addStaff(req.body || {}));
  } catch (err) {
    sendError(res, err);
  }
});

app.patch('/api/staff/:username', (req, res) => {
  try {
    res.json(db.updateStaff(req.params.username, req.body || {}));
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', db: path.basename(db.DB_PATH), timestamp: new Date().toISOString() });
});

app.get('/api/medications', (req, res) => res.json(db.listMedications()));

// Add a new medicine to the formulary. Any signed-in user; recorded with them.
app.post('/api/medications', (req, res) => {
  try {
    res.status(201).json(db.addMedication(req.body || {}, { username: req.user.username, name: req.user.display_name }));
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/inventory', (req, res) => {
  res.json({ rows: db.listInventory() });
});

app.get('/api/inventory/ledger', (req, res) => {
  res.json({ rows: db.listInventoryLedger(req.query.limit) });
});

// Receive or adjust stock. Any signed-in user; recorded with them for audit.
app.post('/api/inventory', (req, res) => {
  try {
    res.status(201).json(db.addInventory(req.body || {}, { username: req.user.username, name: req.user.display_name }));
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/patients', (req, res) => {
  res.json(db.searchPatients(req.query.q));
});

app.get('/api/patients/:id', (req, res) => {
  const chart = db.getPatientChart(req.params.id);
  if (!chart) return res.status(404).json({ error: 'Patient not found' });
  res.json(chart);
});

app.post('/api/patients', (req, res) => {
  try {
    res.status(201).json(db.registerPatient(req.body || {}));
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/waiting', (req, res) => {
  res.json({ waiting_count: db.waitingCount(), rows: db.listWaiting() });
});

app.post('/api/waiting', (req, res) => {
  try {
    res.status(201).json(db.addWaiting(req.body || {}));
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/waiting/:patientId/status', (req, res) => {
  try {
    res.json(db.setWaitingStatus(req.params.patientId, req.body?.status));
  } catch (err) {
    sendError(res, err);
  }
});

app.delete('/api/waiting/:patientId', (req, res) => {
  try {
    res.json(db.removeWaiting(req.params.patientId));
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/dispense', (req, res) => {
  res.json({ pending_count: db.pendingDispenseCount(), rows: db.listDispense() });
});

app.post('/api/dispense/:id/prepare', (req, res) => {
  try {
    res.json(db.prepareDispense(req.params.id, req.user));
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/dispense/visit/:visitId/prepare', (req, res) => {
  try {
    res.json({ pending_count: db.pendingDispenseCount(), rows: db.prepareVisitDispense(req.params.visitId, req.user) });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/visits', (req, res) => {
  try {
    res.status(201).json(db.createVisit({ ...(req.body || {}), doctor_name: req.user.display_name }));
  } catch (err) {
    sendError(res, err);
  }
});

function systemPrompt(patientId, mode) {
  const today = new Date().toISOString().slice(0, 10);
  if (mode === 'inventory') {
    return (
      'You are the medicine inventory assistant for the clinic. You have read-only tools: ' +
      'get_inventory (stock on hand for every formulary item), ' +
      'get_inventory_ledger (recent stock transactions with who made them, when, and why), ' +
      'get_dispense_queue (medicines still to prepare), and search_medications (the formulary). ' +
      `Today's date is ${today}. ` +
      'Answer questions about stock levels, what is running low or out of stock, recent receipts and adjustments and who made them, and what may need reordering. ' +
      'When you summarize the inventory, lead with a "Cautions" section at the very top: medicines that are low or out of stock, and anything unusual in recent stock movements. ' +
      'After the cautions, give the overview: overall stock levels and notable recent receipts or adjustments. ' +
      'Base every point on the tools and keep it concise. Do not invent medicines, quantities, or movements that the tools do not return. Do not give clinical or prescribing advice.'
    );
  }
  const openChart = patientId
    ? `The open chart is patient ID ${patientId}. For questions about this patient, call get_patient_chart with that ID unless the doctor names a different patient ID.`
    : 'No chart is open. Use the patient ID the doctor names. Do not assume a patient.';
  return (
    'You are the chart assistant for Northline Clinic. You have tools to read a patient chart, ' +
    "today's waiting list, the medicine-preparation queue, medicine stock on hand, recent visits, and the medication formulary. Be concise. " +
    `Today's date is ${today}. ${openChart} ` +
    'Do not invent diagnoses, medications, or doses that are not in the chart or formulary. ' +
    'If the chart has no record, say so. Do not recommend new treatment. ' +
    'When you summarize a patient, be crisp: synthesize the clinically meaningful picture rather than replaying every visit. ' +
    'Lead with a short "Cautions" section (allergies, medicines to avoid, anything due for review or follow-up), then a brief "Overview" of the ongoing conditions, current medicines, and how things have trended. ' +
    'Use short bullet points, at most 3-4 per section. Keep the whole summary under about 150 words. ' +
    'Skip normal or routine findings, do not repeat the patient ID or name back, and add no preamble or closing remarks. If a section has nothing notable, write "None". ' +
    'Base every point on the chart. ' +
    'For who is waiting or who is next, call get_waiting_list. ' +
    'For medicines still to prepare, call get_dispense_queue. ' +
    'For medicine stock on hand, call get_inventory. ' +
    'For who was seen today, call list_recent_visits with days=0.'
  );
}

app.post('/api/chat', async (req, res) => {
  const { message, history, patient_id, mode } = req.body || {};
  if (!message || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'message is required' });
  }
  if (message.length > 10000) {
    return res.status(400).json({ error: 'message too long (max 10000 chars)' });
  }
  if (!HERMES_API_KEY) {
    return res.status(503).json({ error: 'HERMES_API_KEY is not configured on the server' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');

  const keepAlive = setInterval(() => {
    if (!res.writableEnded) res.write(': keepalive\n\n');
  }, 5000);

  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
    clearInterval(keepAlive);
  });

  const timeout = setTimeout(() => controller.abort(), 300000);

  const messages = [{ role: 'system', content: systemPrompt(cleanPatientId(patient_id), mode) }];
  if (Array.isArray(history)) {
    for (const turn of history) {
      if (turn && typeof turn.content === 'string' && (turn.role === 'user' || turn.role === 'assistant')) {
        messages.push({ role: turn.role, content: turn.content });
      }
    }
  }
  messages.push({ role: 'user', content: message.trim() });

  try {
    const upstream = await fetch(`${HERMES_GATEWAY_URL}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${HERMES_API_KEY}`,
      },
      signal: controller.signal,
      body: JSON.stringify({ messages, stream: true }),
    });

    if (!upstream.ok) {
      const errText = await upstream.text();
      res.write(`data: ${JSON.stringify({ type: 'error', content: `Hermes gateway ${upstream.status}: ${errText}` })}\n\n`);
      res.write('data: [DONE]\n\n');
      return res.end();
    }

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    while (true) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch (readErr) {
        res.write(`data: ${JSON.stringify({ type: 'error', content: `stream interrupted: ${readErr.message}` })}\n\n`);
        break;
      }
      if (chunk.done) break;
      for (const line of decoder.decode(chunk.value, { stream: true }).split('\n')) {
        if (!line.startsWith('data: ')) continue;
        const data = line.slice(6);
        if (data === '[DONE]') { res.write('data: [DONE]\n\n'); continue; }
        try {
          const parsed = JSON.parse(data);
          const delta = parsed.choices?.[0]?.delta;
          if (delta?.content) {
            res.write(`data: ${JSON.stringify({ type: 'content', content: delta.content })}\n\n`);
          }
          if (delta?.tool_calls) {
            res.write(`data: ${JSON.stringify({ type: 'tool_call', content: delta.tool_calls })}\n\n`);
          }
          if (parsed.error || parsed.choices?.[0]?.finish_reason === 'error') {
            const msg = parsed.error?.message || parsed.choices?.[0]?.message?.content || 'Hermes agent error';
            res.write(`data: ${JSON.stringify({ type: 'error', content: msg })}\n\n`);
          }
        } catch {
          res.write(`data: ${JSON.stringify({ type: 'content', content: data })}\n\n`);
        }
      }
    }
    if (!res.writableEnded) { res.write('data: [DONE]\n\n'); res.end(); }
  } catch (err) {
    if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify({ type: 'error', content: `connection failed: ${err.message}. Is the Hermes gateway running at ${HERMES_GATEWAY_URL}?` })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    }
  } finally {
    clearInterval(keepAlive);
    clearTimeout(timeout);
  }
});

app.use((err, req, res, next) => {
  console.error(err.stack || err);
  res.status(500).json({ error: 'internal server error' });
});

if (require.main === module) {
  app.listen(PORT, HOST, () => {
    console.log(`Clinic demo server at http://${HOST}:${PORT}  (gateway: ${HERMES_GATEWAY_URL})`);
  });
}

module.exports = app;
