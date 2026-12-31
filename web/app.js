(function () {
  "use strict";

  const W = 640;
  const H = 480;
  const PAN_ID = 1;
  const TILT_ID = 2;
  const STORAGE_CAL = "gimbal.calibration.v1";
  const DEFAULT_CALIBRATION = {
    pan: { min: 220, mid: 511, max: 802 },
    tilt: { min: 220, mid: 511, max: 511 },
  };
  const COLOR_CSS = { red: "#ff4d4f", green: "#52c41a", blue: "#4096ff", yellow: "#fadb14" };

  const IO = window.GIMBAL_IO;
  const TR = window.GIMBAL_TRACKING;
  const I18N = window.GIMBAL_I18N;
  const $ = (id) => document.getElementById(id);
  const t = (key, vars) => I18N.t(key, vars);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const state = {
    backend: "serial",
    serial: null,
    connected: false,
    torque: false,
    mode: "color",
    color: "red",
    face: { detector: null, loading: null },
    calibration: loadCalibration(),
    controller: null,
    tracker: null,
    camera: {
      stream: null,
      running: false,
      raf: 0,
      canvas: null,
      ctx: null,
      octx: null,
      lastFrameAt: 0,
      fps: 0,
    },
    lastResult: null,
    lastStep: null,
    actualPan: null,
    actualTilt: null,
    voltage: null,
    temperature: null,
    pollTimer: 0,
    pollBusy: false,
    pollCount: 0,
    knownPorts: new Map(),
    calPending: { center: null, panMin: null, panMax: null, tiltMin: null, tiltMax: null },
  };

  function cloneCalibration(c) {
    return { pan: { ...c.pan }, tilt: { ...c.tilt } };
  }

  function isValidCalibration(c) {
    if (!c || !c.pan || !c.tilt) return false;
    const ok = (a) =>
      Number.isFinite(a.min) &&
      Number.isFinite(a.mid) &&
      Number.isFinite(a.max) &&
      a.min < a.max &&
      a.min <= a.mid &&
      a.mid <= a.max;
    return ok(c.pan) && ok(c.tilt);
  }

  function loadCalibration() {
    try {
      const raw = localStorage.getItem(STORAGE_CAL);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (isValidCalibration(parsed)) {
          return {
            pan: { min: parsed.pan.min, mid: parsed.pan.mid, max: parsed.pan.max },
            tilt: { min: parsed.tilt.min, mid: parsed.tilt.mid, max: parsed.tilt.max },
          };
        }
      }
    } catch (e) {
      /* ignore corrupt storage */
    }
    return cloneCalibration(DEFAULT_CALIBRATION);
  }

  function saveCalibrationToStorage(cal) {
    try {
      localStorage.setItem(STORAGE_CAL, JSON.stringify(cal));
    } catch (e) {
      /* ignore */
    }
  }

  /* ---------------- serial ---------------- */

  async function refreshPorts(selectPort) {
    if (state.backend === "http") {
      const data = await IO.httpListPorts();
      state.knownPorts.clear();
      (data.ports || []).forEach((p) => {
        state.knownPorts.set(p.device, { port: p.device, label: p.label || p.device });
      });
      renderPortOptions(selectPort, true);
      return;
    }
    if (state.backend !== "serial" || !IO.supportsSerial()) return;
    let ports = [];
    try {
      ports = await navigator.serial.getPorts();
    } catch (e) {
      return;
    }
    state.knownPorts.clear();
    ports.forEach((p, i) => {
      const d = IO.describePort(p, i);
      state.knownPorts.set(d.name, { port: p, label: d.label });
    });
    renderPortOptions(selectPort, false);
  }

  function renderPortOptions(selectPort, autoSelect) {
    const sel = $("port-select");
    const prev = sel.value;
    sel.innerHTML = "";
    if (!state.knownPorts.size) {
      const o = document.createElement("option");
      o.value = "";
      o.textContent = t(autoSelect ? "port.noneFound" : "port.none");
      sel.appendChild(o);
      return;
    }
    for (const [name, v] of state.knownPorts) {
      const o = document.createElement("option");
      o.value = name;
      o.textContent = v.label;
      sel.appendChild(o);
    }
    if (selectPort) {
      for (const [name, v] of state.knownPorts) {
        if (v.port === selectPort) sel.value = name;
      }
    } else if (state.knownPorts.has(prev)) {
      sel.value = prev;
    } else if (autoSelect) {
      sel.selectedIndex = 0;
    }
  }

  async function addPort() {
    if (!IO.supportsSerial()) return;
    try {
      const port = await navigator.serial.requestPort();
      await refreshPorts(port);
    } catch (e) {
      /* user cancelled */
    }
  }

  async function connectGimbal() {
    if (state.backend === "none" || state.connected || state.serial.connected) return;
    if (state.backend === "serial" && !IO.supportsSerial()) return;
    const entry = state.knownPorts.get($("port-select").value);
    if (!entry) {
      setPortState(t("port.pick"));
      return;
    }
    setPortState(t("port.opening"));
    try {
      await state.serial.open(entry.port);
    } catch (e) {
      setPortState(t("port.connectFail", { msg: e.message || e }));
      return;
    }
    state.torque = true;
    state.controller.clearHistory();
    await state.serial.enableTorque(PAN_ID, true);
    await state.serial.enableTorque(TILT_ID, true);
    await sleep(200);
    const pan = await state.serial.readPosition(PAN_ID);
    const tilt = await state.serial.readPosition(TILT_ID);
    if (pan !== null) state.actualPan = pan;
    if (tilt !== null) state.actualTilt = tilt;
    state.controller.setCurrentPositions(
      pan !== null ? pan : state.calibration.pan.mid,
      tilt !== null ? tilt : state.calibration.tilt.mid
    );
    setConnectedUI(true);
    setPortState(pan === null && tilt === null ? t("port.noServo") : t("port.connected"));
    $("port-info").textContent = entry.label;
    startPolling();
    syncSliders();
  }

  async function disconnectGimbal() {
    if (!state.connected) return;
    stopTracking();
    try {
      await state.serial.enableTorque(PAN_ID, false);
      await state.serial.enableTorque(TILT_ID, false);
    } catch (e) {
      /* ignore */
    }
    try {
      await state.serial.close();
    } catch (e) {
      /* ignore */
    }
    setConnectedUI(false);
    setPortState(t("port.closed"));
    $("port-info").textContent = "";
  }

  function onSerialDisconnect(event) {
    if (!state.serial.connected) return;
    if (event.target !== state.serial.port) return;
    stopTracking();
    state.serial.close().catch(() => {});
    setConnectedUI(false);
    setPortState(t("port.closed"));
    $("port-info").textContent = "";
  }

  function setConnectedUI(on) {
    state.connected = on;
    updateConnBadge();
    $("btn-connect").disabled = on;
    $("btn-disconnect").disabled = !on;
    $("port-select").disabled = on;
    $("btn-port-add").disabled = on;
    $("btn-port-refresh").disabled = on;
    $("pan-slider").disabled = !on;
    $("tilt-slider").disabled = !on;
    $("btn-center").disabled = !on;
    $("btn-torque-off").disabled = !on;
    $("btn-torque-on").disabled = !on;
    $("btn-cal-release").disabled = !on;
    document.querySelectorAll(".cal-rec").forEach((b) => {
      b.disabled = !on;
    });
    if (!on) {
      stopPolling();
      state.actualPan = null;
      state.actualTilt = null;
      state.voltage = null;
      state.temperature = null;
      state.torque = false;
      renderActual();
    }
  }

  function updateConnBadge() {
    const badge = $("conn");
    badge.textContent = t(state.connected ? "conn.connected" : "conn.disconnected");
    badge.className = "badge " + (state.connected ? "ok" : "bad");
  }

  function setPortState(msg) {
    $("port-state").textContent = msg;
  }

  async function setTorque(on) {
    if (!state.connected) return;
    await state.serial.enableTorque(PAN_ID, on);
    await state.serial.enableTorque(TILT_ID, on);
    state.torque = on;
    if (!on) {
      stopTracking();
      setPortState(t("port.torqueOff"));
    } else {
      const pan = await state.serial.readPosition(PAN_ID);
      const tilt = await state.serial.readPosition(TILT_ID);
      if (pan !== null) state.actualPan = pan;
      if (tilt !== null) state.actualTilt = tilt;
      if (pan !== null && tilt !== null) state.controller.setCurrentPositions(pan, tilt);
      syncSliders();
      setPortState(t("port.torqueOn"));
    }
  }

  function startPolling() {
    stopPolling();
    state.pollCount = 0;
    state.pollTimer = window.setInterval(pollOnce, 500);
    pollOnce();
  }

  function stopPolling() {
    if (state.pollTimer) {
      window.clearInterval(state.pollTimer);
      state.pollTimer = 0;
    }
    state.pollBusy = false;
  }

  async function pollOnce() {
    if (!state.connected || state.pollBusy || !state.serial.connected) return;
    state.pollBusy = true;
    try {
      const pan = await state.serial.readPosition(PAN_ID);
      const tilt = await state.serial.readPosition(TILT_ID);
      if (pan !== null) state.actualPan = pan;
      if (tilt !== null) state.actualTilt = tilt;
      state.pollCount++;
      if (state.pollCount % 4 === 0) {
        const v = await state.serial.readVoltage(PAN_ID);
        const temp = await state.serial.readTemperature(PAN_ID);
        if (v !== null) state.voltage = v;
        if (temp !== null) state.temperature = temp;
      }
      renderActual();
    } finally {
      state.pollBusy = false;
    }
  }

  /* ---------------- manual ---------------- */

  function syncSliders() {
    if (!state.controller) return;
    setSlider($("pan-slider"), $("pan-val"), Math.round(state.controller.currentPan));
    setSlider($("tilt-slider"), $("tilt-val"), Math.round(state.controller.currentTilt));
  }

  function setSlider(input, label, value) {
    if (document.activeElement === input) return;
    input.value = String(value);
    label.textContent = String(value);
  }

  function manualMove(axis, value) {
    if (!state.connected) return;
    if (state.tracker.active) stopTracking();
    if (axis === PAN_ID) {
      state.controller.setCurrentPositions(value, state.controller.currentTilt);
      state.serial.setPosition(PAN_ID, value, 200);
    } else {
      state.controller.setCurrentPositions(state.controller.currentPan, value);
      state.serial.setPosition(TILT_ID, value, 200);
    }
  }

  function centerGimbal() {
    if (!state.connected) return;
    stopTracking();
    state.controller.returnToCenter();
    syncSliders();
  }

  /* ---------------- camera ---------------- */

  async function refreshCameras() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    let devices = [];
    try {
      devices = await navigator.mediaDevices.enumerateDevices();
    } catch (e) {
      return;
    }
    const sel = $("cam-device");
    const prev = sel.value;
    sel.innerHTML = "";
    const def = document.createElement("option");
    def.value = "";
    def.textContent = t("cam.defaultDevice");
    sel.appendChild(def);
    devices
      .filter((d) => d.kind === "videoinput")
      .forEach((d, i) => {
        const o = document.createElement("option");
        o.value = d.deviceId;
        o.textContent = d.label || t("cam.deviceN", { n: i + 1 });
        sel.appendChild(o);
      });
    if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
  }

  async function startCamera() {
    if (state.camera.running) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCamState(t("cam.noApi"));
      return;
    }
    const deviceId = $("cam-device").value;
    const video = deviceId
      ? { deviceId: { exact: deviceId }, width: { ideal: W }, height: { ideal: H } }
      : { width: { ideal: W }, height: { ideal: H } };
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
      state.camera.stream = stream;
      const el = $("video");
      el.srcObject = stream;
      await el.play();
      state.camera.running = true;
      $("video-wrap").classList.remove("idle");
      $("btn-cam-start").disabled = true;
      $("btn-cam-stop").disabled = false;
      $("cam-res").textContent = `${el.videoWidth}x${el.videoHeight}`;
      setCamState(t("cam.running"));
      state.camera.lastFrameAt = performance.now();
      state.camera.fps = 0;
      state.camera.raf = requestAnimationFrame(processFrame);
      refreshCameras();
    } catch (e) {
      setCamState(t("cam.errFmt", { msg: e.message || e }));
    }
  }

  function stopCamera() {
    if (!state.camera.running) return;
    cancelAnimationFrame(state.camera.raf);
    state.camera.raf = 0;
    state.camera.running = false;
    if (state.camera.stream) {
      state.camera.stream.getTracks().forEach((track) => track.stop());
    }
    state.camera.stream = null;
    $("video").srcObject = null;
    $("video-wrap").classList.add("idle");
    $("btn-cam-start").disabled = false;
    $("btn-cam-stop").disabled = true;
    $("cam-state").textContent = t("cam.stopped");
    $("cam-detect").textContent = "—";
    $("track-state").textContent = "—";
    $("cam-fps").textContent = "—";
    stopTracking();
    state.lastResult = null;
    state.camera.octx.clearRect(0, 0, W, H);
  }

  function processFrame(now) {
    if (!state.camera.running) return;
    const video = $("video");
    if (video.readyState >= 2) {
      const ctx = state.camera.ctx;
      ctx.drawImage(video, 0, 0, W, H);

      let result;
      if (state.mode === "face") {
        if (state.face.detector) {
          const det = state.face.detector.detectForVideo(state.camera.canvas, Math.round(now));
          result = { contours: TR.faceDetectionsToCandidates(det.detections, W, H), data: null };
        } else {
          result = { contours: [], data: null };
          ensureFaceDetector();
        }
      } else if (state.mode === "qr") {
        const image = ctx.getImageData(0, 0, W, H);
        result = window.jsQR
          ? TR.detectQr(image.data, W, H, window.jsQR)
          : { contours: [], data: null };
      } else {
        const image = ctx.getImageData(0, 0, W, H);
        result = TR.detectColor(image.data, W, H, state.color);
      }
      state.lastResult = result;

      let step = null;
      if (state.tracker.active) {
        step = state.tracker.step(result.contours);
        if (step.stopped) {
          onTrackingStopped();
        } else if (step.center) {
          state.controller.update(step.center[0], step.center[1]);
        }
      }
      state.lastStep = step;
      drawOverlay(result, step);

      const dt = now - state.camera.lastFrameAt;
      state.camera.lastFrameAt = now;
      if (dt > 0) {
        const fps = 1000 / dt;
        state.camera.fps = state.camera.fps ? state.camera.fps * 0.9 + fps * 0.1 : fps;
      }
    }
    state.camera.raf = requestAnimationFrame(processFrame);
  }

  function drawOverlay(result, step) {
    const ctx = state.camera.octx;
    ctx.clearRect(0, 0, W, H);

    ctx.strokeStyle = "rgba(255,255,255,0.35)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(W / 2 - 10, H / 2);
    ctx.lineTo(W / 2 + 10, H / 2);
    ctx.moveTo(W / 2, H / 2 - 10);
    ctx.lineTo(W / 2, H / 2 + 10);
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,0.25)";
    ctx.strokeRect(W / 2 - 20, H / 2 - 20, 40, 40);

    const css = state.mode === "color" ? COLOR_CSS[state.color] || "#fff" : "#22c55e";
    result.contours.forEach((c, i) => {
      const [x, y, w, h] = c.box;
      ctx.strokeStyle = i === 0 ? css : "rgba(160,160,160,0.7)";
      ctx.lineWidth = i === 0 ? 2 : 1;
      ctx.strokeRect(x, y, w, h);
      const labelY = y > 16 ? y - 5 : y + h + 14;
      if (state.mode === "face") {
        ctx.fillStyle = css;
        ctx.font = "13px monospace";
        ctx.fillText("Face", x, labelY);
      } else if (state.mode === "qr" && result.data && i === 0) {
        ctx.fillStyle = css;
        ctx.font = "13px monospace";
        const label = result.data.length > 42 ? result.data.slice(0, 42) + "…" : result.data;
        ctx.fillText(label, x, labelY);
      }
      if (i === 0) {
        ctx.fillStyle = "#ff4d4f";
        ctx.beginPath();
        ctx.arc(c.center[0], c.center[1], 6, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    if (state.tracker.active && step && step.best) {
      const [x, y, w, h] = step.best.box;
      ctx.strokeStyle = "#ff4d4f";
      ctx.lineWidth = 3;
      ctx.strokeRect(x, y, w, h);
      if (step.center) {
        ctx.beginPath();
        ctx.arc(step.center[0], step.center[1], 12, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  /* ---------------- tracking ---------------- */

  async function ensureFaceDetector() {
    if (state.face.detector) return state.face.detector;
    if (state.face.loading) return state.face.loading;
    state.face.loading = (async () => {
      setCamMsg(t("cam.faceLoading"));
      const mod = await import("./vendor/mediapipe/vision_bundle.mjs");
      const vision = await mod.FilesetResolver.forVisionTasks("./vendor/mediapipe/wasm");
      const options = {
        baseOptions: {
          modelAssetPath: "./models/blaze_face_short_range.tflite",
          delegate: "GPU",
        },
        runningMode: "VIDEO",
        minDetectionConfidence: 0.5,
      };
      let detector;
      try {
        detector = await mod.FaceDetector.createFromOptions(vision, options);
      } catch (e) {
        options.baseOptions.delegate = "CPU";
        detector = await mod.FaceDetector.createFromOptions(vision, options);
      }
      state.face.detector = detector;
      if (state.mode === "face") setCamMsg(t("cam.faceReady"));
      return detector;
    })();
    try {
      return await state.face.loading;
    } catch (e) {
      state.face.loading = null;
      setCamMsg(t("cam.faceLoadFail", { msg: e.message || e }));
      return null;
    }
  }

  function selectMode(mode) {
    if (!["color", "face", "qr"].includes(mode) || mode === state.mode) return;
    if (state.tracker.active) stopTracking();
    state.mode = mode;
    document.querySelectorAll(".mode-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.mode === mode);
    });
    const isColor = mode === "color";
    $("colors").classList.toggle("hidden", !isColor);
    $("color-label").classList.toggle("hidden", !isColor);
    state.lastResult = null;
    setCamMsg("");
    if (mode === "face") ensureFaceDetector();
  }

  function selectColor(color) {
    if (!TR.COLOR_RANGES[color] || color === state.color) return;
    state.color = color;
    document.querySelectorAll(".color-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.color === color);
    });
    if (state.tracker.active) {
      stopTracking();
      setCamMsg(t("cam.colorChanged"));
    }
  }

  function lockTarget() {
    if (!state.connected) {
      setCamMsg(t("cam.needGimbal"));
      return;
    }
    if (!state.camera.running) {
      setCamMsg(t("cam.needCamera"));
      return;
    }
    if (state.mode === "face" && !state.face.detector) {
      setCamMsg(t("cam.noFaceModel"));
      ensureFaceDetector();
      return;
    }
    const contours = state.lastResult ? state.lastResult.contours : [];
    if (!state.tracker.start(contours)) {
      setCamMsg(t("cam.noTarget"));
      return;
    }
    state.controller.clearHistory();
    const c = state.tracker.lockedCenter;
    setCamMsg(t("cam.lockedFmt", { x: c[0], y: c[1] }));
  }

  function stopTracking() {
    if (state.tracker && state.tracker.active) {
      state.tracker.stop();
      state.controller.clearHistory();
    }
    state.lastStep = null;
  }

  function onTrackingStopped() {
    state.controller.clearHistory();
    setCamMsg(t("cam.lost"));
  }

  function setCamState(msg) {
    $("cam-state").textContent = msg;
  }

  function setCamMsg(msg) {
    $("cam-msg").textContent = msg;
  }

  /* ---------------- calibration ---------------- */

  function pendingCalibration() {
    const p = state.calPending;
    if (!p.center || p.panMin === null || p.panMax === null || p.tiltMin === null || p.tiltMax === null) {
      return null;
    }
    const cal = {
      pan: { min: p.panMin, mid: p.center.pan, max: p.panMax },
      tilt: { min: p.tiltMin, mid: p.center.tilt, max: p.tiltMax },
    };
    return isValidCalibration(cal) ? cal : null;
  }

  function renderCalibration() {
    const c = state.calibration;
    $("cal-current").textContent = t("cal.currentFmt", {
      pMin: c.pan.min,
      pMid: c.pan.mid,
      pMax: c.pan.max,
      tMin: c.tilt.min,
      tMid: c.tilt.mid,
      tMax: c.tilt.max,
    });
    const p = state.calPending;
    $("cal-val-center").textContent = p.center
      ? t("cal.centerFmt", { pan: p.center.pan, tilt: p.center.tilt })
      : "—";
    $("cal-val-panMin").textContent = p.panMin === null ? "—" : String(p.panMin);
    $("cal-val-panMax").textContent = p.panMax === null ? "—" : String(p.panMax);
    $("cal-val-tiltMin").textContent = p.tiltMin === null ? "—" : String(p.tiltMin);
    $("cal-val-tiltMax").textContent = p.tiltMax === null ? "—" : String(p.tiltMax);
    $("btn-cal-save").disabled = pendingCalibration() === null;
  }

  function refreshCalibrationUI() {
    $("pan-slider").min = String(state.calibration.pan.min);
    $("pan-slider").max = String(state.calibration.pan.max);
    $("tilt-slider").min = String(state.calibration.tilt.min);
    $("tilt-slider").max = String(state.calibration.tilt.max);
    renderCalibration();
    syncSliders();
  }

  async function recordCal(key) {
    if (!state.connected) {
      setCalMsg(t("cal.msgNeedGimbal"));
      return;
    }
    if (key === "center") {
      const pan = await state.serial.readPosition(PAN_ID);
      const tilt = await state.serial.readPosition(TILT_ID);
      if (pan === null || tilt === null) {
        setCalMsg(t("cal.msgReadFail"));
        return;
      }
      state.calPending.center = { pan, tilt };
    } else if (key === "panMin" || key === "panMax") {
      const v = await state.serial.readPosition(PAN_ID);
      if (v === null) {
        setCalMsg(t("cal.msgReadFail"));
        return;
      }
      state.calPending[key] = v;
    } else if (key === "tiltMin" || key === "tiltMax") {
      const v = await state.serial.readPosition(TILT_ID);
      if (v === null) {
        setCalMsg(t("cal.msgReadFail"));
        return;
      }
      state.calPending[key] = v;
    }
    setCalMsg(t("cal.msgRecorded"));
    renderCalibration();
  }

  async function saveCalibration() {
    const cal = pendingCalibration();
    if (!cal) {
      setCalMsg(t("cal.msgInvalid"));
      return;
    }
    state.calibration = cal;
    saveCalibrationToStorage(cal);
    state.controller.applyCalibration(cal);
    state.controller.setCurrentPositions(cal.pan.mid, cal.tilt.mid);
    state.calPending = { center: null, panMin: null, panMax: null, tiltMin: null, tiltMax: null };
    refreshCalibrationUI();
    setCalMsg(t("cal.msgSaved"));
    if (state.connected) {
      await setTorque(true);
      state.serial.setPosition(PAN_ID, cal.pan.mid, 800);
      state.serial.setPosition(TILT_ID, cal.tilt.mid, 800);
      state.controller.setCurrentPositions(cal.pan.mid, cal.tilt.mid);
      syncSliders();
    }
  }

  function resetCalibration() {
    state.calibration = cloneCalibration(DEFAULT_CALIBRATION);
    saveCalibrationToStorage(state.calibration);
    state.controller.applyCalibration(state.calibration);
    refreshCalibrationUI();
    setCalMsg(t("cal.msgReset"));
  }

  function exportCalibration() {
    const c = state.calibration;
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const stamp =
      d.getFullYear() +
      "-" +
      pad(d.getMonth() + 1) +
      "-" +
      pad(d.getDate()) +
      "T" +
      pad(d.getHours()) +
      ":" +
      pad(d.getMinutes()) +
      ":" +
      pad(d.getSeconds());
    const data = {
      version: 1,
      calibrated_at: stamp,
      pan: { id: PAN_ID, min: c.pan.min, mid: c.pan.mid, max: c.pan.max },
      tilt: { id: TILT_ID, min: c.tilt.min, mid: c.tilt.mid, max: c.tilt.max },
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "calibration.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setCalMsg(t("cal.msgExported"));
  }

  async function importCalibrationFile(event) {
    const file = event.target.files && event.target.files[0];
    event.target.value = "";
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const cal = {
        pan: { min: Number(data.pan.min), mid: Number(data.pan.mid), max: Number(data.pan.max) },
        tilt: { min: Number(data.tilt.min), mid: Number(data.tilt.mid), max: Number(data.tilt.max) },
      };
      if (!isValidCalibration(cal)) throw new Error("invalid calibration");
      state.calibration = cal;
      saveCalibrationToStorage(cal);
      state.controller.applyCalibration(cal);
      refreshCalibrationUI();
      setCalMsg(t("cal.msgImported"));
    } catch (e) {
      setCalMsg(t("cal.msgImportFail"));
    }
  }

  function setCalMsg(msg) {
    $("cal-msg").textContent = msg;
  }

  /* ---------------- UI ---------------- */

  function renderActual() {
    const p = state.actualPan;
    const tl = state.actualTilt;
    $("actual-pos").textContent =
      p !== null || tl !== null ? t("manual.actualFmt", { pan: p ?? "—", tilt: tl ?? "—" }) : "—";
    $("power-info").textContent =
      state.voltage !== null || state.temperature !== null
        ? t("manual.powerFmt", { v: state.voltage ?? "—", t: state.temperature ?? "—" })
        : "";
  }

  function updateLiveUI() {
    if (state.connected) syncSliders();
    if (state.camera.running) {
      const res = state.lastResult;
      $("cam-detect").textContent = res
        ? res.contours.length
          ? t("cam.detectFmt", { n: res.contours.length })
          : t("cam.detectNone")
        : "—";
      if (state.tracker.active) {
        const c = state.tracker.acceptedCenter;
        $("track-state").textContent = c
          ? t("cam.trackingOn") + " (" + c[0] + ", " + c[1] + ")"
          : t("cam.trackingOn");
      } else {
        $("track-state").textContent = t("cam.trackingOff");
      }
      $("cam-fps").textContent = state.camera.fps ? state.camera.fps.toFixed(1) : "—";
    }
    $("btn-stop-track").disabled = !state.tracker.active;
    renderActual();
  }

  function renderLangButtons() {
    const box = $("lang-switch");
    box.innerHTML = "";
    I18N.LANGS.forEach((lang) => {
      const b = document.createElement("button");
      b.textContent = lang.label;
      b.className = I18N.getLang() === lang.code ? "active" : "";
      b.addEventListener("click", () => {
        I18N.setLang(lang.code);
        renderLangButtons();
        I18N.apply();
        refreshDynamicTexts();
      });
      box.appendChild(b);
    });
  }

  function refreshDynamicTexts() {
    updateConnBadge();
    if (state.camera.running) setCamState(t("cam.running"));
    if (state.backend === "http") $("footer-text").textContent = t("footer.local");
    renderCalibration();
    renderActual();
    refreshPorts();
    refreshCameras();
    syncSliders();
  }

  function bindEvents() {
    document.querySelectorAll(".tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b === btn));
        const panel = btn.dataset.panel;
        ["panel-manual", "panel-camera", "panel-calib"].forEach((id) => {
          $(id).classList.toggle("hidden", id !== panel);
        });
      });
    });

    $("btn-port-add").addEventListener("click", addPort);
    $("btn-port-refresh").addEventListener("click", () => refreshPorts());
    $("btn-connect").addEventListener("click", connectGimbal);
    $("btn-disconnect").addEventListener("click", disconnectGimbal);

    $("pan-slider").addEventListener("input", () => {
      const v = Number($("pan-slider").value);
      $("pan-val").textContent = String(v);
      manualMove(PAN_ID, v);
    });
    $("tilt-slider").addEventListener("input", () => {
      const v = Number($("tilt-slider").value);
      $("tilt-val").textContent = String(v);
      manualMove(TILT_ID, v);
    });

    $("btn-center").addEventListener("click", centerGimbal);
    $("btn-torque-off").addEventListener("click", () => setTorque(false));
    $("btn-torque-on").addEventListener("click", () => setTorque(true));

    $("btn-cam-refresh").addEventListener("click", refreshCameras);
    $("btn-cam-start").addEventListener("click", startCamera);
    $("btn-cam-stop").addEventListener("click", stopCamera);
    $("cam-device").addEventListener("change", () => {
      if (state.camera.running) {
        stopCamera();
        startCamera();
      }
    });

    document.querySelectorAll(".mode-btn").forEach((btn) => {
      btn.addEventListener("click", () => selectMode(btn.dataset.mode));
    });
    document.querySelectorAll(".color-btn").forEach((btn) => {
      btn.addEventListener("click", () => selectColor(btn.dataset.color));
    });
    $("btn-lock").addEventListener("click", lockTarget);
    $("btn-stop-track").addEventListener("click", () => {
      stopTracking();
      setCamMsg(t("cam.trackingOff"));
    });

    document.querySelectorAll(".cal-rec").forEach((btn) => {
      btn.addEventListener("click", () => recordCal(btn.dataset.cal));
    });
    $("btn-cal-release").addEventListener("click", () => setTorque(false));
    $("btn-cal-save").addEventListener("click", saveCalibration);
    $("btn-cal-reset").addEventListener("click", resetCalibration);
    $("btn-cal-export").addEventListener("click", exportCalibration);
    $("btn-cal-import").addEventListener("click", () => $("cal-file").click());
    $("cal-file").addEventListener("change", importCalibrationFile);
  }

  /* ---------------- boot ---------------- */

  async function init() {
    state.controller = new TR.TrackingController({
      calibration: state.calibration,
      width: W,
      height: H,
      sendPan: (pos, ms) => {
        state.serial.setPosition(PAN_ID, pos, ms);
      },
      sendTilt: (pos, ms) => {
        state.serial.setPosition(TILT_ID, pos, ms);
      },
    });
    state.tracker = new TR.TargetTracker(W, H);

    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    state.camera.canvas = c;
    state.camera.ctx = c.getContext("2d", { willReadFrequently: true });
    state.camera.octx = $("overlay").getContext("2d");

    renderLangButtons();
    I18N.apply();
    bindEvents();
    refreshCameras();
    state.backend = await IO.detectBackend();
    state.serial =
      state.backend === "http" ? new IO.HttpGimbalSerial() : new IO.GimbalSerial();
    if (state.backend === "serial") {
      refreshPorts();
      navigator.serial.addEventListener("disconnect", onSerialDisconnect);
    } else if (state.backend === "http") {
      $("btn-port-add").classList.add("hidden");
      $("footer-text").textContent = t("footer.local");
      refreshPorts();
    } else {
      $("serial-warning").classList.remove("hidden");
      $("btn-port-add").disabled = true;
      $("btn-port-refresh").disabled = true;
      $("btn-connect").disabled = true;
    }
    refreshCalibrationUI();
    renderActual();
    renderCalibration();
    window.setInterval(updateLiveUI, 100);
  }

  init();
})();
