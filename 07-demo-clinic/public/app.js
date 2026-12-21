// Copyright (C) 2026 Intel Corporation
// SPDX-License-Identifier: MIT

const $ = (sel) => document.querySelector(sel);

let medications = [];
let slip = [];
let openPatientId = '';
let currentRole = '';

// Same-origin fetch that always sends the session cookie and bounces to the
// login screen on 401 (an expired or missing session).
async function apiFetch(url, opts = {}) {
  const res = await fetch(url, { credentials: 'same-origin', ...opts });
  if (res.status === 401) showLogin();
  return res;
}

function selectTab(name) {
  for (const tab of document.querySelectorAll('.tab')) {
    const on = tab.dataset.tab === name;
    tab.classList.toggle('active', on);
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  for (const panel of document.querySelectorAll('.tab-panel')) {
    const on = panel.id === `panel-${name}`;
    panel.classList.toggle('active', on);
    panel.hidden = !on;
  }
  if (name === 'waiting') loadWaiting();
  if (name === 'dispense') loadDispense();
  if (name === 'inventory') loadInventory();
}

function selectSubtab(name) {
  for (const tab of document.querySelectorAll('.subtab')) {
    const on = tab.dataset.subtab === name;
    tab.classList.toggle('active', on);
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  $('#sub-history').hidden = name !== 'history';
  $('#visit-form').hidden = name !== 'visit';
}

function fmtWhen(value) {
  if (!value) return '';
  const [date, time] = String(value).replace('T', ' ').split(' ');
  return time ? `${date} ${time.slice(0, 5)}` : date;
}

function ageOf(dob) {
  const born = new Date(`${dob}T00:00:00`);
  if (Number.isNaN(born.getTime())) return '';
  const now = new Date();
  let age = now.getFullYear() - born.getFullYear();
  const month = now.getMonth() - born.getMonth();
  if (month < 0 || (month === 0 && now.getDate() < born.getDate())) age -= 1;
  return age >= 0 ? `${age}` : '';
}

function setMsg(el, text, isError) {
  el.textContent = text || '';
  el.classList.toggle('error', Boolean(isError));
}

async function refreshDispenseCount() {
  try {
    const data = await (await apiFetch('/api/dispense')).json();
    const n = data.pending_count || 0;
    $('#dispense-tab').textContent = n ? `Prepare medicine (${n})` : 'Prepare medicine';
    return data;
  } catch {
    return null;
  }
}

async function refreshWaitingCount() {
  try {
    const data = await (await apiFetch('/api/waiting')).json();
    $('#waiting-count').textContent = `waiting: ${data.waiting_count}`;
  } catch {
    $('#waiting-count').textContent = 'waiting: —';
  }
}

async function loadMedications() {
  medications = await (await apiFetch('/api/medications')).json();
  const select = $('#medication');
  const stockSelect = $('#stock-med');
  select.replaceChildren();
  stockSelect.replaceChildren();
  for (const med of medications) {
    const option = document.createElement('option');
    option.value = med.id;
    option.textContent = `${med.name} ${med.strength} ${med.form}`;
    select.appendChild(option);
    stockSelect.appendChild(option.cloneNode(true));
  }
  fillDoseDefaults();
}

function selectedMed() {
  return medications.find((med) => med.id === $('#medication').value);
}

function fillDoseDefaults() {
  const med = selectedMed();
  if (!med) return;
  $('#dose').value = med.default_dose;
  $('#frequency').value = med.default_frequency;
  $('#duration').value = med.default_duration;
}

function renderSlip() {
  const list = $('#slip');
  list.replaceChildren();
  for (const [index, line] of slip.entries()) {
    const item = document.createElement('li');
    const text = document.createElement('span');
    text.textContent = `${line.name} — ${line.dose}, ${line.frequency}, ${line.duration}`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '×';
    remove.title = 'Remove';
    remove.addEventListener('click', () => {
      slip.splice(index, 1);
      renderSlip();
    });
    item.append(text, remove);
    list.appendChild(item);
  }
}

function clearVisitForm() {
  slip = [];
  renderSlip();
  $('#complaint').value = '';
  $('#diagnosis').value = '';
  $('#remark').value = '';
  setMsg($('#visit-msg'), '');
  if (medications.length) fillDoseDefaults();
}

function renderChart(chart) {
  openPatientId = chart.id;
  $('#chat-input').placeholder = `Ask about ${chart.id}…`;
  const box = $('#identity');
  box.replaceChildren();
  const name = document.createElement('strong');
  name.textContent = `${chart.id} · ${chart.name}`;
  const meta = document.createElement('span');
  const age = ageOf(chart.date_of_birth);
  meta.textContent = `${chart.sex} · born ${chart.date_of_birth}${age ? ` (${age})` : ''} · ${chart.phone || 'no phone'}`;
  const allergy = document.createElement('span');
  allergy.className = 'allergy';
  allergy.textContent = `Allergies: ${chart.allergies || 'None'}`;
  box.append(name, meta, allergy);

  const list = $('#visit-list');
  list.replaceChildren();
  if (!chart.visits.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No visits yet.';
    list.appendChild(empty);
  }
  for (const visit of chart.visits) {
    const card = document.createElement('article');
    card.className = 'visit';
    const when = document.createElement('div');
    when.className = 'when';
    when.textContent = `${fmtWhen(visit.visit_date)} · ${visit.visit_number} · ${visit.doctor_name}`;
    const dx = document.createElement('div');
    dx.className = 'dx';
    dx.textContent = visit.diagnosis;
    const complaint = document.createElement('div');
    complaint.textContent = visit.chief_complaint;
    card.append(when, dx, complaint);
    if (visit.doctor_remark) {
      const remark = document.createElement('div');
      remark.textContent = `Remark: ${visit.doctor_remark}`;
      card.appendChild(remark);
    }
    if (visit.prescriptions.length) {
      const rx = document.createElement('ul');
      rx.className = 'rx';
      for (const line of visit.prescriptions) {
        const item = document.createElement('li');
        const note = line.instructions ? ` — ${line.instructions}` : '';
        item.textContent = `${line.medication_name} ${line.dose}, ${line.frequency}, ${line.duration}${note}`;
        rx.appendChild(item);
      }
      card.appendChild(rx);
    }
    list.appendChild(card);
  }
  $('#chart').hidden = false;
}

function resetChat(patientId) {
  history.length = 0;
  $('#chat-log').replaceChildren();
  addMsg('assistant', patientId
    ? `New chart session for ${patientId}. The previous chat was cleared.`
    : 'Chat cleared.');
}

async function loadPatient(id) {
  const previousId = openPatientId;
  setMsg($('#load-msg'), '');
  const res = await apiFetch(`/api/patients/${encodeURIComponent(id)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    openPatientId = '';
    $('#chart').hidden = true;
    $('#chat-input').placeholder = 'Ask about a patient ID or who is waiting…';
    setMsg($('#load-msg'), data.error || 'Patient not found', true);
    if (previousId) resetChat('');
    return;
  }
  clearVisitForm();
  renderChart(data);
  setMsg($('#load-msg'), '');
  if (data.id !== previousId) resetChat(data.id);
}

function renderWaiting(rows) {
  const body = $('#waiting-body');
  body.replaceChildren();
  if (!rows.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.className = 'muted';
    td.textContent = 'Nobody on the list.';
    tr.appendChild(td);
    body.appendChild(tr);
    return;
  }
  for (const row of rows) {
    const tr = document.createElement('tr');
    const cells = [fmtWhen(row.arrived_at), row.patient_id, row.patient_name, row.reason];
    for (const value of cells) {
      const td = document.createElement('td');
      td.textContent = value;
      tr.appendChild(td);
    }
    const status = document.createElement('td');
    const badge = document.createElement('span');
    badge.className = `badge ${row.status}`;
    badge.textContent = row.status === 'in_room' ? 'in room' : row.status;
    status.appendChild(badge);
    tr.appendChild(status);
    const actions = document.createElement('td');
    actions.className = 'row-actions';
    if (row.status === 'waiting') {
      actions.appendChild(statusButton(row.patient_id, 'in_room', 'Call in'));
    }
    if (row.status === 'waiting' || row.status === 'in_room') {
      actions.appendChild(statusButton(row.patient_id, 'done', 'Done'));
    }
    actions.appendChild(removeButton(row.patient_id, row.patient_name));
    tr.appendChild(actions);
    body.appendChild(tr);
  }
}

function statusButton(patientId, status, label) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ghost-btn';
  button.textContent = label;
  button.addEventListener('click', async () => {
    setMsg($('#waiting-msg'), '');
    const res = await apiFetch(`/api/waiting/${encodeURIComponent(patientId)}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg($('#waiting-msg'), data.error || 'Could not update the list', true);
      return;
    }
    await loadWaiting();
    if (status === 'in_room') {
      $('#patient-id').value = patientId;
      patientSuggest.hide();
      selectTab('patients');
      await loadPatient(patientId);
    }
  });
  return button;
}

