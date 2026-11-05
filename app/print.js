"use strict";
// Print view: pick sheets (cast list, characters, mics by channel, run sheet, switches, cues, scenes, mic grid,
// notes), preview them, then print or save as PDF from the browser's print dialog.

const PRINT_SECTIONS = [
  ["cast", "Cast list (actor → character, mic)"], ["chars", "Characters (character → actor)"], ["mics", "Mics by channel (who has each pack)"],
  ["run", "Run sheet (GO cue, mics up / down)"], ["switches", "Mic switches"], ["cues", "Cue list"], ["scenes", "Scene list + board titles"],
  ["grid", "Mic grid (colored)"], ["receivers", "Receivers"], ["key", "Key (colors, symbols, board labels)"], ["shownotes", "Show notes (workarounds, reminders, fix later)"], ["notes", "Notes & questions"]];
const PRINT_COLORS = {ON: "#d9ead3", LEAD: "#c9daf8", LINE: "#d9d2e9", OFF: "#fff2cc", SWITCH: "#f4ccdb", OUT: "#ffffff",
  "ON-OFF": "#d9d2e9", "OFF-ON": "#d9d2e9", "ON-OFF-ON": "#d9d2e9", "OFF-ON-OFF": "#d9d2e9"};
const pNotes = () => (PR.a.show_notes || []).map(n => ({from: n.frm, to: n.to, ch: n.ch, kind: n.kind, note: n.note}));
const PR = {a: null, info: null};

function printPrefs() {
  return Object.assign({on: ["cast", "chars"], orient: "portrait", size: 11, newPage: true, checks: false, castSort: "channel", cueTypes: []},
    S.prefs.print || {});
}
async function printPage(path, g) {
  S.show = path;
  side();
  $("#main").innerHTML = `<div class="page"><div class="empty"><span class="spin"></span></div></div>`;
  const [r, st] = await Promise.all([api("/api/dash?" + q({show: path})), api("/api/settings?" + q({show: path}))]);
  if (g !== S.gen) return;
  const a = r.analysis || {};
  PR.set = st.values || {};
  if (!a.ok) {
    $("#main").innerHTML = `<div class="page"><div class="card"><h3>Nothing to print yet</h3><p>${esc(a.error || "")}</p><a class="btn" href="${showLink(path)}">Back</a></div></div>`;
    return;
  }
  PR.a = a;
  PR.info = sceneChanges(a);
  PR.name = (S.shows.find(s => s.path === path) || {}).name || path.split("/").pop();
  drawPrint();
}

