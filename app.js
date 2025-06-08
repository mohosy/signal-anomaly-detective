const streamsInput = document.getElementById("streams");
const noiseInput = document.getElementById("noise");
const rateInput = document.getElementById("rate");
const thresholdInput = document.getElementById("threshold");
const pauseBtn = document.getElementById("pause");
const injectBtn = document.getElementById("inject");
const resetBtn = document.getElementById("reset");
const summaryEl = document.getElementById("summary");
const alertsEl = document.getElementById("alerts");

const chart = document.getElementById("chart");
const chartCtx = chart.getContext("2d");
const heatmap = document.getElementById("heatmap");
const heatCtx = heatmap.getContext("2d");

const palette = ["#72f0c7", "#66c2ff", "#f8d66d", "#ff8c7a", "#d9a3ff", "#9ce57b", "#ffad5c", "#8dd9dd"];

let running = true;
let t = 0;
let series = [];
let history = [];
let alertFeed = [];
let detections = 0;
let injectedPending = false;

function updateLabels() {
  document.getElementById("streamsValue").textContent = streamsInput.value;
  document.getElementById("noiseValue").textContent = Number(noiseInput.value).toFixed(1);
  document.getElementById("rateValue").textContent = Number(rateInput.value).toFixed(3);
  document.getElementById("thresholdValue").textContent = Number(thresholdInput.value).toFixed(1);
}

