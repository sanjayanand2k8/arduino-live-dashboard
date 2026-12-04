(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const ui = {
    statusBadge: $('statusBadge'), statusText: $('statusText'),
    compatibilityWarning: $('compatibilityWarning'), connectBtn: $('connectBtn'), disconnectBtn: $('disconnectBtn'),
    baudRate: $('baudRate'), currentValue: $('currentValue'), unitInput: $('unitInput'),
    lastPacketTime: $('lastPacketTime'), readingCaption: $('readingCaption'), sourceTag: $('sourceTag'),
    minValue: $('minValue'), maxValue: $('maxValue'), avgValue: $('avgValue'), readingCount: $('readingCount'),
    chartCanvas: $('readingChart'), chartEmpty: $('chartEmpty'),
    simulationBtn: $('simulationBtn'), simulationButtonText: $('simulationButtonText'), simulationHint: $('simulationHint'),
    toggleLogBtn: $('toggleLogBtn'), toggleLogText: $('toggleLogText'), logPanel: $('logPanel'),
    serialLog: $('serialLog'), logEmpty: $('logEmpty'), logCount: $('logCount'),
    clearBtn: $('clearBtn'), exportBtn: $('exportBtn'), sessionStarted: $('sessionStarted'), toast: $('toast')
  };

  const state = {
    readings: [],
    rawLineCount: 0,
    port: null,
    reader: null,
    readLoop: null,
    decoderPipe: null,
    simulated: false,
    simulationTimer: null,
    chart: null,
    toastTimer: null,
    logVisible: false,
    disconnectPromise: null
  };

  const MAX_CHART_POINTS = 50;
  const MAX_LOG_ROWS = 250;
  const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
  const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const dateTimeFormat = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });

  function formatValue(value) {
    return Number.isFinite(value) ? numberFormat.format(value) : '—';
  }

  function showToast(message, isError = false) {
    window.clearTimeout(state.toastTimer);
    ui.toast.textContent = message;
    ui.toast.classList.toggle('toast-error', isError);
    ui.toast.classList.add('toast-visible');
    state.toastTimer = window.setTimeout(() => ui.toast.classList.remove('toast-visible'), 3200);
  }

  function setStatus(mode, label) {
    ui.statusBadge.classList.remove('status-offline', 'status-online', 'status-simulated');
    ui.statusBadge.classList.add(mode === 'serial' ? 'status-online' : mode === 'simulation' ? 'status-simulated' : 'status-offline');
    ui.statusText.textContent = label;
    ui.connectBtn.disabled = mode === 'serial' || !('serial' in navigator);
    ui.disconnectBtn.disabled = mode !== 'serial';
  }

  function setSource(mode, label) {
    ui.sourceTag.classList.remove('source-live', 'source-sim');
    if (mode === 'serial') ui.sourceTag.classList.add('source-live');
    if (mode === 'simulation') ui.sourceTag.classList.add('source-sim');
    ui.sourceTag.innerHTML = `<span class="source-pulse"></span> ${label}`;
  }

  function parseLine(line) {
    const text = line.trim();
    if (!text) return null;

    // Accept one complete numeric scalar, including decimal and exponent notation.
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) {
      const value = Number(text);
      return Number.isFinite(value) ? { value, key: 'value' } : null;
    }

    // JSON packets may contain multiple sensors; prefer the most common measurement keys.
    try {
      const packet = JSON.parse(text);
      if (!packet || typeof packet !== 'object' || Array.isArray(packet)) return null;
      const numericEntries = Object.entries(packet).filter(([, value]) => typeof value === 'number' && Number.isFinite(value));
      if (!numericEntries.length) return null;
      const preferredKeys = ['value', 'reading', 'temp', 'temperature', 'humidity', 'pressure'];
      const selected = preferredKeys.map((key) => numericEntries.find(([name]) => name.toLowerCase() === key)).find(Boolean) || numericEntries[0];
      return { key: selected[0], value: selected[1] };
    } catch {
      return null;
    }
  }

  function appendLogLine(line, timestamp, valid) {
    state.rawLineCount += 1;
    ui.logCount.textContent = `${state.rawLineCount} ${state.rawLineCount === 1 ? 'line' : 'lines'}`;
    ui.logEmpty.hidden = true;

    const row = document.createElement('div');
    row.className = 'log-entry';
    const time = document.createElement('time');
    time.className = 'log-time';
    time.dateTime = timestamp.toISOString();
    time.textContent = timeFormat.format(timestamp);
    const value = document.createElement('span');
    value.className = `log-value${valid ? '' : ' log-invalid'}`;
    value.textContent = line;
    row.append(time, value);
    ui.serialLog.appendChild(row);

    while (ui.serialLog.children.length > MAX_LOG_ROWS) {
      const firstEntry = ui.serialLog.querySelector('.log-entry');
      if (!firstEntry) break;
      firstEntry.remove();
    }
    if (ui.logVisible) ui.serialLog.scrollTop = ui.serialLog.scrollHeight;
  }

  function handleLine(line, source = 'serial') {
    if (!line.trim()) return;
    const timestamp = new Date();
    const parsed = parseLine(line);
    if (source === 'serial') appendLogLine(line, timestamp, Boolean(parsed));
    if (parsed) addReading(parsed.value, timestamp, parsed.key, source);
  }

  function addReading(value, timestamp, key, source) {
    const reading = { timestamp, value, key, source };
    state.readings.push(reading);

    ui.currentValue.textContent = formatValue(value);
    ui.lastPacketTime.textContent = dateTimeFormat.format(timestamp);
    ui.lastPacketTime.dateTime = timestamp.toISOString();
    ui.readingCaption.textContent = key === 'value' ? 'Numeric reading received' : `Sensor · ${key}`;
    setSource(source, source === 'simulation' ? 'SIMULATED DATA' : 'SERIAL DATA');
    renderStats();
    renderChart();
  }

  function renderStats() {
    const values = state.readings.map((reading) => reading.value);
    if (!values.length) {
      ui.minValue.textContent = '—';
      ui.maxValue.textContent = '—';
      ui.avgValue.textContent = '—';
      ui.readingCount.textContent = '0 readings';
      ui.currentValue.textContent = '—';
      ui.lastPacketTime.textContent = '—';
      ui.lastPacketTime.removeAttribute('datetime');
      ui.readingCaption.textContent = 'No valid packets received';
      setSource('offline', 'WAITING FOR DATA');
      ui.exportBtn.disabled = true;
      return;
    }
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    for (const value of values) {
      min = Math.min(min, value);
      max = Math.max(max, value);
      sum += value;
    }
    ui.minValue.textContent = formatValue(min);
    ui.maxValue.textContent = formatValue(max);
    ui.avgValue.textContent = formatValue(sum / values.length);
    ui.readingCount.textContent = `${values.length.toLocaleString()} ${values.length === 1 ? 'reading' : 'readings'}`;
    ui.exportBtn.disabled = false;
  }

  function initChart() {
    if (typeof Chart === 'undefined') {
      showToast('The chart library did not load. Check your internet connection and reload.', true);
      return;
    }
    const context = ui.chartCanvas.getContext('2d');
    const gradient = context.createLinearGradient(0, 0, 0, 230);
    gradient.addColorStop(0, 'rgba(169, 216, 66, 0.24)');
    gradient.addColorStop(1, 'rgba(169, 216, 66, 0.005)');
    state.chart = new Chart(context, {
      type: 'line',
      data: {
        labels: [],
        datasets: [{
          label: 'Sensor reading',
          data: [],
          borderColor: '#8fbe36',
          backgroundColor: gradient,
          borderWidth: 2.5,
          pointRadius: 0,
          pointHoverRadius: 4,
          pointHoverBackgroundColor: '#fff',
          pointHoverBorderColor: '#81ad2c',
          pointHoverBorderWidth: 2,
          fill: true,
          tension: 0.36,
          cubicInterpolationMode: 'monotone'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 220, easing: 'easeOutQuart' },
        interaction: { intersect: false, mode: 'index' },
        plugins: {
          legend: { display: false },
          tooltip: {
            displayColors: false,
            backgroundColor: '#243229',
            titleColor: '#c8d3c6',
            bodyColor: '#fff',
            padding: 10,
            cornerRadius: 7,
            callbacks: {
              title(items) {
                const reading = state.readings.slice(-MAX_CHART_POINTS)[items[0]?.dataIndex];
                return reading ? dateTimeFormat.format(reading.timestamp) : '';
              },
              label(context) { return `${formatValue(context.parsed.y)} ${ui.unitInput.value}`.trim(); }
            }
          }
        },
        scales: {
          x: {
            grid: { display: false, drawBorder: false },
            border: { display: false },
            ticks: { maxTicksLimit: 6, maxRotation: 0, color: '#a1aca4', font: { family: 'DM Mono, monospace', size: 8 }, autoSkip: true }
          },
          y: {
            grace: '12%',
            grid: { color: 'rgba(232, 237, 231, 0.85)', drawTicks: false },
            border: { display: false, dash: [3, 5] },
            ticks: { maxTicksLimit: 5, padding: 9, color: '#a1aca4', font: { family: 'DM Mono, monospace', size: 8 } }
          }
        }
      }
    });
  }

  function renderChart() {
    const visible = state.readings.slice(-MAX_CHART_POINTS);
    ui.chartEmpty.hidden = visible.length > 0;
    if (!state.chart) return;
    state.chart.data.labels = visible.map((reading) => timeFormat.format(reading.timestamp));
    state.chart.data.datasets[0].data = visible.map((reading) => reading.value);
    state.chart.data.datasets[0].label = `Sensor reading (${ui.unitInput.value || 'unit'})`;
    state.chart.update('none');
  }

  function updateSessionStart() {
    ui.sessionStarted.textContent = dateTimeFormat.format(new Date());
  }

  async function connectArduino() {
    if (!('serial' in navigator)) {
      ui.compatibilityWarning.hidden = false;
      showToast('Web Serial requires Chrome or Edge on localhost or HTTPS.', true);
      return;
    }
    if (state.simulated) stopSimulation();
    try {
      const selectedPort = await navigator.serial.requestPort();
      const baudRate = Number.parseInt(ui.baudRate.value, 10) || 9600;
      await selectedPort.open({ baudRate });
      state.port = selectedPort;
      setStatus('serial', 'Connected');
      ui.compatibilityWarning.hidden = true;
      showToast(`Arduino connected at ${baudRate} baud.`);

      const decoder = new TextDecoderStream();
      state.decoderPipe = selectedPort.readable.pipeTo(decoder.writable).catch((error) => {
        if (state.port === selectedPort && error?.name !== 'AbortError') {
          showToast(`Serial stream ended: ${error.message || 'connection lost'}`, true);
        }
      });
      const reader = decoder.readable.getReader();
      state.reader = reader;
      state.readLoop = readSerialLines(reader, selectedPort);
    } catch (error) {
      if (error?.name === 'NotFoundError') return;
      showToast(error?.message || 'Could not open the serial port. Check that it is not in use by another app.', true);
      if (!state.port) setStatus('offline', 'Disconnected');
    }
  }

  async function readSerialLines(reader, activePort) {
    let pending = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        pending += value;
        let newlineIndex;
        while ((newlineIndex = pending.indexOf('\n')) !== -1) {
          const completeLine = pending.slice(0, newlineIndex).replace(/\r$/, '');
          pending = pending.slice(newlineIndex + 1);
          handleLine(completeLine, 'serial');
        }
      }
      // An unfinished tail without a newline is deliberately ignored.
    } catch (error) {
      if (state.port === activePort && error?.name !== 'AbortError') {
        showToast(`Serial read failed: ${error.message || 'unknown error'}`, true);
      }
    } finally {
      try { reader.releaseLock(); } catch { /* the stream may already be released */ }
      if (state.reader === reader) state.reader = null;
      if (state.port === activePort && !state.disconnectPromise) {
        state.port = null;
        setStatus('offline', 'Disconnected');
        showToast('Arduino disconnected.');
        try { await activePort.close(); } catch { /* the device may already be unplugged */ }
      }
    }
  }

  function disconnectArduino(silent = false) {
    if (state.disconnectPromise) return state.disconnectPromise;
    const activePort = state.port;
    if (!activePort) {
      setStatus('offline', 'Disconnected');
      return Promise.resolve();
    }
    state.port = null;
    setStatus('offline', 'Disconnected');
    state.disconnectPromise = (async () => {
      try {
        if (state.reader) await state.reader.cancel();
      } catch { /* cancellation is expected during disconnect */ }
      try {
        if (state.readLoop) await state.readLoop;
      } catch { /* the read loop reports its own errors */ }
      try { await state.decoderPipe; } catch { /* pipe closure can reject when the reader is cancelled */ }
      try { await activePort.close(); } catch { /* it may have already closed */ }
      state.reader = null;
      state.readLoop = null;
      state.decoderPipe = null;
      if (!silent) showToast('Arduino disconnected.');
    })().finally(() => { state.disconnectPromise = null; });
    return state.disconnectPromise;
  }

  function startSimulation() {
    state.simulated = true;
    ui.simulationBtn.classList.add('is-active');
    ui.simulationBtn.setAttribute('aria-pressed', 'true');
    ui.simulationButtonText.textContent = 'Stop Simulated Data';
    ui.simulationHint.textContent = 'Streaming a sample temperature signal every 700 ms.';
    setStatus('simulation', 'Simulation');
    let elapsed = 0;
    const emit = () => {
      elapsed += 1;
      const value = 24.2 + Math.sin(elapsed / 3.9) * 2.1 + Math.sin(elapsed / 8.6) * 0.8 + (Math.random() - 0.5) * 0.28;
      addReading(Number(value.toFixed(2)), new Date(), 'temp', 'simulation');
    };
    emit();
    state.simulationTimer = window.setInterval(emit, 700);
  }

  function stopSimulation() {
    window.clearInterval(state.simulationTimer);
    state.simulationTimer = null;
    state.simulated = false;
    ui.simulationBtn.classList.remove('is-active');
    ui.simulationBtn.setAttribute('aria-pressed', 'false');
    ui.simulationButtonText.textContent = 'Test with Simulated Data';
    ui.simulationHint.textContent = 'A gently changing temperature stream will begin.';
    if (!state.port) setStatus('offline', 'Disconnected');
  }

  async function toggleSimulation() {
    if (state.simulated) {
      stopSimulation();
      showToast('Simulation stopped. Session readings are kept.');
      return;
    }
    if (state.port) await disconnectArduino(true);
    startSimulation();
    showToast('Simulation started. Live data is being plotted.');
  }

  function clearSession() {
    state.readings = [];
    state.rawLineCount = 0;
    ui.serialLog.querySelectorAll('.log-entry').forEach((entry) => entry.remove());
    ui.logEmpty.hidden = false;
    ui.logCount.textContent = '0 lines';
    renderStats();
    renderChart();
    showToast('Session readings and serial log cleared.');
  }

  function csvEscape(value) {
    const text = String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function exportCsv() {
    if (!state.readings.length) return;
    const rows = [['timestamp', 'value'], ...state.readings.map(({ timestamp, value }) => [timestamp.toISOString(), value])];
    const csv = `\uFEFF${rows.map((row) => row.map(csvEscape).join(',')).join('\r\n')}\r\n`;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `arduino-session-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast(`Exported ${state.readings.length} readings to CSV.`);
  }

  function toggleLog() {
    state.logVisible = !state.logVisible;
    ui.logPanel.hidden = !state.logVisible;
    ui.toggleLogBtn.setAttribute('aria-expanded', String(state.logVisible));
    ui.toggleLogText.textContent = state.logVisible ? 'Hide serial log' : 'Show serial log';
    if (state.logVisible) ui.serialLog.scrollTop = ui.serialLog.scrollHeight;
  }

  ui.connectBtn.addEventListener('click', connectArduino);
  ui.disconnectBtn.addEventListener('click', () => { void disconnectArduino(); });
  ui.simulationBtn.addEventListener('click', () => { void toggleSimulation(); });
  ui.toggleLogBtn.addEventListener('click', toggleLog);
  ui.clearBtn.addEventListener('click', clearSession);
  ui.exportBtn.addEventListener('click', exportCsv);
  ui.unitInput.addEventListener('input', renderChart);

  if (!('serial' in navigator)) {
    ui.compatibilityWarning.hidden = false;
    ui.connectBtn.disabled = true;
  }

  if ('serial' in navigator) {
    navigator.serial.addEventListener('disconnect', (event) => {
      if (event.port === state.port || event.target === state.port) void disconnectArduino(true);
    });
  }

  updateSessionStart();
  initChart();
  renderStats();
  renderChart();
})();
