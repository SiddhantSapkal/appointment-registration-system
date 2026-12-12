import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import writePath from "json-write-path";
import { WebSocketServer } from "ws";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
const DATA_FILE = path.join(__dirname, "data", "appointments.json");
const PUBLIC_DIR = path.join(__dirname, "public");

/** @type {Set<http.ServerResponse>} */
const sseClients = new Set();
/** @type {Set<import('ws').WebSocket>} */
const wsClients = new Set();

function ensureDb() {
  const dir = path.dirname(DATA_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    const initial = { lastNumber: 0, currentCalledId: null, appointments: [] };
    fs.writeFileSync(DATA_FILE, JSON.stringify(initial, null, 2), "utf-8");
  }
}

function readDb() {
  ensureDb();
  const raw = fs.readFileSync(DATA_FILE, "utf-8");
  try {
    const db = JSON.parse(raw);
    if (!db || typeof db !== "object") throw new Error("bad");
    if (!Array.isArray(db.appointments)) db.appointments = [];
    if (typeof db.lastNumber !== "number") db.lastNumber = db.appointments.length;
    if (!("currentCalledId" in db)) db.currentCalledId = null;
    return db;
  } catch {
    const fresh = { lastNumber: 0, currentCalledId: null, appointments: [] };
    writeDb(fresh);
    return fresh;
  }
}

function writeDb(db) {
  ensureDb();
  const tmp = DATA_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), "utf-8");
  fs.renameSync(tmp, DATA_FILE);
}

/**
 * Uses KeshavSoft's json-write-path library to update a field on an appointment
 * located by appointment id (JSONPath lookup inside the db registry).
 */
function setAppointmentField(db, appointmentId, field, value) {
  writePath(
    { db },
    {
      fileName: "db",
      jsonPath: `$..appointments[?(@.id == '${appointmentId}')]`,
      filePath: [field],
      action: "set",
    },
    value
  );
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 1_000_000) {
        reject(new Error("Body too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function broadcast(event, data) {
  const payload = JSON.stringify({ event, data });
  const sseMessage = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

  for (const client of sseClients) {
    try {
      client.write(sseMessage);
    } catch {
      sseClients.delete(client);
    }
  }

  for (const client of wsClients) {
    try {
      if (client.readyState === 1) client.send(payload);
    } catch {
      wsClients.delete(client);
    }
  }
}

function getCurrentAppointment(db) {
  if (!db.currentCalledId) return null;
  return db.appointments.find((a) => a.id === db.currentCalledId) || null;
}

function emitState() {
  const db = readDb();
  broadcast("state", {
    current: getCurrentAppointment(db),
    appointments: db.appointments,
    currentCalledId: db.currentCalledId || null,
  });
}

function serveStatic(req, res, urlPath) {
  let filePath = urlPath === "/" ? "/index.html" : urlPath;
  const safePath = path.normalize(filePath).replace(/^([/\\])+/, "");
  const fullPath = path.join(PUBLIC_DIR, safePath);
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }

  const ext = path.extname(fullPath).toLowerCase();
  const types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
  };
  const contentType = types[ext] || "application/octet-stream";
  const content = fs.readFileSync(fullPath);
  res.writeHead(200, { "Content-Type": contentType, "Content-Length": content.length });
  res.end(content);
}

function normalizeMobile(mobile) {
  return String(mobile || "").trim();
}

function isValidMobile(mobile) {
  return /^[0-9+\-\s]{7,15}$/.test(mobile);
}

function getNextWaiting(db) {
  return [...db.appointments]
    .filter((a) => a.status === "Waiting")
    .sort((a, b) => a.number - b.number)[0] || null;
}

function callAppointmentById(db, id) {
  const appt = db.appointments.find((a) => a.id === id);
  if (!appt) return { error: "Appointment not found.", status: 404 };
  const calledAt = new Date().toISOString();
  setAppointmentField(db, id, "status", "Called");
  setAppointmentField(db, id, "calledAt", calledAt);
  db.currentCalledId = id;
  writeDb(db);
  const updated = readDb().appointments.find((a) => a.id === id);
  emitState();
  broadcast("called", { current: updated });
  return { appointment: updated };
}

