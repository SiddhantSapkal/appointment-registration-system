# Appointment Registration & Notification System

Repository: https://github.com/SiddhantSapkal/appointment-registration-system

A small Appointment Registration and Notification System built for the KeshavSoft Practical Developer Assessment.

It provides two interfaces:

- **Doctor / Registration Interface** (`/`): register patients, generate appointment numbers, view appointments, call appointments, and update status.
- **Display Interface** (`/display.html`): shows the currently called appointment in real time and plays a notification sound when a new appointment is called.

## Features

- Register a patient with **name** and **mobile number**
- Auto-generate an appointment number (`APT-001`, `APT-002`, ...)
- Save appointment details in a JSON file (`data/appointments.json`)
- Display registered appointments in a table (with current "Now Serving" highlight)
- Call an appointment with a **Call** button, **Recall**, **Call Next**, and quick **Complete**
- Update appointment status: **Waiting**, **Called**, **Completed** (plus **Missed** extra status)
- Real contact actions from doctor screen: **Phone** (`tel:`) and **WhatsApp** links for the patient's mobile number
- Live display screen updates when the doctor calls an appointment (WebSocket primary, SSE fallback)
- Current appointment recovery after browser refresh (state is read from server/JSON)
- Notification chime + voice announcement on the display screen when a new appointment is called (bonus)
- "Test Announcement" and **Fullscreen** controls on display
- "Next Waiting" queue panel and recent-calls panel on display
- Supports multiple display screens connected at the same time (broadcast to WS/SSE clients)

## Tech Stack

- **Backend:** Node.js (built-in `http`, `fs`, `path` modules)
- **Frontend:** HTML, CSS, JavaScript (no framework)
- **Data storage:** JSON file (`data/appointments.json`)
- **Real-time communication:** WebSocket (`ws` on server, browser WebSocket on display) with SSE fallback (`/api/events`)
- **Notification sound / announcement:** Web Audio API (chime) + browser SpeechSynthesis (voice announcement)
- **KeshavSoft library:** `json-write-path` (npm) for JSONPath-based appointment field updates

Dependencies:
- `json-write-path` (KeshavSoft) — JSONPath-based JSON mutation for appointment status updates.
- `ws` — WebSocket server for real-time display updates (bonus). SSE fallback is also implemented.

## KeshavSoft Libraries / Repositories Reviewed and Used

Primary resource explored: https://github.com/keshavsoft

### Repositories reviewed

