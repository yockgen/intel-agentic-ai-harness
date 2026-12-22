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
  if (name === 'staff') loadStaff();
  setChatMode(name === 'inventory' ? 'inventory' : 'patient');
}

// Scoped sub-tabs: within one `.subtabs` nav, mark the active button and show
// the matching `[data-subpanel]` in the same section. Used by Patients and Inventory.
function selectSubtab(nav, name) {
  if (!nav) return;
  for (const tab of nav.querySelectorAll('.subtab')) {
    const on = tab.dataset.subtab === name;
    tab.classList.toggle('active', on);
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  const scope = nav.closest('section') || nav.parentElement;
  for (const panel of scope.querySelectorAll('[data-subpanel]')) {
    panel.hidden = panel.dataset.subpanel !== name;
  }
}

function fmtWhen(value) {
  if (!value) return '';
  const [date, time] = String(value).replace('T', ' ').split(' ');
  return time ? `${date} ${time.slice(0, 5)}` : date;
}

// Up to two initials from a display name, e.g. "Dr. Chen" -> "DC".
function initials(name) {
  const parts = String(name || '').replace(/[^A-Za-z ]/g, '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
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
    $('#waiting-num').textContent = data.waiting_count;
  } catch {
    $('#waiting-num').textContent = '—';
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
  histories.patient.length = 0;
  ensureLogEls();
  logEls.patient.replaceChildren();
  appendMsg('patient', 'assistant', patientId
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
    if (currentRole === 'doctor' && row.status === 'waiting') {
      actions.appendChild(statusButton(row.patient_id, 'in_room', 'Call in'));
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
  $('#waiting-num').textContent = data.waiting_count;
  renderWaiting(data.rows || []);
}

// ---- Chat ------------------------------------------------------------------

// The one sidebar chat serves two modes. Each keeps its own transcript and
// message history so switching tabs never mixes patient and inventory talk.
const GREETINGS = {
  patient: 'Ask about the open chart, or who is waiting. After you load an ID, use Summarize this patient for a clinical overview with the key cautions.',
  inventory: 'Ask about medicine stock, what is running low, or recent stock movements. Use Summarize inventory for an overview with low-stock cautions first.',
};
const PLACEHOLDERS = {
  patient: 'Ask about a patient ID or who is waiting…',
  inventory: 'Ask about stock levels or recent movements…',
};
const SUMMARY_LABELS = { patient: 'Summarize this patient', inventory: 'Summarize inventory' };

const histories = { patient: [], inventory: [] };
let chatMode = 'patient';
let logEls = null;

// Build one transcript container per mode inside #chat-log and show the active one.
function ensureLogEls() {
  if (logEls) return logEls;
  const root = $('#chat-log');
  root.replaceChildren();
  logEls = {};
  for (const mode of ['patient', 'inventory']) {
    const wrap = document.createElement('div');
    wrap.className = 'chat-log-mode';
    wrap.hidden = mode !== chatMode;
    const greet = document.createElement('div');
    greet.className = 'msg assistant';
    greet.textContent = GREETINGS[mode];
    wrap.appendChild(greet);
    root.appendChild(wrap);
    logEls[mode] = wrap;
  }
  return logEls;
}

function appendMsg(mode, role, text) {
  ensureLogEls();
  const el = document.createElement('div');
  el.className = `msg ${role}`;
  el.textContent = text;
  logEls[mode].appendChild(el);
  $('#chat-log').scrollTop = $('#chat-log').scrollHeight;
  return el;
}

// Add a message to the currently active transcript.
function addMsg(role, text) {
  return appendMsg(chatMode, role, text);
}

function setChatMode(mode) {
  if (mode !== 'patient' && mode !== 'inventory') mode = 'patient';
  chatMode = mode;
  document.body.dataset.chat = mode;
  ensureLogEls();
  for (const m of ['patient', 'inventory']) logEls[m].hidden = m !== mode;
  $('#chat-title').textContent = mode === 'inventory' ? 'Inventory assistant' : 'Ask the agent';
  $('#chat-input').placeholder = mode === 'patient' && openPatientId
    ? `Ask about ${openPatientId}…`
    : PLACEHOLDERS[mode];
  $('#chat-summary').textContent = SUMMARY_LABELS[mode];
  $('#chat-log').scrollTop = $('#chat-log').scrollHeight;
}

async function sendChat(message) {
  const mode = chatMode;
  const hist = histories[mode];
  ensureLogEls();
  const add = (role, text) => appendMsg(mode, role, text);

  add('user', message);
  hist.push({ role: 'user', content: message });
  const input = $('#chat-input');
  const sendBtn = $('#chat-send');
  const summaryBtn = $('#chat-summary');
  input.value = '';
  input.disabled = sendBtn.disabled = summaryBtn.disabled = true;

  const bubble = add('assistant', '');
  let answer = '';
  let toolEl = null;

  try {
    const res = await apiFetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message,
        history: hist.slice(0, -1),
        patient_id: mode === 'patient' ? openPatientId : '',
        mode,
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
            if (!toolEl) toolEl = add('tool', '');
            toolEl.textContent = `calling tool: ${names}`;
          }
        } else if (evt.type === 'error') {
          bubble.className = 'msg error';
          bubble.textContent = evt.content;
        }
        $('#chat-log').scrollTop = $('#chat-log').scrollHeight;
      }
    }
    if (answer) hist.push({ role: 'assistant', content: answer });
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
function attachSuggest(input, list, onChoose, options = {}) {
  const kind = options.kind === 'name' ? 'name' : 'id';
  let items = [];
  let index = -1;
  let timer = null;

  // The query term and a guard for whether a search is worth running.
  function queryTerm() {
    return kind === 'name' ? input.value.trim() : input.value.replace(/[-\s]/g, '');
  }
  function queryOk(term) {
    return kind === 'name' ? term.length >= 2 : /^\d+$/.test(term);
  }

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
        choose(row);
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
    const typed = queryTerm();
    if (!queryOk(typed)) {
      hide();
      return;
    }
    const res = await apiFetch(`/api/patients?q=${encodeURIComponent(typed)}`);
    const rows = await res.json().catch(() => []);
    if (queryTerm() !== typed) return;
    render(Array.isArray(rows) ? rows : []);
  }

  function choose(row) {
    input.value = kind === 'name' ? row.name : row.id;
    hide();
    onChoose(row);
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
      choose(items[index]);
    } else if (event.key === 'Escape') {
      hide();
    }
  });
  input.addEventListener('blur', () => setTimeout(hide, 150));

  return { refresh, hide, choose, getItems: () => items };
}

