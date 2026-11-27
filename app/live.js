"use strict";
// MIDI & OSC: the Connections page (#/live), and the link Show mode / the run sheet use to follow incoming
// messages and send outgoing ones. The work is done by live.py in the app; nothing runs until it's set up.

const LV = {cfg: null, state: null, es: null, log: [], paused: false, dirty: false, only: ""};
const LIVE_ACTIONS = [["scene", "go to QL scene (the number)"], ["index", "go to the nth scene"], ["next", "next scene (GO)"], ["prev", "previous scene"], ["log", "just log it"]];
const LIVE_EVENTS = [["scene", "Show mode moves to a scene"], ["next", "next scene / GO"], ["prev", "previous scene"]];
const KIND_NAME = {"osc-in": "OSC in", "osc-out": "OSC out", "midi-in": "MIDI in", "midi-out": "MIDI out"};
const uid = p => p + Math.random().toString(36).slice(2, 8);

// ---------- the live link (server-sent events), shared by every page that needs it
const liveHandlers = new Set();
function liveConnect() {
  if (LV.es) return;
  LV.es = new EventSource(`/api/live/stream?t=${encodeURIComponent(TOKEN)}`);
  // a copy: a handler can redraw the page and swap itself for a new one, which must not get the same message again
  LV.es.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (x) { return; } [...liveHandlers].forEach(h => h(m)); };
}
function liveDisconnectIfIdle() {
  if (LV.es && !liveHandlers.size) { LV.es.close(); LV.es = null; }
}
// Show mode / run sheet: tell the app we moved (it sends what the outgoing rules say)
function liveMoved(scenes, from, to, remote) {
  if (typeof followMoved === "function") followMoved(scenes, from, to, remote);   // script follow: was that GO late?
  if (remote === "nosend") return;                   // script follow moved Show mode and isn't allowed to send
  const p = runPrefs();
  if (!p.send || !scenes[to]) return;
  const base = {show: S.show, ql: scenes[to].n, index: to + 1, remote: !!remote};
  if (to === from + 1) api("/api/live_event", Object.assign({}, base, {type: "next"}));
  if (to === from - 1) api("/api/live_event", Object.assign({}, base, {type: "prev"}));
  if (to !== from) api("/api/live_event", Object.assign({}, base, {type: "scene"}));
}
// Show mode / run sheet: follow incoming actions. go(index, remote) moves the view.
let liveFollow = null;
function liveAttach(scenes, getIndex, go) {
  if (liveFollow) liveHandlers.delete(liveFollow);
  liveFollow = null;
  const p = runPrefs();
  if (!p.follow) { liveDisconnectIfIdle(); return; }
  liveFollow = m => {
    if (m.type !== "action") return;
    const i = getIndex();
    let to = null;
    if (m.action === "scene") to = scenes.findIndex(s => s.n === m.value);
    else if (m.action === "index") to = m.value - 1;
    else if (m.action === "next") to = i + 1;
    else if (m.action === "prev") to = i - 1;
    if (to === null || to < 0 || to >= scenes.length) { if (m.action === "scene") toast(`No QL ${m.value} in this show`, "bad"); return; }
    go(to, true);
  };
  liveHandlers.add(liveFollow);
  liveConnect();
}
function liveDetach() { if (liveFollow) liveHandlers.delete(liveFollow); liveFollow = null; liveDisconnectIfIdle(); }
function liveButtons() {
  const p = runPrefs();
  return `<button class="rbtn ${p.follow ? "on" : ""}" id="lv-follow" title="Move when a MIDI / OSC message says so (set up in MIDI & OSC)">📡 Follow</button>
    <button class="rbtn ${p.send ? "on" : ""}" id="lv-send" title="Send MIDI / OSC when you move (set up in MIDI & OSC)">📤 Send</button>`;
}
function bindLiveButtons(redraw) {
  const t = k => async () => { await savePrefs({run: Object.assign(runPrefs(), {[k]: !runPrefs()[k]})}); redraw(); };
  if ($("#lv-follow")) $("#lv-follow").onclick = t("follow");
  if ($("#lv-send")) $("#lv-send").onclick = t("send");
}