| Repository | What it provides | How it was used / considered |
|---|---|---|
| [`keshavsoft/json-write-path`](https://github.com/keshavsoft/json-write-path) | Declarative in-memory JSON mutation using JSONPath (`npm: json-write-path`) | **Used (runtime dependency).** The backend uses `writePath(...)` to locate an appointment by `id` (JSONPath) and update fields like `status`, `calledAt`, and `completedAt` before saving the JSON file. |
| [`keshavsoft/json-traversal-core`](https://github.com/keshavsoft/json-traversal-core) | JSON tree traversal utility (used by KeshavSoft JSON tooling) | Reviewed as a related KeshavSoft building block; `json-write-path` is built on this ecosystem. |
| [`keshavsoft/json-api-builder`](https://github.com/keshavsoft/json-api-builder) | Generates backend project structure/routes from JSON/ESTree definitions | Reviewed as a KeshavSoft backend scaffolding tool. Useful for larger generated APIs, but this assessment asks for a small, understandable working implementation, so a minimal hand-written Node.js server was chosen. |
| [`keshavsoft/appointment-notifier-v1`](https://github.com/keshavsoft/appointment-notifier-v1) | Reference appointment notifier project in the KeshavSoft org | Reviewed to understand the domain and expected UX. Not used as a ready-made solution; this project is an independent implementation. |
| [`keshavsoft/appointment-booking`](https://github.com/keshavsoft/appointment-booking) | Appointment booking sample | Reviewed for context only; not copied. |

### KeshavSoft packages/libraries used

- **`json-write-path`** (KeshavSoft, npm/GitHub) â€” used in `app.js` for JSONPath-based appointment field updates during call/status changes.

### External dependencies

- **`json-write-path`** (KeshavSoft package) ? required for JSONPath-based appointment updates.
- **`ws`** (third-party npm package) ? required for the WebSocket real-time channel (`/ws`) bonus. SSE fallback is also implemented using standard Node/browser APIs.

## Application Architecture

```text
appointment-system/
â”œâ”€â”€ app.js                  # Node.js HTTP server (API + static file serving + SSE)
â”œâ”€â”€ package.json
â”œâ”€â”€ README.md
â”œâ”€â”€ data/
â”‚   â””â”€â”€ appointments.json   # JSON data store
â””â”€â”€ public/
    â”œâ”€â”€ index.html          # Doctor / Registration interface
    â”œâ”€â”€ doctor.js           # Doctor UI logic (register, list, call, status update)
    â”œâ”€â”€ display.html        # Waiting-area display interface
    â”œâ”€â”€ display.js          # Display UI logic (SSE updates, sound notification)
    â””â”€â”€ styles.css          # Shared styles
```

### Backend (`app.js`)

- Serves static files from `public/`.
- Exposes JSON APIs:
  - `GET /api/appointments` - list appointments
  - `POST /api/appointments` - register a new appointment (validates input, generates number, saves to JSON)
  - `POST /api/appointments/call-next` - call the next waiting appointment
  - `POST /api/appointments/:id/call` - mark appointment as Called and set it as the current appointment
  - `POST /api/appointments/:id/status` - update status (`Waiting` / `Called` / `Completed` / `Missed`)
  - `GET /api/current` - return the currently called appointment
  - `GET /api/events` - SSE stream for real-time display updates
  - `WS /ws` - WebSocket stream for real-time display updates (bonus)
- Uses the KeshavSoft `json-write-path` package to update appointment fields by JSONPath (`status`, `calledAt`, `completedAt`) before persisting.
- Persists data in `data/appointments.json` using atomic file writes (temp file + rename).
- Broadcasts state changes to connected display/doctor clients via WebSocket and SSE.

### Frontend

- **Doctor page (`index.html` + `doctor.js`)**
  - Registration form posts to `/api/appointments`.
  - Loads and renders appointments from `/api/appointments`.
  - Call button posts to `/api/appointments/:id/call`.
  - Status dropdown posts to `/api/appointments/:id/status`.
  - Listens to SSE for cross-tab updates.

- **Display page (`display.html` + `display.js`)**
  - Connects to `/ws` (WebSocket) with SSE fallback (`/api/events`).
  - Renders the current called appointment (name, number, status).
  - Shows next-waiting queue and recent calls.
  - Recovers current state on load/refresh via API/real-time initial state.
  - Plays a chime (Web Audio API) and voice announcement (SpeechSynthesis) when a `called` event is received.

### Data model (`data/appointments.json`)

```json
{
  "lastNumber": 1,
  "currentCalledId": "APT-001",
  "appointments": [
    {
      "id": "APT-001",
      "number": 1,
      "name": "Patient Name",
      "mobile": "9876543210",
      "status": "Waiting | Called | Completed",
      "createdAt": "ISO timestamp",
      "calledAt": "ISO timestamp or null",
      "completedAt": "ISO timestamp or null"
    }
  ]
}
```

## Setup and Run

### Prerequisites

- Node.js 18+ (Node 20+ recommended)
- npm (included with Node.js)
- Git (for cloning/submission)

### Install

Install dependencies (includes the KeshavSoft `json-write-path` package):

```bash
npm install
```

### Run

```bash
npm start
```

The server starts at:

- Doctor/Registration: http://localhost:3000/
- Display screen: http://localhost:3000/display.html

### Manual test flow

1. Open the doctor page at `http://localhost:3000/`.
2. Register a patient (name + mobile).
3. Confirm the appointment appears in the table with a generated number.
4. Open the display page at `http://localhost:3000/display.html`.
5. Click **Call** for an appointment in the doctor page.
6. Confirm the display page updates and plays a notification sound (ensure sound is enabled and the page has had a user interaction).
7. Change status to **Completed** from the doctor page and confirm the display shows the updated status.

## Screenshots

Screenshots of both interfaces are included in the `screenshots/` folder:

- `screenshots/doctor-interface.png` - Doctor/Registration interface
- `screenshots/display-interface.png` - Display interface (Now Serving)

## Notes

- The display uses browser audio/speech; most browsers require a user interaction before sound can play. Use the **Test Announcement** button (or click/tap the page once) to enable audio.
- Multiple display screens can be opened at the same time; all receive live updates via SSE.
- Data is stored locally in `data/appointments.json`.
- The implementation is intentionally small and readable for assessment review.


