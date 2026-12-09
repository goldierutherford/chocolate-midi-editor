/* M-VAVE Chocolate (original) web settings editor.
 * Copyright (c) 2026 Yudai Kobayashi. MIT License (see LICENSE).
 *
 * The packet codec below follows Chocolate Studio
 * (https://github.com/matheus3301/chocolate-studio):
 *
 * MIT License
 *
 * Copyright (c) 2026 Matheus Monteiro and Chocolate Studio contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 * Packet format:
 * raw packet = 00 59 cmd len(3, LE) body checksum(~sum(body)), packed into SysEx as a
 * continuous LSB-first 7-bit stream.
 * Settings layout for the original Chocolate (FootCtrl_*) comes from cbix/mvave-chocolate-sysex
 * captures plus hardware tests; for the Chocolate Plus (FootCtrlPlus_*) from Chocolate Studio's
 * packages/chocolate-layout/MAPPING.md (see CLAUDE.md). */
(function () {
  "use strict";

  const CMD_IDENTIFY = 0x11;
  const CMD_WRITE = 0x22;
  const CMD_READ = 0x23;
  const FLASH_CONFIG = 4;
  const CHUNK = 1024;
  const SPECIAL = ["Channel Aftertouch", "Start", "Stop", "Continue", "Active Sensing", "Reset"];

  // Where each setting lives. The two models store the same kinds of settings at different places.
  const MODELS = {
    original: {
      name: "Chocolate",
      ident: /^FootCtrl_/,
      // The official app reads only the first 1858 bytes; the rest of flash 4 is not settings.
      length: 1858,
      mode: 0,
      channel: 1,
      trs: 12,
      exp: 10,
      swMsg: [2, 4, 6, 8],
      swHold: [3, 5, 7, 9],
      customMode: 7,
      expExtra: [],
      modes: {
        0: "Program Change A (Bank)",
        1: "Program Change B (Direct)",
        11: "Program Change C (CC)",
        7: "Custom",
        9: "Advanced Custom",
        6: "Manufacturer Control",
        3: "Keyboard A",
        4: "Keyboard B",
        5: "Multimedia Keyboard",
        10: "Custom Keyboard",
        8: "Video",
        2: "Touch Screen (Android)",
      },
      order: [0, 1, 11, 7, 9, 6, 3, 4, 5, 10, 8, 2],
    },
    plus: {
      name: "Chocolate Plus",
      ident: /^FootCtrlPlus_/,
      length: 23646,
      mode: 0,
      channel: 2,
      trs: 1,
      exp: 12,
      swMsg: [4, 6, 8, 10],
      swHold: null, // bytes 3/5/7/9: meaning not known, kept as read
      customMode: 2,
      expExtra: ["Select Preset", "Channel Aftertouch"],
      modes: {
        0: "Program Change A",
        1: "Program Change B",
        2: "Custom",
        3: "Advanced Custom",
        4: "Manufacturer Control",
        5: "Touch Screen (Android)",
        6: "Video",
        7: "Keyboard A",
        8: "Keyboard B",
        9: "Multimedia Keyboard",
        10: "Custom Keyboard",
        11: "Mix Key",
        12: "Speaker",
      },
      order: [0, 1, 2, 3, 4, 7, 8, 9, 10, 11, 6, 5, 12],
    },
  };
  let M = MODELS.original;

  // Addresses this editor changes
  function editable() {
    return [M.mode, M.channel, M.trs, M.exp].concat(M.swMsg, M.swHold || []);
  }

  const $ = (s) => {
    return document.querySelector(s);
  };
  let midi = null;
  let input = null;
  let output = null;
  let pending = null;
  let ident = "";
  let device = null; // settings as stored on the device
  let draft = null; // settings as edited on screen
  let busy = false;

  // ---- packet codec ----
  function pack(raw) {
    const out = [0xf0];
    let acc = 0;
    let bits = 0;
    for (const b of raw) {
      acc |= b << bits;
      bits += 8;
      while (bits >= 7) {
        out.push(acc & 0x7f);
        acc >>>= 7;
        bits -= 7;
      }
    }
    if (bits) {
      out.push(acc);
    }
    out.push(0xf7);
    return out;
  }

  function unpack(frame) {
    const raw = [];
    let acc = 0;
    let bits = 0;
    for (let i = 1; i < frame.length - 1; i++) {
      acc |= frame[i] << bits;
      bits += 7;
      if (bits >= 8) {
        raw.push(acc & 0xff);
        acc >>>= 8;
        bits -= 8;
      }
    }
    return raw;
  }

  function encodePacket(cmd, body) {
    let sum = 0;
    body.forEach((b) => {
      sum = (sum + b) & 0xff;
    });
    const n = body.length;
    return pack([0x00, 0x59, cmd, n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff].concat(body, [~sum & 0xff]));
  }

  function decodePacket(frame) {
    const raw = unpack(frame);
    if (raw.length < 7 || raw[0] !== 0x00 || raw[1] !== 0x59) {
      return null;
    }
    const n = raw[3] | (raw[4] << 8) | (raw[5] << 16);
    if (raw.length !== n + 7) {
      return null;
    }
    let sum = 0;
    for (let i = 6; i < raw.length; i++) {
      sum = (sum + raw[i]) & 0xff;
    }
    if (sum !== 0xff) {
      return null;
    }
    return { cmd: raw[2], body: raw.slice(6, raw.length - 1) };
  }

  function flashBody(address, length) {
    return [
      FLASH_CONFIG,
      address & 0xff,
      (address >> 8) & 0xff,
      (address >> 16) & 0xff,
      (address >>> 24) & 0xff,
      length & 0xff,
      (length >> 8) & 0xff,
      (length >> 16) & 0xff,
    ];
  }

  // ---- log / messages ----
  function hex(bytes, max) {
    const arr = Array.from(bytes);
    const s = arr
      .slice(0, max || arr.length)
      .map((b) => {
        return b.toString(16).padStart(2, "0");
      })
      .join(" ");
    return max && arr.length > max ? s + " … (" + arr.length + " bytes)" : s;
  }
  function log(kind, text) {
    const el = $("#log");
    const line = document.createElement("div");
    line.className = "log-" + kind;
    line.textContent = new Date().toLocaleTimeString() + "  " + kind.toUpperCase() + "  " + text;
    el.appendChild(line);
    if (el.children.length > 400) {
      el.removeChild(el.firstChild);
    }
    el.scrollTop = el.scrollHeight;
  }
  let toastTimer = 0;
  function toast(text, isError) {
    const el = $("#toast");
    el.textContent = text;
    el.classList.toggle("err", !!isError);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, isError ? 8000 : 3000);
  }
  function hideToast() {
    clearTimeout(toastTimer);
    $("#toast").hidden = true;
  }
  function pill(text, on) {
    const el = $("#pill");
    el.textContent = text;
    el.classList.toggle("on", !!on);
  }

  // ---- transport ----
  function onMessage(ev) {
    const d = ev.data;
    if (!d || !d.length) {
      return;
    }
    if (d[0] !== 0xf0) {
      log("rx", hex(d, 24));
      showPress(d);
      return;
    }
    const pkt = decodePacket(d);
    log("rx", hex(d, 24) + (pkt ? "  → cmd 0x" + pkt.cmd.toString(16) + ", " + pkt.body.length + " bytes" : "  → not a Chocolate packet"));
    if (pkt && pending && pending.match(pkt)) {
      const p = pending;
      pending = null;
      clearTimeout(p.timer);
      p.resolve(pkt);
    }
  }

  function exchange(cmd, body, match, timeoutMs) {
    if (!input || !output) {
      return Promise.reject(new Error("Pedal not found"));
    }
    if (pending) {
      return Promise.reject(new Error("Busy"));
    }
    return new Promise((resolve, reject) => {
      pending = {
        match,
        resolve,
        timer: setTimeout(() => {
          pending = null;
          reject(new Error("No reply from the pedal"));
        }, timeoutMs || 2000),
      };
      const msg = encodePacket(cmd, body);
      log("tx", hex(msg, 24));
      try {
        output.send(msg);
      }
      catch (e) {
        clearTimeout(pending.timer);
        pending = null;
        reject(e);
      }
    });
  }

  async function identify() {
    const pkt = await exchange(CMD_IDENTIFY, [], (p) => {
      return p.cmd === CMD_IDENTIFY;
    });
    ident = pkt.body
      .map((b) => {
        return b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : " ";
      })
      .join("")
      .trim();
    $("#devInfo").textContent = "Identify: " + ident + "  |  " + hex(pkt.body);
    return ident;
  }

  async function readRange(addr, n) {
    const pkt = await exchange(CMD_READ, flashBody(addr, n), (p) => {
      if (p.cmd !== CMD_READ || p.body.length < 8) {
        return false;
      }
      const a = (p.body[1] | (p.body[2] << 8) | (p.body[3] << 16) | (p.body[4] << 24)) >>> 0;
      return a === addr && p.body.length === n + 8;
    });
    return pkt.body.slice(8);
  }

  async function readSettings() {
    const data = new Uint8Array(M.length);
    for (let addr = 0; addr < M.length; addr += CHUNK) {
      pill("Reading… " + Math.round((addr * 100) / M.length) + "%");
      const n = Math.min(CHUNK, M.length - addr);
      data.set(await readRange(addr, n), addr);
    }
    return data;
  }

  // Write bytes inside the settings area only, then read them back to confirm.
  async function writeBytes(addr, values) {
    if (addr < 0 || addr + values.length > M.length) {
      throw new Error("Refusing to write outside the settings area");
    }
    values.forEach((v) => {
      if (!(Number.isInteger(v) && v >= 0 && v <= 255)) {
        throw new Error("Invalid value " + v);
      }
    });
    const ack = await exchange(
      CMD_WRITE,
      flashBody(addr, values.length).concat(values),
      (p) => {
        return p.cmd === 0x00;
      },
      5000
    );
    if (ack.body.length !== 1 || ack.body[0] !== 0) {
      throw new Error("Write failed");
    }
    const back = await readRange(addr, values.length);
    if (
      !back.every((b, i) => {
        return b === values[i];
      })
    ) {
      throw new Error("Write failed");
    }
    device.set(values, addr);
  }

  // ---- connect ----
  function guess(name) {
    return /chocolate|footctrl|usb-midi|m-vave|sinco/i.test(name || "");
  }
  function fillPorts() {
    const fill = (sel, map) => {
      const prev = sel.value;
      sel.innerHTML = "";
      let pick = "";
      map.forEach((p) => {
        if (p.state === "disconnected") {
          return;
        }
        sel.add(new Option(p.name, p.id));
        if (!pick && guess(p.name)) {
          pick = p.id;
        }
      });
      const prevOk = prev && map.get(prev) && map.get(prev).state !== "disconnected";
      sel.value = prevOk ? prev : pick;
    };
    fill($("#inSel"), midi.inputs);
    fill($("#outSel"), midi.outputs);
    bindPorts();
  }
  function bindPorts() {
    if (input) {
      input.onmidimessage = null;
    }
    input = midi.inputs.get($("#inSel").value) || null;
    output = midi.outputs.get($("#outSel").value) || null;
    if (input) {
      input.onmidimessage = onMessage;
    }
  }

  let connected = false;
  let portTimer = 0;

  // Plugging or unplugging the pedal: read it automatically when it appears
  function onPortsChanged() {
    clearTimeout(portTimer);
    portTimer = setTimeout(() => {
      fillPorts();
      if (!input || !output) {
        if (connected) {
          connected = false;
          toast("Pedal unplugged");
        }
        pill("Plug in the pedal");
        return;
      }
      if (connected || busy) {
        return;
      }
      if (draft && dirtyAddrs().length) {
        // Keep the user's unsaved edits instead of reloading over them
        connected = true;
        pill(M.name, true);
        hideToast();
        return;
      }
      guarded(load);
    }, 400);
  }

  async function connect() {
    if (!navigator.requestMIDIAccess) {
      pill("Use Chrome or Edge");
      return;
    }
    if (!midi) {
      pill("Waiting for permission…");
      try {
        midi = await navigator.requestMIDIAccess({ sysex: true });
      }
      catch (e) {
        pill("Not connected");
        toast("Allow MIDI in the address bar", true);
        return;
      }
      midi.onstatechange = onPortsChanged;
    }
    fillPorts();
    if (!input || !output) {
      pill("Plug in the pedal");
      return;
    }
    await load();
  }

  async function load() {
    pill("Reading…");
    await identify();
    const model = Object.values(MODELS).find((m) => {
      return m.ident.test(ident);
    });
    if (!model) {
      pill("Not supported: " + (ident || "unknown device"));
      return;
    }
    M = model;
    setModel();
    device = await readSettings();
    draft = new Uint8Array(device);
    connected = true;
    pill(M.name, true);
    hideToast();
    $("#editor").classList.remove("locked");
    document.querySelectorAll("#editor select").forEach((el) => {
      el.disabled = false;
    });
    $("#backup").disabled = false;
    $("#restoreBtn").classList.remove("off");
    $("#reload").disabled = false;
    $("#connect").textContent = "Reconnect";
    render();
  }

  // ---- editor ----
  // CC numbers are picked from a list so the editor works with the mouse alone
  function fillCc(sel) {
    for (let n = 0; n < 128; n++) {
      sel.add(new Option(String(n), n));
    }
  }

  function buildSwitches() {
    document.querySelectorAll(".sw[data-i]").forEach((el) => {
      const i = Number(el.dataset.i);
      el.innerHTML =
        '<div class="sw-head"><span class="sw-letter">' +
        "ABCD"[i] +
        '</span><span class="led"></span></div>' +
        '<select class="kind"></select>' +
        '<div class="row"><span>CC</span><select class="cc"></select></div>' +
        '<div class="seg"><button data-v="0">Momentary</button><button data-v="1">Latching</button></div>';
      const kind = el.querySelector(".kind");
      kind.add(new Option("Control Change", "cc"));
      SPECIAL.forEach((s, k) => {
        kind.add(new Option(s, String(128 + k)));
      });
      kind.addEventListener("change", () => {
        const a = M.swMsg[i];
        if (kind.value === "cc") {
          draft[a] = device[a] < 128 ? device[a] : 0;
        }
        else {
          draft[a] = Number(kind.value);
        }
        render();
      });
      fillCc(el.querySelector(".cc"));
      el.querySelector(".cc").addEventListener("change", (e) => {
        const v = Math.round(Number(e.target.value));
        if (v >= 0 && v <= 127) {
          draft[M.swMsg[i]] = v;
          renderDirty();
          markChanged();
        }
      });
      el.querySelector(".seg").addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (b) {
          draft[M.swHold[i]] = Number(b.dataset.v);
          render();
        }
      });
    });
  }

  // Mode is what most people change: it sits at the top. MIDI modes first, then the computer-key modes.
  // Descriptions in brackets only for modes checked on the pedal (see CLAUDE.md).
  function setModel() {
    const mode = $("#fMode");
    mode.innerHTML = "";
    M.order.forEach((v) => {
      mode.add(new Option(M.modes[v], v));
    });
    const exp = $("#fExp");
    exp.innerHTML = "";
    fillCc(exp);
    M.expExtra.forEach((name, k) => {
      exp.add(new Option(name, 128 + k));
    });
    document.querySelectorAll(".sw .seg").forEach((el) => {
      el.hidden = !M.swHold;
    });
  }

  function buildGeneral() {
    setModel();
    const mode = $("#fMode");
    mode.addEventListener("change", () => {
      if (draft) {
        draft[M.mode] = Number(mode.value);
        render();
      }
    });
    const ch = $("#fCh");
    for (let c = 0; c < 16; c++) {
      ch.add(new Option(String(c + 1), c));
    }
    const bind = (el, key, ev) => {
      el.addEventListener(ev, () => {
        const v = Math.round(Number(el.value));
        if (v >= 0 && v <= 255) {
          draft[M[key]] = v;
          renderDirty();
          markChanged();
        }
      });
    };
    bind(ch, "channel", "change");
    bind($("#fTrs"), "trs", "change");
    bind($("#fExp"), "exp", "change");
  }

  // Switch and expression settings only matter in Custom mode: grey them out otherwise
  function renderModeState() {
    const custom = draft[M.mode] === M.customMode;
    $(".pedal").classList.toggle("inactive", !custom);
    document.querySelectorAll(".pedal select, .pedal input, .pedal button").forEach((el) => {
      el.disabled = !custom || (el.classList.contains("cc") && draft[M.swMsg[Number(el.closest(".sw").dataset.i)]] >= 128);
    });
  }

  function render() {
    if (!draft) {
      return;
    }
    document.querySelectorAll(".sw[data-i]").forEach((el) => {
      const i = Number(el.dataset.i);
      const v = draft[M.swMsg[i]];
      const kind = el.querySelector(".kind");
      const cc = el.querySelector(".cc");
      kind.value = v < 128 ? "cc" : String(v);
      if (!kind.value) {
        kind.value = "cc";
      }
      cc.value = v < 128 ? v : 0;
      cc.disabled = v >= 128;
      el.querySelector(".row").style.visibility = v < 128 ? "visible" : "hidden";
      el.querySelectorAll(".seg button").forEach((b) => {
        b.classList.toggle("on", !!M.swHold && Number(b.dataset.v) === (draft[M.swHold[i]] ? 1 : 0));
      });
    });
    $("#fMode").value = draft[M.mode];
    $("#fCh").value = draft[M.channel];
    $("#fTrs").value = draft[M.trs] ? 1 : 0;
    $("#fExp").value = draft[M.exp];
    renderDirty();
    markChanged();
    renderModeState();
  }


  function dirtyAddrs() {
    return editable().filter((a) => {
      return draft[a] !== device[a];
    });
  }

  function renderDirty() {
    const n = dirtyAddrs().length;
    $("#savebar").hidden = n === 0;
    $("#dirtyText").textContent = n === 1 ? "1 unsaved change" : n + " unsaved changes";
  }

  function markChanged() {
    document.querySelectorAll(".sw[data-i]").forEach((el) => {
      const i = Number(el.dataset.i);
      const a = M.swMsg[i];
      el.querySelector(".kind").classList.toggle("changed", draft[a] !== device[a]);
      el.querySelector(".cc").classList.toggle("changed", draft[a] !== device[a] && draft[a] < 128);
      el.querySelector(".seg").classList.toggle("changed", !!M.swHold && draft[M.swHold[i]] !== device[M.swHold[i]]);
    });
    [
      ["#fMode", M.mode],
      ["#fCh", M.channel],
      ["#fTrs", M.trs],
      ["#fExp", M.exp],
    ].forEach((x) => {
      $(x[0]).classList.toggle("changed", draft[x[1]] !== device[x[1]]);
    });
  }

  async function guarded(fn) {
    if (busy) {
      return;
    }
    busy = true;
    document.body.classList.add("busy");
    $("#apply").disabled = true;
    try {
      await fn();
    }
    catch (e) {
      toast(e.message, true);
      log("err", e.message);
      if (!connected) {
        pill("Not connected");
      }
    }
    busy = false;
    document.body.classList.remove("busy");
    $("#apply").disabled = false;
  }

  async function writeAll(want, label) {
    const addrs = Object.keys(want)
      .map(Number)
      .filter((a) => {
        return device[a] !== want[a];
      })
      .sort((a, b) => {
        return a - b;
      });
    if (!addrs.length) {
      toast("No changes");
      return;
    }
    const runs = [];
    addrs.forEach((a) => {
      const last = runs[runs.length - 1];
      if (last && a === last.addr + last.values.length && last.values.length < 256) {
        last.values.push(want[a]);
      }
      else {
        runs.push({ addr: a, values: [want[a]] });
      }
    });
    for (let k = 0; k < runs.length; k++) {
      $("#dirtyText").textContent = label + " " + (k + 1) + " of " + runs.length + "…";
      await writeBytes(runs[k].addr, runs[k].values);
    }
    draft = new Uint8Array(device);
    render();
    toast("Saved");
  }

  function applyDraft() {
    const want = {};
    dirtyAddrs().forEach((a) => {
      want[a] = draft[a];
    });
    return writeAll(want, "Writing");
  }

  async function restoreBackup(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    // The original's backups may be longer than its settings; the Plus image has one exact size
    if (M === MODELS.plus ? bytes.length !== M.length : bytes.length < M.length || bytes.length === MODELS.plus.length) {
      throw new Error("Not a " + M.name + " backup");
    }
    const want = {};
    for (let a = 0; a < M.length; a++) {
      want[a] = bytes[a];
    }
    await writeAll(want, "Restoring");
  }

  function downloadBackup() {
    const blob = new Blob([device], { type: "application/octet-stream" });
    const a = document.createElement("a");
    const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
    a.href = URL.createObjectURL(blob);
    a.download = (M === MODELS.plus ? "chocolate-plus-backup-" : "chocolate-backup-") + stamp + ".bin";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
    }, 5000);
    toast("Backup saved");
  }

  // Light up the switch whose CC the pedal just sent
  function showPress(d) {
    if (!device || (d[0] & 0xf0) !== 0xb0 || d.length < 3) {
      return;
    }
    for (let i = 0; i < 4; i++) {
      if (device[M.swMsg[i]] === d[1]) {
        const el = document.querySelector('.sw[data-i="' + i + '"]');
        el.classList.toggle("hit", d[2] > 0);
        if (d[2] > 0 && !(M.swHold && device[M.swHold[i]])) {
          clearTimeout(el._t);
          el._t = setTimeout(() => {
            el.classList.remove("hit");
          }, 1500);
        }
      }
    }
  }

  // ---- wiring ----
  buildSwitches();
  buildGeneral();
  // Show the editor before connecting so people can see what it does, but locked
  document.querySelectorAll("#editor select, #editor button").forEach((el) => {
    el.disabled = true;
  });
  $("#connect").addEventListener("click", () => {
    guarded(connect);
  });
  $("#reload").addEventListener("click", () => {
    guarded(load);
  });
  $("#inSel").addEventListener("change", bindPorts);
  $("#outSel").addEventListener("change", bindPorts);
  $("#apply").addEventListener("click", () => {
    guarded(applyDraft);
  });
  $("#discard").addEventListener("click", () => {
    draft = new Uint8Array(device);
    render();
  });
  $("#backup").addEventListener("click", downloadBackup);
  $("#restoreFile").addEventListener("change", (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (f) {
      guarded(() => {
        return restoreBackup(f);
      });
    }
  });
  $("#aboutBtn").addEventListener("click", () => {
    $("#about").hidden = false;
  });
  $("#about").addEventListener("click", (e) => {
    if (e.target.id === "about" || e.target.id === "aboutClose") {
      $("#about").hidden = true;
    }
  });
  $("#clearLog").addEventListener("click", () => {
    $("#log").innerHTML = "";
  });
  window.addEventListener("beforeunload", (e) => {
    if (draft && dirtyAddrs().length) {
      e.preventDefault();
    }
  });

  // Try to connect on open. Chrome asks for MIDI permission here if it hasn't been given yet.
  guarded(connect);

  // Exposed for debugging from the console
  window.Choco = { pack, unpack, encodePacket, decodePacket, readRange, writeBytes };
})();