function removeButton(patientId, patientName) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ghost-btn danger';
  button.textContent = 'Remove';
  button.title = 'Delete this waiting-list entry';
  button.addEventListener('click', async () => {
    if (!confirm(`Remove ${patientName} (${patientId}) from the waiting list?`)) return;
    setMsg($('#waiting-msg'), '');
    const res = await apiFetch(`/api/waiting/${encodeURIComponent(patientId)}`, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg($('#waiting-msg'), data.error || 'Could not remove the entry', true);
      return;
    }
    setMsg($('#waiting-msg'), `Removed ${patientId}`);
    await loadWaiting();
  });
  return button;
}

async function loadWaiting() {
  const res = await apiFetch('/api/waiting');
  const data = await res.json();
  $('#waiting-count').textContent = `waiting: ${data.waiting_count}`;
  renderWaiting(data.rows || []);
}

// ---- Chat ------------------------------------------------------------------

const history = [];

function addMsg(role, text) {
  const el = document.createElement('div');
  el.className = `msg ${role}`;
  el.textContent = text;
  $('#chat-log').appendChild(el);
  $('#chat-log').scrollTop = $('#chat-log').scrollHeight;
  return el;
}

async function sendChat(message) {
  addMsg('user', message);
  history.push({ role: 'user', content: message });
  const input = $('#chat-input');
  const sendBtn = $('#chat-send');
  const summaryBtn = $('#chat-summary');
  input.value = '';
  input.disabled = sendBtn.disabled = summaryBtn.disabled = true;

  const bubble = addMsg('assistant', '');
  let answer = '';
  let toolEl = null;

  try {
    const res = await apiFetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message,
        history: history.slice(0, -1),
        patient_id: openPatientId,
      }),
    });

    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => ({}));
      bubble.className = 'msg error';
      bubble.textContent = data.error || `request failed (${res.status})`;
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop();
      for (const part of parts) {
        const dataLine = part.split('\n').find((line) => line.startsWith('data: '));
        if (!dataLine) continue;
        const payload = dataLine.slice(6);
        if (payload === '[DONE]') continue;
        let evt;
        try { evt = JSON.parse(payload); } catch { continue; }
        if (evt.type === 'content') {
          answer += evt.content;
          bubble.textContent = answer;
        } else if (evt.type === 'tool_call') {
          const names = (evt.content || []).map((tool) => tool.function?.name).filter(Boolean).join(', ');
          if (names) {
            if (!toolEl) toolEl = addMsg('tool', '');
            toolEl.textContent = `calling tool: ${names}`;
          }
        } else if (evt.type === 'error') {
          bubble.className = 'msg error';
          bubble.textContent = evt.content;
        }
        $('#chat-log').scrollTop = $('#chat-log').scrollHeight;
      }
    }
    if (answer) history.push({ role: 'assistant', content: answer });
    if (!answer && bubble.className === 'msg assistant') bubble.textContent = '(no response)';
  } catch (err) {
    bubble.className = 'msg error';
    bubble.textContent = `connection error: ${err.message}`;
  } finally {
    input.disabled = sendBtn.disabled = summaryBtn.disabled = false;
    input.focus();
  }
}

