"use strict";
// Live run sheet: the SHOW sheet's run sheet, in the browser. Format toggles and sizes change the page only
// (remembered per show); "Save to spreadsheet" writes them into the show's settings and remakes the SHOW sheet.

const RS = {a: null, info: null, set: null, v: null, cur: 0};
const RS_COLS = {
  changes: [["QL", "QL"], ["Pg", "Pg"], ["scene", "Song / Scene"], ["cue", "GO cue"], ["up", "Mics UP"], ["down", "Mics DOWN"],
    ["switches", "Mic switches"], ["leads", "Leads, lines & solos"], ["notes", "Notes"]],
  "on now": [["QL", "QL"], ["Pg", "Pg"], ["scene", "Song / Scene"], ["cue", "GO cue"], ["on", "Mics ON (↑ just up)"], ["off", "Mics OFF onstage (↓ just down)"],
    ["switches", "Mic switches"], ["leads", "Leads, lines & solos"], ["notes", "Notes"]],
};
const RS_TOGGLES = [["short", "ALL … except", "Short form: “ALL ON except Ch9” when that's the shorter list"],
  ["chnum", "Ch numbers", "“Ch3 Mae” or just “Mae”"], ["symbols", "Symbols", "▲ lead, ★ one line, ↘ ↗ ↕ mid-scene changes"],
  ["colors", "Colors", "Text colors (green on, red down …)"], ["stripes", "Stripes", "Shade every other row"],
  ["acts", "Act bars", "A bar where each act starts"], ["mergeq", "SQ/PQ in GO cue", "Don't list sound / projection cues on their own: the GO cue gets “+ SQ” (“+ SQ×2” for two) — they happen around or during it"], ["allnotes", "Notes on every scene", "Show notes on every scene of their range (off: first and last only, like the spreadsheet)"]];

function rsDefaults() {
  const L = RS.set.LAYOUT, E = RS.set.EXCEPT_LISTS;
  const cols = {};
  for (const mode of Object.keys(RS_COLS)) {
    cols[mode] = {};
    for (const [k] of RS_COLS[mode]) { const c = L[mode]?.cols?.[k] || [12, 11]; cols[mode][k] = {w: c[0], pt: c[1], hide: false}; }
  }
  return {mode: RS.set.RUN_SHEETS[0] || "changes", short: {changes: !!E.changes, "on now": !!E["on now"]}, chnum: true, symbols: true, colors: true,
    stripes: true, acts: true, allnotes: false, mergeq: !!RS.set.MERGE_QLAB_CUES, density: 1, zoom: {changes: L.changes?.zoom || 100, "on now": L["on now"]?.zoom || 100}, cols};
}
async function runSheetPage(path, g) {
  S.show = path;
  if (document.body.classList.contains("runmode")) leaveShowMode();
  if (document.body.classList.contains("refmode")) leaveRefMode();
  document.body.classList.add("sheetmode");
  $("#side").hidden = true;
  $("#main").innerHTML = `<div class="empty"><span class="spin"></span></div>`;
  const [r, st] = await Promise.all([api("/api/dash?" + q({show: path})), api("/api/settings?" + q({show: path}))]);
  if (g !== S.gen) return;
  if (!r.analysis?.ok || !st.values) {
    $("#main").innerHTML = `<div class="page"><div class="card"><h3>Can't show the run sheet</h3><p>${esc(r.analysis?.error || st.error || "")}</p><a class="btn" href="${showLink(path)}">Back</a></div></div>`;
    return;
  }
  RS.a = r.analysis; RS.info = sceneChanges(RS.a); RS.set = st.values; RS.allSet = st;
  RS.name = (S.shows.find(s => s.path === path) || {}).name || path.split("/").pop();
  const saved = (S.prefs.sheet || {})[path];
  RS.v = saved ? Object.assign(rsDefaults(), clone(saved)) : rsDefaults();
  try { RS.cur = Math.max(0, Math.min(+(localStorage.getItem("run-pos:" + path) || 0), RS.a.scenes.length - 1)); } catch (e) { RS.cur = 0; }
  drawSheet();
}
function leaveSheetMode() {
  liveDetach();
  document.body.classList.remove("sheetmode");
  $("#side").hidden = false;
}
let rsSaveT = null;
function rsRemember() {
  clearTimeout(rsSaveT);
  rsSaveT = setTimeout(() => savePrefs({sheet: Object.assign({}, S.prefs.sheet || {}, {[S.show]: RS.v})}), 400);
  rsDirtyBadge();
}
// what the spreadsheet would get from this view, vs what the settings say now
function rsSheetPatch() {
  const v = RS.v, L = clone(RS.set.LAYOUT), E = clone(RS.set.EXCEPT_LISTS);
  for (const mode of Object.keys(RS_COLS)) {
    E[mode] = !!v.short[mode];
    if (!L[mode]) continue;
    L[mode].zoom = Math.round(v.zoom[mode]);
    for (const [k] of RS_COLS[mode]) if (L[mode].cols?.[k]) L[mode].cols[k] = [Math.round(v.cols[mode][k].w), Math.round(v.cols[mode][k].pt)];
  }
  return {LAYOUT: L, EXCEPT_LISTS: E, MERGE_QLAB_CUES: !!v.mergeq};
}
function rsDiffers() {
  const p = rsSheetPatch();
  return JSON.stringify(p.LAYOUT) !== JSON.stringify(RS.set.LAYOUT) || JSON.stringify(p.EXCEPT_LISTS) !== JSON.stringify(RS.set.EXCEPT_LISTS) || p.MERGE_QLAB_CUES !== !!RS.set.MERGE_QLAB_CUES;
}
function rsDirtyBadge() {
  const b = $("#rs-save");
  if (b) { b.disabled = !rsDiffers(); b.title = b.disabled ? "The spreadsheet already looks like this" : "Write this format and these sizes into the SHOW sheet"; }
}

