const startBtn = document.getElementById("startBtn");
const stopBtn = document.getElementById("stopBtn");
const reportBtn = document.getElementById("reportBtn");
const pdfBtn = document.getElementById("pdfBtn");
const csvBtn = document.getElementById("csvBtn");
const normalModeBtn = document.getElementById("normalModeBtn");
const crowdModeBtn = document.getElementById("crowdModeBtn");
const videoFeed = document.getElementById("videoFeed");
const videoPlaceholder = document.getElementById("videoPlaceholder");
const videoWrapper = document.getElementById("videoWrapper");
const emotionText = document.getElementById("emotionText");
const facesDetected = document.getElementById("facesDetected");
const dominantEmotion = document.getElementById("dominantEmotion");
const currentMode = document.getElementById("currentMode");
const historyList = document.getElementById("historyList");

let emotionInterval = null;
let isFetchingEmotion = false;
let camera_running_local = false;
let emotionChart = null;
let timelineChart = null;
let lastFetchTime = Date.now();
let confidenceThreshold = 50;
let sessionStartTime = null;
let timerInterval = null;
let lastDominant = '';

let currentDominantEmotion = "none";
const ambientBg = document.getElementById("ambientBg");
const particleCanvas = document.getElementById("particleCanvas");
let particleCtx = particleCanvas.getContext('2d');
let particles = [];
let animationFrameId;

// ── Unified Emotion Palette ──
const EMOTION_PALETTE = {
    happy:    '#10B981',
    sad:      '#3B82F6',
    angry:    '#EF4444',
    surprise: '#8B5CF6',
    fear:     '#06B6D4',
    disgust:  '#F59E0B',
    neutral:  '#64748B'
};

// Apply saved theme immediately
(function() {
    const t = localStorage.getItem('fed-theme') || 'light';
    document.documentElement.setAttribute('data-theme', t);
    const icon = document.querySelector('#themeToggle i');
    if (icon) icon.className = t === 'dark' ? 'fa-solid fa-sun' : 'fa-solid fa-moon';
})();

// Resize canvas
function resizeCanvas() {
    particleCanvas.width = window.innerWidth;
    particleCanvas.height = window.innerHeight;
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

// Chart.js — iOS 26 Liquid Glass
Chart.defaults.color = '#4B5E7A';
Chart.defaults.font.family = "'Inter', system-ui, sans-serif";

const chartColors = Object.values(EMOTION_PALETTE);

startBtn.addEventListener("click", async () => {
    startBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Starting...';
    const response = await fetch("/start_camera", { method: "POST" });
    const data = await response.json();
    setTimeout(() => { startBtn.innerHTML = '<i class="fa-solid fa-play"></i> Start Camera'; }, 1000);
    if (!response.ok) { showToast(data.message, 'error'); return; }

    videoFeed.src = "/video_feed?ts=" + Date.now();
    videoFeed.style.display = "block";
    videoPlaceholder.style.display = "none";
    videoWrapper.classList.add("recording");
    startTimer();

    let isFetchingEmotion = false;
    async function startEmotionLoop() {
        if (!camera_running_local) return;
        if (!isFetchingEmotion) await fetchEmotion();
        requestAnimationFrame(() => { setTimeout(startEmotionLoop, 200); });
    }
    window.camera_running_local = true;
    startEmotionLoop();
    if (!animationFrameId) animateParticles();
    showToast('Camera started', 'success');
});

stopBtn.addEventListener("click", async () => {
    const response = await fetch("/stop_camera", { method: "POST" });
    const data = await response.json();
    if (emotionInterval) { clearInterval(emotionInterval); emotionInterval = null; }
    camera_running_local = false;
    stopTimer();
    videoFeed.src = "";
    videoFeed.style.display = "none";
    ambientBg.style.background = "";
    videoPlaceholder.style.display = "flex";
    videoWrapper.classList.remove("recording");
    emotionText.innerHTML = '<div class="empty-state"><i class="fa-solid fa-check"></i> Session ended. Report ready.</div>';
    await generateReport();
    await loadSessions();
    showToast('Session saved. Report ready.', 'success');
});

reportBtn.addEventListener("click", async () => {
    reportBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Generating...';
    await generateReport();
    reportBtn.innerHTML = '<i class="fa-solid fa-chart-pie"></i> Report';
    showToast('Report updated', 'info');
});

pdfBtn.addEventListener("click", () => {
    pdfBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>...';
    window.open("/download_pdf", "_blank");
    setTimeout(() => { pdfBtn.innerHTML = '<i class="fa-solid fa-file-pdf"></i> PDF'; }, 2000);
    showToast('Downloading PDF report', 'info');
});

csvBtn.addEventListener("click", () => {
    csvBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>...';
    window.open("/download_csv", "_blank");
    setTimeout(() => { csvBtn.innerHTML = '<i class="fa-solid fa-file-csv"></i> CSV'; }, 2000);
    showToast('Exporting CSV data', 'info');
});

document.getElementById('bundleBtn').addEventListener('click', () => {
    window.open('/download_bundle', '_blank');
    showToast('Downloading session bundle (ZIP)', 'info');
});

document.getElementById('snapshotBtn').addEventListener('click', () => {
    if (!camera_running_local) { showToast('Start camera first', 'warning'); return; }
    window.open('/snapshot', '_blank');
    showToast('Snapshot saved!', 'success');
});

document.getElementById('fullscreenBtn').addEventListener('click', () => {
    if (!document.fullscreenElement) videoWrapper.requestFullscreen();
    else document.exitFullscreen();
});

document.getElementById('themeToggle').addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('fed-theme', next);
    const icon = document.querySelector('#themeToggle i');
    icon.className = next === 'dark' ? 'fa-solid fa-sun' : 'fa-solid fa-moon';
    showToast(next === 'dark' ? 'Dark mode on' : 'Light mode on', 'info');
});

