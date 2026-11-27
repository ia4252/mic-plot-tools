"use strict";
// The PLOT INPUT editor: a spreadsheet-style grid of the Plot tab, with a panel for the selected cell.
// Mic cells are stored exactly as in Excel ("LEAD Ana (Queen) | solo: ..."); the app only helps you write them.

const MID_SYM = {"ON-OFF": "↘", "OFF-ON": "↗", "ON-OFF-ON": "↕", "OFF-ON-OFF": "↕"};   // mic changes during the scene
const MID_SAYS = {"ON-OFF": "on at the GO, goes OFF during the scene", "OFF-ON": "off at the GO, goes ON during the scene",
  "ON-OFF-ON": "on at the GO, goes off and on again", "OFF-ON-OFF": "off at the GO, goes on and off again"};
const ON_AT_GO = new Set(["ON", "LEAD", "LINE", "ON-OFF", "ON-OFF-ON"]);
const STATES = ["ON", "LEAD", "LINE", "OFF", "SWITCH", "OUT", "ON-OFF", "OFF-ON", "ON-OFF-ON", "OFF-ON-OFF"];
const STATE_INFO = {ON: ["On", "O"], LEAD: ["Lead", "L"], LINE: ["One line", "I"], OFF: ["On stage, off", "F"], SWITCH: ["Switch", "S"], OUT: ["Offstage", "X"],
  "ON-OFF": ["↘ on, goes off", "-"], "OFF-ON": ["↗ off, goes on", "+"], "ON-OFF-ON": ["↕ on, off, on…", "!"], "OFF-ON-OFF": ["↕ off, on, off…", "?"]};
const KEY_STATE = {o: "ON", l: "LEAD", i: "LINE", f: "OFF", s: "SWITCH", x: "OUT", "-": "ON-OFF", "+": "OFF-ON", "=": "OFF-ON", "!": "ON-OFF-ON", "?": "OFF-ON-OFF"};
const NOTE_KINDS = [["solo", "♪ solo"], ["line", "★ line"], ["when", "⏱ when (mid-scene)"], ["page", "📄 page"], ["early shows", "† early shows"], ["question", "? question"], ["note", "✎ note"]];
const NOTE_ALIAS = {q: "question"};
const NOTE_FLAG = {solo: "♪", line: "★", when: "⏱", page: "📄", "early shows": "†", question: "?", note: "✎"};
// a cue's script page, from the end of its text: "SQ12: Thunder (2.41)" (act.page), "(p41)" or "(41)" -> {text, page}
function cuePage(t) {        // also the "taken on" text after " | ": {text, page, act, go}
  const [main, ...rest] = String(t).split(" | ");
  const go = rest.join(" | ").trim();
  const m = main.match(/^(.*?)\s*\((?:(\d+)\.(\d+[a-z]?)|p\.?\s*(\d+[a-z]?)|(\d+[a-z]?))\)\s*$/i);
  if (!m) return {text: main, page: "", go};
  return {text: m[1], page: m[3] || m[4] || m[5], act: m[2] || "", go};
}
const pageTag = pg => pg ? ` <span class="pgtag">p${esc(pg)}</span>` : "";
const COLW = {ql: 50, act: 46, scene: 210, page: 54, cue: 230, sq: 190, pq: 190, lq: 190, band: 190, shared: 64, notes: 210, text: 150, ch: 124};
const OPTIONAL = ["ql", "page", "cue", "sq", "pq", "lq", "band", "shared", "notes"];
const COL_HELP = {
  ql: ["QL no.", "Optional. Fill it in to give this scene a fixed QL number; the scenes after it count on from there. A cut scene leaves a gap this way instead of renumbering everything after it."],
  act: ["Act", "Act number (1, 2…). A bar is drawn where it changes. Blank = same as above."],
  scene: ["Scene / song", "The scene name. Board titles are 16 characters: see Settings › Board titles for shortening."],
  page: ["Script page", "Any text, e.g. 42 or 1.12. Shown in the run sheets' Pg column."],
  cue: ["GO cue", "What you take the scene on. Also the scene comment on the board (32 characters). Several cues: one per line.\nA line starting with a cue type gets its color: LQ 12: …, FADE: …, BAND: …"],
  sq: ["Sound cues", "QLab sound cues, one per line, e.g. SQ12: Thunder (1.4)"],
  pq: ["Projection cues", "Projection cues, one per line, e.g. PQ4: Moon (2.10)"],
  lq: ["Light cues", "One per line, e.g. LQ 44: blackout"],
  band: ["Band cues", "One per line"],
  shared: ["Shared number", "Y = shared-lead / ensemble number (◆ in the SHOW sheet). Press Y or N."],
  notes: ["Notes", "Anything else about the scene, one per line. A note with a ? also goes to Questions."],
  text: ["Text", "An extra column. The scripts ignore it."],
};
const E = {d: null, sel: {r: 0, c: 0, r2: 0, c2: 0}, undo: [], redo: [], find: "", vis: [], D: null, cells: [], el: null};

// ---------- mic cell text <-> parts (same rules as make_sheets.py parse_cell)
function parseMic(v) {
  v = v || "";
  const parts = v.split("|").map(s => s.trim());
  const main = parts.shift() || "";
  const sp = main.indexOf(" ");
  const word = sp < 0 ? main : main.slice(0, sp);
  const rest = sp < 0 ? "" : main.slice(sp + 1).trim();
  let st = word.toUpperCase() || "OUT";
  if (/^(ON|OFF)(-(ON|OFF))+$/.test(st)) {          // ON-OFF-ON-OFF… -> the 3-step form, by how it starts
    const s = st.split("-");
    if (s.every((x, k) => !k || x !== s[k - 1])) st = s.length === 2 ? st : (s[0] === "ON" ? "ON-OFF-ON" : "OFF-ON-OFF");
  }
  const m = rest.match(/^(.*?)\s*\((.*)\)\s*$/);
  let name = m ? m[1].trim() : rest, role = m ? m[2].trim() : "", frm = "", to = "";
  if (st === "SWITCH") {
    const k = name.indexOf(">");
    if (k >= 0) { frm = name.slice(0, k).trim(); to = name.slice(k + 1).trim(); } else frm = name.trim();
  }
  const notes = parts.filter(p => p).map(p => {
    const k = p.indexOf(":");
    const kind = k >= 0 ? p.slice(0, k).trim().toLowerCase() : "";
    if (k >= 0 && (NOTE_FLAG[kind] || NOTE_ALIAS[kind])) return {kind: NOTE_ALIAS[kind] || kind, text: p.slice(k + 1).trim()};
    return {kind: p.includes("?") ? "question" : "note", text: p};
  });
  return {st, name, role, frm, to, notes, bad: !STATES.includes(st), word};
}
function composeMic(p) {
  const st = p.st || "OUT";
  const who = st === "SWITCH" ? (p.frm || p.to ? (p.frm + (p.to ? " > " + p.to : "")).trim() : "") : p.name;
  if (st === "OUT" && !who && !p.notes.length) return "";
  const main = st + (who ? " " + who + (p.role && st !== "SWITCH" ? ` (${p.role})` : "") : "");
  return [main, ...p.notes.filter(n => n.text.trim()).map(n => `${n.kind}: ${n.text.trim()}`)].join(" | ");
}

