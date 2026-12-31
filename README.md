
# 2-DOF Camera Gimbal

A 2-degree-of-freedom camera gimbal control project with automatic tracking for color, face, and QR code targets.

---

## 📋 Features

- 🎮 Keyboard manual control for gimbal
- 🎯 Color object auto tracking
- 👤 Face auto tracking
- 📱 QR code auto tracking
- 🔒 Target locking mechanism
- 🚀 Quick startup (using DSHOW backend)
- 🌐 Browser control over GitHub Pages, no installation (Web Serial)

---

## 🛠 Hardware Configurations

- **Servo Model**: SCS009
- **Servo Assignment**:
  - Servo #1: Left/right rotation control
  - Servo #2: Tilt up/down control
- **Communication Type**: Serial bus driver board
- **Driver Board Chip**: CH343
- **Baud Rate**: Default 1Mbps

### Servo Parameters

| Parameter | Servo #1 (Left/Right) | Servo #2 (Up/Down) |
|-----------|------------------------|-----------------------|
| Range | 220-802 | 220-511 |
| Center | 511 | 511 |
| Note | 220=Left, 802=Right | 220=Up, 511=Center |

---

## 📁 Project Structure

```
2-DOF-Camera-Gimbal/
├── docs/            # Documentation and tutorials
│   └── tutorials/  # Tutorial files
├── examples/        # Example programs
│   ├── auto_tracking_demo.py  # Full tracking demo
│   ├── basic_usage.py        # Basic usage examples
│   ├── keyboard_control.py    # Keyboard control examples
│   └── diagnostic.py         # Diagnostic tools
├── src/            # Source code
│   ├── detectors/  # Target detectors
│   │   ├── color_detector.py
│   │   ├── face_detector.py
│   │   └── qr_detector.py
│   ├── trackers/  # Tracking controllers
│   │   └── tracking_controller.py
│   └── sc_servo.py  # Servo communication library
├── web/            # Static browser control page (GitHub Pages, Web Serial)
├── .github/        # GitHub Actions (Pages deployment)
├── .gitignore
├── requirements.txt
└── README.md
```

---

## 🚀 Quick Start

### 1. Install Dependencies

Use a virtual environment so the packages do not pollute your global Python:

```bash
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
```

On Windows, `setup_env.bat` does this automatically. Then `run_app.bat` starts the desktop host app (see below).

### 2. Find Available Devices

**Find Available Cameras**
```bash
python examples/list_cameras.py
```

**Find Available Serial Ports**
```bash
python examples/list_ports.py
```

### 3. Run the Demo

Configure with command line arguments:
```bash
python examples/auto_tracking_demo.py --camera 0 --port COM3 --color red
```

**Parameter Descriptions**
- `--camera` or `-c`: Camera index (default 0)
- `--port` or `-p`: Serial port device (default COM3)
- `--color` or `-C`: Default color (default red)

---

## 🌐 Web Control (no installation)