document.getElementById('aboutBtn').addEventListener('click', () => {
    document.getElementById('aboutModal').classList.add('open');
});
document.getElementById('closeAboutBtn').addEventListener('click', () => {
    document.getElementById('aboutModal').classList.remove('open');
});
document.getElementById('aboutModal').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) e.currentTarget.classList.remove('open');
});

const thresholdSlider = document.getElementById('thresholdSlider');
const thresholdVal = document.getElementById('thresholdVal');
thresholdSlider.addEventListener('input', () => {
    confidenceThreshold = parseInt(thresholdSlider.value);
    thresholdVal.textContent = confidenceThreshold;
    const pct = confidenceThreshold + '%';
    thresholdSlider.style.background = `linear-gradient(to right, var(--accent-main) ${pct}, rgba(0,0,0,0.1) ${pct})`;
});

document.addEventListener('keydown', (e) => {
    if (['INPUT','TEXTAREA'].includes(e.target.tagName)) return;
    switch(e.key) {
        case ' ': e.preventDefault(); camera_running_local ? stopBtn.click() : startBtn.click(); break;
        case 'r': case 'R': reportBtn.click(); break;
        case 's': case 'S': document.getElementById('snapshotBtn').click(); break;
        case 'f': case 'F': document.getElementById('fullscreenBtn').click(); break;
        case '1': normalModeBtn.click(); break;
        case '2': crowdModeBtn.click(); break;
        case 'Escape': document.getElementById('aboutModal').classList.remove('open'); break;
    }
});

normalModeBtn.addEventListener("click", () => setMode("normal"));
crowdModeBtn.addEventListener("click", () => setMode("crowd"));

async function setMode(mode) {
    const response = await fetch("/set_mode", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode })
    });
    const data = await response.json();
    if (!response.ok) { showToast(data.message || 'Could not change mode', 'error'); return; }
    currentMode.textContent = capitalize(data.mode);
    if (mode === "normal") { normalModeBtn.classList.add("active"); crowdModeBtn.classList.remove("active"); }
    else { crowdModeBtn.classList.add("active"); normalModeBtn.classList.remove("active"); }
    showToast(`Switched to ${capitalize(mode)} mode`, 'info');
}

let lastLog = "";

