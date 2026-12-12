(() => {
  const form = document.getElementById("register-form");
  const nameInput = document.getElementById("patient-name");
  const mobileInput = document.getElementById("patient-mobile");
  const registerBtn = document.getElementById("register-btn");
  const messageEl = document.getElementById("form-message");
  const tbody = document.getElementById("appointments-body");
  const refreshBtn = document.getElementById("refresh-btn");
  const statTotal = document.getElementById("stat-total");
  const statWaiting = document.getElementById("stat-waiting");
  const statCompleted = document.getElementById("stat-completed");
  const nowServingEl = document.getElementById("doctor-now-serving");
  const nowServingMetaEl = document.getElementById("doctor-now-serving-meta");
  const nowServingStatusEl = document.getElementById("doctor-now-serving-status");

  let appointments = [];
  let currentCalledId = null;

  function showMessage(text, type) {
    messageEl.textContent = text;
    messageEl.className = `message show ${type}`;
  }

  function clearMessage() {
    messageEl.textContent = "";
    messageEl.className = "message";
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function statusBadge(status) {
    const cls =
      status === "Called" ? "badge-called" :
      status === "Completed" ? "badge-completed" :
      "badge-waiting";
    return `<span class="badge ${cls}">${escapeHtml(status)}</span>`;
  }

  function formatTime(iso) {
    if (!iso) return "";
    try {
      const d = new Date(iso);
      return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    } catch {
      return "";
    }
  }

  function renderStats() {
    const total = appointments.length;
    const waiting = appointments.filter((a) => a.status === "Waiting").length;
    const completed = appointments.filter((a) => a.status === "Completed").length;
    statTotal.textContent = String(total);
    statWaiting.textContent = String(waiting);
    statCompleted.textContent = String(completed);
  }

  function renderAppointments() {
    renderStats();

    if (!appointments.length) {
      tbody.innerHTML = '<tr class="empty-row"><td colspan="5">No appointments registered yet.</td></tr>';
      return;
    }

    // newest first for convenience
    const rows = [...appointments].sort((a, b) => b.number - a.number);
    tbody.innerHTML = rows.map((a) => {
      const time = a.calledAt ? `Called ${formatTime(a.calledAt)}` : (a.createdAt ? `Registered ${formatTime(a.createdAt)}` : "");
      const callDisabled = a.status === "Completed" ? "disabled" : "";
      const callLabel = a.status === "Called" ? "Call Again" : "Call";
      const isCurrent = a.id === currentCalledId;
      return `
        <tr data-id="${escapeHtml(a.id)}" style="${isCurrent ? "background:#f0f9f4;" : ""}">
          <td class="mono">${escapeHtml(a.id)}${isCurrent ? '<div style="font-size:11px;color:#1a7a52;font-weight:700;margin-top:4px;">NOW SERVING</div>' : ""}</td>
          <td>
            <div>${escapeHtml(a.name)}</div>
            <div class="muted" style="font-size:12px;margin-top:2px;">${escapeHtml(time)}</div>
          </td>
          <td class="mono">${escapeHtml(a.mobile)}</td>
          <td>
            <div style="display:flex;flex-direction:column;gap:8px;align-items:flex-start;">
              ${statusBadge(a.status)}
              <select class="status-select" data-action="status" data-id="${escapeHtml(a.id)}" aria-label="Update status for ${escapeHtml(a.name)}">
                <option value="Waiting" ${a.status === "Waiting" ? "selected" : ""}>Waiting</option>
                <option value="Called" ${a.status === "Called" ? "selected" : ""}>Called</option>
                <option value="Completed" ${a.status === "Completed" ? "selected" : ""}>Completed</option>
              </select>
            </div>
          </td>
          <td>
            <div class="action-cell">
              <button type="button" class="btn btn-call" data-action="call" data-id="${escapeHtml(a.id)}" ${callDisabled}>${callLabel}</button>
            </div>
          </td>
        </tr>
      `;
    }).join("");
  }

  function renderNowServing() {
    const current = appointments.find((a) => a.id === currentCalledId) || null;
    if (!current) {
      nowServingEl.textContent = "No appointment called";
      nowServingMetaEl.textContent = "Call a patient from the list to update the display screen.";
      nowServingStatusEl.innerHTML = "";
      return;
    }
    nowServingEl.textContent = `${current.id} — ${current.name}`;
    nowServingMetaEl.textContent = `Token ${current.number} • Mobile ${current.mobile}`;
    nowServingStatusEl.innerHTML = statusBadge(current.status);
  }

  async function loadAppointments() {
    try {
      const res = await fetch("/api/appointments", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load appointments.");
      appointments = Array.isArray(data.appointments) ? data.appointments : [];
      currentCalledId = data.currentCalledId || null;
      renderAppointments();
      renderNowServing();
    } catch (err) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="5">Could not load appointments. ${escapeHtml(err.message)}</td></tr>`;
    }
  }

  async function registerPatient(event) {
    event.preventDefault();
    clearMessage();

    const name = nameInput.value.trim();
    const mobile = mobileInput.value.trim();
    if (!name) {
      showMessage("Please enter the patient name.", "error");
      nameInput.focus();
      return;
    }
    if (!mobile) {
      showMessage("Please enter the mobile number.", "error");
      mobileInput.focus();
      return;
    }

    registerBtn.disabled = true;
    registerBtn.textContent = "Registering...";
    try {
      const res = await fetch("/api/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, mobile }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Registration failed.");

      const appt = data.appointment;
      showMessage(`Appointment registered: ${appt.name} (${appt.id}).`, "success");
      form.reset();
      nameInput.focus();
      await loadAppointments();
    } catch (err) {
      showMessage(err.message || "Registration failed.", "error");
    } finally {
      registerBtn.disabled = false;
      registerBtn.textContent = "Register & Generate Number";
    }
  }

  async function callAppointment(id) {
    try {
      const res = await fetch(`/api/appointments/${encodeURIComponent(id)}/call`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to call appointment.");
      await loadAppointments();
    } catch (err) {
      alert(err.message || "Failed to call appointment.");
    }
  }

  async function updateStatus(id, status) {
    try {
      const res = await fetch(`/api/appointments/${encodeURIComponent(id)}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update status.");
      await loadAppointments();
    } catch (err) {
      alert(err.message || "Failed to update status.");
      await loadAppointments();
    }
  }

  tbody.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const btn = target.closest("[data-action='call']");
    if (!(btn instanceof HTMLElement)) return;
    const id = btn.getAttribute("data-id");
    if (id) callAppointment(id);
  });

  tbody.addEventListener("change", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLSelectElement)) return;
    if (target.getAttribute("data-action") !== "status") return;
    const id = target.getAttribute("data-id");
    const status = target.value;
    if (id && status) updateStatus(id, status);
  });

  refreshBtn.addEventListener("click", () => {
    clearMessage();
    loadAppointments();
  });
  form.addEventListener("submit", registerPatient);

  // Keep in sync across tabs/windows (doctor + display)
  function connectSse() {
    try {
      const source = new EventSource("/api/events");
      source.addEventListener("state", (e) => {
        try {
          const payload = JSON.parse(e.data);
          if (Array.isArray(payload.appointments)) {
            appointments = payload.appointments;
          }
          if (Object.prototype.hasOwnProperty.call(payload || {}, "currentCalledId")) {
            currentCalledId = payload.currentCalledId || null;
          }
          renderAppointments();
          renderNowServing();
        } catch {
          // ignore malformed event
        }
      });
      source.onerror = () => {
        // Browser will retry automatically; also keep a manual fallback.
      };
    } catch {
      // SSE unavailable; fallback polling below will handle it.
    }
  }

  connectSse();
  loadAppointments();
  // Fallback polling in case SSE is unavailable
  setInterval(loadAppointments, 15000);
})();
