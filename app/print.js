"use strict";
// Print view: pick sheets (cast list, characters, mics by channel, run sheet, switches, cues, scenes, mic grid,
// notes), preview them, then print or save as PDF from the browser's print dialog.

const PRINT_SECTIONS = [
  ["cast", "Cast list (actor → character, mic)"], ["chars", "Characters (character → actor)"], ["mics", "Mics by channel (who has each pack)"],
  ["run", "Run sheet (GO cue, mics up / down)"], ["switches", "Mic switches"], ["cues", "Cue list"], ["scenes", "Scene list + board titles"],
  ["grid", "Mic grid (colored)"], ["receivers", "Receivers"], ["key", "Key (colors, symbols, board labels)"], ["shownotes", "Show notes (workarounds, reminders, fix later)"], ["notes", "Notes & questions"]];
const PRINT_COLORS = {ON: "#d9ead3", LEAD: "#c9daf8", LINE: "#d9d2e9", OFF: "#fff2cc", SWITCH: "#f4cccc", OUT: "#ffffff",
  "ON-OFF": "#d9d2e9", "OFF-ON": "#d9d2e9", "ON-OFF-ON": "#d9d2e9", "OFF-ON-OFF": "#d9d2e9"};
// the show's own cell colors (Settings › Run sheets › Cell colors) on paper too
function printShowColors(a) {
  const c = (a.settings || {}).colors || {};
  for (const [k, v] of Object.entries(c)) if (/^[0-9a-f]{6}$/i.test(v)) PRINT_COLORS[k] = "#" + v;
  if (/^[0-9a-f]{6}$/i.test(c.LINE || "")) for (const k of ["ON-OFF", "OFF-ON", "ON-OFF-ON", "OFF-ON-OFF"]) PRINT_COLORS[k] = "#" + c.LINE;
}
const pNotes = () => (PR.a.show_notes || []).map(n => ({from: n.frm, to: n.to, ch: n.ch, kind: n.kind, note: n.note}));
const PR = {a: null, info: null};

// print settings: global paper options + one entry per sheet (on, order, text size, columns, page break)
function printPrefs() {
  const saved = S.prefs.print || {};
  const p = Object.assign({orient: "portrait", margin: 0.45, header: true, checks: false, castSort: "channel", cueTypes: [], mergeQ: false, strip: "off", order: null, sec: {}}, clone(saved));
  const ids = PRINT_SECTIONS.map(s => s[0]);
  p.order = (p.order || ids).filter(k => ids.includes(k));
  for (const k of ids) if (!p.order.includes(k)) p.order.push(k);
  for (const k of ids) {                 // older settings: one on-list, one size, one page-break switch
    p.sec[k] = Object.assign({on: saved.on ? saved.on.includes(k) : ["cast", "chars"].includes(k), size: saved.size || 11,
      brk: saved.newPage !== false, hide: []}, p.sec[k] || {});
  }
  delete p.on; delete p.size; delete p.newPage;
  return p;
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
  printShowColors(a);
  PR.info = sceneChanges(a);
  PR.name = (S.shows.find(s => s.path === path) || {}).name || path.split("/").pop();
  drawPrint();
}
PR.open = PR.open || new Set();
function sectionColumns(k, p) {        // the column names a sheet has (from its table headers)
  const d = document.createElement("div");
  d.innerHTML = PRINT_RENDER[k](p);
  return [...new Set($$("table.pt thead th", d).map(th => th.textContent.trim()).filter(Boolean))];
}
// split each table of a sheet into n parts side by side (first rows on the left), each with its column headings
function splitParts(sec, n) {
  if (n < 2) return;
  for (const t of $$("table.pt", sec)) {
    const rows = $$(":scope > tbody > tr", t);
    if (rows.length < 2) continue;
    const per = Math.ceil(rows.length / n);
    const wrap = document.createElement("div");
    wrap.className = "psplit";
    wrap.style.gridTemplateColumns = `repeat(${n}, minmax(0, 1fr))`;
    for (let k = 0; k < n; k++) {
      const part = rows.slice(k * per, (k + 1) * per);
      if (!part.length) break;
      const c = t.cloneNode(false);
      if (t.tHead) c.append(t.tHead.cloneNode(true));
      const tb = document.createElement("tbody");
      part.forEach(r => tb.append(r.cloneNode(true)));
      c.append(tb);
      wrap.append(c);
    }
    t.replaceWith(wrap);
  }
}
// the biggest text size (px) at which a sheet fits on `pages` pages of the chosen paper and margins
function fitSection(sec, pages, p) {
  const land = p.orient === "landscape";
  const W = ((land ? 11 : 8.5) - 2 * p.margin) * 96, H = ((land ? 8.5 : 11) - 2 * p.margin) * 96 * pages * 0.96;
  const box = document.createElement("div");
  box.className = `pvpaper ${p.header ? "" : "nohead"}`;
  box.style.cssText = `position:absolute;left:-20000px;top:0;width:${W}px;max-width:none;padding:0;margin:0;box-shadow:none;visibility:hidden`;
  const c = sec.cloneNode(true);
  c.classList.remove("pbreak");
  c.style.marginTop = "0";
  box.append(c);
  document.body.append(box);
  let lo = 5, hi = 60;
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    c.style.fontSize = mid + "px";
    const fits = c.scrollHeight <= H && c.scrollWidth <= W + 1 && $$("table", c).every(t => t.scrollWidth <= t.parentElement.clientWidth + 1);
    if (fits) lo = mid; else hi = mid;
  }
  box.remove();
  return Math.floor(lo * 2) / 2;
}
function hideColumns(sec, hide) {
  if (!hide.length) return;
  for (const t of $$("table.pt", sec)) {
    const idx = $$("thead th", t).map((th, i) => hide.includes(th.textContent.trim()) ? i + 1 : 0).filter(Boolean);
    for (const i of idx) $$(`tr > :nth-child(${i})`, t).forEach(c => { if (!c.hasAttribute("colspan")) c.style.display = "none"; });
  }
}