const patientSuggest = attachSuggest($('#patient-id'), $('#patient-suggest'), (row) => loadPatient(row.id));
const waitSuggest = attachSuggest($('#wait-id'), $('#wait-suggest'), (row) => {
  $('#wait-name').value = row.name;
  $('#wait-reason').focus();
});
const waitNameSuggest = attachSuggest($('#wait-name'), $('#wait-name-suggest'), (row) => {
  $('#wait-id').value = row.id;
  $('#wait-reason').focus();
}, { kind: 'name' });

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
  if (items.length === 1) patientSuggest.choose(items[0]);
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
  $('#wait-id').value = '';
  $('#wait-name').value = '';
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
$('#inventory-filter').addEventListener('input', applyInventoryFilter);
$('#ledger-filter').addEventListener('input', applyLedgerFilter);
$('#stock-med').addEventListener('change', updateStockCurrent);

$('#staff-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  setMsg($('#staff-msg'), '');
  const res = await apiFetch('/api/staff', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: $('#staff-username').value,
      password: $('#staff-password').value,
      display_name: $('#staff-display').value,
      role: $('#staff-role').value,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    setMsg($('#staff-msg'), data.error || 'Could not add the user', true);
    return;
  }
  $('#staff-form').reset();
  setMsg($('#staff-msg'), `Added ${data.username} (${data.role}).`);
  loadStaff();
});

$('#staff-refresh').addEventListener('click', loadStaff);

function openPwDialog() {
  setMsg($('#pw-msg'), '');
  $('#pw-form').reset();
  $('#pw-screen').hidden = false;
  $('#pw-current').focus();
}

function closePwDialog() {
  $('#pw-screen').hidden = true;
}

$('#change-pw-btn').addEventListener('click', openPwDialog);
$('#pw-cancel').addEventListener('click', closePwDialog);
$('#pw-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  setMsg($('#pw-msg'), '');
  const next = $('#pw-new').value;
  if (next !== $('#pw-confirm').value) {
    setMsg($('#pw-msg'), 'The new passwords do not match', true);
    return;
  }
  const res = await apiFetch('/api/me/password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ current_password: $('#pw-current').value, new_password: next }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    setMsg($('#pw-msg'), data.error || 'Could not change the password', true);
    return;
  }
  closePwDialog();
});

const SUMMARY_PROMPT = 'Summarize this patient crisply. Start with a short "Cautions" section (allergies, medicines to avoid, anything due for review), then a brief "Overview" (main ongoing conditions and how they have trended, current medicines). Use short bullet points, at most 3-4 per section, under about 150 words total. Skip routine findings and add no preamble. If a section has nothing notable, write "None".';

const INVENTORY_SUMMARY_PROMPT = 'Give an inventory summary. Start with a "Cautions" section at the very top: medicines that are low or out of stock, and anything unusual in recent stock movements. Then give the overview: overall stock levels and notable recent receipts or adjustments. Keep it concise.';

