#!/usr/bin/env python3
"""2-DOF camera gimbal - desktop host app (Tkinter).

Same feature set and dark style as the web control page, but runs as a
native desktop window: manual control, color / face / QR tracking and
calibration.
"""
import json
import os
import sys
import time
import tkinter as tk
from tkinter import filedialog, ttk

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(ROOT, "src"))

import cv2
from PIL import Image, ImageTk

from detectors import ColorDetector, FaceDetector, QRDetector
from sc_servo import Gimbal, SCServo
from trackers.tracking_controller import TrackingController

CALIBRATION_FILE = os.path.join(ROOT, "calibration.json")
DEFAULT_CALIBRATION = {
    "pan": {"min": 220, "mid": 511, "max": 802},
    "tilt": {"min": 220, "mid": 511, "max": 511},
}

BG = "#0f1419"
PANEL = "#171d25"
BAR = "#131922"
LINE = "#2a3441"
FG = "#e6edf3"
MUTED = "#8b98a5"
ACCENT = "#3b82f6"
OK = "#22c55e"
WARN = "#f59e0b"
DANGER = "#ef4444"
INPUT = "#0b0f14"

FONT = ("Microsoft YaHei UI", 10)
FONT_S = ("Microsoft YaHei UI", 9)
FONT_B = ("Microsoft YaHei UI", 10, "bold")
FONT_MONO = ("Consolas", 10)

W, H = 640, 480

COLOR_CSS = {"red": "#ff4d4f", "green": "#52c41a", "blue": "#4096ff", "yellow": "#fadb14"}

CAL_STEPS = (
    "1. 先在窗口顶部的串口栏点「连接」。连接成功后舵机会使能扭矩，云台固定在当前位置。\n"
    "2. 点下面的「释放扭矩」按钮。此时可以用手扳动云台，注意扶住相机，避免它突然垂下。\n"
    "3. 把云台摆到您认为的正中位置，点「中位（Pan + Tilt）」那一行的「记录」。\n"
    "4. 把 Pan 轴（左右转动）扳到最左边，点「Pan 最左」的「记录」；再扳到最右边，点「Pan 最右」的「记录」。\n"
    "5. 把 Tilt 轴（上下俯仰）扳到最高（抬头到底），点「Tilt 最上」的「记录」；再扳到最低位置，点「Tilt 最下」的「记录」。这台云台的 Tilt 最低就是中位，扳不动时保持原位点记录即可。\n"
    "6. 五行都显示数值后，点「保存校准并回中」。程序会检查 Pan 左 < 右、Tilt 上 < 下，且中位在两者之间；不满足会报错，重做对应的步骤即可。\n"
    "7. 保存成功后舵机会使能扭矩并自动转到刚标定的中位。校准值保存在项目目录的 calibration.json，下次打开自动生效；重新拆装云台后需要重新校准一次。点「恢复默认」会回到 Pan 220/511/802、Tilt 220/511/511。"
)


def default_calibration():
    return {"pan": dict(DEFAULT_CALIBRATION["pan"]), "tilt": dict(DEFAULT_CALIBRATION["tilt"])}


def is_valid_calibration(data):
    try:
        for axis in ("pan", "tilt"):
            a = data[axis]
            lo, mid, hi = int(a["min"]), int(a["mid"]), int(a["max"])
            if not (lo < hi and lo <= mid <= hi):
                return False
        return True
    except Exception:
        return False