function drawPrint() {
  const p = printPrefs(), a = PR.a;
  const label = Object.fromEntries(PRINT_SECTIONS);
  const types = [...new Set(a.cues.map(c => c.type).filter(Boolean))];
  const on = p.order.filter(k => p.sec[k].on);
  const sheetRow = (k, i) => {
    const s = p.sec[k], open = PR.open.has(k);
    const cols = open ? sectionColumns(k, p) : [];
    return `<div class="psec ${s.on ? "" : "off"}">
      <div class="row" style="gap:6px;flex-wrap:nowrap"><input type="checkbox" data-on="${k}" ${s.on ? "checked" : ""}>
        <span class="grow" style="min-width:0">${esc(label[k])}</span>
        <button class="btn small ghost" data-mv="${k}:-1" ${i ? "" : "disabled"} title="Earlier">↑</button>
        <button class="btn small ghost" data-mv="${k}:1" ${i < p.order.length - 1 ? "" : "disabled"} title="Later">↓</button>
        <button class="btn small ${open ? "primary" : ""}" data-open="${k}" title="Size, columns, page">⚙</button></div>
      ${open ? `<div class="psecset">
        <div class="row"><span class="small">Text</span>${s.fill ? `<b class="mono small" id="fs-${k}">fills the page</b>` :
          `<button class="btn small" data-fs="${k}:-1">A−</button><b class="mono small">${s.size} pt</b><button class="btn small" data-fs="${k}:1">A+</button>`}
          <label class="row small" style="gap:4px;margin-left:auto"><input type="checkbox" data-brk="${k}" ${s.brk ? "checked" : ""}> new page</label></div>
        <div class="row" style="margin-top:6px"><span class="small" title="Make the text as big as fits">Fill</span><span class="seg">${[[0, "off"], [1, "1 page"], [2, "2 pages"]].map(([v, l]) =>
          `<button class="${(s.fill || 0) === v ? "on" : ""}" data-fill="${k}:${v}">${l}</button>`).join("")}</span></div>
        <div class="row" style="margin-top:6px"><span class="small" title="Split the table into parts side by side">Side by side</span><span class="seg">${[1, 2, 3].map(v =>
          `<button class="${(s.split || 1) === v ? "on" : ""}" data-split="${k}:${v}">${v === 1 ? "no" : v + " parts"}</button>`).join("")}</span></div>
        ${cols.length ? `<div class="small muted" style="margin:6px 0 2px">Columns</div><div class="pcols">${cols.map(c =>
          `<label><input type="checkbox" data-col="${k}" value="${esc(c)}" ${s.hide.includes(c) ? "" : "checked"}> ${esc(c)}</label>`).join("")}</div>` : ""}
        ${k === "cast" ? `<label class="row small" style="gap:6px;margin-top:6px">Order <select class="inp" id="pcs"><option value="channel" ${p.castSort === "channel" ? "selected" : ""}>by mic</option>
          <option value="name" ${p.castSort === "name" ? "selected" : ""}>by actor</option></select></label>` : ""}
        ${k === "run" ? `<label class="row small" style="gap:6px;margin-top:6px" title="Sound / projection cues aren't listed on their own: the GO cue gets “+ SQ” (“+ SQ×2” for two)"><input type="checkbox" id="pmq" ${p.mergeQ ? "checked" : ""}> SQ / PQ as a tag on the GO cue</label>
          <label class="row small" style="gap:6px;margin-top:6px" title="A strip of every channel in the plot's colors">Mics up / down: <select class="inp small" id="pstrip">${STRIP_MODES.map(([v, l]) => `<option value="${v}" ${p.strip === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>` : ""}
        ${k === "cues" && types.length ? `<div class="small muted" style="margin:6px 0 2px">Cue types</div><div class="pcols">${types.map(t =>
          `<label><input type="checkbox" data-ct="${esc(t)}" value="${esc(t)}" ${!p.cueTypes.length || p.cueTypes.includes(t) ? "checked" : ""}> ${esc(t)}</label>`).join("")}</div>` : ""}
      </div>` : ""}</div>`;
  };
  $("#main").innerHTML = `<div class="pv">
    <aside class="pvctl">
      <div class="row"><a class="btn small" href="${showLink(S.show)}">← ${esc(PR.name)}</a></div>
      <h3 style="margin:14px 0 4px">Print</h3>
      <p class="muted small" style="margin:0 0 8px">Tick the sheets, put them in order, and use ⚙ for each one's text size, columns and page break.</p>
      <div class="arr">${p.order.map(sheetRow).join("")}</div>
      <label class="pvl">All sheets</label>
      <div class="row"><span class="small">Text</span><button class="btn small" data-all="-1">A−</button><button class="btn small" data-all="1">A+</button>
        <button class="btn small" data-allbrk="1">each on a new page</button><button class="btn small" data-allbrk="0">run together</button></div>
      <label class="pvl">Paper</label>
      <div class="row">${[["portrait", "Portrait"], ["landscape", "Landscape"]].map(([v, l]) => `<label class="row" style="gap:4px"><input type="radio" name="po" value="${v}" ${p.orient === v ? "checked" : ""}>${l}</label>`).join("")}</div>
      <div class="row" style="margin-top:6px"><span class="small">Margins</span>${[[0.25, "Narrow"], [0.45, "Normal"], [0.75, "Wide"]].map(([v, l]) =>
        `<label class="row small" style="gap:3px"><input type="radio" name="pm" value="${v}" ${p.margin === v ? "checked" : ""}>${l}</label>`).join("")}</div>
      <label class="row small" style="gap:6px;margin-top:6px"><input type="checkbox" id="phd" ${p.header ? "checked" : ""}> Title line on each sheet (show, sheet, date)</label>
      <label class="row small" style="gap:6px"><input type="checkbox" id="pck" ${p.checks ? "checked" : ""}> Tick boxes (mic check, switches, cues)</label>
      <button class="btn primary big" id="pgo" style="margin-top:16px;width:100%">⎙ Print…</button>
      <button class="btn small" id="preset" style="margin-top:8px">Reset print settings</button>
      <p class="muted small">Opens your Mac's print dialog. To save a PDF instead, pick <b>PDF › Save as PDF</b> there. Turn on <b>Background graphics</b> for the colors if they're missing.</p>
      <p class="muted small">This prints the plot as last saved, like the SHOW sheet.</p>
    </aside>
    <div class="pvpaper ${p.orient} ${p.header ? "" : "nohead"}">${on.length ? on.map((k, i) =>
      `<section class="psheet ${p.sec[k].brk && i ? "pbreak" : ""}" data-psec="${k}" style="font-size:${p.sec[k].size}px">${PRINT_RENDER[k](p)}</section>`).join("") :
      `<p class="muted">Tick a sheet to print.</p>`}</div></div>`;
  for (const k of on) {
    const el = $(`[data-psec="${k}"]`), s = p.sec[k];
    hideColumns(el, s.hide);
    splitParts(el, s.split || 1);
    if (s.fill) {
      $$(".phead", el).forEach(h => { h.style.fontSize = "15px"; });       // the title stays a normal size
      const px = fitSection(el, s.fill, p);
      el.style.fontSize = px + "px";
      const lab = $("#fs-" + k);
      if (lab) lab.textContent = `fills ${s.fill > 1 ? s.fill + " pages" : "the page"}: ${px} pt`;
    }
  }
  let st = $("#pagestyle");
  if (!st) { st = document.createElement("style"); st.id = "pagestyle"; document.head.append(st); }
  st.textContent = `@page{size:letter ${p.orient};margin:${p.margin}in}`;
  const save = patch => { savePrefs({print: Object.assign(printPrefs(), patch)}); drawPrint(); };
  const sec = (k, patch) => { const s = clone(p.sec); Object.assign(s[k], patch); save({sec: s}); };
  $$("[data-on]").forEach(c => c.onchange = () => sec(c.dataset.on, {on: c.checked}));
  $$("[data-mv]").forEach(b => b.onclick = () => {
    const [k, d] = b.dataset.mv.split(":"), o = p.order.slice(), i = o.indexOf(k), j = i + +d;
    [o[i], o[j]] = [o[j], o[i]]; save({order: o});
  });
  $$("[data-open]").forEach(b => b.onclick = () => { const k = b.dataset.open; PR.open.has(k) ? PR.open.delete(k) : PR.open.add(k); drawPrint(); });
  $$("[data-fs]").forEach(b => b.onclick = () => { const [k, d] = b.dataset.fs.split(":"); sec(k, {size: Math.max(6, Math.min(24, p.sec[k].size + +d))}); });
  $$("[data-brk]").forEach(c => c.onchange = () => sec(c.dataset.brk, {brk: c.checked}));
  $$("[data-fill]").forEach(b => b.onclick = () => { const [k, v] = b.dataset.fill.split(":"); sec(k, {fill: +v}); });
  $$("[data-split]").forEach(b => b.onclick = () => { const [k, v] = b.dataset.split.split(":"); sec(k, {split: +v}); });
  $$("[data-col]").forEach(c => c.onchange = () => {
    const k = c.dataset.col;
    const hide = $$(`[data-col="${k}"]`).filter(x => !x.checked).map(x => x.value);
    sec(k, {hide});
  });
  $$("[data-all]").forEach(b => b.onclick = () => {
    const s = clone(p.sec);
    for (const k of Object.keys(s)) s[k].size = Math.max(6, Math.min(24, s[k].size + +b.dataset.all));
    save({sec: s});
  });
  $$("[data-allbrk]").forEach(b => b.onclick = () => {
    const s = clone(p.sec);
    for (const k of Object.keys(s)) s[k].brk = b.dataset.allbrk === "1";
    save({sec: s});
  });
  $$("input[name=po]").forEach(c => c.onchange = () => save({orient: c.value}));
  $$("input[name=pm]").forEach(c => c.onchange = () => save({margin: +c.value}));
  $("#phd").onchange = e => save({header: e.target.checked});
  $("#pck").onchange = e => save({checks: e.target.checked});
  if ($("#pcs")) $("#pcs").onchange = e => save({castSort: e.target.value});
  if ($("#pmq")) $("#pmq").onchange = e => save({mergeQ: e.target.checked});
  if ($("#pstrip")) $("#pstrip").onchange = e => save({strip: e.target.value});
  $$("[data-ct]").forEach(c => c.onchange = () => {
    const sel = $$("[data-ct]").filter(x => x.checked).map(x => x.value || x.dataset.ct);
    save({cueTypes: sel.length === $$("[data-ct]").length ? [] : sel});
  });
  $("#preset").onclick = async () => { if (await ask("Reset print settings?", "Back to the cast list and characters, normal size.", "Reset")) { await savePrefs({print: {}}); PR.open.clear(); drawPrint(); } };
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
  PR.a = r.analysis; printShowColors(PR.a); PR.info = sceneChanges(PR.a); PR.set = st.values || {};
  PR.name = (S.shows.find(s => s.path === path) || {}).name || path.split("/").pop();
  const p = Object.assign(printPrefs(), {checks: false, cueTypes: []});
  const size = runPrefs().refSize || 15;
  $("#main").innerHTML = `<div class="rsheet"><header class="rtop rstop">
      <button class="rbtn" id="rf-x" title="Back to the dashboard">✕</button><b>${esc(PR.name)}</b>
      <span class="seg rview">${showViewSwitch(view)}</span><span class="grow"></span>
      <input type="search" class="inp" id="rf-find" placeholder="Find a name…" style="width:180px">
      <span class="seg" title="Row spacing">${["Tight", "Normal", "Roomy"].map((l, i) => `<button class="${(runPrefs().refDensity ?? 1) === i ? "on" : ""}" data-rd="${i}">${l}</button>`).join("")}</span>
      <button class="btn small" id="rf-cols" title="Show, hide and order the columns">Columns</button>
      <span class="seg" title="All text"><button data-rz="-1">A−</button><button data-rz="1">A+</button></span></header>
    <div class="rref rd${runPrefs().refDensity ?? 1}" style="font-size:${size}px">${PRINT_RENDER[view](p)}</div>
    <footer class="rsfoot">Click a column name for its font size and width, or drag its right edge · A− / A+ at the top for everything</footer></div>`;
  applyRefCols(view);
  $("#rf-cols").onclick = () => refColumnsDialog(view);
  $$("[data-rd]").forEach(b => b.onclick = async () => { await savePrefs({run: Object.assign(runPrefs(), {refDensity: +b.dataset.rd})}); refPage(path, S.gen, view); });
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
// per column of a sheet view: font size (% of the text size) and width (px), remembered per view and column name
function refColPrefs(view) { return ((runPrefs().refCols || {})[view]) || {}; }
function saveRefCol(view, name, patch) {
  const p = runPrefs(), all = Object.assign({}, p.refCols || {}), v = Object.assign({}, all[view] || {});
  v[name] = Object.assign({}, v[name] || {}, patch);
  if (v[name].sz === 1) delete v[name].sz;
  if (!Object.keys(v[name]).length) delete v[name];
  all[view] = v;
  savePrefs({run: Object.assign(p, {refCols: all})});
}
// column order and hidden columns of a sheet view (by column name)
function refOrder(view) { return ((runPrefs().refOrder || {})[view]) || []; }
function arrangeTable(t, order, hidden) {
  const names = $$("thead th", t).map(th => th.textContent.trim());
  const rank = n => { const r = order.indexOf(n); return r < 0 ? 1000 + names.indexOf(n) : r; };
  const idx = names.map((n, i) => i).sort((x, y) => rank(names[x]) - rank(names[y]));
  for (const tr of t.rows) {
    const cells = [...tr.children];
    if (cells.length !== names.length) continue;          // act bars and other full-width rows stay as they are
    idx.forEach(i => tr.append(cells[i]));
    idx.forEach(i => { cells[i].style.display = hidden.includes(names[i]) ? "none" : ""; });
  }
}
function refNames(view) {                  // every column of the view, in its current order
  const t = $(".rref table.pt");
  return t ? $$("thead th", t).map(th => th.textContent.trim()) : [];
}
function saveRefOrder(view, order) {
  const p = runPrefs(), all = Object.assign({}, p.refOrder || {});
  all[view] = order;
  savePrefs({run: Object.assign(p, {refOrder: all})});
}
function moveRefCol(view, name, d) {
  const names = refNames(view), i = names.indexOf(name), j = i + d;
  if (i < 0 || j < 0 || j >= names.length) return;
  [names[i], names[j]] = [names[j], names[i]];
  saveRefOrder(view, names);
  refreshRef(view);
}
function refColumnsDialog(view) {
  const draw = m => {
    const cp = refColPrefs(view), names = refNames(view);
    $(".mb", m).innerHTML = `<p class="muted" style="margin-top:0">Which columns this sheet shows, and their order. Only this screen: printing has its own settings.</p>
      <div class="arr">${names.map((n, i) => `<div class="it ${cp[n]?.hide ? "off" : ""}"><input type="checkbox" data-cshow="${esc(n)}" ${cp[n]?.hide ? "" : "checked"}>
        <span class="grow">${esc(n)}</span><button class="btn small" data-cmv="${i}:-1" ${i ? "" : "disabled"}>↑</button><button class="btn small" data-cmv="${i}:1" ${i < names.length - 1 ? "" : "disabled"}>↓</button></div>`).join("")}</div>`;
    $$("[data-cshow]", m).forEach(c => c.onchange = () => { saveRefCol(view, c.dataset.cshow, {hide: !c.checked || undefined}); refreshRef(view); draw(m); });
    $$("[data-cmv]", m).forEach(b => b.onclick = () => { const [i, d] = b.dataset.cmv.split(":").map(Number); moveRefCol(view, names[i], d); draw(m); });
  };
  modal({title: "Columns", onOpen: draw, buttons: [{label: "Reset", onClick: () => {
    const p = runPrefs(), o = Object.assign({}, p.refOrder || {}), c = Object.assign({}, p.refCols || {});
    delete o[view]; delete c[view];
    savePrefs({run: Object.assign(p, {refOrder: o, refCols: c})}); refreshRef(view);
  }}, {label: "Done", primary: true}]});
}
function applyRefCols(view) {
  const cp = refColPrefs(view);
  const hidden = Object.keys(cp).filter(n => cp[n].hide);
  for (const t of $$(".rref table.pt")) arrangeTable(t, refOrder(view), hidden);
  for (const t of $$(".rref table.pt")) {
    const ths = $$("thead th", t);
    let fixed = false;
    ths.forEach((th, i) => {
      const name = th.textContent.trim(), c = cp[name] || {};
      if (c.w) { th.style.width = c.w + "px"; fixed = true; }
      if (c.sz) $$(`tbody tr > :nth-child(${i + 1})`, t).forEach(td => { if (!td.hasAttribute("colspan")) td.style.fontSize = c.sz + "em"; });
      th.title = `${name}: click for font size and width`;
      th.onclick = () => refColMenu(view, name);
      if (!$(".rsgrip", th)) {
        const g = document.createElement("i");
        g.className = "rsgrip";
        th.style.position = "sticky";
        th.append(g);
        g.onmousedown = e => {
          e.preventDefault(); e.stopPropagation();
          const x0 = e.clientX, w0 = th.offsetWidth;
          t.style.tableLayout = "fixed";
          const move = ev => { th.style.width = Math.max(30, w0 + ev.clientX - x0) + "px"; };
          const up = () => { document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up); saveRefCol(view, name, {w: th.offsetWidth}); };
          document.addEventListener("mousemove", move);
          document.addEventListener("mouseup", up);
        };
      }
    });
    if (fixed) t.style.tableLayout = "fixed";
  }
}
function refColMenu(view, name) {
  const c = refColPrefs(view)[name] || {};
  let sz = c.sz || 1;
  modal({title: name, html: `
    <div class="row"><b>Font size</b><button class="btn" data-cf="-1">A−</button><span class="mono" id="cf-v">${Math.round(sz * 100)}%</span><button class="btn" data-cf="1">A+</button></div>
    <div class="row" style="margin-top:10px"><b>Width</b><input type="range" min="40" max="900" step="10" value="${c.w || 0}" id="cf-w" style="width:220px"><span class="mono" id="cf-wv">${c.w ? c.w + " px" : "auto"}</span></div>
    <div class="row" style="margin-top:10px"><b>Column</b><button class="btn" id="cf-l">◀ Move left</button><button class="btn" id="cf-r">Move right ▶</button>
      <button class="btn danger" id="cf-h">Hide</button></div>`,
    onOpen: m => {
      $$("[data-cf]", m).forEach(b => b.onclick = () => {
        sz = Math.round(Math.max(0.5, Math.min(3, sz + 0.1 * +b.dataset.cf)) * 10) / 10;
        $("#cf-v", m).textContent = Math.round(sz * 100) + "%";
        saveRefCol(view, name, {sz}); refreshRef(view);
      });
      $("#cf-l", m).onclick = () => moveRefCol(view, name, -1);
      $("#cf-r", m).onclick = () => moveRefCol(view, name, 1);
      $("#cf-h", m).onclick = () => { saveRefCol(view, name, {hide: true}); refreshRef(view); $(".modal .btn.primary")?.click(); };
      $("#cf-w", m).oninput = e => { $("#cf-wv", m).textContent = e.target.value + " px"; saveRefCol(view, name, {w: +e.target.value}); refreshRef(view); };
    },
    buttons: [{label: "Reset this column", onClick: () => { const p = runPrefs(), all = Object.assign({}, p.refCols || {}), v = Object.assign({}, all[view] || {});
      delete v[name]; all[view] = v; savePrefs({run: Object.assign(p, {refCols: all})}); refreshRef(view); }}, {label: "Done", primary: true}]});
}
function refreshRef(view) {               // redraw the sheet with the new column sizes, keeping the search
  const f = $("#rf-find")?.value || "";
  const p = Object.assign(printPrefs(), {checks: false, cueTypes: []});
  $(".rref").innerHTML = PRINT_RENDER[view](p);
  applyRefCols(view);
  if (f) $("#rf-find").dispatchEvent(new Event("input"));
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

const pgOf = n => esc((PR.a.scenes.find(s => s.n === +n) || {}).page || "");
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
        const upAll = x.up.length > 4 && off.length < x.up.length, downAll = (!x.on.length && x.down.length) || (x.down.length > 4 && x.on.length < x.down.length);
        const strip = (kind, all) => (["always", "both"].includes(p.strip) || (p.strip === "all" && all)) ? chanStrip(a, s, x, kind, i => s.cells[i][1] || "?") : null;
        const up = !x.up.length ? "" : strip("up", upAll) ?? (upAll ? `<b>ALL ON</b>${off.length ? " except " + off.map(i => nm(s, i)).join(", ") : ""}`
          : x.up.map(i => sym(i) + nm(s, i)).join(", "));
        const down = !x.down.length ? "" : strip("down", downAll) ?? (!x.on.length && x.down.length ? "<b>ALL OFF</b>" : x.down.length > 4 && x.on.length < x.down.length ?
          `<b>ALL OFF</b> except ${x.on.map(i => nm(s, i)).join(", ")}` : x.down.map(i => nm(s, i)).join(", "));
        return `${bar ? `<tr class="pact"><td colspan="8">Act ${esc(s.act)}</td></tr>` : ""}<tr><td><b>${s.n}</b></td><td>${esc(s.page)}</td><td><b>${esc(s.shown)}</b>${sn.map(n => `<div class="pnote">⚠ ${n.ch ? "Ch" + esc(n.ch) + ": " : ""}${esc(n.note)}</div>`).join("")}</td>
          <td>${(mg => mg.cues.map((t, j) => esc(t.replace(" | ", ": ")) + (j ? "" : mergeTagHTML(mg.tag))).join("<br>"))(mergeCues(s.cue, s.extra, a.settings.qlab, p.mergeQ))}</td><td class="pup">${up}</td><td class="pdn">${down}</td>
          <td>${x.sw.map(w => `Ch${a.board[w.i]} ${esc(w.frm)} → ${esc(w.to)}`).join("<br>")}</td>
          <td class="psm">${[...(leadOpts().fmt !== "full" || !leadOpts().mid ? leadItems(a, s, x, i => `Ch${a.board[i]} ${s.cells[i][1] || "?"}`, true, false).map(it => esc(it.text)) : x.lines.map(l => l.group ? `${l.sym} ${esc(l.text)}: ${esc(groupText(l, i => `Ch${a.board[i]} ${s.cells[i][1] || "?"}`))}${l.page ? " (p" + esc(l.page) + ")" : ""}` :
            `${l.sym} ${nm(s, l.i)}: ${esc(l.text)}${l.page ? " (p" + esc(l.page) + ")" : ""}`)), ...x.notes.map(t => `${t.sym ? t.sym + " " : ""}${t.i !== null ? nm(s, t.i) + ": " : ""}${esc(t.text)}`)].join("<br>")}</td></tr>`;
      }).join("")}</tbody></table>`;
  },
  switches(p) {
    const sw = PR.a.switches;
    return phead("Mic switches", `${sw.length}`) + (sw.length ? `<table class="pt"><thead><tr><th>QL</th><th>Page</th><th>During</th><th>Channel</th><th>From</th><th>To</th>${boxH(p, "Done")}</tr></thead><tbody>
      ${sw.map(s => `<tr><td><b>${s.scene}</b></td><td>${pgOf(s.scene)}</td><td>${esc(s.title)}</td><td><b>Ch${s.ch}</b></td><td>${esc(s.frm)}</td><td><b>${esc(s.to)}</b></td>${box(p)}</tr>`).join("")}</tbody></table>` : `<p class="pmute">No mic switches.</p>`);
  },
  cues(p) {
    const cues = PR.a.cues.filter(c => !p.cueTypes.length || p.cueTypes.includes(c.type));
    const col = t => { const c = PR.a.settings.cue_types.find(x => x[0] === t); return c ? "#" + c[2] : "#333"; };
    return phead("Cue list", p.cueTypes.length ? p.cueTypes.join(", ") : "") + `<table class="pt"><thead><tr><th>QL</th><th>Page</th><th>Scene</th><th>Type</th><th>Cue</th>${boxH(p)}</tr></thead><tbody>
      ${cues.map(c => { const cp = cuePage(c.text), sc = PR.a.scenes.find(s => s.n === c.scene) || {};
        return `<tr><td><b>${c.scene}</b></td><td>${esc(cp.page || (c.type ? "" : sc.page || ""))}</td><td>${esc(sc.title)}</td>
        <td>${c.type ? `<b style="color:${col(c.type)}">${esc(c.type)}</b>` : ""}</td><td>${esc(cp.text)}</td>${box(p)}</tr>`; }).join("")}</tbody></table>`;
  },
  scenes(p) {
    return phead("Scene list", `QL ${PR.a.scenes[0]?.n}–${PR.a.scenes[PR.a.scenes.length - 1]?.n}`) + `<table class="pt"><thead><tr><th>QL</th><th>Act</th><th>Pg</th><th>Scene</th><th>On the board</th></tr></thead><tbody>
      ${PR.a.scenes.map(s => `<tr><td><b>${s.n}</b></td><td>${esc(s.act)}</td><td>${esc(s.page)}</td><td>${esc(s.shown)}</td><td class="pmono">${esc(s.board_title)}</td></tr>`).join("")}</tbody></table>`;
  },
  grid(p) {
    const a = PR.a;
    return phead("Mic grid") + `<table class="pt pgrid"><thead><tr><th>QL</th><th>Pg</th><th>Scene</th>${a.board.map((b, i) => `<th>${pchan(i)}</th>`).join("")}</tr></thead><tbody>
      ${a.scenes.map(s => `<tr><td><b>${s.n}</b></td><td>${esc(s.page)}</td><td>${esc(s.shown)}</td>${s.cells.map(([st, who, role, frm]) =>
        `<td style="background:${PRINT_COLORS[st] || "#fff"}" class="${st === "LEAD" ? "plead" : ""}">${st === "OUT" ? "" : esc(st === "SWITCH" ? `${frm || "?"}→${who || "?"}` : who)}</td>`).join("")}</tr>`).join("")}</tbody></table>
      <p class="pkey">${["ON", "LEAD", "LINE", "OFF", "SWITCH"].map(s => `<span style="background:${PRINT_COLORS[s]}">${s}</span>`).join(" ")} · blank = offstage</p>`;
  },
  shownotes(p) {
    const ns = pNotes().sort((x, y) => (x.from || 0) - (y.from || 0));
    return phead("Show notes", `${ns.length}`) + (ns.length ? `<table class="pt"><thead><tr><th>QL</th><th>Page</th><th>Ch</th><th>Kind</th><th>Note</th>${boxH(p)}</tr></thead><tbody>
      ${ns.map(n => `<tr><td><b>${n.from ? (n.to && n.to !== n.from ? `${n.from}–${n.to}` : n.from) : "all"}</b></td>
        <td>${n.from ? pgOf(n.from) + (n.to && n.to !== n.from && pgOf(n.to) && pgOf(n.to) !== pgOf(n.from) ? "–" + pgOf(n.to) : "") : ""}</td><td>${n.ch ? "Ch" + esc(n.ch) : ""}</td>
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
