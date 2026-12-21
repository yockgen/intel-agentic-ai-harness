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

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', db: path.basename(db.DB_PATH), timestamp: new Date().toISOString() });
});

app.get('/api/medications', (req, res) => res.json(db.listMedications()));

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

app.get('/api/dispense', (req, res) => {
  res.json({ pending_count: db.pendingDispenseCount(), rows: db.listDispense() });
});

app.post('/api/dispense/:id/prepare', (req, res) => {
  try {
    res.json(db.prepareDispense(req.params.id));
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/visits', (req, res) => {
  try {
    res.status(201).json(db.createVisit(req.body || {}));
  } catch (err) {
    sendError(res, err);
  }
});

function systemPrompt(patientId) {
  const today = new Date().toISOString().slice(0, 10);
  const openChart = patientId
    ? `The open chart is patient ID ${patientId}. For questions about this patient, call get_patient_chart with that ID unless the doctor names a different patient ID.`
    : 'No chart is open. Use the patient ID the doctor names. Do not assume a patient.';
  return (
    'You are the chart assistant for Northline Clinic. You have tools to read a patient chart, ' +
    "today's waiting list, the medicine-preparation queue, recent visits, and the medication formulary. Be concise. " +
    `Today's date is ${today}. ${openChart} ` +
    'Do not invent diagnoses, medications, or doses that are not in the chart or formulary. ' +
    'If the chart has no record, say so. Do not recommend new treatment. ' +
    'For who is waiting or who is next, call get_waiting_list. ' +
    'For medicines still to prepare, call get_dispense_queue. ' +
    'For who was seen today, call list_recent_visits with days=0.'
  );
}

app.post('/api/chat', async (req, res) => {
  const { message, history, patient_id } = req.body || {};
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

  const messages = [{ role: 'system', content: systemPrompt(cleanPatientId(patient_id)) }];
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