function drawPrint() {
  const p = printPrefs(), a = PR.a;
  const types = [...new Set(a.cues.map(c => c.type).filter(Boolean))];
  $("#main").innerHTML = `<div class="pv">
    <aside class="pvctl">
      <div class="row"><a class="btn small" href="${showLink(S.show)}">← ${esc(PR.name)}</a></div>
      <h3 style="margin:14px 0 8px">Print</h3>
      <div class="arr">${PRINT_SECTIONS.map(([k, l]) => `<label class="it"><input type="checkbox" data-sec="${k}" ${p.on.includes(k) ? "checked" : ""}> ${l}</label>`).join("")}</div>
      <label class="pvl">Paper</label>
      <div class="row">${[["portrait", "Portrait"], ["landscape", "Landscape"]].map(([v, l]) => `<label class="row" style="gap:4px"><input type="radio" name="po" value="${v}" ${p.orient === v ? "checked" : ""}>${l}</label>`).join("")}</div>
      <label class="pvl">Text size</label>
      <div class="row">${[[9, "Small"], [11, "Normal"], [13, "Large"], [16, "Huge"]].map(([v, l]) => `<label class="row" style="gap:4px"><input type="radio" name="ps" value="${v}" ${p.size === v ? "checked" : ""}>${l}</label>`).join("")}</div>
      <label class="pvl">Options</label>
      <label class="row" style="gap:6px"><input type="checkbox" id="pnp" ${p.newPage ? "checked" : ""}> Each sheet on a new page</label>
      <label class="row" style="gap:6px"><input type="checkbox" id="pck" ${p.checks ? "checked" : ""}> Tick boxes (mic check, switches)</label>
      <label class="row" style="gap:6px">Cast list order <select class="inp" id="pcs"><option value="channel" ${p.castSort === "channel" ? "selected" : ""}>by mic</option>
        <option value="name" ${p.castSort === "name" ? "selected" : ""}>by actor</option></select></label>
      ${types.length ? `<label class="pvl">Cue list: types</label><div class="row">${types.map(t => `<label class="row" style="gap:3px"><input type="checkbox" data-ct="${esc(t)}" ${!p.cueTypes.length || p.cueTypes.includes(t) ? "checked" : ""}>${esc(t)}</label>`).join("")}</div>` : ""}
      <button class="btn primary big" id="pgo" style="margin-top:18px;width:100%">⎙ Print…</button>
      <p class="muted small">Opens your Mac's print dialog. To save a PDF instead, pick <b>PDF › Save as PDF</b> there. Turn on <b>Background graphics</b> for the colors if they're missing.</p>
      <p class="muted small">This prints the plot as last saved, like the SHOW sheet.</p>
    </aside>
    <div class="pvpaper ${p.orient}" style="--pf:${p.size}px">${p.on.length ? PRINT_SECTIONS.filter(([k]) => p.on.includes(k)).map(([k], i) =>
      `<section class="psheet ${p.newPage && i ? "pbreak" : ""}">${PRINT_RENDER[k](p)}</section>`).join("") : `<p class="muted">Pick something to print.</p>`}</div></div>`;
  let st = $("#pagestyle");
  if (!st) { st = document.createElement("style"); st.id = "pagestyle"; document.head.append(st); }
  st.textContent = `@page{size:letter ${p.orient};margin:0.45in}`;
  const save = patch => { savePrefs({print: Object.assign(printPrefs(), patch)}); drawPrint(); };
  $$("[data-sec]").forEach(c => c.onchange = () => save({on: PRINT_SECTIONS.map(s => s[0]).filter(k => $(`[data-sec=${k}]`).checked)}));
  $$("input[name=po]").forEach(c => c.onchange = () => save({orient: c.value}));
  $$("input[name=ps]").forEach(c => c.onchange = () => save({size: +c.value}));
  $("#pnp").onchange = e => save({newPage: e.target.checked});
  $("#pck").onchange = e => save({checks: e.target.checked});
  $("#pcs").onchange = e => save({castSort: e.target.value});
  $$("[data-ct]").forEach(c => c.onchange = () => {
    const on = $$("[data-ct]").filter(x => x.checked).map(x => x.dataset.ct);
    save({cueTypes: on.length === $$("[data-ct]").length ? [] : on});
  });
  $("#pgo").onclick = () => window.print();
}

// ---------- Show mode reference views: the same sheets, on screen
const REF_VIEWS = [["cast", "Cast"], ["chars", "Characters"], ["mics", "Mics by channel"], ["switches", "Switches"], ["cues", "Cues"],
  ["grid", "Mic grid"], ["receivers", "Receivers"], ["shownotes", "Show notes"], ["key", "Key"]];
async function refPage(path, g, view) {
  S.show = path;
  if (document.body.classList.contains("runmode")) leaveShowMode();
  if (document.body.classList.contains("sheetmode")) leaveSheetMode();
  document.body.classList.add("refmode");
  $("#side").hidden = true;
  document.documentElement.dataset.run = runPrefs().theme;
  $("#main").innerHTML = `<div class="empty"><span class="spin"></span></div>`;
  const [r, st] = await Promise.all([api("/api/dash?" + q({show: path})), api("/api/settings?" + q({show: path}))]);
  if (g !== S.gen) return;
  if (!r.analysis?.ok) { $("#main").innerHTML = `<div class="page"><div class="card">${esc(r.analysis?.error || "")}</div></div>`; return; }
  PR.a = r.analysis; PR.info = sceneChanges(PR.a); PR.set = st.values || {};
  PR.name = (S.shows.find(s => s.path === path) || {}).name || path.split("/").pop();
  const p = Object.assign(printPrefs(), {checks: false, cueTypes: []});
  const size = runPrefs().refSize || 15;
  $("#main").innerHTML = `<div class="rsheet"><header class="rtop rstop">
      <button class="rbtn" id="rf-x" title="Back to the dashboard">✕</button><b>${esc(PR.name)}</b>
      <span class="seg rview">${showViewSwitch(view)}</span><span class="grow"></span>
      <input type="search" class="inp" id="rf-find" placeholder="Find a name…" style="width:180px">
      <span class="seg"><button data-rz="-1">A−</button><button data-rz="1">A+</button></span></header>
    <div class="rref" style="font-size:${size}px">${PRINT_RENDER[view](p)}</div></div>`;
  $("#rf-x").onclick = () => { leaveRefMode(); go(showLink(S.show)); };
  bindViewSwitch();
  $$("[data-rz]").forEach(b => b.onclick = async () => {
    await savePrefs({run: Object.assign(runPrefs(), {refSize: Math.max(10, Math.min(30, size + +b.dataset.rz))})});
    refPage(path, S.gen, view);
  });
  $("#rf-find").oninput = e => {
    const t = e.target.value.trim().toLowerCase();
    $$(".rref tbody tr, .rref li").forEach(tr => { tr.hidden = !!t && !tr.innerText.toLowerCase().includes(t); });
  };
  $("#rf-find").focus();
}
function leaveRefMode() {
  document.body.classList.remove("refmode");
  document.documentElement.removeAttribute("data-run");
  $("#side").hidden = false;
}

