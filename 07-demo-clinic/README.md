<!-- Copyright (C) 2026 Intel Corporation / SPDX-License-Identifier: MIT -->

# Northline Clinic — chart, waiting list, and agent demo

A small clinic demo: a nurse registers a patient and adds them to the waiting
list, a doctor opens the chart by patient ID, and a chatbot summarizes that
patient's illnesses, prescriptions, and remarks. It runs as **one container**
with its own SQLite file. It does not share a process, database, image, or port
with any other demo.

## The three pieces

1. **Web server** — the container's main process (`server/server.js`). Serves
   the clinic UI (`public/`), the REST API, and a streaming **chat proxy**
   (`/api/chat`) that forwards to the Hermes gateway with `HERMES_API_KEY`.
   Loopback-only (host networking), default port **3002**.
2. **Chart MCP server** (`server/mcp-server.js`) — runs **inside the same
   container**. Hermes spawns `server/mcp-stdio.sh`, which execs the MCP server
   over stdio. Tools: `get_patient_chart`, `get_waiting_list`,
   `search_medications`, `get_dispense_queue`, `get_inventory`, `get_inventory_ledger`, `list_recent_visits` (`days=0` is today), `get_schema`,
   `run_query` (SELECT-only).
3. **Hermes gateway** — the agent runtime already listening on port **3001**.
   `./deploy.sh up` registers the `clinic-chart` MCP entry and reloads the gateway.
   It does not start a second gateway and does not change any other demo.

The web server and the MCP server share `clinic.db` inside this container
(`/app/server/data/clinic.db`). On start it is seeded with 8 fictional patients
(12-digit Malaysian IDs such as `780412075030`), a 12-item formulary with opening stock, scripted visits, and a few people
already waiting. Every `up` recreates the container, so the database is
**ephemeral**.

```mermaid
flowchart LR
  subgraph host [host]
    browser["Clinic UI"]
    gw["Hermes gateway :3001"]
    bridge["mcp-stdio.sh"]
  end
  subgraph clinic [clinic container]
    server["Express server :3002"]
    mcp["chart MCP server"]
    db[("SQLite clinic.db")]
    server --> db
    mcp --> db
  end
  browser -->|"/api/* and /api/chat (SSE)"| server
  server -->|"/v1/chat/completions"| gw
  gw --> bridge -->|"runtime exec -i"| mcp
```

## Sign in

The demo opens on a login screen. Two seeded accounts:

| Username | Password | Role | Can do |
|---|---|---|---|
| `doctor` | `doctor` | Doctor (Dr. Chen) | Everything, including New visit, prescriptions, and the chatbot. |
| `nurse` | `nurse` | Nurse (Nurse Lee) | Waiting list, register, prepare medicine, reading a chart, and the inventory assistant. No New visit, no prescriptions, no patient chatbot. |

Roles are enforced on the API, not only in the UI: `POST /api/visits` and the
patient chatbot (`POST /api/chat` without `mode: "inventory"`) return 403 for a
nurse, staff administration (`/api/staff`) is doctor-only, and every other
`/api/*` call needs a session. The inventory assistant (`POST /api/chat` with
`mode: "inventory"`) is allowed for both roles. Sessions are in
memory, so a restart signs everyone out. Passwords are hashed with scrypt
(Node's built-in crypto, per-user salt); the seed writes the demo passwords in
the clear and the app hashes them the first time the database is opened.

A doctor manages logins from the **Staff** tab (add a user, or edit an
existing one's display name, role, or password). Any signed-in user can change
their own password from the **Change password** control in the header. There is
no email recovery: if someone is locked out, a doctor sets a new password on the
Staff tab.

## Screens

| Tab | Who uses it | What it does |
|---|---|---|
| Patients | Doctor and nurse | Load a chart by patient ID. History and New visit are sub-tabs. New visit (doctor only) is full width, and Save visit stays pinned while medicines are added. A nurse sees History only. |
| Waiting list | Nurse and doctor | A nurse adds an arrival by patient ID and a reason, or removes a mistaken entry. A doctor clicks Call in, which opens the chart and takes the patient off the list. |
| Prepare medicine | Nurse | Medicines from visits the doctor just saved, grouped into one card per patient visit (patient, allergies, visit time). Mark each line prepared, or use Prepare all to clear a whole visit at once. Prepared lines show who prepared them and when. |
| Inventory | Doctor and nurse | Stock on hand per medicine, plus forms to receive or adjust stock and to add a new medicine. Every change is written to an audit ledger with the signed-in user's name. The side chat becomes an inventory assistant on this tab (stock levels, low stock, recent movements, and summaries), usable by both doctor and nurse. |
| Register | Nurse | Create a patient. The new ID is a Malaysian IC whose first 6 digits are the date of birth (YYMMDD). This does not put them in the queue. |
| Staff | Doctor | Add a login (doctor or nurse), or edit an existing one's display name, role, or password. Hidden from nurses. |

The chatbot stays in the right-hand column for a doctor. With a chart open, follow-up questions stay on that patient ID. A nurse does not see the chatbot.

## Run it

This demo is not started by `install.sh`. From this directory, with a Hermes
gateway already running:

```bash
cd 07-demo-clinic
./deploy.sh up
```

Then open http://127.0.0.1:3002 and sign in as `doctor` / `doctor` (or `nurse` / `nurse`). Load `780412075030` (or type `780412` and pick Mei Lin) and ask "summarize this patient's illnesses and prescriptions", or ask "who is waiting?". Call in on the waiting list opens that chart.

### deploy.sh commands

| Command | Does |
|---|---|
| `./deploy.sh up` | prep `.env`, build the image, recreate the container, register the MCP bridge + reload the gateway |
| `./deploy.sh down` | stop + remove the container |
| `./deploy.sh status` | container + health |
| `./deploy.sh logs` | follow container logs |
| `./deploy.sh mcp` | (re)register the MCP bridge + reload the gateway |
| `./deploy.sh gateway <up\|stop\|status>` | manage the Hermes gateway |

`REBUILD_DEMO=Y ./deploy.sh up` forces an image rebuild. The container runtime
is auto-detected (docker, else podman); override with `CLINIC_CONTAINER_RUNTIME`.

## Configuration

`.env` (created by `deploy.sh up`) and the environment:

| Var | Default | Purpose |
|---|---|---|
| `PORT` | `3002` | web server port |
| `HERMES_GATEWAY_URL` | `http://127.0.0.1:3001` | Hermes gateway base URL |
| `HERMES_API_KEY` | (from `~/.hermes/.env`) | bearer token for the gateway |
| `CLINIC_IMAGE` | `clinic:local` | image tag |
| `CLINIC_CONTAINER_NAME` | `clinic` | container name |
| `CLINIC_CONTAINER_RUNTIME` | auto | force `docker` or `podman` |

## Requirements

A **container runtime** (rootless podman or docker) on the host, plus `hermes`,
`yq`, and `jq` for MCP registration. Node.js is **not** required on the host to
run the demo — it runs inside the image. (Node is only needed if you run the
unit tests on the host.)

## Test

Inside the running container:

```bash
docker exec clinic npm --prefix server test   # or: podman exec ...
```

Or on the host (needs Node.js >= 18):

```bash
cd server && npm install && npm test
```
