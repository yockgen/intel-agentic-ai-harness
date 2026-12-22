// Copyright (C) 2026 Intel Corporation
// SPDX-License-Identifier: MIT

// Clinic chart MCP server (stdio). Hermes spawns this as a child process and
// exposes these tools to the agent. It reads the same SQLite file the web
// server writes (set via SQLITE_DB). Every tool is read-only.

const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { CallToolRequestSchema, ListToolsRequestSchema } = require('@modelcontextprotocol/sdk/types.js');

const db = require('./db');

const TOOLS = [
  {
    name: 'get_patient_chart',
    description: 'Chart for one patient ID: identity, allergies, visits, doctor remarks, and prescriptions. Use this to summarize illnesses and prescriptions.',
    inputSchema: {
      type: 'object',
      properties: {
        patient_id: { type: 'string', description: 'Malaysian IC, 12 digits. The first 6 are the date of birth as YYMMDD, for example 780412075030.' },
      },
      required: ['patient_id'],
    },
  },
  {
    name: 'get_waiting_list',
    description: 'People waiting or in a room, plus anyone marked done today. Use this for who is waiting or who is next.',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'get_dispense_queue',
    description: 'Medicines the nurse still needs to prepare, plus lines prepared today. Pending lines come from visits the doctor just saved.',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'get_inventory',
    description: 'Medicine stock on hand for every formulary item. Use this for how much of a medicine is in stock.',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'get_inventory_ledger',
    description: 'Recent stock transactions (receive, adjust, opening, new medicine) with the amount changed, who made it, when, and why. Use this for stock movement history and audit questions.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'How many of the most recent transactions to return (default 50, max 200).' },
      },
    },
  },
  {
    name: 'search_medications',
    description: 'Search the clinic formulary by name, strength, or form',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Medication name or strength. Empty returns the full formulary.' },
      },
    },
  },
  {
    name: 'list_recent_visits',
    description: 'Visits across the clinic. For who was seen today, use days=0. Today is known server-side.',
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'number', description: 'Days to look back from today (0 = today only). Default 0.' },
      },
    },
  },
  {
    name: 'get_schema',
    description: 'View the database schema (table definitions)',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'run_query',
    description: 'Run an ad-hoc read-only SQL query (single SELECT only)',
    inputSchema: {
      type: 'object',
      properties: {
        sql: { type: 'string', description: 'A single SELECT statement' },
      },
      required: ['sql'],
    },
  },
];

function handleTool(name, args) {
  switch (name) {
    case 'get_patient_chart':
      if (!args.patient_id) return { error: 'patient_id is required' };
      return db.getPatientChart(args.patient_id) || { error: 'Patient not found' };
    case 'get_waiting_list':
      return { waiting_count: db.waitingCount(), rows: db.listWaiting() };
    case 'get_dispense_queue':
      return { pending_count: db.pendingDispenseCount(), rows: db.listDispense() };
    case 'get_inventory':
      return { rows: db.listInventory() };
    case 'get_inventory_ledger':
      return { rows: db.listInventoryLedger(args.limit) };
    case 'search_medications':
      return db.searchMedications(args);
    case 'list_recent_visits':
      return db.listRecentVisits(args.days != null ? args.days : 0);
    case 'get_schema':
      return db.getSchema();
    case 'run_query':
      return db.runSelect(args.sql);
    default:
      return { error: `Unknown tool: ${name}` };
  }
}

async function main() {
  db.open();
  const server = new Server(
    { name: 'clinic-chart-mcp', version: '1.0.0' },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    try {
      const result = handleTool(name, args || {});
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      return { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true };
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[clinic-chart-mcp] ready');
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[clinic-chart-mcp] fatal:', err);
    process.exit(1);
  });
}

module.exports = { TOOLS, handleTool };
