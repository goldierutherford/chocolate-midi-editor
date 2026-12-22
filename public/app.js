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
 * captures plus hardware tests, its Advanced Custom layout from fauconnier-n/chocolate-editor's
 * docs/PROTOCOL.md (measured on a FootCtrl_030); for the Chocolate Plus (FootCtrlPlus_*) from Chocolate Studio's
 * packages/chocolate-layout/MAPPING.md (see CLAUDE.md). */
(function () {
  "use strict";

  const CMD_IDENTIFY = 0x11;
  const CMD_WRITE = 0x22;
  const CMD_READ = 0x23;
  const FLASH_CONFIG = 4;
  const SPECIAL = ["Channel Aftertouch", "Start", "Stop", "Continue", "Active Sensing", "Reset"];

  // Where each setting lives. The two models store the same kinds of settings at different places.
  const MODELS = {
    original: {
      name: "Chocolate",
      ident: /^FootCtrl_/,
      // The official app reads only the first 1858 bytes; the rest of flash 4 is not settings.
      length: 1858,
      // Reading more than 1000 bytes at once blanks the original's settings (firmware 030)
      chunk: 256,
      writeMax: 128,
      // Advanced Custom: per switch a trigger byte, then banks A and B of 16 five-byte messages.
      // A fifth block is the expression pedal; Custom MIDI Codes are kept apart from 818.
      adv: {
        mode: 9,
        base: 13,
        stride: 161,
        groups: 1,
        pedal: true,
        raw: (at, s, b) => {
          return (b ? 1330 : 818) + 128 * s;
        },
        end: 1842,
      },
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
      chunk: 1024,
      writeMax: 256,
      // Advanced Custom: 8 groups of 4 switches, each with its Custom MIDI Codes after the banks
      adv: {
        mode: 3,
        base: 93,
        stride: 417,
        groups: 8,
        pedal: false,
        raw: (at, s, b) => {
          return at + 161 + 128 * b;
        },
        end: 93 + 32 * 417,
        countAt: 23639, // number of groups C+D (next) / A+B (previous) step through, minus 1
      },
      mode: 0,
      channel: 2,
      trs: 1,
      exp: 12,
      swMsg: [4, 6, 8, 10],
      swHold: [3, 5, 7, 9], // 0 momentary / 1 toggle (checked on a FootCtrlPlus_012)
      customMode: 2,
      // Program Change A / B: number of groups C+D and A+B step through, minus 1 (at most 32 groups)
      pcCountAt: { 0: 23637, 1: 23638 },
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
  // What the switches send in modes that cannot be edited (checked on the devices).
  // sw: [type, detail(i)] for A-D; more: [title, line, detail] for switch pairs.
  const PREV = ["A+B", "Previous Group", "CC 2 value 5"];
  const NEXT = ["C+D", "Next Group", "CC 3 value 5"];
  const PC_SEQ = { sw: ["Program Change", (i) => { return i + ", " + (i + 4) + ", " + (i + 8) + " …"; }] };
  const CC_SEQ = { sw: ["Control Change", (i) => { return "CC " + i + ", " + (i + 4) + ", " + (i + 8) + " …"; }] };
  MODELS.original.fixed = {
    0: { sw: PC_SEQ.sw, more: [NEXT] },
    1: { sw: PC_SEQ.sw, more: [NEXT] },
    11: { sw: CC_SEQ.sw, more: [["C+D", "Next Group", ""]] },
  };
  MODELS.plus.fixed = {
    0: { sw: PC_SEQ.sw, more: [PREV, NEXT] },
    1: { sw: CC_SEQ.sw, more: [PREV, NEXT] },
    4: { sw: ["Control Change", (i) => { return "CC " + (20 + i); }], more: [["A+B", "Control Change", "CC 24"], ["C+D", "Control Change", "CC 25"]] },
  };
  let M = MODELS.original;

  // Addresses this editor changes
  function editable() {
    const a = [M.mode, M.channel, M.trs, M.exp].concat(M.swMsg, M.swHold || []);
    if (M.adv) {
      for (let k = M.adv.base; k < M.adv.end; k++) {
        a.push(k);
      }
      if (M.adv.countAt) {
        a.push(M.adv.countAt);
      }
    }
    if (M.pcCountAt) {
      a.push(...Object.values(M.pcCountAt));
    }
    return a;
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
    for (let addr = 0; addr < M.length; addr += M.chunk) {
      pill("Reading… " + Math.round((addr * 100) / M.length) + "%");
      const n = Math.min(M.chunk, M.length - addr);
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

  // Let go of the ports so other apps (a DAW, the maker's editor) can use the pedal
  function disconnect() {
    if (busy) {
      return;
    }
    if (draft && dirtyAddrs().length) {
      toast("Save or discard first", true);
      return;
    }
    if (midi) {
      midi.onstatechange = null;
    }
    if (input) {
      input.onmidimessage = null;
      input.close?.();
    }
    if (output) {
      output.close?.();
    }
    midi = null;
    input = null;
    output = null;
    connected = false;
    device = null;
    draft = null;
    pendingImport = null;
    $("#exportModal").hidden = true;
    $("#importModal").hidden = true;
    $("#editor").classList.add("locked");
    document.querySelectorAll("#editor select, #editor button").forEach((el) => {
      el.disabled = true;
    });
    $("#importBanksBtn").classList.add("off");
    $("#importBanksFile").disabled = true;
    $("#backup").disabled = true;
    $("#restoreBtn").classList.add("off");
    $("#reload").disabled = true;
    $("#saveBtns").hidden = true;
    $("#connect").textContent = "Connect";
    $("#connect").classList.replace("ghost", "primary");
    pill("Not connected");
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
    // The pedal can read as blank until it is switched off and on; a write then makes that permanent
    if (device.filter((b) => b !== 0).length < 4) {
      device = null;
      draft = null;
      pill("Turn the pedal off and on");
      return;
    }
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
    $("#connect").textContent = "Disconnect";
    $("#connect").classList.replace("primary", "ghost");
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
    advGroup = 0;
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
    const pc = $("#pcCount");
    for (let g = 0; g < 32; g++) {
      pc.add(new Option(String(g + 1), g));
    }
    pc.addEventListener("change", () => {
      const at = M.pcCountAt && M.pcCountAt[draft[M.mode]];
      if (draft && at) {
        draft[at] = Number(pc.value);
        renderDirty();
        markChanged();
      }
    });
    bind(ch, "channel", "change");
    bind($("#fTrs"), "trs", "change");
    bind($("#fExp"), "exp", "change");
  }

  // Show only the switch settings of the chosen mode
  function renderModeState() {
    const mode = draft[M.mode];
    const adv = !!M.adv && mode === M.adv.mode;
    const custom = mode === M.customMode;
    const fixed = (M.fixed || {})[mode];
    $("#customBox").hidden = !custom;
    $("#advBox").hidden = !adv;
    $("#fixedBox").hidden = !fixed;
    // In Advanced Custom the pedal is set in its own card
    $("#expCard").hidden = adv && M.adv.pedal;
    document.querySelectorAll("#customSw select, #customSw button").forEach((el) => {
      el.disabled = el.classList.contains("cc") && draft[M.swMsg[Number(el.closest(".sw").dataset.i)]] >= 128;
    });
    if (fixed) {
      const card = (title, line, detail) => {
        return '<div class="sw ro"><div class="sw-head"><span class="sw-letter">' + title + '</span></div><div class="ro-line">' + line + '</div><div class="ro-detail">' + detail + "</div></div>";
      };
      $("#fixedSw").innerHTML = [0, 1, 2, 3]
        .map((i) => {
          return card("ABCD"[i], fixed.sw[0], fixed.sw[1](i));
        })
        .join("");
      const groups = $("#pcGroups");
      const more = $("#fixedMore");
      more.innerHTML = (fixed.more || [])
        .map((m) => {
          return card(m[0], m[1], m[2]);
        })
        .join("");
      more.appendChild(groups);
    }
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
    const pcAt = M.pcCountAt && M.pcCountAt[draft[M.mode]];
    $("#pcGroups").hidden = !pcAt;
    if (pcAt) {
      $("#pcCount").value = Math.min(draft[pcAt], 31);
    }
    $("#fCh").value = draft[M.channel];
    $("#fTrs").value = draft[M.trs] ? 1 : 0;
    $("#fExp").value = draft[M.exp];
    renderAdv();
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
    $("#saveBtns").hidden = false;
    $("#apply").disabled = busy || n === 0;
    $("#discard").disabled = n === 0;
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
    const pcAt = M.pcCountAt && M.pcCountAt[draft[M.mode]];
    $("#pcCount").classList.toggle("changed", !!pcAt && draft[pcAt] !== device[pcAt]);
  }

  async function guarded(fn) {
    if (busy) {
      return;
    }
    busy = true;
    document.body.classList.add("busy");
    $("#connect").disabled = true;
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
      else {
        pill(M.name, true);
      }
    }
    busy = false;
    document.body.classList.remove("busy");
    $("#connect").disabled = false;
    if (draft) {
      renderDirty();
    }
  }

  // The "in use" byte of an Advanced Custom message slot
  function inUseByte(a) {
    if (!M.adv || a < M.adv.base || a >= M.adv.base + (M.adv.groups * 4 + (M.adv.pedal ? 1 : 0)) * M.adv.stride) {
      return false;
    }
    const rel = (a - M.adv.base) % M.adv.stride;
    return rel >= 1 && rel < 161 && (rel - 1) % 5 === 0;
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
    // The Plus refuses writes into a message slot that is not in use: mark slots in use first,
    // and free them last
    const phase = (a) => {
      if (!inUseByte(a)) {
        return 1;
      }
      return want[a] ? 0 : 2;
    };
    addrs.sort((a, b) => {
      return phase(a) - phase(b) || a - b;
    });
    const runs = [];
    addrs.forEach((a) => {
      const last = runs[runs.length - 1];
      if (last && a === last.addr + last.values.length && last.values.length < M.writeMax && phase(a) === phase(last.addr)) {
        last.values.push(want[a]);
      }
      else {
        runs.push({ addr: a, values: [want[a]] });
      }
    });
    for (let k = 0; k < runs.length; k++) {
      pill(label + " " + (k + 1) + " of " + runs.length + "…");
      await writeBytes(runs[k].addr, runs[k].values);
    }
    pill(M.name, true);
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

  // ---- Advanced Custom ----
  // Trigger names as in M-VAVE's instructions; the labels say what each bank is sent on
  const TRIGGERS = [
    { name: "Single Tap", banks: ["Press"] },
    { name: "Single Step (Two Banks)", banks: ["1st press", "2nd press"] },
    { name: "Press / Release", banks: ["Press", "Release"] },
    { name: "Long Press", banks: ["Hold"] },
    { name: "Step Short / Step Long", banks: ["Short", "Long"] },
  ];
  const TYPES = [
    { name: "Program Change", d1: "Program" },
    { name: "Control Change", d1: "CC", d2: "Value" },
    { name: "Note On", d1: "Note", d2: "Velocity" },
    { name: "Note Off", d1: "Note", d2: "Velocity" },
  ];
  const RAW = 4;
  const PEDAL = 4; // the original's fifth block: the expression pedal
  let advGroup = 0; // group shown on the Plus; only for editing, never written
  let copiedSwitch = null;
  let copiedBank = null;
  let pendingImport = null;

  function swAtGroup(g, s) {
    return M.adv.base + (g * 4 + s) * M.adv.stride;
  }
  function msgAtGroup(g, s, b, k) {
    return swAtGroup(g, s) + 1 + 80 * b + 5 * k;
  }
  function rawAtGroup(g, s, b) {
    return M.adv.raw(swAtGroup(g, s), s, b);
  }

  function readSwitchData(g, s) {
    const banks = [0, 1].map((b) => {
      const list = [];
      for (let k = 0; k < 16; k++) {
        const a = msgAtGroup(g, s, b, k);
        if (draft[a]) {
          list.push(Array.from(draft.slice(a, a + 5)));
        }
      }
      const ra = rawAtGroup(g, s, b);
      const raw = Array.from(draft.slice(ra + 1, ra + 1 + Math.min(draft[ra], 127)));
      return { msgs: list, raw };
    });
    return { trig: draft[swAtGroup(g, s)], banks };
  }

  function writeSwitchData(g, s, data) {
    draft[swAtGroup(g, s)] = data.trig;
    [0, 1].forEach((b) => {
      const bank = data.banks[b] || { msgs: [], raw: [] };
      for (let k = 0; k < 16; k++) {
        const a = msgAtGroup(g, s, b, k);
        if (k < bank.msgs.length) {
          draft.set(bank.msgs[k], a);
        }
        else {
          draft[a] = 0;
        }
      }
      const ra = rawAtGroup(g, s, b);
      draft.fill(0, ra, ra + 128);
      draft[ra] = bank.raw.length;
      draft.set(bank.raw, ra + 1);
    });
  }

  function readBankData(g) {
    return [0, 1, 2, 3].map((s) => readSwitchData(g, s));
  }

  function writeBankData(g, switches) {
    switches.forEach((sw, s) => {
      if (s < 4) {
        writeSwitchData(g, s, sw);
      }
    });
  }

  function exportBanksJson(groupIndices) {
    const banks = {};
    groupIndices.forEach((g) => {
      banks[String(g + 1)] = readBankData(g);
    });
    const payload = {
      format: "chocolate-adv-banks-v1",
      model: M.name,
      exportedAt: new Date().toISOString(),
      banks,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    const tag = groupIndices.length === M.adv.groups
      ? "all-banks"
      : "banks-" + groupIndices.map((g) => g + 1).join("-");
    a.href = URL.createObjectURL(blob);
    a.download = "chocolate-" + tag + ".json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast("Exported " + groupIndices.length + (groupIndices.length === 1 ? " bank" : " banks"));
  }

  async function importBanksJson(file) {
    const parsed = JSON.parse(await file.text());
    if (!parsed || parsed.format !== "chocolate-adv-banks-v1" || !parsed.banks) {
      throw new Error("Invalid bank export file");
    }
    const validKeys = Object.keys(parsed.banks).filter((k) => Array.isArray(parsed.banks[k]));
    if (!validKeys.length) {
      throw new Error("No compatible banks found in file");
    }
    if (validKeys.length === 1) {
      pendingImport = { origKey: validKeys[0], switches: parsed.banks[validKeys[0]] };
      $("#importOrigLabel").textContent = "Group " + validKeys[0];
      $("#importTarget").value = String(advGroup);
      $("#importModal").hidden = false;
      return;
    }
    let count = 0;
    validKeys.forEach((k) => {
      const g = Number(k) - 1;
      if (Number.isInteger(g) && g >= 0 && g < M.adv.groups) {
        writeBankData(g, parsed.banks[k]);
        count++;
      }
    });
    if (!count) {
      throw new Error("No compatible banks found in file");
    }
    render();
    toast("Imported " + count + " banks (click Save to write)");
  }

  function swAt(s) {
    return M.adv.base + (advGroup * 4 + s) * M.adv.stride;
  }
  function msgAt(s, b, k) {
    return swAt(s) + 1 + 80 * b + 5 * k;
  }
  // A Custom MIDI Code: its length, then up to 127 bytes
  function rawAt(s, b) {
    return M.adv.raw(swAt(s), s, b);
  }
  // Messages in use, in slot order
  function msgs(s, b) {
    const out = [];
    for (let k = 0; k < 16; k++) {
      const a = msgAt(s, b, k);
      if (draft[a]) {
        out.push(Array.from(draft.slice(a, a + 5)));
      }
    }
    return out;
  }
  // Store the list from slot 0 on; free slots only lose their "in use" flag
  function setMsgs(s, b, list) {
    for (let k = 0; k < 16; k++) {
      const a = msgAt(s, b, k);
      if (k < list.length) {
        draft.set(list[k], a);
      }
      else {
        draft[a] = 0;
      }
    }
  }
  function rawBytes(s, b) {
    const a = rawAt(s, b);
    return Array.from(draft.slice(a + 1, a + 1 + Math.min(draft[a], 127)));
  }
  function setRaw(s, b, bytes) {
    const a = rawAt(s, b);
    draft.fill(0, a, a + 128);
    draft[a] = bytes.length;
    draft.set(bytes, a + 1);
  }
  function hex2(v) {
    return v.toString(16).toUpperCase().padStart(2, "0");
  }

  // Shown from "from" to "to"; stored as the shown number minus "shift" (channels are stored from 0)
  function numSelect(f, v, from, to, shift, label) {
    let h = '<label class="mf">' + label + ' <select data-f="' + f + '">';
    for (let n = from; n <= to; n++) {
      h += '<option value="' + (n - shift) + '"' + (n - shift === v ? " selected" : "") + ">" + n + "</option>";
    }
    return h + "</select></label>";
  }

  function changedAt(a, n) {
    for (let k = a; k < a + n; k++) {
      if (draft[k] !== device[k]) {
        return true;
      }
    }
    return false;
  }

  function msgRow(s, b, k, m) {
    const a = msgAt(s, b, k);
    let h = '<div class="msg" data-b="' + b + '" data-k="' + k + '">';
    if (s === PEDAL) {
      h += numSelect(1, m[1], 1, 16, 1, "Ch") + numSelect(2, m[2], 0, 127, 0, "CC") + numSelect(3, m[3], 0, 127, 0, "From") + numSelect(4, m[4], 0, 127, 0, "To");
    }
    else {
      h += '<select data-f="2">';
      TYPES.forEach((t, n) => {
        h += '<option value="' + n + '"' + (m[2] === n ? " selected" : "") + ">" + t.name + "</option>";
      });
      // A Custom MIDI Code must be the first and only message of its bank
      if (k === 0 || m[2] === RAW) {
        h += '<option value="' + RAW + '"' + (m[2] === RAW ? " selected" : "") + ">Custom MIDI Code</option>";
      }
      if (m[2] > RAW) {
        h += '<option value="' + m[2] + '" selected disabled>Unknown</option>';
      }
      h += "</select>";
      const t = TYPES[m[2]];
      if (t) {
        h += numSelect(1, m[1], 1, 16, 1, "Ch") + numSelect(3, m[3], 0, 127, 0, t.d1);
        if (t.d2) {
          h += numSelect(4, m[4], 0, 127, 0, t.d2);
        }
      }
      else if (m[2] === RAW) {
        const ra = rawAt(s, b);
        h += '<input class="raw' + (changedAt(ra, 128) ? " changed" : "") + '" spellcheck="false" placeholder="F0 7E 7F 06 01 F7" value="' + rawBytes(s, b).map(hex2).join(" ") + '" />';
      }
    }
    h += '<button class="del small" title="Remove">×</button></div>';
    return h.replace(/<select data-f="(\d)"/g, (x, f) => {
      return draft[a + Number(f)] !== device[a + Number(f)] || draft[a] !== device[a] ? x + ' class="changed"' : x;
    });
  }

  function bankHtml(s, b, label) {
    const list = msgs(s, b);
    let h = '<div class="bank" data-b="' + b + '">' + (label ? '<div class="blabel">' + label + "</div>" : "");
    list.forEach((m, k) => {
      h += msgRow(s, b, k, m);
    });
    if (list.length < 16 && !(list[0] && list[0][2] === RAW)) {
      h += '<button class="add small" data-b="' + b + '">Add message</button>';
    }
    return h + "</div>";
  }

  function renderAdv() {
    const box = $("#adv");
    $("#advGroups").hidden = !M.adv || M.adv.groups === 1;
    if (!M.adv) {
      box.innerHTML = "";
      return;
    }
    if (M.adv.groups > 1) {
      $("#advGroup").value = advGroup;
      $("#advCount").value = draft[M.adv.countAt];
      $("#advCount").classList.toggle("changed", draft[M.adv.countAt] !== device[M.adv.countAt]);
      $("#copyBank").disabled = false;
      $("#pasteBank").disabled = !copiedBank;
      $("#exportBanksBtn").disabled = false;
      $("#importBanksBtn").classList.remove("off");
      $("#importBanksFile").disabled = false;
    }
    let h = "";
    for (let s = 0; s < 4; s++) {
      const trig = draft[swAt(s)];
      const t = TRIGGERS[trig];
      h += '<div class="acard" data-s="' + s + '"><div class="ahead"><span class="sw-letter">' + "ABCD"[s] + "</span>";
      h += '<select class="trig' + (trig !== device[swAt(s)] ? " changed" : "") + '">';
      TRIGGERS.forEach((x, n) => {
        h += '<option value="' + n + '"' + (n === trig ? " selected" : "") + ">" + x.name + "</option>";
      });
      if (!t) {
        h += '<option value="' + trig + '" selected disabled>Unknown</option>';
      }
      h += "</select></div>";
      (t ? t.banks : ["A", "B"]).forEach((label, b) => {
        h += bankHtml(s, b, label);
      });
      h += '<div class="acard-foot">';
      h += '<button class="small sw-copy" type="button">Copy</button>';
      h += '<button class="small sw-paste" type="button"' + (copiedSwitch ? "" : " disabled") + ">Paste</button>";
      h += "</div>";
      h += "</div>";
    }
    if (M.adv.pedal) {
      h += '<div class="acard" data-s="' + PEDAL + '"><div class="ahead"><span class="sw-letter">Pedal</span></div>' + bankHtml(PEDAL, 0, "") + "</div>";
    }
    box.innerHTML = h;
  }

  function buildAdv() {
    const box = $("#adv");
    const card = (e) => {
      const c = e.target.closest(".acard");
      return c && draft ? Number(c.dataset.s) : -1;
    };
    box.addEventListener("change", (e) => {
      const s = card(e);
      if (s < 0) {
        return;
      }
      if (e.target.classList.contains("trig")) {
        draft[swAt(s)] = Number(e.target.value);
        render();
        return;
      }
      const row = e.target.closest(".msg");
      const b = Number(row.dataset.b);
      let list = msgs(s, b);
      const m = list[Number(row.dataset.k)];
      if (e.target.classList.contains("raw")) {
        const parts = e.target.value.trim().split(/[\s,]+/).filter(Boolean);
        const bytes = parts.map((p) => {
          return /^(0x)?[0-9a-f]{1,2}$/i.test(p) ? parseInt(p.replace(/^0x/i, ""), 16) : -1;
        });
        if (bytes.includes(-1) || bytes.length > 127) {
          e.target.classList.add("bad");
          return;
        }
        setRaw(s, b, bytes);
        render();
        return;
      }
      m[Number(e.target.dataset.f)] = Number(e.target.value);
      if (m[2] === RAW && s !== PEDAL) {
        list = [[1, m[1], RAW, 0, 0]];
      }
      setMsgs(s, b, list);
      render();
    });
    box.addEventListener("click", (e) => {
      const btn = e.target.closest("button");
      const s = card(e);
      if (!btn || s < 0) {
        return;
      }
      if (btn.classList.contains("add")) {
        const b = Number(btn.dataset.b);
        const list = msgs(s, b);
        list.push(s === PEDAL ? [1, draft[M.channel] & 15, 11, 0, 127] : [1, draft[M.channel] & 15, 1, 0, 127]);
        setMsgs(s, b, list);
      }
      else if (btn.classList.contains("del")) {
        const row = btn.closest(".msg");
        const b = Number(row.dataset.b);
        const list = msgs(s, b);
        list.splice(Number(row.dataset.k), 1);
        setMsgs(s, b, list);
      }
      else if (btn.classList.contains("sw-copy")) {
        copiedSwitch = readSwitchData(advGroup, s);
        toast("Copied switch " + "ABCD"[s]);
      }
      else if (btn.classList.contains("sw-paste")) {
        if (!copiedSwitch) {
          return;
        }
        writeSwitchData(advGroup, s, copiedSwitch);
        toast("Pasted to switch " + "ABCD"[s]);
      }
      render();
    });
    const group = $("#advGroup");
    const count = $("#advCount");
    for (let g = 0; g < 8; g++) {
      group.add(new Option(String(g + 1), g));
      count.add(new Option(String(g + 1), g));
    }
    group.addEventListener("change", () => {
      advGroup = Number(group.value);
      render();
    });
    count.addEventListener("change", () => {
      if (draft) {
        draft[M.adv.countAt] = Number(count.value);
        render();
      }
    });

    $("#copyBank").addEventListener("click", () => {
      if (!draft) {
        return;
      }
      copiedBank = readBankData(advGroup);
      $("#pasteBank").disabled = false;
      toast("Copied Group " + (advGroup + 1));
    });

    $("#pasteBank").addEventListener("click", () => {
      if (!draft || !copiedBank) {
        return;
      }
      writeBankData(advGroup, copiedBank);
      render();
      toast("Pasted to Group " + (advGroup + 1));
    });

    const checks = $("#exportChecks");
    for (let g = 0; g < 8; g++) {
      checks.insertAdjacentHTML(
        "beforeend",
        '<label><input type="checkbox" value="' + g + '" /> Bank ' + (g + 1) + "</label>"
      );
    }

    document.querySelectorAll('input[name="exportScope"]').forEach((r) => {
      r.addEventListener("change", () => {
        checks.hidden = r.value !== "selected" || !r.checked;
      });
    });

    $("#exportBanksBtn").addEventListener("click", () => {
      if (!draft) {
        return;
      }
      $("#exportCurLabel").textContent = "Group " + (advGroup + 1);
      checks.querySelectorAll("input").forEach((cb) => {
        cb.checked = Number(cb.value) === advGroup;
      });
      $("#exportModal").hidden = false;
    });

    $("#exportModal").addEventListener("click", (e) => {
      if (e.target.id === "exportModal" || e.target.id === "exportCancel") {
        $("#exportModal").hidden = true;
      }
    });

    $("#exportConfirm").addEventListener("click", () => {
      const scope = document.querySelector('input[name="exportScope"]:checked').value;
      let indices = [];
      if (scope === "current") {
        indices = [advGroup];
      }
      else if (scope === "all") {
        indices = Array.from({ length: M.adv.groups }, (_, i) => i);
      }
      else {
        indices = Array.from(checks.querySelectorAll("input:checked")).map((cb) => Number(cb.value));
        if (!indices.length) {
          toast("Select at least one bank", true);
          return;
        }
      }
      $("#exportModal").hidden = true;
      exportBanksJson(indices);
    });

    $("#importBanksFile").addEventListener("change", (e) => {
      const f = e.target.files[0];
      e.target.value = "";
      if (f && draft) {
        importBanksJson(f).catch((err) => toast(err.message, true));
      }
    });

    const importTarget = $("#importTarget");
    for (let g = 0; g < 8; g++) {
      importTarget.add(new Option("Group " + (g + 1), g));
    }

    $("#importModal").addEventListener("click", (e) => {
      if (e.target.id === "importModal" || e.target.id === "importCancel") {
        pendingImport = null;
        $("#importModal").hidden = true;
      }
    });

    $("#importConfirm").addEventListener("click", () => {
      if (!draft || !pendingImport) {
        return;
      }
      const target = Number(importTarget.value);
      writeBankData(target, pendingImport.switches);
      advGroup = target;
      pendingImport = null;
      $("#importModal").hidden = true;
      render();
      toast("Imported into Group " + (target + 1) + " (click Save to write)");
    });
  }

  // ---- wiring ----
  buildSwitches();
  buildGeneral();
  buildAdv();
  // Show the editor before connecting so people can see what it does, but locked
  document.querySelectorAll("#editor select, #editor button").forEach((el) => {
    el.disabled = true;
  });
  $("#importBanksBtn").classList.add("off");
  $("#importBanksFile").disabled = true;
  $("#connect").addEventListener("click", () => {
    if (connected) {
      disconnect();
    }
    else {
      guarded(connect);
    }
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
