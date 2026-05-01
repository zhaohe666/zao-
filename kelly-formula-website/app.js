'use strict';

// ── DOM refs ──────────────────────────────────────────────────────────────────
const winProbInput   = document.getElementById('winProb');
const winProbSlider  = document.getElementById('winProbSlider');
const oddsInput      = document.getElementById('odds');
const oddsSlider     = document.getElementById('oddsSlider');
const capitalInput   = document.getElementById('capital');

const kellyFractionEl  = document.getElementById('kellyFraction');
const kellyAmountEl    = document.getElementById('kellyAmount');
const halfKellyAmountEl = document.getElementById('halfKellyAmount');
const expectedReturnEl = document.getElementById('expectedReturn');
const warningBox       = document.getElementById('warningBox');

const roundsInput   = document.getElementById('rounds');
const simCountSel   = document.getElementById('simCount');
const runSimBtn     = document.getElementById('runSim');
const compareLabel  = document.getElementById('compareRoundsLabel');

// ── Kelly core ────────────────────────────────────────────────────────────────
function kelly(p, b) {
  const q = 1 - p;
  return (b * p - q) / b;
}

function fmt(n, decimals = 2) {
  return n.toLocaleString('zh-CN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function fmtMoney(n) {
  if (Math.abs(n) >= 1e8) return fmt(n / 1e8, 2) + ' 亿元';
  if (Math.abs(n) >= 1e4) return fmt(n / 1e4, 2) + ' 万元';
  return fmt(n, 0) + ' 元';
}

// ── Update results ────────────────────────────────────────────────────────────
function updateResults() {
  const p = parseFloat(winProbInput.value) / 100;
  const b = parseFloat(oddsInput.value);
  const capital = parseFloat(capitalInput.value);

  if (isNaN(p) || isNaN(b) || isNaN(capital) || p <= 0 || p >= 1 || b <= 0 || capital <= 0) return;

  const f = kelly(p, b);
  const q = 1 - p;
  const ev = p * b - q; // expected value per unit

  if (f <= 0 || ev <= 0) {
    kellyFractionEl.textContent = '0%';
    kellyAmountEl.textContent = '0 元';
    halfKellyAmountEl.textContent = '0 元';
    expectedReturnEl.textContent = fmt(ev * 100, 2) + '%';
    warningBox.classList.remove('hidden');
    updateCompareChart(p, b, capital);
    return;
  }

  warningBox.classList.add('hidden');

  const fraction = Math.min(f, 1);
  kellyFractionEl.textContent = fmt(fraction * 100, 2) + '%';
  kellyAmountEl.textContent = fmtMoney(capital * fraction);
  halfKellyAmountEl.textContent = fmtMoney(capital * fraction / 2);
  expectedReturnEl.textContent = fmt(ev * 100, 2) + '%';

  updateGrowthChart(p, b, fraction, capital);
  updateCompareChart(p, b, capital);
}

// ── Growth simulation chart ───────────────────────────────────────────────────
let growthChart = null;

function simulatePaths(p, b, f, capital, rounds, paths) {
  const results = [];
  for (let i = 0; i < paths; i++) {
    const path = [capital];
    let cur = capital;
    for (let r = 0; r < rounds; r++) {
      const win = Math.random() < p;
      const bet = cur * f;
      cur = win ? cur + bet * b : cur - bet;
      cur = Math.max(cur, 0.01);
      path.push(cur);
    }
    results.push(path);
  }
  return results;
}

function updateGrowthChart(p, b, f, capital) {
  const rounds = Math.max(10, Math.min(500, parseInt(roundsInput.value) || 100));
  const paths  = parseInt(simCountSel.value) || 20;

  const sims = simulatePaths(p, b, f, capital, rounds, paths);
  const labels = Array.from({ length: rounds + 1 }, (_, i) => i);

  const datasets = sims.map((path, idx) => ({
    data: path,
    borderColor: `hsla(${220 + idx * 7}, 70%, 55%, 0.45)`,
    backgroundColor: 'transparent',
    borderWidth: 1.5,
    pointRadius: 0,
    tension: 0.3,
  }));

  // Median line
  const medianData = labels.map(i => {
    const vals = sims.map(s => s[i]).sort((a, b) => a - b);
    return vals[Math.floor(vals.length / 2)];
  });
  datasets.push({
    label: '中位数路径',
    data: medianData,
    borderColor: '#f59e0b',
    backgroundColor: 'transparent',
    borderWidth: 3,
    pointRadius: 0,
    tension: 0.3,
  });

  if (growthChart) growthChart.destroy();
  const ctx = document.getElementById('growthChart').getContext('2d');
  growthChart = new Chart(ctx, {
    type: 'line',
    data: { labels, datasets },
    options: {
      animation: { duration: 400 },
      plugins: {
        legend: { display: true, labels: { filter: item => item.text === '中位数路径', color: '#64748b', font: { size: 12 } } },
        tooltip: { enabled: false },
      },
      scales: {
        x: { ticks: { maxTicksLimit: 10, color: '#94a3b8' }, grid: { color: '#f1f5f9' } },
        y: {
          ticks: {
            color: '#94a3b8',
            callback: v => v >= 1e4 ? (v / 1e4).toFixed(0) + 'w' : v.toFixed(0),
          },
          grid: { color: '#f1f5f9' },
        },
      },
      responsive: true,
      maintainAspectRatio: false,
    },
  });
}

// ── Compare chart ─────────────────────────────────────────────────────────────
let compareChart = null;

function medianGrowth(p, b, f, capital, rounds, trials = 200) {
  const finals = [];
  for (let t = 0; t < trials; t++) {
    let cur = capital;
    for (let r = 0; r < rounds; r++) {
      const win = Math.random() < p;
      const bet = cur * f;
      cur = win ? cur + bet * b : cur - bet;
      cur = Math.max(cur, 0.01);
    }
    finals.push(cur);
  }
  finals.sort((a, c) => a - c);
  return finals[Math.floor(finals.length / 2)];
}

function updateCompareChart(p, b, capital) {
  const rounds = Math.max(10, Math.min(500, parseInt(roundsInput.value) || 100));
  compareLabel.textContent = rounds;

  const f = Math.max(0, kelly(p, b));
  const fractions = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0].map(pct => ({
    label: pct === 0 ? '不投入' : (pct * 100).toFixed(0) + '%',
    value: pct,
  }));

  const medians = fractions.map(({ value }) => medianGrowth(p, b, value, capital, rounds));

  const colors = fractions.map(({ value }) => {
    const diff = Math.abs(value - f);
    if (diff < 0.06) return '#4f7df3';   // near kelly → blue
    if (value > f * 1.5) return '#ef4444'; // over-bet → red
    return '#94a3b8';
  });

  if (compareChart) compareChart.destroy();
  const ctx2 = document.getElementById('compareChart').getContext('2d');
  compareChart = new Chart(ctx2, {
    type: 'bar',
    data: {
      labels: fractions.map(f => f.label),
      datasets: [{
        label: `${rounds} 轮后中位数资金`,
        data: medians,
        backgroundColor: colors,
        borderRadius: 6,
      }],
    },
    options: {
      animation: { duration: 400 },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => ' ' + fmtMoney(ctx.parsed.y),
          },
        },
      },
      scales: {
        x: { ticks: { color: '#94a3b8' }, grid: { display: false } },
        y: {
          ticks: {
            color: '#94a3b8',
            callback: v => v >= 1e8 ? (v / 1e8).toFixed(1) + '亿' :
                           v >= 1e4 ? (v / 1e4).toFixed(0) + 'w' : v.toFixed(0),
          },
          grid: { color: '#f1f5f9' },
        },
      },
      responsive: true,
      maintainAspectRatio: false,
    },
  });
}

// ── Sync sliders ──────────────────────────────────────────────────────────────
winProbSlider.addEventListener('input', () => {
  winProbInput.value = winProbSlider.value;
  updateResults();
});
winProbInput.addEventListener('input', () => {
  winProbSlider.value = Math.min(99, Math.max(1, winProbInput.value));
  updateResults();
});

oddsSlider.addEventListener('input', () => {
  oddsInput.value = oddsSlider.value;
  updateResults();
});
oddsInput.addEventListener('input', () => {
  const v = Math.min(10, Math.max(0.1, parseFloat(oddsInput.value) || 1));
  oddsSlider.value = v;
  updateResults();
});

capitalInput.addEventListener('input', updateResults);
runSimBtn.addEventListener('click', updateResults);
roundsInput.addEventListener('change', updateResults);
simCountSel.addEventListener('change', updateResults);

// ── Init ──────────────────────────────────────────────────────────────────────
updateResults();
