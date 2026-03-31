/**
 * FaceScope — face.js
 * Facial expression tracker using face-api.js
 * Models loaded from jsDelivr CDN
 */

// ── Config ──────────────────────────────────────────────
const MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model';
const DETECT_INTERVAL_MS = 80;   // ~12 fps detection
const LOG_DEBOUNCE_MS    = 2500; // min ms between log entries
const MAX_LOG_ITEMS      = 30;

// Emotion metadata
const EMOTION_META = {
  happy:     { emoji: '😄', label: 'Happy'     },
  sad:       { emoji: '😢', label: 'Sad'       },
  angry:     { emoji: '😠', label: 'Angry'     },
  fearful:   { emoji: '😨', label: 'Fearful'   },
  disgusted: { emoji: '🤢', label: 'Disgusted' },
  surprised: { emoji: '😮', label: 'Surprised' },
  neutral:   { emoji: '😐', label: 'Neutral'   },
};

// ── DOM references ───────────────────────────────────────
const video         = document.getElementById('video');
const overlay       = document.getElementById('overlay');
const statusPill    = document.getElementById('statusPill');
const statusText    = document.getElementById('statusText');
const loaderOverlay = document.getElementById('loaderOverlay');
const loaderText    = document.getElementById('loaderText');
const loaderBar     = document.getElementById('loaderBar');
const dominantEmoji = document.getElementById('dominantEmoji');
const dominantLabel = document.getElementById('dominantLabel');
const dominantConf  = document.getElementById('dominantConf');
const barsContainer = document.getElementById('barsContainer');
const logList       = document.getElementById('logList');
const fpsCounter    = document.getElementById('fpsCounter');
const faceCount     = document.getElementById('faceCount');
const ageGender     = document.getElementById('ageGender');

// ── State ────────────────────────────────────────────────
let lastLogTime     = 0;
let lastLogEmotion  = '';
let frameCount      = 0;
let lastFpsTime     = performance.now();
let detectionLoop   = null;
let ctx             = null;

// ── Utility ──────────────────────────────────────────────
function setStatus(msg, type = '') {
  statusText.textContent = msg;
  statusPill.className = 'status-pill' + (type ? ' ' + type : '');
}

function setLoaderProgress(pct, msg) {
  loaderBar.style.width = pct + '%';
  loaderText.textContent = msg;
}

function hideLoader() {
  loaderOverlay.classList.add('hidden');
  setTimeout(() => loaderOverlay.style.display = 'none', 700);
}

function formatTime(date) {
  return date.toTimeString().slice(0, 8);
}

// ── Build emotion bars once on load ──────────────────────
function buildBars() {
  barsContainer.innerHTML = '';
  Object.keys(EMOTION_META).forEach(key => {
    const row = document.createElement('div');
    row.className = 'bar-row';
    row.id = 'bar-row-' + key;
    row.innerHTML = `
      <div class="bar-top">
        <span class="bar-name">${EMOTION_META[key].emoji} ${EMOTION_META[key].label}</span>
        <span class="bar-pct" id="pct-${key}">0%</span>
      </div>
      <div class="bar-track">
        <div class="bar-fill" id="fill-${key}" style="width:0%"></div>
      </div>`;
    barsContainer.appendChild(row);
  });
}

// ── Update UI with detection results ─────────────────────
function updateUI(detections) {
  const ctx2d = overlay.getContext('2d');
  ctx2d.clearRect(0, 0, overlay.width, overlay.height);

  if (!detections || detections.length === 0) {
    faceCount.textContent = 'Faces: 0';
    ageGender.textContent = 'Age/Gender: —';
    dominantEmoji.textContent = '—';
    dominantLabel.textContent = 'No Face';
    dominantConf.textContent = '0%';
    // Reset bars
    Object.keys(EMOTION_META).forEach(key => {
      document.getElementById('fill-' + key).style.width = '0%';
      document.getElementById('pct-' + key).textContent = '0%';
      document.getElementById('fill-' + key).classList.remove('dominant');
    });
    return;
  }

  faceCount.textContent = `Faces: ${detections.length}`;

  // Use the first face for emotion display
  const face = detections[0];

  // Age & gender
  if (face.age !== undefined) {
    const genderLabel = face.gender === 'male' ? '♂' : '♀';
    const genderConf  = Math.round((face.genderProbability || 0) * 100);
    ageGender.textContent = `Age: ~${Math.round(face.age)} | ${genderLabel} ${genderConf}%`;
  }

  // Expressions
  const expressions = face.expressions;
  if (!expressions) return;

  const sorted = Object.entries(expressions).sort((a, b) => b[1] - a[1]);
  const [topKey, topVal] = sorted[0];
  const topMeta = EMOTION_META[topKey] || { emoji: '❓', label: topKey };
  const topPct  = Math.round(topVal * 100);

  dominantEmoji.textContent = topMeta.emoji;
  dominantLabel.textContent = topMeta.label.toUpperCase();
  dominantConf.textContent  = topPct + '%';

  // Update all bars
  Object.entries(expressions).forEach(([key, val]) => {
    const pct  = Math.round(val * 100);
    const fill = document.getElementById('fill-' + key);
    const pctEl = document.getElementById('pct-' + key);
    if (fill) {
      fill.style.width = pct + '%';
      fill.classList.toggle('dominant', key === topKey);
    }
    if (pctEl) pctEl.textContent = pct + '%';
  });

  // Log if dominant emotion changed meaningfully
  const now = Date.now();
  if (
    topPct > 40 &&
    (topKey !== lastLogEmotion || now - lastLogTime > LOG_DEBOUNCE_MS)
  ) {
    addLog(topKey, topPct);
    lastLogEmotion = topKey;
    lastLogTime    = now;
  }

  // Draw bounding boxes on canvas
  detections.forEach(det => {
    const box = det.detection.box;
    ctx2d.strokeStyle = '#00e5ff';
    ctx2d.lineWidth   = 1.5;
    ctx2d.shadowColor = '#00e5ff';
    ctx2d.shadowBlur  = 10;
    ctx2d.strokeRect(box.x, box.y, box.width, box.height);

    // Landmark dots
    if (det.landmarks) {
      ctx2d.fillStyle = 'rgba(0,229,255,0.6)';
      ctx2d.shadowBlur = 4;
      det.landmarks.positions.forEach(pt => {
        ctx2d.beginPath();
        ctx2d.arc(pt.x, pt.y, 1.5, 0, 2 * Math.PI);
        ctx2d.fill();
      });
    }

    // Label above box
    const meta = EMOTION_META[topKey] || { emoji: '❓', label: topKey };
    ctx2d.font      = 'bold 13px "Share Tech Mono", monospace';
    ctx2d.fillStyle = '#00e5ff';
    ctx2d.shadowBlur = 8;
    ctx2d.fillText(
      `${meta.emoji} ${meta.label.toUpperCase()} ${topPct}%`,
      box.x, box.y > 18 ? box.y - 6 : box.y + box.height + 16
    );
    ctx2d.shadowBlur = 0;
  });
}

