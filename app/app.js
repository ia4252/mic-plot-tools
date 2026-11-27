"use strict";
// Mic Plot Tools - the page. Talks to gui.py; every action runs the same scripts you can run by hand.
// editor.js = the PLOT INPUT editor, settings.js = the settings forms.

const TOKEN = document.querySelector("meta[name=token]").content;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const clone = x => JSON.parse(JSON.stringify(x));
const S = {shows: [], prefs: {}, show: null, tab: "dash", dirty: {}, savers: {}, log: "", gen: 0, dash: null, files: null};

// ------------------------------------------------------------------ talking to gui.py
async function api(path, body) {
  try {
    const r = await fetch(path, body === undefined ? {headers: {"X-Token": TOKEN}} :
      {method: "POST", headers: {"X-Token": TOKEN, "Content-Type": "application/json"}, body: JSON.stringify(body)});
    const j = await r.json();
    if (j && j.analysis && j.analysis.settings && typeof applyShowColors === "function") applyShowColors(j.analysis.settings);   // the show's own colors
    return j;
  } catch (e) {
    return {ok: false, out: "The app isn't responding. Is its Terminal window still open? (Start it again with Mic Plot Tools.command.)"};
  }
}
async function post(action, body) {
  const r = await api("/api/" + action, body);
  if (r.out) S.log = `${new Date().toLocaleTimeString()}  ${action}\n${r.out}`;
  return r;
}
const q = o => Object.entries(o).map(([k, v]) => k + "=" + encodeURIComponent(v)).join("&");
const showQ = () => q({show: S.show});

function toast(msg, kind = "", ms = 3500) {
  const t = document.createElement("div");
  t.className = "toast " + kind;
  t.textContent = msg;
  $("#toasts").append(t);
  setTimeout(() => t.remove(), ms);
}
const MODALS = new Set();
function modal({title = "", html = "", wide = false, buttons = [{label: "Close"}], onOpen}) {
  const m = document.createElement("div");
  m.className = "modal";
  m.innerHTML = `<div class="box ${wide ? "wide" : ""}"><h2>${esc(title)}</h2><div class="mb">${html}</div><div class="foot"></div></div>`;
  const close = () => { m.remove(); document.removeEventListener("keydown", onKey, true); MODALS.delete(close); };
  MODALS.add(close);
  const onKey = e => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  document.addEventListener("keydown", onKey, true);
  m.addEventListener("mousedown", e => { if (e.target === m) close(); });
  for (const b of buttons) {
    const el = document.createElement("button");
    el.className = "btn " + (b.primary ? "primary " : "") + (b.danger ? "danger" : "");
    el.textContent = b.label;
    el.onclick = async () => { if (b.onClick && (await b.onClick(m)) === false) return; close(); };
    $(".foot", m).append(el);
  }
  document.body.append(m);
  if (onOpen) onOpen(m);
  return {el: m, close};
}
function ask(title, text, ok = "OK", danger = false) {
  return new Promise(res => modal({title, html: `<p>${text}</p>`, buttons: [
    {label: "Cancel", onClick: () => res(false)}, {label: ok, primary: !danger, danger, onClick: () => res(true)}]}));
}
function busy(title) {
  return modal({title, html: `<p><span class="spin"></span>&nbsp; Working…</p>`, buttons: []});
}
function showOutput(title, r) {
  modal({title, wide: true, html: `<p class="${r.ok ? "ok" : "bad"}"><b>${r.ok ? "Done." : "That didn't work."}</b></p>
    <pre class="log">${esc(r.out || "")}</pre>`});
}
function ago(t) {
  if (!t) return "never";
  const s = Date.now() / 1000 - t;
  if (s < 60) return "just now";
  if (s < 3600) return Math.round(s / 60) + " min ago";
  if (s < 86400) return Math.round(s / 3600) + " h ago";
  return new Date(t * 1000).toLocaleDateString(undefined, {month: "short", day: "numeric"}) + " " +
    new Date(t * 1000).toLocaleTimeString(undefined, {hour: "numeric", minute: "2-digit"});
}
async function savePrefs(patch) {
  Object.assign(S.prefs, patch);
  await api("/api/prefs", {prefs: patch});
}
function buildOpts() { return (S.prefs.build || {})[S.show] || {}; }
async function openFile(path, reveal = false) {
  const r = await post("open", {path, reveal});
  if (!r.ok) toast(r.out, "bad");
}
function fileToB64(file) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result.split(",")[1]);
    fr.onerror = rej;
    fr.readAsDataURL(file);
  });
}
// a drop zone: click or drop a file; calls onFile(file)
function dropZone(el, accept, onFile) {
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = accept; inp.hidden = true;
  el.append(inp);
  el.onclick = e => { if (e.target !== inp) inp.click(); };
  inp.onchange = () => inp.files[0] && onFile(inp.files[0]);
  el.ondragover = e => { e.preventDefault(); el.classList.add("over"); };
  el.ondragleave = () => el.classList.remove("over");
  el.ondrop = e => { e.preventDefault(); el.classList.remove("over"); e.dataTransfer.files[0] && onFile(e.dataTransfer.files[0]); };
}

// ------------------------------------------------------------------ navigation
const TABS = [["dash", "Dashboard"], ["quick", "Quick changes"], ["plot", "Mic plot"], ["settings", "Settings"], ["files", "Board & files"]];
let lastHash = location.hash, skipHash = false;
function anyDirty() { return Object.values(S.dirty).some(Boolean); }
window.addEventListener("beforeunload", e => { if (anyDirty()) { e.preventDefault(); e.returnValue = ""; } });
window.addEventListener("hashchange", () => {
  if (skipHash) { skipHash = false; return; }
  if (anyDirty() && !confirm("You have unsaved changes. Leave without saving?")) {
    skipHash = true; location.hash = lastHash; return;
  }
  S.dirty = {};
  route();
});
function go(h) { if (location.hash === h) route(); else location.hash = h; }

// tell the app this page is open (every 20 s) and when it closes: the app stops once no page is open
const PAGE_ID = Math.random().toString(36).slice(2);
function ping() { fetch("/api/ping?id=" + PAGE_ID, {headers: {"X-Token": TOKEN}}).catch(() => {}); }
ping();
setInterval(ping, 20000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) ping(); });
window.addEventListener("pageshow", ping);
window.addEventListener("pagehide", () => navigator.sendBeacon(`/api/bye?t=${encodeURIComponent(TOKEN)}&id=${PAGE_ID}`));

async function boot() {
  const r = await api("/api/shows");
  S.shows = r.shows || []; S.prefs = r.prefs || {};
  route();
}
async function reloadShows() {
  const r = await api("/api/shows");
  S.shows = r.shows || [];
  side();
}