Open [https://juxi-technology.github.io/2dof-camera-gimbal/](https://juxi-technology.github.io/2dof-camera-gimbal/) in desktop Chrome or Edge. The page talks to the CH343 serial board directly through Web Serial, and the camera, color / face / QR detection and tracking all run in the browser. Nothing is installed and no data leaves the computer.

1. Plug in the gimbal (CH343) and the camera, then open the link.
2. Click **Add port…** and pick the CH343 serial port.
3. Click **Connect**.
4. Use the **Manual** tab for sliders and Center, or the **Camera tracking** tab: choose Color, Face or QR mode, start the camera and lock a target.

Web Serial only exists in Chromium browsers (desktop Chrome or Edge). Firefox and Safari show a read-only page: camera preview works, servo control does not. Calibration values are stored in this browser's localStorage from the Calibration tab; the same tab can export and import `calibration.json` in the Python format. The tab lists the 7 steps: connect, release torque, record the center, record pan left/right and tilt up/down limits, then Save and center.

Face detection uses MediaPipe BlazeFace (`web/models/blaze_face_short_range.tflite`, assets in `web/vendor/mediapipe/`); the Python version uses the OpenCV Haar cascade. QR detection uses jsQR (`web/vendor/jsQR.js`).

The static site lives in `web/` and is published by `.github/workflows/pages.yml`.

---

## 🖥️ Desktop Host App (Windows, one click)

`host_gui.py` is a native Tkinter window with the same layout and dark style as the web page: manual control, color / face / QR tracking, and calibration.

1. Double-click `setup_env.bat` once. It creates a private virtual environment in `.venv` and installs `requirements.txt` inside it. Your global Python is not modified.
2. Double-click `run_app.bat`. A desktop window opens. Pick the COM port (CH343 is marked with ★) and click **Connect**.

The desktop app pins `opencv-python<5` because OpenCV 5 removed the Haar face detector used by the Python face mode.

Chinese step-by-step guide: [docs/tutorials/cn/06-脚本使用教程.md](docs/tutorials/cn/06-脚本使用教程.md).

---

## 🎮 Usage Instructions

### Hotkeys

| Key | Function Description |
|------|----------------|
| `1` | Switch to face tracking mode |
| `2` | Switch to color tracking mode |
| `C` | Connect gimbal |
| `R` | Return to center |
| `T` | Lock/start tracking target |
| `S` | Stop tracking |
| `X` | Color mode: Red |
| `Y` | Color mode: Green |
| `Z` | Color mode: Blue |
| `Q` | Exit program |

### Auto Tracking Usage Flow

1. Press `C` to connect the gimbal
2. Select mode (press `1` or `2`)
3. Move target object to center of frame
4. Press `T` to lock target
5. Move target, gimbal will auto follow

---

## 📚 Documentation and Tutorials

For detailed tutorials, check the [docs/tutorials/](docs/tutorials/) directory:

- English tutorials in [docs/tutorials/en/](docs/tutorials/en/README.md)
- [简体中文 (Simplified Chinese)](docs/tutorials/cn/README.md)
- [繁體中文 (Traditional Chinese)](docs/tutorials/hk/README.md)
- [日本語 (Japanese)](docs/tutorials/ja/README.md)
- [한국어 (Korean)](docs/tutorials/ko/README.md)
- [Deutsch (German)](docs/tutorials/de/README.md)
- [Français (French)](docs/tutorials/fr/README.md)
- [Español (Spanish)](docs/tutorials/es/README.md)
- [Italiano (Italian)](docs/tutorials/it/README.md)
- [Português (Brasil)](docs/tutorials/pt-br/README.md)
- [Português (Portugal)](docs/tutorials/pt-pt/README.md)

---

## 🔧 Technical Notes

### Tracking Control Parameters

In `src/trackers/tracking_controller.py` you can adjust:

| Parameter | Default Value | Description |
|------------|----------------|----------------|
| `kp_pan` | 0.10 | Pan tracking proportional gain |
| `kp_tilt` | 0.12 | Tilt tracking proportional gain |
| `kd_pan` / `kd_tilt` | 0.12 / 0.15 | Derivative damping gains |
| `dead_zone` | 20 | Dead zone (pixels), no movement within this range |
| `min_move_interval` | 0.06 | Minimum move interval (seconds) |

Per-move travel time adapts to the step size (60–250 ms).

### Center Calibration

If the servos were mounted slightly off-center, run

```bash
python examples/calibrate.py --port COM3
```

and follow the prompts: move the gimbal by hand to your center position, then to
each mechanical limit. It writes `calibration.json` (gitignored), which all
programs load automatically. Without the file, the defaults 220-802/511 (pan)
and 220-511/511 (tilt) are used.

### Target Locking Mechanism

After locking, the system selects targets based on:
- Closest to lock point (70% weight)
- Size most similar to locked size (30% weight)

The lock point follows the matched target every frame. Fragments whose boxes
are within 40 px of each other are merged into a single candidate first, so a
blob that flickers between one merged region and several split regions no
longer moves the lock point. Candidates farther than a time-expanding gate
(90 px, growing 300 px/s up to 400 px) from the last accepted position, or more
than 2.5x larger / 5x smaller than the locked size, are ignored, and tracking
stops if the target is lost for 2 s. Small edge-clipped candidates (box under half the frame) are pulled as if centered on the frame border, which keeps their measurement stable while they are partially outside the frame. Larger close-up blobs keep their centroid even when they touch an edge.

---

## 📖 Servo Specifications

- **Model**: SCS009
- **Operating Voltage**: 4V-7.4V (typical 6V)
- **Stall Torque**: 2.3kg·cm at 6V
- **Protocol**: Half-duplex async serial (TTL)
