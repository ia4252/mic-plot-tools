"use strict";
// Settings as forms. Saving writes show_settings.py with only what differs from default_settings.py.

const SET = {v: null, d: null, info: null, scenes: null, el: null};
const BOARD_COLORS = {Blue: "#2f6fd6", Orange: "#f08a24", Yellow: "#e3c829", Purple: "#8e5bd6", Cyan: "#25b9cc", Magenta: "#d63fa7", Red: "#d63a3a", Green: "#3fb950", Off: "#2a2a2a"};
const TAB_NAMES = {changes: "Run Sheet (changes)", "on now": "Run Sheet (on now)", grid: "Mic Grid", cast: "Cast & Mics", receivers: "Receivers",
  legend: "Legend & Notes", switches: "Mic Switches", assignments: "Mic Assignments", other: "Other tabs"};
const COL_NAMES = {QL: "QL", Pg: "Page", scene: "Scene", cue: "GO cue", up: "Mics up", down: "Mics down", on: "On now", off: "Off", switches: "Switches",
  leads: "Leads / lines", notes: "Notes", ch: "Channel", actor: "Actor", character: "Character", mic: "Mic", when: "When", also: "Also", receiver: "Receiver",
  tx: "Transmitter", slot: "Slot", signal: "Signal", plot: "Plot", who: "Who", text: "Text", during: "During", frm: "From", to: "To"};
const SCREENS = [["13\" MacBook Air", 1280], ["14\" MacBook Pro", 1450], ["15\" MacBook Air", 1560], ["16\" MacBook Pro", 1700], ["Big monitor", 1900]];
const SECTIONS = [["basics", "Show basics"], ["titles", "Board titles"], ["look", "Board look"], ["mics", "Mics & receivers"],
  ["run", "Run sheets"], ["cues", "Cues"], ["layout", "Screen & layout"], ["file", "Settings file"]];
const SECTION_OF = {OUTPUT_NAME: "basics", FIRST_SCENE: "basics", TEMPLATE_FILE: "basics", TEMPLATE_SCENE: "basics",
  TITLE_SHORTEN: "titles", TITLE_MARKS: "titles", SHARED_NOTE: "titles", BOARD_KEY: "look", RECEIVERS: "mics", OTHER_CHANNELS: "mics",
  CAST_LAYOUT: "mics", RUN_SHEETS: "run", EXCEPT_LISTS: "run", TEXT_COLOR: "run", PLOT_COLORS: "run", CUE_TYPES: "cues", OFF_BOARD_CUES: "cues",
  QLAB_CUES: "cues", QLAB_FILL: "cues", SCREEN_WIDTH: "layout", LAYOUT: "layout"};