// Prefix autocomplete over patient IDs. Reused by the Patients and Waiting
// list ID fields; `onChoose` decides what happens when a row is picked.
function attachSuggest(input, list, onChoose) {
  let items = [];
  let index = -1;
  let timer = null;

  function hide() {
    list.hidden = true;
    list.replaceChildren();
    items = [];
    index = -1;
  }

  function highlight() {
    const lis = list.querySelectorAll('li');
    lis.forEach((li, i) => li.classList.toggle('active', i === index));
    if (index >= 0 && lis[index]) lis[index].scrollIntoView({ block: 'nearest' });
  }

  function render(rows) {
    list.replaceChildren();
    items = rows;
    index = -1;
    if (!rows.length) {
      list.hidden = true;
      return;
    }
    for (const [i, row] of rows.entries()) {
      const li = document.createElement('li');
      const id = document.createElement('strong');
      id.textContent = row.id;
      const name = document.createElement('span');
      name.textContent = row.name;
      li.append(id, name);
      li.addEventListener('mousedown', (event) => {
        event.preventDefault();
        choose(row.id);
      });
      li.addEventListener('mouseenter', () => {
        index = i;
        highlight();
      });
      list.appendChild(li);
    }
    list.hidden = false;
  }

  async function refresh() {
    const typed = input.value.replace(/[-\s]/g, '');
    if (!/^\d+$/.test(typed)) {
      hide();
      return;
    }
    const res = await apiFetch(`/api/patients?q=${encodeURIComponent(typed)}`);
    const rows = await res.json().catch(() => []);
    if (input.value.replace(/[-\s]/g, '') !== typed) return;
    render(Array.isArray(rows) ? rows : []);
  }

  function choose(id) {
    input.value = id;
    hide();
    onChoose(id);
  }

  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(refresh, 120);
  });
  input.addEventListener('keydown', (event) => {
    if (list.hidden || !items.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      index = (index + step + items.length) % items.length;
      highlight();
    } else if (event.key === 'Enter' && index >= 0) {
      event.preventDefault();
      choose(items[index].id);
    } else if (event.key === 'Escape') {
      hide();
    }
  });
  input.addEventListener('blur', () => setTimeout(hide, 150));

  return { refresh, hide, choose, getItems: () => items };
}