// ---------- worked-out values for showing the grid (QL numbers, acts, inherited names)
function derive() {
  const {rows, columns} = E.d;
  const sc = columns.findIndex(c => c.kind === "scene"), ac = columns.findIndex(c => c.kind === "act"), qc = columns.findIndex(c => c.kind === "ql");
  const ql = [], actStart = [];
  let n = E.d.first, prev = null;
  rows.forEach((r, i) => {
    const on = sc >= 0 && (r[sc] || "").trim();
    const fixed = qc >= 0 && /^\d+$/.test((r[qc] || "").trim()) ? +r[qc] : null;
    if (on && fixed !== null) n = fixed;
    ql[i] = on ? n++ : null;
    if (!on) { actStart[i] = false; return; }
    const a = (ac >= 0 && (r[ac] || "").trim()) || prev || "1";
    actStart[i] = prev !== null && a !== prev;
    prev = a;
  });
  const mic = {};
  columns.forEach((c, ci) => {
    if (c.kind !== "ch") return;
    const parsed = rows.map(r => parseMic(r[ci]));
    let owner = "";
    mic[ci] = parsed.map((p, i) => {
      if (ql[i] === null || p.bad) return {...p, inh: ""};
      if (p.st === "SWITCH") {
        let to = p.to;
        if (!to || to === "?") for (let k = i + 1; k < rows.length; k++) {
          const o = parsed[k]; if (ql[k] !== null && o.st !== "SWITCH" && o.name && !o.bad) { to = o.name; break; }
        }
        return {...p, inhFrom: p.frm && p.frm !== "?" ? p.frm : owner, inhTo: to || ""};
      }
      if (p.name) owner = p.name;
      return {...p, inh: p.name ? "" : owner};
    });
  });
  return {ql, actStart, mic, sc};
}

// ---------- loading / saving
async function plotEditor(v, g) {
  v.innerHTML = `<div class="page"><div class="empty"><span class="spin"></span></div></div>`;
  const d = await api("/api/plot?" + showQ());
  if (g !== S.gen) return;
  if (d.missing) {
    v.innerHTML = `<div class="page"><div class="card"><h3>No PLOT INPUT yet</h3><p>Make one from a color-coded plot in
      <a href="${showLink(S.show, "files")}">Board & files</a>, or start a new show with the <a href="#/new">New show</a> steps.</p></div></div>`;
    return;
  }
  if (d.ok === false) { v.innerHTML = `<div class="page"><div class="card bad">${esc(d.out)}</div></div>`; return; }
  E.d = d; E.undo = []; E.redo = []; E.find = ""; E.el = v; E.check = "";
  E.sel = {r: 0, c: 1, r2: 0, c2: 1};
  markTab("plot", false);
  S.savers.plot = savePlot;
  drawEditor();
  if (S.jump) {
    const {n, ch} = S.jump; S.jump = null;
    const r = E.D.ql.indexOf(n);
    const c = ch ? E.vis.findIndex(ci => E.d.columns[ci].ch === ch) : E.vis.findIndex(ci => E.d.columns[ci].kind === "scene");
    if (r >= 0 && c >= 0) { E.sel = {r, c, r2: r, c2: c}; updateSel(true); }
  }
}
async function savePlot() {
  const body = {show: S.show, mtime: E.d.mtime, columns: E.d.columns, rows: E.d.rows, notes: E.d.notes, cast: E.d.cast};
  const r = await post("plot_save", body);
  if (!r.ok) { modal({title: "Not saved", html: `<p class="bad">${esc(r.out)}</p>`}); return false; }
  E.d.mtime = r.mtime;
  E.check = r.check || "";
  markTab("plot", false);
  toast(r.check ? "Saved, but the plot has a problem: see the red bar" : "Saved", r.check ? "bad" : "ok");
  drawBanner(); drawToolbarState(); refreshTop();
  return true;
}
function snap() {
  E.undo.push(JSON.stringify({c: E.d.columns, r: E.d.rows, n: E.d.notes, k: E.d.cast}));
  if (E.undo.length > 200) E.undo.shift();
  E.redo = [];
  markTab("plot", true);
}
function restore(json) {
  const o = JSON.parse(json);
  E.d.columns = o.c; E.d.rows = o.r; E.d.notes = o.n; E.d.cast = o.k;
}
function undo(dir) {
  const from = dir > 0 ? E.redo : E.undo, to = dir > 0 ? E.undo : E.redo;
  if (!from.length) return;
  to.push(JSON.stringify({c: E.d.columns, r: E.d.rows, n: E.d.notes, k: E.d.cast}));
  restore(from.pop());
  markTab("plot", true);
  clampSel(); drawGrid();
}