// ---------- the Connections page
async function livePage(g) {
  $("#main").innerHTML = `<div class="page"><div class="empty"><span class="spin"></span></div></div>`;
  const st = await api("/api/live/state");
  if (g !== S.gen) return;
  LV.state = st; LV.cfg = clone(st.config); LV.log = st.log || []; LV.dirty = false;
  const h = m => {
    if (m.type === "log") { LV.log.push(m.entry); LV.log = LV.log.slice(-300); if (!LV.paused) drawLog(); }
    else if (m.type === "status") { LV.state.status = m.status; drawConns(); }
    else if (m.type === "learned") { LV.cfg.rules_in.push(m.rule); LV.dirty = true; toast("Learned a rule from that message: check it and Save", "ok", 5000); drawLive(); }
    else if (m.type === "action") drawLog();
  };
  liveHandlers.add(h);
  LV.pageHandler = h;
  liveConnect();
  drawLive();
}
function leaveLivePage() { if (LV.pageHandler) liveHandlers.delete(LV.pageHandler); LV.pageHandler = null; liveDisconnectIfIdle(); }
function liveSetDirty() { LV.dirty = true; const b = $("#lv-save"); if (b) { b.disabled = false; b.textContent = "Save and apply"; } }

function drawLive() {
  const m = LV.state.midi;
  $("#main").innerHTML = `<div class="page" style="max-width:1300px">
    <div class="row" style="margin-bottom:12px"><h1 style="font-size:22px;margin:0">MIDI & OSC</h1><span class="grow"></span>
      <button class="btn primary" id="lv-save" ${LV.dirty ? "" : "disabled"}>${LV.dirty ? "Save and apply" : "Saved"}</button></div>
    <p class="muted" style="margin-top:0">Follow the show from other gear, and drive other gear from Show mode. Several inputs and outputs can run at once
      (e.g. the board's MIDI and QLab's OSC in, QLab and a second Mac out). Turn on <b>📡 Follow</b> / <b>📤 Send</b> in Show mode to use them.
      Guide: <a href="#/help/MIDI%20%26%20OSC">MIDI & OSC</a>.</p>
    ${m.ok ? "" : `<div class="banner warn" style="border-radius:8px;margin-bottom:12px">${esc(m.why)}. OSC works without it.</div>`}
    <section class="card" style="margin-bottom:16px"><h3>Connections</h3><div id="lv-conns"></div>
      <div class="row" style="margin-top:8px"><button class="btn small" data-add="osc-in">+ OSC in</button><button class="btn small" data-add="osc-out">+ OSC out</button>
        <button class="btn small" data-add="midi-in" ${m.ok ? "" : "disabled"}>+ MIDI in</button><button class="btn small" data-add="midi-out" ${m.ok ? "" : "disabled"}>+ MIDI out</button>
        <span class="sep" style="width:1px;height:20px;background:var(--line)"></span><span class="small muted">Quick:</span>
        <button class="btn small" data-preset="qlab-out">QLab (OSC out)</button><button class="btn small" data-preset="qlab-in">Listen for QLab (OSC in)</button>
        <button class="btn small" data-preset="board-in" ${m.ok ? "" : "disabled"}>Board scene recalls (MIDI in)</button></div></section>
    <section class="card" style="margin-bottom:16px"><h3>When a message comes in <span class="sub">first matching rules all apply</span>
      <span class="right"><button class="btn small" id="lv-learn">${LV.state.learning ? "Waiting for a message… (cancel)" : "Learn from the next message"}</button></span></h3>
      <div id="lv-in"></div><button class="btn small" id="lv-addin" style="margin-top:8px">+ Rule</button></section>
    <section class="card" style="margin-bottom:16px"><h3>Send when <span class="sub">from Show mode / the run sheet, with 📤 Send on</span></h3>
      <div id="lv-out"></div><button class="btn small" id="lv-addout" style="margin-top:8px">+ Rule</button>
      <p class="small muted">In a message: <code>{ql}</code> QL number · <code>{index}</code> nth scene · <code>{sq}</code> / <code>{pq}</code> the scene's first sound / projection cue number ·
        <code>{page}</code> · <code>{title}</code> · <code>{cue}</code> the GO cue. Numbers can be offset: <code>{ql}-200</code>.</p></section>
    <div class="dash">
      <section class="card"><h3>Send one by hand</h3><div id="lv-test"></div></section>
      <section class="card"><h3>Monitor <span class="right"><select class="inp" id="lv-only"><option value="">all</option><option value="in">in</option><option value="out">out</option><option value="sys">app</option></select>
        <button class="btn small" id="lv-pause">${LV.paused ? "Resume" : "Pause"}</button><button class="btn small" id="lv-clear">Clear</button></span></h3>
        <div id="lv-log" class="lvlog"></div></section></div></div>`;
  drawConns(); drawRulesIn(); drawRulesOut(); drawTest(); drawLog();
  $("#lv-save").onclick = liveSave;
  $$("[data-add]").forEach(b => b.onclick = () => addConn({kind: b.dataset.add}));
  $$("[data-preset]").forEach(b => b.onclick = () => {
    const p = b.dataset.preset;
    if (p === "qlab-out") addConn({kind: "osc-out", name: "QLab", host: "127.0.0.1", port: 53000});
    if (p === "qlab-in") addConn({kind: "osc-in", name: "From QLab", port: 53100});
    if (p === "board-in") addConn({kind: "midi-in", name: "Board", port: (LV.state.midi.inputs || [])[0] || LV.state.midi.virtual});
  });
  $("#lv-addin").onclick = () => { LV.cfg.rules_in.push({id: uid("in"), on: true, from: "*", type: "osc", address: "/micplot/scene", value: "arg0", offset: 0, action: "scene"}); liveSetDirty(); drawRulesIn(); };
  $("#lv-addout").onclick = () => {
    const out = LV.cfg.connections.find(c => c.kind.endsWith("out"));
    LV.cfg.rules_out.push({id: uid("out"), on: true, on_event: "scene", to: out ? out.id : "", address: "/micplot/scene", args: "{ql}", midi_kind: "program", channel: 1, number: "{ql}", value: "127"});
    liveSetDirty(); drawRulesOut();
  };
  $("#lv-learn").onclick = async () => {
    const r = await post("live_learn", LV.state.learning ? {cancel: true} : {conn: "*"});
    LV.state.learning = r.learning; drawLive();
  };
  $("#lv-only").value = LV.only;
  $("#lv-only").onchange = e => { LV.only = e.target.value; drawLog(); };
  $("#lv-pause").onclick = () => { LV.paused = !LV.paused; drawLive(); };
  $("#lv-clear").onclick = () => { LV.log = []; drawLog(); };
}
function addConn(c) {
  const id = uid(c.kind.replace("-", ""));
  LV.cfg.connections.push(Object.assign({id, on: true, name: KIND_NAME[c.kind]}, c.kind === "osc-in" ? {port: 53100} : c.kind === "osc-out" ? {host: "127.0.0.1", port: 53000} : {port: LV.state.midi.virtual}, c));
  liveSetDirty(); drawConns(); drawRulesIn(); drawRulesOut(); drawTest();
}
function connOptions(sel, filter, any) {
  return (any ? `<option value="*" ${sel === "*" ? "selected" : ""}>any input</option>` : "") +
    LV.cfg.connections.filter(filter).map(c => `<option value="${esc(c.id)}" ${sel === c.id ? "selected" : ""}>${esc(c.name || c.id)}</option>`).join("");
}
function midiPortSelect(c, field) {
  const m = LV.state.midi, list = [m.virtual, ...(c.kind === "midi-in" ? m.inputs : m.outputs) || []];
  if (c.port && !list.includes(c.port)) list.push(c.port);
  return `<select class="inp" data-cf="${field}">${list.map(n => `<option ${c.port === n ? "selected" : ""} value="${esc(n)}">${esc(n)}${n === m.virtual ? " (this app's own port)" : ""}</option>`).join("")}</select>`;
}
function drawConns() {
  const el = $("#lv-conns");
  if (!el) return;
  const st = LV.state.status || {};
  el.innerHTML = LV.cfg.connections.length ? `<table class="et"><tr><th>On</th><th>Name</th><th>Kind</th><th>Where</th><th>Status</th><th></th></tr>
    ${LV.cfg.connections.map((c, i) => `<tr data-ci="${i}">
      <td><input type="checkbox" data-cf="on" ${c.on !== false ? "checked" : ""}></td>
      <td><input class="inp" data-cf="name" value="${esc(c.name || "")}"></td><td class="small">${KIND_NAME[c.kind]}</td>
      <td>${c.kind === "osc-in" ? `UDP port <input class="inp w4" type="number" data-cf="port" value="${esc(c.port)}">` :
            c.kind === "osc-out" ? `<input class="inp w8" data-cf="host" value="${esc(c.host)}"> : <input class="inp w4" type="number" data-cf="port" value="${esc(c.port)}">` :
            midiPortSelect(c, "port")}</td>
      <td class="small ${String(st[c.id] || "").startsWith("error") ? "bad" : "muted"}">${esc(LV.dirty ? "(save to apply)" : st[c.id] || "")}</td>
      <td class="x"><button class="btn small ghost danger" data-cdel="${i}">✕</button></td></tr>`).join("")}</table>` :
    `<p class="muted">None yet. Add an input to follow the show from QLab or the board, or an output to drive them.</p>`;
  $$("tr[data-ci]", el).forEach(tr => {
    const c = LV.cfg.connections[+tr.dataset.ci];
    $$("[data-cf]", tr).forEach(x => x.onchange = () => {
      const f = x.dataset.cf;
      c[f] = f === "on" ? x.checked : f === "port" && c.kind.startsWith("osc") ? +x.value : x.value;
      liveSetDirty(); drawRulesIn(); drawRulesOut(); drawTest();
    });
  });
  $$("[data-cdel]", el).forEach(b => b.onclick = () => { LV.cfg.connections.splice(+b.dataset.cdel, 1); liveSetDirty(); drawConns(); drawRulesIn(); drawRulesOut(); drawTest(); });
}
function drawRulesIn() {
  const el = $("#lv-in");
  if (!el) return;
  el.innerHTML = LV.cfg.rules_in.length ? `<table class="et"><tr><th>On</th><th>From</th><th>Message</th><th>Number from</th><th>+ offset</th><th>Then</th><th></th></tr>
    ${LV.cfg.rules_in.map((r, i) => `<tr data-ri="${i}">
      <td><input type="checkbox" data-rf="on" ${r.on !== false ? "checked" : ""}></td>
      <td><select class="inp" data-rf="from">${connOptions(r.from, c => c.kind.endsWith("in"), true)}</select></td>
      <td><select class="inp" data-rf="type"><option value="osc" ${r.type === "osc" ? "selected" : ""}>OSC</option><option value="midi" ${r.type === "midi" ? "selected" : ""}>MIDI</option></select>
        ${r.type === "midi" ? `<select class="inp" data-rf="midi_kind">${[["program", "program change"], ["note", "note on"], ["cc", "control change"], ["msc", "MSC (show control)"]].map(([v, l]) =>
          `<option value="${v}" ${r.midi_kind === v ? "selected" : ""}>${l}</option>`).join("")}</select>
          ch <input class="inp" style="width:52px" type="number" min="0" max="16" data-rf="channel" value="${esc(r.channel ?? 0)}" title="0 = any channel">
          ${r.midi_kind === "msc" ? `cmd <input class="inp w4" data-rf="number" value="${esc(r.number ?? "go")}" placeholder="go">` :
            `# <input class="inp" style="width:60px" data-rf="number" value="${esc(r.number ?? "")}" placeholder="any">`}` :
          `<input class="inp w8" data-rf="address" value="${esc(r.address || "")}" title="* and ? work as wildcards">`}</td>
      <td><select class="inp" data-rf="value">${(r.type === "midi" ? [["number", "program / note / cc number"], ["value", "velocity / value"]] :
          [["arg0", "1st argument"], ["arg1", "2nd argument"], ["arg2", "3rd argument"], ["address", "number in the address"]]).map(([v, l]) =>
          `<option value="${v}" ${r.value === v ? "selected" : ""}>${l}</option>`).join("")}</select></td>
      <td><input class="inp" style="width:70px" type="number" data-rf="offset" value="${esc(r.offset ?? 0)}"></td>
      <td><select class="inp" data-rf="action">${LIVE_ACTIONS.map(([v, l]) => `<option value="${v}" ${r.action === v ? "selected" : ""}>${l}</option>`).join("")}</select></td>
      <td class="x"><button class="btn small ghost danger" data-rdel="${i}">✕</button></td></tr>`).join("")}</table>
      <p class="small muted">Example: the board sends program change 0 for scene 1, so <i>program change, number from program, offset 1, go to QL scene</i> follows its recalls.</p>` :
    `<p class="muted">No rules yet. Tip: press <b>Learn from the next message</b>, then send something from QLab or the board.</p>`;
  $$("tr[data-ri]", el).forEach(tr => {
    const r = LV.cfg.rules_in[+tr.dataset.ri];
    $$("[data-rf]", tr).forEach(x => x.onchange = () => {
      const f = x.dataset.rf;
      r[f] = f === "on" ? x.checked : ["offset", "channel"].includes(f) ? +x.value : x.value;
      if (f === "type") r.value = x.value === "midi" ? "number" : "arg0";
      liveSetDirty(); drawRulesIn();
    });
  });
  $$("[data-rdel]", el).forEach(b => b.onclick = () => { LV.cfg.rules_in.splice(+b.dataset.rdel, 1); liveSetDirty(); drawRulesIn(); });
}
function drawRulesOut() {
  const el = $("#lv-out");
  if (!el) return;
  el.innerHTML = LV.cfg.rules_out.length ? `<table class="et"><tr><th>On</th><th>When</th><th>Send to</th><th>Message</th><th title="Also send when Show mode moved because of an incoming message">Echo</th><th></th></tr>
    ${LV.cfg.rules_out.map((r, i) => {
      const to = LV.cfg.connections.find(c => c.id === r.to), midi = to && to.kind === "midi-out";
      return `<tr data-ro="${i}">
      <td><input type="checkbox" data-of="on" ${r.on !== false ? "checked" : ""}></td>
      <td><select class="inp" data-of="on_event">${LIVE_EVENTS.map(([v, l]) => `<option value="${v}" ${r.on_event === v ? "selected" : ""}>${l}</option>`).join("")}</select></td>
      <td><select class="inp" data-of="to"><option value="">—</option>${connOptions(r.to, c => c.kind.endsWith("out"))}</select></td>
      <td>${midi ? `<select class="inp" data-of="midi_kind">${[["program", "program change"], ["note", "note on"], ["cc", "control change"], ["msc", "MSC GO"]].map(([v, l]) =>
          `<option value="${v}" ${r.midi_kind === v ? "selected" : ""}>${l}</option>`).join("")}</select>
          ${r.midi_kind === "msc" ? `cue <input class="inp w4" data-of="number" value="${esc(r.number ?? "{ql}")}">` :
            `ch <input class="inp" style="width:52px" type="number" min="1" max="16" data-of="channel" value="${esc(r.channel ?? 1)}">
             # <input class="inp w4" data-of="number" value="${esc(r.number ?? "{ql}")}">${r.midi_kind === "program" ? "" : ` value <input class="inp" style="width:60px" data-of="value" value="${esc(r.value ?? "127")}">`}`}
          ${to && /board|console|ql|cl/i.test(to.name || "") ? `<div class="small warn">⚠ This changes the board (recalls / sets things on the console).</div>` : ""}` :
          `<input class="inp w8" data-of="address" value="${esc(r.address || "")}" placeholder="/cue/{sq}/start"> args <input class="inp w8" data-of="args" value="${esc(r.args || "")}" placeholder="{ql}">`}</td>
      <td><input type="checkbox" data-of="also_remote" ${r.also_remote ? "checked" : ""}></td>
      <td class="x"><button class="btn small ghost danger" data-odel="${i}">✕</button></td></tr>`;
    }).join("")}</table>` :
    `<p class="muted">No rules yet. Example: <i>when Show mode moves to a scene, send /cue/{sq}/start to QLab</i>.</p>`;
  $$("tr[data-ro]", el).forEach(tr => {
    const r = LV.cfg.rules_out[+tr.dataset.ro];
    $$("[data-of]", tr).forEach(x => x.onchange = () => {
      const f = x.dataset.of;
      r[f] = ["on", "also_remote"].includes(f) ? x.checked : f === "channel" ? +x.value : x.value;
      liveSetDirty(); drawRulesOut();
    });
  });
  $$("[data-odel]", el).forEach(b => b.onclick = () => { LV.cfg.rules_out.splice(+b.dataset.odel, 1); liveSetDirty(); drawRulesOut(); });
}
function drawTest() {
  const el = $("#lv-test");
  if (!el) return;
  const outs = LV.cfg.connections.filter(c => c.kind.endsWith("out"));
  if (!outs.length) { el.innerHTML = `<p class="muted">Add an output first.</p>`; return; }
  const sel = LV.testTo && outs.some(c => c.id === LV.testTo) ? LV.testTo : outs[0].id;
  const c = outs.find(o => o.id === sel);
  el.innerHTML = `<div class="row"><select class="inp" id="lt-to">${outs.map(o => `<option value="${esc(o.id)}" ${o.id === sel ? "selected" : ""}>${esc(o.name || o.id)}</option>`).join("")}</select></div>
    <div class="row" style="margin-top:8px">${c.kind === "osc-out" ? `<input class="inp w8" id="lt-addr" placeholder="/go" value="/go"><input class="inp w8" id="lt-args" placeholder="arguments, e.g. 205 &quot;text&quot;">` :
      `<select class="inp" id="lt-kind"><option value="program">program change</option><option value="note">note on</option><option value="cc">control change</option><option value="msc">MSC GO</option></select>
       ch <input class="inp" style="width:52px" type="number" min="1" max="16" id="lt-ch" value="1"> # <input class="inp w4" id="lt-num" value="0"> value <input class="inp" style="width:60px" id="lt-val" value="127">`}
      <button class="btn primary" id="lt-send">Send</button></div>
    ${LV.dirty ? `<p class="small warn">Save first: sending uses the saved connections.</p>` : ""}`;
  $("#lt-to").onchange = e => { LV.testTo = e.target.value; drawTest(); };
  $("#lt-send").onclick = async () => {
    const body = c.kind === "osc-out" ? {to: c.id, address: $("#lt-addr").value, args: $("#lt-args").value} :
      {to: c.id, midi_kind: $("#lt-kind").value, channel: $("#lt-ch").value, number: $("#lt-num").value, value: $("#lt-val").value};
    const r = await post("live_test", body);
    if (!r.ok) toast(r.out, "bad");
  };
}
function drawLog() {
  const el = $("#lv-log");
  if (!el) return;
  const names = Object.fromEntries((LV.cfg?.connections || []).map(c => [c.id, c.name || c.id]));
  const rows = LV.log.filter(e => !LV.only || e.dir === LV.only).slice(-150);
  el.innerHTML = rows.length ? rows.map(e => `<div class="lvrow lv-${e.dir}"><span class="muted">${esc(e.t)}</span> <b>${e.dir === "in" ? "⇢ in" : e.dir === "out" ? "⇠ out" : "·"}</b>
    ${e.conn ? `<span class="badge">${esc(names[e.conn] || e.conn)}</span>` : ""} <span class="mono">${esc(e.text)}</span>${e.frm ? ` <span class="muted small">from ${esc(e.frm)}</span>` : ""}</div>`).join("") :
    `<p class="muted">Messages in and out show here as they happen.</p>`;
  el.scrollTop = el.scrollHeight;
}
async function liveSave() {
  const r = await post("live_save", {config: LV.cfg});
  if (!r.ok) return showOutput("Not saved", r);
  LV.state = r.state; LV.cfg = clone(r.state.config); LV.dirty = false;
  toast("Saved: connections restarted", "ok");
  drawLive();
}
