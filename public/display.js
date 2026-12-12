(() => {
  const currentContent = document.getElementById("current-content");
  const currentMeta = document.getElementById("current-meta");
  const currentStatusBadge = document.getElementById("current-status-badge");
  const recentList = document.getElementById("recent-list");
  const connectionDot = document.getElementById("connection-dot");
  const connectionText = document.getElementById("connection-text");
  const lastUpdatedEl = document.getElementById("last-updated");
  const soundEnabledInput = document.getElementById("sound-enabled");

  let lastCalledId = null;
  let lastCalledAt = null;
  let hasReceivedInitialState = false;
  let audioCtx = null;

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatTime(iso) {
    if (!iso) return "--";
    try {
      return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    } catch {
      return "--";
    }
  }

  function setConnection(status) {
    connectionDot.className = "connection-dot " + (status === "live" ? "live" : status === "offline" ? "offline" : "");
    connectionText.textContent =
      status === "live" ? "Live connection" :
      status === "offline" ? "Reconnecting..." :
      "Connecting...";
  }

  function updateLastUpdated() {
    lastUpdatedEl.textContent = `Last updated: ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
  }

  function statusBadgeClass(status) {
    if (status === "Called") return "badge-called";
    if (status === "Completed") return "badge-completed";
    return "badge-waiting";
  }

  function ensureAudioContext() {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return null;
    if (!audioCtx) audioCtx = new AudioContext();
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playChime() {
    if (!soundEnabledInput.checked) return;
    const ctx = ensureAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const tones = [
      { freq: 740, start: now, duration: 0.18 },
      { freq: 988, start: now + 0.2, duration: 0.28 },
    ];

    tones.forEach(({ freq, start, duration }) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration + 0.02);
    });
  }

  function renderCurrent(current) {
    if (!current) {
      currentStatusBadge.className = "badge badge-waiting";
      currentStatusBadge.textContent = "Waiting for call";
      currentContent.className = "now-serving-placeholder";
      currentContent.innerHTML = "No appointment has been called yet.";
      currentMeta.textContent = "The next called appointment will appear here automatically.";
      return;
    }

    currentStatusBadge.className = `badge ${statusBadgeClass(current.status)}`;
    currentStatusBadge.textContent = current.status;

    currentContent.className = "";
    currentContent.innerHTML = `
      <div class="now-serving-number">${escapeHtml(current.id)}</div>
      <p class="now-serving-name">${escapeHtml(current.name)}</p>
    `;

    const calledText = current.calledAt ? `Called at ${formatTime(current.calledAt)}` : "Call time not recorded";
    currentMeta.innerHTML = `
      <strong>Status:</strong> ${escapeHtml(current.status)} &nbsp;|&nbsp;
      <strong>Token:</strong> ${escapeHtml(String(current.number))} &nbsp;|&nbsp;
      ${escapeHtml(calledText)}
    `;
  }

  function renderRecent(appointments) {
    if (!Array.isArray(appointments) || appointments.length === 0) {
      recentList.innerHTML = '<li class="muted">No appointments yet.</li>';
      return;
    }

    // Show most recently called first; fall back to newest registered.
    const sorted = [...appointments].sort((a, b) => {
      const aTime = a.calledAt || a.createdAt || "";
      const bTime = b.calledAt || b.createdAt || "";
      return String(bTime).localeCompare(String(aTime)) || (b.number - a.number);
    }).slice(0, 8);

    recentList.innerHTML = sorted.map((a) => `
      <li>
        <div class="recent-main">
          <div class="recent-name">${escapeHtml(a.name)}</div>
          <div class="recent-id">${escapeHtml(a.id)} &middot; Token ${escapeHtml(String(a.number))}</div>
        </div>
        <span class="badge ${statusBadgeClass(a.status)}">${escapeHtml(a.status)}</span>
      </li>
    `).join("");
  }

  function handleState(payload, options) {
    const opts = options || {};
    const current = payload && payload.current ? payload.current : null;
    const appointments = payload && Array.isArray(payload.appointments) ? payload.appointments : [];

    renderCurrent(current);
    renderRecent(appointments);
    updateLastUpdated();

    // Play sound only when a call event indicates a new call (or same id called again).
    if (opts.playSound && current) {
      const callKey = `${current.id}|${current.calledAt || ""}`;
      const lastKey = `${lastCalledId || ""}|${lastCalledAt || ""}`;
      if (callKey !== lastKey) {
        playChime();
      }
    }

    if (current) {
      lastCalledId = current.id;
      lastCalledAt = current.calledAt || null;
    } else {
      // keep lastCalledId so we don't chime on empty states
    }

    hasReceivedInitialState = true;
  }

  async function fetchInitialState() {
    try {
      const [currentRes, listRes] = await Promise.all([
        fetch("/api/current", { cache: "no-store" }),
        fetch("/api/appointments", { cache: "no-store" }),
      ]);
      const currentData = await currentRes.json();
      const listData = await listRes.json();
      handleState({
        current: currentData.current || null,
        appointments: Array.isArray(listData.appointments) ? listData.appointments : [],
      }, { playSound: false });
    } catch {
      // SSE may still connect; ignore.
    }
  }

  function connectSse() {
    setConnection("connecting");
    try {
      const source = new EventSource("/api/events");

      source.onopen = () => {
        setConnection("live");
      };

      source.addEventListener("state", (event) => {
        try {
          const payload = JSON.parse(event.data);
          // Initial state from server: don't chime. Subsequent state updates also shouldn't chime
          // unless accompanied by an explicit "called" event.
          const shouldPlay = false;
          handleState(payload, { playSound: shouldPlay });
          setConnection("live");
        } catch {
          // ignore malformed event
        }
      });

      source.addEventListener("called", (event) => {
        try {
          const payload = JSON.parse(event.data);
          // A call happened: play sound and refresh full state.
          if (payload && payload.current) {
            playChime();
            lastCalledId = payload.current.id;
            lastCalledAt = payload.current.calledAt || null;
          }
          fetchInitialStateQuiet();
          setConnection("live");
        } catch {
          // ignore
        }
      });

      source.onerror = () => {
        setConnection("offline");
        // EventSource retries automatically.
      };
    } catch {
      setConnection("offline");
      // Fallback to polling
      setInterval(fetchInitialState, 5000);
    }
  }

  async function fetchInitialStateQuiet() {
    try {
      const [currentRes, listRes] = await Promise.all([
        fetch("/api/current", { cache: "no-store" }),
        fetch("/api/appointments", { cache: "no-store" }),
      ]);
      const currentData = await currentRes.json();
      const listData = await listRes.json();
      const payload = {
        current: currentData.current || null,
        appointments: Array.isArray(listData.appointments) ? listData.appointments : [],
      };
      renderCurrent(payload.current);
      renderRecent(payload.appointments);
      updateLastUpdated();
      if (payload.current) {
        lastCalledId = payload.current.id;
        lastCalledAt = payload.current.calledAt || null;
      }
    } catch {
      // ignore
    }
  }

  // Unlock audio on first user interaction (browser autoplay policy)
  function unlockAudio() {
    ensureAudioContext();
    document.removeEventListener("click", unlockAudio);
    document.removeEventListener("keydown", unlockAudio);
    document.removeEventListener("touchstart", unlockAudio);
  }
  document.addEventListener("click", unlockAudio);
  document.addEventListener("keydown", unlockAudio);
  document.addEventListener("touchstart", unlockAudio);
  soundEnabledInput.addEventListener("change", () => {
    if (soundEnabledInput.checked) ensureAudioContext();
  });

  // Initial load (recover current appointment after refresh)
  fetchInitialState();
  connectSse();
})();