// ---------- drawing
function drawEditor() {
  const p = S.prefs;
  const hide = new Set(p.plotHide || []);
  E.vis = E.d.columns.map((c, i) => i).filter(i => !hide.has(E.d.columns[i].kind) || E.d.columns[i].kind === "scene");
  E.el.innerHTML = `<div class="ed ${p.plotInsp === false ? "noinsp" : ""}"><div class="edmain">
    <div class="toolbar">
      <button class="btn primary" id="e-save">Save <span class="k">⌘S</span></button>
      <button class="btn ghost" id="e-undo" title="Undo (⌘Z)">↶</button><button class="btn ghost" id="e-redo" title="Redo (⇧⌘Z)">↷</button>
      <span class="sep"></span>
      <button class="btn" id="e-add" title="Add a scene below the selected one">+ Scene</button>
      <button class="btn" id="e-list" title="Add many scenes at once">+ Scenes from a list</button>
      <button class="btn ghost" id="e-up" title="Move the selected scenes up">↑</button><button class="btn ghost" id="e-dn" title="Move the selected scenes down">↓</button>
      <button class="btn ghost danger" id="e-del" title="Delete the selected scenes">Delete scene</button>
      <span class="sep"></span>
      <button class="btn" id="e-cols">Columns</button><button class="btn" id="e-cast">Cast</button><button class="btn" id="e-notes">Notes</button>
      <span class="sep"></span>
      <input type="search" id="e-find" placeholder="Find…" value="${esc(E.find)}">
      <span class="grow"></span>
      <select class="inp" id="e-zoom" title="Text size">${[["11px", "Small"], ["13px", "Normal"], ["15px", "Large"], ["17px", "Larger"]].map(([z, l]) =>
        `<option value="${z}" ${(p.plotZoom || "13px") === z ? "selected" : ""}>${l}</option>`).join("")}</select>
      <button class="btn ghost" id="e-insp" title="Show / hide the side panel">▥</button>
      <button class="btn ghost" id="e-xl" title="Open the PLOT INPUT in Excel">Excel</button>
    </div>
    <div id="e-banner"></div>
    <div class="gridwrap" id="gw" tabindex="0"><table class="grid" id="grid"></table></div></div>
    <aside class="insp" id="insp"></aside></div>`;
  document.documentElement.style.setProperty("--gz", p.plotZoom || "13px");
  const on = (id, f) => { $(id).onclick = f; };
  on("#e-save", savePlot);
  on("#e-undo", () => undo(-1)); on("#e-redo", () => undo(1));
  on("#e-add", addScene); on("#e-list", addSceneList);
  on("#e-up", () => moveRows(-1)); on("#e-dn", () => moveRows(1)); on("#e-del", deleteRows);
  on("#e-cols", columnsDialog); on("#e-cast", castDialog); on("#e-notes", notesDialog);
  on("#e-insp", () => { savePrefs({plotInsp: S.prefs.plotInsp === false}); drawEditor(); });
  on("#e-xl", async () => {
    if (S.dirty.plot && !(await ask("Unsaved changes", "Excel shows the file as last saved. Save first?", "Save and open"))) return;
    if (S.dirty.plot && !(await savePlot())) return;
    openFile(E.d.path);
    toast("Edit in Excel or here, not both at once. After saving in Excel, reload this tab.", "", 6000);
  });
  $("#e-zoom").onchange = e => { savePrefs({plotZoom: e.target.value}); document.documentElement.style.setProperty("--gz", e.target.value); };
  $("#e-find").oninput = e => { E.find = e.target.value.trim().toLowerCase(); drawGrid(); };
  $("#e-find").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); findNext(); } };
  const gw = $("#gw");
  gw.addEventListener("mousedown", gridMouseDown);
  gw.addEventListener("mouseover", e => { if (e.buttons === 1 && E.dragging) { const t = cellOf(e.target); if (t) { E.sel.r2 = t.r; E.sel.c2 = t.c; updateSel(); } } });
  document.addEventListener("mouseup", () => { E.dragging = false; });
  gw.addEventListener("dblclick", e => { const t = cellOf(e.target); if (t) startEdit(); });
  drawGrid();
  drawBanner();
}
function drawBanner() {
  const b = $("#e-banner");
  if (!b) return;
  const msgs = [];
  if (E.d.excel_open) msgs.push(`<div class="banner warn">Excel has this PLOT INPUT open. Close it there before saving here (the app won't save over it).</div>`);
  if (E.check) msgs.push(`<div class="banner bad"><b>The scripts can't read the plot:</b> ${esc(E.check)}</div>`);
  const D = E.D;
  if (D) {
    let bad = 0, ign = 0;
    E.d.rows.forEach((r, i) => {
      if (D.ql[i] === null) ign++;
      for (const ci in D.mic) if (D.mic[ci][i].bad) bad++;
    });
    if (bad) msgs.push(`<div class="banner bad">${bad} mic cell${bad > 1 ? "s don't" : " doesn't"} start with a state (ON, LEAD, LINE, OFF, SWITCH, OUT): they're outlined in red.</div>`);
    if (ign) msgs.push(`<div class="banner warn">${ign} row${ign > 1 ? "s have" : " has"} no scene name, so the scripts skip ${ign > 1 ? "them" : "it"} (faded).</div>`);
  }
  b.innerHTML = msgs.join("");
}
function drawToolbarState() {
  const u = $("#e-undo"), r = $("#e-redo");
  if (u) u.disabled = !E.undo.length;
  if (r) r.disabled = !E.redo.length;
}
function drawGrid() {
  E.D = derive();
  const {ql, actStart, mic} = E.D;
  const cols = E.d.columns;
  const cast = new Set((E.d.cast || []).map(c => c.actor));
  let h = `<colgroup><col style="width:46px">${E.vis.map(ci => `<col style="width:${COLW[cols[ci].kind] || 150}px">`).join("")}</colgroup>`;
  h += `<thead><tr><th class="ql" title="QL scene number">QL</th>${E.vis.map((ci, c) => {
    const col = cols[ci];
    const t = col.kind === "ch" ? `ch${col.ch}${col.mic !== col.ch ? `<small>mic ${col.mic}</small>` : `<small>${esc(nameOn(col.ch))}</small>`}` : esc(COL_HELP[col.kind]?.[0] || col.head);
    return `<th class="k-${col.kind}" data-col="${c}" title="${esc(col.head)}">${t}</th>`;
  }).join("")}</tr></thead><tbody>`;
  E.d.rows.forEach((row, r) => {
    h += `<tr class="${actStart[r] ? "actstart" : ""} ${ql[r] === null ? "ignored" : ""}"><td class="ql" data-row="${r}">${ql[r] ?? "–"}</td>`;
    E.vis.forEach((ci, c) => {
      const col = cols[ci], val = row[ci] || "";
      const hit = E.find && val.toLowerCase().includes(E.find) ? " hit" : "";
      if (col.kind === "ch") {
        const p = mic[ci][r];
        if (p.bad) { h += `<td class="ch badcell${hit}" data-r="${r}" data-c="${c}" title="'${esc(p.word)}' isn't a state"><div class="v">${esc(val)}</div></td>`; return; }
        let inner = "";
        if (p.st === "SWITCH") {
          inner = `<span class="stw">SWITCH</span><span class="nm ${p.frm ? "" : "inh"}">${esc(p.inhFrom || "?")}</span> → <span class="nm ${p.to ? "" : "inh"}">${esc(p.inhTo || "?")}</span>`;
        } else if (p.st !== "OUT" || p.name) {
          const who = p.name || p.inh;
          inner = `<span class="stw">${p.st === "OUT" ? "" : (MID_SYM[p.st] || "") + " " + p.st}</span><span class="nm ${p.name ? "" : "inh"}">${esc(who || (p.st === "OUT" ? "" : "?"))}</span>${p.role ? ` <span class="rl">(${esc(p.role)})</span>` : ""}`;
        }
        const flags = p.notes.map(n => NOTE_FLAG[n.kind] || "✎").join("");
        h += `<td class="ch st-${p.st}${hit}" data-r="${r}" data-c="${c}" title="${esc(val)}">${inner}${flags ? `<span class="fl">${flags}</span>` : ""}</td>`;
      } else if (col.kind === "shared") {
        h += `<td class="${hit}" data-r="${r}" data-c="${c}" style="text-align:center">${/^y/i.test(val) ? "◆" : ""}</td>`;
      } else {
        h += `<td class="k-${col.kind}${hit}" data-r="${r}" data-c="${c}"><div class="v">${esc(val)}</div></td>`;
      }
    });
    h += "</tr>";
  });
  if (!E.d.rows.length) h += `<tr><td></td><td colspan="${E.vis.length}" style="padding:20px;color:var(--mute)">No scenes yet: press <b>+ Scene</b> or <b>+ Scenes from a list</b>.</td></tr>`;
  h += "</tbody>";
  const t = $("#grid");
  t.innerHTML = h;
  t.style.width = (46 + E.vis.reduce((w, ci) => w + (COLW[cols[ci].kind] || 150), 0)) + "px";
  E.cells = E.d.rows.map(() => []);
  $$("td[data-r]", t).forEach(td => { E.cells[+td.dataset.r][+td.dataset.c] = td; });
  $$("th[data-col]", t).forEach(th => th.onclick = () => { E.sel = {r: 0, c: +th.dataset.col, r2: E.d.rows.length - 1, c2: +th.dataset.col}; updateSel(); });
  $$("td.ql[data-row]", t).forEach(td => td.onclick = e => {
    const r = +td.dataset.row;
    E.sel = e.shiftKey ? {...E.sel, r2: r, c: 0, c2: E.vis.length - 1} : {r, c: 0, r2: r, c2: E.vis.length - 1};
    updateSel();
  });
  updateSel();
  drawBanner();
  drawToolbarState();
}
function nameOn(ch) {
  const c = (E.d.cast || []).find(x => +x.ch === ch);
  return c ? c.actor : "";
}
const range = () => {
  const s = E.sel;
  return {r0: Math.min(s.r, s.r2), r1: Math.max(s.r, s.r2), c0: Math.min(s.c, s.c2), c1: Math.max(s.c, s.c2)};
};
function clampSel() {
  const R = Math.max(0, E.d.rows.length - 1), C = Math.max(0, E.vis.length - 1);
  for (const k of ["r", "r2"]) E.sel[k] = Math.min(Math.max(0, E.sel[k]), R);
  for (const k of ["c", "c2"]) E.sel[k] = Math.min(Math.max(0, E.sel[k]), C);
}
function updateSel(scroll) {
  $$("#grid td.sel, #grid td.cur").forEach(td => td.classList.remove("sel", "cur"));
  if (!E.d.rows.length) { drawInspector(); return; }
  clampSel();
  const {r0, r1, c0, c1} = range();
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) E.cells[r]?.[c]?.classList.add("sel");
  const cur = E.cells[E.sel.r2]?.[E.sel.c2];
  if (cur) {
    cur.classList.add("cur");
    if (scroll !== false) {
      const gw = $("#gw"), a = cur.getBoundingClientRect(), b = gw.getBoundingClientRect();
      const left = 46 + (E.vis.length > 1 ? COLW.scene : 0);
      if (a.top < b.top + 40) gw.scrollTop -= b.top + 40 - a.top;
      else if (a.bottom > b.bottom) gw.scrollTop += a.bottom - b.bottom;
      if (a.left < b.left + left && !cur.classList.contains("k-scene")) gw.scrollLeft -= b.left + left - a.left;
      else if (a.right > b.right) gw.scrollLeft += a.right - b.right;
    }
  }
  drawInspector();
}
function cellOf(t) {
  const td = t.closest && t.closest("td[data-r]");
  return td ? {r: +td.dataset.r, c: +td.dataset.c} : null;
}
function gridMouseDown(e) {
  const t = cellOf(e.target);
  if (!t) return;
  if (E.editing) commitEdit();
  if (e.shiftKey) { E.sel.r2 = t.r; E.sel.c2 = t.c; } else E.sel = {r: t.r, c: t.c, r2: t.r, c2: t.c};
  E.dragging = true;
  updateSel(false);
  $("#gw").focus({preventScroll: true});
  e.preventDefault();
}
const curCol = () => E.d.columns[E.vis[E.sel.r2 === undefined ? 0 : E.sel.c2]];
const curRow = () => E.sel.r2;