$('#chat-summary').addEventListener('click', () => {
  if (chatMode === 'inventory') {
    $('#chat-input').value = INVENTORY_SUMMARY_PROMPT;
    sendChat(INVENTORY_SUMMARY_PROMPT);
    return;
  }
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

// Build one card per patient visit, listing that visit's medicine lines.
function renderDispense(rows) {
  const list = $('#dispense-list');
  list.replaceChildren();
  if (!rows.length) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'Nothing to prepare.';
    list.appendChild(p);
    return;
  }

  // Group lines by visit, preserving the server's ordering.
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.visit_id)) groups.set(row.visit_id, []);
    groups.get(row.visit_id).push(row);
  }

  for (const [visitId, lines] of groups) {
    const first = lines[0];
    const pending = lines.filter((l) => l.dispense_status === 'pending');

    const card = document.createElement('article');
    card.className = 'rx-card';

    const head = document.createElement('div');
    head.className = 'rx-head';

    const who = document.createElement('div');
    who.className = 'rx-who';
    const name = document.createElement('strong');
    name.textContent = first.patient_name;
    const meta = document.createElement('span');
    meta.className = 'rx-meta';
    meta.textContent = `${first.patient_id} · ${first.visit_number} · ${fmtWhen(first.visit_date)}`;
    who.append(name, meta);
    if (first.allergies && first.allergies !== 'None') {
      const allergy = document.createElement('span');
      allergy.className = 'allergy rx-allergy';
      allergy.textContent = `Allergies: ${first.allergies}`;
      who.appendChild(allergy);
    }
    head.appendChild(who);

    if (pending.length) {
      const prepareAll = document.createElement('button');
      prepareAll.type = 'button';
      prepareAll.className = 'ghost-btn';
      prepareAll.textContent = pending.length > 1 ? `Prepare all (${pending.length})` : 'Prepare';
      prepareAll.addEventListener('click', () => prepareVisit(visitId));
      head.appendChild(prepareAll);
    }
    card.appendChild(head);

    for (const line of lines) {
      const item = document.createElement('div');
      item.className = 'rx-line';

      const med = document.createElement('div');
      med.className = 'rx-med';
      const medName = document.createElement('span');
      medName.className = 'rx-med-name';
      medName.textContent = line.medication_name;
      const medDetail = document.createElement('span');
      medDetail.className = 'rx-med-detail';
      medDetail.textContent = `${line.dose} · ${line.frequency} · ${line.duration}`;
      med.append(medName, medDetail);
      item.appendChild(med);

      const right = document.createElement('div');
      right.className = 'rx-line-right';
      if (line.dispense_status === 'pending') {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'ghost-btn';
        button.textContent = 'Prepared';
        button.addEventListener('click', () => markPrepared(line.id));
        right.appendChild(button);
      } else {
        const done = document.createElement('span');
        done.className = 'rx-done';
        const by = line.prepared_by_name ? ` by ${line.prepared_by_name}` : '';
        done.textContent = `Prepared${by} · ${fmtWhen(line.prepared_at)}`;
        right.appendChild(done);
      }
      item.appendChild(right);
      card.appendChild(item);
    }

    list.appendChild(card);
  }
}

async function loadDispense() {
  const data = await refreshDispenseCount();
  renderDispense((data && data.rows) || []);
}

