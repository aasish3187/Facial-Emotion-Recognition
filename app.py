from flask import Flask, render_template, Response, jsonify, send_file, request
import cv2
from fer import FER
import datetime
import os
from pymongo import MongoClient
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

# Optional RetinaFace support
try:
    from retinaface import RetinaFace
    RETINAFACE_AVAILABLE = True
except Exception:
    RetinaFace = None
    RETINAFACE_AVAILABLE = False

app = Flask(__name__)

camera = None
camera_running = False
current_mode = "normal"
fer_detector = FER(mtcnn=False)

current_emotions = []

emotion_counts = {
    "angry": 0,
    "disgust": 0,
    "fear": 0,
    "happy": 0,
    "sad": 0,
    "surprise": 0,
    "neutral": 0,
}

emotion_timeline = []

video_writer = None
current_video_path = ""
session_started_at = None
latest_report_path = ""

mongo_enabled = True
collection = None

try:
    client = MongoClient("mongodb://localhost:27017/", serverSelectionTimeoutMS=800)
    client.server_info()
    db = client["emotion_ai_dashboard"]
    collection = db["sessions"]
except Exception:
    mongo_enabled = False

os.makedirs("recordings", exist_ok=True)
os.makedirs("reports", exist_ok=True)


def reset_session_data():
    global current_emotions, emotion_counts, emotion_timeline
    current_emotions = []

    for key in emotion_counts:
        emotion_counts[key] = 0

    emotion_timeline = []


def get_dominant_emotion():
    total = sum(emotion_counts.values())
    if total == 0:
        return "None"
    return max(emotion_counts, key=emotion_counts.get).capitalize()


def start_camera_internal():
    global camera, camera_running, video_writer, current_video_path, session_started_at

    if camera is None or not camera.isOpened():
        camera = cv2.VideoCapture(0, cv2.CAP_DSHOW)
        camera.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
        camera.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)

    if not camera.isOpened():
        camera_running = False
        return False

    reset_session_data()
    camera_running = True
    session_started_at = datetime.datetime.now()

    current_video_path = os.path.join(
        "recordings",
        f"session_{session_started_at.strftime('%Y%m%d_%H%M%S')}.avi",
    )

    fourcc = cv2.VideoWriter_fourcc(*"XVID")
    video_writer = cv2.VideoWriter(current_video_path, fourcc, 20.0, (640, 480))

    return True


def stop_camera_internal():
    global camera, camera_running, video_writer, current_emotions, latest_report_path

    camera_running = False
    current_emotions = []

    if camera is not None and camera.isOpened():
        camera.release()
    camera = None

    if video_writer is not None:
        video_writer.release()
        video_writer = None

    latest_report_path = build_pdf_report(save_to_db=True)


def detect_faces_and_emotions(frame):
    results = []

    if current_mode == "crowd" and RETINAFACE_AVAILABLE:
        try:
            detections = RetinaFace.detect_faces(frame)

            if isinstance(detections, dict):
                for idx, (_, face_data) in enumerate(detections.items(), start=1):
                    area = face_data.get("facial_area")
                    score = float(face_data.get("score", 0))

                    if not area:
                        continue

                    x1, y1, x2, y2 = area
                    x1, y1 = max(0, x1), max(0, y1)
                    x2, y2 = min(frame.shape[1], x2), min(frame.shape[0], y2)

                    face_crop = frame[y1:y2, x1:x2]

                    if face_crop.size == 0:
                        continue

                    fer_result = fer_detector.detect_emotions(face_crop)

                    if fer_result:
                        emotions = fer_result[0]["emotions"]
                        top = max(emotions, key=emotions.get)
                        conf = float(emotions[top])
                    else:
                        top = "neutral"
                        conf = 0.0

                    results.append({
                        "face_no": idx,
                        "emotion": top.capitalize(),
                        "confidence": round(conf * 100, 2),
                        "box": [int(x1), int(y1), int(x2 - x1), int(y2 - y1)],
                        "detection_score": round(score * 100, 2),
                    })
        except Exception:
            pass

    else:
        try:
            fer_results = fer_detector.detect_emotions(frame)

            for idx, item in enumerate(fer_results, start=1):
                x, y, w, h = item["box"]
                emotions = item["emotions"]
                top = max(emotions, key=emotions.get)
                conf = float(emotions[top])

                results.append({
                    "face_no": idx,
                    "emotion": top.capitalize(),
                    "confidence": round(conf * 100, 2),
                    "box": [int(x), int(y), int(w), int(h)],
                    "detection_score": None,
                })
        except Exception:
            pass

    return results