async function fetchEmotion() {
    if (isFetchingEmotion) return;
    isFetchingEmotion = true;
    try {
        const now = Date.now();
        const latency = now - lastFetchTime;
        const fps = Math.min(99, Math.round(1000 / latency));
        lastFetchTime = now;
        const fpsBadge = document.getElementById('fpsBadge');
        if (fpsBadge) fpsBadge.textContent = `${fps} FPS`;

        const response = await fetch("/emotion");
        const data = await response.json();

        animateValue(facesDetected, parseInt(facesDetected.textContent) || 0, data.faces_detected, 500);
        currentMode.textContent = capitalize(data.mode);
        currentDominantEmotion = data.dominant ? data.dominant.toLowerCase() : "none";

        // Animate dominant emotion badge only on change
        if (data.dominant !== lastDominant) {
            lastDominant = data.dominant;
            dominantEmotion.classList.remove('emotion-pop');
            void dominantEmotion.offsetWidth;
            dominantEmotion.textContent = data.dominant;
            dominantEmotion.classList.add('emotion-pop');
        }

        const domCard = dominantEmotion.parentElement;
        const filtered = (data.emotions || []).filter(f => f.confidence >= confidenceThreshold);

        if (filtered.length === 0) {
            emotionText.innerHTML = '<div class="empty-state"><i class="fa-solid fa-user-slash"></i> No face detected</div>';
            domCard.classList.remove('high-confidence-glow');
            updateFaviconAndTitle("none");
            return;
        }

        let html = '';
        let highestConfidence = 0;
        filtered.forEach(face => {
            const emo = face.emotion.toLowerCase();
            const color = EMOTION_PALETTE[emo] || '#007AFF';
            const emoji = emotionEmojis[emo] || '🤖';
            html += `<div class="live-emotion-item">
                <div class="emotion-row">
                    <strong>Face ${face.face_no}</strong>
                    <span class="emotion-label">${emoji} ${capitalize(face.emotion)}</span>
                    <span class="conf-value">${face.confidence}%</span>
                </div>
                <div class="conf-bar-track">
                    <div class="conf-bar-fill" style="width:${face.confidence}%;background:${color}"></div>
                </div>
            </div>`;
            if (face.confidence > highestConfidence) highestConfidence = face.confidence;
        });
        emotionText.innerHTML = html;

        if (highestConfidence > 90) domCard.classList.add('high-confidence-glow');
        else domCard.classList.remove('high-confidence-glow');

        updateFaviconAndTitle(data.dominant);
    } catch (error) {
        emotionText.innerHTML = '<div class="empty-state"><i class="fa-solid fa-triangle-exclamation"></i> Error fetching data</div>';
    } finally {
        isFetchingEmotion = false;
    }
}

async function generateReport() {
    const response = await fetch("/report");
    const data = await response.json();
    dominantEmotion.textContent = data.dominant;

    renderEmotionChart(data.percentages);
    renderTimelineChart(data.timeline);
}