async function handleApi(req, res, url) {
  const { pathname } = url;
  const method = req.method || "GET";

  // SSE endpoint
  if (method === "GET" && pathname === "/api/events") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "Access-Control-Allow-Origin": "*",
    });
    res.write("\n");
    sseClients.add(res);
    const db = readDb();
    res.write(
      `event: state\ndata: ${JSON.stringify({
        current: getCurrentAppointment(db),
        appointments: db.appointments,
        currentCalledId: db.currentCalledId || null,
      })}\n\n`
    );
    req.on("close", () => {
      sseClients.delete(res);
    });
    return;
  }

  if (method === "GET" && pathname === "/api/appointments") {
    const db = readDb();
    return sendJson(res, 200, { appointments: db.appointments, currentCalledId: db.currentCalledId });
  }

  if (method === "GET" && pathname === "/api/current") {
    const db = readDb();
    return sendJson(res, 200, { current: getCurrentAppointment(db) });
  }

  if (method === "POST" && pathname === "/api/appointments") {
    let body;
    try {
      body = await readBody(req);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
    const name = String(body.name || "").trim();
    const mobile = normalizeMobile(body.mobile);

    if (!name) return sendJson(res, 400, { error: "Name is required." });
    if (!mobile) return sendJson(res, 400, { error: "Mobile number is required." });
    if (!isValidMobile(mobile)) {
      return sendJson(res, 400, { error: "Enter a valid mobile number (7-15 digits)." });
    }

    const db = readDb();
    db.lastNumber = (db.lastNumber || 0) + 1;
    const appointment = {
      id: `APT-${String(db.lastNumber).padStart(3, "0")}`,
      number: db.lastNumber,
      name,
      mobile,
      status: "Waiting",
      createdAt: new Date().toISOString(),
      calledAt: null,
      completedAt: null,
    };
    db.appointments.push(appointment);
    writeDb(db);
    emitState();
    return sendJson(res, 201, { appointment });
  }

  // POST /api/appointments/call-next
  if (method === "POST" && pathname === "/api/appointments/call-next") {
    const db = readDb();
    const next = getNextWaiting(db);
    if (!next) return sendJson(res, 404, { error: "No waiting appointments." });
    const result = callAppointmentById(db, next.id);
    if (result.error) return sendJson(res, result.status || 400, { error: result.error });
    return sendJson(res, 200, { appointment: result.appointment });
  }

  // POST /api/appointments/:id/call
  const callMatch = pathname.match(/^\/api\/appointments\/([^/]+)\/call$/);
  if (method === "POST" && callMatch) {
    const id = decodeURIComponent(callMatch[1]);
    const db = readDb();
    const result = callAppointmentById(db, id);
    if (result.error) return sendJson(res, result.status || 400, { error: result.error });
    return sendJson(res, 200, { appointment: result.appointment });
  }

  // POST /api/appointments/:id/status
  const statusMatch = pathname.match(/^\/api\/appointments\/([^/]+)\/status$/);
  if (method === "POST" && statusMatch) {
    const id = decodeURIComponent(statusMatch[1]);
    let body;
    try {
      body = await readBody(req);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
    const status = String(body.status || "").trim();
    const allowed = ["Waiting", "Called", "Completed", "Missed"];
    if (!allowed.includes(status)) {
      return sendJson(res, 400, { error: `Status must be one of: ${allowed.join(", ")}` });
    }
    const db = readDb();
    const appt = db.appointments.find((a) => a.id === id);
    if (!appt) return sendJson(res, 404, { error: "Appointment not found." });

    setAppointmentField(db, id, "status", status);
    if (status === "Called") {
      setAppointmentField(db, id, "calledAt", new Date().toISOString());
      db.currentCalledId = id;
    }
    if (status === "Completed") {
      setAppointmentField(db, id, "completedAt", new Date().toISOString());
    }
    writeDb(db);

    const updated = readDb().appointments.find((a) => a.id === id);
    emitState();
    if (status === "Called") {
      broadcast("called", { current: updated });
    }
    return sendJson(res, 200, { appointment: updated });
  }

  return sendJson(res, 404, { error: "Not found" });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || `localhost:${PORT}`}`);

    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }

    if (req.method === "GET") {
      serveStatic(req, res, url.pathname);
      return;
    }

    res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Method not allowed");
  } catch (err) {
    console.error("Server error:", err);
    if (!res.headersSent) {
      sendJson(res, 500, { error: "Internal server error" });
    } else {
      res.end();
    }
  }
});

// WebSocket channel (bonus) - mirrors SSE state/called events.
const wss = new WebSocketServer({ server, path: "/ws" });
wss.on("connection", (socket) => {
  wsClients.add(socket);
  try {
    const db = readDb();
    socket.send(JSON.stringify({
      event: "state",
      data: {
        current: getCurrentAppointment(db),
        appointments: db.appointments,
        currentCalledId: db.currentCalledId || null,
      },
    }));
  } catch {
    // ignore
  }

  socket.on("close", () => wsClients.delete(socket));
  socket.on("error", () => wsClients.delete(socket));
});

server.listen(PORT, () => {
  console.log(`Appointment system running at http://localhost:${PORT}`);
  console.log(`Doctor/Registration: http://localhost:${PORT}/`);
  console.log(`Display screen:      http://localhost:${PORT}/display.html`);
});