async function settingsPage(v, g) {
  v.innerHTML = `<div class="page"><div class="empty"><span class="spin"></span></div></div>`;
  const [r, dash] = await Promise.all([api("/api/settings?" + showQ()), S.dash && S.dash.show === S.show ? S.dash : api("/api/dash?" + showQ())]);
  if (g !== S.gen) return;
  S.dash = Object.assign(dash, {show: S.show});
  SET.info = r; SET.el = v;
  SET.scenes = dash.analysis?.ok ? dash.analysis.scenes : [];
  SET.board = dash.analysis?.board || [];
  S.savers.settings = saveSettings;
  markTab("settings", false);
  if (r.error || !r.values) {
    v.innerHTML = `<div class="page"><div class="card" style="border-color:var(--bad)"><h3 class="bad">The settings file has a problem</h3>
      <p>${esc(r.error || r.out)}</p><p>Fix it below (it's plain Python), then save.</p>${rawEditor(r.text || "")}</div></div>`;
    bindRaw(v);
    return;
  }
  SET.v = clone(r.values); SET.d = r.defaults;
  bindSettings(v);
  drawSettings();
  if (S.settingsJump) { const s = $("#sec-" + S.settingsJump); S.settingsJump = null; if (s) s.scrollIntoView(); }
}
function drawSettings() {
  const v = SET.el;
  const chg = k => JSON.stringify(SET.v[k]) !== JSON.stringify(SET.d[k]);
  v.innerHTML = `<div class="page"><div class="set">
    <nav class="setnav">${SECTIONS.map(([id, t]) => {
      const n = Object.keys(SECTION_OF).filter(k => SECTION_OF[k] === id && chg(k)).length;
      return `<a href="#" data-go="${id}">${t}${n ? `<span class="c">${n} changed</span>` : ""}</a>`;
    }).join("")}
      <p class="muted small" style="padding:10px">Changes apply the next time you make the sheets. Settings you leave alone use the defaults.</p></nav>
    <div>${SECTIONS.map(([id, t]) => `<section class="sec" id="sec-${id}"><h2>${t}</h2>${SECTION_RENDER[id]()}</section>`).join("")}</div></div></div>
    <div class="savebar" id="savebar" hidden><b>Unsaved settings</b><span class="grow"></span><button class="btn" id="s-discard">Discard</button>
      <button class="btn primary" id="s-save">Save settings <span class="k">⌘S</span></button></div>`;
  $$("[data-go]", v).forEach(a => a.onclick = e => { e.preventDefault(); $("#sec-" + a.dataset.go).scrollIntoView({behavior: "smooth"}); });
  $("#s-save").onclick = saveSettings;
  $("#s-discard").onclick = () => { SET.v = clone(SET.info.values); markTab("settings", false); drawSettings(); };
  $("#savebar").hidden = !S.dirty.settings;
  badges();
  previews();
}
function setDirty() {
  markTab("settings", JSON.stringify(SET.v) !== JSON.stringify(SET.info.values));
  const b = $("#savebar");
  if (b) b.hidden = !S.dirty.settings;
  badges();
  previews();
}
function badges() {
  $$("[data-f]", SET.el).forEach(f => {
    const names = f.dataset.f.split(",");
    const changed = names.some(k => JSON.stringify(SET.v[k]) !== JSON.stringify(SET.d[k]));
    $("[data-chg]", f).textContent = changed ? "changed for this show" : "";
    $(".rst", f).hidden = !changed;
  });
}
async function saveSettings() {
  const r = await post("settings_save", {show: S.show, values: SET.v});
  if (!r.ok) { modal({title: "Not saved", html: `<p class="bad">${esc(r.out)}</p>`}); return false; }
  SET.info.values = clone(SET.v);
  markTab("settings", false);
  const b = $("#savebar");
  if (b) b.hidden = true;
  refreshTop();
  const t = document.createElement("div");
  t.className = "toast ok";
  t.innerHTML = `Saved. The sheets use it next time you make them. <button class="btn small" style="margin-left:8px">Make them now</button>`;
  $("button", t).onclick = async () => { t.remove(); const bz = busy("Making the sheets"); const rr = await post("sheets", {show: S.show}); bz.close();
    rr.ok ? toast("Made the sheets", "ok") : showOutput("Make the sheets", rr); refreshTop(); };
  $("#toasts").append(t);
  setTimeout(() => t.remove(), 9000);
  return true;
}