// ---------- cell contents (same rules as make_sheets.py's run sheets)
function rsCells(k) {
  const a = RS.a, s = a.scenes[k], x = RS.info[k], v = RS.v, T = RS.set.TEXT_COLOR;
  const st = i => s.cells[i][0];
  const mark = i => v.symbols ? ({LEAD: "▲", LINE: "★"}[st(i)] || MID_SYM[st(i)] || "") : "";
  const nm = i => (v.chnum ? `Ch${a.board[i]} ` : "") + nameOf(s, i);
  const col = c => v.colors && c ? ` style="color:#${c}"` : "";
  const tc = i => MID_SYM[st(i)] ? T.LINE : T[st(i)] || T.ON;
  const item = (i, pre = "", c = tc(i)) => `<span class="rsn"${col(c)}>${pre}${mark(i)}${esc(nm(i))}</span>`;
  const list = (ix, f) => ix.map(f).join(", ");
  const big = (t, c) => `<b${col(c)}>${t}</b>`;
  const short = v.short[v.mode];
  const out = {};
  out.QL = `<b>${s.n}</b>`;
  out.Pg = esc(s.page);
  const notes = notesAt(rsNotes(), s.n).filter(n => v.allnotes || +n.from === s.n || +n.to === s.n);
  out.scene = `<b>${esc(s.shown)}</b>` + notes.map(n => `<div class="rsnote">⚠ ${n.ch ? "Ch" + esc(n.ch) + ": " : ""}${esc(n.note)}</div>`).join("");
  const mg = mergeCues(s.cue.map(t => t.replace(/^Cue( start| is)?\s*:?\s*/, "")), s.extra, a.settings.qlab, v.mergeq);
  out.cue = mg.cues.map((t, j) => {
    const ty = (a.settings.cue_types.find(c => t.toUpperCase().startsWith(c[0])) || [])[2];
    const cp = cuePage(t), qlab = a.settings.qlab.some(q => t.toUpperCase().startsWith(q));
    return `<div class="${qlab ? "rsq" : ""}"${col(ty)}>${esc(cp.text)}${pageTag(cp.page)}${qlab ? cueGoHTML(cp.go) : ""}${j ? "" : mergeTagHTML(mg.tag)}</div>`;
  }).join("");
  const offAfter = a.board.map((b, i) => i).filter(i => !x.on.includes(i));
  const strip = (kind, key) => () => chanStrip(a, s, x, kind, i => nameOf(s, i), key);   // each column: names, strip or both (⚙)
  if (v.mode === "changes") {
    out.up = !x.up.length ? "" : stripOr("up", !offAfter.length ? big("ALL ON", T.ON) :
      short && offAfter.length < x.up.length ? big("ALL ON except ", T.ON) + list(offAfter, i => item(i, "", T.other)) : list(x.up, i => item(i)),
      !offAfter.length || (short && offAfter.length < x.up.length), strip("up", "up"));
    out.down = !x.down.length ? "" : stripOr("down", !x.on.length ? big("ALL OFF", T.DOWN) :
      short && x.on.length < x.down.length ? big("ALL OFF except ", T.DOWN) + list(x.on, i => item(i)) : list(x.down, i => item(i, "", T.DOWN)),
      !x.on.length || (short && x.on.length < x.down.length), strip("down", "down"));
  } else {
    const upMark = i => x.up.includes(i) ? "↑" : "";
    out.on = x.on.length === a.board.length ? big("ALL ON", T.ON) + (x.up.length ? ` (↑ ${list(x.up, i => esc(nm(i)))})` : "") :
      list(x.on, i => item(i, upMark(i)));
    const offI = a.board.map((b, i) => i).filter(i => x.down.includes(i) || (!x.on.includes(i) && ["OFF", "SWITCH", "OFF-ON", "OFF-ON-OFF"].includes(st(i))));
    out.off = list(offI, i => item(i, x.down.includes(i) ? "↓" : "", x.down.includes(i) ? T.DOWN : MID_SYM[st(i)] ? T.LINE : T.OFF));
    if (short) {
      const notOn = offAfter, up = x.up.length ? ` <span class="rsm">(↑ ${x.up.length} just up)</span>` : "", dn = x.down.length ? ` <span class="rsm">(↓ ${x.down.length} just down)</span>` : "";
      if (notOn.length && notOn.length < x.on.length) out.on = big("ALL ON except ", T.ON) + list(notOn, i => item(i, "", T.other)) + up;
      if (!x.on.length && x.down.length) out.off = big("ALL OFF", T.DOWN) + dn;
      else if (x.on.length && offI.length > x.on.length) out.off = big("ALL OTHERS OFF", T.DOWN) + dn;
    }
    const allOn = x.on.length === a.board.length || (short && offAfter.length && offAfter.length < x.on.length);
    const allOff = short && ((!x.on.length && x.down.length) || (x.on.length && offI.length > x.on.length));
    if (x.on.length) out.on = stripOr("on", out.on, allOn, strip("now", "on"));
    if (offI.length || x.down.length) out.off = stripOr("off", out.off, allOff, strip("off", "off"));
  }
  out.switches = x.sw.map(w => `<div${col(T.SWITCH)}>Ch${a.board[w.i]} ${esc(w.frm)} → ${esc(w.to)}</div>`).join("");
  const lo = leadOpts();
  const leads = lo.fmt === "full" && lo.leads && lo.mid ?
    s.cells.map(([sst], i) => sst === "LEAD" ? `<div${col(T.LEAD)}>${v.symbols ? "▲ " : ""}${esc(nm(i))}</div>` : "").join("") +
    x.lines.map(l => l.group ? `<div${col(T.LINE)}>${v.symbols ? l.sym + " " : ""}${esc(l.text)}: ${esc(groupText(l, nm))}${pageTag(l.page)}</div>` :
      `<div${col(l.sym === "♪" ? T.LEAD : T.LINE)}>${v.symbols ? l.sym + " " : ""}${esc(nm(l.i))}: ${esc(l.text)}${pageTag(l.page)}</div>`).join("") :
    leadItems(a, s, x, nm, v.symbols).map(it => `<div${col(it.kind === "lead" || it.kind === "solo" ? T.LEAD : T.LINE)}>${esc(it.text)}${pageTag(it.page)}</div>`).join("");   // simpler (⚙ / column menu)
  out.switches = stripOr("switches", out.switches, false, strip("switches", "switches"));
  out.leads = stripOr("leads", leads, false, strip("leads", "leads"));
  out.notes = x.notes.map(t => `<div>${t.sym ? t.sym + " " : ""}${t.i !== null ? esc(nm(t.i)) + ": " : ""}${esc(t.text)}</div>`).join("");
  return out;
}
const rsNotes = () => (RS.a.show_notes || []).map(n => ({from: n.frm, to: n.to, ch: n.ch, kind: n.kind, note: n.note}));