const patientSuggest = attachSuggest($('#patient-id'), $('#patient-suggest'), (id) => loadPatient(id));
const waitSuggest = attachSuggest($('#wait-id'), $('#wait-suggest'), () => $('#wait-reason').focus());

$('#load-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const typed = $('#patient-id').value.replace(/[-\s]/g, '');
  if (!typed) return;
  if (/^\d{12}$/.test(typed)) {
    patientSuggest.hide();
    loadPatient(typed);
    return;
  }
  await patientSuggest.refresh();
  const items = patientSuggest.getItems();
  if (items.length === 1) patientSuggest.choose(items[0].id);
});

$('#medication').addEventListener('change', fillDoseDefaults);

$('#add-rx').addEventListener('click', () => {
  const med = selectedMed();
  if (!med) return;
  slip.push({
    medication_id: med.id,
    name: med.name,
    dose: $('#dose').value.trim() || med.default_dose,
    frequency: $('#frequency').value.trim() || med.default_frequency,
    duration: $('#duration').value.trim() || med.default_duration,
  });
  renderSlip();
});

$('#visit-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!openPatientId) return;
  setMsg($('#visit-msg'), '');
  const res = await apiFetch('/api/visits', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      patient_id: openPatientId,
      chief_complaint: $('#complaint').value,
      diagnosis: $('#diagnosis').value,
      doctor_remark: $('#remark').value,
      prescriptions: slip.map(({ medication_id, dose, frequency, duration }) => ({
        medication_id, dose, frequency, duration,
      })),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    setMsg($('#visit-msg'), data.error || 'Could not save the visit', true);
    return;
  }
  slip = [];
  renderSlip();
  $('#visit-form').reset();
  fillDoseDefaults();
  renderChart(data.chart);
  setMsg($('#visit-msg'), `Saved ${data.visit_number}`);
  refreshWaitingCount();
  refreshDispenseCount();
  if (!$('#panel-waiting').hidden) loadWaiting();
  if (!$('#panel-dispense').hidden) loadDispense();
});

$('#waiting-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  setMsg($('#waiting-msg'), '');
  const res = await apiFetch('/api/waiting', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      patient_id: $('#wait-id').value,
      reason: $('#wait-reason').value,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    setMsg($('#waiting-msg'), data.error || 'Could not add to the waiting list', true);
    return;
  }
  $('#wait-reason').value = '';
  setMsg($('#waiting-msg'), `Added ${data.patient_id}`);
  loadWaiting();
});