// ---------- generic binding: data-bind="NAME.0.1" data-type="num|str|color|bool"
function getPath(path) { return path.split(".").reduce((o, k) => o?.[k], SET.v); }
function setPath(path, val) {
  const ks = path.split(".");
  let o = SET.v;
  for (const k of ks.slice(0, -1)) o = o[k];
  o[ks[ks.length - 1]] = val;
}
function bindSettings(v) {
  v.addEventListener("input", onSetInput);
  v.addEventListener("change", onSetInput);
  v.addEventListener("click", onSetClick);
}
function onSetInput(e) {
  const t = e.target;
  if (t.dataset.bind) {
    const type = t.dataset.type || "str";
    let val = type === "num" ? (t.value === "" ? 0 : +t.value) : type === "bool" ? t.checked : type === "color" ? t.value.replace("#", "").toUpperCase() : t.value;
    if (type === "num" && !Number.isFinite(val)) return;
    setPath(t.dataset.bind, val);
    $$(`[data-bind="${t.dataset.bind}"]`, SET.el).forEach(x => { if (x !== t && x.type !== "radio") x.value = type === "color" ? "#" + val : val; });
    if (type === "color") { const tx = t.parentElement.querySelector("[data-hex]"); if (tx) tx.textContent = val; }
    setDirty();
  } else if (t.dataset.ts !== undefined) {
    readShorten();
    setDirty();
  } else if (t.dataset.set) {
    const name = t.dataset.set, ty = t.dataset.ctype;
    const s = new Set(SET.v[name]);
    t.checked ? s.add(ty) : s.delete(ty);
    SET.v[name] = [...s].sort();
    setDirty();
  } else if (t.dataset.rs) {
    const order = ["changes", "on now"];
    const s = new Set(SET.v.RUN_SHEETS);
    t.checked ? s.add(t.dataset.rs) : s.delete(t.dataset.rs);
    if (!s.size) { t.checked = true; return toast("Keep at least one run sheet", "bad"); }
    SET.v.RUN_SHEETS = order.filter(x => s.has(x));
    setDirty();
  } else if (t.dataset.oc !== undefined) {
    const o = {};
    $$("[data-ocrow]", SET.el).forEach(row => {
      const ch = $("[data-oc=k]", row).value.trim(), txt = $("[data-oc=v]", row).value;
      if (/^\d+$/.test(ch)) o[ch] = txt;
    });
    SET.v.OTHER_CHANNELS = o;
    setDirty();
  } else if (t.dataset.cuename !== undefined && e.type === "change") {
    const i = +t.dataset.cuename, old = SET.v.CUE_TYPES[i][0], nw = t.value.trim().toUpperCase();
    t.value = nw;
    SET.v.CUE_TYPES[i][0] = nw;
    for (const k of ["QLAB_CUES", "OFF_BOARD_CUES"]) SET.v[k] = SET.v[k].map(x => x === old ? nw : x);
    SET.v.TITLE_MARKS.forEach(m => { if (m[0] === old) m[0] = nw; });
    setDirty();
  }
}
const NEW_ROW = {TITLE_SHORTEN: ["^", ""], TITLE_MARKS: ["SQ", "", "", ""], CUE_TYPES: ["NEW", "", "666666"]};
function onSetClick(e) {
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset;
  const redraw = () => { setDirty(); drawSettings(); };
  if (d.reset) { for (const k of d.reset.split(",")) SET.v[k] = clone(SET.d[k]); redraw(); }
  else if (d.add) { SET.v[d.add].push(clone(NEW_ROW[d.add])); redraw(); }
  else if (d.del) { const [k, i] = d.del.split(":"); SET.v[k].splice(+i, 1); redraw(); }
  else if (d.mv) {
    const [k, i, dir] = d.mv.split(":"), a = SET.v[k], j = +i + +dir;
    if (j >= 0 && j < a.length) { [a[+i], a[j]] = [a[j], a[+i]]; redraw(); }
  }
  else if (d.rxadd !== undefined) { SET.v.RECEIVERS.push([[nextFree()], "Receiver", [""], "Analog"]); redraw(); }
  else if (d.rxdel !== undefined) { SET.v.RECEIVERS.splice(+d.rxdel, 1); redraw(); }
  else if (d.slotadd !== undefined) { const r = SET.v.RECEIVERS[+d.slotadd]; r[0].push(nextFree()); r[2].push(""); redraw(); }
  else if (d.slotdel) { const [i, j] = d.slotdel.split(":").map(Number); const r = SET.v.RECEIVERS[i]; r[0].splice(j, 1); r[2].splice(j, 1); redraw(); }
  else if (d.ocadd !== undefined) { SET.v.OTHER_CHANNELS[String(nextFree())] = ""; redraw(); }
  else if (d.ocdel) { delete SET.v.OTHER_CHANNELS[d.ocdel]; redraw(); }
  else if (d.preset) { SET.v.SCREEN_WIDTH = +d.preset; redraw(); }
  else if (d.rawsave !== undefined) saveRaw();
}
function nextFree() {
  const used = new Set([...SET.v.RECEIVERS.flatMap(r => r[0]), ...Object.keys(SET.v.OTHER_CHANNELS).map(Number)]);
  let n = 1;
  for (const b of SET.board) if (!used.has(b)) return b;
  while (used.has(n)) n++;
  return n;
}

// ---------- pieces
function field(names, title, help, body) {
  return `<div class="field" data-f="${names}"><div class="fh"><b>${title}</b><span class="nm">${names.split(",")[0]}</span><span class="chg" data-chg></span>
    <button class="btn small ghost rst" data-reset="${names}">Reset to default</button></div>${help ? `<div class="help">${help}</div>` : ""}${body}</div>`;
}
const inp = (path, type = "str", cls = "w8", extra = "") => {
  const v = getPath(path);
  if (type === "color") return `<span class="row" style="gap:4px;display:inline-flex"><input type="color" data-bind="${path}" data-type="color" value="#${esc(v)}"><span class="mono small muted" data-hex>${esc(v)}</span></span>`;
  if (type === "bool") return `<input type="checkbox" data-bind="${path}" data-type="bool" ${v ? "checked" : ""} ${extra}>`;
  return `<input class="inp ${cls}" data-bind="${path}" data-type="${type}" ${type === "num" ? 'type="number"' : ""} value="${esc(v)}" ${extra}>`;
};
const rowBtns = (k, i, n) => `<td class="x"><button class="btn small ghost" data-mv="${k}:${i}:-1" ${i ? "" : "disabled"}>↑</button><button class="btn small ghost" data-mv="${k}:${i}:1" ${i < n - 1 ? "" : "disabled"}>↓</button><button class="btn small ghost danger" data-del="${k}:${i}">✕</button></td>`;

