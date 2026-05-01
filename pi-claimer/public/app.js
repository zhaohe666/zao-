'use strict';

// ── DOM refs ──────────────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);

const horizonUrlsEl = $('horizonUrls');
const baseFeeEl     = $('baseFee');
const destAddrEl    = $('destAddr');
const memoEl        = $('memo');
const mnemonicsEl   = $('mnemonics');
const feeMnemonicsEl= $('feeMnemonics');
const autoDetectEl  = $('autoDetect');
const manualPanel   = $('manualPanel');
const callBeforeEl  = $('callBefore');
const startBtn      = $('startBtn');
const stopBtn       = $('stopBtn');
const countdownWrap = $('countdownWrap');
const countdownEl   = $('countdown');
const scheduleInfo  = $('scheduleInfo');
const logBox        = $('logBox');
const statusDot     = $('statusDot');
const clearBtn      = $('clearBtn');

// ── State ─────────────────────────────────────────────────────────────────────
let ws = null;
let countdownTimer = null;
let scheduleTs = null;

// ── Toggle manual panel ───────────────────────────────────────────────────────
autoDetectEl.addEventListener('change', () => {
  manualPanel.classList.toggle('hidden', autoDetectEl.checked);
});

// ── Log helpers ───────────────────────────────────────────────────────────────
function appendLog(text, color = 'default') {
  const span = document.createElement('span');
  span.className = `log-${color}`;
  const ts = new Date().toTimeString().slice(0, 8);
  span.textContent = `${ts}  ${text}\n`;
  logBox.appendChild(span);
  logBox.scrollTop = logBox.scrollHeight;
}

function clearLog() {
  logBox.innerHTML = '';
}

clearBtn.addEventListener('click', clearLog);

// ── Countdown logic ───────────────────────────────────────────────────────────
function startCountdown(ts) {
  scheduleTs = ts;
  countdownWrap.classList.remove('hidden');
  stopCountdown();
  countdownTimer = setInterval(tickCountdown, 50);
  tickCountdown();
}

function stopCountdown() {
  if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
}

function tickCountdown() {
  if (!scheduleTs) return;
  const diff = scheduleTs - Date.now() / 1000;
  if (diff <= 0) {
    countdownEl.textContent = '发射！！！';
    countdownEl.classList.add('fire');
    stopCountdown();
    return;
  }
  const h  = Math.floor(diff / 3600);
  const m  = Math.floor((diff % 3600) / 60);
  const s  = Math.floor(diff % 60);
  const cs = Math.floor((diff % 1) * 100);
  countdownEl.textContent =
    `${pad(h)}:${pad(m)}:${pad(s)}.${pad(cs)}`;
  countdownEl.classList.remove('fire');
  // Color urgency
  if (diff < 5) countdownEl.style.color = 'var(--primary)';
  else if (diff < 30) countdownEl.style.color = 'var(--red)';
  else countdownEl.style.color = 'var(--yellow)';
}

function pad(n) { return String(n).padStart(2, '0'); }

// ── Build config from form ────────────────────────────────────────────────────
function getConfig() {
  return {
    horizonUrls:  horizonUrlsEl.value.trim(),
    baseFee:      parseInt(baseFeeEl.value) || 100000,
    destAddr:     destAddrEl.value.trim(),
    memo:         memoEl.value.trim(),
    mnemonics:    mnemonicsEl.value,
    feeMnemonics: feeMnemonicsEl.value,
    autoDetect:   autoDetectEl.checked,
    callBefore:   parseFloat(callBeforeEl.value) || 0,
    schedule: {
      day:   parseInt($('sDay').value)  || 1,
      month: parseInt($('sMon').value)  || 1,
      year:  parseInt($('sYear').value) || 2024,
      hour:  parseInt($('sHour').value) || 0,
      min:   parseInt($('sMin').value)  || 0,
      sec:   parseInt($('sSec').value)  || 0,
    },
  };
}

