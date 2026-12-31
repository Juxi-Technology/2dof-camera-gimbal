/* Color detection and tracking, ported from the Python code:
 *   src/detectors/color_detector.py
 *   src/trackers/tracking_controller.py
 *   examples/auto_tracking_demo.py
 */
(function () {
  "use strict";

  // OpenCV HSV ranges: H 0-180, S 0-255, V 0-255
  const COLOR_RANGES = {
    red: [[0, 120, 70, 10, 255, 255], [170, 120, 70, 180, 255, 255]],
    green: [[40, 100, 70, 80, 255, 255]],
    blue: [[100, 100, 70, 140, 255, 255]],
    yellow: [[20, 100, 70, 40, 255, 255]],
  };

  function makeMask(rgba, w, h, color) {
    const ranges = COLOR_RANGES[color];
    if (!ranges) throw new Error("unknown color: " + color);
    const mask = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < w * h; i++, p += 4) {
      const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
      const max = r > g ? (r > b ? r : b) : (g > b ? g : b);
      if (max < 70) continue;
      const min = r < g ? (r < b ? r : b) : (g < b ? g : b);
      const s = ((max - min) * 255) / max;
      let hue;
      if (max === min) hue = 0;
      else if (max === r) hue = (60 * (g - b)) / (max - min) + 360;
      else if (max === g) hue = (60 * (b - r)) / (max - min) + 120;
      else hue = (60 * (r - g)) / (max - min) + 240;
      const h180 = (hue % 360) / 2;
      for (let k = 0; k < ranges.length; k++) {
        const [h0, s0, v0, h1, s1, v1] = ranges[k];
        if (h180 >= h0 && h180 <= h1 && s >= s0 && s <= s1 && max >= v0 && max <= v1) {
          mask[i] = 1;
          break;
        }
      }
    }
    return mask;
  }

  /* Morphological dilate / erode with a k x k square, separable and O(1) per pixel.
   * Out-of-frame neighbours are ignored, matching OpenCV's morphology border. */
  function morph(src, w, h, k, dilate) {
    const half = k >> 1;
    const tmp = new Uint8Array(w * h);
    const out = new Uint8Array(w * h);
    const winX = new Int32Array(w);
    for (let x = 0; x < w; x++) {
      const lo = x - half < 0 ? 0 : x - half;
      const hi = x + half > w - 1 ? w - 1 : x + half;
      winX[x] = hi - lo + 1;
    }
    const winY = new Int32Array(h);
    for (let y = 0; y < h; y++) {
      const lo = y - half < 0 ? 0 : y - half;
      const hi = y + half > h - 1 ? h - 1 : y + half;
      winY[y] = hi - lo + 1;
    }

    const firstX = half < w ? half : w - 1;
    for (let y = 0; y < h; y++) {
      const off = y * w;
      let count = 0;
      for (let x = 0; x <= firstX; x++) count += src[off + x];
      for (let x = 0; x < w; x++) {
        tmp[off + x] = dilate ? (count > 0 ? 1 : 0) : count === winX[x] ? 1 : 0;
        const add = x + 1 + half;
        if (add < w) count += src[off + add];
        const rem = x - half;
        if (rem >= 0) count -= src[off + rem];
      }
    }

    const firstY = half < h ? half : h - 1;
    for (let x = 0; x < w; x++) {
      let count = 0;
      for (let y = 0; y <= firstY; y++) count += tmp[y * w + x];
      for (let y = 0; y < h; y++) {
        out[y * w + x] = dilate ? (count > 0 ? 1 : 0) : count === winY[y] ? 1 : 0;
        const add = y + 1 + half;
        if (add < h) count += tmp[add * w + x];
        const rem = y - half;
        if (rem >= 0) count -= tmp[rem * w + x];
      }
    }
    return out;
  }

  function findComponents(mask, w, h, minArea) {
    const visited = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    const contours = [];
    for (let start = 0; start < w * h; start++) {
      if (!mask[start] || visited[start]) continue;
      let sp = 0;
      stack[sp++] = start;
      visited[start] = 1;
      let area = 0, sx = 0, sy = 0;
      let minX = w, maxX = -1, minY = h, maxY = -1;
      while (sp > 0) {
        const p = stack[--sp];
        const x = p % w;
        const y = (p / w) | 0;
        area++;
        sx += x;
        sy += y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        const x0 = x > 0 ? x - 1 : 0;
        const x1 = x < w - 1 ? x + 1 : w - 1;
        const y0 = y > 0 ? y - 1 : 0;
        const y1 = y < h - 1 ? y + 1 : h - 1;
        for (let yy = y0; yy <= y1; yy++) {
          for (let xx = x0; xx <= x1; xx++) {
            const q = yy * w + xx;
            if (mask[q] && !visited[q]) {
              visited[q] = 1;
              stack[sp++] = q;
            }
          }
        }
      }
      if (area > minArea) {
        contours.push({
          center: [Math.trunc(sx / area), Math.trunc(sy / area)],
          size: area,
          box: [minX, minY, maxX - minX + 1, maxY - minY + 1],
        });
      }
    }
    contours.sort((a, b) => b.size - a.size);
    return contours;
  }

  function detectColor(rgba, w, h, color) {
    let mask = makeMask(rgba, w, h, color);
    // OpenCV morphologyEx(MORPH_OPEN, 5x5, iterations=1)
    mask = morph(mask, w, h, 5, false);
    mask = morph(mask, w, h, 5, true);
    // OpenCV morphologyEx(MORPH_CLOSE, 11x11, iterations=2)
    // dilates twice in a row, then erodes twice in a row.
    mask = morph(mask, w, h, 11, true);
    mask = morph(mask, w, h, 11, true);
    mask = morph(mask, w, h, 11, false);
    mask = morph(mask, w, h, 11, false);
    const contours = findComponents(mask, w, h, 100);
    return {
      color,
      contours,
      center: contours.length ? contours[0].center : null,
      size: contours.length ? contours[0].size : 0,
    };
  }

  /* MediaPipe FaceDetector boxes become candidates with the same shape
   * the colour detector emits: {center, size, box}. */
  function faceDetectionsToCandidates(detections, w, h) {
    const out = [];
    if (!detections) return out;
    for (const det of detections) {
      const bb = det.boundingBox;
      if (!bb) continue;
      let x = Math.round(bb.originX);
      let y = Math.round(bb.originY);
      let bw = Math.round(bb.width);
      let bh = Math.round(bb.height);
      if (bw < 1 || bh < 1) continue;
      x = Math.max(0, Math.min(w - 1, x));
      y = Math.max(0, Math.min(h - 1, y));
      bw = Math.min(w - x, bw);
      bh = Math.min(h - y, bh);
      out.push({
        center: [x + (bw >> 1), y + (bh >> 1)],
        size: bw * bh,
        box: [x, y, bw, bh],
      });
    }
    out.sort((a, b) => b.size - a.size);
    return out;
  }

  /* jsQR returns at most one QR code per frame. */
  function detectQr(rgba, w, h, jsQRImpl) {
    const code = jsQRImpl(rgba, w, h, { inversionAttempts: "dontInvert" });
    if (!code) return { contours: [], data: null };
    const loc = code.location;
    const pts = [loc.topLeftCorner, loc.topRightCorner, loc.bottomRightCorner, loc.bottomLeftCorner];
    let minX = w, minY = h, maxX = 0, maxY = 0;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    const x = Math.max(0, Math.round(minX));
    const y = Math.max(0, Math.round(minY));
    const bw = Math.max(1, Math.min(w - x, Math.round(maxX - minX)));
    const bh = Math.max(1, Math.min(h - y, Math.round(maxY - minY)));
    return {
      data: code.data,
      contours: [{ center: [x + (bw >> 1), y + (bh >> 1)], size: bw * bh, box: [x, y, bw, bh] }],
    };
  }

  /* Nearby fragments are merged so a target that flickers between one blob
   * and several split blobs keeps a steady center. */
  function mergeCandidates(candidates) {
    const groups = [];
    const sorted = candidates.slice().sort((a, b) => b.size - a.size);
    for (const cand of sorted) {
      let merged = false;
      for (const g of groups) {
        const [ax, ay, aw, ah] = g.box;
        const [bx, by, bw, bh] = cand.box;
        if (!(ax + aw + 40 < bx || bx + bw + 40 < ax || ay + ah + 40 < by || by + bh + 40 < ay)) {
          const [gx, gy] = g.center;
          const [cx, cy] = cand.center;
          const total = g.size + cand.size;
          g.center = [
            Math.trunc((gx * g.size + cx * cand.size) / total),
            Math.trunc((gy * g.size + cy * cand.size) / total),
          ];
          g.size = total;
          g.box = [
            Math.min(ax, bx),
            Math.min(ay, by),
            Math.max(ax + aw, bx + bw) - Math.min(ax, bx),
            Math.max(ay + ah, by + bh) - Math.min(ay, by),
          ];
          merged = true;
          break;
        }
      }
      if (!merged) {
        groups.push({ ...cand, center: cand.center.slice(), box: cand.box.slice() });
      }
    }
    return groups;
  }

  class TargetTracker {
    constructor(width, height, now) {
      this.width = width;
      this.height = height;
      this.now = now || (() => performance.now() / 1000);
      this.active = false;
      this.lockedCenter = null;
      this.lockedSize = null;
      this.acceptedCenter = null;
      this.lastAcceptTime = 0;
    }

    start(contours) {
      if (!contours || !contours.length) return false;
      const c = contours[0];
      this.acceptedCenter = null;
      this.lastAcceptTime = 0;
      this.lockedCenter = c.center.slice();
      this.lockedSize = c.size;
      this.active = true;
      return true;
    }

    stop() {
      this.active = false;
      this.lockedCenter = null;
      this.lockedSize = null;
      this.acceptedCenter = null;
      this.lastAcceptTime = 0;
    }

    findBest(candidates) {
      if (!candidates.length) return null;
      const merged = mergeCandidates(candidates);
      if (this.lockedCenter === null) return merged[0];
      const [lx, ly] = this.lockedCenter;
      const maxDist = this.lastAcceptTime
        ? Math.min(90 + 300 * (this.now() - this.lastAcceptTime), 400)
        : 400;
      let best = null;
      let bestScore = Infinity;
      for (const cand of merged) {
        let [cx, cy] = cand.center;
        const [x, y, w, h] = cand.box;
        const clipped = x <= 0 || y <= 0 || x + w >= this.width || y + h >= this.height;
        if (clipped) {
          // A large close-up blob can touch an edge while its centroid is still a
          // good aim point. Only small clipped blobs are pulled to the border.
          if (w < this.width / 2) {
            if (x <= 0) cx = 0;
            if (x + w >= this.width) cx = this.width - 1;
          }
          if (h < this.height / 2) {
            if (y <= 0) cy = 0;
            if (y + h >= this.height) cy = this.height - 1;
          }
        }
        const dx = cx - lx;
        const dy = cy - ly;
        const dist2 = dx * dx + dy * dy;
        if (dist2 > maxDist * maxDist) continue;
        if (this.lockedSize && cand.size) {
          const ratio = cand.size / this.lockedSize;
          if (ratio > 2.5 || (ratio < 0.2 && !clipped)) continue;
        }
        const sizeDiff =
          this.lockedSize && !clipped
            ? Math.abs(cand.size - this.lockedSize) / Math.max(this.lockedSize, cand.size, 1)
            : 0;
        const score = dist2 * 0.7 + sizeDiff * 100000 * 0.3;
        if (score < bestScore) {
          bestScore = score;
          best = { ...cand, center: [cx, cy] };
        }
      }
      return best;
    }

    acceptTarget(center) {
      const c = center.slice();
      this.acceptedCenter = c;
      this.lockedCenter = c;
      this.lastAcceptTime = this.now();
      return c;
    }

    step(contours) {
      if (!this.active) return null;
      let best = null;
      let center = null;
      if (contours && contours.length) {
        const candidates = contours.map((c, i) => ({
          center: c.center,
          size: c.size,
          box: c.box,
          idx: i,
        }));
        const found = this.findBest(candidates);
        if (found) {
          best = found;
          center = this.acceptTarget(found.center);
        }
      }
      if (this.lastAcceptTime && this.now() - this.lastAcceptTime > 2.0) {
        this.stop();
        return { stopped: true, center: null, best: null };
      }
      return { stopped: false, center, best };
    }
  }

  class TrackingController {
    constructor(opts) {
      this.sendPan = opts.sendPan;
      this.sendTilt = opts.sendTilt;
      this.now = opts.now || (() => performance.now() / 1000);
      this.applyCalibration(opts.calibration);
      this.currentPan = this.panMid;
      this.currentTilt = this.tiltMid;
      this.kpPan = 0.10;
      this.kpTilt = 0.12;
      this.kdPan = 0.12;
      this.kdTilt = 0.15;
      this.deadZone = 20;
      this.maxStepPan = 90;
      this.maxStepTilt = 70;
      this.imgWidth = opts.width || 640;
      this.imgHeight = opts.height || 480;
      this.lastMoveTime = 0;
      this.minMoveInterval = 0.06;
      this.prevErrX = null;
      this.prevErrY = null;
      this.xHistory = [];
      this.yHistory = [];
    }

    applyCalibration(calib) {
      this.panMin = calib.pan.min;
      this.panMid = calib.pan.mid;
      this.panMax = calib.pan.max;
      this.tiltMin = calib.tilt.min;
      this.tiltMid = calib.tilt.mid;
      this.tiltMax = calib.tilt.max;
      if (this.currentPan !== undefined) {
        this.currentPan = Math.max(this.panMin, Math.min(this.panMax, this.currentPan));
        this.currentTilt = Math.max(this.tiltMin, Math.min(this.tiltMax, this.currentTilt));
      }
    }

    setImageSize(w, h) {
      this.imgWidth = w;
      this.imgHeight = h;
    }

    setCurrentPositions(pan, tilt) {
      this.currentPan = pan;
      this.currentTilt = tilt;
    }

    clearHistory() {
      this.xHistory = [];
      this.yHistory = [];
      this.prevErrX = null;
      this.prevErrY = null;
    }

    addToHistory(x, y) {
      this.xHistory.push(x);
      this.yHistory.push(y);
      if (this.xHistory.length > 3) this.xHistory.shift();
      if (this.yHistory.length > 3) this.yHistory.shift();
    }

    getSmoothed() {
      if (!this.xHistory.length) return null;
      const sx = Math.floor(this.xHistory.reduce((a, b) => a + b, 0) / this.xHistory.length);
      const sy = Math.floor(this.yHistory.reduce((a, b) => a + b, 0) / this.yHistory.length);
      return [sx, sy];
    }

    calculateMove(targetX, targetY) {
      const cx = Math.floor(this.imgWidth / 2);
      const cy = Math.floor(this.imgHeight / 2);
      const errX = targetX - cx;
      const errY = targetY - cy;
      const dErrX = this.prevErrX === null ? 0 : errX - this.prevErrX;
      const dErrY = this.prevErrY === null ? 0 : errY - this.prevErrY;
      this.prevErrX = errX;
      this.prevErrY = errY;
      if (Math.abs(errX) < this.deadZone && Math.abs(errY) < this.deadZone) return [0, 0];
      let deltaPan = Math.trunc(this.kpPan * errX + this.kdPan * dErrX);
      let deltaTilt = Math.trunc(this.kpTilt * errY + this.kdTilt * dErrY);
      deltaPan = Math.max(-this.maxStepPan, Math.min(this.maxStepPan, deltaPan));
      deltaTilt = Math.max(-this.maxStepTilt, Math.min(this.maxStepTilt, deltaTilt));
      return [deltaPan, deltaTilt];
    }

    applyMove(deltaPan, deltaTilt) {
      const now = this.now();
      if (now - this.lastMoveTime < this.minMoveInterval) return;
      const newPan = Math.max(this.panMin, Math.min(this.panMax, this.currentPan + deltaPan));
      const newTilt = Math.max(this.tiltMin, Math.min(this.tiltMax, this.currentTilt + deltaTilt));
      if (newPan !== this.currentPan || newTilt !== this.currentTilt) {
        const tPan = Math.max(60, Math.min(250, Math.abs(newPan - this.currentPan) * 3));
        const tTilt = Math.max(60, Math.min(250, Math.abs(newTilt - this.currentTilt) * 3));
        this.sendPan(newPan, tPan);
        this.sendTilt(newTilt, tTilt);
        this.currentPan = newPan;
        this.currentTilt = newTilt;
        this.lastMoveTime = now;
      }
    }

    update(targetX, targetY) {
      this.addToHistory(targetX, targetY);
      const smoothed = this.getSmoothed();
      if (!smoothed) return;
      const [sx, sy] = smoothed;
      const [dPan, dTilt] = this.calculateMove(sx, sy);
      this.applyMove(dPan, dTilt);
    }

    returnToCenter() {
      this.clearHistory();
      this.sendPan(this.panMid, 600);
      this.sendTilt(this.tiltMid, 600);
      this.currentPan = this.panMid;
      this.currentTilt = this.tiltMid;
    }
  }

  window.GIMBAL_TRACKING = {
    COLOR_RANGES,
    makeMask,
    morph,
    findComponents,
    detectColor,
    faceDetectionsToCandidates,
    detectQr,
    mergeCandidates,
    TargetTracker,
    TrackingController,
  };
})();