$('#register-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  setMsg($('#register-msg'), '');
  const res = await apiFetch('/api/patients', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: $('#reg-name').value,
      date_of_birth: $('#reg-dob').value,
      sex: $('#reg-sex').value,
      phone: $('#reg-phone').value,
      allergies: $('#reg-allergies').value,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    $('#new-id').hidden = true;
    setMsg($('#register-msg'), data.error || 'Could not register the patient', true);
    return;
  }
  $('#register-form').reset();
  const banner = $('#new-id');
  banner.hidden = false;
  banner.textContent = data.id;
  setMsg($('#register-msg'), `${data.name} is registered. Use this ID on the waiting list.`);
});

$('#stock-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  setMsg($('#stock-msg'), '');
  const res = await apiFetch('/api/inventory', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      medication_id: $('#stock-med').value,
      change: $('#stock-qty').value,
      reason: $('#stock-reason').value,
      note: $('#stock-note').value,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    setMsg($('#stock-msg'), data.error || 'Could not record the stock change', true);
    return;
  }
  $('#stock-qty').value = '';
  $('#stock-note').value = '';
  setMsg($('#stock-msg'), `Recorded. On hand: ${data.on_hand}.`);
  loadInventory();
});

$('#medicine-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  setMsg($('#medicine-msg'), '');
  const res = await apiFetch('/api/medications', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: $('#med-name').value,
      strength: $('#med-strength').value,
      form: $('#med-form').value,
      quantity: $('#med-qty').value,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    setMsg($('#medicine-msg'), data.error || 'Could not add the medicine', true);
    return;
  }
  $('#medicine-form').reset();
  setMsg($('#medicine-msg'), `Added ${data.name} (${data.id}).`);
  await loadMedications();
  loadInventory();
});

$('#inventory-refresh').addEventListener('click', loadInventory);

const SUMMARY_PROMPT = 'Give a clinical summary of this patient: the main ongoing conditions and how they have been trending, the current medicines, and the key cautions to keep in mind, including allergies, medicines to avoid, and anything due for review at the next visit. Keep it to the points that matter clinically.';

$('#chat-summary').addEventListener('click', () => {
  if (!openPatientId) {
    addMsg('error', 'Load a patient ID first.');
    return;
  }
  $('#chat-input').value = SUMMARY_PROMPT;
  sendChat(SUMMARY_PROMPT);
});

$('#chat-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const message = $('#chat-input').value.trim();
  if (message) sendChat(message);
});

function renderDispense(rows) {
  const body = $('#dispense-body');
  body.replaceChildren();
  if (!rows.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 8;
    td.className = 'muted';
    td.textContent = 'Nothing to prepare.';
    tr.appendChild(td);
    body.appendChild(tr);
    return;
  }
  for (const row of rows) {
    const tr = document.createElement('tr');
    const medicine = `${row.medication_name}, ${row.frequency}, ${row.duration}`;
    const cells = [fmtWhen(row.created_at), row.patient_id, row.patient_name, row.allergies || 'None', medicine, row.dose];
    cells.forEach((value, index) => {
      const td = document.createElement('td');
      td.textContent = value;
      if (index === 3 && value && value !== 'None') td.className = 'allergy';
      tr.appendChild(td);
    });
    const status = document.createElement('td');
    const badge = document.createElement('span');
    badge.className = `badge ${row.dispense_status}`;
    badge.textContent = row.dispense_status;
    status.appendChild(badge);
    tr.appendChild(status);
    const actions = document.createElement('td');
    if (row.dispense_status === 'pending') {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ghost-btn';
      button.textContent = 'Prepared';
      button.addEventListener('click', () => markPrepared(row.id));
      actions.appendChild(button);
    }
    tr.appendChild(actions);
    body.appendChild(tr);
  }
}

async function loadDispense() {
  const data = await refreshDispenseCount();
  renderDispense((data && data.rows) || []);
}

// ---- Inventory -------------------------------------------------------------