// TITLE_SHORTEN: show simple rules as "starts with / ends with / anywhere", anything else as a pattern
const reSpecial = /[.*+?^${}()|[\]\\]/g;
const pyEscape = s => s.replace(reSpecial, "\\$&");
function isLiteral(s) { return !/(^|[^\\])[.*+?^${}()|[\]]/.test(s) && !/\\[^.*+?^${}()|[\]\\ ]/.test(s); }
const unescape = s => s.replace(/\\(.)/g, "$1");
function friendly([re, rep]) {
  if (/^\^/.test(re) && isLiteral(re.slice(1)) && !/\\/.test(rep)) return {mode: "start", find: unescape(re.slice(1)), rep};
  if (/[^\\]\$$/.test(re) && isLiteral(re.slice(0, -1)) && !/\\/.test(rep)) return {mode: "end", find: unescape(re.slice(0, -1)), rep};
  if (isLiteral(re) && !/\\/.test(rep)) return {mode: "any", find: unescape(re), rep};
  return {mode: "re", find: re, rep};
}
function toRule({mode, find, rep}) {
  if (mode === "start") return ["^" + pyEscape(find), rep];
  if (mode === "end") return [pyEscape(find) + "$", rep];
  if (mode === "any") return [pyEscape(find), rep];
  return [find, rep];
}
function readShorten() {
  SET.v.TITLE_SHORTEN = $$("[data-tsrow]", SET.el).map(row => toRule({mode: $("[data-ts=mode]", row).value, find: $("[data-ts=find]", row).value, rep: $("[data-ts=rep]", row).value}));
}
function pyToJs(re, rep) {
  const r = new RegExp(re.replace(/\(\?P</g, "(?<").replace(/\(\?P=(\w+)\)/g, "\\k<$1>"), "g");
  const jrep = rep.replace(/\$/g, "$$$$").replace(/\\g<(\w+)>/g, (m, n) => /^\d+$/.test(n) ? "$" + n : "$<" + n + ">").replace(/\\(\d+)/g, "$$$1");
  return [r, jrep];
}
function shortTitle(t) {
  for (const [re, rep] of SET.v.TITLE_SHORTEN) {
    try { const [r, j] = pyToJs(re, rep); r.lastIndex = 0; t = t.replace(r, j); } catch (e) { return {err: `rule "${re}" isn't valid: ${e.message}`}; }
  }
  return {t};
}

const SECTION_RENDER = {
  basics() {
    const files = SET.info.board_files || [];
    const n = SET.scenes.length;
    return field("OUTPUT_NAME", "Output name", `The SHOW and SCRIPT INPUT files are called “${esc(SET.v.OUTPUT_NAME)} - SHOW.xlsx” and “… - SCRIPT INPUT.xlsx”.`, inp("OUTPUT_NAME", "str", "w12")) +
      field("FIRST_SCENE", "First QL scene number", `Scenes are numbered from here, one per scene in the plot. <span data-prev="range"></span>`,
        inp("FIRST_SCENE", "num", "w4", 'min="1" max="300"') + ` <span class="muted small">Only scenes in this range are ever written.</span>`) +
      field("TEMPLATE_FILE", "Show file new scenes copy", `A show file saved from your board, so new scenes carry your real settings (EQ, patch…). Drop one in <a href="${showLink(S.show, "files")}">Board & files</a>.`,
        `<select class="inp w12" data-bind="TEMPLATE_FILE" data-type="str"><option value="">Blank QL5 file (factory defaults)</option>${files.map(f => `<option ${SET.v.TEMPLATE_FILE === f ? "selected" : ""}>${esc(f)}</option>`).join("")}
        ${SET.v.TEMPLATE_FILE && !files.includes(SET.v.TEMPLATE_FILE) ? `<option selected>${esc(SET.v.TEMPLATE_FILE)}</option>` : ""}</select>
        ${SET.v.TEMPLATE_FILE && !files.includes(SET.v.TEMPLATE_FILE) ? `<p class="bad small">That file isn't in the show folder.</p>` : ""}`) +
      field("TEMPLATE_SCENE", "Which state of that file", `“current” = the board state saved in the file. Or a stored scene number to copy from.`, inp("TEMPLATE_SCENE", "str", "w4"));
  },
  titles() {
    const rules = SET.v.TITLE_SHORTEN.map(friendly);
    const marks = SET.v.TITLE_MARKS;
    const whens = [...SET.v.CUE_TYPES.map(c => c[0]), "shared", "switch", "early"];
    return field("TITLE_SHORTEN", "Shortening rules", "The board shows 16 characters of each scene name. These rules run in order to shorten names first; then the name is cut at 16.",
      `<table class="et"><tr><th style="width:130px">When the name</th><th>this text</th><th>becomes</th><th></th></tr>${rules.map((r, i) => `<tr data-tsrow>
        <td><select class="inp" data-ts="mode">${[["start", "starts with"], ["end", "ends with"], ["any", "contains"], ["re", "matches pattern"]].map(([m, l]) => `<option value="${m}" ${r.mode === m ? "selected" : ""}>${l}</option>`).join("")}</select></td>
        <td><input class="inp ${r.mode === "re" ? "mono" : ""}" data-ts="find" value="${esc(r.find)}"></td><td><input class="inp" data-ts="rep" value="${esc(r.rep)}"></td>${rowBtns("TITLE_SHORTEN", i, rules.length)}</tr>`).join("")}</table>
        <button class="btn small" data-add="TITLE_SHORTEN" style="margin-top:6px">+ Rule</button>
        <p class="small muted">Spaces count. “matches pattern” is a Python regular expression (for experts).</p>
        <h4 style="margin:12px 0 6px;font-size:13px">Preview with this show's scenes</h4><div class="prev" data-prev="titles"></div>`) +
      field("TITLE_MARKS", "Symbols in front of scene names", "A symbol in the sheets and/or on the board when a scene has something. Board symbols must be plain keyboard characters and count toward the 16.",
        `<table class="et"><tr><th>When the scene has</th><th>Sheet symbol</th><th>Board symbol</th><th>Meaning (for the key)</th><th></th></tr>${marks.map((m, i) => `<tr>
        <td><select class="inp" data-bind="TITLE_MARKS.${i}.0" data-type="str">${whens.map(w => `<option value="${w}" ${m[0] === w ? "selected" : ""}>${w === "shared" ? "shared = Y" : w === "switch" ? "a mic switch" : w === "early" ? "an early-show note" : "a " + w + " cue"}</option>`).join("")}</select></td>
        <td>${inp(`TITLE_MARKS.${i}.1`, "str", "")}</td><td>${inp(`TITLE_MARKS.${i}.2`, "str", "")}</td><td>${inp(`TITLE_MARKS.${i}.3`, "str", "")}</td>${rowBtns("TITLE_MARKS", i, marks.length)}</tr>`).join("")}</table>
        <button class="btn small" data-add="TITLE_MARKS" style="margin-top:6px">+ Symbol</button>`) +
      field("SHARED_NOTE", "Note for shared numbers", "Shown in the notes of a scene marked shared = Y.", inp("SHARED_NOTE", "str", "full"));
  },
  look() {
    const k = SET.v.BOARD_KEY;
    return field("BOARD_KEY", "What each state looks like on the board", `Label: “Name” is replaced by the person's name (8 characters on the board). This is also the key in the SHOW sheet.`,
      `<table class="et"><tr><th>State</th><th>Label</th><th>Color</th><th>Mic</th><th>Meaning</th><th>On the board</th></tr>${k.map((r, i) => `<tr>
        <td><span class="chip st-${r[0]}" style="color:var(--s-ink)">${esc(r[0])}</span></td><td>${inp(`BOARD_KEY.${i}.1`, "str", "")}</td>
        <td><select class="inp" data-bind="BOARD_KEY.${i}.2" data-type="str">${Object.keys(BOARD_COLORS).map(c => `<option ${r[2] === c ? "selected" : ""}>${c}</option>`).join("")}
          ${["keep", "person", "channel"].map(c => `<option ${r[2] === c ? "selected" : ""}>${c}</option>`).join("")}</select></td>
        <td><select class="inp" data-bind="BOARD_KEY.${i}.3" data-type="str">${["on", "off", "keep"].map(c => `<option ${r[3] === c ? "selected" : ""}>${c}</option>`).join("")}</select></td>
        <td>${inp(`BOARD_KEY.${i}.4`, "str", "")}</td><td data-prev="chip" data-i="${i}"></td></tr>`).join("")}</table>
        <p class="small muted">“keep” leaves the board's value alone. “person” / “channel” take the color from the SCRIPT INPUT's People / Channels tab.</p>`);
  },
  mics() {
    const rx = SET.v.RECEIVERS;
    const oc = Object.entries(SET.v.OTHER_CHANNELS);
    return field("RECEIVERS", "Receivers", "Where each transmitter's receiver is (transmitter number = board channel). Leave empty for no Receivers tab.",
      rx.map((r, i) => `<div class="rx"><div class="row"><input class="inp w8" data-bind="RECEIVERS.${i}.1" data-type="str" value="${esc(r[1])}" placeholder="Receiver name">
        <input class="inp w4" list="sigs" data-bind="RECEIVERS.${i}.3" data-type="str" value="${esc(r[3])}" placeholder="Signal">
        <span class="grow"></span><button class="btn small ghost danger" data-rxdel="${i}">Remove receiver</button></div>
        <table class="et" style="margin-top:6px;max-width:420px"><tr><th>Channel</th><th>Slot</th><th></th></tr>${r[0].map((ch, j) => `<tr>
          <td>${inp(`RECEIVERS.${i}.0.${j}`, "num", "", 'min="1" max="72"')}</td><td>${inp(`RECEIVERS.${i}.2.${j}`, "str", "")}</td>
          <td class="x"><button class="btn small ghost" data-slotdel="${i}:${j}">✕</button></td></tr>`).join("")}</table>
        <button class="btn small" data-slotadd="${i}">+ Slot</button></div>`).join("") +
      `<datalist id="sigs"><option>Dante</option><option>Analog</option><option>AES</option></datalist>
       <button class="btn small" data-rxadd>+ Receiver</button><div data-prev="rx" class="small" style="margin-top:8px"></div>`) +
      field("OTHER_CHANNELS", "Other channels with a receiver", "Channels that have a receiver but no column in the plot (a GOD mic, a spare handheld…).",
        `<table class="et" style="max-width:520px"><tr><th style="width:90px">Channel</th><th>What it is</th><th></th></tr>${oc.map(([ch, t]) => `<tr data-ocrow>
        <td><input class="inp" data-oc="k" value="${esc(ch)}"></td><td><input class="inp" data-oc="v" value="${esc(t)}"></td><td class="x"><button class="btn small ghost" data-ocdel="${esc(ch)}">✕</button></td></tr>`).join("")}</table>
        <button class="btn small" data-ocadd>+ Channel</button>`) +
      field("CAST_LAYOUT", "Cast & Mics tab", "", `<div class="choice">${[["by actor", "By actor", "One block per actor, with their mic changes in order."], ["by mic", "By mic", "One row per mic pack."]].map(([v, t, h]) =>
        `<label><input type="radio" name="cl" data-bind="CAST_LAYOUT" data-type="str" value="${v}" ${SET.v.CAST_LAYOUT === v ? "checked" : ""} hidden><b>${t}</b><span class="muted small">${h}</span></label>`).join("")}</div>`);
  },
  run() {
    const rs = new Set(SET.v.RUN_SHEETS);
    return field("RUN_SHEETS", "Which run sheets", "Each is its own tab in the SHOW sheet.", `<div class="choice">
        <label><input type="checkbox" data-rs="changes" ${rs.has("changes") ? "checked" : ""}> <b>Changes</b><span class="muted small">Mics UP / Mics DOWN: what to push on this cue.</span></label>
        <label><input type="checkbox" data-rs="on now" ${rs.has("on now") ? "checked" : ""}> <b>On now</b><span class="muted small">Every mic that's on, and who's onstage with the mic off.</span></label></div>`) +
      field("EXCEPT_LISTS", "Short form", "When it's the shorter list, write it the other way round: “ALL ON except Ch9 Sam” instead of listing every mic.",
        `<label class="row">${inp("EXCEPT_LISTS.changes", "bool")} on the Changes run sheet</label><label class="row">${inp("EXCEPT_LISTS.on now", "bool")} on the On now run sheet</label>`) +
      field("TEXT_COLOR", "Text colors in the run sheets", "", `<div class="row" style="gap:16px">${Object.keys(SET.v.TEXT_COLOR).map(k =>
        `<label class="row" style="gap:6px"><b class="small">${{DOWN: "going down", other: "other"}[k] || k}</b>${inp("TEXT_COLOR." + k, "color")}</label>`).join("")}</div>` +
      field("PLOT_COLORS", "Cell colors of each state", "The SHOW sheet, the PLOT INPUT and the app (mic grid, Show mode, the channel strips) all use these. On / off during the scene uses LINE's.",
        `<div class="row" style="gap:16px">${Object.keys(SET.v.PLOT_COLORS).map(k =>
        `<label class="row" style="gap:6px"><b class="small">${{LINE: "LINE (one line)", OFF: "OFF (onstage)"}[k] || k}</b>${inp("PLOT_COLORS." + k, "color")}</label>`).join("")}</div>`);
  },
  cues() {
    const ct = SET.v.CUE_TYPES, ql = new Set(SET.v.QLAB_CUES), ob = new Set(SET.v.OFF_BOARD_CUES);
    return field("CUE_TYPES,QLAB_CUES,OFF_BOARD_CUES", "Cue types", "A cue line is a type when it starts with it (SQ12: …, LQ 4: …). Each type can also have its own column in the plot (sq, pq, lq…).",
      `<table class="et"><tr><th style="width:90px">Type</th><th>Meaning</th><th>Color</th><th title="its GO cue cell gets the QLab fill">Run from QLab</th><th title="never put in the board's scene comment">Keep off the board</th><th></th></tr>${ct.map((c, i) => `<tr>
        <td><input class="inp mono" data-cuename="${i}" value="${esc(c[0])}"></td><td>${inp(`CUE_TYPES.${i}.1`, "str", "")}</td><td>${inp(`CUE_TYPES.${i}.2`, "color")}</td>
        <td style="text-align:center"><input type="checkbox" data-set="QLAB_CUES" data-ctype="${esc(c[0])}" ${ql.has(c[0]) ? "checked" : ""}></td>
        <td style="text-align:center"><input type="checkbox" data-set="OFF_BOARD_CUES" data-ctype="${esc(c[0])}" ${ob.has(c[0]) ? "checked" : ""}></td>${rowBtns("CUE_TYPES", i, ct.length)}</tr>`).join("")}</table>
        <button class="btn small" data-add="CUE_TYPES" style="margin-top:6px">+ Cue type</button>`) +
      field("QLAB_FILL", "QLab fill", "The fill of a GO cue cell when the scene has a QLab cue.", `<span class="row">${inp("QLAB_FILL", "color")}<span class="chip" data-prev="fill">SQ12: Thunder</span></span>`);
  },
  layout() {
    const L = SET.v.LAYOUT;
    return field("SCREEN_WIDTH", "Your screen", "Tabs too wide for this are zoomed out to fit (most useful for the Mic Grid with many channels).",
      `<div class="row">${SCREENS.map(([n, w]) => `<button class="btn small ${SET.v.SCREEN_WIDTH === w ? "primary" : ""}" data-preset="${w}">${n}</button>`).join("")}
        <span class="row" style="gap:4px">${inp("SCREEN_WIDTH", "num", "w4")} px</span></div>`) +
      field("LAYOUT", "Tab layout", "Per tab of the SHOW sheet: zoom, and each column's width (in characters) and font size. Widths you drag in Excel are lost on the next run, so change them here.",
        Object.keys(L).map(tab => `<details class="rx"><summary><b>${TAB_NAMES[tab] || esc(tab)}</b> <span class="muted small">zoom ${L[tab].zoom}%</span></summary>
          <div class="row" style="margin:8px 0"><span class="small">Zoom</span><input type="range" min="40" max="200" step="5" data-bind="LAYOUT.${tab}.zoom" data-type="num" value="${L[tab].zoom}" style="width:200px">
          ${inp(`LAYOUT.${tab}.zoom`, "num", "w4")}%</div>
          ${L[tab].cols ? `<table class="et" style="max-width:460px"><tr><th>Column</th><th>Width</th><th>Font size</th></tr>${Object.keys(L[tab].cols).map(c => `<tr><td>${COL_NAMES[c] || esc(c)}</td>
            <td>${inp(`LAYOUT.${tab}.cols.${c}.0`, "num", "", 'min="2" max="200"')}</td><td>${inp(`LAYOUT.${tab}.cols.${c}.1`, "num", "", 'min="6" max="40"')}</td></tr>`).join("")}</table>` : ""}</details>`).join(""));
  },
  file() {
    const i = SET.info;
    return `<div class="field">${i.hand_written ? `<p class="warn" style="margin-top:0">This show's settings file was written by hand. Saving here rewrites it with the same settings in the app's format;
      the original is kept once as <code>show_settings (hand-written).py</code>.</p>` : ""}
      <p class="muted" style="margin-top:0">The settings live in <code>${esc(S.show)}/show_settings.py</code>, a plain text file the scripts read. You can edit it here or in any text editor.</p>
      <details><summary>Edit the file directly</summary>${rawEditor(i.text || "")}</details></div>`;
  },
};
function previews() {
  const el = SET.el;
  const p = k => $(`[data-prev=${k}]`, el);
  if (p("range")) {
    const n = SET.scenes.length;
    const last = SET.v.FIRST_SCENE + n - 1;
    p("range").innerHTML = n ? `This show: QL ${SET.v.FIRST_SCENE}–${last} (${n} scenes).` +
      (last > 300 ? ` <b class="bad">Past the board's last scene (300): use ${301 - n} or lower.</b>` : "") : "";
  }
  if (p("titles")) {
    if (!SET.scenes.length) p("titles").innerHTML = `<p class="muted" style="padding:8px">No scenes to preview yet.</p>`;
    else {
      const rows = SET.scenes.map(s => {
        const r = shortTitle(s.title);
        if (r.err) return `<tr><td colspan="3" class="bad">${esc(r.err)}</td></tr>`;
        const cut = r.t.length > 16;
        return `<tr><td class="muted">${s.n}</td><td>${esc(s.title)}</td><td><span class="boardtitle ${cut ? "cut" : ""}">${esc(r.t.slice(0, 16).padEnd(16))}</span>${cut ? ` <span class="small warn">cut: “${esc(r.t.slice(16))}”</span>` : ""}</td></tr>`;
      });
      const n = SET.scenes.filter(s => (shortTitle(s.title).t || "").length > 16).length;
      p("titles").innerHTML = `<table class="t"><tr><th>QL</th><th>Scene</th><th>On the board ${n ? `<span class="warn">(${n} cut)</span>` : "(all fit)"}</th></tr>${rows.join("")}</table>
        <p class="small muted" style="padding:0 8px">Symbols (like ~ for a sound cue) also go in front and count toward the 16.</p>`;
    }
  }
  $$("[data-prev=chip]", el).forEach(td => {
    const r = SET.v.BOARD_KEY[+td.dataset.i];
    const col = BOARD_COLORS[r[2]] || "#888";
    const lab = r[1] === "keep" ? "(kept)" : r[1].replace("Name", "Annabel").slice(0, 8);
    td.innerHTML = `<span class="chip" style="background:${col};color:${r[2] === "Yellow" || r[2] === "Cyan" ? "#111" : "#fff"}">${esc(lab)}</span> <span class="small muted">${r[3] === "on" ? "mic on" : r[3] === "off" ? "muted" : ""}</span>`;
  });
  if (p("rx")) {
    const covered = new Set([...SET.v.RECEIVERS.flatMap(r => r[0]), ...Object.keys(SET.v.OTHER_CHANNELS).map(Number)]);
    const all = SET.v.RECEIVERS.flatMap(r => r[0]);
    const dup = all.filter((c, i) => all.indexOf(c) !== i);
    const missing = SET.board.filter(b => !covered.has(b));
    p("rx").innerHTML = !SET.v.RECEIVERS.length ? `<span class="muted">No receivers: the SHOW sheet has no Receivers tab.</span>` :
      (missing.length ? `<span class="warn">Plot channels without a receiver: ${missing.join(", ")}</span>` : `<span class="ok">Every plot channel has a receiver. ✓</span>`) +
      (dup.length ? ` <span class="bad">Channel ${[...new Set(dup)].join(", ")} is listed twice.</span>` : "");
  }
  if (p("fill")) p("fill").style.background = "#" + SET.v.QLAB_FILL;
}
function rawEditor(text) {
  return `<textarea class="inp full mono" id="rawtext" rows="18" spellcheck="false" style="margin-top:8px">${esc(text)}</textarea>
    <div class="row" style="margin-top:8px"><button class="btn" data-rawsave>Save the file</button><span class="muted small">Checked before it's saved. Unsaved form changes above are lost.</span></div>`;
}
function bindRaw(v) { v.addEventListener("click", onSetClick); }
async function saveRaw() {
  const r = await post("settings_text", {show: S.show, text: $("#rawtext").value});
  if (!r.ok) return modal({title: "Not saved", html: `<pre class="log">${esc(r.out)}</pre>`});
  toast("Saved the file", "ok");
  markTab("settings", false);
  settingsPage(SET.el, S.gen);
}