// ---------- changing cells
function setCell(r, c, val) {          // c = visible column index
  const ci = E.vis[c];
  E.d.rows[r][ci] = val;
}
function eachSel(fn) {
  const {r0, r1, c0, c1} = range();
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) fn(r, c, E.d.columns[E.vis[c]]);
}
function applyState(st) {
  snap();
  eachSel((r, c, col) => {
    if (col.kind !== "ch") return;
    const ci = E.vis[c];
    let p = parseMic(E.d.rows[r][ci]);
    if (p.bad) p = {st: "OUT", name: "", role: "", frm: "", to: "", notes: []};
    if (p.st === "SWITCH" && st !== "SWITCH") { p.name = ""; p.role = ""; }
    if (st === "SWITCH" && p.st !== "SWITCH") { p.frm = ""; p.to = ""; }
    p.st = st;
    if (!["SWITCH", "OUT"].includes(st) && !p.name && !(E.D.mic[ci][r].inh)) {
      const c2 = (E.d.cast || []).find(x => +x.ch === col.ch);
      if (c2) { p.name = c2.actor; p.role = c2.role || ""; }
    }
    E.d.rows[r][ci] = composeMic(p);
  });
  drawGrid();
}
function clearSel() {
  snap();
  eachSel((r, c) => setCell(r, c, ""));
  drawGrid();
}
function fillDown() {
  const {r0, r1} = range();
  if (r1 === r0) return;
  snap();
  eachSel((r, c) => { if (r > r0) setCell(r, c, E.d.rows[r0][E.vis[c]] || ""); });
  drawGrid();
}
function blankRow(like) {
  const r = E.d.columns.map(() => "");
  const ac = E.d.columns.findIndex(c => c.kind === "act");
  if (like && ac >= 0) r[ac] = like[ac] || "";
  return r;
}
function addScene() {
  snap();
  const at = E.d.rows.length ? range().r1 + 1 : 0;
  E.d.rows.splice(at, 0, blankRow(E.d.rows[at - 1]));
  const sc = E.vis.findIndex(ci => E.d.columns[ci].kind === "scene");
  drawGrid();
  E.sel = {r: at, c: sc, r2: at, c2: sc};
  updateSel();
  startEdit();
}
function addSceneList() {
  modal({title: "Add scenes from a list", html: `<p class="muted">One scene per line, in show order. A line like <code>Act 2</code> starts the next act.
    You can paste a column from a spreadsheet; a second column (tab) is the script page.</p>
    <textarea class="inp full" rows="12" id="sl"></textarea>
    <label class="row small" style="margin-top:8px"><input type="radio" name="where" value="after" ${E.d.rows.length ? "checked" : ""}> after the selected scene
    <input type="radio" name="where" value="end" ${E.d.rows.length ? "" : "checked"}> at the end</label>`,
    buttons: [{label: "Cancel"}, {label: "Add them", primary: true, onClick: m => {
      const list = parseSceneList($("#sl", m).value);
      if (!list.length) return;
      snap();
      const cols = E.d.columns, idx = k => cols.findIndex(c => c.kind === k);
      const rows = list.map(s => { const r = cols.map(() => ""); if (idx("act") >= 0) r[idx("act")] = String(s.act); r[idx("scene")] = s.title; if (idx("page") >= 0) r[idx("page")] = s.page; return r; });
      const at = $("input[name=where]:checked", m).value === "end" || !E.d.rows.length ? E.d.rows.length : range().r1 + 1;
      E.d.rows.splice(at, 0, ...rows);
      drawGrid();
      toast(`Added ${rows.length} scenes`, "ok");
    }}]});
}
async function deleteRows() {
  if (!E.d.rows.length) return;
  const {r0, r1} = range();
  const n = r1 - r0 + 1;
  const names = E.d.rows.slice(r0, r1 + 1).map(r => r[E.D.sc]).filter(Boolean);
  if (!(await ask("Delete " + (n > 1 ? n + " scenes" : "this scene") + "?", names.length ? esc(names.join(", ")) + "<br><span class='muted small'>You can undo this (⌘Z) until you leave the tab.</span>" : "", "Delete", true))) return;
  snap();
  E.d.rows.splice(r0, n);
  E.sel = {r: r0, c: E.sel.c, r2: r0, c2: E.sel.c};
  drawGrid();
}
function moveRows(dir) {
  const {r0, r1} = range();
  if (dir < 0 ? r0 === 0 : r1 >= E.d.rows.length - 1) return;
  snap();
  const block = E.d.rows.splice(r0, r1 - r0 + 1);
  E.d.rows.splice(r0 + dir, 0, ...block);
  E.sel.r += dir; E.sel.r2 += dir;
  drawGrid();
}