// ---------- drawing
function drawSheet() {
  const v = RS.v, a = RS.a, cols = rsOrdered(v.mode).filter(([k]) => !v.cols[v.mode][k].hide);
  const z = v.zoom[v.mode] / 100;
  const px = w => Math.round(w * 7.4 * z);               // Excel column width (characters) -> pixels
  const fs = pt => (pt * 1.333 * z).toFixed(1) + "px";   // points -> pixels at this zoom
  const pad = [2, 5, 9][v.density];
  let prevAct = null;
  const body = a.scenes.map((s, k) => {
    const c = rsCells(k);
    const bar = v.acts && (prevAct === null || s.act !== prevAct);
    prevAct = s.act;
    const qlab = a.settings.qlab.some(t => [...s.cue, ...s.extra].some(x => x.toUpperCase().startsWith(t)));   // still highlighted when merged
    return (bar ? `<tr class="rsact"><td colspan="${cols.length}">ACT ${esc(s.act)}</td></tr>` : "") +
      `<tr class="${v.stripes && k % 2 ? "rsband" : ""} ${k === RS.cur ? "rscur" : k === RS.cur + 1 ? "rsnext" : k === RS.cur - 1 ? "rsprev" : ""}" data-k="${k}">${cols.map(([key]) =>
        `<td class="rs-${key} ${key === "cue" && qlab ? "rsqlab" : ""}" style="font-size:${fs(v.cols[v.mode][key].pt)};padding:${pad}px 6px"><div class="rsc">${c[key] || ""}</div></td>`).join("")}</tr>`;
  }).join("");
  $("#main").innerHTML = `<div class="rsheet">
    <header class="rstop">
      <button class="btn small" id="rs-x" title="Back to the dashboard">✕</button><b>${esc(RS.name)}</b>
      <span class="seg">${showViewSwitch("sheet")}</span>
      <div class="seg">${Object.keys(RS_COLS).map(m => `<button class="${v.mode === m ? "on" : ""}" data-mode="${m}">${m === "changes" ? "Changes" : "On now"}</button>`).join("")}</div>
      ${RS_TOGGLES.map(([k, l, h]) => `<button class="tgl ${(k === "short" ? v.short[v.mode] : v[k]) ? "on" : ""}" data-tg="${k}" title="${esc(h)}">${l}</button>`).join("")}
      <span class="sep"></span>
      <span class="seg" title="Row spacing">${["Tight", "Normal", "Roomy"].map((l, i) => `<button class="${v.density === i ? "on" : ""}" data-den="${i}">${l}</button>`).join("")}</span>
      <span class="seg" title="Zoom"><button data-z="-10">A−</button><button data-z="0">${Math.round(v.zoom[v.mode])}%</button><button data-z="10">A+</button></span>
      <button class="btn small" id="rs-cols">Columns</button>
      <button class="btn small" id="rs-strip" title="Show columns as a strip of every channel in the plot's colors: each column, its size, line order">▦ Strips</button>
      <span class="grow"></span>
      <span class="rslive">${liveButtons()}</span>
      <button class="btn small" id="rs-edit" title="Change the current scene's cues or add a note">✎ Cue / note</button>
      <button class="btn small" id="rs-set" title="Scrolling, highlight colors, names, cues …">⚙</button>
      <button class="btn small" id="rs-reset" title="Back to how the spreadsheet looks">Reset</button>
      <button class="btn small primary" id="rs-save">Save to spreadsheet</button>
    </header>${typeof followBar === "function" ? followBar() : ""}
    <div class="rswrap" id="rs-wrap"><table class="rst" style="width:${cols.reduce((t, [k]) => t + px(v.cols[v.mode][k].w), 0)}px">
      <colgroup>${cols.map(([k]) => `<col style="width:${px(v.cols[v.mode][k].w)}px">`).join("")}</colgroup>
      <thead><tr>${cols.map(([k, l]) => `<th data-col="${k}" style="font-size:${fs(Math.min(v.cols[v.mode][k].pt, 12))}"><span class="rsh">${esc(l)}</span><i class="rsgrip" data-grip="${k}"></i></th>`).join("")}</tr></thead>
      <tbody>${body}</tbody></table></div>
    <footer class="rsfoot">Drag a column's right edge to resize it · click a column name for its font size · click a row (or ↑ ↓ / space) to mark where you are ·
      these change this page only, until you press Save to spreadsheet</footer></div>`;

  $("#rs-x").onclick = () => { leaveSheetMode(); go(showLink(S.show)); };
  bindViewSwitch();
  $$("[data-mode]").forEach(b => b.onclick = () => { v.mode = b.dataset.mode; rsRemember(); drawSheet(); });
  $$("[data-tg]").forEach(b => b.onclick = () => { const k = b.dataset.tg; if (k === "short") v.short[v.mode] = !v.short[v.mode]; else v[k] = !v[k]; rsRemember(); drawSheet(); });
  $$("[data-den]").forEach(b => b.onclick = () => { v.density = +b.dataset.den; rsRemember(); drawSheet(); });
  $$("[data-z]").forEach(b => b.onclick = () => {
    const d = +b.dataset.z;
    v.zoom[v.mode] = d ? Math.max(40, Math.min(250, v.zoom[v.mode] + d)) : (RS.set.LAYOUT[v.mode]?.zoom || 100);
    rsRemember(); drawSheet();
  });
  $("#rs-cols").onclick = rsColumnsDialog;
  $("#rs-strip").onclick = () => stripDialog(drawSheet);
  $("#rs-reset").onclick = async () => {
    if (!(await ask("Reset the view?", "Back to the format and sizes the spreadsheet has now (from the show's settings).", "Reset"))) return;
    const keep = v.mode; RS.v = rsDefaults(); RS.v.mode = keep; rsRemember(); drawSheet();
  };
  $("#rs-save").onclick = rsSaveToSheet;
  bindLiveButtons(drawSheet);
  liveAttach(RS.a.scenes, () => RS.cur, (to, remote) => rsGo(to, true, remote));
  if (typeof followAttach === "function") followAttach(RS.a.scenes, () => RS.cur, (to, send) => rsGo(to, true, send ? false : "nosend"));
  rsDirtyBadge();
  $$("tbody tr[data-k]").forEach(tr => tr.onclick = () => rsGo(+tr.dataset.k, false));
  $$("th[data-col] .rsh").forEach(h => h.onclick = e => rsColMenu(h.parentElement.dataset.col, e));
  $$("[data-grip]").forEach(g => g.onmousedown = e => rsDrag(e, g.dataset.grip, z));
  showColorVars($(".rsheet"));
  if ($("#rs-set")) $("#rs-set").onclick = () => runSettings(drawSheet);
  if ($("#rs-edit")) $("#rs-edit").onclick = () => editSceneDialog(RS.a.scenes[RS.cur].n);
  clampLongCells();
  const cur = $("tr.rscur");
  if (cur) scrollCurrent($("#rs-wrap"), cur, $(".rst thead")?.offsetHeight || 0);
}
// a cell much longer than the rest of its row is cut to the row's height, with "more" (⚙: show all)
function clampLongCells() {
  if (so().showAll) return;
  for (const tr of $$(".rst tbody tr[data-k]")) {
    const boxes = $$(".rsc", tr), h = boxes.map(b => b.scrollHeight);
    if (boxes.length < 2) continue;
    const sorted = h.slice().sort((x, y) => y - x), limit = Math.max(sorted[1] * 1.15, 80);
    boxes.forEach((b, i) => {
      if (h[i] <= Math.max(limit * 1.6, 120)) return;
      b.style.maxHeight = limit + "px";
      b.classList.add("clamped");
      const t = document.createElement("button");
      t.className = "rsmore"; t.textContent = "▾ more";
      const flip = () => { const open = b.classList.toggle("open"); b.style.maxHeight = open ? "none" : limit + "px"; t.textContent = open ? "▴ less" : "▾ more"; };
      t.onclick = e => { e.stopPropagation(); flip(); };
      b.after(t);
      b.parentElement.ondblclick = e => { e.preventDefault(); window.getSelection()?.removeAllRanges(); flip(); };   // anywhere in the cell
    });
  }
}
function rsGo(k, scroll = true, remote = false) {
  const from = RS.cur;
  RS.cur = Math.max(0, Math.min(k, RS.a.scenes.length - 1));
  liveMoved(RS.a.scenes, from, RS.cur, remote);       // MIDI / OSC out, if 📤 Send is on
  try { localStorage.setItem("run-pos:" + S.show, String(RS.cur)); } catch (e) { /* ignore */ }
  $$("tr.rscur, tr.rsnext, tr.rsprev").forEach(t => t.classList.remove("rscur", "rsnext", "rsprev"));
  $(`tr[data-k="${RS.cur + 1}"]`)?.classList.add("rsnext");
  $(`tr[data-k="${RS.cur - 1}"]`)?.classList.add("rsprev");
  const tr = $(`tr[data-k="${RS.cur}"]`);
  if (tr) { tr.classList.add("rscur"); if (scroll) scrollCurrent($("#rs-wrap"), tr, $(".rst thead")?.offsetHeight || 0); }
}
function rsDrag(e, key, z) {
  e.preventDefault(); e.stopPropagation();
  const c = RS.v.cols[RS.v.mode][key], x0 = e.clientX, w0 = c.w;
  const th = e.target.parentElement, idx = [...th.parentElement.children].indexOf(th);
  const colEl = $$("colgroup col")[idx], table = $(".rst");
  const tw0 = table.offsetWidth, cw0 = colEl.offsetWidth;
  const move = ev => {
    const dx = ev.clientX - x0;
    c.w = Math.max(3, Math.round((w0 + dx / (7.4 * z)) * 2) / 2);
    const nw = Math.max(20, cw0 + dx);
    colEl.style.width = nw + "px";
    table.style.width = (tw0 + nw - cw0) + "px";
  };
  const up = () => { document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up); rsRemember(); drawSheet(); };
  document.addEventListener("mousemove", move);
  document.addEventListener("mouseup", up);
}
function rsColMenu(key, e) {
  const c = RS.v.cols[RS.v.mode][key], label = RS_COLS[RS.v.mode].find(x => x[0] === key)[1];
  modal({title: label, html: `
    <div class="row"><b>Font size</b><button class="btn" data-fs="-1">A−</button><span class="mono" id="cm-pt">${c.pt} pt</span><button class="btn" data-fs="1">A+</button></div>
    <div class="row" style="margin-top:10px"><b>Width</b><input type="range" min="3" max="80" step="0.5" value="${c.w}" id="cm-w" style="width:220px"><span class="mono" id="cm-wv">${c.w}</span></div>
    <label class="row" style="margin-top:10px;gap:6px"><input type="checkbox" id="cm-hide" ${c.hide ? "checked" : ""}> Hide this column (on this page only)</label>
    <div class="row" style="margin-top:10px"><b>Move</b><button class="btn" id="cm-l">◀ Left</button><button class="btn" id="cm-r">Right ▶</button></div>
    ${STRIP_COLS.some(([k]) => k === key) ? `<div class="row" style="margin-top:10px"><b>Show as</b><select class="inp" id="cm-strip">${(MIC_COLS.includes(key) ? STRIP_MODES : STRIP_MODES_SHORT).map(([v, l]) =>
      `<option value="${v}" ${stripMode(key) === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
    ${key === "leads" ? leadFormHTML() : ""}
    <div class="row" style="margin-top:10px"><b>Strip size</b><button class="btn" data-ss="-1">−</button><span class="mono" id="cm-ss">${Math.round(stripScale(key) * 100)}%</span><button class="btn" data-ss="1">+</button></div>` : ""}`,
    onOpen: m => {
      $$("[data-fs]", m).forEach(b => b.onclick = () => { c.pt = Math.max(6, Math.min(40, c.pt + +b.dataset.fs)); $("#cm-pt", m).textContent = c.pt + " pt"; rsRemember(); drawSheet(); });
      $("#cm-w", m).oninput = ev => { c.w = +ev.target.value; $("#cm-wv", m).textContent = c.w; rsRemember(); drawSheet(); };
      $("#cm-hide", m).onchange = ev => { c.hide = ev.target.checked; rsRemember(); drawSheet(); };
      $("#cm-l", m).onclick = () => rsMove(RS.v.mode, key, -1);
      $("#cm-r", m).onclick = () => rsMove(RS.v.mode, key, 1);
      $$("#lf-fmt, #lf-lead, #lf-mid", m).forEach(el => el.onchange = async () => { await savePrefs({run: Object.assign(runPrefs(), leadFormRead(m))}); drawSheet(); });
      if ($("#cm-strip", m)) $("#cm-strip", m).onchange = async ev => { await setStrip(key, {mode: ev.target.value}); drawSheet(); };
      $$("[data-ss]", m).forEach(b => b.onclick = async () => {
        const z = Math.round(Math.max(0.5, Math.min(3, stripScale(key) + 0.1 * +b.dataset.ss)) * 10) / 10;
        await setStrip(key, {scale: z}); $("#cm-ss", m).textContent = Math.round(z * 100) + "%"; drawSheet();
      });
    }, buttons: [{label: "Done", primary: true}]});
}
// column order of the live run sheet (page only: the spreadsheet keeps its own order)
function rsOrdered(mode) {
  const order = (RS.v.order || {})[mode] || [];
  const rank = k => { const r = order.indexOf(k); return r < 0 ? 100 + RS_COLS[mode].findIndex(c => c[0] === k) : r; };
  return RS_COLS[mode].slice().sort((x, y) => rank(x[0]) - rank(y[0]));
}
function rsMove(mode, key, d) {
  const keys = rsOrdered(mode).map(c => c[0]), i = keys.indexOf(key), j = i + d;
  if (j < 0 || j >= keys.length) return;
  [keys[i], keys[j]] = [keys[j], keys[i]];
  RS.v.order = Object.assign({}, RS.v.order || {}, {[mode]: keys});
  rsRemember(); drawSheet();
}
function rsColumnsDialog() {
  const mode = RS.v.mode;
  const draw = m => {
    const list = rsOrdered(mode);
    $(".mb", m).innerHTML = `<p class="muted" style="margin-top:0">Which columns this page shows, their order, width (characters) and font size (pt). Hiding and order are for this page only; the spreadsheet keeps all its columns.</p>
    <table class="et"><tr><th>Show</th><th>Column</th><th>Width</th><th>Font</th><th>Order</th></tr>${list.map(([k, l], i) => {
      const c = RS.v.cols[mode][k];
      return `<tr><td><input type="checkbox" data-show="${k}" ${c.hide ? "" : "checked"}></td><td>${esc(l)}</td>
        <td><input class="inp" type="number" min="3" max="80" step="0.5" data-w="${k}" value="${c.w}"></td><td><input class="inp" type="number" min="6" max="40" data-pt="${k}" value="${c.pt}"></td>
        <td class="x"><button class="btn small ghost" data-omv="${k}:-1" ${i ? "" : "disabled"}>↑</button><button class="btn small ghost" data-omv="${k}:1" ${i < list.length - 1 ? "" : "disabled"}>↓</button></td></tr>`;
    }).join("")}</table>`;
    bind(m);
  };
  const bind = m => {
      $$("[data-omv]", m).forEach(b => b.onclick = () => { const [k, d] = b.dataset.omv.split(":"); rsMove(mode, k, +d); draw(m); });
      const upd = () => { rsRemember(); drawSheet(); };
      $$("[data-show]", m).forEach(x => x.onchange = () => { RS.v.cols[mode][x.dataset.show].hide = !x.checked; upd(); });
      $$("[data-w]", m).forEach(x => x.onchange = () => { RS.v.cols[mode][x.dataset.w].w = Math.max(3, +x.value || 3); upd(); });
      $$("[data-pt]", m).forEach(x => x.onchange = () => { RS.v.cols[mode][x.dataset.pt].pt = Math.max(6, +x.value || 6); upd(); });
  };
  modal({title: "Columns", onOpen: draw, buttons: [{label: "Default order", onClick: () => { RS.v.order = Object.assign({}, RS.v.order || {}, {[mode]: []}); rsRemember(); drawSheet(); }},
    {label: "Done", primary: true}]});
}
async function rsSaveToSheet() {
  const p = rsSheetPatch(), v = RS.v;
  const hidden = Object.entries(v.cols[v.mode]).filter(([, c]) => c.hide).map(([k]) => RS_COLS[v.mode].find(x => x[0] === k)[1]);
  if (!(await ask("Save to spreadsheet?", `The SHOW sheet's run sheets get this page's format and sizes:
      <ul><li>Short form (“ALL … except”): Changes ${p.EXCEPT_LISTS.changes ? "on" : "off"}, On now ${p.EXCEPT_LISTS["on now"] ? "on" : "off"}</li>
      <li>SQ / PQ: ${p.MERGE_QLAB_CUES ? "a tag on the GO cue (“+ SQ×2”)" : "each listed on its own"} (the PLOT INPUT keeps every cue either way)</li>
      <li>Column widths, font sizes and zoom of both run sheets</li></ul>
      Then the sheets are made again (your own notes in the SHOW sheet are kept).
      ${hidden.length ? `<br><span class="muted small">Hidden columns (${esc(hidden.join(", "))}) stay in the spreadsheet; hiding is for this page only. Ch numbers, symbols, colors, stripes and act bars are page-only too.</span>` : ""}`, "Save and remake"))) return;
  const vals = clone(RS.set);
  Object.assign(vals, p);
  const b = busy("Saving to the spreadsheet");
  const r = await post("settings_save", {show: S.show, values: vals});
  const r2 = r.ok ? await post("sheets", {show: S.show}) : r;
  b.close();
  if (!r.ok || !r2.ok) return showOutput("Not saved", r.ok ? r2 : r);
  RS.set = vals;
  rsDirtyBadge();
  toast("Saved: the SHOW sheet now looks like this page", "ok", 5000);
}
document.addEventListener("keydown", e => {
  if (!document.body.classList.contains("sheetmode") || $(".modal") || e.metaKey || e.ctrlKey || e.altKey) return;
  if (["ArrowDown", " ", "PageDown"].includes(e.key)) { e.preventDefault(); rsGo(RS.cur + 1); }
  else if (["ArrowUp", "PageUp"].includes(e.key)) { e.preventDefault(); rsGo(RS.cur - 1); }
});
