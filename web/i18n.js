(function () {
  "use strict";

  const DICTS = {
    zh: {
      "app.title": "2-DOF 摄像头云台 网页控制",
      "conn.connected": "已连接",
      "conn.disconnected": "未连接",
      "warn.noSerial":
        "当前浏览器不支持 Web Serial，舵机控制不可用。请使用桌面版 Chrome 或 Edge 打开本页；摄像头预览仍可使用。",
      "port.label": "串口",
      "port.add": "添加串口…",
      "port.refresh": "刷新",
      "port.connect": "连接",
      "port.disconnect": "断开",
      "port.none": "尚未添加串口",
      "port.noneFound": "未发现串口",
      "port.pick": "请先选择串口",
      "port.opening": "正在连接…",
      "port.connected": "已连接",
      "port.connectFail": "连接失败：{msg}",
      "port.noServo": "端口已打开，但舵机没有响应，请检查供电和接线",
      "port.closed": "已断开",
      "port.torqueOn": "扭矩已使能",
      "port.torqueOff": "扭矩已释放，可用手掰动云台",
      "tab.manual": "手动控制",
      "tab.camera": "摄像头追踪",
      "tab.calib": "校准",
      "manual.title": "云台位置",
      "manual.pan": "左右（Pan）",
      "manual.tilt": "上下（Tilt）",
      "manual.center": "回中",
      "manual.torqueOff": "释放扭矩",
      "manual.torqueOn": "使能力矩",
      "manual.actual": "实际位置",
      "manual.actualFmt": "Pan {pan} · Tilt {tilt}",
      "manual.powerFmt": "{v} V · {t} °C",
      "cam.label": "摄像头",
      "cam.refresh": "刷新",
      "cam.start": "启动",
      "cam.stop": "停止",
      "cam.defaultDevice": "默认摄像头",
      "cam.deviceN": "摄像头 {n}",
      "cam.modeLabel": "模式",
      "mode.color": "颜色",
      "mode.face": "人脸",
      "mode.qr": "二维码",
      "cam.colorLabel": "颜色",
      "cam.lock": "锁定目标",
      "cam.stopTrack": "停止追踪",
      "cam.row.state": "状态",
      "cam.row.res": "分辨率",
      "cam.row.detect": "识别",
      "cam.row.track": "追踪",
      "cam.row.fps": "帧率",
      "cam.stopped": "已停止",
      "cam.running": "运行中",
      "cam.placeholder1": "摄像头未启动",
      "cam.placeholder2": "点上面的「启动」，浏览器会询问摄像头权限，选「允许」",
      "cam.detectFmt": "{n} 个目标",
      "cam.detectNone": "无目标",
      "cam.trackingOn": "追踪中",
      "cam.trackingOff": "未追踪",
      "cam.lost": "目标丢失超过 2 秒，已停止追踪",
      "cam.lockedFmt": "已锁定目标 ({x}, {y})",
      "cam.noTarget": "画面里没有检测到目标",
      "cam.colorChanged": "已切换颜色，追踪已停止",
      "cam.needGimbal": "请先连接云台",
      "cam.needCamera": "请先启动摄像头",
      "cam.errFmt": "摄像头打开失败：{msg}",
      "cam.noApi": "当前浏览器不支持摄像头",
      "cam.faceLoading": "正在加载人脸检测模型，请稍候…",
      "cam.faceReady": "人脸检测就绪",
      "cam.faceLoadFail": "人脸检测模型加载失败：{msg}",
      "cam.noFaceModel": "人脸检测模型还在加载，请稍候",
      "color.red": "红",
      "color.green": "绿",
      "color.blue": "蓝",
      "color.yellow": "黄",
      "cal.title": "中位与限位校准",
      "cal.hint": "按下面 7 步完成中位和限位校准。",
      "cal.step1":
        "先在页面顶部的串口栏点「连接」。连接成功后舵机会使能扭矩，云台固定在当前位置。",
      "cal.step2":
        "点下面的「释放扭矩」按钮。此时可以用手扳动云台，注意扶住相机，避免它突然垂下。",
      "cal.step3":
        "把云台摆到您认为的正中位置，点「中位（Pan + Tilt）」那一行的「记录」。",
      "cal.step4":
        "把 Pan 轴（左右转动）扳到最左边，点「Pan 最左」的「记录」；再扳到最右边，点「Pan 最右」的「记录」。",
      "cal.step5":
        "把 Tilt 轴（上下俯仰）扳到最高（抬头到底），点「Tilt 最上」的「记录」；再扳到最低位置，点「Tilt 最下」的「记录」。这台云台的 Tilt 最低就是中位，扳不动时保持原位点记录即可。",
      "cal.step6":
        "五行都显示数值后，点「保存校准并回中」。程序会检查 Pan 左 < 右、Tilt 上 < 下，且中位在两者之间；不满足会报错，重做对应的步骤即可。",
      "cal.step7":
        "保存成功后舵机会使能扭矩并自动转到刚标定的中位。校准值保存在本机浏览器里，下次打开页面自动生效；重新拆装云台后需要重新校准一次。点「恢复默认」会回到 Pan 220/511/802、Tilt 220/511/511。",
      "cal.stepCenter": "中位（Pan + Tilt）",
      "cal.stepPanMin": "Pan 最左",
      "cal.stepPanMax": "Pan 最右",
      "cal.stepTiltMin": "Tilt 最上",
      "cal.stepTiltMax": "Tilt 最下",
      "cal.record": "记录",
      "cal.release": "释放扭矩",
      "cal.save": "保存校准并回中",
      "cal.reset": "恢复默认",
      "cal.export": "导出校准",
      "cal.import": "导入校准",
      "cal.currentFmt": "当前校准：Pan {pMin}/{pMid}/{pMax} · Tilt {tMin}/{tMid}/{tMax}",
      "cal.centerFmt": "Pan {pan} · Tilt {tilt}",
      "cal.msgNeedGimbal": "请先连接云台",
      "cal.msgReadFail": "读取位置失败",
      "cal.msgRecorded": "已记录",
      "cal.msgInvalid": "数值不对：最小值要小于最大值，且中位在两者之间",
      "cal.msgSaved": "校准已保存",
      "cal.msgReset": "已恢复默认校准",
      "cal.msgExported": "已导出 calibration.json",
      "cal.msgImported": "已导入校准",
      "cal.msgImportFail": "导入失败：文件格式不对",
      "footer.text":
        "需要桌面版 Chrome 或 Edge。页面通过 Web Serial 直接连接 CH343 串口，数据不出本机。",
      "footer.local":
        "本地上位机模式：串口通过本机 Python 服务连接，任意现代浏览器均可使用。",
    },
    en: {
      "app.title": "2-DOF Camera Gimbal Web Control",
      "conn.connected": "Connected",
      "conn.disconnected": "Disconnected",
      "warn.noSerial":
        "Web Serial is not available in this browser. Use desktop Chrome or Edge to control the servos. The camera preview still works.",
      "port.label": "Port",
      "port.add": "Add port…",
      "port.refresh": "Refresh",
      "port.connect": "Connect",
      "port.disconnect": "Disconnect",
      "port.none": "No port added",
      "port.noneFound": "No serial ports found",
      "port.pick": "Select a port first",
      "port.opening": "Connecting…",
      "port.connected": "Connected",
      "port.connectFail": "Connection failed: {msg}",
      "port.noServo": "Port opened, but the servos did not respond. Check power and wiring.",
      "port.closed": "Disconnected",
      "port.torqueOn": "Torque enabled",
      "port.torqueOff": "Torque released, you can move the gimbal by hand",
      "tab.manual": "Manual",
      "tab.camera": "Camera tracking",
      "tab.calib": "Calibration",
      "manual.title": "Gimbal position",
      "manual.pan": "Pan (left/right)",
      "manual.tilt": "Tilt (up/down)",
      "manual.center": "Center",
      "manual.torqueOff": "Release torque",
      "manual.torqueOn": "Enable torque",
      "manual.actual": "Actual position",
      "manual.actualFmt": "Pan {pan} · Tilt {tilt}",
      "manual.powerFmt": "{v} V · {t} °C",
      "cam.label": "Camera",
      "cam.refresh": "Refresh",
      "cam.start": "Start",
      "cam.stop": "Stop",
      "cam.defaultDevice": "Default camera",
      "cam.deviceN": "Camera {n}",
      "cam.modeLabel": "Mode",
      "mode.color": "Color",
      "mode.face": "Face",
      "mode.qr": "QR",
      "cam.colorLabel": "Color",
      "cam.lock": "Lock target",
      "cam.stopTrack": "Stop tracking",
      "cam.row.state": "State",
      "cam.row.res": "Resolution",
      "cam.row.detect": "Detected",
      "cam.row.track": "Tracking",
      "cam.row.fps": "FPS",
      "cam.stopped": "Stopped",
      "cam.running": "Running",
      "cam.placeholder1": "Camera is off",
      "cam.placeholder2": "Click Start above and allow camera access.",
      "cam.detectFmt": "{n} targets",
      "cam.detectNone": "No target",
      "cam.trackingOn": "Tracking",
      "cam.trackingOff": "Off",
      "cam.lost": "Target lost for more than 2 s, tracking stopped",
      "cam.lockedFmt": "Target locked at ({x}, {y})",
      "cam.noTarget": "No target detected in view",
      "cam.colorChanged": "Color changed, tracking stopped",
      "cam.needGimbal": "Connect the gimbal first",
      "cam.needCamera": "Start the camera first",
      "cam.errFmt": "Cannot open camera: {msg}",
      "cam.noApi": "This browser has no camera API",
      "cam.faceLoading": "Loading face detection model…",
      "cam.faceReady": "Face detection ready",
      "cam.faceLoadFail": "Failed to load face detection model: {msg}",
      "cam.noFaceModel": "Face detection model is still loading",
      "color.red": "Red",
      "color.green": "Green",
      "color.blue": "Blue",
      "color.yellow": "Yellow",
      "cal.title": "Center and limit calibration",
      "cal.hint": "Follow the 7 steps below to calibrate center and limits.",
      "cal.step1":
        "Click Connect in the port bar at the top. On success the servos enable torque and hold their current position.",
      "cal.step2":
        "Click Release torque below. You can now move the gimbal by hand. Hold the camera so it does not drop.",
      "cal.step3":
        "Move the gimbal to the position you consider centered, then click Record on the Center (pan + tilt) row.",
      "cal.step4":
        "Move the pan axis (left/right) fully left and click Record on Pan left limit. Then fully right and click Record on Pan right limit.",
      "cal.step5":
        "Move the tilt axis (up/down) fully up and click Record on Tilt up limit. Then to the lowest position and click Record on Tilt down limit. On this gimbal the lowest tilt position is the center, so keep it there if it does not move further.",
      "cal.step6":
        "After all five rows show values, click Save and center. The page checks left < right and up < down, with the center in between. If not, it shows an error and you redo that step.",
      "cal.step7":
        "On success the servos enable torque and move to the calibrated center. The values are stored in this browser and apply automatically next time. Recalibrate after reassembling the gimbal. Reset to defaults restores Pan 220/511/802 and Tilt 220/511/511.",
      "cal.stepCenter": "Center (pan + tilt)",
      "cal.stepPanMin": "Pan left limit",
      "cal.stepPanMax": "Pan right limit",
      "cal.stepTiltMin": "Tilt up limit",
      "cal.stepTiltMax": "Tilt down limit",
      "cal.record": "Record",
      "cal.release": "Release torque",
      "cal.save": "Save and center",
      "cal.reset": "Reset to defaults",
      "cal.export": "Export calibration",
      "cal.import": "Import calibration",
      "cal.currentFmt": "Current: Pan {pMin}/{pMid}/{pMax} · Tilt {tMin}/{tMid}/{tMax}",
      "cal.centerFmt": "Pan {pan} · Tilt {tilt}",
      "cal.msgNeedGimbal": "Connect the gimbal first",
      "cal.msgReadFail": "Failed to read position",
      "cal.msgRecorded": "Recorded",
      "cal.msgInvalid": "Invalid values: min must be less than max, with the center in between",
      "cal.msgSaved": "Calibration saved",
      "cal.msgReset": "Reset to defaults",
      "cal.msgExported": "Exported calibration.json",
      "cal.msgImported": "Calibration imported",
      "cal.msgImportFail": "Import failed: invalid file",
      "footer.text":
        "Desktop Chrome or Edge required. The page talks to the CH343 serial port directly over Web Serial. No data leaves this computer.",
      "footer.local":
        "Local host mode: the serial port is bridged by the local Python service, so any modern browser works.",
    },
  };

  const LANGS = [
    { code: "zh", label: "中文" },
    { code: "en", label: "EN" },
  ];

  let lang;
  try {
    lang = localStorage.getItem("gimbal.lang");
  } catch (e) {
    lang = null;
  }
  if (!DICTS[lang]) {
    lang = (navigator.language || "en").toLowerCase().startsWith("zh") ? "zh" : "en";
  }

  function t(key, vars) {
    const dict = DICTS[lang] || DICTS.en;
    let s = dict[key];
    if (s === undefined) s = DICTS.en[key];
    if (s === undefined) return key;
    if (!vars) return s;
    return s.replace(/\{(\w+)\}/g, (_, name) =>
      vars[name] !== undefined ? vars[name] : "{" + name + "}"
    );
  }

  function apply(root) {
    const r = root || document;
    r.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = t(el.getAttribute("data-i18n"));
    });
    r.querySelectorAll("[data-i18n-title]").forEach((el) => {
      el.title = t(el.getAttribute("data-i18n-title"));
    });
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  }

  function setLang(next) {
    if (!DICTS[next]) return;
    lang = next;
    try {
      localStorage.setItem("gimbal.lang", next);
    } catch (e) {
      /* ignore */
    }
  }

  window.GIMBAL_I18N = { t, apply, setLang, getLang: () => lang, LANGS };
})();
