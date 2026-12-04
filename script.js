(() => {
  'use strict';

  // Small DOM helper so the code below stays easy to scan.
  const $ = (id) => document.getElementById(id);
  const INVENTORY_KEY = 'freshkeep.inventory.v1';
  const CHART_LIMIT = 50;
  const LOG_LIMIT = 250;
  const CATEGORY_LABELS = { dairy: 'Dairy', veg: 'Vegetable', fruit: 'Fruit', cooked: 'Cooked food', meat: 'Meat', other: 'Other' };

  const ui = {
    statusBadge: $('statusBadge'), statusText: $('statusText'), compatibilityWarning: $('compatibilityWarning'), toast: $('toast'),
    freshnessBanner: $('freshnessBanner'), freshnessIcon: $('freshnessIcon'), freshnessLabel: $('freshnessLabel'), freshnessDetail: $('freshnessDetail'), updatedAt: $('updatedAt'),
    spoiledInventoryNotice: $('spoiledInventoryNotice'), inventoryAlertText: $('inventoryAlertText'), inventoryAlertCount: $('inventoryAlertCount'),
    riskPercent: $('riskPercent'), riskState: $('riskState'), riskMeterFill: $('riskMeterFill'), meterTrack: document.querySelector('.meter-track'),
    gasDelta: $('gasDelta'), thresholdSlider: $('thresholdSlider'), thresholdValue: $('thresholdValue'), thresholdSummary: $('thresholdSummary'),
    baudRate: $('baudRate'), connectBtn: $('connectBtn'), disconnectBtn: $('disconnectBtn'), simulationBtn: $('simulationBtn'), simulationButtonText: $('simulationButtonText'), notificationToggle: $('notificationToggle'), beepToggle: $('beepToggle'),
    gasValue: $('gasValue'), baselineValue: $('baselineValue'), tempValue: $('tempValue'), humidityValue: $('humidityValue'),
    gasChartCanvas: $('gasChart'), chartEmpty: $('chartEmpty'), minGas: $('minGas'), maxGas: $('maxGas'), avgGas: $('avgGas'), readingCount: $('readingCount'),
    simulationBtn: $('simulationBtn'), toggleLogBtn: $('toggleLogBtn'), toggleLogText: $('toggleLogText'), toggleLogArrow: $('toggleLogArrow'),
    logPanel: $('logPanel'), serialLog: $('serialLog'), logEmpty: $('logEmpty'), logCount: $('logCount'), clearDataBtn: $('clearDataBtn'), exportCsvBtn: $('exportCsvBtn'),
    inventoryForm: $('inventoryForm'), itemName: $('itemName'), itemCategory: $('itemCategory'), itemQuantity: $('itemQuantity'), dateAdded: $('dateAdded'), expiryDate: $('expiryDate'),
    inventoryBody: $('inventoryBody'), totalItems: $('totalItems'), expiringItems: $('expiringItems'), expiredItems: $('expiredItems'),
    inventorySpoiledAlert: $('inventorySpoiledAlert'), inventorySpoiledText: $('inventorySpoiledText'), listCount: $('listCount'), todayLabel: $('todayLabel')
  };

  const state = {
    port: null,
    reader: null,
    readLoop: null,
    decoderPipe: null,
    disconnectPromise: null,
    simulationTimer: null,
    simulationTick: 0,
    readings: [],
    inventory: [],
    rawLineCount: 0,
    logVisible: false,
    currentReading: null,
    lastSpoiled: null,
    chart: null,
    toastTimer: null,
    audioContext: null
  };

  const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
  const clockFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const fullTimeFormat = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });

  function formatNumber(value) {
    return Number.isFinite(value) ? numberFormat.format(value) : '—';
  }

  function localDateString(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function showToast(message, isError = false) {
    window.clearTimeout(state.toastTimer);
    ui.toast.textContent = message;
    ui.toast.classList.toggle('is-error', isError);
    ui.toast.classList.add('is-visible');
    state.toastTimer = window.setTimeout(() => ui.toast.classList.remove('is-visible'), 3300);
  }

  function setConnection(mode, label) {
    ui.statusBadge.classList.remove('is-connected', 'is-disconnected', 'is-simulated');
    ui.statusBadge.classList.add(mode === 'serial' ? 'is-connected' : mode === 'simulation' ? 'is-simulated' : 'is-disconnected');
    ui.statusText.textContent = label;
    ui.connectBtn.disabled = mode === 'serial' || !('serial' in navigator);
    ui.disconnectBtn.disabled = mode !== 'serial';
  }

  function currentThreshold() {
    return Number(ui.thresholdSlider.value) || 80;
  }

  // Only complete, well-formed sensor objects are allowed to update the dashboard.
  function parseSensorPacket(line) {
    try {
      const packet = JSON.parse(line);
      if (!packet || typeof packet !== 'object' || Array.isArray(packet)) return null;
      const numericKeys = ['gas', 'baseline', 'temp', 'humidity'];
      for (const key of numericKeys) {
        if (typeof packet[key] !== 'number' || !Number.isFinite(packet[key])) return null;
      }
      if (typeof packet.spoiled !== 'boolean') return null;
      return { gas: packet.gas, baseline: packet.baseline, temp: packet.temp, humidity: packet.humidity, spoiled: packet.spoiled };
    } catch {
      return null;
    }
  }

  function appendRawLine(line, timestamp, packet) {
    state.rawLineCount += 1;
    ui.logCount.textContent = `${state.rawLineCount} ${state.rawLineCount === 1 ? 'line' : 'lines'}`;
    ui.logEmpty.hidden = true;

    const row = document.createElement('div');
    row.className = 'log-entry';
    const time = document.createElement('time');
    time.className = 'log-time';
    time.dateTime = timestamp.toISOString();
    time.textContent = clockFormat.format(timestamp);
    const raw = document.createElement('span');
    raw.className = 'log-raw';
    raw.textContent = line;
    const status = document.createElement('span');
    status.className = `log-state ${packet ? 'log-valid' : 'log-invalid'}`;
    status.textContent = packet ? (packet.spoiled ? 'SPOILED' : 'VALID') : 'IGNORED';
    row.append(time, raw, status);
    ui.serialLog.appendChild(row);

    while (ui.serialLog.querySelectorAll('.log-entry').length > LOG_LIMIT) {
      ui.serialLog.querySelector('.log-entry')?.remove();
    }
    if (state.logVisible) ui.serialLog.scrollTop = ui.serialLog.scrollHeight;
  }

  function processSerialLine(line) {
    if (!line.trim()) return;
    const timestamp = new Date();
    const packet = parseSensorPacket(line.trim());
    appendRawLine(line, timestamp, packet);
    if (packet) addReading(packet, timestamp, 'serial');
  }

  function addReading(packet, timestamp, source) {
    const reading = { ...packet, timestamp, source };
    state.readings.push(reading);
    state.currentReading = reading;
    renderReading(reading);

    const changedToSpoiled = reading.spoiled && state.lastSpoiled !== true;
    state.lastSpoiled = reading.spoiled;
    renderFreshness(reading.spoiled);
    renderRisk(reading);
    renderInventory();
    renderChart();
    renderGasStats();
    if (changedToSpoiled) alertSpoilage();
  }

  function renderReading(reading) {
    ui.gasValue.textContent = formatNumber(reading.gas);
    ui.baselineValue.textContent = formatNumber(reading.baseline);
    ui.tempValue.textContent = formatNumber(reading.temp);
    ui.humidityValue.textContent = formatNumber(reading.humidity);
    ui.updatedAt.textContent = fullTimeFormat.format(reading.timestamp);
    ui.updatedAt.dateTime = reading.timestamp.toISOString();
    ui.exportCsvBtn.disabled = state.readings.length === 0;
  }

  function renderFreshness(spoiled) {
    ui.freshnessBanner.classList.remove('is-fresh', 'is-spoiled', 'is-waiting');
    if (spoiled) {
      ui.freshnessBanner.classList.add('is-spoiled');
      ui.freshnessIcon.textContent = '!';
      ui.freshnessLabel.textContent = 'SPOILED - check your food';
      ui.freshnessDetail.textContent = 'The sensor reports a spoilage signal. Check the cooked and dairy items in your inventory.';
      ui.spoiledInventoryNotice.hidden = false;
      ui.inventorySpoiledAlert.hidden = false;
      return;
    }
    ui.freshnessBanner.classList.add('is-fresh');
    ui.freshnessIcon.textContent = '✓';
    ui.freshnessLabel.textContent = 'FRESH';
    ui.freshnessDetail.textContent = 'The sensor is currently within its fresh-state range.';
    ui.spoiledInventoryNotice.hidden = true;
    ui.inventorySpoiledAlert.hidden = true;
  }

  function renderRisk(reading = state.currentReading) {
    const threshold = currentThreshold();
    ui.thresholdValue.textContent = String(threshold);
    ui.thresholdSummary.textContent = String(threshold);
    if (!reading) {
      ui.riskPercent.textContent = '—';
      ui.gasDelta.textContent = '—';
      ui.riskMeterFill.style.width = '0%';
      ui.meterTrack.setAttribute('aria-valuenow', '0');
      ui.riskState.className = 'risk-state';
      ui.riskState.textContent = 'AWAITING DATA';
      return;
    }
    const delta = reading.gas - reading.baseline;
    const percent = Math.max(0, (delta / threshold) * 100);
    const capped = Math.min(100, percent);
    ui.riskPercent.textContent = `${Math.round(percent)}%`;
    ui.gasDelta.textContent = `${delta >= 0 ? '+' : ''}${formatNumber(delta)} ADC`;
    ui.riskMeterFill.style.width = `${capped}%`;
    ui.meterTrack.setAttribute('aria-valuenow', String(Math.round(capped)));
    ui.riskState.className = `risk-state ${percent >= 100 ? 'is-high' : 'is-safe'}`;
    ui.riskState.textContent = percent >= 100 ? 'LIMIT REACHED' : 'WITHIN RANGE';
  }

  function renderGasStats() {
    if (!state.readings.length) {
      ui.minGas.textContent = '—';
      ui.maxGas.textContent = '—';
      ui.avgGas.textContent = '—';
      ui.readingCount.textContent = '0 readings';
      ui.exportCsvBtn.disabled = true;
      return;
    }
    const gases = state.readings.map((reading) => reading.gas);
    const min = Math.min(...gases);
    const max = Math.max(...gases);
    const avg = gases.reduce((sum, value) => sum + value, 0) / gases.length;
    ui.minGas.textContent = formatNumber(min);
    ui.maxGas.textContent = formatNumber(max);
    ui.avgGas.textContent = formatNumber(avg);
    ui.readingCount.textContent = `${state.readings.length.toLocaleString()} ${state.readings.length === 1 ? 'reading' : 'readings'}`;
    ui.exportCsvBtn.disabled = false;
  }

  function initChart() {
    if (typeof Chart === 'undefined') {
      showToast('Chart.js did not load. Check your internet connection and reload.', true);
      return;
    }
    const context = ui.gasChartCanvas.getContext('2d');
    const area = context.createLinearGradient(0, 0, 0, 240);
    area.addColorStop(0, 'rgba(139, 185, 86, .23)');
    area.addColorStop(1, 'rgba(139, 185, 86, .01)');
    state.chart = new Chart(context, {
      type: 'line',
      data: { labels: [], datasets: [
        { label: 'Gas', data: [], borderColor: '#83ad55', backgroundColor: area, borderWidth: 2.2, pointRadius: 0, pointHoverRadius: 4, pointHoverBackgroundColor: '#fff', pointHoverBorderColor: '#749d45', pointHoverBorderWidth: 2, tension: .32, cubicInterpolationMode: 'monotone', fill: true },
        { label: 'Baseline + threshold', data: [], borderColor: '#b99057', borderWidth: 1.5, borderDash: [5, 5], pointRadius: 0, tension: 0, fill: false }
      ] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 240, easing: 'easeOutQuart' },
        interaction: { intersect: false, mode: 'index' },
        plugins: { legend: { display: false }, tooltip: { displayColors: false, backgroundColor: '#2d3d32', titleColor: '#ccd9cb', bodyColor: '#fff', padding: 9, cornerRadius: 7, callbacks: { label(context) { return `${context.dataset.label}: ${formatNumber(context.parsed.y)} ADC`; } } } },
        scales: {
          x: { grid: { display: false }, border: { display: false }, ticks: { color: '#a1aca3', maxTicksLimit: 6, maxRotation: 0, font: { family: 'DM Mono, monospace', size: 7 } } },
          y: { grace: '12%', grid: { color: 'rgba(231,236,229,.9)', drawTicks: false }, border: { display: false, dash: [3, 5] }, ticks: { color: '#a1aca3', maxTicksLimit: 5, padding: 8, font: { family: 'DM Mono, monospace', size: 7 } } }
        }
      }
    });
  }

  function renderChart() {
    const visible = state.readings.slice(-CHART_LIMIT);
    ui.chartEmpty.hidden = visible.length > 0;
    if (!state.chart) return;
    state.chart.data.labels = visible.map((reading) => clockFormat.format(reading.timestamp));
    state.chart.data.datasets[0].data = visible.map((reading) => reading.gas);
    state.chart.data.datasets[1].data = visible.map((reading) => reading.baseline + currentThreshold());
    state.chart.update('none');
  }

  async function alertSpoilage() {
    if (ui.notificationToggle.checked && 'Notification' in window && Notification.permission === 'granted') {
      try { new Notification('Freshkeep: spoilage alert', { body: 'Check the cooked and dairy items in your fridge inventory.', tag: 'freshkeep-spoilage' }); } catch { /* browser notification may be unavailable in an embedded context */ }
    }
    if (ui.beepToggle.checked) playBeep();
  }

  function playBeep() {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      state.audioContext ||= new AudioContextClass();
      if (state.audioContext.state === 'suspended') void state.audioContext.resume();
      const now = state.audioContext.currentTime;
      const oscillator = state.audioContext.createOscillator();
      const gain = state.audioContext.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(740, now);
      oscillator.frequency.setValueAtTime(880, now + .14);
      gain.gain.setValueAtTime(.0001, now);
      gain.gain.exponentialRampToValueAtTime(.12, now + .025);
      gain.gain.exponentialRampToValueAtTime(.0001, now + .36);
      oscillator.connect(gain);
      gain.connect(state.audioContext.destination);
      oscillator.start(now);
      oscillator.stop(now + .38);
    } catch { /* audio is optional and may be blocked by browser settings */ }
  }

  async function updateNotificationPreference() {
    if (!ui.notificationToggle.checked) return;
    if (!('Notification' in window)) {
      ui.notificationToggle.checked = false;
      showToast('This browser does not support desktop notifications.', true);
      return;
    }
    if (Notification.permission === 'default') {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        ui.notificationToggle.checked = false;
        showToast('Notification permission was not granted.', true);
      }
    } else if (Notification.permission === 'denied') {
      ui.notificationToggle.checked = false;
      showToast('Allow notifications for this site in your browser settings.', true);
    }
  }

  async function connectArduino() {
    if (!('serial' in navigator)) {
      ui.compatibilityWarning.hidden = false;
      showToast('Web Serial needs Chrome or Edge on localhost or HTTPS.', true);
      return;
    }
    if (state.simulationTimer) stopSimulation();
    try {
      // requestPort must run from this user click so the browser can show its chooser.
      const selectedPort = await navigator.serial.requestPort();
      const baudRate = Number.parseInt(ui.baudRate.value, 10) || 9600;
      await selectedPort.open({ baudRate });
      state.port = selectedPort;
      setConnection('serial', 'Connected');
      ui.compatibilityWarning.hidden = true;
      showToast(`Arduino connected at ${baudRate} baud.`);

      const decoder = new TextDecoderStream();
      state.decoderPipe = selectedPort.readable.pipeTo(decoder.writable).catch((error) => {
        if (state.port === selectedPort && error?.name !== 'AbortError') showToast(`Serial stream ended: ${error.message || 'connection lost'}`, true);
      });
      state.reader = decoder.readable.getReader();
      state.readLoop = readSerialLines(state.reader, selectedPort);
    } catch (error) {
      if (error?.name === 'NotFoundError') return;
      showToast(error?.message || 'Could not open the port. Close any other serial monitor and try again.', true);
      if (!state.port) setConnection('offline', 'Disconnected');
    }
  }

  async function readSerialLines(reader, activePort) {
    let pending = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        pending += value;
        let newline;
        while ((newline = pending.indexOf('\n')) !== -1) {
          const line = pending.slice(0, newline).replace(/\r$/, '');
          pending = pending.slice(newline + 1);
          processSerialLine(line);
        }
      }
      // A final tail without a newline is intentionally discarded as a partial packet.
    } catch (error) {
      if (state.port === activePort && error?.name !== 'AbortError') showToast(`Serial read failed: ${error.message || 'unknown error'}`, true);
    } finally {
      try { reader.releaseLock(); } catch { /* stream already released */ }
      if (state.reader === reader) state.reader = null;
      if (state.port === activePort && !state.disconnectPromise) {
        state.port = null;
        setConnection('offline', 'Disconnected');
        showToast('Arduino disconnected.');
        try { await activePort.close(); } catch { /* device may already be unplugged */ }
      }
    }
  }

  function disconnectArduino(silent = false) {
    if (state.disconnectPromise) return state.disconnectPromise;
    const activePort = state.port;
    if (!activePort) {
      setConnection(state.simulationTimer ? 'simulation' : 'offline', state.simulationTimer ? 'Simulation' : 'Disconnected');
      return Promise.resolve();
    }
    state.port = null;
    setConnection(state.simulationTimer ? 'simulation' : 'offline', state.simulationTimer ? 'Simulation' : 'Disconnected');
    state.disconnectPromise = (async () => {
      try { if (state.reader) await state.reader.cancel(); } catch { /* expected during cancellation */ }
      try { if (state.readLoop) await state.readLoop; } catch { /* read loop handles errors */ }
      try { await state.decoderPipe; } catch { /* pipe may reject as it closes */ }
      try { await activePort.close(); } catch { /* it may have already closed */ }
      state.reader = null;
      state.readLoop = null;
      state.decoderPipe = null;
      if (!silent) showToast('Arduino disconnected.');
    })().finally(() => { state.disconnectPromise = null; });
    return state.disconnectPromise;
  }

  function startSimulation() {
    state.simulationTick = 0;
    setConnection('simulation', 'Simulation');
    ui.simulationBtn.setAttribute('aria-pressed', 'true');
    ui.simulationButtonText.textContent = 'Stop Simulation Mode';
    const emit = () => {
      state.simulationTick += 1;
      const phase = state.simulationTick % 94;
      const baseline = 330 + Math.sin(state.simulationTick / 12) * 2;
      let rise;
      if (phase <= 42) rise = 12 + phase * 2.2;
      else if (phase <= 53) rise = 104;
      else if (phase <= 86) rise = 104 - (phase - 53) * 3.1;
      else rise = 4;
      const gas = Math.round(baseline + rise + (Math.random() * 4 - 2));
      const threshold = currentThreshold();
      const packet = {
        gas,
        baseline: Number(baseline.toFixed(1)),
        temp: Number((4.1 + Math.sin(state.simulationTick / 8) * .35).toFixed(1)),
        humidity: Math.round(55 + Math.cos(state.simulationTick / 9) * 3),
        spoiled: gas - baseline >= threshold
      };
      addReading(packet, new Date(), 'simulation');
    };
    emit();
    state.simulationTimer = window.setInterval(emit, 900);
  }

  function stopSimulation() {
    window.clearInterval(state.simulationTimer);
    state.simulationTimer = null;
    ui.simulationBtn.setAttribute('aria-pressed', 'false');
    ui.simulationButtonText.textContent = 'Start Simulation Mode';
    setConnection('offline', 'Disconnected');
  }

  async function toggleSimulation() {
    if (state.simulationTimer) {
      stopSimulation();
      showToast('Simulation stopped. Sensor readings stay in this session.');
      return;
    }
    if (state.port) await disconnectArduino(true);
    startSimulation();
    showToast('Simulation started; gas level will rise and cycle through the alert range.');
  }

  function resetSensorSession() {
    state.readings = [];
    state.rawLineCount = 0;
    state.currentReading = null;
    state.lastSpoiled = null;
    ui.serialLog.querySelectorAll('.log-entry').forEach((entry) => entry.remove());
    ui.logEmpty.hidden = false;
    ui.logCount.textContent = '0 lines';
    ui.gasValue.textContent = '—';
    ui.baselineValue.textContent = '—';
    ui.tempValue.textContent = '—';
    ui.humidityValue.textContent = '—';
    ui.updatedAt.textContent = '—';
    ui.updatedAt.removeAttribute('datetime');
    ui.freshnessBanner.classList.remove('is-fresh', 'is-spoiled');
    ui.freshnessBanner.classList.add('is-waiting');
    ui.freshnessIcon.textContent = '◌';
    ui.freshnessLabel.textContent = 'WAITING FOR SENSOR';
    ui.freshnessDetail.textContent = 'Connect your Arduino or start a simulation to see live freshness readings.';
    ui.spoiledInventoryNotice.hidden = true;
    ui.inventorySpoiledAlert.hidden = true;
    renderRisk(null);
    renderGasStats();
    renderChart();
    renderInventory();
    showToast('Sensor session data and serial log cleared.');
  }

  function csvCell(value) {
    const text = String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function exportCsv() {
    if (!state.readings.length) return;
    const header = ['timestamp', 'gas', 'baseline', 'temp', 'humidity', 'spoiled'];
    const rows = [header, ...state.readings.map(({ timestamp, gas, baseline, temp, humidity, spoiled }) => [timestamp.toISOString(), gas, baseline, temp, humidity, spoiled])];
    const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `freshkeep-sensor-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast(`Exported ${state.readings.length} sensor readings.`);
  }

  function toggleLog() {
    state.logVisible = !state.logVisible;
    ui.logPanel.hidden = !state.logVisible;
    ui.toggleLogBtn.setAttribute('aria-expanded', String(state.logVisible));
    ui.toggleLogText.textContent = state.logVisible ? 'Hide serial log' : 'Show serial log';
    ui.toggleLogArrow.textContent = state.logVisible ? '⌃' : '⌄';
    if (state.logVisible) ui.serialLog.scrollTop = ui.serialLog.scrollHeight;
  }

  function daysUntil(dateText) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText)) return 0;
    const [year, month, day] = dateText.split('-').map(Number);
    const target = new Date(year, month - 1, day);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.round((target.getTime() - today.getTime()) / 86400000);
  }

  function formatDate(dateText) {
    const [year, month, day] = dateText.split('-').map(Number);
    return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(year, month - 1, day));
  }

  function expiryDescription(days) {
    if (days < 0) return `${Math.abs(days)} ${Math.abs(days) === 1 ? 'day' : 'days'} overdue`;
    if (days === 0) return 'Expires today';
    return `${days} ${days === 1 ? 'day' : 'days'} left`;
  }

  function expiryClass(days) {
    if (days < 0) return 'expiry-red';
    if (days <= 3) return 'expiry-orange';
    return 'expiry-green';
  }

  function saveInventory() {
    try {
      localStorage.setItem(INVENTORY_KEY, JSON.stringify(state.inventory));
      return true;
    } catch {
      showToast('Could not save inventory in this browser.', true);
      return false;
    }
  }

  function loadInventory() {
    try {
      const stored = JSON.parse(localStorage.getItem(INVENTORY_KEY) || '[]');
      if (!Array.isArray(stored)) return [];
      return stored.filter((item) => item && typeof item.name === 'string' && CATEGORY_LABELS[item.category] && typeof item.expiryDate === 'string' && typeof item.dateAdded === 'string').map((item) => ({
        id: String(item.id || `${Date.now()}-${Math.random()}`),
        name: item.name.slice(0, 80),
        category: item.category,
        quantity: Number.isFinite(Number(item.quantity)) ? Number(item.quantity) : 1,
        dateAdded: item.dateAdded,
        expiryDate: item.expiryDate
      }));
    } catch {
      return [];
    }
  }

  function makeCell(text, label, className = '') {
    const cell = document.createElement('td');
    cell.dataset.label = label;
    if (className) cell.className = className;
    cell.textContent = text;
    return cell;
  }

  function renderInventory() {
    const sorted = [...state.inventory].sort((a, b) => daysUntil(a.expiryDate) - daysUntil(b.expiryDate) || a.name.localeCompare(b.name));
    const expiringSoon = state.inventory.filter((item) => daysUntil(item.expiryDate) >= 0 && daysUntil(item.expiryDate) <= 3).length;
    const expired = state.inventory.filter((item) => daysUntil(item.expiryDate) < 0).length;
    ui.totalItems.textContent = String(state.inventory.length);
    ui.expiringItems.textContent = String(expiringSoon);
    ui.expiredItems.textContent = String(expired);
    ui.listCount.textContent = `${state.inventory.length} ${state.inventory.length === 1 ? 'item' : 'items'}`;

    ui.inventoryBody.replaceChildren();
    if (!sorted.length) {
      const row = document.createElement('tr');
      row.className = 'empty-row';
      const cell = document.createElement('td');
      cell.colSpan = 6;
      cell.textContent = 'Your fridge list is empty. Add an item to get started.';
      row.appendChild(cell);
      ui.inventoryBody.appendChild(row);
    } else {
      for (const item of sorted) {
        const row = document.createElement('tr');
        row.dataset.itemId = item.id;
        if (state.currentReading?.spoiled && ['dairy', 'cooked'].includes(item.category)) row.classList.add('item-attention');
        row.appendChild(makeCell(item.name, 'Item'));

        const categoryCell = document.createElement('td');
        categoryCell.dataset.label = 'Category';
        const category = document.createElement('span');
        category.className = 'category-pill';
        category.textContent = CATEGORY_LABELS[item.category];
        categoryCell.appendChild(category);
        row.appendChild(categoryCell);
        row.appendChild(makeCell(String(item.quantity), 'Qty'));
        row.appendChild(makeCell(formatDate(item.expiryDate), 'Expires'));

        const expiryCell = document.createElement('td');
        expiryCell.dataset.label = 'Status';
        const badge = document.createElement('span');
        const days = daysUntil(item.expiryDate);
        badge.className = `expiry-badge ${expiryClass(days)}`;
        badge.textContent = expiryDescription(days);
        expiryCell.appendChild(badge);
        row.appendChild(expiryCell);

        const actionCell = document.createElement('td');
        actionCell.dataset.label = 'Actions';
        const actions = document.createElement('div');
        actions.className = 'action-buttons';
        const usedButton = document.createElement('button');
        usedButton.type = 'button';
        usedButton.className = 'row-action';
        usedButton.dataset.action = 'used';
        usedButton.dataset.id = item.id;
        usedButton.textContent = 'Mark as used';
        usedButton.setAttribute('aria-label', `Mark ${item.name} as used`);
        const deleteButton = document.createElement('button');
        deleteButton.type = 'button';
        deleteButton.className = 'row-action delete-action';
        deleteButton.dataset.action = 'delete';
        deleteButton.dataset.id = item.id;
        deleteButton.textContent = 'Delete';
        deleteButton.setAttribute('aria-label', `Delete ${item.name}`);
        actions.append(usedButton, deleteButton);
        actionCell.appendChild(actions);
        row.appendChild(actionCell);
        ui.inventoryBody.appendChild(row);
      }
    }

    const attentionCount = state.inventory.filter((item) => ['dairy', 'cooked'].includes(item.category)).length;
    if (state.currentReading?.spoiled) {
      ui.inventorySpoiledAlert.hidden = false;
      ui.inventorySpoiledText.textContent = attentionCount
        ? `The sensor reports a spoilage signal. ${attentionCount} cooked or dairy ${attentionCount === 1 ? 'item needs' : 'items need'} a closer look.`
        : 'The sensor reports a spoilage signal. Check cooked and dairy items when you add them.';
      ui.spoiledInventoryNotice.hidden = false;
      ui.inventoryAlertCount.textContent = `${attentionCount} ${attentionCount === 1 ? 'item' : 'items'} to check`;
    }
  }

  function addInventoryItem(event) {
    event.preventDefault();
    const name = ui.itemName.value.trim();
    const quantity = Number(ui.itemQuantity.value);
    if (!name || !Number.isFinite(quantity) || quantity <= 0 || !ui.dateAdded.value || !ui.expiryDate.value) {
      showToast('Please complete each item field with a valid quantity and date.', true);
      return;
    }
    const item = {
      id: window.crypto?.randomUUID ? window.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      name,
      category: ui.itemCategory.value,
      quantity,
      dateAdded: ui.dateAdded.value,
      expiryDate: ui.expiryDate.value
    };
    state.inventory.push(item);
    saveInventory();
    renderInventory();
    ui.inventoryForm.reset();
    ui.itemCategory.value = 'dairy';
    ui.itemQuantity.value = '1';
    ui.dateAdded.value = localDateString();
    ui.expiryDate.value = localDateString(new Date(Date.now() + 5 * 86400000));
    ui.itemName.focus();
    showToast(`${name} added to your fridge list.`);
  }

  function handleInventoryAction(event) {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const { id, action } = button.dataset;
    const item = state.inventory.find((entry) => entry.id === id);
    if (!item) return;
    state.inventory = state.inventory.filter((entry) => entry.id !== id);
    saveInventory();
    renderInventory();
    showToast(action === 'used' ? `${item.name} marked as used.` : `${item.name} removed from the list.`);
  }

  function updateSpoiledFromThreshold() {
    if (state.currentReading?.source !== 'simulation') return;
    const reading = state.currentReading;
    const updated = { ...reading, spoiled: reading.gas - reading.baseline >= currentThreshold() };
    const changedToSpoiled = updated.spoiled && state.lastSpoiled !== true;
    state.currentReading = updated;
    state.readings[state.readings.length - 1] = updated;
    state.lastSpoiled = updated.spoiled;
    renderFreshness(updated.spoiled);
    renderInventory();
    if (changedToSpoiled) alertSpoilage();
  }

  ui.connectBtn.addEventListener('click', connectArduino);
  ui.disconnectBtn.addEventListener('click', () => { void disconnectArduino(); });
  ui.simulationBtn.addEventListener('click', () => { void toggleSimulation(); });
  ui.thresholdSlider.addEventListener('input', () => { renderRisk(); renderChart(); updateSpoiledFromThreshold(); });
  ui.notificationToggle.addEventListener('change', () => { void updateNotificationPreference(); });
  ui.beepToggle.addEventListener('change', () => {
    if (ui.beepToggle.checked) {
      try {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (AudioContextClass) { state.audioContext ||= new AudioContextClass(); void state.audioContext.resume(); }
      } catch { /* sound alerts are optional */ }
    }
  });
  ui.toggleLogBtn.addEventListener('click', toggleLog);
  ui.clearDataBtn.addEventListener('click', resetSensorSession);
  ui.exportCsvBtn.addEventListener('click', exportCsv);
  ui.inventoryForm.addEventListener('submit', addInventoryItem);
  ui.inventoryBody.addEventListener('click', handleInventoryAction);

  if ('serial' in navigator) {
    navigator.serial.addEventListener('disconnect', (event) => {
      if (event.port === state.port || event.target === state.port) void disconnectArduino(true);
    });
  } else {
    ui.compatibilityWarning.hidden = false;
    ui.connectBtn.disabled = true;
  }

  ui.dateAdded.value = localDateString();
  ui.expiryDate.value = localDateString(new Date(Date.now() + 5 * 86400000));
  ui.todayLabel.textContent = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date());
  state.inventory = loadInventory();
  renderInventory();
  renderRisk(null);
  renderGasStats();
  initChart();
  renderChart();
  setConnection('offline', 'Disconnected');
})();
