const startBtn = document.getElementById("startBtn");
const stopBtn = document.getElementById("stopBtn");
const reportBtn = document.getElementById("reportBtn");
const pdfBtn = document.getElementById("pdfBtn");
const normalModeBtn = document.getElementById("normalModeBtn");
const crowdModeBtn = document.getElementById("crowdModeBtn");
const videoFeed = document.getElementById("videoFeed");
const videoPlaceholder = document.getElementById("videoPlaceholder");
const emotionText = document.getElementById("emotionText");
const facesDetected = document.getElementById("facesDetected");
const dominantEmotion = document.getElementById("dominantEmotion");
const currentMode = document.getElementById("currentMode");
const historyList = document.getElementById("historyList");

let emotionInterval = null;
let emotionChart = null;
let timelineChart = null;

startBtn.addEventListener("click", async () => {
    const response = await fetch("/start_camera", { method: "POST" });
    const data = await response.json();
    if (!response.ok) {
        alert(data.message);
        return;
    }
    videoFeed.src = "/video_feed?ts=" + Date.now();
    videoFeed.style.display = "block";
    videoPlaceholder.style.display = "none";

    if (emotionInterval) clearInterval(emotionInterval);
    emotionInterval = setInterval(fetchEmotion, 900);
});

stopBtn.addEventListener("click", async () => {
    const response = await fetch("/stop_camera", { method: "POST" });
    const data = await response.json();

    if (emotionInterval) {
        clearInterval(emotionInterval);
        emotionInterval = null;
    }
    videoFeed.src = "";
    videoFeed.style.display = "none";
    videoPlaceholder.style.display = "flex";
    emotionText.innerHTML = "Camera stopped. Report ready.";
    await generateReport();
    await loadSessions();
    if (data.message) alert(data.message);
});

reportBtn.addEventListener("click", generateReport);
pdfBtn.addEventListener("click", () => window.open("/download_pdf", "_blank"));

normalModeBtn.addEventListener("click", () => setMode("normal"));
crowdModeBtn.addEventListener("click", () => setMode("crowd"));

async function setMode(mode) {
    const response = await fetch("/set_mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode })
    });
    const data = await response.json();
    if (!response.ok) {
        alert(data.message || "Could not change mode");
        return;
    }
    currentMode.textContent = capitalize(data.mode);
}

async function fetchEmotion() {
    try {
        const response = await fetch("/emotion");
        const data = await response.json();
        facesDetected.textContent = data.faces_detected;
        dominantEmotion.textContent = data.dominant;
        currentMode.textContent = capitalize(data.mode);

        if (!data.emotions || data.emotions.length === 0) {
            emotionText.innerHTML = "No face detected";
            return;
        }

        let html = `<div class="faces-count">Faces Detected: ${data.faces_detected}</div>`;
        data.emotions.forEach(face => {
            html += `
                <div class="live-emotion-item">
                    <strong>Face ${face.face_no}</strong><br>
                    Emotion: ${face.emotion}<br>
                    Confidence: ${face.confidence}%
                </div>
            `;
        });
        emotionText.innerHTML = html;
    } catch (error) {
        emotionText.innerHTML = "Unable to fetch emotion data";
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

    emotionChart = new Chart(ctx, {
        type: "doughnut",
        data: {
            labels: Object.keys(percentages),
            datasets: [{
                data: Object.values(percentages),
                borderWidth: 1
            }]
        },
        options: {
            responsive: true,
            plugins: {
                legend: { labels: { color: "#eaf7ff" } }
            }
        }
    });
}

function renderTimelineChart(timeline) {
    const ctx = document.getElementById("timelineChart").getContext("2d");
    if (timelineChart) timelineChart.destroy();

    const mapped = {};
    timeline.forEach((item, idx) => {
        mapped[idx + 1] = emotionToNumber(item.dominant);
    });

    timelineChart = new Chart(ctx, {
        type: "line",
        data: {
            labels: Object.keys(mapped),
            datasets: [{
                label: "Dominant Emotion Over Time",
                data: Object.values(mapped),
                tension: 0.25,
                fill: false
            }]
        },
        options: {
            responsive: true,
            scales: {
                x: {
                    ticks: { color: "#d8efff" },
                    title: { display: true, text: "Timeline Frames", color: "#d8efff" }
                },
                y: {
                    min: 0,
                    max: 7,
                    ticks: {
                        color: "#d8efff",
                        callback: function(value) {
                            return numberToEmotion(value);
                        }
                    }
                }
            },
            plugins: {
                legend: { labels: { color: "#eaf7ff" } }
            }
        }
    });
}

async function loadSessions() {
    const response = await fetch("/sessions");
    const data = await response.json();
    historyList.innerHTML = "";
    if (!data || data.length === 0) {
        historyList.innerHTML = "<li>No previous sessions found</li>";
        return;
    }

    data.forEach(session => {
        const li = document.createElement("li");
        li.innerHTML = `
            <strong>${session.time}</strong><br>
            Mode: ${capitalize(session.mode || "normal")}<br>
            Dominant: ${session.dominant}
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

window.onload = async () => {
    videoFeed.style.display = "none";
    videoPlaceholder.style.display = "flex";
    await loadSessions();
    await generateReport();
};
