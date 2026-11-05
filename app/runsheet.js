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
  ["acts", "Act bars", "A bar where each act starts"], ["allnotes", "Notes on every scene", "Show notes on every scene of their range (off: first and last only, like the spreadsheet)"]];

function rsDefaults() {
  const L = RS.set.LAYOUT, E = RS.set.EXCEPT_LISTS;
  const cols = {};
  for (const mode of Object.keys(RS_COLS)) {
    cols[mode] = {};
    for (const [k] of RS_COLS[mode]) { const c = L[mode]?.cols?.[k] || [12, 11]; cols[mode][k] = {w: c[0], pt: c[1], hide: false}; }
  }
  return {mode: RS.set.RUN_SHEETS[0] || "changes", short: {changes: !!E.changes, "on now": !!E["on now"]}, chnum: true, symbols: true, colors: true,
    stripes: true, acts: true, allnotes: false, density: 1, zoom: {changes: L.changes?.zoom || 100, "on now": L["on now"]?.zoom || 100}, cols};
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
  return {LAYOUT: L, EXCEPT_LISTS: E};
}
function rsDiffers() {
  const p = rsSheetPatch();
  return JSON.stringify(p.LAYOUT) !== JSON.stringify(RS.set.LAYOUT) || JSON.stringify(p.EXCEPT_LISTS) !== JSON.stringify(RS.set.EXCEPT_LISTS);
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
  const nm = i => (v.chnum ? `Ch${a.board[i]} ` : "") + (s.cells[i][1] || "?");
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
  out.cue = [...s.cue.map(t => t.replace(/^Cue( start| is)?\s*:?\s*/, "")), ...s.extra].map(t => {
    const ty = (a.settings.cue_types.find(c => t.toUpperCase().startsWith(c[0])) || [])[2];
    return `<div${col(ty)}>${esc(t)}</div>`;
  }).join("");
  const offAfter = a.board.map((b, i) => i).filter(i => !x.on.includes(i));
  if (v.mode === "changes") {
    out.up = !x.up.length ? "" : !offAfter.length ? big("ALL ON", T.ON) :
      short && offAfter.length < x.up.length ? big("ALL ON except ", T.ON) + list(offAfter, i => item(i, "", T.other)) : list(x.up, i => item(i));
    out.down = !x.down.length ? "" : !x.on.length ? big("ALL OFF", T.DOWN) :
      short && x.on.length < x.down.length ? big("ALL OFF except ", T.DOWN) + list(x.on, i => item(i)) : list(x.down, i => item(i, "", T.DOWN));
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
  }
  out.switches = x.sw.map(w => `<div${col(T.SWITCH)}>Ch${a.board[w.i]} ${esc(w.frm)} → ${esc(w.to)}</div>`).join("");
  const leads = s.cells.map(([sst], i) => sst === "LEAD" ? `<div${col(T.LEAD)}>${v.symbols ? "▲ " : ""}${esc(nm(i))}</div>` : "").join("") +
    x.lines.map(l => `<div${col(l.sym === "♪" ? T.LEAD : T.LINE)}>${v.symbols ? l.sym + " " : ""}${esc(nm(l.i))}: ${esc(l.text)}</div>`).join("");
  out.leads = leads;
  out.notes = x.notes.map(t => `<div>${t.sym ? t.sym + " " : ""}${t.i !== null ? esc(nm(t.i)) + ": " : ""}${esc(t.text)}</div>`).join("");
  return out;
}
const rsNotes = () => (RS.a.show_notes || []).map(n => ({from: n.frm, to: n.to, ch: n.ch, kind: n.kind, note: n.note}));