// ---------- helpers
function phead(title, sub = "") {
  const d = new Date().toLocaleDateString(undefined, {month: "short", day: "numeric", year: "numeric"});
  return `<header class="phead"><div><b>${esc(PR.name)}</b> · ${esc(title)}${sub ? ` <span>${esc(sub)}</span>` : ""}</div><div class="pdate">${d}</div></header>`;
}
const box = p => p.checks ? `<td class="pbox">☐</td>` : "";
const boxH = (p, l = "✓") => p.checks ? `<th class="pbox">${l}</th>` : "";
const pchan = i => { const b = PR.a.board[i], m = PR.a.mic_numbers[b]; return `Ch${b}${m ? ` <small>(mic ${m})</small>` : ""}`; };
const qlRange = (f, t) => f === t ? `QL ${f}` : `QL ${f}–${t}`;
// who holds each pack, as runs of scenes: [{i, who, from, to}]
function packRuns() {
  const a = PR.a, out = [];
  a.board.forEach((b, i) => {
    let cur = null;
    for (const s of a.scenes) {
      const [st, who] = s.cells[i];
      if (st === "SWITCH" || !who) continue;
      if (!cur || cur.who !== who) { cur = {i, who, from: s.n, to: s.n}; out.push(cur); }
      cur.to = s.n;
    }
  });
  return out;
}
function rolesOf() {         // actor -> [roles], role -> [actors]
  const byActor = {}, byRole = {};
  for (const s of PR.a.scenes) s.cells.forEach(([st, who, role]) => {
    if (!who || st === "SWITCH") return;
    byActor[who] = byActor[who] || [];
    if (role && !byActor[who].includes(role)) byActor[who].push(role);
    if (role) { byRole[role] = byRole[role] || []; if (!byRole[role].includes(who)) byRole[role].push(who); }
  });
  return {byActor, byRole};
}

