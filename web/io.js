/* Browser-side serial backend for the 2-DOF gimbal.
 *
 * Speaks the Feetech SCS protocol v1 directly over Web Serial (Chrome/Edge):
 *   FF FF ID LEN INST PARAM... CHECKSUM
 * Register map mirrors src/sc_servo.py.
 */
(function () {
  "use strict";

  const BAUDRATE = 1000000;
  const CMD_READ = 0x02;
  const CMD_WRITE = 0x03;

  const REG_TORQUE_ENABLE = 40;
  const REG_GOAL_POSITION = 42;
  const REG_GOAL_TIME = 44;
  const REG_PRESENT_POSITION = 56;
  const REG_PRESENT_VOLTAGE = 62;
  const REG_PRESENT_TEMPERATURE = 63;

  const PAN_ID = 1;
  const TILT_ID = 2;

  const LIKELY_VIDS = new Set([0x1a86]); // CH340 / CH343

  function checksum(bytes) {
    let sum = 0;
    for (let i = 0; i < bytes.length; i++) sum += bytes[i];
    return ~sum & 0xff;
  }

  function writePacket(id, reg, values) {
    const body = [id, values.length + 3, CMD_WRITE, reg, ...values];
    return Uint8Array.from([0xff, 0xff, ...body, checksum(body)]);
  }

  function readPacket(id, reg, length) {
    const body = [id, 4, CMD_READ, reg, length];
    return Uint8Array.from([0xff, 0xff, ...body, checksum(body)]);
  }

  function be16(value) {
    return [(value >> 8) & 0xff, value & 0xff];
  }

  function describePort(port, index) {
    const info = port.getInfo ? port.getInfo() : {};
    const vid = info.usbVendorId;
    const pid = info.usbProductId;
    const hex = (n) => (n === undefined ? "????" : n.toString(16).padStart(4, "0"));
    const name = `USB ${hex(vid)}:${hex(pid)} #${index + 1}`;
    const likely = vid !== undefined && LIKELY_VIDS.has(vid);
    return { name, label: likely ? `${name} ★` : name, likely };
  }

  class GimbalSerial {
    constructor() {
      this.port = null;
      this.reader = null;
      this.readerTask = null;
      this.rx = new Uint8Array(0);
      this.pending = new Map();
      this.writeChain = Promise.resolve();
    }

    get connected() {
      return !!this.port;
    }

    async open(port) {
      await port.open({
        baudRate: BAUDRATE,
        dataBits: 8,
        stopBits: 1,
        parity: "none",
        bufferSize: 4096,
      });
      this.port = port;
      this.rx = new Uint8Array(0);
      this.reader = port.readable.getReader();
      this.readerTask = this._readLoop(this.reader);
    }

    async _readLoop(reader) {
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value && value.length) this._handleChunk(value);
        }
      } catch (e) {
        // Port closed or stream errored; close() settles pending reads.
      } finally {
        try {
          reader.releaseLock();
        } catch (e) {
          /* already released */
        }
      }
    }

    async close() {
      const port = this.port;
      this.port = null;
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.resolve(null);
      }
      this.pending.clear();
      if (this.reader) {
        try {
          await this.reader.cancel();
        } catch (e) {
          /* ignore */
        }
      }
      if (this.readerTask) {
        try {
          await this.readerTask;
        } catch (e) {
          /* ignore */
        }
      }
      this.reader = null;
      this.readerTask = null;
      if (port) {
        try {
          await port.close();
        } catch (e) {
          /* ignore */
        }
      }
    }

    _handleChunk(chunk) {
      const merged = new Uint8Array(this.rx.length + chunk.length);
      merged.set(this.rx);
      merged.set(chunk, this.rx.length);
      this.rx = merged;

      let i = 0;
      while (i + 4 <= this.rx.length) {
        if (this.rx[i] !== 0xff || this.rx[i + 1] !== 0xff) {
          i++;
          continue;
        }
        const id = this.rx[i + 2];
        const length = this.rx[i + 3];
        const total = 4 + length;
        if (this.rx.length < i + total) break;
        const dataEnd = i + 4 + length - 1;
        const data = this.rx.slice(i + 4, dataEnd);
        const ck = this.rx[dataEnd];
        const body = this.rx.slice(i + 2, dataEnd);
        if (data.length >= 1 && checksum(body) === ck) {
          this._dispatch(id, data[0], data.slice(1));
          i += total;
        } else {
          i++;
        }
      }
      this.rx = this.rx.slice(i);
    }

    _dispatch(id, error, params) {
      const p = this.pending.get(id);
      if (!p) return;
      clearTimeout(p.timer);
      this.pending.delete(id);
      p.resolve({ id, error, params });
    }

    _write(bytes) {
      this.writeChain = this.writeChain
        .then(async () => {
          if (!this.port) return;
          const writer = this.port.writable.getWriter();
          try {
            await writer.write(bytes);
          } finally {
            writer.releaseLock();
          }
        })
        .catch((e) => {
          console.warn("serial write failed:", e);
        });
      return this.writeChain;
    }

    writeData(id, reg, values) {
      return this._write(writePacket(id, reg, values));
    }

    readData(id, reg, length, timeoutMs = 200) {
      if (!this.port) return Promise.resolve(null);
      const old = this.pending.get(id);
      if (old) {
        clearTimeout(old.timer);
        old.resolve(null);
      }
      return new Promise((resolve) => {
        const pending = {
          resolve,
          timer: setTimeout(() => {
            if (this.pending.get(id) === pending) this.pending.delete(id);
            resolve(null);
          }, timeoutMs),
        };
        this.pending.set(id, pending);
        this._write(readPacket(id, reg, length));
      });
    }

    enableTorque(id, on) {
      return this.writeData(id, REG_TORQUE_ENABLE, [on ? 1 : 0]);
    }

    setPosition(id, position, timeMs = null) {
      const pos = Math.max(0, Math.min(1023, Math.round(position)));
      const values = be16(pos);
      if (timeMs !== null && timeMs !== undefined) {
        values.push(...be16(Math.max(0, Math.min(65535, Math.round(timeMs)))));
      }
      return this.writeData(id, REG_GOAL_POSITION, values);
    }

    async readPosition(id) {
      const r = await this.readData(id, REG_PRESENT_POSITION, 2);
      if (r && r.params.length >= 2) return (r.params[0] << 8) | r.params[1];
      return null;
    }

    async readVoltage(id) {
      const r = await this.readData(id, REG_PRESENT_VOLTAGE, 1);
      if (r && r.params.length >= 1) return r.params[0] / 10;
      return null;
    }

    async readTemperature(id) {
      const r = await this.readData(id, REG_PRESENT_TEMPERATURE, 1);
      if (r && r.params.length >= 1) return r.params[0];
      return null;
    }
  }

  /* ---------------- local host app (HTTP) backend ----------------
   * host_app.py serves this page and exposes /api/* over HTTP, so the same
   * UI works locally in any browser without Web Serial. */

  async function detectBackend() {
    try {
      const r = await fetch("./api/health", { cache: "no-store" });
      if (r.ok) {
        const j = await r.json();
        if (j && j.ok) return "http";
      }
    } catch (e) {
      /* static hosting */
    }
    return typeof navigator !== "undefined" && navigator.serial ? "serial" : "none";
  }

  async function httpJson(url, payload) {
    const opts =
      payload === undefined
        ? { cache: "no-store" }
        : {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          };
    const r = await fetch(url, opts);
    let data = null;
    try {
      data = await r.json();
    } catch (e) {
      /* non-JSON error body */
    }
    if (!r.ok || (data && data.ok === false)) {
      throw new Error((data && data.error) || "HTTP " + r.status);
    }
    return data;
  }

  async function httpListPorts() {
    try {
      return await httpJson("./api/ports");
    } catch (e) {
      return { ports: [] };
    }
  }

  class HttpGimbalSerial {
    constructor() {
      this.portName = null;
      this.writeChain = Promise.resolve();
    }

    get connected() {
      return !!this.portName;
    }

    async open(portName) {
      await httpJson("./api/open", { port: portName });
      this.portName = portName;
    }

    async close() {
      try {
        await httpJson("./api/close", {});
      } finally {
        this.portName = null;
      }
    }

    _queue(payload) {
      this.writeChain = this.writeChain
        .then(() => httpJson("./api/write", payload))
        .catch((e) => console.warn("serial write failed:", e));
      return this.writeChain;
    }

    writeData(id, reg, values) {
      return this._queue({ id, reg, values });
    }

    async readData(id, reg, length) {
      if (!this.portName) return null;
      try {
        const r = await httpJson("./api/read", { id, reg, length });
        if (r && r.params) return { id, error: 0, params: r.params };
      } catch (e) {
        /* timeout or bridge error */
      }
      return null;
    }

    enableTorque(id, on) {
      return this.writeData(id, REG_TORQUE_ENABLE, [on ? 1 : 0]);
    }

    setPosition(id, position, timeMs = null) {
      const pos = Math.max(0, Math.min(1023, Math.round(position)));
      const values = be16(pos);
      if (timeMs !== null && timeMs !== undefined) {
        values.push(...be16(Math.max(0, Math.min(65535, Math.round(timeMs)))));
      }
      return this.writeData(id, REG_GOAL_POSITION, values);
    }

    async readPosition(id) {
      const r = await this.readData(id, REG_PRESENT_POSITION, 2);
      if (r && r.params.length >= 2) return (r.params[0] << 8) | r.params[1];
      return null;
    }

    async readVoltage(id) {
      const r = await this.readData(id, REG_PRESENT_VOLTAGE, 1);
      if (r && r.params.length >= 1) return r.params[0] / 10;
      return null;
    }

    async readTemperature(id) {
      const r = await this.readData(id, REG_PRESENT_TEMPERATURE, 1);
      if (r && r.params.length >= 1) return r.params[0];
      return null;
    }
  }

  window.GIMBAL_IO = {
    GimbalSerial,
    HttpGimbalSerial,
    detectBackend,
    httpListPorts,
    PAN_ID,
    TILT_ID,
    describePort,
    supportsSerial: () => !!navigator.serial,
    _protocol: {
      checksum,
      writePacket,
      readPacket,
      be16,
      REG_TORQUE_ENABLE,
      REG_GOAL_POSITION,
      REG_GOAL_TIME,
      REG_PRESENT_POSITION,
    },
  };
})();