def load_calibration():
    try:
        with open(CALIBRATION_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        if is_valid_calibration(data):
            return {
                "pan": {k: int(data["pan"][k]) for k in ("min", "mid", "max")},
                "tilt": {k: int(data["tilt"][k]) for k in ("min", "mid", "max")},
            }
    except Exception:
        pass
    return default_calibration()


def save_calibration_file(data):
    out = {
        "version": 1,
        "calibrated_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "pan": {"id": 1, "min": data["pan"]["min"], "mid": data["pan"]["mid"], "max": data["pan"]["max"]},
        "tilt": {"id": 2, "min": data["tilt"]["min"], "mid": data["tilt"]["mid"], "max": data["tilt"]["max"]},
    }
    with open(CALIBRATION_FILE, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2, ensure_ascii=False)
    return out


class TargetTracker:
    """Target matching, mirrored from examples/auto_tracking_demo.py."""

    def __init__(self, width=W, height=H):
        self.width = width
        self.height = height
        self.active = False
        self.locked_center = None
        self.locked_size = None
        self.accepted_center = None
        self.last_accept_time = 0.0

    def start(self, candidates):
        if not candidates:
            return False
        c = candidates[0]
        self.accepted_center = None
        self.last_accept_time = 0.0
        self.locked_center = tuple(c["center"])
        self.locked_size = c["size"]
        self.active = True
        return True

    def stop(self):
        self.active = False
        self.locked_center = None
        self.locked_size = None
        self.accepted_center = None
        self.last_accept_time = 0.0

    def merge_candidates(self, candidates):
        groups = []
        for cand in sorted(candidates, key=lambda c: -c["size"]):
            for g in groups:
                ax, ay, aw, ah = g["box"]
                bx, by, bw, bh = cand["box"]
                if not (ax + aw + 40 < bx or bx + bw + 40 < ax or ay + ah + 40 < by or by + bh + 40 < ay):
                    gx, gy = g["center"]
                    cx, cy = cand["center"]
                    total = g["size"] + cand["size"]
                    g["center"] = (
                        int((gx * g["size"] + cx * cand["size"]) / total),
                        int((gy * g["size"] + cy * cand["size"]) / total),
                    )
                    g["size"] = total
                    x1 = min(ax, bx)
                    y1 = min(ay, by)
                    x2 = max(ax + aw, bx + bw)
                    y2 = max(ay + ah, by + bh)
                    g["box"] = (x1, y1, x2 - x1, y2 - y1)
                    break
            else:
                groups.append(dict(cand))
        return groups

    def find_best(self, candidates):
        if not candidates:
            return None
        candidates = self.merge_candidates(candidates)
        if self.locked_center is None:
            return candidates[0]
        lx, ly = self.locked_center
        max_dist = min(90 + 300 * (time.time() - self.last_accept_time), 400)
        best_idx = None
        best_score = float("inf")
        best_center = None
        for i, cand in enumerate(candidates):
            cx, cy = cand["center"]
            x, y, w, h = cand["box"]
            clipped = x <= 0 or y <= 0 or x + w >= self.width or y + h >= self.height
            if clipped:
                if w < self.width / 2:
                    if x <= 0:
                        cx = 0
                    if x + w >= self.width:
                        cx = self.width - 1
                if h < self.height / 2:
                    if y <= 0:
                        cy = 0
                    if y + h >= self.height:
                        cy = self.height - 1
            dist = (cx - lx) ** 2 + (cy - ly) ** 2
            if dist ** 0.5 > max_dist:
                continue
            if self.locked_size and "size" in cand:
                ratio = cand["size"] / self.locked_size
                if ratio > 2.5 or (ratio < 0.2 and not clipped):
                    continue
            size_diff = 0
            if self.locked_size and "size" in cand and not clipped:
                size_diff = abs(cand["size"] - self.locked_size) / max(self.locked_size, cand["size"], 1)
            score = dist * 0.7 + size_diff * 100000 * 0.3
            if score < best_score:
                best_score = score
                best_idx = i
                best_center = (cx, cy)
        if best_idx is None:
            return None
        best = dict(candidates[best_idx])
        best["center"] = best_center
        return best

    def accept(self, center):
        self.accepted_center = center
        self.locked_center = center
        self.last_accept_time = time.time()
        return center

    def update(self, candidates):
        """Returns (best, lost)."""
        if not self.active:
            return None, False
        best = None
        if candidates:
            best = self.find_best(candidates)
            if best:
                self.accept(best["center"])
        if self.last_accept_time and time.time() - self.last_accept_time > 2.0:
            self.stop()
            return None, True
        return best, False


class DarkSlider(tk.Canvas):
    """Simple dark slider matching the web page style."""

    PAD = 12
    KNOB = 8

    def __init__(self, master, lo, hi, value, command=None):
        super().__init__(master, height=30, bg=PANEL, highlightthickness=0, bd=0)
        self.lo = lo
        self.hi = hi
        self.value = value
        self.command = command
        self.enabled = True
        self._dragging = False
        self.bind("<Configure>", lambda e: self._draw())
        self.bind("<Button-1>", self._on_press)
        self.bind("<B1-Motion>", self._on_drag)
        self.bind("<ButtonRelease-1>", self._on_release)

    def is_dragging(self):
        return self._dragging

    def set(self, value):
        self.value = max(self.lo, min(self.hi, int(round(value))))
        self._draw()

    def set_range(self, lo, hi):
        self.lo = lo
        self.hi = hi
        self.value = max(lo, min(hi, self.value))
        self._draw()

    def set_enabled(self, on):
        self.enabled = on
        self._draw()

    def _value_at(self, x):
        x0 = self.PAD
        x1 = max(x0 + 1, self.winfo_width() - self.PAD)
        frac = max(0.0, min(1.0, (x - x0) / (x1 - x0)))
        return int(round(self.lo + frac * (self.hi - self.lo)))

    def _move_to(self, x):
        v = self._value_at(x)
        if v != self.value:
            self.value = v
            self._draw()
            if self.command:
                self.command(str(v))

    def _on_press(self, event):
        if not self.enabled:
            return
        self._dragging = True
        self._move_to(event.x)

    def _on_drag(self, event):
        if self.enabled and self._dragging:
            self._move_to(event.x)

    def _on_release(self, event):
        self._dragging = False

    def _draw(self):
        self.delete("all")
        w = self.winfo_width()
        h = self.winfo_height()
        if w <= 1:
            return
        y = h // 2
        x0 = self.PAD
        x1 = w - self.PAD
        if x1 <= x0:
            return
        self.create_line(x0, y, x1, y, width=6, fill=INPUT, capstyle="round")
        frac = (self.value - self.lo) / (self.hi - self.lo) if self.hi > self.lo else 0
        kx = x0 + (x1 - x0) * frac
        self.create_line(x0, y, kx, y, width=6, fill=ACCENT if self.enabled else "#334155", capstyle="round")
        knob = ACCENT if self.enabled else "#475569"
        self.create_oval(kx - self.KNOB, y - self.KNOB, kx + self.KNOB, y + self.KNOB, fill=knob, outline="")


class GimbalHostApp:
    def __init__(self, root):
        self.root = root
        root.title("2-DOF 摄像头云台 上位机")
        root.configure(bg=BG)
        root.geometry("1200x880")
        root.minsize(1020, 760)

        self.calibration = load_calibration()
        self.servo = None
        self.gimbal = None
        self.controller = None
        self.connected = False
        self.torque_on = False
        self.mode = "color"
        self.color = "red"
        self.color_detector = ColorDetector("red")
        self.face_detector = None
        self.qr_detector = None
        self.tracker = TargetTracker(W, H)
        self.last_candidates = []
        self.camera_running = False
        self.cap = None
        self.cam_after = None
        self.cam_frame_count = 0
        self.cam_last_time = 0.0
        self.cam_fps = 0.0
        self.actual_pan = None
        self.actual_tilt = None
        self.voltage = None
        self.temperature = None
        self.poll_count = 0
        self.cal_pending = {"center": None, "panMin": None, "panMax": None, "tiltMin": None, "tiltMax": None}
        self._syncing = False
        self.port_map = {}
        self.port_var = tk.StringVar()
        self.cam_var = tk.StringVar(value="摄像头 0")
        self.poll_after = None
        self.ui_after = None

        self._setup_style()
        self._build_header()
        self._build_port_bar()
        self._build_tabs()
        self._build_manual_panel()
        self._build_camera_panel()
        self._build_calibration_panel()
        self.show_panel("manual")
        self.refresh_ports()
        self._apply_calibration()
        self._update_connected_ui(False)
        self._render_cal_current()
        self._ui_tick()
        self._poll()
        root.protocol("WM_DELETE_WINDOW", self.on_close)

    # ------------------------------------------------------------------ ui helpers

    def _setup_style(self):
        style = ttk.Style(self.root)
        try:
            style.theme_use("clam")
        except tk.TclError:
            pass
        style.configure(
            "Dark.TCombobox",
            fieldbackground=PANEL,
            background=PANEL,
            foreground=FG,
            arrowcolor=FG,
            bordercolor=LINE,
            lightcolor=PANEL,
            darkcolor=PANEL,
            selectbackground=PANEL,
            selectforeground=FG,
        )
        style.map(
            "Dark.TCombobox",
            fieldbackground=[("readonly", PANEL)],
            foreground=[("readonly", FG)],
        )

    def _button(self, parent, text, command, kind=None, bg=None):
        fg = {"primary": ACCENT, "warn": WARN, "danger": DANGER}.get(kind, FG)
        return tk.Button(
            parent,
            text=text,
            command=command,
            fg=fg,
            bg=bg or PANEL,
            activeforeground=fg,
            activebackground="#1e2833",
            relief="flat",
            bd=0,
            highlightthickness=1,
            highlightbackground=LINE,
            highlightcolor=LINE,
            padx=12,
            pady=5,
            font=FONT,
            cursor="hand2",
        )

    def _build_header(self):
        hdr = tk.Frame(self.root, bg=PANEL)
        hdr.pack(fill="x")
        tk.Label(
            hdr,
            text="2-DOF 摄像头云台 上位机",
            bg=PANEL,
            fg=FG,
            font=("Microsoft YaHei UI", 14, "bold"),
        ).pack(side="left", padx=20, pady=14)
        self.conn_badge = tk.Label(hdr, text="未连接", bg="#2a1517", fg=DANGER, font=FONT_S, padx=10, pady=2)
        self.conn_badge.pack(side="right", padx=(8, 20))
        self.port_info = tk.Label(hdr, text="", bg=PANEL, fg=MUTED, font=FONT_S)
        self.port_info.pack(side="right")

    def _build_port_bar(self):
        bar = tk.Frame(self.root, bg=BAR, highlightbackground=LINE, highlightthickness=1)
        bar.pack(fill="x")
        tk.Label(bar, text="串口", bg=BAR, fg=MUTED, font=FONT_S).pack(side="left", padx=(20, 8), pady=10)
        self.port_combo = ttk.Combobox(
            bar, textvariable=self.port_var, state="readonly", width=40, font=FONT, style="Dark.TCombobox"
        )
        self.port_combo.pack(side="left")
        self.btn_port_refresh = self._button(bar, "刷新", self.refresh_ports, bg=BAR)
        self.btn_port_refresh.pack(side="left", padx=(8, 0))
        self.btn_connect = self._button(bar, "连接", self.connect_gimbal, "primary", bg=BAR)
        self.btn_connect.pack(side="left", padx=(8, 0))
        self.btn_disconnect = self._button(bar, "断开", self.disconnect_gimbal, "warn", bg=BAR)
        self.btn_disconnect.pack(side="left", padx=(8, 0))
        self.port_state = tk.Label(bar, text="", bg=BAR, fg=MUTED, font=FONT_S)
        self.port_state.pack(side="left", padx=10)

    def _build_tabs(self):
        tabs = tk.Frame(self.root, bg=BG)
        tabs.pack(fill="x", padx=20, pady=(10, 0))
        self.tab_buttons = {}
        for key, label in (("manual", "手动控制"), ("camera", "摄像头追踪"), ("calib", "校准")):
            b = tk.Button(
                tabs,
                text=label,
                font=FONT,
                relief="flat",
                bd=0,
                padx=18,
                pady=8,
                cursor="hand2",
                bg=BG,
                fg=MUTED,
                activebackground=BG,
                activeforeground=FG,
                command=lambda k=key: self.show_panel(k),
            )
            b.pack(side="left", padx=(0, 2))
            self.tab_buttons[key] = b
        self.content = tk.Frame(self.root, bg=BG)
        self.content.pack(fill="both", expand=True, padx=20, pady=(0, 20))
        self.panels = {}

    def _build_manual_panel(self):
        p = tk.Frame(self.content, bg=PANEL, highlightbackground=LINE, highlightthickness=1)
        self.panels["manual"] = p
        inner = tk.Frame(p, bg=PANEL)
        inner.pack(fill="both", expand=True, padx=18, pady=16)
        tk.Label(inner, text="云台位置", bg=PANEL, fg=MUTED, font=FONT_B).pack(anchor="w")

        row = tk.Frame(inner, bg=PANEL)
        row.pack(fill="x", pady=(14, 0))
        tk.Label(row, text="左右（Pan）", bg=PANEL, fg=MUTED, font=FONT_S).pack(side="left")
        self.pan_val = tk.Label(row, text="511", bg=PANEL, fg=FG, font=FONT_MONO)
        self.pan_val.pack(side="right")
        self.pan_scale = DarkSlider(
            inner,
            self.calibration["pan"]["min"],
            self.calibration["pan"]["max"],
            self.calibration["pan"]["mid"],
            command=lambda v: self._on_slider("pan", v),
        )
        self.pan_scale.pack(fill="x")

        row = tk.Frame(inner, bg=PANEL)
        row.pack(fill="x", pady=(14, 0))
        tk.Label(row, text="上下（Tilt）", bg=PANEL, fg=MUTED, font=FONT_S).pack(side="left")
        self.tilt_val = tk.Label(row, text="511", bg=PANEL, fg=FG, font=FONT_MONO)
        self.tilt_val.pack(side="right")
        self.tilt_scale = DarkSlider(
            inner,
            self.calibration["tilt"]["min"],
            self.calibration["tilt"]["max"],
            self.calibration["tilt"]["mid"],
            command=lambda v: self._on_slider("tilt", v),
        )
        self.tilt_scale.pack(fill="x")

        actions = tk.Frame(inner, bg=PANEL)
        actions.pack(fill="x", pady=(14, 0))
        self.btn_center = self._button(actions, "回中", self.center_gimbal, "primary")
        self.btn_center.pack(side="left")
        self.btn_torque_off = self._button(actions, "释放扭矩", lambda: self.set_torque(False), "warn")
        self.btn_torque_off.pack(side="left", padx=(10, 0))
        self.btn_torque_on = self._button(actions, "使能力矩", lambda: self.set_torque(True), "primary")
        self.btn_torque_on.pack(side="left", padx=(10, 0))

        readout = tk.Frame(inner, bg=PANEL)
        readout.pack(fill="x", pady=(16, 0))
        tk.Label(readout, text="实际位置", bg=PANEL, fg=MUTED, font=FONT_S).pack(side="left")
        self.actual_pos = tk.Label(readout, text="—", bg=PANEL, fg=FG, font=FONT_MONO)
        self.actual_pos.pack(side="left", padx=(10, 0))
        self.power_info = tk.Label(readout, text="", bg=PANEL, fg=MUTED, font=FONT_S)
        self.power_info.pack(side="left", padx=(12, 0))

    def _build_camera_panel(self):
        p = tk.Frame(self.content, bg=PANEL, highlightbackground=LINE, highlightthickness=1)
        self.panels["camera"] = p
        inner = tk.Frame(p, bg=PANEL)
        inner.pack(fill="both", expand=True, padx=18, pady=14)

        tb1 = tk.Frame(inner, bg=PANEL)
        tb1.pack(fill="x")
        tk.Label(tb1, text="摄像头", bg=PANEL, fg=MUTED, font=FONT_S).pack(side="left")
        self.cam_combo = ttk.Combobox(
            tb1,
            textvariable=self.cam_var,
            state="readonly",
            width=16,
            font=FONT,
            style="Dark.TCombobox",
            values=["摄像头 0", "摄像头 1", "摄像头 2", "摄像头 3"],
        )
        self.cam_combo.pack(side="left", padx=(8, 0))
        self.btn_cam_refresh = self._button(tb1, "刷新", self.refresh_cameras)
        self.btn_cam_refresh.pack(side="left", padx=(8, 0))
        self.btn_cam_start = self._button(tb1, "启动", self.start_camera, "primary")
        self.btn_cam_start.pack(side="left", padx=(8, 0))
        self.btn_cam_stop = self._button(tb1, "停止", self.stop_camera, "warn")
        self.btn_cam_stop.config(state="disabled")
        self.btn_cam_stop.pack(side="left", padx=(8, 0))

        tb2 = tk.Frame(inner, bg=PANEL)
        tb2.pack(fill="x", pady=(10, 0))
        tk.Label(tb2, text="模式", bg=PANEL, fg=MUTED, font=FONT_S).pack(side="left")
        self.mode_buttons = {}
        for key, label in (("color", "颜色"), ("face", "人脸"), ("qr", "二维码")):
            b = self._button(tb2, label, lambda k=key: self.select_mode(k))
            b.pack(side="left", padx=(4, 0))
            self.mode_buttons[key] = b

        self.color_group = tk.Frame(tb2, bg=PANEL)
        tk.Label(self.color_group, text="颜色", bg=PANEL, fg=MUTED, font=FONT_S).pack(side="left", padx=(8, 4))
        self.color_buttons = {}
        for name, label in (("red", "红"), ("green", "绿"), ("blue", "蓝"), ("yellow", "黄")):
            b = self._button(self.color_group, label, lambda n=name: self.select_color(n))
            b.config(fg=COLOR_CSS[name])
            b.pack(side="left", padx=2)
            self.color_buttons[name] = b

        self.btn_lock = self._button(tb2, "锁定目标", self.lock_target, "primary")
        self.btn_lock.pack(side="left", padx=(14, 0))
        self.btn_stop_track = self._button(tb2, "停止追踪", self.stop_tracking_clicked, "warn")
        self.btn_stop_track.pack(side="left", padx=(6, 0))
        self.color_group.pack(side="left", padx=(10, 0), before=self.btn_lock)

        self.cam_msg = tk.Label(inner, text="", bg=PANEL, fg=MUTED, font=FONT_S, anchor="w")
        self.cam_msg.pack(fill="x", pady=(10, 6))

        stage = tk.Frame(inner, bg=PANEL)
        stage.pack(fill="both", expand=True)
        self.video_canvas = tk.Canvas(
            stage, width=W, height=H, bg=INPUT, highlightthickness=1, highlightbackground=LINE, bd=0
        )
        self.video_canvas.pack(side="left", anchor="n")
        self.video_placeholder = self.video_canvas.create_text(
            W // 2, H // 2, text="摄像头未启动\n点上面的「启动」", fill=MUTED, font=FONT_S, justify="center"
        )
        self.video_image_id = None
        self.video_photo = None

        st = tk.Frame(stage, bg=PANEL, highlightbackground=LINE, highlightthickness=1)
        st.pack(side="left", anchor="n", padx=(16, 0), fill="y")
        self.cam_state_lbl = self._status_row(st, "状态")
        self.cam_res_lbl = self._status_row(st, "分辨率")
        self.cam_detect_lbl = self._status_row(st, "识别")
        self.cam_track_lbl = self._status_row(st, "追踪")
        self.cam_fps_lbl = self._status_row(st, "帧率")

    def _status_row(self, parent, title):
        row = tk.Frame(parent, bg=PANEL)
        row.pack(fill="x", padx=10, pady=4)
        tk.Label(row, text=title, bg=PANEL, fg=MUTED, font=FONT_S).pack(side="left")
        val = tk.Label(row, text="—", bg=PANEL, fg=FG, font=FONT_MONO, anchor="e", width=16)
        val.pack(side="right")
        return val

    def _build_calibration_panel(self):
        p = tk.Frame(self.content, bg=PANEL, highlightbackground=LINE, highlightthickness=1)
        self.panels["calib"] = p
        inner = tk.Frame(p, bg=PANEL)
        inner.pack(fill="both", expand=True, padx=18, pady=16)
        tk.Label(inner, text="中位与限位校准", bg=PANEL, fg=MUTED, font=FONT_B).pack(anchor="w")
        tk.Label(inner, text=CAL_STEPS, bg=PANEL, fg=MUTED, font=FONT_S, justify="left", wraplength=1080).pack(
            anchor="w", pady=(6, 12)
        )

        rows = [
            ("center", "中位（Pan + Tilt）"),
            ("panMin", "Pan 最左"),
            ("panMax", "Pan 最右"),
            ("tiltMin", "Tilt 最上"),
            ("tiltMax", "Tilt 最下"),
        ]
        self.cal_val = {}
        self.cal_rec_buttons = {}
        for key, label in rows:
            row = tk.Frame(inner, bg=PANEL, highlightbackground=LINE, highlightthickness=1)
            row.pack(fill="x", pady=3)
            tk.Label(row, text=label, bg=PANEL, fg=FG, font=FONT_S, width=22, anchor="w").pack(
                side="left", padx=(10, 0), pady=6
            )
            val = tk.Label(row, text="—", bg=PANEL, fg=FG, font=FONT_MONO, anchor="w")
            val.pack(side="left", padx=8)
            btn = self._button(row, "记录", lambda k=key: self.record_calibration(k))
            btn.config(state="disabled")
            btn.pack(side="right", padx=10, pady=4)
            self.cal_val[key] = val
            self.cal_rec_buttons[key] = btn

        actions = tk.Frame(inner, bg=PANEL)
        actions.pack(fill="x", pady=(12, 0))
        self.btn_cal_release = self._button(actions, "释放扭矩", lambda: self.set_torque(False), "warn")
        self.btn_cal_release.pack(side="left")
        self.btn_cal_save = self._button(actions, "保存校准并回中", self.save_calibration, "primary")
        self.btn_cal_save.config(state="disabled")
        self.btn_cal_save.pack(side="left", padx=(10, 0))
        self.btn_cal_reset = self._button(actions, "恢复默认", self.reset_calibration)
        self.btn_cal_reset.pack(side="left", padx=(10, 0))
        self.btn_cal_export = self._button(actions, "导出校准", self.export_calibration)
        self.btn_cal_export.pack(side="left", padx=(10, 0))
        self.btn_cal_import = self._button(actions, "导入校准", self.import_calibration)
        self.btn_cal_import.pack(side="left", padx=(10, 0))

        self.cal_current = tk.Label(inner, text="", bg=PANEL, fg=MUTED, font=FONT_S, anchor="w")
        self.cal_current.pack(fill="x", pady=(12, 0))
        self.cal_msg = tk.Label(inner, text="", bg=PANEL, fg=MUTED, font=FONT_S, anchor="w")
        self.cal_msg.pack(fill="x", pady=(4, 0))

    def show_panel(self, key):
        for k, p in self.panels.items():
            if k == key:
                p.pack(fill="both", expand=True)
            else:
                p.pack_forget()
        for k, b in self.tab_buttons.items():
            b.config(bg=PANEL if k == key else BG, fg=FG if k == key else MUTED)

    # ------------------------------------------------------------------ serial

    def refresh_ports(self):
        pairs = []
        try:
            from serial.tools import list_ports

            for p in list_ports.comports():
                likely = getattr(p, "vid", None) == 0x1A86
                label = p.device + (" - " + p.description if p.description else "")
                pairs.append((likely, p.device, label))
        except Exception:
            pairs = []
        pairs.sort(key=lambda t: (not t[0], t[1]))
        self.port_map = {label: dev for _, dev, label in pairs}
        values = [label for _, _, label in pairs] or ["尚未发现串口"]
        self.port_combo["values"] = values
        if self.port_var.get() not in values:
            self.port_var.set(values[0])

    def connect_gimbal(self):
        if self.connected:
            return
        port = self.port_map.get(self.port_var.get())
        if not port:
            self.port_state.config(text="请先选择串口")
            return
        self.port_state.config(text="正在连接…")
        self.root.update_idletasks()
        servo = SCServo(port)
        if not servo.connect():
            self.port_state.config(text="连接失败，请检查串口")
            return
        gimbal = Gimbal(servo)
        gimbal.enable_all()
        self.torque_on = True
        time.sleep(0.2)
        pan = gimbal.get_pan_pos()
        tilt = gimbal.get_tilt_pos()
        self.servo = servo
        self.gimbal = gimbal
        self.controller = TrackingController(gimbal)
        self.controller.set_image_size(W, H)
        self.controller.set_current_positions(
            pan if pan is not None else gimbal.pan_mid,
            tilt if tilt is not None else gimbal.tilt_mid,
        )
        self.connected = True
        self.port_info.config(text=self.port_var.get())
        if pan is not None:
            self.actual_pan = pan
        if tilt is not None:
            self.actual_tilt = tilt
        self._render_actual()
        self._update_connected_ui(True)
        self._set_conn_badge(True)
        if pan is None and tilt is None:
            self.port_state.config(text="端口已打开，但舵机没有响应，请检查供电和接线")
        else:
            self.port_state.config(text="已连接")
        self._sync_sliders()

    def disconnect_gimbal(self):
        if not self.connected:
            return
        self.stop_tracking()
        try:
            if self.gimbal is not None:
                self.gimbal.disable_all()
        except Exception:
            pass
        try:
            if self.servo is not None:
                self.servo.disconnect()
        except Exception:
            pass
        self.connected = False
        self.servo = None
        self.gimbal = None
        self.controller = None
        self.port_info.config(text="")
        self.port_state.config(text="已断开")
        self.actual_pan = None
        self.actual_tilt = None
        self.voltage = None
        self.temperature = None
        self._set_conn_badge(False)
        self._update_connected_ui(False)
        self._render_actual()

    def _set_conn_badge(self, on):
        if on:
            self.conn_badge.config(text="已连接", bg="#16281c", fg=OK)
        else:
            self.conn_badge.config(text="未连接", bg="#2a1517", fg=DANGER)

    def _update_connected_ui(self, on):
        if not on:
            self.torque_on = False
        st = "normal" if on else "disabled"
        for w in (self.btn_torque_off, self.btn_torque_on, self.btn_cal_release):
            w.config(state=st)
        for b in self.cal_rec_buttons.values():
            b.config(state=st)
        self._refresh_motion_controls()
        self.btn_connect.config(state="disabled" if on else "normal")
        self.btn_disconnect.config(state="normal" if on else "disabled")
        self.btn_port_refresh.config(state="disabled" if on else "normal")
        self.port_combo.config(state="disabled" if on else "readonly")

    def _refresh_motion_controls(self):
        motion = self.connected and self.torque_on
        self.btn_center.config(state="normal" if motion else "disabled")
        self.pan_scale.set_enabled(motion)
        self.tilt_scale.set_enabled(motion)

    def _poll(self):
        if self.connected and self.gimbal is not None:
            pan = self.gimbal.get_pan_pos()
            tilt = self.gimbal.get_tilt_pos()
            if pan is not None:
                self.actual_pan = pan
            if tilt is not None:
                self.actual_tilt = tilt
            self.poll_count += 1
            if self.poll_count % 4 == 0 and self.servo is not None:
                v = self.servo.get_voltage(1)
                t = self.servo.get_temperature(1)
                if v is not None:
                    self.voltage = v
                if t is not None:
                    self.temperature = t
            self._render_actual()
        self.poll_after = self.root.after(500, self._poll)

    def _render_actual(self):
        if self.actual_pan is None and self.actual_tilt is None:
            self.actual_pos.config(text="—")
        else:
            self.actual_pos.config(
                text=f"Pan {self.actual_pan if self.actual_pan is not None else '—'} · "
                f"Tilt {self.actual_tilt if self.actual_tilt is not None else '—'}"
            )
        if self.voltage is not None or self.temperature is not None:
            v = f"{self.voltage:.1f}" if self.voltage is not None else "—"
            t = f"{self.temperature}" if self.temperature is not None else "—"
            self.power_info.config(text=f"{v} V · {t} °C")
        else:
            self.power_info.config(text="")

    # ------------------------------------------------------------------ manual

    def _ui_tick(self):
        if self.connected:
            self._sync_sliders()
        self.ui_after = self.root.after(100, self._ui_tick)

    def _sync_sliders(self):
        if self.controller is not None:
            pan = self.controller.current_pan
            tilt = self.controller.current_tilt
        else:
            pan = self.calibration["pan"]["mid"]
            tilt = self.calibration["tilt"]["mid"]
        self._set_scale("pan", pan)
        self._set_scale("tilt", tilt)

    def _set_scale(self, axis, value):
        scale = self.pan_scale if axis == "pan" else self.tilt_scale
        if scale.is_dragging():
            return
        label = self.pan_val if axis == "pan" else self.tilt_val
        v = max(scale.lo, min(scale.hi, int(round(value))))
        self._syncing = True
        try:
            scale.set(v)
        finally:
            self._syncing = False
        label.config(text=str(v))

    def _on_slider(self, axis, value):
        try:
            v = int(round(float(value)))
        except Exception:
            return
        (self.pan_val if axis == "pan" else self.tilt_val).config(text=str(v))
        if self._syncing or not self.connected or not self.torque_on or self.controller is None or self.gimbal is None:
            return
        if self.tracker.active:
            self.stop_tracking()
        if axis == "pan":
            self.controller.set_current_positions(v, self.controller.current_tilt)
            self.gimbal.pan_to(v, time_ms=200)
        else:
            self.controller.set_current_positions(self.controller.current_pan, v)
            self.gimbal.tilt_to(v, time_ms=200)

    def center_gimbal(self):
        if not self.connected or not self.torque_on or self.gimbal is None:
            return
        self.stop_tracking()
        pan_mid = self.calibration["pan"]["mid"]
        tilt_mid = self.calibration["tilt"]["mid"]
        self.gimbal.pan_to(pan_mid, time_ms=600)
        self.gimbal.tilt_to(tilt_mid, time_ms=600)
        self.controller.clear_history()
        self.controller.set_current_positions(pan_mid, tilt_mid)
        self._sync_sliders()

    def set_torque(self, on):
        if not self.connected or self.gimbal is None:
            return
        if on:
            self.gimbal.enable_all()
            self.torque_on = True
            self._refresh_motion_controls()
            self.port_state.config(text="扭矩已使能")
            pan = self.gimbal.get_pan_pos()
            tilt = self.gimbal.get_tilt_pos()
            if pan is not None and tilt is not None:
                self.controller.set_current_positions(pan, tilt)
            self._sync_sliders()
        else:
            self.stop_tracking()
            self.gimbal.disable_all()
            self.torque_on = False
            self._refresh_motion_controls()
            self.port_state.config(text="扭矩已释放，可用手掰动云台")

    # ------------------------------------------------------------------ camera & tracking

    def refresh_cameras(self):
        found = []
        for i in range(4):
            cap = cv2.VideoCapture(i, cv2.CAP_DSHOW if sys.platform == "win32" else cv2.CAP_ANY)
            if cap.isOpened():
                found.append(i)
            cap.release()
        if not found:
            found = [0]
        self.cam_combo["values"] = [f"摄像头 {i}" for i in found]
        self.cam_var.set(f"摄像头 {found[0]}")

    def start_camera(self):
        if self.camera_running:
            return
        try:
            idx = int(str(self.cam_var.get()).split()[-1])
        except Exception:
            idx = 0
        cap = cv2.VideoCapture(idx, cv2.CAP_DSHOW if sys.platform == "win32" else cv2.CAP_ANY)
        if not cap.isOpened():
            self.cam_state_lbl.config(text="打不开")
            self.set_cam_msg("摄像头打开失败")
            return
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, W)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, H)
        cap.set(cv2.CAP_PROP_FPS, 30)
        cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc("M", "J", "P", "G"))
        self.cap = cap
        self.camera_running = True
        self.cam_state_lbl.config(text="运行中")
        self.cam_res_lbl.config(
            text=f"{int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))}x{int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))}"
        )
        self.btn_cam_start.config(state="disabled")
        self.btn_cam_stop.config(state="normal")
        self.video_canvas.itemconfigure(self.video_placeholder, state="hidden")
        self.cam_frame_count = 0
        self.cam_last_time = time.time()
        self.cam_fps = 0.0
        self._cam_tick()

    def stop_camera(self):
        if not self.camera_running:
            return
        self.camera_running = False
        if self.cam_after is not None:
            try:
                self.root.after_cancel(self.cam_after)
            except Exception:
                pass
            self.cam_after = None
        if self.cap is not None:
            self.cap.release()
            self.cap = None
        self.stop_tracking()
        if self.video_image_id is not None:
            self.video_canvas.delete(self.video_image_id)
            self.video_image_id = None
        self.video_photo = None
        self.video_canvas.itemconfigure(self.video_placeholder, state="normal")
        self.btn_cam_start.config(state="normal")
        self.btn_cam_stop.config(state="disabled")
        self.cam_state_lbl.config(text="已停止")
        self.cam_detect_lbl.config(text="—")
        self.cam_track_lbl.config(text="—")
        self.cam_fps_lbl.config(text="—")

    def _cam_tick(self):
        if not self.camera_running or self.cap is None:
            return
        ok, frame = self.cap.read()
        if ok and frame is not None:
            if frame.shape[1] != W or frame.shape[0] != H:
                frame = cv2.resize(frame, (W, H))
            self._process_frame(frame)
        self.cam_after = self.root.after(15, self._cam_tick)

    def _process_frame(self, frame):
        ann = frame
        candidates = []
        if self.mode == "color":
            ann, result = self.color_detector.detect(frame.copy())
            for i, c in enumerate(result.get("contours", [])):
                candidates.append({"center": c["center"], "size": c["size"], "box": c["box"], "idx": i})
        elif self.mode == "face":
            if self.face_detector is None:
                try:
                    self.face_detector = FaceDetector()
                except Exception as exc:
                    self.set_cam_msg("人脸检测初始化失败: " + str(exc))
                    return
            ann, detections = self.face_detector.detect(frame.copy())
            for i, d in enumerate(detections):
                x, y, w, h = d["bbox"]
                candidates.append(
                    {"center": (x + w // 2, y + h // 2), "size": w * h, "box": (x, y, w, h), "idx": i}
                )
        elif self.mode == "qr":
            if self.qr_detector is None:
                try:
                    self.qr_detector = QRDetector()
                except Exception as exc:
                    self.set_cam_msg("二维码检测不可用: " + str(exc))
                    return
            ann, results = self.qr_detector.detect(frame.copy())
            for i, r in enumerate(results):
                x, y, w, h = r["bbox"]
                candidates.append(
                    {"center": (x + w // 2, y + h // 2), "size": w * h, "box": (x, y, w, h), "idx": i}
                )
        self.last_candidates = candidates

        if self.tracker.active:
            best, lost = self.tracker.update(candidates)
            if lost:
                if self.controller is not None:
                    self.controller.clear_history()
                self.set_cam_msg("目标丢失超过 2 秒，已停止追踪")
            elif best is not None and self.controller is not None:
                self.controller.update(best["center"][0], best["center"][1])
                x, y, w, h = best["box"]
                cv2.rectangle(ann, (x, y), (x + w, y + h), (0, 0, 255), 3)
                cv2.circle(ann, (best["center"][0], best["center"][1]), 12, (0, 0, 255), 2)
                label = {"face": "LOCKED FACE", "qr": "LOCKED QR"}.get(self.mode, "LOCKED COLOR")
                cv2.putText(ann, label, (10, 140), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 255, 0), 2)

        rgb = cv2.cvtColor(ann, cv2.COLOR_BGR2RGB)
        self.video_photo = ImageTk.PhotoImage(image=Image.fromarray(rgb))
        if self.video_image_id is None:
            self.video_image_id = self.video_canvas.create_image(0, 0, anchor="nw", image=self.video_photo)
        else:
            self.video_canvas.itemconfigure(self.video_image_id, image=self.video_photo)

        self.cam_frame_count += 1
        now = time.time()
        dt = now - self.cam_last_time
        self.cam_last_time = now
        if dt > 0:
            fps = 1.0 / dt
            self.cam_fps = self.cam_fps * 0.9 + fps * 0.1 if self.cam_fps else fps
        if self.cam_frame_count % 5 == 0:
            self._update_cam_stats(candidates)

    def _update_cam_stats(self, candidates):
        self.cam_detect_lbl.config(text=f"{len(candidates)} 个目标" if candidates else "无目标")
        if self.tracker.active:
            c = self.tracker.accepted_center
            self.cam_track_lbl.config(text=f"追踪中 ({c[0]}, {c[1]})" if c else "追踪中")
        else:
            self.cam_track_lbl.config(text="未追踪")
        self.cam_fps_lbl.config(text=f"{self.cam_fps:.1f}" if self.cam_fps else "—")

    def select_mode(self, mode):
        if mode == self.mode:
            return
        if self.tracker.active:
            self.stop_tracking()
        self.mode = mode
        self.last_candidates = []
        for k, b in self.mode_buttons.items():
            b.config(bg="#223044" if k == mode else PANEL, fg=ACCENT if k == mode else FG)
        if mode == "color":
            self.color_group.pack(side="left", padx=(10, 0), before=self.btn_lock)
        else:
            self.color_group.pack_forget()
        self.set_cam_msg("")
        if mode == "face" and self.face_detector is None:
            try:
                self.face_detector = FaceDetector()
            except Exception as exc:
                self.set_cam_msg("人脸检测初始化失败: " + str(exc))
        if mode == "qr" and self.qr_detector is None:
            try:
                self.qr_detector = QRDetector()
            except Exception as exc:
                self.set_cam_msg("二维码检测不可用: " + str(exc))

    def select_color(self, color):
        if color == self.color:
            return
        self.color = color
        self.color_detector.set_color(color)
        for k, b in self.color_buttons.items():
            active = k == color
            b.config(bg="#223044" if active else PANEL, fg=COLOR_CSS[k] if active else COLOR_CSS[k])
        if self.tracker.active:
            self.stop_tracking()
            self.set_cam_msg("已切换颜色，追踪已停止")

    def lock_target(self):
        if not self.connected:
            self.set_cam_msg("请先连接云台")
            return
        if not self.camera_running:
            self.set_cam_msg("请先启动摄像头")
            return
        if not self.torque_on:
            self.set_cam_msg("请先使能力矩")
            return
        if not self.tracker.start(self.last_candidates):
            self.set_cam_msg("画面里没有检测到目标")
            return
        if self.controller is not None:
            self.controller.clear_history()
        c = self.tracker.locked_center
        self.set_cam_msg(f"已锁定目标 ({c[0]}, {c[1]})")

    def stop_tracking(self):
        if self.tracker.active:
            self.tracker.stop()
            if self.controller is not None:
                self.controller.clear_history()

    def stop_tracking_clicked(self):
        self.stop_tracking()
        self.set_cam_msg("已停止追踪")

    def set_cam_msg(self, msg):
        self.cam_msg.config(text=msg)

    # ------------------------------------------------------------------ calibration

    def _render_cal_current(self):
        c = self.calibration
        self.cal_current.config(
            text=f"当前校准：Pan {c['pan']['min']}/{c['pan']['mid']}/{c['pan']['max']} · "
            f"Tilt {c['tilt']['min']}/{c['tilt']['mid']}/{c['tilt']['max']}"
        )

    def _set_cal_msg(self, msg):
        self.cal_msg.config(text=msg)

    def _pending_calibration(self):
        p = self.cal_pending
        if not p["center"] or any(p[k] is None for k in ("panMin", "panMax", "tiltMin", "tiltMax")):
            return None
        cal = {
            "pan": {"min": p["panMin"], "mid": p["center"][0], "max": p["panMax"]},
            "tilt": {"min": p["tiltMin"], "mid": p["center"][1], "max": p["tiltMax"]},
        }
        return cal if is_valid_calibration(cal) else None

    def _render_cal_pending(self):
        p = self.cal_pending
        self.cal_val["center"].config(
            text=f"Pan {p['center'][0]} · Tilt {p['center'][1]}" if p["center"] else "—"
        )
        for key in ("panMin", "panMax", "tiltMin", "tiltMax"):
            self.cal_val[key].config(text="—" if p[key] is None else str(p[key]))
        self.btn_cal_save.config(state="normal" if self._pending_calibration() is not None else "disabled")

    def record_calibration(self, key):
        if not self.connected or self.gimbal is None:
            self._set_cal_msg("请先连接云台")
            return
        if key == "center":
            pan = self.gimbal.get_pan_pos()
            tilt = self.gimbal.get_tilt_pos()
            if pan is None or tilt is None:
                self._set_cal_msg("读取位置失败")
                return
            self.cal_pending["center"] = (pan, tilt)
        elif key in ("panMin", "panMax"):
            v = self.gimbal.get_pan_pos()
            if v is None:
                self._set_cal_msg("读取位置失败")
                return
            self.cal_pending[key] = v
        elif key in ("tiltMin", "tiltMax"):
            v = self.gimbal.get_tilt_pos()
            if v is None:
                self._set_cal_msg("读取位置失败")
                return
            self.cal_pending[key] = v
        self._set_cal_msg("已记录")
        self._render_cal_pending()

    def _apply_calibration(self):
        c = self.calibration
        self.pan_scale.set_range(c["pan"]["min"], c["pan"]["max"])
        self.tilt_scale.set_range(c["tilt"]["min"], c["tilt"]["max"])
        if self.gimbal is not None:
            self.gimbal.pan_min = c["pan"]["min"]
            self.gimbal.pan_mid = c["pan"]["mid"]
            self.gimbal.pan_max = c["pan"]["max"]
            self.gimbal.tilt_min = c["tilt"]["min"]
            self.gimbal.tilt_mid = c["tilt"]["mid"]
            self.gimbal.tilt_max = c["tilt"]["max"]
        if self.controller is not None:
            self.controller.pan_min = c["pan"]["min"]
            self.controller.pan_max = c["pan"]["max"]
            self.controller.tilt_min = c["tilt"]["min"]
            self.controller.tilt_max = c["tilt"]["max"]
        self._render_cal_current()
        self._sync_sliders()

    def save_calibration(self):
        cal = self._pending_calibration()
        if cal is None:
            self._set_cal_msg("数值不对：最小值要小于最大值，且中位在两者之间")
            return
        self.calibration = cal
        try:
            save_calibration_file(cal)
        except OSError as exc:
            self._set_cal_msg("保存校准文件失败: " + str(exc))
            return
        self.controller and self.controller.set_current_positions(cal["pan"]["mid"], cal["tilt"]["mid"])
        self.cal_pending = {"center": None, "panMin": None, "panMax": None, "tiltMin": None, "tiltMax": None}
        self._apply_calibration()
        self._render_cal_pending()
        self._set_cal_msg("校准已保存")
        if self.connected and self.gimbal is not None:
            self.set_torque(True)
            self.gimbal.pan_to(cal["pan"]["mid"], time_ms=800)
            self.gimbal.tilt_to(cal["tilt"]["mid"], time_ms=800)
            self.controller.set_current_positions(cal["pan"]["mid"], cal["tilt"]["mid"])
            self._sync_sliders()

    def reset_calibration(self):
        self.calibration = default_calibration()
        try:
            save_calibration_file(self.calibration)
        except OSError:
            pass
        self._apply_calibration()
        self._set_cal_msg("已恢复默认校准")

    def export_calibration(self):
        path = filedialog.asksaveasfilename(
            parent=self.root,
            defaultextension=".json",
            initialfile="calibration.json",
            filetypes=[("JSON", "*.json")],
        )
        if not path:
            return
        c = self.calibration
        out = {
            "version": 1,
            "calibrated_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
            "pan": {"id": 1, "min": c["pan"]["min"], "mid": c["pan"]["mid"], "max": c["pan"]["max"]},
            "tilt": {"id": 2, "min": c["tilt"]["min"], "mid": c["tilt"]["mid"], "max": c["tilt"]["max"]},
        }
        try:
            with open(path, "w", encoding="utf-8") as f:
                json.dump(out, f, indent=2, ensure_ascii=False)
            self._set_cal_msg("已导出校准")
        except OSError as exc:
            self._set_cal_msg("导出失败: " + str(exc))

    def import_calibration(self):
        path = filedialog.askopenfilename(parent=self.root, filetypes=[("JSON", "*.json")])
        if not path:
            return
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            cal = {
                "pan": {k: int(data["pan"][k]) for k in ("min", "mid", "max")},
                "tilt": {k: int(data["tilt"][k]) for k in ("min", "mid", "max")},
            }
            if not is_valid_calibration(cal):
                raise ValueError("invalid")
        except Exception:
            self._set_cal_msg("导入失败：文件格式不对")
            return
        self.calibration = cal
        try:
            save_calibration_file(cal)
        except OSError:
            pass
        self._apply_calibration()
        self._set_cal_msg("已导入校准")

    def on_close(self):
        try:
            self.stop_camera()
        except Exception:
            pass
        try:
            if self.connected:
                self.stop_tracking()
                if self.gimbal is not None:
                    self.gimbal.disable_all()
                if self.servo is not None:
                    self.servo.disconnect()
        except Exception:
            pass
        for after_id in (self.poll_after, self.ui_after):
            if after_id is not None:
                try:
                    self.root.after_cancel(after_id)
                except Exception:
                    pass
        self.root.destroy()


def main():
    root = tk.Tk()
    GimbalHostApp(root)
    root.mainloop()


if __name__ == "__main__":
    main()