// ---------- typing in a cell
function startEdit(initial) {
  if (!E.d.rows.length) return;
  const td = E.cells[E.sel.r2]?.[E.sel.c2];
  if (!td) return;
  const col = curCol();
  if (col.kind === "shared") { toggleShared(); return; }
  const gw = $("#gw"), a = td.getBoundingClientRect(), b = gw.getBoundingClientRect();
  const ta = document.createElement("textarea");
  ta.className = "cellin";
  ta.value = initial !== undefined ? initial : E.d.rows[E.sel.r2][E.vis[E.sel.c2]] || "";
  ta.style.left = (a.left - b.left + gw.scrollLeft) + "px";
  ta.style.top = (a.top - b.top + gw.scrollTop) + "px";
  ta.style.width = Math.max(a.width, col.kind === "ch" ? 280 : 260) + "px";
  ta.style.height = Math.max(a.height, 84) + "px";
  gw.append(ta);
  E.editing = {ta, r: E.sel.r2, c: E.sel.c2};
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
  ta.onkeydown = e => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelEdit(); return; }
    if (e.key === "Enter" && (e.shiftKey || e.altKey)) { e.preventDefault(); ta.setRangeText("\n", ta.selectionStart, ta.selectionEnd, "end"); return; }
    if (e.key === "Enter") { e.preventDefault(); commitEdit(); move(1, 0); return; }
    if (e.key === "Tab") { e.preventDefault(); commitEdit(); move(0, e.shiftKey ? -1 : 1); }
  };
  ta.onblur = () => setTimeout(() => { if (E.editing && E.editing.ta === ta) commitEdit(); }, 0);
}
function commitEdit() {
  const ed = E.editing;
  if (!ed) return;
  E.editing = null;
  const v = ed.ta.value.replace(/\s+$/, "");
  ed.ta.remove();
  if (v !== (E.d.rows[ed.r][E.vis[ed.c]] || "")) {
    snap();
    setCell(ed.r, ed.c, v);
    drawGrid();
  }
  $("#gw")?.focus({preventScroll: true});
}
function cancelEdit() {
  if (!E.editing) return;
  E.editing.ta.remove();
  E.editing = null;
  $("#gw")?.focus({preventScroll: true});
}
function toggleShared(force) {
  snap();
  eachSel((r, c, col) => { if (col.kind === "shared") setCell(r, c, force !== undefined ? force : (/^y/i.test(E.d.rows[r][E.vis[c]]) ? "" : "Y")); });
  drawGrid();
}
function move(dr, dc, extend) {
  const s = E.sel;
  const r = Math.min(Math.max(0, s.r2 + dr), E.d.rows.length - 1), c = Math.min(Math.max(0, s.c2 + dc), E.vis.length - 1);
  if (extend) { s.r2 = r; s.c2 = c; } else E.sel = {r, c, r2: r, c2: c};
  updateSel();
}
function findNext() {
  if (!E.find) return;
  const R = E.d.rows.length, C = E.vis.length;
  let start = E.sel.r2 * C + E.sel.c2;
  for (let k = 1; k <= R * C; k++) {
    const i = (start + k) % (R * C), r = Math.floor(i / C), c = i % C;
    if ((E.d.rows[r][E.vis[c]] || "").toLowerCase().includes(E.find)) { E.sel = {r, c, r2: r, c2: c}; updateSel(); return; }
  }
  toast("Not found");
}