function route() {
  lastHash = location.hash;
  for (const c of [...MODALS]) c();
  const h = decodeURIComponent(location.hash.slice(1));
  const g = ++S.gen;
  S.savers = {};
  let m;
  if (h !== "/live" && typeof leaveLivePage === "function") leaveLivePage();
  if (!/^\/(run|sheet)\//.test(h) && typeof followDetach === "function") followDetach();
  if (!/^\/(run|sheet)\//.test(h)) {
    if (document.body.classList.contains("sheetmode")) leaveSheetMode();
    if (document.body.classList.contains("refmode")) leaveRefMode();
  }
  if ((m = h.match(/^\/sheet\/(.+)$/))) { S.prefs.run = Object.assign(runPrefs(), {view: "sheet"}); return showMode(m[1], g); }
  if ((m = h.match(/^\/run\/(.+)$/))) return showMode(m[1], g);
  if ((m = h.match(/^\/print\/(.+)$/))) return printPage(m[1], g);
  if (document.body.classList.contains("runmode")) leaveShowMode();
  if ((m = h.match(/^\/s\/(.+?)\/(dash|quick|plot|settings|files)$/))) { S.show = m[1]; S.tab = m[2]; }
  else if (h.startsWith("/s/")) { S.show = h.slice(3); S.tab = "dash"; }
  else S.show = null;
  side();
  if (S.show) return showPage(g);
  if (h === "/new") return wizard();
  if (h === "/live") return livePage(g);
  if (h === "/follow") return typeof followPage === "function" ? followPage(g) : followOffPage();
  if ((m = h.match(/^\/help\/(.+)$/))) return docPage(m[1], g);
  return home();
}
const showLink = (path, tab = "dash") => "#/s/" + encodeURIComponent(path) + "/" + tab;

function side() {
  const h = decodeURIComponent(location.hash.slice(1));
  const shows = S.shows.filter(s => !s.example), ex = S.shows.find(s => s.example);
  $("#side").innerHTML = `
    <div class="brand"><i></i>Mic Plot Tools</div>
    <a class="item ${!h ? "on" : ""}" href="#">Home</a>
    <h4>Shows</h4>
    ${shows.map(s => `<a class="item ${S.show === s.path ? "on" : ""}" href="${showLink(s.path)}">${esc(s.name)}</a>`).join("")}
    <a class="item new ${h === "/new" ? "on" : ""}" href="#/new">+ New show</a>
    ${ex ? `<h4>Example</h4><a class="item ${S.show === ex.path ? "on" : ""}" href="${showLink(ex.path)}">${esc(ex.name)} <small>made up</small></a>` : ""}
    <h4>Live</h4>
    <a class="item ${h === "/live" ? "on" : ""}" href="#/live">MIDI & OSC</a>
    <a class="item ${h === "/follow" ? "on" : ""}" href="#/follow">Script follow ${typeof followPage === "function" ? "" : "<small>off</small>"}</a>
    <h4>Help</h4>
    ${["Start here", "The app", "PLOT INPUT", "Settings", "SHOW sheet", "Board scenes", "MIDI & OSC", "Script follow", "How it works"].map(d =>
      `<a class="item ${h === "/help/" + d ? "on" : ""}" href="#/help/${encodeURIComponent(d)}">${esc(d)}</a>`).join("")}
    <h4>Look</h4>
    <div class="row" style="padding:0 8px">${["auto", "light", "dark"].map(t =>
      `<button class="btn small ${(S.prefs.theme || "auto") === t ? "primary" : ""}" data-theme="${t}">${t}</button>`).join("")}</div>`;
  $$("[data-theme]", $("#side")).forEach(b => b.onclick = () => { savePrefs({theme: b.dataset.theme}); applyTheme(); side(); });
}
function applyTheme() {
  const t = S.prefs.theme || "auto";
  if (t === "auto") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.dataset.theme = t;
}

// ------------------------------------------------------------------ home
function home() {
  const shows = S.shows.filter(s => !s.example);
  $("#main").innerHTML = `<div class="page" style="max-width:980px">
    <h1 style="font-size:24px;margin:10px 0 6px">Mic Plot Tools</h1>
    <p class="muted" style="margin:0 0 20px">Mic plot → run sheets + Yamaha QL scenes. Pick a show, or start a new one.</p>
    <div class="dash">
      ${shows.map(s => `<a class="card" style="text-decoration:none;color:inherit" href="${showLink(s.path)}">
        <h3>${esc(s.name)}</h3><div class="muted small" data-sum="${esc(s.path)}">…</div></a>`).join("")}
      <a class="card" style="text-decoration:none;color:inherit;border-style:dashed" href="#/new"><h3 style="color:var(--acc)">+ New show</h3>
        <div class="muted small">Step by step: channels, cast, scene list, or start from a color-coded plot.</div></a>
    </div>
    <div class="card" style="margin-top:16px"><h3>New here?</h3>
      <ol style="margin:0;padding-left:20px;line-height:1.8">
        <li>Open the <a href="${showLink("examples/Example Show")}">Example Show</a> to see a finished one.</li>
        <li><a href="#/new">Make a new show</a>. You can type the scene list and cast, or start from a color-coded plot you already have.</li>
        <li>Fill in the mic plot in the <b>Mic plot</b> tab (or in Excel: it's a normal spreadsheet).</li>
        <li>Press <b>Run everything</b>: you get the SHOW sheet to run from and the scenes for the board.</li>
      </ol></div></div>`;
  for (const s of shows) api("/api/files?" + q({show: s.path})).then(f => {
    const el = $(`[data-sum="${CSS.escape(s.path)}"]`);
    if (!el || !f.status) return;
    el.textContent = f.plot ? `Plot saved ${ago(f.plot.mtime)} · sheets ${f.status.sheets_stale ? "out of date" : "up to date"}` : "No PLOT INPUT yet";
  });
}

// ------------------------------------------------------------------ one show: header + tabs
async function showPage(g) {
  const s = S.shows.find(x => x.path === S.show) || {name: S.show.split("/").pop(), path: S.show};
  $("#main").innerHTML = `<div class="top"><div class="row1">
      <h1>${esc(s.name)}</h1><div class="pills" id="pills"></div>
      <a class="btn big" href="#/print/${encodeURIComponent(S.show)}" title="Cast list, run sheet, switches… ready to print">⎙ Print</a>
      <a class="btn big" href="#/run/${encodeURIComponent(S.show)}" title="Running the show: one scene at a time, or the whole run sheet">◉ Show mode</a>
      <button class="btn primary big" id="runall" title="Make the sheets, then the board scenes">▶ Run everything</button></div>
    <div class="tabs">${TABS.map(([k, l]) => `<a href="${showLink(S.show, k)}" class="${S.tab === k ? "on" : ""}" data-tab="${k}">${l}</a>`).join("")}</div></div>
    <div id="view"></div>`;
  $("#runall").onclick = runAll;
  refreshTop();
  const v = $("#view");
  if (S.tab === "dash") return dashboard(v, g);
  if (S.tab === "plot") return plotEditor(v, g);
  if (S.tab === "quick") return quickPage(v, g);
  if (S.tab === "settings") return settingsPage(v, g);
  if (S.tab === "files") return filesPage(v, g);
}
function markTab(tab, dirty) {
  S.dirty[tab] = dirty;
  const a = $(`.tabs a[data-tab=${tab}]`);
  if (a) a.innerHTML = TABS.find(t => t[0] === tab)[1] + (dirty ? `<span class="dot" title="unsaved"></span>` : "");
}
async function refreshTop() {
  const f = await api("/api/files?" + showQ());
  S.files = f;
  const p = $("#pills");
  if (!p || !f.status) return;
  const st = f.status, pills = [];
  if (!f.plot) pills.push(`<span class="pill bad">no PLOT INPUT</span>`);
  else if (!st.script) pills.push(`<span class="pill warn">sheets not made yet</span>`);
  else pills.push(st.sheets_stale ? `<span class="pill warn" title="the plot or settings changed after the sheets were made">sheets out of date</span>`
    : `<span class="pill ok">sheets up to date</span>`);
  if (st.script) pills.push(!st.scenes ? `<span class="pill warn">no scene file yet</span>` : st.scenes_stale ?
    `<span class="pill warn" title="the sheets were made again after the board scenes">scene file out of date</span>` : `<span class="pill ok" title="the scene file matches the plot. Whether the console has it: Dashboard › On the board">scene file up to date</span>`);
  if (f.excel_open) pills.push(`<span class="pill warn" title="Close it and open it again after a run to see the new version">Excel has a file open</span>`);
  p.innerHTML = pills.join("");
}
async function saveDirty() {
  for (const k of Object.keys(S.dirty)) if (S.dirty[k] && S.savers[k] && !(await S.savers[k]())) return false;
  return true;
}
async function runAll() {
  if (anyDirty()) {
    if (!(await ask("Save first?", "You have unsaved changes. Save them and then run everything?", "Save and run"))) return;
    if (!(await saveDirty())) return;
  }
  const o = buildOpts();
  const b = busy("Running everything");
  const r = await post("run_all", {show: S.show, clean: !!o.clean, out: o.out || "", base: o.base || ""});
  b.close();
  const steps = r.steps || [];
  modal({title: r.ok ? "Done" : "Something went wrong", wide: true, html: `
    <div class="arr">${steps.map(s => `<div class="it"><b class="${s.ok ? "ok" : "bad"}">${s.ok ? "✓" : "✗"}</b> ${esc(s.step)}</div>`).join("")}</div>
    ${r.ok ? `<p>Your files are up to date. Load the board scenes on the board yourself, through QL Editor.</p>
      <div class="row"><button class="btn" data-open="show" hidden>Open the SHOW sheet</button>
      <button class="btn" data-open="clf">Show the scene file in Finder</button></div>` : ""}
    <details ${r.ok ? "" : "open"} style="margin-top:12px"><summary>What the scripts printed</summary><pre class="log">${esc(r.out)}</pre></details>`,
    onOpen: async m => {
      const f = await api("/api/files?" + showQ());
      const sb = $("[data-open=show]", m);
      if (sb && f.show) sb.hidden = false;
      $$("[data-open]", m).forEach(btn => btn.onclick = () => btn.dataset.open === "show" ? openFile(f.show.path) :
        openFile(f.default_out, true));
    }});
  refreshTop();
  if (S.tab === "dash") dashboard($("#view"), S.gen);
}

// ------------------------------------------------------------------ dashboard
const PANELS = [
  {id: "steps", title: "Steps", wide: true}, {id: "shownotes", title: "Show notes", wide: true}, {id: "stats", title: "At a glance", wide: true},
  {id: "problems", title: "Problems & questions"}, {id: "titles", title: "Board titles"},
  {id: "grid", title: "Mic grid", wide: true}, {id: "switches", title: "Mic switches"},
  {id: "cues", title: "Cues"}, {id: "cast", title: "Cast & mics"},
  {id: "notes", title: "General notes"}, {id: "log", title: "Last output"}];
function panelPrefs() {
  const saved = S.prefs.dash || [];
  const out = saved.filter(p => PANELS.some(x => x.id === p.id));
  PANELS.forEach((p, i) => { if (!out.some(x => x.id === p.id)) out.splice(Math.min(i, out.length), 0, {id: p.id, on: true, wide: p.wide}); });
  return out;
}
async function dashboard(v, g) {
  v.innerHTML = `<div class="page"><div class="empty"><span class="spin"></span></div></div>`;
  const r = await api("/api/dash?" + showQ());
  if (g !== S.gen) return;
  S.dash = Object.assign(r, {show: S.show});
  const a = r.analysis || {}, f = r.files || {};
  if (!a.ok && !f.plot) {
    v.innerHTML = `<div class="page"><div class="card"><h3>This show has no PLOT INPUT yet</h3>
      <p>Start one in <a href="${showLink(S.show, "plot")}">Mic plot</a>, or draft it from a color-coded plot in <a href="${showLink(S.show, "files")}">Board & files</a>.</p></div></div>`;
    return;
  }
  const panels = panelPrefs();
  v.innerHTML = `<div class="page">
    ${!a.ok ? `<div class="card" style="border-color:var(--bad);margin-bottom:16px"><h3 class="bad">The plot can't be read right now</h3>
      <p>${esc(a.error)}</p><a class="btn" href="${showLink(S.show, "plot")}">Fix it in the Mic plot tab</a></div>` : ""}
    <div class="row" style="margin-bottom:12px"><span class="muted small">Plot: ${esc(f.plot?.name || "")}, saved ${ago(f.plot?.mtime)}</span>
      <span class="grow"></span><button class="btn small" id="arrange">Arrange panels</button></div>
    <div class="dash">${panels.filter(p => p.on).map(p => {
      const def = PANELS.find(x => x.id === p.id);
      return `<section class="card ${p.wide ? "wide" : ""}" data-panel="${p.id}"><h3>${def.title}<span class="sub" data-sub></span><span class="right" data-right></span></h3><div data-body></div></section>`;
    }).join("")}</div></div>`;
  $("#arrange").onclick = arrangePanels;
  for (const p of panels.filter(p => p.on)) {
    const el = $(`[data-panel=${p.id}]`, v);
    try { PANEL_RENDER[p.id](el, a, f); } catch (e) { $("[data-body]", el).innerHTML = `<p class="muted">Nothing to show (${esc(e.message)})</p>`; }
  }
}
function arrangePanels() {
  let list = panelPrefs();
  const draw = m => {
    $(".arr", m).innerHTML = list.map((p, i) => `<div class="it ${p.on ? "" : "off"}">
      <input type="checkbox" data-on="${i}" ${p.on ? "checked" : ""}><b class="grow">${PANELS.find(x => x.id === p.id).title}</b>
      <label class="small"><input type="checkbox" data-wide="${i}" ${p.wide ? "checked" : ""}> full width</label>
      <button class="btn small" data-up="${i}" ${i ? "" : "disabled"}>↑</button><button class="btn small" data-dn="${i}" ${i < list.length - 1 ? "" : "disabled"}>↓</button></div>`).join("");
    $$("[data-on]", m).forEach(x => x.onchange = () => { list[+x.dataset.on].on = x.checked; draw(m); });
    $$("[data-wide]", m).forEach(x => x.onchange = () => { list[+x.dataset.wide].wide = x.checked; });
    $$("[data-up]", m).forEach(x => x.onclick = () => { const i = +x.dataset.up; [list[i - 1], list[i]] = [list[i], list[i - 1]]; draw(m); });
    $$("[data-dn]", m).forEach(x => x.onclick = () => { const i = +x.dataset.dn; [list[i + 1], list[i]] = [list[i], list[i + 1]]; draw(m); });
  };
  modal({title: "Arrange the dashboard", html: `<p class="muted">Pick the panels you want and their order. This is the same for every show.</p><div class="arr"></div>`,
    onOpen: draw, buttons: [{label: "Reset", onClick: async () => { await savePrefs({dash: []}); dashboard($("#view"), S.gen); }},
      {label: "Cancel"}, {label: "Save", primary: true, onClick: async () => { await savePrefs({dash: list}); dashboard($("#view"), S.gen); }}]});
}
function jumpTo(n, ch) {
  S.jump = {n, ch};
  go(showLink(S.show, "plot"));
}
const typeColor = t => {
  const c = (S.dash?.analysis?.settings?.cue_types || []).find(x => x[0] === t);
  return c ? "#" + c[2] : "";
};
const PANEL_RENDER = {
  steps(el, a, f) {
    const st = f.status || {};
    const nProb = (a.problems || []).filter(p => p.level === "warn").length + (a.ok ? 0 : 1);
    const sheetState = !st.script ? ["", "Not made yet"] : st.sheets_stale ? ["warn", "Out of date: the plot or settings changed since"] : ["ok", "File up to date <span class=\"muted small\">(matches the plot; the board is step 4)</span>"];
    const sceneState = !st.scenes ? ["", "Not made yet"] : st.scenes_stale ? ["warn", "Out of date: the sheets changed since"] : ["ok", "Up to date"];
    const o = buildOpts();
    $("[data-body]", el).innerHTML = `<div class="steps">
      <div class="step ${a.ok ? (nProb ? "warn" : "ok") : "warn"}"><div class="h"><span class="n">1</span>Mic plot</div>
        <div class="st">${a.ok ? `${a.scenes.length} scenes, ${a.board.length} mic channels` : "Can't be read"}${nProb ? ` · <span class="warn">${nProb} to check</span>` : ""}</div>
        <div class="muted small">Saved ${ago(st.plot)}</div>
        <div class="acts"><a class="btn small primary" href="${showLink(S.show, "plot")}">Edit the plot</a>
          ${f.plot ? `<button class="btn small" data-o="${esc(f.plot.path)}">Open in Excel</button>` : ""}</div></div>
      <div class="step ${sheetState[0]}"><div class="h"><span class="n">2</span>Sheets</div>
        <div class="st">${sheetState[1]}</div><div class="muted small">${st.script ? "Made " + ago(st.script) : "The SHOW sheet to run from + the SCRIPT INPUT for the board"}</div>
        <div class="acts"><button class="btn small primary" id="mk">Make the sheets</button>
          ${f.show ? `<button class="btn small" data-o="${esc(f.show.path)}">Open SHOW</button>` : ""}
          ${f.script ? `<button class="btn small" data-o="${esc(f.script.path)}">Open SCRIPT INPUT</button>` : ""}</div></div>
      <div class="step ${sceneState[0]}"><div class="h"><span class="n">3</span>Scene file</div>
        <div class="st">${sceneState[1]}</div><div class="muted small">${st.scenes ? esc(st.scenes_name) + ", made " + ago(st.scenes) : "A .CLF file to load through QL Editor"}${o.base ? " · written into a copy of your show file" : ""}</div>
        <div class="acts"><button class="btn small primary" id="bd">Make the scenes</button>
          ${st.scenes ? `<button class="btn small" data-r="${esc(f.default_out)}">Show in Finder</button>` : ""}
          <a class="btn small" href="${showLink(S.show, "files")}">Options</a></div></div>
      ${boardCard()}</div>
      <p class="muted small" style="margin:10px 0 0">Nothing here changes the board. You load the scenes yourself in QL Editor, or follow the steps in Quick changes.</p>`;
    const sb = $("#setboard", el);
    if (sb) sb.onclick = () => boardSnapshotDialog(() => dashboard($("#view"), S.gen));
    const hb = $("#histboard", el);
    if (hb) hb.onclick = () => boardHistoryDialog(async () => { await dashboard($("#view"), S.gen); });
    $$("[data-o]", el).forEach(b => b.onclick = () => openFile(b.dataset.o));
    $$("[data-r]", el).forEach(b => b.onclick = () => openFile(b.dataset.r, true));
    $("#mk", el).onclick = async () => {
      if (anyDirty() && !(await saveDirty())) return;
      const b = busy("Making the sheets"); const r = await post("sheets", {show: S.show, clean: !!o.clean}); b.close();
      r.ok ? toast("Made the sheets", "ok") : showOutput("Make the sheets", r);
      refreshTop(); dashboard($("#view"), S.gen);
    };
    $("#bd", el).onclick = async () => {
      const b = busy("Making the board scenes"); const r = await post("build", {show: S.show, out: o.out || "", base: o.base || ""}); b.close();
      r.ok ? toast("Made the board scenes", "ok") : showOutput("Make the board scenes", r);
      refreshTop(); dashboard($("#view"), S.gen);
    };
  },
  stats(el, a) {
    if (!a.ok) return el.remove();
    const n = a.scenes.length, cueN = t => a.cues.filter(c => c.type === t).length;
    const acts = new Set(a.scenes.map(s => s.act)).size;
    const warn = a.problems.filter(p => p.level === "warn").length;
    const tiles = [[n, "scenes", n ? `QL ${a.scenes[0].n}–${a.scenes[n - 1].n}` : ""], [acts, "acts"], [a.board.length, "mic channels"],
      [a.people.length, "people with mics"], [a.switches.length, "mic switches"], [cueN("SQ"), "sound cues (SQ)"],
      [cueN("PQ"), "projection cues (PQ)"], [a.questions.length, "open questions", "", a.questions.length ? "warn" : ""],
      [warn, "problems", "", warn ? "bad" : ""], [a.scenes.reduce((k, s) => k + s.early.length, 0), "early-show flags (†)"]];
    $("[data-body]", el).innerHTML = `<div class="tiles">${tiles.map(([v, l, sub, c]) =>
      `<div class="tile ${c || ""}"><b>${v}</b><span>${l}${sub ? `<br>${sub}` : ""}</span></div>`).join("")}</div>`;
  },
  problems(el, a) {
    const items = [];
    if (!a.ok) items.push(`<li class="lvl-bad">${esc(a.error)}</li>`);
    for (const p of a.problems || []) items.push(`<li class="lvl-${p.level} ${p.scene ? "click" : ""}" ${p.scene ? `data-j="${p.scene}" data-ch="${p.ch || ""}"` : ""}>
      ${p.level === "warn" ? "⚠" : "ℹ"} ${esc(p.text)}</li>`);
    for (const x of a.questions || []) items.push(`<li class="click" data-j="${x.scene}" data-ch="${x.ch || ""}">? <b>QL ${x.scene}${x.ch ? " ch" + x.ch : ""}</b>: ${esc(x.text)}</li>`);
    $("[data-sub]", el).textContent = items.length ? ` ${items.length}` : "";
    $("[data-body]", el).innerHTML = items.length ? `<ul class="list scroll">${items.join("")}</ul>` : `<p class="ok">Nothing to check. ✓</p>`;
    $$("[data-j]", el).forEach(li => li.onclick = () => jumpTo(+li.dataset.j, +li.dataset.ch || null));
  },
  titles(el, a) {
    if (!a.ok) return el.remove();
    const cut = a.scenes.filter(s => s.cut).length;
    $("[data-sub]", el).textContent = cut ? ` ${cut} cut to 16 characters` : " all fit";
    $("[data-right]", el).innerHTML = `<a class="btn small" href="${showLink(S.show, "settings")}" onclick="S.settingsJump='titles'">Shorten rules</a>`;
    $("[data-body]", el).innerHTML = `<div class="scroll"><table class="t"><tr><th>QL</th><th>On the board</th><th>Full name</th></tr>
      ${a.scenes.map(s => `<tr class="click" data-j="${s.n}"><td>${s.n}</td><td><span class="boardtitle ${s.cut ? "cut" : ""}" title="${s.cut ? "cut short" : ""}">${esc(s.board_title.padEnd(16))}</span></td>
      <td>${esc(s.title)}</td></tr>`).join("")}</table></div>`;
    $$("[data-j]", el).forEach(tr => tr.onclick = () => jumpTo(+tr.dataset.j));
  },
  grid(el, a) {
    if (!a.ok) return el.remove();
    $("[data-sub]", el).textContent = " click a cell to edit it";
    $("[data-right]", el).innerHTML = `<span class="legend">${["ON", "LEAD", "LINE", "OFF", "SWITCH"].map(s => `<span><i class="st-${s}"></i>${s}</span>`).join("")}</span>`;
    let prevAct = null;
    $("[data-body]", el).innerHTML = `<div class="scroll" style="max-height:560px"><table class="minigrid"><tr><th>QL</th><th>Scene</th>
      ${a.board.map(b => `<th>ch${b}${a.mic_numbers[b] ? `<br><small>mic ${a.mic_numbers[b]}</small>` : ""}</th>`).join("")}</tr>
      ${a.scenes.map(s => {
        const actRow = prevAct !== null && s.act !== prevAct; prevAct = s.act;
        return `<tr class="${actRow ? "act" : ""}"><td class="q">${s.n}</td><td class="t" title="${esc(s.title)}">${esc(s.shown)}</td>
        ${s.cells.map(([st, who, role, frm], i) => {
          const txt = st === "SWITCH" ? `${frm || "?"}→${who || "?"}` : st === "OUT" ? "" : who;
          return `<td class="st-${st}" data-j="${s.n}" data-ch="${a.board[i]}" title="QL ${s.n} ch${a.board[i]}: ${esc(st)} ${esc(st === "SWITCH" ? `${frm} → ${who}` : who)}${role ? ` (${esc(role)})` : ""}">${esc(txt)}</td>`;
        }).join("")}</tr>`;
      }).join("")}</table></div>`;
    $$("[data-j]", el).forEach(td => td.onclick = () => jumpTo(+td.dataset.j, +td.dataset.ch));
  },
  switches(el, a) {
    if (!a.ok) return el.remove();
    $("[data-sub]", el).textContent = ` ${a.switches.length}`;
    $("[data-body]", el).innerHTML = a.switches.length ? `<div class="scroll"><table class="t"><tr><th>QL</th><th>During</th><th>Ch</th><th>From → to</th></tr>
      ${a.switches.map(s => `<tr class="click" data-j="${s.scene}" data-ch="${s.ch}"><td>${s.scene}</td><td>${esc(s.title)}</td><td>${s.ch}</td>
      <td><b>${esc(s.frm)}</b> → <b>${esc(s.to)}</b></td></tr>`).join("")}</table></div>` : `<p class="muted">No mic switches.</p>`;
    $$("[data-j]", el).forEach(tr => tr.onclick = () => jumpTo(+tr.dataset.j, +tr.dataset.ch));
  },
  cues(el, a) {
    if (!a.ok) return el.remove();
    const types = [...new Set(a.cues.map(c => c.type))];
    let only = "";
    const draw = () => {
      const list = a.cues.filter(c => !only || c.type === only);
      $("[data-body]", el).innerHTML = `<div class="row" style="margin-bottom:8px">${["", ...types].map(t =>
        `<button class="btn small ${only === t ? "primary" : ""}" data-t="${t}">${t || "All"}${t ? "" : ` ${a.cues.length}`}</button>`).join("")}</div>
        <div class="scroll"><table class="t"><tr><th>QL</th><th>Page</th><th>Type</th><th>Cue</th></tr>${list.map(c => { const cp = cuePage(c.text);
        return `<tr class="click" data-j="${c.scene}"><td>${c.scene}</td><td class="muted">${esc(cp.page)}</td>
        <td>${c.type ? `<span class="badge" style="color:${typeColor(c.type)}">${esc(c.type)}</span>` : ""}</td><td>${esc(cp.text)}</td></tr>`; }).join("")}</table></div>`;
      $$("[data-t]", el).forEach(b => b.onclick = () => { only = b.dataset.t; draw(); });
      $$("[data-j]", el).forEach(tr => tr.onclick = () => jumpTo(+tr.dataset.j));
    };
    draw();
  },
  cast(el, a) {
    if (!a.ok) return el.remove();
    $("[data-sub]", el).textContent = ` ${a.people.length}`;
    $("[data-body]", el).innerHTML = `<div class="scroll"><table class="t"><tr><th>Name</th><th>Role</th><th>Ch</th><th>On in</th></tr>
      ${a.people.map(p => `<tr><td><b>${esc(p.name)}</b></td><td>${esc(p.roles.join(", "))}</td><td>${p.chans.join(", ")}</td>
      <td class="small">${p.scenes} scenes${p.leads ? ` · ${p.leads} lead` : ""}${p.lines ? ` · ${p.lines} line` : ""}</td></tr>`).join("")}</table></div>`;
  },
  async shownotes(el, a) {
    const notes = await loadNotes();
    const fix = notes.filter(n => n.kind === "fix").length;
    $("[data-sub]", el).textContent = notes.length ? ` ${notes.length}${fix ? ` · ${fix} to fix later` : ""}` : "";
    $("[data-right]", el).innerHTML = `<button class="btn small primary" id="addnote">+ Note</button>`;
    $("[data-body]", el).innerHTML = notesList(notes) ||
      `<p class="muted">Things you can't fix now, to remember while running: a board workaround (press GO twice), a mic whose label is someone else, a reminder, a fix for later.
       They go on the run sheets in red, in Show mode, and in print.</p>`;
    const again = () => dashboard($("#view"), S.gen);
    $("#addnote", el).onclick = () => noteDialog({}, -1, again);
    bindNotesList(el, again);
  },
  notes(el, a) {
    const n = a.general || [];
    $("[data-body]", el).innerHTML = n.length ? `<ul class="list">${n.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` :
      `<p class="muted">No general notes. Add them in the Mic plot tab (Notes button).</p>`;
  },
  log(el) {
    $("[data-body]", el).innerHTML = S.log ? `<pre class="log">${esc(S.log)}</pre>` : `<p class="muted">What the scripts print shows here after you run something.</p>`;
  },
};

// ------------------------------------------------------------------ what's on the board (snapshot)
function boardCard() {
  const b = S.dash?.board || {};
  return `<div class="step ${boardState(b).cls}"><div class="h"><span class="n">4</span>On the board</div>${boardSummary(b)}
    <div class="acts">${b.snapshot ? `<a class="btn small ${b.major ? "primary" : ""}" href="${showLink(S.show, "quick")}">What to do</a>` : ""}
      <button class="btn small ${b.snapshot ? "" : "primary"}" id="setboard">${b.snapshot ? "What I loaded…" : "Set it…"}</button>
      <button class="btn small" id="histboard" title="Every scene file made, what changed in each, which one is on the board">History…</button></div></div>`;
}
function boardState(b) {
  if (!b.snapshot) return {cls: "", text: "Not set"};
  if (b.major) return {cls: "warn", text: `${b.major} scene${b.major > 1 ? "s" : ""} still to change on the board`};
  if (b.minor) return {cls: "ok", text: `Mics match ✓ <span class="muted small">· ${b.minor} title / comment difference${b.minor > 1 ? "s" : ""} (optional)</span>`};
  return {cls: "ok", text: "Board matches the scene file ✓"};
}
// what the app knows about the board, in plain words (dashboard and Quick changes)
function boardSummary(b) {
  const s = b.snapshot;
  if (!s) return `<div class="st">Not set</div><div class="muted small">Tell the app which scene file you last loaded, so it can say what to change by hand.
    Until you do, it doesn't assume anything is on the board.</div>`;
  const hist = b.history || [], v = hist.find(e => e.id === s.version);
  const bh = Object.entries(s.by_hand || {});
  const isCurrent = s.version && s.version === b.current_version;
  return `<div class="st">${boardState(b).text}</div><div class="muted small bsum">
    <div><b>Loaded:</b> ${esc(v ? v.label : s.source || "?")}${v && v.how === "build" ? ` (made ${esc(v.made)})` : ""}, on the board since ${esc(s.loaded || "?")}
      · ${isCurrent ? "that's the current scene file" : "<b>not</b> the current scene file"}</div>
    <div><b>Changed by hand since:</b> ${bh.length ? bh.sort((x, y) => x[0] - y[0]).map(([n]) => n).join(", ") : "nothing"}</div>
    <div><b>Not on the board yet:</b> ${b.major || b.minor ? `${b.major || 0} scene${b.major === 1 ? "" : "s"} with mic changes, ${b.minor || 0} with title / comment only` : "nothing"}</div>
    <div>Cues, pages and notes are only in the sheets: they never need the board.</div></div>`;
}
// every scene file kept: what changed in each, which one is on the board; pick, preview, pin, save a copy
function boardHistoryDialog(after, get = () => S.dash?.board || {}) {
  const b = get(), hist = (b.history || []).slice().reverse(), onb = b.snapshot?.version;
  const mb = n => (n / 1048576).toFixed(1) + " MB";
  const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const m = modal({title: "Scene file history", wide: true, html: `
    <p class="muted" style="margin-top:0">Every scene file the app makes is kept here (and every file you said you loaded), squeezed to about a tenth of its size.
      The last 25 are kept, plus any that went on the board or that you pin (📌). Nothing here touches the board.</p>
    <table class="et hist"><tr><th>Made</th><th>What</th><th>Changed since the one before</th><th></th></tr>
    ${hist.map(e => `<tr class="${e.id === onb ? "onb" : ""}"><td class="nowrap">${esc(e.made)}${e.id === b.current_version ? `<div class="pill ok">current file</div>` : ""}${e.id === onb ? `<div class="pill warn">on the board</div>` : ""}</td>
      <td>${e.how === "loaded" ? "You loaded: " : ""}${esc(e.label)}${e.note ? `<div class="small">${esc(e.note)}</div>` : ""}<div class="muted small">${mb(e.size)}${e.pin ? " · 📌 kept" : ""}</div></td>
      <td class="small">${esc(e.summary || (hist[hist.length - 1] === e ? "the first one kept" : ""))}${(e.notes || []).length ? `<details><summary class="muted">plot changes in between (${e.notes.length})</summary><ul>${e.notes.map(t => `<li>${esc(t)}</li>`).join("")}</ul></details>` : ""}</td>
      <td class="nowrap"><button class="btn small" data-hp="${e.id}">Preview</button>
        <button class="btn small ${e.id === onb ? "" : "primary"}" data-hl="${e.id}" ${e.id === onb ? "disabled" : ""}>This is on the board</button>
        <button class="btn small" data-hpin="${e.id}" title="${e.pin ? "Let it be deleted when it's old" : "Keep it forever"}">${e.pin ? "Unpin" : "📌"}</button>
        <button class="btn small" data-hn="${e.id}" title="Add a note">✎</button>
        <button class="btn small" data-hx="${e.id}" title="Save it as a .CLF (output › old versions) and show it in Finder">Save copy</button></td></tr>`).join("") ||
      `<tr><td colspan="4" class="muted">Nothing kept yet: make the board scenes once.</td></tr>`}</table>
    <p class="muted small">Stored: ${mb(hist.reduce((t, e) => t + (e.size || 0), 0))} in the show's output › scene history.</p>`});
  const el = m.el;
  const redo = async x => { if (!x.ok) return showOutput("That didn't work", x); m.close(); if (after) await after(x); boardHistoryDialog(after, get); };
  $$("[data-hl]", el).forEach(btn => btn.onclick = () => {
    const e = hist.find(x => x.id === btn.dataset.hl);
    modal({title: "Is this what's on the board?", html: `<p><b>${esc(e.label)}</b>, made ${esc(e.made)}.</p>
      <p class="muted small">From now on the app compares with this file. Changes you marked as done by hand are cleared (they were on top of the old one).</p>
      <label class="row">Loaded on the board on <input type="date" class="inp" id="hl-date" value="${ymd(new Date())}"></label>`,
      buttons: [{label: "Cancel"}, {label: "Yes, this is on the board", primary: true, onClick: async mm => {
        const x = await post("quick_version", {show: S.show, id: e.id, op: "loaded", loaded: $("#hl-date", mm).value});
        toast(x.out, x.ok ? "ok" : "bad", 5000); redo(x);
      }}]});
  });
  $$("[data-hpin]", el).forEach(btn => btn.onclick = async () => {
    const e = hist.find(x => x.id === btn.dataset.hpin);
    redo(await post("quick_version", {show: S.show, id: e.id, op: "pin", on: !e.pin}));
  });
  $$("[data-hn]", el).forEach(btn => btn.onclick = () => {
    const e = hist.find(x => x.id === btn.dataset.hn);
    modal({title: "Note", html: `<input class="inp full" id="hn" value="${esc(e.note || "")}" placeholder="e.g. loaded for the Friday show">`,
      buttons: [{label: "Cancel"}, {label: "Save", primary: true, onClick: async mm => redo(await post("quick_version", {show: S.show, id: e.id, op: "note", text: $("#hn", mm).value}))}]});
  });
  $$("[data-hx]", el).forEach(btn => btn.onclick = async () => {
    const x = await post("quick_version", {show: S.show, id: btn.dataset.hx, op: "export"});
    if (!x.ok) return showOutput("Not saved", x);
    toast(x.out, "ok"); openFile(x.path, true);
  });
  $$("[data-hp]", el).forEach(btn => btn.onclick = async () => {
    const e = hist.find(x => x.id === btn.dataset.hp);
    const bz = busy("Opening it"); const x = await post("quick_version", {show: S.show, id: e.id, op: "preview"}); bz.close();
    if (!x.ok) return showOutput("Preview", x);
    modal({title: `${e.label} · made ${e.made}`, wide: true, html: `
      <p><b>Compared with what's on the board:</b> ${esc(x.vs_board || "nothing on the board set")}</p>
      <p><b>To get from it to the current scene file:</b> ${esc(x.to_current || "")}</p>
      <details><summary>Its scenes (${x.scenes.length})</summary><div class="small" style="columns:3">${x.scenes.map(s => `<div><b>${s.n}</b> ${esc(s.title)}</div>`).join("")}</div></details>
      ${x.steps?.length ? `<details><summary>Steps from it to the current file (${x.steps.length} scenes)</summary>${x.steps.map(s => `<div class="small"><b>${esc(s.head)}</b><ol>${s.steps.map(t => `<li>${esc(t)}</li>`).join("")}</ol></div>`).join("")}</details>` : ""}`});
  });
}
function boardSnapshotDialog(after) {
  let picked = null;
  const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;   // local date
  const today = () => ymd(new Date());
  modal({title: "What's on the board?", html: `
    <p class="muted" style="margin-top:0">The app can't read the console, so tell it which scenes you last loaded. It compares the current files with that and lists what to change by hand.</p>
    <div class="choice">
      <label><input type="radio" name="bs" value="current" checked hidden><b>The current scene file</b><span class="muted small">I loaded it onto the board (or the board matches it).</span></label>
      <label><input type="radio" name="bs" value="file" hidden><b>A file I loaded earlier</b><span class="muted small">Pick the .CLF you loaded, e.g. from your USB stick.</span></label></div>
    <p class="muted small">Or pick one the app made earlier: <button class="linkbtn" id="bs-hist">scene file history…</button></p>
    <div id="bs-file" hidden style="margin-top:10px"><div class="drop" id="bs-drop">Drop the .CLF here, or click to pick it</div>
      <p class="muted small">If you loaded its scenes at other numbers (e.g. the file's 1–60 into the board's 101–160), the app lines them up.</p></div>
    <label class="row" style="margin-top:12px">Loaded on the board on <input type="date" class="inp" id="bs-date" value="${today()}"></label>`,
    onOpen: m => {
      $("#bs-hist", m).onclick = () => { MODALS.forEach(c => c()); boardHistoryDialog(after); };
      $$("input[name=bs]", m).forEach(r => r.onchange = () => { $("#bs-file", m).hidden = $("input[name=bs]:checked", m).value !== "file"; });
      dropZone($("#bs-drop", m), ".clf,.CLF", f => {
        picked = f;
        $("#bs-drop", m).textContent = "✓ " + f.name;
        $("#bs-date", m).value = ymd(new Date(f.lastModified));
      });
    },
    buttons: [{label: "Cancel"}, {label: "Save", primary: true, onClick: async m => {
      const useFile = $("input[name=bs]:checked", m).value === "file";
      if (useFile && !picked) { toast("Pick the file first", "bad"); return false; }
      const body = {show: S.show, loaded: $("#bs-date", m).value};
      if (useFile) Object.assign(body, {name: picked.name, data: await fileToB64(picked), mtime: picked.lastModified / 1000});
      const bz = busy("Comparing with the board"); const r = await post("quick_snapshot", body); bz.close();
      if (!r.ok) { showOutput("Not saved", r); return false; }
      toast(r.out, "ok", 6000);
      if (after) after(r);
    }}]});
}

// ------------------------------------------------------------------ board & files
async function filesPage(v, g) {
  const [f, st] = await Promise.all([api("/api/files?" + showQ()), api("/api/settings?" + showQ())]);
  if (g !== S.gen) return;
  const o = buildOpts();
  const boardFiles = st.board_files || [];
  const template = st.values ? st.values.TEMPLATE_FILE : "";
  const row = (label, x, extra = "") => `<tr><td><b>${label}</b></td><td>${x ? esc(x.name) : `<span class="muted">not made yet</span>`}</td>
    <td class="muted small">${x ? ago(x.mtime) : ""}</td><td style="white-space:nowrap">${x ? `<button class="btn small" data-o="${esc(x.path)}">Open</button>
    <button class="btn small" data-r="${esc(x.path)}">Finder</button>` : ""}${extra}</td></tr>`;
  const outs = f.clfs.filter(c => c.path.includes("/output/"));
  v.innerHTML = `<div class="page"><div class="dash">
    <section class="card wide"><h3>Board scenes: how to make them</h3>
      <p class="muted" style="margin-top:0">Used by <b>Run everything</b> and <b>Make the scenes</b>. Nothing here changes the board: you load the result in QL Editor.</p>
      <div class="choice">
        <label><input type="radio" name="mode" value="" ${o.base ? "" : "checked"} hidden><b>Scenes only</b><span class="muted small">A .CLF with just this show's scenes. Load them into the board's scene memory in QL Editor.</span></label>
        <label><input type="radio" name="mode" value="base" ${o.base ? "checked" : ""} hidden><b>Written into my show file</b><span class="muted small">A copy of a show file saved from your board, with the scenes written in, plus a list of what differs.</span></label>
      </div>
      <div class="row" style="margin-top:12px" id="baserow" ${o.base ? "" : "hidden"}><span>Show file:</span>
        <select class="inp w12" id="base"><option value="">— pick one —</option>${boardFiles.map(b => `<option value="${esc(S.show + "/" + b)}" ${o.base === S.show + "/" + b ? "selected" : ""}>${esc(b)}</option>`).join("")}</select></div>
      <div class="row" style="margin-top:10px"><span>Save as:</span><input class="inp w12 grow" id="out" value="${esc(o.out || f.default_out)}"></div>
      <label class="row small" style="margin-top:10px"><input type="checkbox" id="clean" ${o.clean ? "checked" : ""}> When making the sheets, start clean (drop the notes and tabs you added to the SHOW sheet)</label>
      <div class="row" style="margin-top:12px"><button class="btn primary" id="saveopts">Save these options</button><button class="btn" id="mkscenes">Make the scenes now</button></div>
    </section>
    <section class="card"><h3>This show's files</h3><table class="t">
      ${row("PLOT INPUT", f.plot)}${row("SHOW sheet", f.show)}${row("SCRIPT INPUT", f.script)}${row("Settings file", f.settings)}
      ${outs.map(c => row("Board scenes", c, ` <button class="btn small" data-i="${esc(c.path)}">Look inside</button>`)).join("")}</table></section>
    <section class="card"><h3>Your board's show file</h3>
      <p class="muted" style="margin-top:0">Save one from QL Editor (sync from the board, then File › Save As) and drop it here. New scenes copy your real board settings from it.</p>
      <table class="t">${boardFiles.map(b => `<tr><td>${esc(b)}</td><td style="white-space:nowrap">${template === b ? `<span class="pill ok">used for new scenes</span>` :
        `<button class="btn small" data-tpl="${esc(b)}">Use for new scenes</button>`} <button class="btn small" data-i="${esc(S.show + "/" + b)}">Look inside</button></td></tr>`).join("") ||
        `<tr><td class="muted">None yet. New scenes start from a blank (factory default) QL5 file.</td></tr>`}</table>
      <div class="drop" id="dropclf" style="margin-top:10px">Drop a .CLF here, or click to pick one</div></section>
    <section class="card"><h3>Start from a color-coded plot</h3>
      <p class="muted" style="margin-top:0">Drafts the PLOT INPUT from a plot with colored cells (green = on, yellow = off, pink = switch). <b>It replaces the current PLOT INPUT</b> (the old one goes to backups).</p>
      <table class="t">${f.colored.map(c => `<tr><td>${esc(c.name)}</td><td class="muted small">${ago(c.mtime)}</td><td><button class="btn small" data-draft="${esc(c.path)}">Draft PLOT INPUT from this</button></td></tr>`).join("")}</table>
      <div class="drop" id="dropplot" style="margin-top:10px">Drop a colored plot (.xlsx) here, or click to pick one</div>
      <p class="small muted">The rules it follows: <a href="#/help/PLOT%20INPUT">PLOT INPUT guide › Drafting from a colored plot</a>.</p></section>
    <section class="card"><h3>Sound / projection cue sheet</h3>
      <p class="muted" style="margin-top:0">Put your SQ / PQ cue list straight into the plot, instead of typing it. An .xlsx or .csv with a page, cue number and description column
        (like <i>Page · Cue Number · Act · Cue · Sound</i>). You see where each cue goes, and can move any, before anything changes.</p>
      <table class="t">${(f.cue_sheets || []).map(c => `<tr><td>${esc(c.name)}</td><td class="muted small">${ago(c.mtime)}</td>
        <td><button class="btn small primary" data-cues="${esc(c.path)}">Import…</button></td></tr>`).join("")}</table>
      <div class="drop" id="dropcues" style="margin-top:10px">Drop a cue sheet (.xlsx / .csv) here, or click to pick one</div>
      <p class="small muted">Format and rules: <a href="#/help/PLOT%20INPUT">PLOT INPUT guide › Importing a cue sheet</a>.</p></section>
    <section class="card"><h3>PLOT INPUT backups</h3>
      <p class="muted" style="margin-top:0">The app saves a copy every time it changes the PLOT INPUT (the last 30).</p>
      <div class="scroll" style="max-height:260px"><table class="t">${f.backups.map(b => `<tr><td class="small">${esc(b.name)}</td>
        <td style="white-space:nowrap"><button class="btn small" data-o="${esc(b.path)}">Open</button> <button class="btn small" data-restore="${esc(b.path)}">Restore</button></td></tr>`).join("") ||
        `<tr><td class="muted">No backups yet.</td></tr>`}</table></div></section>
    </div></div>`;
  $$("input[name=mode]", v).forEach(r => r.onchange = () => { $("#baserow").hidden = r.value !== "base" || !r.checked; });
  const readOpts = () => {
    const base = $("input[name=mode]:checked", v).value === "base" ? $("#base").value : "";
    return {out: $("#out").value.trim() === f.default_out ? "" : $("#out").value.trim(), base, clean: $("#clean").checked};
  };
  $("#saveopts").onclick = async () => {
    const b = Object.assign({}, S.prefs.build || {}); b[S.show] = readOpts();
    if ($("input[name=mode]:checked", v).value === "base" && !b[S.show].base) return toast("Pick the show file first", "bad");
    await savePrefs({build: b}); toast("Saved", "ok");
  };
  $("#mkscenes").onclick = async () => {
    const o2 = readOpts();
    const bz = busy("Making the board scenes"); const r = await post("build", {show: S.show, ...o2}); bz.close();
    showOutput("Make the board scenes", r); refreshTop(); filesPage(v, S.gen);
  };
  $$("[data-o]", v).forEach(b => b.onclick = () => openFile(b.dataset.o));
  $$("[data-r]", v).forEach(b => b.onclick = () => openFile(b.dataset.r, true));
  $$("[data-i]", v).forEach(b => b.onclick = async () => {
    const chans = S.dash?.show === S.show && S.dash.analysis?.board?.length ? `${Math.min(...S.dash.analysis.board)}-${Math.max(...S.dash.analysis.board)}` : "1-32";
    const bz = busy("Reading the file"); const r = await post("inspect", {clf: b.dataset.i, channels: chans}); bz.close();
    showOutput("Inside " + b.dataset.i.split("/").pop(), r);
  });
  $$("[data-tpl]", v).forEach(b => b.onclick = async () => {
    const vals = clone(st.values); vals.TEMPLATE_FILE = b.dataset.tpl;
    const r = await post("settings_save", {show: S.show, values: vals});
    r.ok ? toast("New scenes will copy " + b.dataset.tpl, "ok") : toast(r.out, "bad");
    refreshTop(); filesPage(v, S.gen);
  });
  $$("[data-draft]", v).forEach(b => b.onclick = async () => {
    if (!(await ask("Replace the PLOT INPUT?", `Draft a new PLOT INPUT from <b>${esc(b.dataset.draft.split("/").pop())}</b>? The current PLOT INPUT is copied to backups first.`, "Draft it", true))) return;
    const bz = busy("Drafting the PLOT INPUT"); const r = await post("draft", {show: S.show, colored: b.dataset.draft}); bz.close();
    showOutput("Draft the PLOT INPUT", r); refreshTop(); filesPage(v, S.gen);
  });
  $$("[data-restore]", v).forEach(b => b.onclick = async () => {
    if (!(await ask("Restore this backup?", `Put <b>${esc(b.dataset.restore.split("/").pop())}</b> back as the PLOT INPUT? The current one is backed up first.`, "Restore"))) return;
    const r = await post("restore", {show: S.show, backup: b.dataset.restore});
    r.ok ? toast(r.out, "ok") : toast(r.out, "bad"); refreshTop(); filesPage(v, S.gen);
  });
  const upload = kind => async file => {
    const r = await post("upload", {show: S.show, kind, name: file.name, data: await fileToB64(file)});
    r.ok ? toast(r.out, "ok") : toast(r.out, "bad");
    filesPage(v, S.gen);
  };
  dropZone($("#dropclf"), ".clf,.CLF", upload("board"));
  dropZone($("#dropplot"), ".xlsx", upload("plot"));
  dropZone($("#dropcues"), ".xlsx,.csv", async file => {
    const r = await post("upload", {show: S.show, kind: "cues", name: file.name, data: await fileToB64(file)});
    if (!r.ok) return toast(r.out, "bad");
    filesPage(v, S.gen);
    cueImportDialog(r.path, () => filesPage(v, S.gen));
  });
  $$("[data-cues]", v).forEach(b => b.onclick = () => cueImportDialog(b.dataset.cues, () => filesPage(v, S.gen)));
  if (S.openCues) { const p = S.openCues; S.openCues = null; cueImportDialog(p, () => filesPage(v, S.gen)); }
}

// ------------------------------------------------------------------ new show wizard
const W = {};
function resetWizard() {
  for (const k of Object.keys(W)) delete W[k];
  Object.assign(W, {step: 0, name: "", first: 100, channels: "1-16", mics: {}, source: "type", scenes: "", cast: [], colored: null, cues: null});
}
resetWizard();
function parseChannels(t) {
  const out = [];
  for (const part of t.split(",")) {
    const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!m) return null;
    for (let i = +m[1]; i <= +(m[2] || m[1]); i++) out.push(i);
  }
  return out.length && out.length <= 64 ? out : null;
}
function parseSceneList(t) {
  let act = 1;
  const out = [];
  for (let line of t.split("\n")) {
    line = line.replace(/\s+$/, "");
    if (!line.trim()) continue;
    const m = line.trim().match(/^act\s+(\w+)\b/i);
    if (m) {
      const words = {one: 1, two: 2, three: 3, four: 4, i: 1, ii: 2, iii: 3, iv: 4};
      act = /^\d+$/.test(m[1]) ? +m[1] : words[m[1].toLowerCase()] || act + 1;
      continue;
    }
    const [title, page = ""] = line.split("\t").map(s => s.trim());
    out.push({act, title, page});
  }
  return out;
}
function parseCastPaste(t, chans) {
  return t.split("\n").filter(l => l.trim()).map(l => {
    const [actor = "", role = "", ch = ""] = l.split("\t").map(s => s.trim());
    return {actor, role, ch: /^\d+$/.test(ch) ? ch : ""};
  }).filter(c => c.actor && c.actor.toLowerCase() !== "actor");
}
function wizard() {
  if (!W.name && W.step > 0) W.step = 0;
  const steps = ["The show", "Where the plot comes from", W.source === "colored" ? "Your colored plot" : "Scenes and cast", "Check and make it"];
  const main = $("#main");
  main.innerHTML = `<div class="page wiz"><h1 style="font-size:22px;margin:6px 0 14px">New show</h1>
    <div class="wizsteps">${steps.map((s, i) => `<span class="${i === W.step ? "on" : i < W.step ? "done" : ""}">${i + 1}. ${s}</span>`).join("")}</div>
    <div id="wb" class="card"></div>
    <div class="row" style="margin-top:14px">${W.step ? `<button class="btn" id="back">← Back</button>` : ""}<span class="grow"></span>
      <button class="btn primary big" id="next">${W.step === 3 ? "Make the show" : "Next →"}</button></div></div>`;
  const b = $("#wb");
  const chans = parseChannels(W.channels) || [];
  if (W.step === 0) {
    b.innerHTML = `<label><b>Show name</b><br><input class="inp w12" id="w-name" value="${esc(W.name)}" placeholder="e.g. Into the Woods"></label>
      <p class="muted small">Makes a folder <code>shows/&lt;name&gt;</code> with everything for this show.</p>
      <label><b>Board channels the mic plot uses</b><br><input class="inp w8" id="w-ch" value="${esc(W.channels)}"></label>
      <p class="muted small">Ranges and commas, e.g. <code>1-16</code> or <code>1-15,17,18</code>. The app never touches other channels (GOD mic, band…).</p>
      <div id="w-mics"></div>
      <label><b>QL scene number of the first scene</b><br><input class="inp w4" id="w-first" type="number" min="1" max="300" value="${esc(W.first)}"></label>
      <p class="muted small">Scenes are numbered from here, one per row of the plot. Pick a range that's free on your board (the QL has scenes 1–300).</p>`;
    const drawMics = () => {
      const cs = parseChannels($("#w-ch").value);
      $("#w-mics").innerHTML = !cs ? `<p class="bad small">Channels should look like 1-16 or 1-15,17,18</p>` :
        `<details ${Object.keys(W.mics).length ? "open" : ""}><summary class="small">A mic pack is on a different board channel? (e.g. pack 16 on ch 17)</summary>
        <div class="row small" style="margin:8px 0">${cs.map(c => `<label class="row" style="gap:4px">ch${c} = pack <input class="inp" style="width:56px" data-mic="${c}" value="${esc(W.mics[c] || c)}"></label>`).join("")}</div></details>`;
      $$("[data-mic]").forEach(i => i.onchange = () => { const c = +i.dataset.mic; if (+i.value && +i.value !== c) W.mics[c] = +i.value; else delete W.mics[c]; });
    };
    $("#w-ch").oninput = () => { W.channels = $("#w-ch").value; drawMics(); };
    drawMics();
  } else if (W.step === 1) {
    b.innerHTML = `<div class="choice">
      <label><input type="radio" name="src" value="type" ${W.source === "type" ? "checked" : ""} hidden><b>Type the scene list and cast here</b><span class="muted small">Then fill in who's on when in the Mic plot tab.</span></label>
      <label><input type="radio" name="src" value="colored" ${W.source === "colored" ? "checked" : ""} hidden><b>I have a color-coded plot</b><span class="muted small">An .xlsx with colored cells per scene and mic. The app drafts the PLOT INPUT from it.</span></label>
      <label><input type="radio" name="src" value="blank" ${W.source === "blank" ? "checked" : ""} hidden><b>Start blank</b><span class="muted small">An empty PLOT INPUT with your channel columns.</span></label></div>`;
    $$("input[name=src]").forEach(r => r.onchange = () => { W.source = r.value; wizard(); });
  } else if (W.step === 2 && W.source === "colored") {
    b.innerHTML = `<div class="drop" id="w-drop">${W.colored ? `✓ ${esc(W.colored.name)} — drop another to replace it` : "Drop the colored plot (.xlsx) here, or click to pick it"}</div>
      <p class="muted small">How it reads it: the header row has a cell saying <code>Song/Scene</code> and a channel number over each mic column. Green = on, yellow = onstage off, pink = mic switch, no fill = offstage; a bold name on green = lead. A row starting with <code>ACT</code> starts a new act.
      <a href="#/help/PLOT%20INPUT">Full rules</a>.</p>`;
    dropZone($("#w-drop"), ".xlsx", async file => {
      const r = await post("upload", {kind: "plot", name: file.name, data: await fileToB64(file)});
      if (!r.ok) return toast(r.out, "bad");
      W.colored = {name: file.name, path: r.path};
      wizard();
    });
  } else if (W.step === 2) {
    b.innerHTML = `<h3 style="margin-bottom:6px">Scenes, in show order</h3>
      <p class="muted small" style="margin-top:0">One per line. A line like <code>Act 2</code> starts the next act. You can paste a column from a spreadsheet; a second column (tab) is the script page.</p>
      <div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px">
        <textarea class="inp full" id="w-scenes" rows="14" placeholder="Act 1&#10;Overture&#10;1. Opening Number&#10;Scene after Opening&#10;Act 2&#10;Entr'acte">${esc(W.scenes)}</textarea>
        <div class="prev" id="w-prev"></div></div>
      <h3 style="margin:18px 0 6px">Cast <span class="muted small" style="font-weight:400">(optional)</span></h3>
      <p class="muted small" style="margin-top:0">Who's on which mic channel at the start. Used to fill in names as you mark mics on. Paste three columns (actor, role, channel) from a spreadsheet, or type.</p>
      <table class="et" id="w-cast"></table>
      <div class="row" style="margin-top:6px"><button class="btn small" id="w-addc">+ Person</button><button class="btn small" id="w-pastec">Paste from a spreadsheet…</button></div>`;
    const prev = () => {
      const sc = parseSceneList($("#w-scenes").value);
      let n = +W.first, prevAct = null;
      $("#w-prev").innerHTML = sc.length ? `<table class="t">${sc.map(s => {
        const bar = prevAct !== null && s.act !== prevAct; prevAct = s.act;
        return `<tr ${bar ? `style="border-top:2px solid var(--mute)"` : ""}><td class="muted">${n++}</td><td>${esc(s.title)}</td><td class="muted small">act ${s.act}${s.page ? " · p" + esc(s.page) : ""}</td></tr>`;
      }).join("")}</table>` : `<p class="muted" style="padding:10px">The list with QL numbers shows here.</p>`;
    };
    $("#w-scenes").oninput = () => { W.scenes = $("#w-scenes").value; prev(); };
    prev();
    const drawCast = () => {
      $("#w-cast").innerHTML = `<tr><th>Actor</th><th>Role</th><th>Channel</th><th></th></tr>` + W.cast.map((c, i) => `<tr>
        <td><input class="inp" data-c="${i}" data-k="actor" value="${esc(c.actor)}"></td><td><input class="inp" data-c="${i}" data-k="role" value="${esc(c.role)}"></td>
        <td><select class="inp" data-c="${i}" data-k="ch"><option value=""></option>${chans.map(ch => `<option ${+c.ch === ch ? "selected" : ""}>${ch}</option>`).join("")}</select></td>
        <td class="x"><button class="btn small ghost" data-del="${i}">✕</button></td></tr>`).join("");
      $$("[data-c]", b).forEach(i => i.onchange = () => { W.cast[+i.dataset.c][i.dataset.k] = i.value; });
      $$("[data-del]", b).forEach(x => x.onclick = () => { W.cast.splice(+x.dataset.del, 1); drawCast(); });
    };
    drawCast();
    $("#w-addc").onclick = () => { W.cast.push({actor: "", role: "", ch: ""}); drawCast(); };
    $("#w-pastec").onclick = () => modal({title: "Paste the cast", html: `<p class="muted">Copy three columns from a spreadsheet (actor, role, channel) and paste them here.</p>
      <textarea class="inp full" rows="10" id="pc"></textarea>`, buttons: [{label: "Cancel"}, {label: "Add them", primary: true, onClick: m => {
        W.cast = W.cast.filter(c => c.actor).concat(parseCastPaste($("#pc", m).value)); drawCast();
      }}]});
  } else {
    const sc = parseSceneList(W.scenes);
    b.innerHTML = `<table class="t">
      <tr><td>Name</td><td><b>${esc(W.name)}</b> <span class="muted small">(folder shows/${esc(W.name)})</span></td></tr>
      <tr><td>Channels</td><td>${esc(W.channels)}${Object.keys(W.mics).length ? " · " + Object.entries(W.mics).map(([c, m]) => `ch${c} = pack ${m}`).join(", ") : ""}</td></tr>
      <tr><td>First QL scene</td><td>${esc(W.first)}</td></tr>
      <tr><td>Plot</td><td>${W.source === "colored" ? `drafted from ${esc(W.colored?.name)}` : W.source === "blank" ? "blank" : `${sc.length} scenes, ${W.cast.filter(c => c.actor).length} cast`}</td></tr></table>
      <h3 style="margin:16px 0 6px">Sound / projection cue sheet <span class="muted small" style="font-weight:400">(optional)</span></h3>
      <div class="drop" id="w-cues">${W.cues ? `✓ ${esc(W.cues.name)}` : "Drop your SQ / PQ cue list (.xlsx / .csv) here, or click to pick it"}</div>
      <p class="muted small">After the show is made you'll see where each cue goes (by page, so give your scenes pages) and can move any before they go in.</p>
      <p class="muted small">Then: fill in the mic plot, check the settings (receivers, title shortening…) and press <b>Run everything</b>.</p>`;
  }
  if ($("#w-cues")) dropZone($("#w-cues"), ".xlsx,.csv", async file => {
    const r = await post("upload", {kind: "cues", name: file.name, data: await fileToB64(file)});
    if (!r.ok) return toast(r.out, "bad");
    W.cues = {name: file.name, path: r.path};
    wizard();
  });
  if ($("#back")) $("#back").onclick = () => { W.step--; wizard(); };
  $("#next").onclick = async () => {
    if (W.step === 0) {
      W.name = $("#w-name").value.trim(); W.channels = $("#w-ch").value.trim(); W.first = +$("#w-first").value || 100;
      if (!W.name || /[\/\\:]/.test(W.name)) return toast("Give the show a name (no / or :)", "bad");
      if (S.shows.some(s => s.name.toLowerCase() === W.name.toLowerCase())) return toast("There's already a show with that name", "bad");
      if (!parseChannels(W.channels)) return toast("Channels should look like 1-16 or 1-15,17,18", "bad");
    }
    if (W.step === 2 && W.source === "colored" && !W.colored) return toast("Add the colored plot first", "bad");
    if (W.step === 0 && (W.first < 1 || W.first > 300)) return toast("The first scene has to be between 1 and 300", "bad");
    if (W.step === 2 && W.source === "type") {
      const n = parseSceneList(W.scenes).length;
      if (W.first + n - 1 > 300) return toast(`${n} scenes from QL ${W.first} would go past 300, the board's last scene. Go back and start at ${301 - n} or lower.`, "bad", 7000);
    }
    if (W.step === 1 && W.source === "blank") { W.step = 3; return wizard(); }
    if (W.step < 3) { W.step++; return wizard(); }
    const valid = new Set(parseChannels(W.channels));
    const body = {name: W.name, channels: W.channels, first_scene: W.first,
      mic_numbers: Object.entries(W.mics).filter(([c]) => valid.has(+c)).map(([c, m]) => `${c}:${m}`).join(","),
      scenes: W.source === "type" ? parseSceneList(W.scenes) : [], cast: W.source === "type" ? W.cast.filter(c => c.actor) : [],
      colored: W.source === "colored" ? W.colored.path : "", cues: W.cues ? W.cues.path : ""};
    const bz = busy("Making the show"); const r = await post("new_show", body); bz.close();
    if (!r.ok) return showOutput("New show", r);
    resetWizard();
    await reloadShows();
    toast("Made the show", "ok");
    if (r.cue_sheet) { S.openCues = r.cue_sheet; go(showLink(r.show, "files")); }
    else go(showLink(r.show, "plot"));
  };
  if (W.step === 3 && W.source === "blank") $("#back").onclick = () => { W.step = 1; wizard(); };
}