function resizeCanvas(canvas, ctx) {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.floor(rect.width * dpr);
  canvas.height = Math.floor(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function randomNormal() {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function meanStd(values) {
  const n = values.length || 1;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const variance = values.reduce((acc, x) => acc + (x - mean) ** 2, 0) / n;
  return { mean, std: Math.sqrt(variance) || 1e-6 };
}

function resetState() {
  const count = Number(streamsInput.value);
  series = Array.from({ length: count }, (_, i) => ({
    id: i,
    phase: Math.random() * Math.PI * 2,
    drift: (Math.random() * 2 - 1) * 0.08,
    value: 0,
    window: [],
    anomalies: 0
  }));
  history = [];
  alertFeed = [];
  detections = 0;
  t = 0;
}

function pushAlert(message) {
  alertFeed.unshift(message);
  if (alertFeed.length > 24) alertFeed.pop();
  alertsEl.innerHTML = alertFeed.map((a) => `<div class="alert-item">${a}</div>`).join("");
}

function sampleSeries(s, dt) {
  const noise = Number(noiseInput.value);
  const anomalyRate = Number(rateInput.value);

  const baseline = Math.sin(t * 0.8 + s.phase) * 1.8 + Math.cos(t * 0.21 + s.phase * 0.4) * 0.9;
  const trend = s.drift * t;
  let value = baseline + trend + randomNormal() * noise * 0.4;

  let anomaly = false;
  if (Math.random() < anomalyRate * dt * 25 || injectedPending) {
    const spike = randomNormal() * 6 + (Math.random() > 0.5 ? 9 : -9);
    value += spike;
    anomaly = true;
    injectedPending = false;
  }

  s.value = value;
  s.window.push(value);
  if (s.window.length > 70) s.window.shift();

  if (s.window.length > 15) {
    const { mean, std } = meanStd(s.window);
    const z = Math.abs((value - mean) / std);
    if (z > Number(thresholdInput.value)) {
      s.anomalies += 1;
      detections += 1;
      pushAlert(`t=${t.toFixed(1)}s | stream ${s.id + 1} | z=${z.toFixed(2)} | value=${value.toFixed(2)}`);
    }
  }

  return anomaly;
}

function tick(dt) {
  t += dt;

  const snapshot = [];
  series.forEach((s) => {
    sampleSeries(s, dt);
    snapshot.push(s.value);
  });

  history.push(snapshot);
  if (history.length > 320) history.shift();
}

function drawLineChart() {
  resizeCanvas(chart, chartCtx);
  const w = chart.clientWidth;
  const h = chart.clientHeight;
  const pad = { t: 20, r: 20, b: 28, l: 44 };

  chartCtx.fillStyle = "#08111a";
  chartCtx.fillRect(0, 0, w, h);

  chartCtx.strokeStyle = "#1e3550";
  for (let i = 0; i <= 6; i += 1) {
    const y = pad.t + (i / 6) * (h - pad.t - pad.b);
    chartCtx.beginPath();
    chartCtx.moveTo(pad.l, y);
    chartCtx.lineTo(w - pad.r, y);
    chartCtx.stroke();
  }

  const flat = history.flat();
  const min = Math.min(-12, ...flat);
  const max = Math.max(12, ...flat);
  const range = Math.max(1, max - min);

  function xPos(i) {
    return pad.l + (i / Math.max(1, history.length - 1)) * (w - pad.l - pad.r);
  }

  function yPos(v) {
    return h - pad.b - ((v - min) / range) * (h - pad.t - pad.b);
  }

  series.forEach((s, idx) => {
    chartCtx.beginPath();
    history.forEach((row, i) => {
      const x = xPos(i);
      const y = yPos(row[idx]);
      if (i === 0) chartCtx.moveTo(x, y);
      else chartCtx.lineTo(x, y);
    });
    chartCtx.strokeStyle = palette[idx % palette.length];
    chartCtx.lineWidth = 1.7;
    chartCtx.stroke();
  });

  chartCtx.fillStyle = "#c7d8ee";
  chartCtx.font = "12px General Sans, sans-serif";
  chartCtx.fillText(`max ${max.toFixed(1)}`, 6, 16);
  chartCtx.fillText(`min ${min.toFixed(1)}`, 6, h - 8);
}

function drawHeatmap() {
  resizeCanvas(heatmap, heatCtx);
  const w = heatmap.clientWidth;
  const h = heatmap.clientHeight;

  heatCtx.fillStyle = "#09121b";
  heatCtx.fillRect(0, 0, w, h);

  if (!history.length || !series.length) return;

  const rows = series.length;
  const cols = history.length;
  const cellW = w / cols;
  const cellH = h / rows;

  const flat = history.flat();
  const min = Math.min(...flat);
  const max = Math.max(...flat);
  const range = Math.max(1e-6, max - min);

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const v = history[c][r];
      const tNorm = (v - min) / range;
      const red = Math.floor(255 * tNorm);
      const blue = Math.floor(255 * (1 - tNorm));
      const green = 90;
      heatCtx.fillStyle = `rgb(${red},${green},${blue})`;
      heatCtx.fillRect(c * cellW, r * cellH, cellW + 1, cellH + 1);
    }
  }

  heatCtx.fillStyle = "#d5e5f8";
  heatCtx.font = "12px General Sans, sans-serif";
  heatCtx.fillText("Stream Intensity Heatmap", 8, 16);
}

function updateSummary() {
  const anomalies = series.reduce((sum, s) => sum + s.anomalies, 0);
  const avg = series.length
    ? series.reduce((sum, s) => sum + s.value, 0) / series.length
    : 0;

  summaryEl.innerHTML = [
    `<strong>Runtime:</strong> ${t.toFixed(1)}s`,
    `<strong>Total Detections:</strong> ${detections}`,
    `<strong>Mean Signal:</strong> ${avg.toFixed(2)}`,
    `<strong>Per-stream anomalies:</strong> ${series.map((s) => s.anomalies).join(" / ")}`
  ].join("<br>");
}

let last = performance.now();
function frame(ts) {
  const dt = Math.min(0.05, (ts - last) / 1000);
  last = ts;

  if (running) tick(dt);

  drawLineChart();
  drawHeatmap();
  updateSummary();

  requestAnimationFrame(frame);
}

[streamsInput, noiseInput, rateInput, thresholdInput].forEach((el) => {
  el.addEventListener("input", updateLabels);
});
streamsInput.addEventListener("change", resetState);
resetBtn.addEventListener("click", resetState);
injectBtn.addEventListener("click", () => { injectedPending = true; });
pauseBtn.addEventListener("click", () => {
  running = !running;
  pauseBtn.textContent = running ? "Pause" : "Resume";
});

window.addEventListener("resize", () => {
  drawLineChart();
  drawHeatmap();
});

updateLabels();
resetState();
requestAnimationFrame((ts) => {
  last = ts;
  requestAnimationFrame(frame);
});