const PRINT_RENDER = {
  receivers(p) {
    const rx = (PR.set || {}).RECEIVERS || [], other = (PR.set || {}).OTHER_CHANNELS || {};
    if (!rx.length) return phead("Receivers") + `<p class="pmute">No receivers set for this show (Settings › Mics & receivers).</p>`;
    const runs = packRuns(), who = ch => { const i = PR.a.board.indexOf(+ch); return i < 0 ? "" : runs.filter(r => r.i === i).map(r => r.who).join(" → "); };
    return phead("Receivers") + `<table class="pt"><thead><tr><th>Receiver</th><th>Signal</th><th>Slot</th><th>Channel</th><th>Who wears it (in order)</th></tr></thead><tbody>
      ${rx.map(([chans, name, slots, sig]) => chans.map((ch, j) => `<tr><td>${j ? "" : `<b>${esc(name)}</b>`}</td><td>${j ? "" : esc(sig)}</td><td>${esc(slots[j] || "")}</td>
        <td><b>Ch${esc(ch)}</b>${PR.a.mic_numbers[ch] ? ` <small>(mic ${PR.a.mic_numbers[ch]})</small>` : ""}</td><td>${esc(who(ch)) || esc(other[ch] || "") || "<span class='pmute'>not in the plot</span>"}</td></tr>`).join("")).join("")}
      ${Object.entries(other).map(([ch, t]) => `<tr><td colspan="3" class="pmute">other</td><td><b>Ch${esc(ch)}</b></td><td>${esc(t)}</td></tr>`).join("")}</tbody></table>`;
  },
  key(p) {
    const k = (PR.set || {}).BOARD_KEY || [], marks = (PR.set || {}).TITLE_MARKS || [];
    const sym = {LEAD: "▲", LINE: "★", "ON-OFF": "↘", "OFF-ON": "↗", "ON-OFF-ON": "↕", "OFF-ON-OFF": "↕", SWITCH: "→"};
    return phead("Key") + `<table class="pt"><thead><tr><th>State</th><th>In the sheets</th><th>Board label</th><th>Board color</th><th>Mic at the GO</th><th>Means</th></tr></thead><tbody>
      ${k.map(([st, lab, col, mic, what]) => `<tr><td style="background:${PRINT_COLORS[st] || "#fff"};color:#111"><b>${esc(st)}</b></td><td>${sym[st] || ""}</td>
        <td class="pmono">${esc(lab.replace("Name", "Ana"))}</td><td>${esc(col)}</td><td>${esc(mic)}</td><td>${esc(what)}</td></tr>`).join("")}</tbody></table>
      <h4>Other symbols</h4><ul><li>♪ solo · † different in the early shows · ◆ shared / ensemble number · ⏱ when a mid-scene change happens</li>
      <li>↑ just came up · ↓ just went down · “ALL ON except …” = the shorter way to say it</li><li>⚠ red = a show note</li>
      ${marks.map(([w, s, b, what]) => `<li>${esc(s)} in front of a scene name${b ? ` (${esc(b)} on the board)` : ""} = ${esc(what)}</li>`).join("")}</ul>
      <h4>Show note kinds</h4><ul>${Object.entries(NOTE_KIND_INFO).map(([kk, [l, h]]) => `<li>${noteBadge(kk)} ${esc(h)}</li>`).join("")}</ul>`;
  },
  cast(p) {
    const runs = packRuns(), {byActor} = rolesOf();
    const holders = i => new Set(runs.filter(r => r.i === i).map(r => r.who)).size;
    const actors = Object.keys(byActor).map(name => ({name, runs: runs.filter(r => r.who === name), roles: byActor[name]}));
    if (p.castSort === "name") actors.sort((x, y) => x.name.localeCompare(y.name));
    else actors.sort((x, y) => (x.runs[0] ? PR.a.board[x.runs[0].i] : 999) - (y.runs[0] ? PR.a.board[y.runs[0].i] : 999) || (x.runs[0]?.from || 0) - (y.runs[0]?.from || 0));
    return phead("Cast list", `${actors.length} people with mics`) + `<table class="pt"><thead><tr><th>Actor</th><th>Character</th><th>Mic</th>${boxH(p, "Mic check")}</tr></thead><tbody>
      ${actors.map(x => `<tr><td><b>${esc(x.name)}</b></td><td>${esc(x.roles.join(", ")) || "<span class='pmute'>—</span>"}</td>
        <td>${[...new Set(x.runs.slice().sort((m, n) => m.from - n.from).map(r => r.i))].map(i => {
          const rs = x.runs.filter(r => r.i === i);
          return `<b>${pchan(i)}</b>${holders(i) > 1 || x.runs.length > 1 ? ` <span class="pmute">${rs.map(r => qlRange(r.from, r.to)).join(", ").replace(/, QL /g, ", ")}</span>` : ""}`;
        }).join("<br>")}</td>${box(p)}</tr>`).join("")}</tbody></table>`;
  },
  chars(p) {
    const {byRole} = rolesOf(), runs = packRuns();
    const roles = Object.keys(byRole).sort((x, y) => x.localeCompare(y));
    const chOf = who => [...new Set(runs.filter(r => r.who === who).map(r => PR.a.board[r.i]))].map(b => "Ch" + b).join(", ");
    return phead("Characters", `${roles.length} characters`) + `<table class="pt"><thead><tr><th>Character</th><th>Played by</th><th>Mic</th></tr></thead><tbody>
      ${roles.map(r => `<tr><td><b>${esc(r)}</b></td><td>${byRole[r].map(esc).join(", ")}</td><td>${byRole[r].map(chOf).join(" / ")}</td></tr>`).join("")}</tbody></table>
      ${roles.length ? "" : `<p class="pmute">No characters in the plot: write them in the mic cells, e.g. <i>ON Ana (Queen)</i>.</p>`}`;
  },
  mics(p) {
    const runs = packRuns(), {byActor} = rolesOf();
    return phead("Mics by channel") + `<table class="pt"><thead><tr><th style="width:16%">Channel</th><th>Who has it</th></tr></thead><tbody>
      ${PR.a.board.map((b, i) => `<tr><td><b>${pchan(i)}</b></td><td>${runs.filter(r => r.i === i).map(r =>
        `<b>${esc(r.who)}</b>${byActor[r.who]?.length ? ` (${esc(byActor[r.who].join(", "))})` : ""} <span class="pmute">${qlRange(r.from, r.to)}</span>`).join(" → ") || "<span class='pmute'>not used</span>"}</td></tr>`).join("")}</tbody></table>`;
  },
  run(p) {
    const a = PR.a, nm = (s, i) => `Ch${a.board[i]} ${esc(s.cells[i][1] || "?")}`;
    let prevAct = null;
    return phead("Run sheet") + `<table class="pt prun"><thead><tr><th>QL</th><th>Pg</th><th>Scene</th><th>GO cue</th><th>Mics up</th><th>Mics down</th><th>Switches</th><th>Lines & notes</th></tr></thead><tbody>
      ${a.scenes.map((s, k) => {
        const x = PR.info[k], bar = prevAct !== null && s.act !== prevAct; prevAct = s.act;
        const sym = i => s.cells[i][0] === "LEAD" ? "▲" : s.cells[i][0] === "LINE" ? "★" : MID_SYM[s.cells[i][0]] || "";
        const sn = pNotes().filter(n => n.from && (+n.from === s.n || +n.to === s.n));
        const off = a.board.map((b, i) => i).filter(i => !x.on.includes(i));
        const up = x.up.length > 4 && off.length < x.up.length ? `<b>ALL ON</b>${off.length ? " except " + off.map(i => nm(s, i)).join(", ") : ""}`
          : x.up.map(i => sym(i) + nm(s, i)).join(", ");
        const down = !x.on.length && x.down.length ? "<b>ALL OFF</b>" : x.down.length > 4 && x.on.length < x.down.length ?
          `<b>ALL OFF</b> except ${x.on.map(i => nm(s, i)).join(", ")}` : x.down.map(i => nm(s, i)).join(", ");
        return `${bar ? `<tr class="pact"><td colspan="8">Act ${esc(s.act)}</td></tr>` : ""}<tr><td><b>${s.n}</b></td><td>${esc(s.page)}</td><td><b>${esc(s.shown)}</b>${sn.map(n => `<div class="pnote">⚠ ${n.ch ? "Ch" + esc(n.ch) + ": " : ""}${esc(n.note)}</div>`).join("")}</td>
          <td>${[...s.cue, ...s.extra].map(esc).join("<br>")}</td><td class="pup">${up}</td><td class="pdn">${down}</td>
          <td>${x.sw.map(w => `Ch${a.board[w.i]} ${esc(w.frm)} → ${esc(w.to)}`).join("<br>")}</td>
          <td class="psm">${[...x.lines.map(l => `${l.sym} ${nm(s, l.i)}: ${esc(l.text)}`), ...x.notes.map(t => `${t.sym ? t.sym + " " : ""}${t.i !== null ? nm(s, t.i) + ": " : ""}${esc(t.text)}`)].join("<br>")}</td></tr>`;
      }).join("")}</tbody></table>`;
  },
  switches(p) {
    const sw = PR.a.switches;
    return phead("Mic switches", `${sw.length}`) + (sw.length ? `<table class="pt"><thead><tr><th>QL</th><th>During</th><th>Channel</th><th>From</th><th>To</th>${boxH(p, "Done")}</tr></thead><tbody>
      ${sw.map(s => `<tr><td><b>${s.scene}</b></td><td>${esc(s.title)}</td><td><b>Ch${s.ch}</b></td><td>${esc(s.frm)}</td><td><b>${esc(s.to)}</b></td>${box(p)}</tr>`).join("")}</tbody></table>` : `<p class="pmute">No mic switches.</p>`);
  },
  cues(p) {
    const cues = PR.a.cues.filter(c => !p.cueTypes.length || p.cueTypes.includes(c.type));
    const col = t => { const c = PR.a.settings.cue_types.find(x => x[0] === t); return c ? "#" + c[2] : "#333"; };
    return phead("Cue list", p.cueTypes.length ? p.cueTypes.join(", ") : "") + `<table class="pt"><thead><tr><th>QL</th><th>Scene</th><th>Type</th><th>Cue</th>${boxH(p)}</tr></thead><tbody>
      ${cues.map(c => `<tr><td><b>${c.scene}</b></td><td>${esc((PR.a.scenes.find(s => s.n === c.scene) || {}).title)}</td>
        <td>${c.type ? `<b style="color:${col(c.type)}">${esc(c.type)}</b>` : ""}</td><td>${esc(c.text)}</td>${box(p)}</tr>`).join("")}</tbody></table>`;
  },
  scenes(p) {
    return phead("Scene list", `QL ${PR.a.scenes[0]?.n}–${PR.a.scenes[PR.a.scenes.length - 1]?.n}`) + `<table class="pt"><thead><tr><th>QL</th><th>Act</th><th>Pg</th><th>Scene</th><th>On the board</th></tr></thead><tbody>
      ${PR.a.scenes.map(s => `<tr><td><b>${s.n}</b></td><td>${esc(s.act)}</td><td>${esc(s.page)}</td><td>${esc(s.shown)}</td><td class="pmono">${esc(s.board_title)}</td></tr>`).join("")}</tbody></table>`;
  },
  grid(p) {
    const a = PR.a;
    return phead("Mic grid") + `<table class="pt pgrid"><thead><tr><th>QL</th><th>Scene</th>${a.board.map((b, i) => `<th>${pchan(i)}</th>`).join("")}</tr></thead><tbody>
      ${a.scenes.map(s => `<tr><td><b>${s.n}</b></td><td>${esc(s.shown)}</td>${s.cells.map(([st, who, role, frm]) =>
        `<td style="background:${PRINT_COLORS[st] || "#fff"}" class="${st === "LEAD" ? "plead" : ""}">${st === "OUT" ? "" : esc(st === "SWITCH" ? `${frm || "?"}→${who || "?"}` : who)}</td>`).join("")}</tr>`).join("")}</tbody></table>
      <p class="pkey">${["ON", "LEAD", "LINE", "OFF", "SWITCH"].map(s => `<span style="background:${PRINT_COLORS[s]}">${s}</span>`).join(" ")} · blank = offstage</p>`;
  },
  shownotes(p) {
    const ns = pNotes().sort((x, y) => (x.from || 0) - (y.from || 0));
    return phead("Show notes", `${ns.length}`) + (ns.length ? `<table class="pt"><thead><tr><th>QL</th><th>Ch</th><th>Kind</th><th>Note</th>${boxH(p)}</tr></thead><tbody>
      ${ns.map(n => `<tr><td><b>${n.from ? (n.to && n.to !== n.from ? `${n.from}–${n.to}` : n.from) : "all"}</b></td><td>${n.ch ? "Ch" + esc(n.ch) : ""}</td>
        <td><b class="pnk">${esc((NOTE_KIND_INFO[n.kind] || NOTE_KIND_INFO.remind)[0])}</b></td><td>${esc(n.note)}</td>${box(p)}</tr>`).join("")}</tbody></table>` :
      `<p class="pmute">No show notes.</p>`);
  },
  notes(p) {
    const a = PR.a;
    return phead("Notes & questions") + `<h4>General notes</h4>${a.general.length ? `<ul>${a.general.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : `<p class="pmute">None.</p>`}
      <h4>Questions</h4>${a.questions.length ? `<ul>${a.questions.map(x => `<li><b>QL ${x.scene}${x.ch ? " ch" + x.ch : ""}:</b> ${esc(x.text)}</li>`).join("")}</ul>` : `<p class="pmute">None.</p>`}
      <h4>Different in the early shows (†)</h4>${a.scenes.some(s => s.early.length) ? `<ul>${a.scenes.flatMap(s => s.early.map(e => `<li><b>QL ${s.n} ch${e.ch}:</b> ${esc(e.text)}</li>`)).join("")}</ul>` : `<p class="pmute">None.</p>`}`;
  },
};