function renderInventory(rows) {
  const body = $('#inventory-body');
  body.replaceChildren();
  if (!rows.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 4;
    td.className = 'muted';
    td.textContent = 'No medicines yet.';
    tr.appendChild(td);
    body.appendChild(tr);
    return;
  }
  for (const row of rows) {
    const tr = document.createElement('tr');
    const cells = [row.name, row.strength, row.form];
    for (const value of cells) {
      const td = document.createElement('td');
      td.textContent = value;
      tr.appendChild(td);
    }
    const onHand = document.createElement('td');
    onHand.textContent = row.on_hand;
    if (row.on_hand <= 20) onHand.className = 'stock-low';
    tr.appendChild(onHand);
    body.appendChild(tr);
  }
}

function renderLedger(rows) {
  const body = $('#ledger-body');
  body.replaceChildren();
  if (!rows.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.className = 'muted';
    td.textContent = 'No transactions yet.';
    tr.appendChild(td);
    body.appendChild(tr);
    return;
  }
  for (const row of rows) {
    const tr = document.createElement('tr');
    const time = document.createElement('td');
    time.textContent = fmtWhen(row.created_at);
    const med = document.createElement('td');
    med.textContent = row.medication_name;
    const change = document.createElement('td');
    change.textContent = row.change > 0 ? `+${row.change}` : String(row.change);
    change.className = `ledger-change ${row.change >= 0 ? 'pos' : 'neg'}`;
    const reason = document.createElement('td');
    reason.textContent = row.reason.replace('_', ' ');
    const note = document.createElement('td');
    note.textContent = row.note || '';
    const by = document.createElement('td');
    by.textContent = row.actor_name;
    tr.append(time, med, change, reason, note, by);
    body.appendChild(tr);
  }
}

async function loadInventory() {
  const [inv, ledger] = await Promise.all([
    apiFetch('/api/inventory').then((r) => r.json()).catch(() => ({ rows: [] })),
    apiFetch('/api/inventory/ledger').then((r) => r.json()).catch(() => ({ rows: [] })),
  ]);
  renderInventory(inv.rows || []);
  renderLedger(ledger.rows || []);
}

async function markPrepared(id) {
  setMsg($('#dispense-msg'), '');
  const res = await apiFetch(`/api/dispense/${encodeURIComponent(id)}/prepare`, { method: 'POST' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    setMsg($('#dispense-msg'), data.error || 'Could not mark the medicine prepared', true);
    return;
  }
  await loadDispense();
}

for (const tab of document.querySelectorAll('.tab')) {
  tab.addEventListener('click', () => selectTab(tab.dataset.tab));
}
for (const tab of document.querySelectorAll('.subtab')) {
  tab.addEventListener('click', () => selectSubtab(tab.dataset.subtab));
}
$('#waiting-refresh').addEventListener('click', loadWaiting);
$('#dispense-refresh').addEventListener('click', loadDispense);

// ---- Login / roles ---------------------------------------------------------

function showLogin() {
  currentRole = '';
  document.body.classList.remove('role-nurse', 'role-doctor');
  $('#app-main').hidden = true;
  $('#user-chip').hidden = true;
  $('#login-screen').hidden = false;
}

function enterApp(user) {
  currentRole = user.role;
  $('#login-screen').hidden = true;
  $('#app-main').hidden = false;
  $('#user-chip').hidden = false;
  $('#user-name').textContent = `${user.display_name} · ${user.role}`;
  document.body.classList.toggle('role-nurse', user.role === 'nurse');
  document.body.classList.toggle('role-doctor', user.role === 'doctor');
  if (user.role === 'nurse') selectSubtab('history');
  loadMedications().catch(() => setMsg($('#load-msg'), 'Could not load the formulary', true));
  refreshWaitingCount();
  refreshDispenseCount();
}

$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  setMsg($('#login-msg'), '');
  const res = await fetch('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ username: $('#login-user').value.trim(), password: $('#login-pass').value.trim() }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    setMsg($('#login-msg'), data.error || 'Could not sign in', true);
    return;
  }
  $('#login-form').reset();
  enterApp(data);
});

$('#logout-btn').addEventListener('click', async () => {
  try {
    await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
  } catch { /* ignore */ }
  location.reload();
});

async function boot() {
  try {
    const res = await fetch('/api/me', { credentials: 'same-origin' });
    if (res.ok) {
      enterApp(await res.json());
      return;
    }
  } catch { /* ignore */ }
  showLogin();
}

boot();