async function prepareVisit(visitId) {
  setMsg($('#dispense-msg'), '');
  const res = await apiFetch(`/api/dispense/visit/${encodeURIComponent(visitId)}/prepare`, { method: 'POST' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    setMsg($('#dispense-msg'), data.error || 'Could not prepare the medicines', true);
    return;
  }
  await loadDispense();
}

// ---- Inventory -------------------------------------------------------------

let inventoryRows = [];

// Show the current on-hand quantity for the medicine chosen in the stock form.
function updateStockCurrent() {
  const id = $('#stock-med').value;
  const row = inventoryRows.find((item) => item.id === id);
  $('#stock-current').textContent = row ? String(row.on_hand) : '—';
}

// Load a medicine into the stock form and jump to that sub-tab for a quick update.
function pickStockMedicine(id) {
  $('#stock-med').value = id;
  updateStockCurrent();
  selectSubtab(document.querySelector('#panel-inventory .subtabs'), 'stock');
  $('#stock-qty').focus();
}

function renderInventory(rows) {
  const body = $('#inventory-body');
  body.replaceChildren();
  if (!rows.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 4;
    td.className = 'muted';
    td.textContent = $('#inventory-filter').value.trim() ? 'No medicines match the filter.' : 'No medicines yet.';
    tr.appendChild(td);
    body.appendChild(tr);
    return;
  }
  for (const row of rows) {
    const tr = document.createElement('tr');
    tr.className = 'row-pick';
    tr.title = 'Load into Receive or adjust stock';
    tr.addEventListener('click', () => pickStockMedicine(row.id));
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

function applyInventoryFilter() {
  const q = $('#inventory-filter').value.trim().toLowerCase();
  const rows = q
    ? inventoryRows.filter((row) => `${row.name} ${row.strength} ${row.form}`.toLowerCase().includes(q))
    : inventoryRows;
  renderInventory(rows);
}

let ledgerRows = [];

function applyLedgerFilter() {
  const q = $('#ledger-filter').value.trim().toLowerCase();
  const rows = q
    ? ledgerRows.filter((row) => `${row.medication_name} ${row.reason} ${row.note} ${row.actor_name}`.toLowerCase().includes(q))
    : ledgerRows;
  renderLedger(rows);
}

function renderLedger(rows) {
  const body = $('#ledger-body');
  body.replaceChildren();
  if (!rows.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.className = 'muted';
    td.textContent = $('#ledger-filter').value.trim() ? 'No transactions match the filter.' : 'No transactions yet.';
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
    apiFetch('/api/inventory/ledger?limit=100').then((r) => r.json()).catch(() => ({ rows: [] })),
  ]);
  inventoryRows = inv.rows || [];
  applyInventoryFilter();
  updateStockCurrent();
  ledgerRows = ledger.rows || [];
  applyLedgerFilter();
}

// ---- Staff accounts --------------------------------------------------------

function staffRow(row) {
  const tr = document.createElement('tr');
  const username = document.createElement('td');
  username.textContent = row.username;
  const display = document.createElement('td');
  display.textContent = row.display_name;
  const role = document.createElement('td');
  role.textContent = row.role;
  const actions = document.createElement('td');
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'ghost-btn';
  edit.textContent = 'Edit';
  edit.addEventListener('click', () => tr.replaceWith(staffEditRow(row)));
  actions.appendChild(edit);
  tr.append(username, display, role, actions);
  return tr;
}

function staffEditRow(row) {
  const tr = document.createElement('tr');
  const username = document.createElement('td');
  username.textContent = row.username;

  const display = document.createElement('td');
  const displayInput = document.createElement('input');
  displayInput.type = 'text';
  displayInput.value = row.display_name;
  displayInput.maxLength = 80;
  display.appendChild(displayInput);

  const role = document.createElement('td');
  const roleSelect = document.createElement('select');
  for (const value of ['doctor', 'nurse']) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value;
    if (value === row.role) option.selected = true;
    roleSelect.appendChild(option);
  }
  role.appendChild(roleSelect);

  const actions = document.createElement('td');
  actions.className = 'row-actions';
  const password = document.createElement('input');
  password.type = 'text';
  password.placeholder = 'New password (optional)';
  password.maxLength = 100;
  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'ghost-btn';
  save.textContent = 'Save';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'ghost-btn';
  cancel.textContent = 'Cancel';
  save.addEventListener('click', async () => {
    setMsg($('#staff-msg'), '');
    const res = await apiFetch(`/api/staff/${encodeURIComponent(row.username)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        display_name: displayInput.value,
        role: roleSelect.value,
        password: password.value,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg($('#staff-msg'), data.error || 'Could not update the user', true);
      return;
    }
    setMsg($('#staff-msg'), `Updated ${row.username}`);
    loadStaff();
  });
  cancel.addEventListener('click', () => loadStaff());
  actions.append(password, save, cancel);

  tr.append(username, display, role, actions);
  return tr;
}

function renderStaff(rows) {
  const body = $('#staff-body');
  body.replaceChildren();
  if (!rows.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 4;
    td.className = 'muted';
    td.textContent = 'No staff accounts.';
    tr.appendChild(td);
    body.appendChild(tr);
    return;
  }
  for (const row of rows) body.appendChild(staffRow(row));
}

async function loadStaff() {
  const res = await apiFetch('/api/staff');
  const data = await res.json().catch(() => ({ rows: [] }));
  renderStaff(data.rows || []);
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
  tab.addEventListener('click', () => selectSubtab(tab.closest('.subtabs'), tab.dataset.subtab));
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
  $('#user-name').textContent = user.display_name;
  $('#user-role').textContent = user.role;
  $('#user-avatar').textContent = initials(user.display_name);
  document.body.classList.toggle('role-nurse', user.role === 'nurse');
  document.body.classList.toggle('role-doctor', user.role === 'doctor');
  if (user.role === 'nurse') selectSubtab(document.querySelector('#panel-patients .subtabs'), 'history');
  loadMedications().catch(() => setMsg($('#load-msg'), 'Could not load the formulary', true));
  refreshWaitingCount();
  refreshDispenseCount();
  // Open on the waiting list so the morning queue is the first thing you see.
  selectTab('waiting');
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