// ------------------------------------------------------------------ docs
const DOC_LINKS = {"docs/PLOT_INPUT.md": "PLOT INPUT", "PLOT_INPUT.md": "PLOT INPUT", "docs/SETTINGS.md": "Settings", "SETTINGS.md": "Settings",
  "docs/SHOW_SHEET.md": "SHOW sheet", "SHOW_SHEET.md": "SHOW sheet", "docs/BOARD.md": "Board scenes", "BOARD.md": "Board scenes",
  "docs/HOW_IT_WORKS.md": "How it works", "HOW_IT_WORKS.md": "How it works", "README.md": "Start here", "../README.md": "Start here", "docs/APP.md": "The app", "APP.md": "The app", "docs/LIVE.md": "MIDI & OSC", "LIVE.md": "MIDI & OSC"};
function md(t) {
  const lines = t.split("\n");
  let h = "", i = 0;
  const inl = s => esc(s).replace(/!\[([^\]]*)\]\(([^)]+\.png)\)/g, (m, a, b) => `<img src="/docs/images/${b.split("/").pop()}" alt="${a}" class="docimg">`)
    .replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (m, a, b) => { const d = DOC_LINKS[b.split("#")[0]]; return d ? `<a href="#/help/${encodeURIComponent(d)}">${a}</a>` : a; });
  while (i < lines.length) {
    const l = lines[i];
    if (l.startsWith("```")) { const c = []; i++; while (i < lines.length && !lines[i].startsWith("```")) c.push(lines[i++]); i++; h += `<pre><code>${esc(c.join("\n"))}</code></pre>`; continue; }
    const m = l.match(/^(#{1,4}) (.*)/);
    if (m) { h += `<h${m[1].length}>${inl(m[2])}</h${m[1].length}>`; i++; continue; }
    if (l.startsWith("|")) {
      const rows = []; while (i < lines.length && lines[i].startsWith("|")) rows.push(lines[i++]);
      const cells = r => r.replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, "|"));
      h += "<table><tr>" + cells(rows[0]).map(c => `<th>${inl(c)}</th>`).join("") + "</tr>" + rows.slice(2).map(r => "<tr>" + cells(r).map(c => `<td>${inl(c)}</td>`).join("") + "</tr>").join("") + "</table>";
      continue;
    }
    if (/^\s*[-*] /.test(l)) { h += "<ul>"; while (i < lines.length && /^\s*[-*] /.test(lines[i])) h += `<li>${inl(lines[i++].replace(/^\s*[-*] /, ""))}</li>`; h += "</ul>"; continue; }
    if (/^\d+\. /.test(l)) { h += "<ol>"; while (i < lines.length && /^\s*\d+\. /.test(lines[i])) h += `<li>${inl(lines[i++].replace(/^\s*\d+\. /, ""))}</li>`; h += "</ol>"; continue; }
    if (l.trim()) h += `<p>${inl(l)}</p>`;
    i++;
  }
  return h;
}
async function docPage(name, g) {
  $("#main").innerHTML = `<div class="doc"><span class="spin"></span></div>`;
  const r = await api("/api/doc?" + q({name}));
  if (g !== S.gen) return;
  $("#main").innerHTML = `<div class="doc">${md(r.text || r.out || "")}</div>`;
  window.scrollTo(0, 0);
}

// global keys: ⌘S saves whatever is open
document.addEventListener("keydown", e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    const k = S.tab;
    if (S.show && S.savers[k]) S.savers[k]();
  }
});
boot().then(applyTheme);

// ------------------------------------------------------------------ script follow, while it's switched off
// (follow.js isn't even loaded then; this page only offers to switch it on)
function followOffPage() {
  $("#main").innerHTML = `<div class="page" style="max-width:760px"><h1 style="font-size:22px;margin:10px 0">Script follow <small class="muted">off</small></h1>
    <div class="card"><p>Listens to the show (a vocal feed, on this Mac) and follows along in the script: highlights where the actors are,
    tells you when each GO is due and whether you're late, and only if you choose, moves Show mode or sends the cue.</p>
    <p class="muted">While it's off, none of it runs or loads: Show mode, the run sheet and MIDI / OSC are exactly as they are now.</p>
    <button class="btn primary" id="fo-on">Switch script follow on</button>
    <a class="btn" href="#/help/Script%20follow">Read how it works</a></div></div>`;
  $("#fo-on").onclick = async () => {
    const r = await post("follow_enable", {on: true});
    if (!r.ok) return showOutput("Couldn't switch it on", r);
    location.reload();
  };
}