function validateConfig(cfg) {
  if (!cfg.horizonUrls) return '请填写 Horizon 服务器地址';
  if (!cfg.destAddr)    return '请填写目标地址';
  if (!cfg.mnemonics.trim()) return '请填写申领钱包助记词';
  if (!cfg.feeMnemonics.trim()) return '请填写付费钱包助记词';
  return null;
}

// ── Set UI state ──────────────────────────────────────────────────────────────
function setRunning(running) {
  startBtn.disabled = running;
  startBtn.classList.toggle('hidden', running);
  stopBtn.classList.toggle('hidden', !running);
  setStatusDot(running ? 'running' : '');
}

function setStatusDot(state) {
  statusDot.className = 'status-dot' + (state ? ' ' + state : '');
  const titles = { connected:'已连接', running:'运行中', done:'已完成', error:'出错', '':'未连接' };
  statusDot.title = titles[state] || state;
}

// ── WebSocket ─────────────────────────────────────────────────────────────────
function connect(onOpen) {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${location.host}`);

  ws.onopen = () => {
    setStatusDot('connected');
    if (onOpen) onOpen();
  };

  ws.onmessage = e => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    handleMessage(msg);
  };

  ws.onclose = () => {
    if (startBtn.disabled) {
      // Unexpected close while running
      appendLog('[连接中断] WebSocket 已断开', 'err');
      setRunning(false);
    }
    setStatusDot('');
    ws = null;
  };

  ws.onerror = () => {
    setStatusDot('error');
  };
}

function handleMessage(msg) {
  switch (msg.type) {
    case 'started':
      appendLog('[开始] 任务已启动...', 'ok');
      break;
    case 'log':
      appendLog(msg.text, msg.color || 'default');
      break;
    case 'schedule':
      startCountdown(msg.executeTs);
      scheduleInfo.textContent = `目标时间：${msg.label || new Date(msg.executeTs * 1000).toLocaleString('zh-CN')}`;
      break;
    case 'tick':
      // Server-driven tick — we use client-side timer instead, ignore
      break;
    case 'fire':
      stopCountdown();
      countdownEl.textContent = '发射！！！';
      countdownEl.classList.add('fire');
      countdownEl.style.color = 'var(--primary)';
      break;
    case 'done':
      appendLog('[结束] 任务完成。', 'ok');
      setRunning(false);
      stopCountdown();
      setStatusDot('done');
      break;
    default:
      break;
  }
}

// ── Start button ──────────────────────────────────────────────────────────────
startBtn.addEventListener('click', () => {
  const cfg = getConfig();
  const err = validateConfig(cfg);
  if (err) { alert(err); return; }

  clearLog();
  scheduleTs = null;
  countdownEl.textContent = '--:--:--';
  countdownEl.classList.remove('fire');
  countdownWrap.classList.add('hidden');
  scheduleInfo.textContent = '';

  setRunning(true);
  appendLog('[系统] 正在连接 WebSocket...', 'warn');

  const send = () => ws.send(JSON.stringify({ type: 'start', config: cfg }));

  if (ws && ws.readyState === WebSocket.OPEN) {
    send();
  } else {
    connect(send);
  }
});

// ── Stop button ───────────────────────────────────────────────────────────────
stopBtn.addEventListener('click', () => {
  if (ws) { ws.close(); ws = null; }
  stopCountdown();
  setRunning(false);
  appendLog('[系统] 用户已中止操作。', 'warn');
  setStatusDot('');
});

// ── Pre-connect on page load ──────────────────────────────────────────────────
connect(null);

// ── Prefill current date/time for manual schedule ────────────────────────────
(function prefillDate() {
  const now = new Date();
  $('sYear').value  = now.getFullYear();
  $('sMon').value   = now.getMonth() + 1;
  $('sDay').value   = now.getDate();
  $('sHour').value  = now.getHours();
  $('sMin').value   = now.getMinutes();
  $('sSec').value   = now.getSeconds();
})();