def generate_frames():
    global current_emotions, emotion_timeline

    frame_index = 0

    while camera_running and camera is not None and camera.isOpened():
        ok, frame = camera.read()

        if not ok:
            continue

        frame = cv2.flip(frame, 1)
        frame = cv2.resize(frame, (640, 480))
        frame_index += 1

        if frame_index % 2 == 0:
            current_emotions = detect_faces_and_emotions(frame)
            snapshot = []

            for face in current_emotions:
                emotion_key = face["emotion"].lower()

                if emotion_key in emotion_counts:
                    emotion_counts[emotion_key] += 1

                snapshot.append({
                    "face_no": face["face_no"],
                    "emotion": face["emotion"],
                    "confidence": face["confidence"],
                })

            dominant_now = "None"
            if snapshot:
                temp_counts = {}
                for item in snapshot:
                    temp_counts[item["emotion"]] = temp_counts.get(item["emotion"], 0) + 1
                dominant_now = max(temp_counts, key=temp_counts.get)

            emotion_timeline.append({
                "time": datetime.datetime.now().strftime("%H:%M:%S"),
                "faces": snapshot,
                "dominant": dominant_now,
            })

            if len(emotion_timeline) > 120:
                emotion_timeline = emotion_timeline[-120:]

        for face in current_emotions:
            x, y, w, h = face["box"]
            label = f"Face {face['face_no']}: {face['emotion']} ({face['confidence']}%)"

            cv2.rectangle(frame, (x, y), (x + w, y + h), (0, 255, 0), 2)
            cv2.putText(
                frame,
                label,
                (x, max(25, y - 10)),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.65,
                (0, 255, 0),
                2
            )

        if video_writer is not None:
            video_writer.write(frame)

        ret, buffer = cv2.imencode('.jpg', frame)
        if not ret:
            continue

        frame_bytes = buffer.tobytes()

        yield (
            b'--frame\r\n'
            b'Content-Type: image/jpeg\r\n\r\n' + frame_bytes + b'\r\n'
        )


def build_pdf_report(save_to_db=False):
    now = datetime.datetime.now()

    file_path = os.path.join(
        "reports",
        f"emotion_report_{now.strftime('%Y%m%d_%H%M%S')}.pdf"
    )

    pdf = canvas.Canvas(file_path, pagesize=A4)
    width, height = A4
    y = height - 60

    pdf.setFont("Helvetica-Bold", 18)
    pdf.drawString(60, y, "Emotion Detection Session Report")

    y -= 30
    pdf.setFont("Helvetica", 11)
    pdf.drawString(60, y, f"Generated: {now.strftime('%Y-%m-%d %H:%M:%S')}")

    y -= 20
    pdf.drawString(60, y, f"Mode: {current_mode.capitalize()}")

    y -= 20
    pdf.drawString(60, y, f"Dominant Emotion: {get_dominant_emotion()}")

    y -= 30
    pdf.setFont("Helvetica-Bold", 13)
    pdf.drawString(60, y, "Emotion Counts")

    y -= 24
    pdf.setFont("Helvetica", 11)

    total = max(1, sum(emotion_counts.values()))
    percentages = {}

    for emotion, count in emotion_counts.items():
        percent = round((count / total) * 100, 2)
        percentages[emotion.capitalize()] = percent
        pdf.drawString(70, y, f"{emotion.capitalize()}: {count} ({percent}%)")
        y -= 18

    pdf.save()

    if save_to_db and mongo_enabled and collection is not None:
        try:
            collection.insert_one({
                "time": now.strftime("%Y-%m-%d %H:%M:%S"),
                "mode": current_mode,
                "dominant": get_dominant_emotion(),
                "counts": emotion_counts.copy(),
                "percentages": percentages,
                "timeline": emotion_timeline.copy(),
                "video_path": current_video_path,
                "report_path": file_path,
            })
        except Exception:
            pass

    return file_path


@app.route("/")
def index():
    return render_template(
        "index.html",
        retinaface_available=RETINAFACE_AVAILABLE,
        mongo_enabled=mongo_enabled,
    )


@app.route("/start_camera", methods=["POST"])
def start_camera_route():
    ok = start_camera_internal()

    if ok:
        return jsonify({"message": "Camera started successfully"})

    return jsonify({"message": "Failed to open camera"}), 500


@app.route("/stop_camera", methods=["POST"])
def stop_camera_route():
    stop_camera_internal()
    return jsonify({"message": "Camera stopped"})


@app.route("/video_feed")
def video_feed():
    return Response(generate_frames(), mimetype="multipart/x-mixed-replace; boundary=frame")


@app.route("/emotion")
def emotion():
    return jsonify({
        "faces_detected": len(current_emotions),
        "emotions": current_emotions,
        "dominant": get_dominant_emotion(),
        "mode": current_mode,
    })


@app.route("/report")
def report():
    total = max(1, sum(emotion_counts.values()))
    percentages = {
        emotion.capitalize(): round((count / total) * 100, 2)
        for emotion, count in emotion_counts.items()
    }

    return jsonify({
        "dominant": get_dominant_emotion(),
        "percentages": percentages,
        "timeline": emotion_timeline,
    })


@app.route("/download_pdf")
def download_pdf():
    global latest_report_path

    if not latest_report_path or not os.path.exists(latest_report_path):
        latest_report_path = build_pdf_report(save_to_db=False)

    return send_file(latest_report_path, as_attachment=True)


@app.route("/sessions")
def sessions():
    if mongo_enabled and collection is not None:
        try:
            data = list(collection.find({}, {"_id": 0}).sort("time", -1).limit(10))
            return jsonify(data)
        except Exception:
            pass

    return jsonify([])


@app.route("/set_mode", methods=["POST"])
def set_mode():
    global current_mode

    data = request.get_json(silent=True) or {}
    mode = data.get("mode", "normal").lower()

    if mode not in ["normal", "crowd"]:
        return jsonify({"message": "Invalid mode"}), 400

    if mode == "crowd" and not RETINAFACE_AVAILABLE:
        return jsonify({"message": "RetinaFace is not installed"}), 400

    current_mode = mode
    return jsonify({"message": "Mode updated", "mode": current_mode})


if __name__ == "__main__":
    app.run(debug=False)