function renderEmotionChart(percentages) {
    const ctx = document.getElementById("emotionChart").getContext("2d");
    if (emotionChart) emotionChart.destroy();

    const dataValues = Object.values(percentages);
    const labels = Object.keys(percentages);
    
    // Check if empty
    if (dataValues.every(val => val === 0)) {
        return; // don't render empty chart
    }

    // Create Gradients for Doughnut
    const gradients = labels.map((_, i) => {
        const g = ctx.createLinearGradient(0, 0, 0, 300);
        const baseColor = chartColors[i % chartColors.length];
        g.addColorStop(0, baseColor);
        g.addColorStop(1, baseColor + '33'); // Add transparency (hex 33 = 20%)
        return g;
    });

    emotionChart = new Chart(ctx, {
        type: "doughnut",
        data: {
            labels: labels,
            datasets: [{
                data: dataValues,
                backgroundColor: gradients,
                hoverBackgroundColor: chartColors,
                borderWidth: 0,
                borderRadius: 10,
                hoverOffset: 10
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '80%',
            plugins: {
                legend: { 
                    position: 'right',
                    labels: { 
                        color: "#7A6A50",
                        padding: 20,
                        usePointStyle: true,
                        pointStyle: 'circle',
                        font: { family: "'Inter', sans-serif", size: 13 }
                    } 
                },
                tooltip: {
                    backgroundColor: 'rgba(255,255,255,0.92)',
                    titleColor: '#111827',
                    bodyColor: '#4B5E7A',
                    padding: 12,
                    borderColor: 'rgba(0,122,255,0.15)',
                    borderWidth: 1,
                    cornerRadius: 10
                }
            }
        }
    });
}

function renderTimelineChart(timeline) {
    const ctx = document.getElementById("timelineChart").getContext("2d");
    if (timelineChart) timelineChart.destroy();

    if (!timeline || timeline.length === 0) return;

    const mapped = {};
    timeline.forEach((item, idx) => {
        mapped[idx + 1] = emotionToNumber(item.dominant);
    });

    const gradient = ctx.createLinearGradient(0, 0, 0, 300);
    gradient.addColorStop(0, 'rgba(2, 132, 199, 0.4)');
    gradient.addColorStop(1, 'rgba(2, 132, 199, 0)');

    timelineChart = new Chart(ctx, {
        type: "line",
        data: {
            labels: Object.keys(mapped),
            datasets: [{
                label: "Dominant Emotion",
                data: Object.values(mapped),
                borderColor: '#0284C7',
                backgroundColor: gradient,
                borderWidth: 3,
                tension: 0.4,
                fill: true,
                pointBackgroundColor: '#0284C7',
                pointBorderColor: '#FFFFFF',
                pointBorderWidth: 2,
                pointRadius: 4,
                pointHoverRadius: 6
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                x: {
                    grid: { display: false, drawBorder: false },
                    ticks: { maxTicksLimit: 10, color: '#4B5E7A' }
                },
                y: {
                    min: 0, max: 7,
                    grid: { color: 'rgba(0,0,0,0.05)', drawBorder: false },
                    ticks: {
                        color: '#4B5E7A',
                        callback: function(value) { return numberToEmotion(value); },
                        stepSize: 1
                    }
                }
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: 'rgba(255,255,255,0.92)',
                    titleColor: '#111827',
                    bodyColor: '#4B5E7A',
                    padding: 12,
                    borderColor: 'rgba(0,122,255,0.15)',
                    borderWidth: 1,
                    cornerRadius: 6,
                    callbacks: {
                        label: function(context) {
                            return `Emotion: ${numberToEmotion(context.raw)}`;
                        }
                    }
                }
            }
        }
    });
}

async function loadSessions() {
    const response = await fetch("/sessions");
    const data = await response.json();
    historyList.innerHTML = "";
    if (!data || data.length === 0) {
        historyList.innerHTML = '<li class="empty-state"><i class="fa-solid fa-clock"></i> No previous sessions found</li>';
        return;
    }

    data.forEach(session => {
        const li = document.createElement("li");
        li.innerHTML = `
            <strong><i class="fa-regular fa-calendar"></i> ${session.time}</strong>
            <div><span style="color: #94A3B8;">Mode:</span> ${capitalize(session.mode || "normal")}</div>
            <div><span style="color: #94A3B8;">Dominant:</span> <span style="color: #3B82F6; font-weight: 500;">${session.dominant}</span></div>
        `;
        historyList.appendChild(li);
    });
}

function emotionToNumber(emotion) {
    const map = {
        "None": 0,
        "Angry": 1,
        "Disgust": 2,
        "Fear": 3,
        "Happy": 4,
        "Sad": 5,
        "Surprise": 6,
        "Neutral": 7
    };
    return map[emotion] ?? 0;
}

function numberToEmotion(number) {
    const map = {
        0: "None",
        1: "Angry",
        2: "Disgust",
        3: "Fear",
        4: "Happy",
        5: "Sad",
        6: "Surprise",
        7: "Neutral"
    };
    return map[number] ?? "";
}

function capitalize(text) {
    if (!text) return "";
    return text.charAt(0).toUpperCase() + text.slice(1);
}

function animateValue(obj, start, end, duration) {
    if (start === end) return;
    let startTimestamp = null;
    const step = (timestamp) => {
        if (!startTimestamp) startTimestamp = timestamp;
        const progress = Math.min((timestamp - startTimestamp) / duration, 1);
        obj.innerHTML = Math.floor(progress * (end - start) + start);
        if (progress < 1) {
            window.requestAnimationFrame(step);
        } else {
            obj.innerHTML = end;
        }
    };
    window.requestAnimationFrame(step);
}

const emotionEmojis = {
    "happy": "😊",
    "sad": "😢",
    "angry": "😠",
    "surprise": "😲",
    "fear": "😨",
    "disgust": "🤢",
    "neutral": "😐",
    "none": "🤖",
    "none detected": "🤖"
};

function updateFaviconAndTitle(emotion) {
    if (!emotion) return;
    const lowerEmo = emotion.toLowerCase();
    const emoji = emotionEmojis[lowerEmo] || "🤖";
    
    document.title = `${emoji} ${capitalize(emotion)}`;
    
    const canvas = document.createElement('canvas');
    canvas.height = 32;
    canvas.width = 32;
    const ctx = canvas.getContext('2d');
    ctx.font = '24px serif';
    ctx.fillText(emoji, 2, 24);
    
    let link = document.querySelector("link[rel~='icon']");
    if (!link) {
        link = document.createElement('link');
        link.rel = 'icon';
        document.getElementsByTagName('head')[0].appendChild(link);
    }
    link.href = canvas.toDataURL("image/png");
    
    // Luminous Cloud Edition — Vibrant Light Gradients
    const emotionColors = {
        "happy":    "linear-gradient(160deg, #A8D8B0 0%, #BDD6EF 50%, #D8E8FA 100%)",
        "sad":      "linear-gradient(160deg, #7AAEE8 0%, #99BDF0 50%, #C5D8F8 100%)",
        "angry":    "linear-gradient(160deg, #EF9090 0%, #D0A8C8 50%, #BFCFEF 100%)",
        "surprise": "linear-gradient(160deg, #B09AE0 0%, #9ABAEA 50%, #C5D5F8 100%)",
        "fear":     "linear-gradient(160deg, #80BAD8 0%, #99CCE0 50%, #C0DAFA 100%)",
        "neutral":  "linear-gradient(160deg, #A8C4E8 0%, #BED1EC 50%, #CCDAF5 100%)",
        "none":     "linear-gradient(160deg, #A8C4E8 0%, #BED1EC 35%, #CCDAF5 70%, #D8E6FA 100%)"
    };

    const blobColors = {
        "happy":    ["#34C759", "#A8D8B0", "#F0FDFA"],
        "sad":      ["#007AFF", "#7AAEE8", "#E0F2FE"],
        "angry":    ["#FF3B30", "#EF9090", "#FEE2E2"],
        "surprise": ["#BF5AF2", "#B09AE0", "#F5F3FF"],
        "fear":     ["#5AC8FA", "#80BAD8", "#ECFEFF"],
        "neutral":  ["#0EA5E9", "#A8C4E8", "#F0F9FF"],
        "none":     ["#0EA5E9", "#A8C4E8", "#F0F9FF"]
    };

    ambientBg.style.background = emotionColors[lowerEmo] || emotionColors["none"];
    
    // Update Glow Blobs
    const colors = blobColors[lowerEmo] || blobColors["none"];
    document.querySelectorAll('.blob').forEach((blob, i) => {
        blob.style.background = colors[i] || colors[0];
    });
}

// 3D Parallax Tilt Effect (Optimized with requestAnimationFrame)
document.addEventListener('mousemove', e => {
    let ticking = false;
    if (!ticking) {
        window.requestAnimationFrame(() => {
            const xPercent = (e.clientX / window.innerWidth) - 0.5;
            const yPercent = (e.clientY / window.innerHeight) - 0.5;
            
            // Shift blobs (Parallax)
            document.querySelectorAll('.blob').forEach((blob, i) => {
                const depth = (i + 1) * 20;
                blob.style.transform = `translate(${xPercent * depth}px, ${yPercent * depth}px)`;
            });
            ticking = false;
        });
        ticking = true;
    }
});

document.querySelectorAll('.glass-card, .mini-card').forEach(card => {
    let ticking = false;
    card.addEventListener('mousemove', e => {
        if (!ticking) {
            window.requestAnimationFrame(() => {
                const rect = card.getBoundingClientRect();
                const x = e.clientX - rect.left;
                const y = e.clientY - rect.top;
                const centerX = rect.width / 2;
                const centerY = rect.height / 2;
                const rotateX = ((y - centerY) / centerY) * -3; // Reduced intensity for performance
                const rotateY = ((x - centerX) / centerX) * 3;
                
                card.style.transform = `perspective(1000px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) scale3d(1.01, 1.01, 1.01)`;
                ticking = false;
            });
            ticking = true;
        }
    });
    
    card.addEventListener('mouseleave', () => {
        card.style.transform = 'perspective(1000px) rotateX(0) rotateY(0) scale3d(1, 1, 1)';
    });
});

// Particle Engine
function animateParticles() {
    particleCtx.clearRect(0, 0, particleCanvas.width, particleCanvas.height);
    
    // Spawn new
    if (Math.random() < 0.2 && currentDominantEmotion !== "none" && currentDominantEmotion !== "neutral") {
        particles.push({
            x: Math.random() * particleCanvas.width,
            y: currentDominantEmotion === 'happy' ? particleCanvas.height + 10 : -10,
            size: Math.random() * 3 + 1,
            speedY: currentDominantEmotion === 'happy' ? -(Math.random() * 2 + 1) : (Math.random() * 3 + 2),
            speedX: (Math.random() - 0.5) * 1,
            life: 1.0,
            emotion: currentDominantEmotion
        });
    }

    for (let i = particles.length - 1; i >= 0; i--) {
        let p = particles[i];
        p.y += p.speedY;
        p.x += p.speedX;
        p.life -= 0.005;

        particleCtx.beginPath();
        particleCtx.arc(p.x, p.y, p.size, 0, Math.PI * 2);

        if (p.emotion === 'happy')      particleCtx.fillStyle = `rgba(52,199,89,${p.life})`;
        else if (p.emotion === 'sad')   particleCtx.fillStyle = `rgba(0,122,255,${p.life})`;
        else if (p.emotion === 'angry') particleCtx.fillStyle = `rgba(255,59,48,${p.life})`;
        else                            particleCtx.fillStyle = `rgba(75,94,122,${p.life * 0.5})`;

        particleCtx.fill();

        if (p.life <= 0) particles.splice(i, 1);
    }
    
    animationFrameId = requestAnimationFrame(animateParticles);
}

window.onload = async () => {
    videoFeed.style.display = "none";
    videoPlaceholder.style.display = "flex";
    await loadSessions();
    await generateReport();
    buildEmotionChips();
};

// ─── Session Timer ────────────────────────────────
function startTimer() {
    sessionStartTime = Date.now();
    const timerEl = document.getElementById('sessionTimer');
    timerInterval = setInterval(() => {
        const s = Math.floor((Date.now() - sessionStartTime) / 1000);
        timerEl.textContent = `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;
    }, 1000);
}
function stopTimer() {
    clearInterval(timerInterval);
    timerInterval = null;
    document.getElementById('sessionTimer').textContent = '00:00';
}

// ─── Toast Notifications ─────────────────────────
function showToast(message, type = 'info') {
    const icons = { success:'circle-check', error:'circle-xmark', warning:'triangle-exclamation', info:'circle-info' };
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.innerHTML = `<i class="fa-solid fa-${icons[type]||icons.info}"></i> ${message}`;
    document.getElementById('toastContainer').appendChild(toast);
    setTimeout(() => toast.classList.add('show'), 20);
    setTimeout(() => { toast.classList.remove('show'); setTimeout(() => toast.remove(), 400); }, 3500);
}

// ─── Emotion Chips (About Modal) ──────────────────
function buildEmotionChips() {
    const container = document.getElementById('emotionChips');
    if (!container) return;
    const emojis = { happy:'😊', sad:'😢', angry:'😠', surprise:'😲', fear:'😨', disgust:'🤢', neutral:'😐' };
    Object.entries(EMOTION_PALETTE).forEach(([emo, color]) => {
        const chip = document.createElement('div');
        chip.className = 'emotion-chip';
        chip.style.background = color;
        chip.innerHTML = `${emojis[emo]||''} ${capitalize(emo)}`;
        container.appendChild(chip);
    });
}