// ── Add log entry ─────────────────────────────────────────
function addLog(emotion, pct) {
  const placeholder = logList.querySelector('.log-placeholder');
  if (placeholder) placeholder.remove();

  const meta = EMOTION_META[emotion] || { emoji: '❓', label: emotion };
  const li   = document.createElement('li');
  li.className = 'log-item';
  li.innerHTML = `
    <span class="log-time">${formatTime(new Date())}</span>
    <span class="log-emotion">${meta.emoji} ${meta.label}</span>
    <span class="log-conf">${pct}%</span>`;

  logList.prepend(li);

  // Trim old entries
  const items = logList.querySelectorAll('.log-item');
  if (items.length > MAX_LOG_ITEMS) items[items.length - 1].remove();
}

// ── FPS counter ───────────────────────────────────────────
function updateFPS() {
  frameCount++;
  const now     = performance.now();
  const elapsed = now - lastFpsTime;
  if (elapsed >= 1000) {
    const fps     = Math.round((frameCount * 1000) / elapsed);
    fpsCounter.textContent = `FPS: ${fps}`;
    frameCount   = 0;
    lastFpsTime  = now;
  }
}

// ── Resize overlay to match video ────────────────────────
function syncOverlay() {
  overlay.width  = video.videoWidth;
  overlay.height = video.videoHeight;
  overlay.style.width  = '100%';
  overlay.style.height = '100%';
}

// ── Main detection loop ───────────────────────────────────
async function runDetection() {
  if (video.readyState < 2) return;

  syncOverlay();

  const options = new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.4 });

  const detections = await faceapi
    .detectAllFaces(video, options)
    .withFaceLandmarks(true)
    .withFaceExpressions()
    .withAgeAndGender();

  updateUI(detections);
  updateFPS();
}

// ── Camera setup ──────────────────────────────────────────
async function startCamera() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
      audio: false,
    });
    video.srcObject = stream;
    await new Promise(res => { video.onloadedmetadata = res; });
    await video.play();
  } catch (err) {
    throw new Error('Camera access denied: ' + err.message);
  }
}

// ── Load models ───────────────────────────────────────────
async function loadModels() {
  const steps = [
    { pct: 15, msg: 'Loading face detector…',        fn: () => faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL) },
    { pct: 40, msg: 'Loading landmark model…',       fn: () => faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODEL_URL) },
    { pct: 65, msg: 'Loading expression model…',     fn: () => faceapi.nets.faceExpressionNet.loadFromUri(MODEL_URL) },
    { pct: 88, msg: 'Loading age & gender model…',   fn: () => faceapi.nets.ageGenderNet.loadFromUri(MODEL_URL) },
  ];

  for (const step of steps) {
    setLoaderProgress(step.pct, step.msg);
    await step.fn();
  }
  setLoaderProgress(100, 'Models loaded ✓');
}

// ── Boot ──────────────────────────────────────────────────
async function boot() {
  buildBars();
  setStatus('Loading models…');

  try {
    await loadModels();
    setLoaderProgress(100, 'Starting camera…');
    await startCamera();

    hideLoader();
    setStatus('Tracking active', 'active');

    // Start loop
    detectionLoop = setInterval(runDetection, DETECT_INTERVAL_MS);

  } catch (err) {
    console.error('FaceScope boot error:', err);
    setLoaderProgress(0, '⚠ ' + err.message);
    loaderText.style.color = '#ff3c6e';
    setStatus('Error — ' + err.message, 'error');
  }
}

// ── Wait for face-api.js to load ──────────────────────────
window.addEventListener('load', () => {
  // Poll until faceapi is available
  const wait = setInterval(() => {
    if (typeof faceapi !== 'undefined') {
      clearInterval(wait);
      boot();
    }
  }, 100);
});