// ---------- drawing
function drawSheet() {
  const v = RS.v, a = RS.a, cols = RS_COLS[v.mode].filter(([k]) => !v.cols[v.mode][k].hide);
  const z = v.zoom[v.mode] / 100;
  const px = w => Math.round(w * 7.4 * z);               // Excel column width (characters) -> pixels
  const fs = pt => (pt * 1.333 * z).toFixed(1) + "px";   // points -> pixels at this zoom
  const pad = [2, 5, 9][v.density];
  let prevAct = null;
  const body = a.scenes.map((s, k) => {
    const c = rsCells(k);
    const bar = v.acts && (prevAct === null || s.act !== prevAct);
    prevAct = s.act;
    const qlab = a.settings.qlab.some(t => [...s.cue, ...s.extra].some(x => x.toUpperCase().startsWith(t)));
    return (bar ? `<tr class="rsact"><td colspan="${cols.length}">ACT ${esc(s.act)}</td></tr>` : "") +
      `<tr class="${v.stripes && k % 2 ? "rsband" : ""} ${k === RS.cur ? "rscur" : ""}" data-k="${k}">${cols.map(([key]) =>
        `<td class="rs-${key}" style="font-size:${fs(v.cols[v.mode][key].pt)};padding:${pad}px 6px;${key === "cue" && qlab ? `background:#${RS.set.QLAB_FILL}33;` : ""}">${c[key] || ""}</td>`).join("")}</tr>`;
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
      <span class="grow"></span>
      <button class="btn small" id="rs-reset" title="Back to how the spreadsheet looks">Reset</button>
      <button class="btn small primary" id="rs-save">Save to spreadsheet</button>
    </header>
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
  $("#rs-reset").onclick = async () => {
    if (!(await ask("Reset the view?", "Back to the format and sizes the spreadsheet has now (from the show's settings).", "Reset"))) return;
    const keep = v.mode; RS.v = rsDefaults(); RS.v.mode = keep; rsRemember(); drawSheet();
  };
  $("#rs-save").onclick = rsSaveToSheet;
  rsDirtyBadge();
  $$("tbody tr[data-k]").forEach(tr => tr.onclick = () => rsGo(+tr.dataset.k, false));
  $$("th[data-col] .rsh").forEach(h => h.onclick = e => rsColMenu(h.parentElement.dataset.col, e));
  $$("[data-grip]").forEach(g => g.onmousedown = e => rsDrag(e, g.dataset.grip, z));
  const cur = $("tr.rscur");
  if (cur) cur.scrollIntoView({block: "center"});
}
function rsGo(k, scroll = true) {
  RS.cur = Math.max(0, Math.min(k, RS.a.scenes.length - 1));
  try { localStorage.setItem("run-pos:" + S.show, String(RS.cur)); } catch (e) { /* ignore */ }
  $$("tr.rscur").forEach(t => t.classList.remove("rscur"));
  const tr = $(`tr[data-k="${RS.cur}"]`);
  if (tr) { tr.classList.add("rscur"); if (scroll) tr.scrollIntoView({block: "center", behavior: "smooth"}); }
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
    <label class="row" style="margin-top:10px;gap:6px"><input type="checkbox" id="cm-hide" ${c.hide ? "checked" : ""}> Hide this column (on this page only)</label>`,
    onOpen: m => {
      $$("[data-fs]", m).forEach(b => b.onclick = () => { c.pt = Math.max(6, Math.min(40, c.pt + +b.dataset.fs)); $("#cm-pt", m).textContent = c.pt + " pt"; rsRemember(); drawSheet(); });
      $("#cm-w", m).oninput = ev => { c.w = +ev.target.value; $("#cm-wv", m).textContent = c.w; rsRemember(); drawSheet(); };
      $("#cm-hide", m).onchange = ev => { c.hide = ev.target.checked; rsRemember(); drawSheet(); };
    }, buttons: [{label: "Done", primary: true}]});
}
function rsColumnsDialog() {
  const mode = RS.v.mode;
  modal({title: "Columns", html: `<p class="muted" style="margin-top:0">Which columns this page shows, their width (characters) and font size (pt). Hidden columns stay in the spreadsheet.</p>
    <table class="et"><tr><th>Show</th><th>Column</th><th>Width</th><th>Font</th></tr>${RS_COLS[mode].map(([k, l]) => {
      const c = RS.v.cols[mode][k];
      return `<tr><td><input type="checkbox" data-show="${k}" ${c.hide ? "" : "checked"}></td><td>${esc(l)}</td>
        <td><input class="inp" type="number" min="3" max="80" step="0.5" data-w="${k}" value="${c.w}"></td><td><input class="inp" type="number" min="6" max="40" data-pt="${k}" value="${c.pt}"></td></tr>`;
    }).join("")}</table>`,
    onOpen: m => {
      const upd = () => { rsRemember(); drawSheet(); };
      $$("[data-show]", m).forEach(x => x.onchange = () => { RS.v.cols[mode][x.dataset.show].hide = !x.checked; upd(); });
      $$("[data-w]", m).forEach(x => x.onchange = () => { RS.v.cols[mode][x.dataset.w].w = Math.max(3, +x.value || 3); upd(); });
      $$("[data-pt]", m).forEach(x => x.onchange = () => { RS.v.cols[mode][x.dataset.pt].pt = Math.max(6, +x.value || 6); upd(); });
    }, buttons: [{label: "Done", primary: true}]});
}
async function rsSaveToSheet() {
  const p = rsSheetPatch(), v = RS.v;
  const hidden = Object.entries(v.cols[v.mode]).filter(([, c]) => c.hide).map(([k]) => RS_COLS[v.mode].find(x => x[0] === k)[1]);
  if (!(await ask("Save to spreadsheet?", `The SHOW sheet's run sheets get this page's format and sizes:
      <ul><li>Short form (“ALL … except”): Changes ${p.EXCEPT_LISTS.changes ? "on" : "off"}, On now ${p.EXCEPT_LISTS["on now"] ? "on" : "off"}</li>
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
