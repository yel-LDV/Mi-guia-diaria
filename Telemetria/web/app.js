"use strict";

(() => {
  const TOKEN_STORAGE_KEY = "cuida.telemetry.token";
  const HISTORY_LIMIT = 60;
  const REFRESH_INTERVAL_MS = 5000;
  const DEVICE_STALE_AFTER_MS = 120000;
  const numberFormat = new Intl.NumberFormat("es-MX");
  const dateFormat = new Intl.DateTimeFormat("es-MX", {
    dateStyle: "medium",
    timeStyle: "medium",
  });
  const shortDateFormat = new Intl.DateTimeFormat("es-MX", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

  const elements = {
    serverBadge: document.querySelector("#serverBadge"),
    serverStatusText: document.querySelector("#serverStatusText"),
    serverOrigin: document.querySelector("#serverOrigin"),
    connectionForm: document.querySelector("#connectionForm"),
    tokenInput: document.querySelector("#apiToken"),
    connectButton: document.querySelector("#connectButton"),
    disconnectButton: document.querySelector("#disconnectButton"),
    connectionMessage: document.querySelector("#connectionMessage"),
    refreshButton: document.querySelector("#refreshButton"),
    updatedAt: document.querySelector("#updatedAt"),
    deviceId: document.querySelector("#deviceId"),
    deviceState: document.querySelector("#deviceState"),
    heartRateValue: document.querySelector("#heartRateValue"),
    heartRateNote: document.querySelector("#heartRateNote"),
    spo2Value: document.querySelector("#spo2Value"),
    spo2Note: document.querySelector("#spo2Note"),
    forceValue: document.querySelector("#forceValue"),
    infraredValue: document.querySelector("#infraredValue"),
    redValue: document.querySelector("#redValue"),
    sampleTime: document.querySelector("#sampleTime"),
    latestDeviceId: document.querySelector("#latestDeviceId"),
    latestForce: document.querySelector("#latestForce"),
    historyChart: document.querySelector("#historyChart"),
    chartEmpty: document.querySelector("#chartEmpty"),
    historyRows: document.querySelector("#historyRows"),
    historyCount: document.querySelector("#historyCount"),
  };

  let token = "";
  let refreshTimer = null;
  let samples = [];

  function setServerState(state, message) {
    elements.serverBadge.dataset.state = state;
    elements.serverStatusText.textContent = message;
  }

  function setConnectionMessage(message, state = "") {
    elements.connectionMessage.textContent = message;
    elements.connectionMessage.dataset.state = state;
  }

  function displayValue(value) {
    return value === null || value === undefined ? "—" : numberFormat.format(value);
  }

  function parsedTimestamp(sample) {
    const time = Date.parse(sample?.recorded_at ?? "");
    return Number.isFinite(time) ? time : null;
  }

  function readableTime(sample) {
    const timestamp = parsedTimestamp(sample);
    return timestamp === null ? "Hora no disponible" : dateFormat.format(timestamp);
  }

  async function responseError(response) {
    let detail = `Error ${response.status}`;
    try {
      const body = await response.json();
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      // La respuesta puede no incluir un cuerpo JSON.
    }
    const error = new Error(detail);
    error.status = response.status;
    return error;
  }

  async function authorizedRequest(path) {
    const response = await fetch(path, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (!response.ok) throw await responseError(response);
    return response.json();
  }

  async function checkBackend() {
    const response = await fetch("/health", { cache: "no-store" });
    if (!response.ok) throw await responseError(response);
    return response.json();
  }

  function renderSample(sample) {
    if (!sample) {
      elements.deviceId.textContent = "Sin dispositivo";
      elements.heartRateValue.textContent = "—";
      elements.heartRateNote.textContent = "Sin lectura disponible";
      elements.spo2Value.textContent = "—";
      elements.spo2Note.textContent = "Sin lectura disponible";
      elements.forceValue.textContent = "—";
      elements.infraredValue.textContent = "—";
      elements.redValue.textContent = "—";
      elements.sampleTime.textContent = "Aún no hay datos";
      elements.latestDeviceId.textContent = "—";
      elements.latestForce.textContent = "—";
      elements.deviceState.dataset.state = "unknown";
      elements.deviceState.innerHTML = '<span class="status-dot"></span>Esperando lecturas';
      elements.updatedAt.textContent = "Sin muestras recibidas";
      return;
    }

    elements.deviceId.textContent = sample.device_id;
    elements.heartRateValue.textContent = displayValue(sample.heart_rate_bpm);
    elements.heartRateNote.textContent = sample.heart_rate_bpm == null ? "Lectura no disponible" : "Dato recibido del sensor";
    elements.spo2Value.textContent = displayValue(sample.spo2_percent);
    elements.spo2Note.textContent = sample.spo2_percent == null ? "Lectura no disponible" : "Dato recibido del sensor";
    elements.forceValue.textContent = displayValue(sample.force_raw);
    elements.infraredValue.textContent = displayValue(sample.infrared_raw);
    elements.redValue.textContent = displayValue(sample.red_raw);
    elements.sampleTime.textContent = readableTime(sample);
    elements.latestDeviceId.textContent = sample.device_id;
    elements.latestForce.textContent = displayValue(sample.force_raw);
    elements.updatedAt.textContent = `Última muestra: ${readableTime(sample)}`;

    const timestamp = parsedTimestamp(sample);
    const isFresh = timestamp !== null && Date.now() - timestamp <= DEVICE_STALE_AFTER_MS;
    elements.deviceState.dataset.state = isFresh ? "online" : "stale";
    elements.deviceState.innerHTML = `<span class="status-dot"></span>${isFresh ? "Recibiendo datos" : "Sin datos recientes"}`;
  }

  function drawChart(history) {
    const canvas = elements.historyChart;
    const context = canvas.getContext("2d");
    const readings = history
      .filter((sample) => Number.isFinite(sample.heart_rate_bpm))
      .slice()
      .reverse();
    const bounds = canvas.getBoundingClientRect();
    const width = Math.max(bounds.width, 240);
    const height = Math.max(bounds.height, 130);
    const pixelRatio = window.devicePixelRatio || 1;

    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, width, height);

    if (readings.length < 2) {
      elements.chartEmpty.textContent = readings.length ? "Se necesitan más muestras para mostrar una tendencia." : "Aún no hay lecturas de pulso para graficar.";
      elements.chartEmpty.classList.remove("hidden");
      return;
    }

    elements.chartEmpty.classList.add("hidden");
    const values = readings.map((sample) => sample.heart_rate_bpm);
    const minValue = Math.min(...values);
    const maxValue = Math.max(...values);
    const range = Math.max(maxValue - minValue, 8);
    const padding = { top: 13, right: 8, bottom: 13, left: 8 };
    const graphWidth = width - padding.left - padding.right;
    const graphHeight = height - padding.top - padding.bottom;
    const points = values.map((value, index) => ({
      x: padding.left + (index / (values.length - 1)) * graphWidth,
      y: padding.top + ((maxValue + range * 0.15 - value) / (range * 1.3)) * graphHeight,
    }));

    context.strokeStyle = "#edf1f5";
    context.lineWidth = 1;
    for (let line = 0; line < 4; line += 1) {
      const y = padding.top + (line / 3) * graphHeight;
      context.beginPath();
      context.moveTo(padding.left, y);
      context.lineTo(width - padding.right, y);
      context.stroke();
    }

    const fill = context.createLinearGradient(0, padding.top, 0, height - padding.bottom);
    fill.addColorStop(0, "rgba(67, 163, 148, .20)");
    fill.addColorStop(1, "rgba(67, 163, 148, 0)");
    context.beginPath();
    context.moveTo(points[0].x, height - padding.bottom);
    points.forEach((point) => context.lineTo(point.x, point.y));
    context.lineTo(points[points.length - 1].x, height - padding.bottom);
    context.closePath();
    context.fillStyle = fill;
    context.fill();

    context.beginPath();
    points.forEach((point, index) => {
      if (index === 0) context.moveTo(point.x, point.y);
      else context.lineTo(point.x, point.y);
    });
    context.strokeStyle = "#43a394";
    context.lineWidth = 2.5;
    context.lineJoin = "round";
    context.lineCap = "round";
    context.stroke();

    const lastPoint = points[points.length - 1];
    context.beginPath();
    context.arc(lastPoint.x, lastPoint.y, 4, 0, Math.PI * 2);
    context.fillStyle = "#ffffff";
    context.fill();
    context.strokeStyle = "#43a394";
    context.lineWidth = 2;
    context.stroke();
  }

  function renderHistory(history) {
    samples = history;
    elements.historyCount.textContent = `${history.length} ${history.length === 1 ? "muestra" : "muestras"}`;
    elements.historyRows.replaceChildren();

    if (history.length === 0) {
      const row = document.createElement("tr");
      row.className = "empty-row";
      const cell = document.createElement("td");
      cell.colSpan = 5;
      cell.textContent = "Todavía no hay muestras guardadas.";
      row.append(cell);
      elements.historyRows.append(row);
    } else {
      history.slice(0, 12).forEach((sample) => {
        const row = document.createElement("tr");
        const timestamp = document.createElement("td");
        const device = document.createElement("td");
        const heartRate = document.createElement("td");
        const spo2 = document.createElement("td");
        const force = document.createElement("td");
        const date = parsedTimestamp(sample);

        timestamp.textContent = date === null ? "Hora no disponible" : shortDateFormat.format(date);
        device.textContent = sample.device_id ?? "—";
        heartRate.textContent = sample.heart_rate_bpm == null ? "—" : `${displayValue(sample.heart_rate_bpm)} lpm`;
        spo2.textContent = sample.spo2_percent == null ? "—" : `${displayValue(sample.spo2_percent)} %`;
        force.textContent = sample.force_raw == null ? "—" : displayValue(sample.force_raw);
        row.append(timestamp, device, heartRate, spo2, force);
        elements.historyRows.append(row);
      });
    }

    drawChart(history);
  }

  async function loadDashboard() {
    if (!token) return false;
    elements.refreshButton.disabled = true;
    try {
      const [latestResult, history] = await Promise.allSettled([
        authorizedRequest("/api/v1/telemetry/latest"),
        authorizedRequest(`/api/v1/telemetry/history?limit=${HISTORY_LIMIT}`),
      ]);

      if (history.status === "rejected") throw history.reason;
      if (latestResult.status === "rejected" && latestResult.reason.status !== 404) throw latestResult.reason;

      const latest = latestResult.status === "fulfilled" ? latestResult.value : null;
      setServerState("online", "Servidor conectado");
      setConnectionMessage("Conectado · lecturas actualizadas desde el servidor.", "success");
      renderSample(latest);
      renderHistory(history.value);
      return true;
    } catch (error) {
      setServerState("error", error.status === 401 ? "Token no válido" : "Error de conexión");
      setConnectionMessage(
        error.status === 401
          ? "Token incorrecto. Comprueba el valor de API_TOKEN en el backend."
          : `No se pudieron cargar las lecturas: ${error.message}`,
        "error",
      );
      return false;
    } finally {
      elements.refreshButton.disabled = false;
    }
  }

  async function connect(candidateToken) {
    token = candidateToken.trim();
    setServerState("checking", "Conectando");
    setConnectionMessage("Comprobando servidor y autorización…");
    elements.connectButton.disabled = true;

    try {
      await checkBackend();
      sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
      const connected = await loadDashboard();
      if (!connected) {
        token = "";
        sessionStorage.removeItem(TOKEN_STORAGE_KEY);
        return;
      }

      elements.disconnectButton.classList.remove("hidden");
      elements.connectButton.classList.add("hidden");
      elements.tokenInput.value = "";
      elements.tokenInput.placeholder = "Token activo en esta pestaña";
      if (refreshTimer === null) refreshTimer = window.setInterval(loadDashboard, REFRESH_INTERVAL_MS);
    } catch (error) {
      token = "";
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      setServerState("error", "Servidor no disponible");
      setConnectionMessage(`No se pudo conectar: ${error.message}`, "error");
    } finally {
      elements.connectButton.disabled = false;
    }
  }

  function disconnect() {
    token = "";
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    if (refreshTimer !== null) {
      window.clearInterval(refreshTimer);
      refreshTimer = null;
    }
    elements.disconnectButton.classList.add("hidden");
    elements.connectButton.classList.remove("hidden");
    elements.tokenInput.placeholder = "Introduce el mismo token configurado en el backend";
    setConnectionMessage("Sesión desconectada.");
    setServerState("checking", "Servidor disponible");
    renderSample(null);
    renderHistory([]);
  }

  elements.serverOrigin.textContent = window.location.origin;
  elements.connectionForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const candidateToken = elements.tokenInput.value;
    if (candidateToken.length < 32) {
      setConnectionMessage("El token debe tener al menos 32 caracteres.", "error");
      return;
    }
    await connect(candidateToken);
  });
  elements.disconnectButton.addEventListener("click", disconnect);
  elements.refreshButton.addEventListener("click", loadDashboard);
  window.addEventListener("resize", () => drawChart(samples));

  checkBackend()
    .then(() => {
      if (!token) setServerState("online", "Servidor disponible");
    })
    .catch(() => setServerState("error", "Servidor no disponible"));

  const savedToken = sessionStorage.getItem(TOKEN_STORAGE_KEY);
  if (savedToken) void connect(savedToken);
})();