// ---------- keyboard + clipboard
document.addEventListener("keydown", e => {
  if (S.tab !== "plot" || !E.d || $(".modal") || E.editing) return;
  const t = e.target;
  if (t.closest && t.closest("input, textarea, select, .insp")) return;
  if (!$("#gw") || !E.d.rows.length && e.key !== "z") return;
  const cmd = e.metaKey || e.ctrlKey;
  const k = e.key;
  if (cmd && k.toLowerCase() === "z") { e.preventDefault(); undo(e.shiftKey ? 1 : -1); return; }
  if (cmd && k.toLowerCase() === "y") { e.preventDefault(); undo(1); return; }
  if (cmd && k.toLowerCase() === "d") { e.preventDefault(); fillDown(); return; }
  if (cmd && k.toLowerCase() === "a") { e.preventDefault(); E.sel = {r: 0, c: 0, r2: E.d.rows.length - 1, c2: E.vis.length - 1}; updateSel(false); return; }
  if (cmd) return;
  const arrows = {ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1]};
  if (arrows[k]) { e.preventDefault(); move(...arrows[k], e.shiftKey); return; }
  if (k === "Tab") { e.preventDefault(); move(0, e.shiftKey ? -1 : 1); return; }
  if (k === "Enter" || k === "F2") { e.preventDefault(); startEdit(); return; }
  if (k === "Escape") { E.sel = {...E.sel, r: E.sel.r2, c: E.sel.c2}; updateSel(false); return; }
  if (k === "Backspace" || k === "Delete") { e.preventDefault(); clearSel(); return; }
  const col = curCol();
  if (k.length !== 1 || e.altKey) return;
  if (col.kind === "ch") {
    const st = KEY_STATE[k.toLowerCase()];
    if (st) { e.preventDefault(); applyState(st); if (range().r0 === range().r1 && range().c0 === range().c1 && S.prefs.plotAdvance !== false) move(1, 0); }
    else if (k === "=" || k === '"') { e.preventDefault(); fillDown(); }
    return;
  }
  if (col.kind === "shared") {
    if (/[yn ]/i.test(k)) { e.preventDefault(); toggleShared(/y/i.test(k) ? "Y" : k === " " ? undefined : ""); }
    return;
  }
  e.preventDefault();
  startEdit(k);
});
function tsvCell(v) { return /[\t\n"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }
function parseTSV(t) {
  const rows = [[]];
  let cur = "", i = 0, quoted = false;
  t = t.replace(/\r\n?/g, "\n");
  while (i < t.length) {
    const ch = t[i];
    if (quoted) {
      if (ch === '"' && t[i + 1] === '"') { cur += '"'; i += 2; continue; }
      if (ch === '"') { quoted = false; i++; continue; }
      cur += ch; i++; continue;
    }
    if (ch === '"' && cur === "") { quoted = true; i++; continue; }
    if (ch === "\t") { rows[rows.length - 1].push(cur); cur = ""; i++; continue; }
    if (ch === "\n") { rows[rows.length - 1].push(cur); cur = ""; rows.push([]); i++; continue; }
    cur += ch; i++;
  }
  rows[rows.length - 1].push(cur);
  if (rows.length > 1 && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === "") rows.pop();
  return rows;
}
const gridActive = e => S.tab === "plot" && E.d && !E.editing && !$(".modal") && !(e.target.closest && e.target.closest("input, textarea, select"));
document.addEventListener("copy", e => {
  if (!gridActive(e) || !E.d.rows.length) return;
  e.clipboardData.setData("text/plain", selTSV());
  e.preventDefault();
});
function selTSV() {
  const {r0, r1, c0, c1} = range();
  const out = [];
  for (let r = r0; r <= r1; r++) { const l = []; for (let c = c0; c <= c1; c++) l.push(tsvCell(E.d.rows[r][E.vis[c]] || "")); out.push(l.join("\t")); }
  return out.join("\n");
}
document.addEventListener("cut", e => {
  if (!gridActive(e) || !E.d.rows.length) return;
  e.clipboardData.setData("text/plain", selTSV());
  e.preventDefault();
  clearSel();
});
document.addEventListener("paste", e => {
  if (!gridActive(e)) return;
  const data = parseTSV(e.clipboardData.getData("text/plain"));
  if (!data.length) return;
  e.preventDefault();
  snap();
  const {r0, r1, c0, c1} = range();
  if (!E.d.rows.length) E.d.rows.push(blankRow());
  if (data.length === 1 && data[0].length === 1) {
    eachSel((r, c) => setCell(r, c, data[0][0]));
  } else {
    while (E.d.rows.length < r0 + data.length) E.d.rows.push(blankRow(E.d.rows[E.d.rows.length - 1]));
    data.forEach((line, i) => line.forEach((v, j) => { if (c0 + j < E.vis.length) setCell(r0 + i, c0 + j, v); }));
    E.sel = {r: r0, c: c0, r2: r0 + data.length - 1, c2: Math.min(E.vis.length - 1, c0 + data[0].length - 1)};
  }
  drawGrid();
});

// ---------- side panel
function drawInspector() {
  const el = $("#insp");
  if (!el) return;
  if (!E.d.rows.length) { el.innerHTML = `<h3>No scenes yet</h3><p class="muted">Add scenes with the buttons above.</p>`; return; }
  const {r0, r1, c0, c1} = range();
  const many = r0 !== r1 || c0 !== c1;
  const col = curCol(), r = curRow(), ci = E.vis[E.sel.c2];
  const ql = E.D.ql[r], title = E.d.rows[r][E.D.sc] || "(no scene name)";
  const where = `${ql !== null ? "QL " + ql : "skipped row"} · ${esc(title)}`;
  let h = "";
  if (many) {
    const nCh = (() => { let n = 0; eachSel((rr, cc, cl) => { if (cl.kind === "ch") n++; }); return n; })();
    h = `<h3>${(r1 - r0 + 1) * (c1 - c0 + 1)} cells selected</h3><div class="where">${r1 - r0 + 1} scenes × ${c1 - c0 + 1} columns</div>
      ${nCh ? `<label>Set all ${nCh} mic cells to</label>${stateButtons(null)}` : ""}
      <div class="row" style="margin-top:12px"><button class="btn" id="i-fill">Fill down <span class="k">⌘D</span></button><button class="btn danger" id="i-clear">Clear</button></div>`;
  } else if (col.kind === "ch") {
    const raw = E.d.rows[r][ci] || "";
    const p = E.D.mic[ci][r];
    const names = [...new Set([...(E.d.cast || []).map(c => c.actor), ...Object.values(E.D.mic).flatMap(m => m.map(x => x.name || x.frm || x.to)).filter(Boolean)])].sort();
    h = `<h3>ch${col.ch}${col.mic !== col.ch ? ` <span class="muted">(mic ${col.mic})</span>` : ""}</h3><div class="where">${where}</div>
      ${p.bad ? `<p class="bad small">“${esc(p.word)}” isn't a state. Pick one below, or fix the text at the bottom.</p>` : ""}
      ${stateButtons(p.bad ? null : p.st)}
      <datalist id="i-names">${names.map(n => `<option value="${esc(n)}">`).join("")}</datalist>
      ${p.st === "SWITCH" && !p.bad ? `
        <label>From</label><input type="text" id="i-frm" list="i-names" value="${esc(p.frm)}" placeholder="${esc(p.inhFrom ? "worked out: " + p.inhFrom : "")}">
        <label>To</label><input type="text" id="i-to" list="i-names" value="${esc(p.to)}" placeholder="${esc(p.inhTo ? "worked out: " + p.inhTo : "")}">
        <div class="hint">Leave blank to work it out from the cells above and below.</div>` : `
        <label>Name</label><input type="text" id="i-name" list="i-names" value="${esc(p.bad ? "" : p.name)}" placeholder="${esc(p.inh ? "same as above: " + p.inh : "")}">
        <div class="hint">Blank = the last name in this column${p.inh ? ` (${esc(p.inh)})` : ""}.</div>
        <label>Role</label><input type="text" id="i-role" value="${esc(p.bad ? "" : p.role)}" placeholder="optional">`}
      <label>Notes on this mic</label><div id="i-notes">${(p.bad ? [] : p.notes).map((n, k) => `<div class="noterow">
        <select data-nk="${k}">${NOTE_KINDS.map(([v, l]) => `<option value="${v}" ${n.kind === v ? "selected" : ""}>${l}</option>`).join("")}</select>
        <input type="text" data-nt="${k}" value="${esc(n.text)}"><button class="btn small ghost" data-nx="${k}">✕</button></div>`).join("")}</div>
      ${p.bad ? "" : `<button class="btn small" id="i-addnote">+ Note</button>`}
      <div class="hint">♪ solo · ★ one line (start with 1st:, 2nd: for the order) · † different in the early shows · ? question</div>
      <label>Text in the sheet</label><textarea id="i-raw" rows="3" style="min-height:60px">${esc(raw)}</textarea>`;
  } else {
    const [label, help] = COL_HELP[col.kind] || [col.head, ""];
    const val = E.d.rows[r][ci] || "";
    h = `<h3>${esc(label)}</h3><div class="where">${where}</div>
      ${col.kind === "shared" ? `<label class="row"><input type="checkbox" id="i-shared" ${/^y/i.test(val) ? "checked" : ""}> Shared-lead / ensemble number</label>` :
        `<textarea id="i-text" rows="${col.kind === "scene" || col.kind === "act" || col.kind === "page" ? 2 : 6}">${esc(val)}</textarea>`}
      <div class="hint" style="white-space:pre-wrap">${esc(help)}</div>`;
  }
  h += `<div class="keys"><b>Keys</b> (click a cell first)<br>
    Mic cells: <kbd>O</kbd> on · <kbd>L</kbd> lead · <kbd>I</kbd> one line · <kbd>F</kbd> on stage, off · <kbd>S</kbd> switch · <kbd>X</kbd> offstage · <kbd>⌫</kbd> clear<br>
    Changes during the scene: <kbd>-</kbd> ↘ on, goes off · <kbd>+</kbd> ↗ off, goes on · <kbd>!</kbd> ↕ on, off, on… · <kbd>?</kbd> ↕ off, on, off… (add a ⏱ when note to say when)<br>
    <kbd>Enter</kbd> type in the cell (<kbd>⇧Enter</kbd> new line) · arrows / <kbd>Tab</kbd> move · <kbd>⇧</kbd>+arrows or drag to select<br>
    <kbd>⌘C</kbd> <kbd>⌘V</kbd> copy / paste (to and from Excel too) · <kbd>⌘D</kbd> fill down · <kbd>⌘Z</kbd> undo · <kbd>⌘S</kbd> save<br>
    Click a QL number to pick the whole row, a column name for the whole column.</div>`;
  el.innerHTML = h;
  $$("[data-st]", el).forEach(b => b.onclick = () => applyState(b.dataset.st));
  const on = (id, ev, f) => { const x = $(id, el); if (x) x[ev] = f; };
  on("#i-fill", "onclick", fillDown);
  on("#i-clear", "onclick", clearSel);
  if (!many && col.kind === "ch") {
    const edit = fn => { snap(); const p = parseMic(E.d.rows[r][ci]); fn(p); E.d.rows[r][ci] = composeMic(p); drawGrid(); };
    on("#i-name", "onchange", e => edit(p => { p.name = e.target.value.trim(); if (p.st === "OUT" && p.name && !p.notes.length) p.st = "OUT"; }));
    on("#i-role", "onchange", e => edit(p => { p.role = e.target.value.trim(); }));
    on("#i-frm", "onchange", e => edit(p => { p.frm = e.target.value.trim(); }));
    on("#i-to", "onchange", e => edit(p => { p.to = e.target.value.trim(); }));
    on("#i-addnote", "onclick", () => {
      const p = parseMic(E.d.rows[r][ci]);
      p.notes.push({kind: "note", text: ""});
      // an empty note isn't written to the sheet; draw it in the panel only, it saves when text is typed
      $("#i-notes", el).insertAdjacentHTML("beforeend", `<div class="noterow"><select data-new>${NOTE_KINDS.map(([v, l]) => `<option value="${v}" ${v === "note" ? "selected" : ""}>${l}</option>`).join("")}</select>
        <input type="text" data-newt placeholder="type the note"><span></span></div>`);
      const nt = $("[data-newt]", el), nk = $("[data-new]", el);
      nt.focus();
      nt.onchange = () => edit(q => { if (nt.value.trim()) q.notes.push({kind: nk.value, text: nt.value.trim()}); });
    });
    $$("[data-nk]", el).forEach(s => s.onchange = () => edit(p => { p.notes[+s.dataset.nk].kind = s.value; }));
    $$("[data-nt]", el).forEach(s => s.onchange = () => edit(p => { p.notes[+s.dataset.nt].text = s.value; }));
    $$("[data-nx]", el).forEach(s => s.onclick = () => edit(p => { p.notes.splice(+s.dataset.nx, 1); }));
    on("#i-raw", "onchange", e => { snap(); E.d.rows[r][ci] = e.target.value.trim(); drawGrid(); });
  }
  if (!many && col.kind !== "ch") {
    on("#i-text", "onchange", e => { snap(); E.d.rows[r][ci] = e.target.value.replace(/\s+$/, ""); drawGrid(); });
    on("#i-shared", "onchange", e => { snap(); E.d.rows[r][ci] = e.target.checked ? "Y" : ""; drawGrid(); });
  }
}
function stateButtons(cur) {
  return `<div class="stbtns">${STATES.map(s => `<button data-st="${s}" class="st-${s} ${cur === s ? "on" : ""}" title="${STATE_INFO[s][0]}">
    ${s}<span class="k">${STATE_INFO[s][0]} · ${STATE_INFO[s][1]}</span></button>`).join("")}</div>`;
}

// ---------- dialogs: columns, cast, general notes
function columnsDialog() {
  const cols = E.d.columns.map((c, i) => ({...c, _src: i}));
  const hide = new Set(S.prefs.plotHide || []);
  const draw = m => {
    const kinds = new Set(cols.map(c => c.kind));
    $(".mb", m).innerHTML = `<p class="muted" style="margin-top:0">Mic channels are board channels. If a mic pack sits on a different channel, set its pack number.</p>
      <table class="et"><tr><th>Board channel</th><th>Mic pack</th><th></th></tr>${cols.map((c, i) => c.kind !== "ch" ? "" : `<tr>
        <td><input class="inp" type="number" min="1" max="72" data-ch="${i}" value="${c.ch}"></td><td><input class="inp" type="number" min="1" max="99" data-mic="${i}" value="${c.mic}"></td>
        <td class="x"><button class="btn small ghost" data-up="${i}">↑</button><button class="btn small ghost" data-dn="${i}">↓</button><button class="btn small ghost danger" data-rm="${i}">✕</button></td></tr>`).join("")}</table>
      <button class="btn small" id="c-add" style="margin-top:6px">+ Mic channel</button>
      <h3 style="margin:18px 0 6px;font-size:14px">Other columns</h3>
      <table class="et"><tr><th>Column</th><th>In the sheet</th><th>Show here</th></tr>${OPTIONAL.map(k => `<tr><td><b>${COL_HELP[k][0]}</b> <span class="muted small">${k}</span></td>
        <td><input type="checkbox" data-has="${k}" ${kinds.has(k) ? "checked" : ""}></td>
        <td><input type="checkbox" data-show="${k}" ${kinds.has(k) && !hide.has(k) ? "checked" : ""} ${kinds.has(k) ? "" : "disabled"}></td></tr>`).join("")}</table>
      <p class="muted small">“Show here” only hides a column in this editor, to save space. Removing a column from the sheet deletes what's in it.</p>`;
    $$("[data-ch]", m).forEach(x => x.onchange = () => { const c = cols[+x.dataset.ch]; const same = c.mic === c.ch; c.ch = +x.value; if (same) c.mic = c.ch; draw(m); });
    $$("[data-mic]", m).forEach(x => x.onchange = () => { cols[+x.dataset.mic].mic = +x.value || cols[+x.dataset.mic].ch; });
    const swap = (i, j) => { if (j >= 0 && j < cols.length && cols[j].kind === "ch") { [cols[i], cols[j]] = [cols[j], cols[i]]; draw(m); } };
    $$("[data-up]", m).forEach(x => x.onclick = () => swap(+x.dataset.up, +x.dataset.up - 1));
    $$("[data-dn]", m).forEach(x => x.onclick = () => swap(+x.dataset.dn, +x.dataset.dn + 1));
    $$("[data-rm]", m).forEach(x => x.onclick = () => { cols.splice(+x.dataset.rm, 1); draw(m); });
    $("#c-add", m).onclick = () => {
      const chs = cols.filter(c => c.kind === "ch").map(c => c.ch);
      const n = chs.length ? Math.max(...chs) + 1 : 1;
      cols.push({kind: "ch", ch: n, mic: n, head: "", _src: -1}); draw(m);
    };
    $$("[data-has]", m).forEach(x => x.onchange = () => {
      const k = x.dataset.has;
      if (x.checked) {
        const order = ["ql", "act", "scene", ...OPTIONAL.filter(k => k !== "ql")];
        let at = cols.findIndex(c => c.kind === "ch" || order.indexOf(c.kind) > order.indexOf(k));
        if (at < 0) at = cols.length;
        cols.splice(at, 0, {kind: k, head: k, _src: -1});
      } else cols.splice(cols.findIndex(c => c.kind === k), 1);
      draw(m);
    });
  };
  modal({title: "Columns", onOpen: draw, buttons: [{label: "Cancel"}, {label: "Apply", primary: true, onClick: m => {
    const chs = cols.filter(c => c.kind === "ch").map(c => c.ch);
    if (new Set(chs).size !== chs.length) { toast("Two columns have the same board channel", "bad"); return false; }
    const newHide = OPTIONAL.filter(k => { const x = $(`[data-show=${k}]`, m); return x && !x.checked && cols.some(c => c.kind === k); });
    savePrefs({plotHide: newHide});
    snap();
    E.d.rows = E.d.rows.map(row => cols.map(c => c._src >= 0 ? row[c._src] || "" : ""));
    E.d.columns = cols.map(c => {
      if (c.kind === "ch") return {kind: "ch", ch: c.ch, mic: c.mic, head: `ch${c.ch}` + (c.mic !== c.ch ? ` (mic ${c.mic})` : "")};
      return {kind: c.kind, head: c.head || c.kind};
    });
    drawEditor();
  }}]});
}
function castDialog() {
  const cast = clone(E.d.cast || []);
  const chs = E.d.columns.filter(c => c.kind === "ch").map(c => c.ch);
  const draw = m => {
    $(".mb", m).innerHTML = `<p class="muted" style="margin-top:0">Who's on which channel at the start. The app uses it to suggest names, and fills in the name when you mark a mic on
      in a column that has no name above yet. It's saved on a Cast tab in the PLOT INPUT; the scripts don't need it.</p>
      <table class="et"><tr><th>Actor</th><th>Role</th><th>Channel</th><th></th></tr>${cast.map((c, i) => `<tr>
        <td><input class="inp" data-i="${i}" data-k="actor" value="${esc(c.actor)}"></td><td><input class="inp" data-i="${i}" data-k="role" value="${esc(c.role)}"></td>
        <td><select class="inp" data-i="${i}" data-k="ch"><option value=""></option>${chs.map(ch => `<option ${+c.ch === ch ? "selected" : ""}>${ch}</option>`).join("")}</select></td>
        <td class="x"><button class="btn small ghost" data-x="${i}">✕</button></td></tr>`).join("")}</table>
      <div class="row" style="margin-top:8px"><button class="btn small" id="k-add">+ Person</button><button class="btn small" id="k-paste">Paste from a spreadsheet…</button>
      <button class="btn small" id="k-plot">Fill in from the plot</button></div>`;
    $$("[data-i]", m).forEach(x => x.onchange = () => { cast[+x.dataset.i][x.dataset.k] = x.value; });
    $$("[data-x]", m).forEach(x => x.onclick = () => { cast.splice(+x.dataset.x, 1); draw(m); });
    $("#k-add", m).onclick = () => { cast.push({actor: "", role: "", ch: ""}); draw(m); };
    $("#k-paste", m).onclick = () => {
      const t = prompt("Paste three columns (actor, role, channel) copied from a spreadsheet:");
      if (t) { cast.push(...parseCastPaste(t, chs)); draw(m); }
    };
    $("#k-plot", m).onclick = () => {
      const seen = new Set(cast.map(c => c.actor));
      E.d.columns.forEach((col, ci) => {
        if (col.kind !== "ch") return;
        for (const p of E.D.mic[ci]) if (p.name && p.st !== "SWITCH" && !seen.has(p.name)) { seen.add(p.name); cast.push({actor: p.name, role: p.role, ch: String(col.ch)}); }
      });
      draw(m);
    };
  };
  modal({title: "Cast", wide: true, onOpen: draw, buttons: [{label: "Cancel"}, {label: "Apply", primary: true, onClick: () => {
    snap(); E.d.cast = cast.filter(c => (c.actor || "").trim()); drawGrid();
  }}]});
}
function notesDialog() {
  modal({title: "General notes", html: `<p class="muted" style="margin-top:0">Notes not tied to one scene, one per line. They go on the SHOW sheet's Legend & Notes tab.</p>
    <textarea class="inp full" rows="12" id="gn">${esc((E.d.notes || []).join("\n"))}</textarea>`,
    buttons: [{label: "Cancel"}, {label: "Apply", primary: true, onClick: m => {
      const n = $("#gn", m).value.split("\n").map(s => s.trim()).filter(Boolean);
      if (JSON.stringify(n) !== JSON.stringify(E.d.notes)) { snap(); E.d.notes = n; markTab("plot", true); }
    }}]});
}
